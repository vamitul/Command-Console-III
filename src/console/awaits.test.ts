import { describe, expect, it } from "vite-plus/test";
import { parseCommand, topLevelAwaits } from "./awaits";

// The engine runs a command with no top-level await as a plain synchronous body, so the check must
// never miss a real one (the body would not compile) and should not see one where there is none.
describe("topLevelAwaits", () => {
  it.for([
    "await x",
    "const a = await f();\na",
    "for await (const v of xs) {}",
    "if (c) { await x; }",
    "f(await x)",
    "class A { [await k]() {} }",
    "try { } finally { await x }",
    "x ? await a : b",
    "return await p;",
    "#!/usr/bin/env node\nawait x",
  ])("awaits: %s", (code) => {
    expect(topLevelAwaits(code)).toBe(true);
  });

  it.for([
    "",
    "1 + 1",
    "Promise.resolve(1)",
    "const s = 'await x'; s",
    "// await x\n1",
    "/* await x */ 1",
    "`await ${1}`",
    "async function f() { await x; }\nf()",
    "const g = async () => { await x; };\ng()",
    "const o = { async m() { await x; } };\no",
    "class A { async m() { await x; } }",
    "(async () => { for await (const v of xs) {} })()",
    "for (const v of xs) {}",
    "return 5;",
    "x.await",
    "/await/.test(s)",
  ])("does not await (negative): %s", (code) => {
    expect(topLevelAwaits(code)).toBe(false);
  });

  it("source that does not parse is answered true: the async body, as before", () => {
    expect(topLevelAwaits("const ((")).toBe(true);
    expect(topLevelAwaits("return (")).toBe(true);
  });
});

describe("parseCommand", () => {
  it("accepts a command's own top-level await, return and hashbang", () => {
    expect(parseCommand("await 1; return 2")?.body).toHaveLength(2);
    expect(parseCommand("#!x\n1")?.body).toHaveLength(1);
  });

  it("answers null for source that does not parse", () => {
    expect(parseCommand("var = ;")).toBeNull();
    expect(parseCommand("")?.body).toEqual([]);
  });
});
