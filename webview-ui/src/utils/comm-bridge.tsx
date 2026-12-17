type BridgeHandler<T> = (payload: T) => void | Promise<void>;

/**
 * `window.uxpHost` is injected by UXP when requiredPermissions.webview.enableMessageBridge is set
 * in manifest.ts, so this only works inside the plugin panel, not a plain browser tab.
 */
export class CommClientBridge<Incoming, Outgoing> {
  readonly handlers: Map<string, Function>;
  constructor() {
    this.handlers = new Map();
    window.addEventListener("message", (ev: MessageEvent) => {
      const { action, payload } = ev.data;
      const handler = this.handlers.get(action);
      if (handler) {
        handler(payload);
      }
    });
  }
  sendToClient<K extends keyof Outgoing>(
    action: K,
    ...args: Outgoing[K] extends undefined ? [] : [payload: Outgoing[K]]
  ) {
    const payload = args[0] ?? null;
    (window as any).uxpHost.postMessage({ action, payload });
  }

  registerReceiver<K extends keyof Incoming>(action: K, handler: BridgeHandler<Incoming[K]>) {
    this.handlers.set(action as string, handler as Function);
  }

  unregisterReceiver<K extends keyof Incoming>(action: K) {
    this.handlers.delete(action as string);
  }
}
