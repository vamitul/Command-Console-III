import { afterEach, describe, expect, it } from "vite-plus/test";
import { installContextMenuGuard, isTextInput } from "./context-menu";

function rightClick(el: Element): boolean {
  const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e.defaultPrevented;
}

describe("the context-menu guard", () => {
  let uninstall = () => {};
  afterEach(() => {
    uninstall();
    document.body.innerHTML = "";
  });

  it("stops the native menu on chrome, output and buttons", () => {
    uninstall = installContextMenuGuard();
    document.body.innerHTML =
      '<div id="bar"><button id="b">x</button></div><pre id="out">1</pre><input id="c" type="checkbox">';
    for (const id of ["bar", "b", "out", "c"])
      expect(rightClick(document.getElementById(id)!)).toBe(true);
  });

  it("leaves text inputs their own menu (negative)", () => {
    uninstall = installContextMenuGuard();
    document.body.innerHTML =
      '<input id="t"><input id="n" type="number"><textarea id="a"></textarea>' +
      '<div contenteditable="true"><span id="cm">code</span></div>';
    for (const id of ["t", "n", "a", "cm"])
      expect(rightClick(document.getElementById(id)!)).toBe(false);
  });

  it("contenteditable=false is not a text input (negative)", () => {
    document.body.innerHTML = '<div contenteditable="false"><span id="s">x</span></div>';
    expect(isTextInput(document.getElementById("s"))).toBe(false);
    expect(isTextInput(null)).toBe(false);
    document.body.innerHTML =
      '<div contenteditable="true"><div contenteditable="false"><span id="i">x</span></div></div>';
    expect(isTextInput(document.getElementById("i"))).toBe(false);
  });

  it("uninstalled, it stops nothing", () => {
    installContextMenuGuard()();
    document.body.innerHTML = '<div id="d"></div>';
    expect(rightClick(document.getElementById("d")!)).toBe(false);
  });
});
