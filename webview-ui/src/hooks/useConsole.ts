import { useCallback, useEffect, useRef, useState } from "react";
import { bridge } from "../utils/bridge";
import {
  DEFAULT_SETTINGS,
  failedResult,
  guarded,
  isConsoleSettings,
  mergeSettings,
  toAgentHelpers,
  toConsoleState,
  toExecLog,
  toExecuteResult,
} from "../../../types/guards";
import { AgentLinks, type AgentCall, type AgentLinkStatus } from "../agents/link";
import { AgentQueue, transpile, transpileErrorResult } from "../agents/queue";
import { onSelection } from "../agents/selection";
import type { LookupAnswer } from "../agents/lookup";
import type { LookupArgs, SandboxArgs } from "../../../types/agent-link";
import { preloadTranspiler } from "../utils/es-transpile";
import type {
  AgentOrigin,
  ConsoleEngine,
  ConsoleSettings,
  ExecuteResult,
  ToastId,
} from "../../../types/messages";

import {
  capEntriesOldestFirst,
  filterEntriesForDisplay,
  buildLabel,
  helpText,
  parseClsScope,
  systemEntry,
  trimNoticeEntry,
  updateEntryFromTail,
  type UiConsoleEntry,
} from "./console-entries";

/**
 * `onToast` gets every toast a result raises. `onResult` gets the results of this
 * session's commands, never restored history. `lookup` answers an agent's lookup_api.
 */
