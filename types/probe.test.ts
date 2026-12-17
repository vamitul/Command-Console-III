import { describe, expect, it } from "vite-plus/test";
import {
  answerProbeRequest,
  answerProbeUpload,
  PROBE_MAX_SIZE,
  probeChecksum,
  probeCode,
  probeEntries,
  probeEntriesProblem,
  probeEntry,
  probeEntryCount,
  probeIdOf,
  probeRequestProblem,
  probeSizeProblem,
  probeString,
  probeStringProblem,
} from "./probe";
import type { ProbePayload } from "./messages";

const clock = () => 1000;

describe("probe payloads", () => {
  it("a probe string has exactly the requested length, every character a function of its index", () => {
    const s = probeString(20000);
    expect(s).toHaveLength(20000);
    expect(s.charCodeAt(0)).toBe(probeCode(0));
    expect(s.charCodeAt(19999)).toBe(probeCode(19999));
    expect(/^[A-Za-z0-9_-]+$/.test(s)).toBe(true);
    expect(probeString(100, 9000)).toBe(s.slice(9000, 9100));
  });

  it("the sequence has no short period, so a dropped or repeated chunk is caught", () => {
    const s = probeString(16384);
    expect(s.slice(8192)).not.toBe(s.slice(0, 8192));
    expect(probeStringProblem(s.slice(0, 8192) + s.slice(0, 1000) + s.slice(9192), 16384)).toBe(
      "character 8192 differs",
    );
  });

  it("probeStringProblem accepts the probe string and names what is wrong otherwise", () => {
    const s = probeString(5000);
    expect(probeStringProblem(s, 5000)).toBeNull();
    expect(probeStringProblem(s.slice(0, 4999), 5000)).toBe("length 4999, expected 5000");
    expect(probeStringProblem(s.slice(0, 4999) + "!", 5000)).toBe("the last character differs");
    expect(probeStringProblem("!" + s.slice(1), 5000)).toBe("character 0 differs");
    expect(probeStringProblem(undefined, 5000)).toBe("data is undefined, not a string");
    expect(probeStringProblem(["a"], 1)).toBe("data is an array, not a string");
    expect(probeStringProblem(null, 1)).toBe("data is null, not a string");
  });

  it("an entries payload's JSON is at least the requested size, and its last entry is predictable", () => {
    const size = 100000;
    const entries = probeEntries(size);
    expect(entries).toHaveLength(probeEntryCount(size));
    expect(JSON.stringify(entries).length).toBeGreaterThanOrEqual(size);
    expect(entries.at(-1)?.requestId).toBe(`probe-${entries.length - 1}`);
    expect(entries[7]).toEqual(probeEntry(7));
    expect(entries[0].result).toMatchObject({ ok: true, result: { dataType: "OBJECT" } });
    expect(probeEntries(1)).toHaveLength(1);
  });

  it("probeEntriesProblem checks the count, the last entry and the checksum", () => {
    const size = 20000;
    const entries = probeEntries(size);
    const json = JSON.stringify(entries);
    const sum = probeChecksum(json);
    expect(probeEntriesProblem(entries, size, sum)).toEqual({ problem: null, length: json.length });
    expect(probeEntriesProblem(entries.slice(1), size, sum).problem).toMatch(/entries, expected/);
    const lastChanged = [...entries.slice(0, -1), { ...entries.at(-1)!, requestId: "x" }];
    expect(probeEntriesProblem(lastChanged, size, sum).problem).toBe("the last entry differs");
    const middleChanged = structuredClone(entries);
    middleChanged[3].input += " ";
    expect(probeEntriesProblem(middleChanged, size, sum).problem).toBe("checksum differs");
    expect(probeEntriesProblem(entries, size, undefined).problem).toBe("no checksum");
    expect(probeEntriesProblem("entries", size, sum).problem).toBe("data is string, not an array");
    expect(probeEntriesProblem([null], 1, sum).problem).toBe("the last entry differs");
  });

  it("probeChecksum is FNV-1a over the code units", () => {
    expect(probeChecksum("")).toBe(0x811c9dc5);
    expect(probeChecksum("a")).toBe(0xe40c292c);
    expect(probeChecksum("ab")).not.toBe(probeChecksum("ba"));
  });
});

