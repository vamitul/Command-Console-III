import { errorMessage, toAgentAnswer } from "../../../types/guards";
import type {
  AgentContext,
  AgentHostCall,
  AgentOrigin,
  AgentTool,
  ConsoleEngine,
  ConsoleSettings,
  ExecuteResult,
} from "../../../types/messages";
import type { LookupArgs, SandboxArgs } from "../../../types/agent-link";
import type { UiConsoleEntry } from "../hooks/console-entries";
import {
  transpileForExtendScript,
  type TranspileFailure,
  type TranspileResult,
} from "../utils/es-transpile";
import { historyAnswer } from "./history";
import type { AgentCall, AgentLinks } from "./link";
import type { LookupAnswer } from "./lookup";
import { isUsersEvent, selectionAnswer, type WaitAnswer } from "./wait";

type WaitCall = Extract<AgentCall, { tool: "wait_for_selection" }>;
type RunCall = Extract<AgentCall, { tool: "run_script" }>;

/**
 * One row per row of AGENT_TOOLS in src/main.ts. `selects` marks a tool that can change
 * the selection, so the settle time counts from its answer. `what` names the answer in
 * the error for a malformed one.
 */
const HOST_TOOLS: Record<AgentTool, { selects: boolean; what: string }> = {
  get_context: { selects: false, what: "context" },
  inspect: { selects: false, what: "inspection" },
  render: { selects: false, what: "render" },
  highlight: { selects: true, what: "highlight" },
  outline: { selects: false, what: "outline" },
};

/**
 * `babel` says whether an ExtendScript run went through Babel. The helper's pre-check needs it
 * (CC3-T100).
 */
export function agentRunValue(result: ExecuteResult, babel?: boolean) {
  return {
    ok: result.ok,
    ...(result.ok ? { value: result.result } : { error: result.error }),
    logs: result.logs,
    durationMs: result.durationMs,
    ...(babel === undefined ? {} : { babel }),
    // The user stopped waiting. The run may still be going in InDesign.
    ...(result.abandoned === true ? { abandoned: true } : {}),
    // A failed run may have changed a document first. The change stays, as an undo step.
    ...(typeof result.documentChanged === "boolean"
      ? { documentChanged: result.documentChanged }
      : {}),
    ...(result.sandbox === undefined ? {} : { sandbox: result.sandbox }),
  };
}

/**
 * Never rejects: a rejection would leave the entry running and the gate shut until the panel
 * reloads.
 */
export function transpile(code: string): Promise<TranspileResult> {
  return transpileForExtendScript(code).catch((e: unknown): TranspileResult => ({
    ok: false,
    error: {
      name: "Error",
      message: `The ExtendScript transpiler failed, so the command did not run: ${errorMessage(e)}`,
    },
  }));
}

export function transpileErrorResult(requestId: string, error: TranspileFailure): ExecuteResult {
  return {
    requestId,
    engine: "extendscript",
    ok: false,
    error: {
      dataType: "ERROR",
      response: { name: error.name, message: error.message, line: error.line },
    },
    logs: [],
    durationMs: 0,
  };
}

function hostCallOf(call: AgentCall): AgentHostCall | null {
  const { callId } = call;
  switch (call.tool) {
    case "wait_for_selection":
    case "get_context":
      return { callId, tool: "get_context", args: {} };
    case "inspect":
    case "render":
    case "highlight":
    case "outline":
      // The helper has checked these args, and the host checks them again.
      return { callId, tool: call.tool, args: call.args } as AgentHostCall;
    default:
      return null;
  }
}

export interface AgentQueueDeps {
  links: Pick<AgentLinks, "alive" | "started" | "reply" | "fail">;
  /** May throw. */
  send: (call: AgentHostCall) => void;
  getSettings: () => ConsoleSettings;
  getEntries: () => UiConsoleEntry[];
  runCode: (
    input: string,
    engine: ConsoleEngine,
    origin: AgentOrigin,
    prepared: { code: string; helperEndLine?: number } | undefined,
    sandbox: SandboxArgs | undefined,
    agentRun: { call: AgentCall; babel?: boolean },
  ) => string;
  addEntry: (entry: UiConsoleEntry) => void;
  lookup: (args: LookupArgs) => LookupAnswer | undefined;
  onWaiting: (waiting: { client: string } | null) => void;
}

/**
 * The tools that read the DOM share one queue, so none reads it during a run.
 * lookup_api and get_history answer at once. One wait_for_selection can be
 * pending beside the queue.
 */
