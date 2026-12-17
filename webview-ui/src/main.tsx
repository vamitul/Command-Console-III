import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { PreferencesView } from "./views/PreferencesView";
import "./index.css";
import { bridge } from "./utils/bridge";
import { installProbe } from "./utils/probe";
import { installContextMenuGuard } from "./utils/context-menu";

async function start() {
  // The Preferences dialog loads this same bundle through prefs.html.
  const prefs = document.body.dataset.view === "prefs";
  // Only the dev server has the mock host: the release build must not carry it. It is
  // awaited, so the first RESTORE_STATE finds a host.
  if (import.meta.env.DEV && !("uxpHost" in window)) {
    const mock = await import("./dev/mock-host");
    // In the browser the dialog is an iframe of the panel and talks to its parent.
    if (prefs) mock.installPrefsFrameShim();
    else mock.installMockHost();
  }
  // Compiled out of the release build.
  if (__CC3_PROBE__) installProbe(bridge);
  // Leaves the webview's own right-click menu only in text inputs.
  installContextMenuGuard();
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <div className="bg-panel-background-500 w-full h-full">
        {prefs ? <PreferencesView /> : <App />}
      </div>
    </StrictMode>,
  );
}

void start();
