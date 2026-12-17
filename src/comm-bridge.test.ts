import { describe, expect, it, vi } from "vite-plus/test";
import { CommHostBridge } from "./comm-bridge";
import { CommClientBridge } from "../webview-ui/src/utils/comm-bridge";
import type { ID_to_UI, UI_to_ID } from "../types/messages";

/**
 * Real UXP wires the two `postMessage`s across two JS contexts; this test hand-wires the mocked
 * ones together, so the real {action, payload} shapes of both bridges are exercised.
 */
describe("host <-> client message bridge contract", () => {
  it("delivers a client -> host message and the host -> client reply", () => {
    const webviewEl = document.createElement("div");
    webviewEl.id = "webview";
    document.body.appendChild(webviewEl);

    // Host -> client: real UXP delivers this into the client's `window`
    // as a MessageEvent with `.data`.
    (webviewEl as any).postMessage = vi.fn((msg: unknown) => {
      window.dispatchEvent(new MessageEvent("message", { data: msg }));
    });

    // Client -> host: real UXP delivers this into the host's <webview>
    // element as a 'message' event whose `.message` is a JSON string.
    (window as any).uxpHost = {
      postMessage: vi.fn((msg: unknown) => {
        const ev = new Event("message") as any;
        ev.message = JSON.stringify(msg);
        webviewEl.dispatchEvent(ev);
      }),
    };

    const host = new CommHostBridge<UI_to_ID, ID_to_UI>("webview");
    const client = new CommClientBridge<ID_to_UI, UI_to_ID>();

    const onPing = vi.fn();
    host.registerReceiver("PING", onPing);

    const onPong = vi.fn();
    client.registerReceiver("PONG", onPong);

    client.sendToClient("PING");
    expect(onPing).toHaveBeenCalledWith(null);

    host.sendToClient("PONG", "hello from host");
    expect(onPong).toHaveBeenCalledWith("hello from host");
  });
});
