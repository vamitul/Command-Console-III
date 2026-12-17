import { describe, expect, it } from "vite-plus/test";
import { resultPath } from "./result-path";

const prop = (name: string) => ({ kind: "prop", name });
const call = (name: string) => ({ kind: "call", name });
const index = { kind: "index" };

describe("resultPath", () => {
  it("a plain chain from app", () => {
    expect(resultPath("app.activeWindow.activePage.side")).toEqual({
      root: "app",
      steps: [prop("activeWindow"), prop("activePage"), prop("side")],
    });
  });

  it("indexes, string keys and method calls", () => {
    expect(resultPath(`app.documents[0].pages.item(2)["side"]`)).toEqual({
      root: "app",
      steps: [prop("documents"), index, prop("pages"), call("item"), prop("side")],
    });
    expect(resultPath("doc.pages.everyItem().side")?.steps).toEqual([
      prop("pages"),
      call("everyItem"),
      prop("side"),
    ]);
  });

  it("the last statement's value, past declarations and semicolons", () => {
    expect(
      resultPath("var d = app.activeDocument;\nd.documentPreferences.pageBinding;\nvar x = 1;;"),
    ).toEqual({
      root: "d",
      steps: [prop("documentPreferences"), prop("pageBinding")],
    });
  });

  it("a top-level return (UXP), an await, an assignment's right side, a sequence's last", () => {
    expect(resultPath("const p = app.activeWindow.activePage;\nreturn p.side;")).toEqual({
      root: "p",
      steps: [prop("side")],
    });
    expect(resultPath("await app.activeDocument.save()")?.steps).toEqual([
      prop("activeDocument"),
      call("save"),
    ]);
    expect(resultPath("$M.s = page.side")).toEqual({ root: "page", steps: [prop("side")] });
    expect(resultPath("a.b, page.side")).toEqual({ root: "page", steps: [prop("side")] });
    expect(resultPath("page?.side")).toEqual({ root: "page", steps: [prop("side")] });
  });

  it("a $M value read back has the path $M.s — nothing says where it was stored from", () => {
    expect(resultPath("$M.s")).toEqual({ root: "$M", steps: [prop("s")] });
  });

  it("a path that starts at a call or a literal has no root", () => {
    expect(resultPath("getPage().side")).toEqual({ steps: [prop("side")] });
    expect(resultPath("[a, b][0].side")).toEqual({ steps: [index, prop("side")] });
  });

  it("a call through a computed key starts the path after it", () => {
    expect(resultPath("page[m]().side")).toEqual({ steps: [prop("side")] });
  });

  it("no path: a bare identifier, a literal, a non-expression last statement", () => {
    expect(resultPath("x")).toBeUndefined();
    expect(resultPath("42")).toBeUndefined();
    expect(resultPath("if (a) { a.side }")).toBeUndefined();
    expect(resultPath("for (;;) break;")).toBeUndefined();
    expect(resultPath("")).toBeUndefined();
    expect(resultPath("var s = page.side")).toBeUndefined();
  });

  it("no path for source that does not parse, and nothing throws", () => {
    expect(resultPath("app.activeDocument.")).toBeUndefined();
    expect(resultPath("}{")).toBeUndefined();
  });

  it("a key in a string or comment is not read as a step", () => {
    expect(resultPath('"a.side" // page.side')).toBeUndefined();
  });
});