export class AgentQueue {
  private queue: AgentCall[] = [];
  private runs = new Map<string, { call: AgentCall; babel?: boolean }>();
  private hostCall: { callId: string; selects: boolean; what: string } | null = null;
  /**
   * Shared with the user's own Enter. It is set synchronously, so two starts in one tick cannot
   * both run.
   */
  private gate = false;
  /** The run that holds the gate. Only its EXEC_RESULT opens it. */
  private activeRun: string | null = null;
  /** A selection event just after a run or host call is taken as that call's own. */
  private busyEnded = 0;
  private wait: { call: WaitCall; until: number; timer: ReturnType<typeof setTimeout> } | null =
    null;
  /** Waits whose selection is being read. `until` is when each gives up. */
  private reading = new Map<string, { call: WaitCall; until: number }>();

  constructor(private readonly deps: AgentQueueDeps) {}

  get busy(): boolean {
    return this.gate;
  }

  hold(): void {
    this.gate = true;
  }

  beginRun(requestId: string, agentRun?: { call: AgentCall; babel?: boolean }): void {
    this.activeRun = requestId;
    if (agentRun) this.runs.set(requestId, agentRun);
  }

  isActiveRun(requestId: string): boolean {
    return requestId === this.activeRun;
  }

  runEnded(result: ExecuteResult): void {
    this.activeRun = null;
    this.release();
    const run = this.runs.get(result.requestId);
    if (run === undefined) return;
    this.runs.delete(result.requestId);
    this.deps.links.reply(run.call.callId, agentRunValue(result, run.babel));
  }

  runFailed(result: ExecuteResult, message: string): void {
    const run = this.runs.get(result.requestId);
    this.runs.delete(result.requestId);
    this.runEnded(result);
    if (run) this.deps.links.fail(run.call.callId, "FAILED", message);
  }

  onCall(call: AgentCall): void {
    if (call.tool === "lookup_api" || call.tool === "get_history") {
      this.answerNow(call);
      return;
    }
    if (call.tool === "wait_for_selection") {
      this.startWait(call);
      return;
    }
    this.queue.push(call);
    this.pump();
  }

  onDrop(callId: string): void {
    this.queue = this.queue.filter((c) => c.callId !== callId);
    this.reading.delete(callId);
    if (this.wait?.call.callId === callId) this.stopWait();
  }

  dropAll(why: string): void {
    for (const call of this.queue.splice(0)) {
      this.reading.delete(call.callId);
      this.deps.links.fail(call.callId, "NOT_ALLOWED", why);
    }
    const waiting = this.stopWait();
    if (waiting !== null) this.deps.links.fail(waiting.callId, "NOT_ALLOWED", why);
  }

  onAnswer(payload: unknown): void {
    const msg = toAgentAnswer(payload);
    const host = this.hostCall;
    if (!msg || host === null || msg.callId !== host.callId) return;
    this.hostCall = null;
    this.release(host.selects);
    const { links } = this.deps;
    const reading = this.reading.get(msg.callId);
    if (reading !== undefined) {
      // If nothing is selected after all, the wait goes on.
      this.reading.delete(msg.callId);
      if (!("value" in msg))
        links.fail(msg.callId, "FAILED", msg.error ?? `malformed ${host.what}`);
      else {
        const answer = selectionAnswer(msg.value as AgentContext);
        if (answer !== null) links.reply(msg.callId, answer);
        else this.armWait(reading.call, reading.until);
      }
    } else if ("value" in msg) links.reply(msg.callId, msg.value);
    else links.fail(msg.callId, "FAILED", msg.error ?? `malformed ${host.what}`);
    this.pump();
  }

  /** Only the user's own event ends the wait. What they selected is then read through the queue. */
  onSelection(label: string | null): void {
    const w = this.wait;
    if (w === null || label === null) return;
    if (!isUsersEvent(this.gate, this.busyEnded, Date.now())) return;
    this.stopWait();
    this.reading.set(w.call.callId, { call: w.call, until: w.until });
    // First in line, because the user is waiting too.
    this.queue.unshift(w.call);
    this.pump();
  }

  cancelWait(): void {
    const w = this.wait;
    if (w !== null) this.endWait(w.call.callId, { selected: false, reason: "cancelled" });
  }

  dispose(): void {
    this.stopWait();
  }

  /**
   * `selects`: the call may have changed the selection, so the settle time counts from now
   * (CC3-T101).
   */
  private release(selects = true): void {
    this.gate = false;
    if (selects) this.busyEnded = Date.now();
  }

  private stopWait(): WaitCall | null {
    const w = this.wait;
    if (w === null) return null;
    clearTimeout(w.timer);
    this.wait = null;
    this.deps.onWaiting(null);
    return w.call;
  }

  private armWait(call: WaitCall, until: number): void {
    const timer = setTimeout(
      () => this.endWait(call.callId, { selected: false, reason: "timeout" }),
      Math.max(0, until - Date.now()),
    );
    this.wait = { call, until, timer };
    this.deps.onWaiting({ client: call.client });
  }

