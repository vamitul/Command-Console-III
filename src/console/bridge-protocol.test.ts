import { describe, expect, it } from "vite-plus/test";
import { createLineReader } from "./bridge-protocol";

const logLine = JSON.stringify({
  t: "log",
  entry: { level: "log", parts: [{ dataType: "STRING", response: "hello" }] },
});
const doneLine = JSON.stringify({
  t: "done",
  ok: true,
  result: { dataType: "NUMBER", response: 2 },
});

describe("createLineReader", () => {
  it("parses only newly completed lines across successive polls", () => {
    const reader = createLineReader();
    expect(reader.next(logLine + "\n")).toHaveLength(1);
    expect(reader.next(logLine + "\n")).toHaveLength(0);
    const grown = logLine + "\n" + doneLine + "\n";
    const messages = reader.next(grown);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ t: "done", ok: true });
  });

  it("holds back an incomplete trailing line until its newline arrives", () => {
    const reader = createLineReader();
    const partial = doneLine.slice(0, 10);
    expect(reader.next(partial)).toHaveLength(0);
    const messages = reader.next(doneLine + "\n");
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ t: "done" });
  });

  it("tolerates CRLF line endings (ExtendScript File on Windows)", () => {
    const reader = createLineReader();
    const messages = reader.next(logLine + "\r\n" + doneLine + "\r\n");
    expect(messages).toHaveLength(2);
    expect(messages[0].t).toBe("log");
    expect(messages[1].t).toBe("done");
  });

  it("degrades non-JSON lines to raw log entries", () => {
    const reader = createLineReader();
    const messages = reader.next("stray script output\n");
    expect(messages).toEqual([
      {
        t: "log",
        entry: { level: "log", parts: [{ dataType: "STRING", response: "stray script output" }] },
      },
    ]);
  });

  it("recovers when the file shrinks under the cursor (reset between runs)", () => {
    const reader = createLineReader();
    reader.next(logLine + "\n" + logLine + "\n");
    const messages = reader.next(doneLine + "\n");
    expect(messages).toHaveLength(1);
    expect(messages[0].t).toBe("done");
  });

  it("skips blank lines", () => {
    const reader = createLineReader();
    expect(reader.next("\n\n" + logLine + "\n\n")).toHaveLength(1);
  });
});
