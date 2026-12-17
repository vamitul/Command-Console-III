// Node's `unescape` is the one both engines measured identical to; that the engines agree
// is re-checked live in test/indesign/.
import { describe, expect, it } from "vite-plus/test";
import { ARG_DECODE_FN, encodeArg, truncateCodePoints } from "./script-args";

// eslint-disable-next-line no-implied-eval -- executing the decoder source is the point of the test
const decoderFor = new Function(`return ${ARG_DECODE_FN}`)() as (
  un: unknown,
) => (s: unknown) => string | null;
const decode = decoderFor(unescape);
const cp = String.fromCodePoint;
const REGRESSION = { tags: ["regression"] };

describe("encodeArg", () => {
  it("leaves printable ASCII, tab, LF and CR as they are", () => {
    const ascii = Array.from({ length: 0x7f - 0x20 }, (_, i) => cp(0x20 + i))
      .join("")
      .replace("%", "");
    expect(encodeArg(ascii + "\t\n\r")).toBe(ascii + "\t\n\r");
  });

  it.for([
    ["%", "%25"],
    ["%E0", "%25E0"],
    ["a\0b", "a%00b"],
    ["\x7f", "%7F"],
    [cp(0xe9), "%E9"],
    [cp(0x4e2d), "%u4E2D"],
    [cp(0x1f600), "%uD83D%uDE00"],
    [cp(0xd83d), "%uD83D"],
    [cp(0x2028), "%u2028"],
  ] as const)("%j becomes %j", ([s, want]) => {
    expect(encodeArg(s)).toBe(want);
  });

  it("sends nothing doScript damages: printable ASCII and tab, LF, CR only", () => {
    const all = Array.from({ length: 0x10000 }, (_, i) => String.fromCharCode(i)).join("");
    expect(encodeArg(all)).toMatch(/^[\t\n\r\x20-\x7e]*$/);
  });
});

describe("the engines' decoder", () => {
  it("is encodeArg's exact inverse, for every code unit, lone surrogates and NUL included", () => {
    const all = Array.from({ length: 0x10000 }, (_, i) => String.fromCharCode(i)).join("");
    expect(decode(encodeArg(all)) === all).toBe(true);
  });

  it.for([
    ["an emoji in a string", `"a${cp(0x1f600)}b".length`],
    ["many emoji", cp(0x1f600, 0x1f680, 0x1f9d1, 0x200d, 0x1f4bb).repeat(500)],
    ["a % literal", 'return "%E0" + 5 % 3; // 100%'],
    ["an escape-looking text", "%u0041 %41 %%"],
    ["a lone high surrogate, then text", `x${cp(0xd83d)}y`],
    ["a lone low surrogate", cp(0xde00)],
    ["line and paragraph separators", `a${cp(0x2028, 0x2029)}b`],
    ["the empty string", ""],
  ] as const)("round-trips %s", REGRESSION, ([, s]) => {
    expect(decode(encodeArg(s))).toBe(s);
  });

  it("decodes an unencoded argument with no % as itself", () => {
    expect(decode("1 + 1")).toBe("1 + 1");
    expect(decode(`"${cp(0x4e2d)}"`)).toBe(`"${cp(0x4e2d)}"`);
  });

  it.for([undefined, null, true, 4, {}])("a non-string (%j) is the empty string", (v) => {
    expect(decode(v)).toBe("");
  });

  // An argument encodeArg did not make: null, never a guess (the engine reports it).
  it.for(["%", "a%", "%E", "%G0", "%e0", "%u12", "%uD83", "%u{1F600}", "5 % 3", "%E0 %"])(
    "a malformed escape (%j) is null",
    (s) => {
      expect(decode(s)).toBeNull();
    },
  );
});

describe("truncateCodePoints", () => {
  it("leaves a string of at most max code points as it is", () => {
    expect(truncateCodePoints("x".repeat(40), 40)).toBe("x".repeat(40));
    expect(truncateCodePoints(cp(0x1f600).repeat(40), 40)).toBe(cp(0x1f600).repeat(40));
  });

  it("cuts a longer one to max - 3 code points and an ellipsis", () => {
    expect(truncateCodePoints("x".repeat(41), 40)).toBe("x".repeat(37) + "…");
  });

  it("never splits a surrogate pair", REGRESSION, () => {
    const s = "x".repeat(36) + cp(0x1f600).repeat(5);
    const cut = truncateCodePoints(s, 40);
    expect(cut).toBe("x".repeat(36) + cp(0x1f600) + "…");
    expect(cut).not.toMatch(
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/,
    );
  });

  it("an empty string stays empty", () => {
    expect(truncateCodePoints("", 40)).toBe("");
  });
});

describe("the engines' decoder, given a broken unescape", () => {
  const broken: Record<string, (s: string) => unknown> = {
    "returns null": () => null,
    "returns a number": () => 4,
  };
  it.for(Object.keys(broken))("one that %s: null, never a guess", (name) => {
    expect(decoderFor(broken[name])("%uD83D%uDE00")).toBeNull();
  });
});
