import type { Envelope, ExecuteLogEntry } from "../../types/messages";

/** One line of JSON each: JSON.stringify escapes the newlines inside strings. */
export type BridgeMessage =
  | { t: "log"; entry: ExecuteLogEntry }
  | {
      t: "done";
      ok: boolean;
      result?: Envelope;
      error?: Envelope;
      /** Toast ids, unchecked: the executor keeps the known ones. */
      toasts?: unknown;
      /** A data engine's answer, unchecked. */
      data?: unknown;
    };

/**
 * Takes the whole file each time and parses only the lines completed since the last call. Emptying
 * the file after a read instead could lose a line written in between.
 */
export function createLineReader() {
  let cursor = 0;
  return {
    next(content: string): BridgeMessage[] {
      if (content.length < cursor) cursor = 0; // file was reset under us
      const fresh = content.slice(cursor);
      const lastNl = fresh.lastIndexOf("\n");
      if (lastNl < 0) return [];
      cursor += lastNl + 1;
      const messages: BridgeMessage[] = [];
      for (const line of fresh.slice(0, lastNl).split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) messages.push(parseLine(trimmed));
      }
      return messages;
    },
  };
}

/** A line that is not a protocol message is stray script output: it becomes a log entry. */
function parseLine(line: string): BridgeMessage {
  try {
    const msg = JSON.parse(line) as BridgeMessage;
    if (msg && (msg.t === "log" || msg.t === "done")) return msg;
  } catch {
    /* not JSON: raw output below */
  }
  return {
    t: "log",
    entry: { level: "log", parts: [{ dataType: "STRING", response: line }] },
  };
}
