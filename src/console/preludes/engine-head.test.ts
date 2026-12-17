import { describe, expect, it } from "vite-plus/test";
import { ES_QUOTE } from "./engine-head";

/**
 * V8 proves the output, not ExtendScript's speed: that is test/indesign/serialization.test.ts's
 * (CC3-F136).
 */

// eslint-disable-next-line no-implied-eval -- executing the engine source is the point of the test
const quote = new Function(ES_QUOTE + "\nreturn quote;")() as (s: string) => string;

/** JSON with everything outside printable ASCII escaped: what every bridge line must be. */
function asciiJson(s: string): string {
  return JSON.stringify(s).replace(
    /[^\x20-\x7e]/g,
    (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}

describe("ES_QUOTE: the ExtendScript string quote", () => {
  const E = String.fromCodePoint(0x1f600);
  const cases: [string, string][] = [
    ["empty", ""],
    ["one character", "x"],
    ["exactly one slice", "y".repeat(512)],
    ["one slice and one", "y".repeat(513)],
    ["a surrogate pair across the slice edge", "a".repeat(511) + E + "b"],
    [
      "escapes on both sides of the edge",
      "a".repeat(510) + '"\\' + "\n\t" + String.fromCharCode(0x7f, 0xe9),
    ],
    ["control characters and DEL", String.fromCharCode(0, 8, 9, 10, 12, 13, 31, 127)],
    ["a lone surrogate", "x" + String.fromCharCode(0xd800) + "y"],
    [
      "1.5 million characters, a quarter of them escaped",
      ("x" + String.fromCharCode(0xe9) + '\n"').repeat(375000),
    ],
  ];
  it.for(cases)("%s: JSON, ASCII only, the same text back", ([, s]) => {
    const q = quote(s);
    expect(q).toBe(asciiJson(s));
    expect(q).toMatch(/^[\x20-\x7e]*$/);
    expect(JSON.parse(q)).toBe(s);
  });
});