  private endWait(callId: string, answer: WaitAnswer): void {
    if (this.wait?.call.callId !== callId) return;
    this.stopWait();
    this.deps.links.reply(callId, answer);
  }

  private startWait(call: WaitCall): void {
    if (!this.mayStart(call)) return;
    if (this.wait !== null || this.reading.size > 0) {
      this.deps.links.fail(
        call.callId,
        "BUSY",
        "An agent is already waiting for a selection in this panel; try again when it is answered.",
      );
      return;
    }
    this.armWait(call, Date.now() + call.args.timeoutMs);
  }

  /** Answers the call itself when it may not start. */
  private mayStart(call: AgentCall): boolean {
    const { links } = this.deps;
    if (call.deadline <= Date.now() || !links.alive(call.callId)) {
      links.fail(call.callId, "EXPIRED", "the call's deadline passed before it could start");
      return false;
    }
    if (this.deps.getSettings().allowAgents !== true) {
      links.fail(
        call.callId,
        "NOT_ALLOWED",
        "Agents are not allowed: turn on Preferences › AI agents › Allow agents.",
      );
      return false;
    }
    return true;
  }

  private origin(call: RunCall): AgentOrigin {
    return {
      kind: "agent",
      client: call.client,
      ...(call.sandbox ? { sandbox: true as const } : {}),
    };
  }

  /** Needs neither the queue nor the gate. */
  private answerNow(call: AgentCall): void {
    if ((call.tool !== "lookup_api" && call.tool !== "get_history") || !this.mayStart(call)) return;
    const { links } = this.deps;
    links.started(call.callId);
    if (call.tool === "get_history") {
      try {
        links.reply(call.callId, historyAnswer(this.deps.getEntries(), call.args));
      } catch (e) {
        links.fail(call.callId, "FAILED", `The history could not be read: ${String(e)}`);
      }
      return;
    }
    let answer: LookupAnswer;
    try {
      answer = this.deps.lookup(call.args) ?? {
        ok: false,
        message: "This panel cannot look up the scripting API.",
      };
    } catch (e) {
      // A started call must always be answered.
      answer = { ok: false, message: `The lookup failed: ${errorMessage(e)}` };
    }
    if (answer.ok) links.reply(call.callId, { text: answer.text });
    else links.fail(call.callId, "FAILED", answer.message);
  }

  pump(): void {
    if (this.gate) return;
    const call = this.queue.shift();
    if (!call) return;
    if (!this.mayStart(call)) {
      this.reading.delete(call.callId);
      this.pump();
      return;
    }
    this.gate = true;
    const { links } = this.deps;
    const host = hostCallOf(call);
    if (host !== null) {
      // A wait's read is never reported as started, so the agent can still cancel it.
      if (call.tool !== "wait_for_selection") links.started(call.callId);
      this.hostCall = { callId: call.callId, ...HOST_TOOLS[host.tool] };
      try {
        this.deps.send(host);
      } catch (e) {
        // No answer will come, so fail the call and open the gate.
        this.hostCall = null;
        this.reading.delete(call.callId);
        this.release(false);
        links.fail(call.callId, "FAILED", `The panel could not ask InDesign: ${String(e)}`);
        this.pump();
      }
      return;
    }
    // lookup_api and get_history never reach the queue. This only narrows the type.
    if (call.tool !== "run_script") {
      this.gate = false;
      this.pump();
      return;
    }
    this.startRun(call);
  }

  private startRun(call: RunCall): void {
    const { links } = this.deps;
    // The code runs as the agent sent it: no meta-commands and no input history. `started` goes out
    // only now, because a started call can no longer be cancelled.
    const start = (prepared?: { code: string; helperEndLine?: number }) => {
      links.started(call.callId);
      this.deps.runCode(call.code, call.engine, this.origin(call), prepared, call.sandbox, {
        call,
        ...(call.engine === "extendscript" ? { babel: prepared !== undefined } : {}),
      });
    };
    if (call.engine !== "extendscript" || this.deps.getSettings().transpileBypass) {
      start();
      return;
    }
    // The Babel chunk can take seconds to load, so the call is checked again afterwards.
    void transpile(call.code).then((res) => {
      if (!this.mayStart(call)) {
        this.gate = false;
        this.pump();
        return;
      }
      if (res.ok) {
        start({ code: res.code, helperEndLine: res.helperEndLine });
        return;
      }
      // The entry shows Babel's error, and the agent gets the same one.
      links.started(call.callId);
      const requestId = crypto.randomUUID();
      const result = transpileErrorResult(requestId, res.error);
      this.deps.addEntry({
        requestId,
        engine: "extendscript",
        input: call.code,
        timestamp: Date.now(),
        origin: this.origin(call),
        result,
      });
      this.runs.set(requestId, { call, babel: true });
      this.runEnded(result);
      this.pump();
    });
  }
}
