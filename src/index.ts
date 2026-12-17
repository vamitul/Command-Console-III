import { entrypoints } from "uxp";
import { guarded } from "../types/guards";
import { restoreDock } from "./dock";
import { DOCS_URL, openExternal } from "./external";
import { loadComm } from "./main";

/**
 * Without this, each show() added another loadstop listener, and one page load then ran loadComm
 * once per show.
 */
const hooked = new WeakSet<Element>();
const onLoadStop = guarded("loadstop", () => loadComm("webview"));

entrypoints.setup({
  panels: {
    "eu.krommatine.command-console.panel": {
      menuItems: [
        {
          id: "eu.krommatine.command-console.panel.help",
          label: "Show Documentation",
        },
      ],
      invokeMenu(id: string) {
        if (id === "eu.krommatine.command-console.panel.help") {
          openExternal(DOCS_URL);
        }
      },
      create() {},
      show() {
        const webview = document.getElementById("webview");
        if (!webview || hooked.has(webview)) return;
        hooked.add(webview);
        webview.addEventListener("loadstop", onLoadStop);
      },
      hide() {},
      destroy() {},
    },
  },
});

// After setup, before InDesign's window is up.
guarded("restore dock", () => console.log(`[cc3] restore dock: ${restoreDock()}`))();