describe("probe validation", () => {
  it.for([1, 1024, PROBE_MAX_SIZE])("size %d is valid", (size) => {
    expect(probeSizeProblem(size)).toBeNull();
  });

  it.for([
    [0, "size 0 is below 1"],
    [-5, "size -5 is below 1"],
    [NaN, "size NaN is not an integer"],
    [Infinity, "size Infinity is not an integer"],
    [1.5, "size 1.5 is not an integer"],
    ["1024", 'size "1024" is not an integer'],
    [null, "size null is not an integer"],
    [undefined, "size undefined is not an integer"],
    [[1], "size an array is not an integer"],
    [PROBE_MAX_SIZE + 1, `size ${PROBE_MAX_SIZE + 1} is over the cap of ${PROBE_MAX_SIZE}`],
  ] as const)("size %j is refused: %s", ([size, problem]) => {
    expect(probeSizeProblem(size)).toBe(problem);
  });

  it("a huge bad value is never echoed whole into the problem", () => {
    const problem = probeSizeProblem("x".repeat(10000))!;
    expect(problem.length).toBeLessThan(80);
  });

  it("probeIdOf takes a non-empty string id of at most 128 characters", () => {
    expect(probeIdOf({ probeId: "p1" })).toBe("p1");
    expect(probeIdOf({ probeId: "" })).toBeNull();
    expect(probeIdOf({ probeId: 7 })).toBeNull();
    expect(probeIdOf({ probeId: "x".repeat(129) })).toBeNull();
    expect(probeIdOf(null)).toBeNull();
    expect(probeIdOf("p1")).toBeNull();
  });

  it("probeRequestProblem checks the object, the id, the shape and the size", () => {
    expect(probeRequestProblem({ probeId: "p", shape: "string", size: 10 })).toBeNull();
    expect(probeRequestProblem({ probeId: "p", shape: "entries", size: 10 })).toBeNull();
    expect(probeRequestProblem(null)).toBe("not an object");
    expect(probeRequestProblem([])).toBe("not an object");
    expect(probeRequestProblem({ shape: "string", size: 10 })).toBe("no probeId");
    expect(probeRequestProblem({ probeId: "p", shape: "blob", size: 10 })).toBe(
      'unknown shape "blob"',
    );
    expect(probeRequestProblem({ probeId: "p", shape: "string" })).toBe(
      "size undefined is not an integer",
    );
  });
});

describe("answerProbeRequest (the host's PROBE_REQUEST)", () => {
  it("answers a string request with the probe string", () => {
    const a = answerProbeRequest({ probeId: "p1", shape: "string", size: 3000 }, clock)!;
    expect(a).toMatchObject({ probeId: "p1", ok: true, shape: "string", length: 3000, buildMs: 0 });
    expect(probeStringProblem(a.data, 3000)).toBeNull();
    expect(a.checksum).toBeUndefined();
  });

  it("answers an entries request with entries, their JSON length and checksum", () => {
    const a = answerProbeRequest({ probeId: "p2", shape: "entries", size: 5000 }, clock)!;
    const json = JSON.stringify(a.data);
    expect(a).toMatchObject({ probeId: "p2", ok: true, shape: "entries", length: json.length });
    expect(a.checksum).toBe(probeChecksum(json));
  });

  it.for([
    { probeId: "p", shape: "string", size: 0 },
    { probeId: "p", shape: "string", size: -1 },
    { probeId: "p", shape: "string", size: "20" },
    { probeId: "p", shape: "string", size: PROBE_MAX_SIZE + 1 },
    { probeId: "p", shape: "string" },
    { probeId: "p", shape: "xml", size: 10 },
  ])("refuses %j with a problem and no data", (payload) => {
    const a = answerProbeRequest(payload, clock) as ProbePayload;
    expect(a.ok).toBe(false);
    expect(a.probeId).toBe("p");
    expect(typeof a.problem).toBe("string");
    expect(a.data).toBeUndefined();
  });

  it.for([null, undefined, "p", 42, {}, { probeId: "" }, { shape: "string", size: 10 }])(
    "drops %j: no probeId, so nobody is waiting",
    (payload) => {
      expect(answerProbeRequest(payload, clock)).toBeNull();
    },
  );
});

