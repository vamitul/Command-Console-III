import { describe, expect, it } from "vite-plus/test";
import { usesSessionMemory } from "./session-memory";
import { parseCommand } from "./awaits";

// A use raises the uxp-no-session-memory toast; a miss leaves a user puzzled by an empty $M, a
// false hit nags a command that never touched it.
describe("usesSessionMemory", () => {
  it.for([
    "$M",
    "$M.x = 1",
    "$M.count++",
    "return $M.doc",
    "const d = $M.doc; d.name",
    "$M['key']",
    "f($M)",
    "({ $M })",
    "({ k: $M.v })",
    "obj[$M.key]",
    "function f() { return $M.x; }\nf()",
    "() => $M",
    "class A { m() { return $M; } }",
    "class A { [$M.k]() {} }",
    "if (!$M.ready) { $M.ready = true; }",
    "await $M.p",
    "({ $M } = src)",
    "#!/usr/bin/env node\n$M.x",
    "this.x; $M.y",
  ])("uses it: %s", (code) => {
    expect(usesSessionMemory(code)).toBe(true);
  });

  it.for([
    "",
    "1 + 1",
    "'$M'",
    "`$M is ${1}`",
    "// $M.x = 1\n1",
    "/* $M */ 1",
    "obj.$M",
    "obj.$M.x",
    "({ $M: 1 })",
    "class A { $M() {} }",
    "class A { $M = 1 }",
    "$M: for (;;) break $M;",
    "$Mx",
    "a$M",
    "M",
  ])("does not use it (negative): %s", (code) => {
    expect(usesSessionMemory(code)).toBe(false);
  });

  it.for([
    "const $M = {}; $M.x = 1",
    "let $M; $M",
    "var $M = 1; $M",
    "function $M() {} $M()",
    "function f($M) { return $M; }",
    "(($M) => $M)(1)",
    "const { $M } = src; $M",
    "const [a, $M] = xs; $M",
    "const { k: [$M] } = src; $M",
    "const { ...$M } = src; $M",
    "function f($M = 1) { return $M; }",
    "try {} catch ($M) { $M }",
    "class $M {} new $M()",
  ])("its own $M, declared in the command (negative): %s", (code) => {
    expect(usesSessionMemory(code)).toBe(false);
  });

  it("source that does not parse is answered false: its compile error is the message", () => {
    expect(usesSessionMemory("$M.x = (")).toBe(false);
  });
});

describe("usesSessionMemory given a parsed command", () => {
  it("reads the tree it is given, not the source: no second parse", () => {
    const ast = parseCommand("$M.x = 1");
    expect(usesSessionMemory("1 + 1", ast)).toBe(true);
    expect(usesSessionMemory("$M.x = 1", parseCommand("1 + 1"))).toBe(false);
  });

  it("a command that did not parse (null tree) is no use", () => {
    expect(usesSessionMemory("$M.x = ", null)).toBe(false);
    expect(usesSessionMemory("$M.x = ")).toBe(false);
  });
});
