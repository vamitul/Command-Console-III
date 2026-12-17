import { describe, expect, it } from "vite-plus/test";
import { FORMAT_OPTIONS, formatInit } from "./format-init";

// ExtendScript is ES3, so no trailing commas and no unquoting of keys.

describe("formatInit", () => {
  it("the options keep ES3 safe: no trailing commas, quoted keys stay", () => {
    expect(FORMAT_OPTIONS.trailingComma).toBe("none");
    expect(FORMAT_OPTIONS.quoteProps).toBe("preserve");
  });

  it("removes a trailing comma in a call, an array and an object (ExtendScript)", async () => {
    const out = await formatInit("f(a,\n b,);\nvar x=[1,2,];var o={a:1,};");
    expect(out).toEqual({
      ok: true,
      text: "f(a, b);\nvar x = [1, 2];\nvar o = { a: 1 };\n",
    });
  });

  it("keeps a reserved word quoted as a key, which unquoted breaks ES3 (ExtendScript)", async () => {
    const out = await formatInit('var o={"class":1,"if":2};');
    expect(out).toEqual({ ok: true, text: 'var o = { "class": 1, "if": 2 };\n' });
  });

  it("formats UXP code as it is: modern syntax stays", async () => {
    const out = await formatInit("const f=async(x)=>{await x;return {...x}}");
    expect(out).toEqual({
      ok: true,
      text: "const f = async (x) => {\n  await x;\n  return { ...x };\n};\n",
    });
  });

  it("is idempotent", async () => {
    const once = await formatInit("var a=1;if(a){a=2}");
    if (!once.ok) throw new Error("first format failed");
    expect(await formatInit(once.text)).toEqual({ ok: true, text: once.text });
  });

  it("a parse error formats nothing: the message names the line (negative)", async () => {
    expect(await formatInit("var a = 1;\nvar = ;")).toEqual({
      ok: false,
      message: "Nothing was formatted: line 2: Unexpected token",
    });
  });

  it("an unterminated string is a parse error too (negative)", async () => {
    const out = await formatInit("var s = 'oops");
    expect(out.ok).toBe(false);
  });

  it("an empty or blank script stays as it is", async () => {
    expect(await formatInit("")).toEqual({ ok: true, text: "" });
    expect(await formatInit("  \n")).toEqual({ ok: true, text: "  \n" });
  });
});
