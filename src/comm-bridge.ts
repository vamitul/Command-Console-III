interface UXPHTMLWebViewElement extends HTMLElement {
  uxpAllowInspector: string;
  src: string;
  postMessage: (msg: any) => void;
  addEventListener: typeof window.addEventListener;
}

type BridgeHandler<T> = (payload: T) => void | Promise<void>;

export class CommHostBridge<Incoming, Outgoing> {
  readonly webview: UXPHTMLWebViewElement | null;
  readonly handlers: Map<string, Function>;
  constructor(webviewId: string) {
    this.webview = document.getElementById(webviewId) as UXPHTMLWebViewElement;
    this.handlers = new Map();
    this.webview?.addEventListener("message", (ev: any) => {
      const { action, payload } = JSON.parse(ev.message);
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
    if (this.webview) {
      const payload = args[0] ?? null;
      this.webview.postMessage({ action, payload });
    }
  }

  registerReceiver<K extends keyof Incoming>(action: K, handler: BridgeHandler<Incoming[K]>) {
    this.handlers.set(action as string, handler as Function);
  }

  unregisterReceiver<K extends keyof Incoming>(action: K) {
    this.handlers.delete(action as string);
  }
}