describe("answerProbeUpload (the host's PROBE_UPLOAD)", () => {
  const stringUpload = (size: number, data: unknown = probeString(size)) => ({
    probeId: "u1",
    shape: "string",
    size,
    data,
  });

  it("accepts an intact string, with when it arrived", () => {
    expect(answerProbeUpload(stringUpload(4000), 555, clock)).toEqual({
      probeId: "u1",
      ok: true,
      length: 4000,
      receivedAt: 555,
      verifyMs: 0,
    });
  });

  it("accepts intact entries and never echoes the data", () => {
    const data = probeEntries(9000);
    const checksum = probeChecksum(JSON.stringify(data));
    const a = answerProbeUpload(
      { probeId: "u2", shape: "entries", size: 9000, data, checksum },
      1,
      clock,
    )!;
    expect(a).toMatchObject({ probeId: "u2", ok: true, length: JSON.stringify(data).length });
    expect(a).not.toHaveProperty("data");
  });

  it("names a truncated or corrupted string", () => {
    const s = probeString(4000);
    expect(answerProbeUpload(stringUpload(4000, s.slice(0, 3000)), 1, clock)).toMatchObject({
      ok: false,
      problem: "length 3000, expected 4000",
      length: 3000,
    });
    expect(answerProbeUpload(stringUpload(4000, s.slice(0, 3999) + "#"), 1, clock)).toMatchObject({
      ok: false,
      problem: "the last character differs",
    });
  });

  it("names entries with a wrong checksum or none", () => {
    const data = probeEntries(3000);
    const up = { probeId: "u3", shape: "entries", size: 3000, data };
    expect(answerProbeUpload({ ...up, checksum: 1 }, 1, clock)).toMatchObject({
      ok: false,
      problem: "checksum differs",
    });
    expect(answerProbeUpload(up, 1, clock)).toMatchObject({ ok: false, problem: "no checksum" });
  });

  it.for([
    [{ probeId: "u", shape: "string", size: 0, data: "" }, "size 0 is below 1"],
    [{ probeId: "u", shape: "string", size: NaN, data: "" }, "size NaN is not an integer"],
    [{ probeId: "u", shape: "string", size: "4", data: "ABCD" }, 'size "4" is not an integer'],
    [
      { probeId: "u", shape: "string", size: PROBE_MAX_SIZE + 1, data: "" },
      `size ${PROBE_MAX_SIZE + 1} is over the cap of ${PROBE_MAX_SIZE}`,
    ],
    [{ probeId: "u", shape: "string", size: 4 }, "data is undefined, not a string"],
    [{ probeId: "u", shape: "entries", size: 4 }, "data is undefined, not an array"],
    [{ probeId: "u", shape: "string", size: 4, data: 1234 }, "data is number, not a string"],
  ] as const)("refuses %j: %s", ([payload, problem]) => {
    expect(answerProbeUpload(payload, 1, clock)).toMatchObject({
      probeId: "u",
      ok: false,
      problem,
    });
  });

  it.for([null, [], "u", { shape: "string", size: 1, data: "A" }])(
    "drops %j: no probeId",
    (payload) => {
      expect(answerProbeUpload(payload, 1, clock)).toBeNull();
    },
  );
});