export function useConsole({
  onToast,
  onResult,
  lookup,
}: {
  onToast?: (id: ToastId) => void;
  onResult?: (result: ExecuteResult, input: string) => void;
  lookup?: (args: LookupArgs) => LookupAnswer;
} = {}) {
  const onToastRef = useRef(onToast);
  const onResultRef = useRef(onResult);
  const lookupRef = useRef(lookup);
  useEffect(() => {
    onToastRef.current = onToast;
    onResultRef.current = onResult;
    lookupRef.current = lookup;
  });
  const [entries, setEntries] = useState<UiConsoleEntry[]>([]);
  const entriesRef = useRef(entries);
  useEffect(() => {
    entriesRef.current = entries;
  });
  const [inputHistory, setInputHistory] = useState<string[]>([]);
  const [settings, setSettings] = useState<ConsoleSettings>(DEFAULT_SETTINGS);
  // Only what the UI shows. Whether a run may start is decided by the agent queue's gate.
  const [running, setRunning] = useState(false);
  const settingsRef = useRef<ConsoleSettings>(DEFAULT_SETTINGS);
  const [waiting, setWaiting] = useState<{ client: string } | null>(null);
  const [agents, setAgents] = useState<AgentLinkStatus[]>([]);
  // Both are made once, so every dependency of the queue must be a ref or a state setter, or it
  // goes stale.
  const linksRef = useRef<AgentLinks | null>(null);
  const queueRef = useRef<AgentQueue | null>(null);
  linksRef.current ??= new AgentLinks({
    onCall: (call) => queueRef.current?.onCall(call),
    onDrop: (callId) => queueRef.current?.onDrop(callId),
    onStatus: setAgents,
  });
  queueRef.current ??= new AgentQueue({
    links: linksRef.current,
    send: (call) => bridge.sendToClient("AGENT_CALL", call),
    getSettings: () => settingsRef.current,
    getEntries: () => entriesRef.current,
    runCode: (...args) => runCode(...args),
    addEntry: (entry) => appendEntryCapped(entry),
    lookup: (args) => lookupRef.current?.(args),
    onWaiting: setWaiting,
  });
  const agentQueue = queueRef.current;
  const historyCursor = useRef<number | null>(null);
  // :cls and :reset must not reset this: the notice shows once in a panel's lifetime.
  const hasNotifiedTrimRef = useRef(false);

  useEffect(() => {
    // A malformed payload must not crash the render, so each one is checked, and repaired where
    // possible.
    bridge.registerReceiver(
      "EXEC_RESULT",
      guarded("EXEC_RESULT", (payload: unknown) => {
        const result = toExecuteResult(payload);
        if (!result) {
          console.warn("[cc3] Ignored EXEC_RESULT without a requestId:", payload);
          return;
        }
        const withResult = (prev: UiConsoleEntry[]) =>
          updateEntryFromTail(prev, result.requestId, (entry) => ({
            ...entry,
            result,
            liveLogs: undefined,
          }));
        setEntries(withResult);
        // The agent gets its answer before React renders, and its next get_history must already see
        // the result.
        entriesRef.current = withResult(entriesRef.current);
        if (agentQueue.isActiveRun(result.requestId)) endRun(result);
        for (const id of result.toasts ?? []) onToastRef.current?.(id);
        const input = entriesRef.current.find((e) => e.requestId === result.requestId)?.input;
        if (input !== undefined) onResultRef.current?.(result, input);
        agentQueue.pump();
      }),
    );
    bridge.registerReceiver(
      "AGENT_HELPERS",
      guarded("AGENT_HELPERS", (payload: unknown) => {
        const list = toAgentHelpers(payload);
        if (!list) {
          console.warn("[cc3] Ignored malformed AGENT_HELPERS:", payload);
          return;
        }
        // Refuse what is queued first, while the sockets are still open to carry the answer.
        if (list.helpers.length === 0) agentQueue.dropAll("Allow agents is off");
        linksRef.current?.update(list);
      }),
    );
    bridge.registerReceiver(
      "AGENT_ANSWER",
      guarded("AGENT_ANSWER", (payload: unknown) => agentQueue.onAnswer(payload)),
    );
    bridge.registerReceiver(
      "EXEC_LOG",
      guarded("EXEC_LOG", (payload: unknown) => {
        const msg = toExecLog(payload);
        if (!msg) {
          console.warn("[cc3] Ignored malformed EXEC_LOG:", payload);
          return;
        }
        const { requestId, log } = msg;
        setEntries((prev) =>
          updateEntryFromTail(prev, requestId, (entry) => ({
            ...entry,
            liveLogs: [...(entry.liveLogs ?? []), log],
          })),
        );
      }),
    );
    bridge.registerReceiver(
      "STATE_RESTORED",
      guarded("STATE_RESTORED", (payload: unknown) => {
        const state = toConsoleState(payload, DEFAULT_SETTINGS);
        if (!state) {
          console.warn("[cc3] Ignored malformed STATE_RESTORED:", payload);
          return;
        }
        // The host caps before it persists, so this only cuts a state file saved under a higher cap
        // or none.
        setEntries(capEntriesOldestFirst(state.entries, state.settings.maxEntries).entries);
        setInputHistory(
          capEntriesOldestFirst(state.inputHistory, state.settings.maxHistory).entries,
        );
        settingsRef.current = state.settings;
        setSettings(state.settings);
      }),
    );
    // The host has already stored these settings and cut its own lists to a lowered cap.
    // The live lists are cut here, and the first trim says so.
    bridge.registerReceiver(
      "SETTINGS_CHANGED",
      guarded("SETTINGS_CHANGED", (payload: unknown) => {
        if (!isConsoleSettings(payload)) {
          console.warn("[cc3] Ignored malformed SETTINGS_CHANGED:", payload);
          return;
        }
        // A field that an older build never wrote may be missing.
        const next = mergeSettings(DEFAULT_SETTINGS, payload);
        settingsRef.current = next;
        setSettings(next);
        const maxEntries = next.maxEntries;
        setEntries((prev) => {
          const { entries: capped, trimmed } = capEntriesOldestFirst(prev, maxEntries);
          if (!trimmed) return prev;
          // Only reads the flag, as in appendEntryCapped.
          return hasNotifiedTrimRef.current
            ? capped
            : [...capped, trimNoticeEntry(next.engine, maxEntries)];
        });
        setInputHistory((prev) => capEntriesOldestFirst(prev, next.maxHistory).entries);
      }),
    );
    const stopListening = onSelection((label) => agentQueue.onSelection(label));
    bridge.sendToClient("RESTORE_STATE");
    return () => {
      bridge.unregisterReceiver("EXEC_RESULT");
      bridge.unregisterReceiver("EXEC_LOG");
      bridge.unregisterReceiver("STATE_RESTORED");
      bridge.unregisterReceiver("SETTINGS_CHANGED");
      bridge.unregisterReceiver("AGENT_HELPERS");
      bridge.unregisterReceiver("AGENT_ANSWER");
      stopListening();
      agentQueue.dispose();
      linksRef.current?.dispose();
    };
  }, []);

  /** The host answers with the run's EXEC_RESULT, marked abandoned. */
  const stopWaiting = useCallback(
    (requestId: string) => bridge.sendToClient("STOP_WAITING", { requestId }),
    [],
  );

  const openPreferences = useCallback(() => bridge.sendToClient("OPEN_PREFERENCES"), []);

  const persistSettings = useCallback((next: ConsoleSettings) => {
    settingsRef.current = next;
    setSettings(next);
    bridge.sendToClient("PERSIST_SETTINGS", next);
  }, []);

  /** Every new entry must go through here, so the cap holds. */
  const appendEntryCapped = useCallback((entry: UiConsoleEntry) => {
    // React may call the updater twice, so it only reads the once-only flag. The effect below sets
    // it.
    // Settings come from the ref, because the agent queue holds the first render's copy of this
    // function.
    const { maxEntries, engine } = settingsRef.current;
    setEntries((prev) => {
      const max = maxEntries;
      const { entries: capped, trimmed } = capEntriesOldestFirst([...prev, entry], max);
      if (trimmed && !hasNotifiedTrimRef.current) {
        return [...capped, trimNoticeEntry(engine, max)];
      }
      return capped;
    });
  }, []);

  // Once a trim notice has rendered, never add another.
  useEffect(() => {
    if (!hasNotifiedTrimRef.current && entries.some((e) => e.kind === "notice")) {
      hasNotifiedTrimRef.current = true;
    }
  }, [entries]);

  const setEngine = useCallback(
    (engine: ConsoleEngine) =>
      persistSettings({
        ...settings,
        engine,
        // The filter follows the engine only while it shows the active one. Any other filter is the
        // user's choice and stays.
        displayFilter: settings.displayFilter === settings.engine ? engine : settings.displayFilter,
      }),
    [settings, persistSettings],
  );

  const setDisplayFilter = useCallback(
    (displayFilter: "all" | ConsoleEngine) => persistSettings({ ...settings, displayFilter }),
    [settings, persistSettings],
  );

  const displayFilter = settings.displayFilter ?? settings.engine;
  const visibleEntries = filterEntriesForDisplay(entries, displayFilter);

  const clearDisplay = useCallback((engines: ConsoleEngine[]) => {
    setEntries((prev) => prev.filter((e) => !engines.includes(e.engine)));
    bridge.sendToClient("CLEAR_DISPLAY", { engines });
  }, []);

  const clearInputHistory = useCallback(() => {
    setInputHistory([]);
    historyCursor.current = null;
    bridge.sendToClient("CLEAR_INPUT_HISTORY");
  }, []);

  /**
   * The caller must have set the gate. `prepared` is code that already went through Babel
   * (CC3-T97).
   */
  const runCode = (
    input: string,
    engine: ConsoleEngine,
    origin?: AgentOrigin,
    prepared?: { code: string; helperEndLine?: number },
    sandbox?: SandboxArgs,
    agentRun?: { call: AgentCall; babel?: boolean },
  ): string => {
    const requestId = crypto.randomUUID();
    // Registered before the send: if the send throws, the agent's call must be found to fail it
    // (CC3-T156).
    agentQueue.beginRun(requestId, agentRun);
    appendEntryCapped({
      requestId,
      engine,
      input,
      timestamp: Date.now(),
      ...(origin ? { origin } : {}),
    });
    setRunning(true);
    const send = (code: string, helperEndLine?: number) => {
      try {
        bridge.sendToClient("EXECUTE", {
          requestId,
          engine,
          code,
          input,
          // The line where Babel's helpers end, when there are any.
          ...(helperEndLine ? { helperEndLine } : {}),
          ...(origin ? { origin } : {}),
          // The host makes and closes the sandbox copy.
          ...(origin && sandbox ? { sandbox } : {}),
        });
      } catch (e) {
        sendFailed(requestId, engine, e);
      }
    };
    if (prepared) {
      send(prepared.code, prepared.helperEndLine);
    } else if (engine === "extendscript" && !settingsRef.current.transpileBypass) {
      void transpile(input).then((res) => {
        if (res.ok) {
          send(res.code, res.helperEndLine);
          return;
        }
        // The host never sees a transpile failure, so it is not persisted. The run ends here.
        const result = transpileErrorResult(requestId, res.error);
        setEntries((prev) => prev.map((e) => (e.requestId === requestId ? { ...e, result } : e)));
        endRun(result);
        agentQueue.pump();
      });
    } else {
      send(input);
    }
    return requestId;
  };

  /** No result will come, so the run ends here, with the error in its entry. */
  function sendFailed(requestId: string, engine: ConsoleEngine, e: unknown): void {
    const message = `The panel could not send the command to InDesign: ${String(e)}`;
    const result = failedResult(requestId, engine, message);
    setEntries((prev) => prev.map((x) => (x.requestId === requestId ? { ...x, result } : x)));
    setRunning(false);
    agentQueue.runFailed(result, message);
    agentQueue.pump();
  }

  function endRun(result: ExecuteResult): void {
    setRunning(false);
    agentQueue.runEnded(result);
  }

  const execute = useCallback(
    (input: string) => {
      const trimmed = input.trim();
      if (!trimmed || agentQueue.busy) return;

      if (trimmed === ":cls" || trimmed.startsWith(":cls ")) {
        const scope = trimmed.slice(4).trim();
        const engines = parseClsScope(scope, settings.engine);
        if (engines === null) {
          appendEntryCapped(
            systemEntry(settings.engine, input, `Unknown :cls scope "${scope}" — see :help`),
          );
          return;
        }
        clearDisplay(engines);
        return;
      }
      if (trimmed === ":history clear") {
        clearInputHistory();
        return;
      }
      if (trimmed === ":help") {
        appendEntryCapped(
          systemEntry(settings.engine, input, helpText(buildLabel(__CC3_VERSION__, __CC3_BETA__))),
        );
        return;
      }

      agentQueue.hold();
      setInputHistory((prev) => {
        if (prev[prev.length - 1] === input) return prev;
        const max = settings.maxHistory;
        return capEntriesOldestFirst([...prev, input], max).entries;
      });
      historyCursor.current = null;

      // The engine wipes its serializer defs and $M before it runs this code. The string is what
      // the entry shows as its result.
      if (trimmed === ":reset") {
        const requestId = crypto.randomUUID();
        agentQueue.beginRun(requestId);
        appendEntryCapped({ requestId, engine: settings.engine, input, timestamp: Date.now() });
        setRunning(true);
        try {
          bridge.sendToClient("EXECUTE", {
            requestId,
            engine: settings.engine,
            code: "'session reset'",
            input,
            resetSession: true,
          });
        } catch (e) {
          sendFailed(requestId, settings.engine, e);
        }
        return;
      }
      runCode(input, settings.engine);
    },
    // runCode is not listed: it reads everything through refs and stable callbacks.
    [
      settings.engine,
      settings.maxHistory,
      clearDisplay,
      clearInputHistory,
      appendEntryCapped,
      agentQueue,
    ],
  );

  // Loads the lazy Babel chunk while the user types, so the first Run does not wait for it.
  useEffect(() => {
    if (settings.engine === "extendscript" && !settings.transpileBypass) preloadTranspiler();
  }, [settings.engine, settings.transpileBypass]);

  /** The previous entry, or null when the history is empty. */
  const historyPrev = useCallback((): string | null => {
    if (inputHistory.length === 0) return null;
    const cursor =
      historyCursor.current === null
        ? inputHistory.length - 1
        : Math.max(0, historyCursor.current - 1);
    historyCursor.current = cursor;
    return inputHistory[cursor];
  }, [inputHistory]);

  /** The next entry, "" past the newest, or null when the user is not in the history. */
  const historyNext = useCallback((): string | null => {
    if (historyCursor.current === null) return null;
    const cursor = historyCursor.current + 1;
    if (cursor >= inputHistory.length) {
      historyCursor.current = null;
      return "";
    }
    historyCursor.current = cursor;
    return inputHistory[cursor];
  }, [inputHistory]);

  return {
    agents,
    waiting,
    cancelWait: () => agentQueue.cancelWait(),
    entries,
    visibleEntries,
    displayFilter,
    running,
    settings,
    setEngine,
    setDisplayFilter,
    persistSettings,
    openPreferences,
    execute,
    stopWaiting,
    historyPrev,
    historyNext,
    clearDisplay,
    clearInputHistory,
  };
}
