import { useCallback, useEffect, useRef, useState } from "react";
import type { Dictionary } from "../../../types/dictionary";
import type { DictionaryStatusMessage } from "../../../types/messages";
import { guarded, toDictionaryStatus, toDictionaryText } from "../../../types/guards";
import { correctDictionary } from "../components/inspector/corrections";
import { bridge } from "../utils/bridge";
import { parseDictionary } from "../utils/dictionary";

/** Shown when the dictionary could not be read even after one rebuild. */
export const DICTIONARY_UNREADABLE =
  "The scripting dictionary could not be read. Generate it again to retry.";

export interface DictionaryState {
  status: DictionaryStatusMessage | null;
  /** With CC3's corrections. */
  dictionary: Dictionary | null;
  readError: string | null;
}

/**
 * On `ready` the page fetches the cache file itself. It asks over the bridge when the
 * fetch fails or there is no file. A dictionary that does not parse is rebuilt once. A
 * second failure is reported, so it never loops.
 *
 * Call it before the effect that sends PANEL_READY, so that its receivers are already listening.
 */
export function useDictionary(fetchText: (url: string) => Promise<string> = fetchFileText) {
  const [state, setState] = useState<DictionaryState>({
    status: null,
    dictionary: null,
    readError: null,
  });
  /** The hash of the dictionary being loaded. An answer for an older one is dropped. */
  const expected = useRef<string | null>(null);
  const rebuiltOnce = useRef(false);

  const accept = useCallback((text: string | null, hash: string) => {
    if (expected.current !== hash) return;
    const read = text === null ? null : parseDictionary(text, hash);
    if (read) {
      const dictionary = correctDictionary(read);
      // A good read allows one automatic rebuild for the next dictionary.
      rebuiltOnce.current = false;
      setState((s) => ({ ...s, dictionary, readError: null }));
      return;
    }
    if (!rebuiltOnce.current) {
      rebuiltOnce.current = true;
      // The rebuilt dictionary has the same hash. Forget it, so that the new one is fetched.
      expected.current = null;
      bridge.sendToClient("DICTIONARY_REQUEST", { action: "regenerate" });
      return;
    }
    setState((s) => ({ ...s, readError: DICTIONARY_UNREADABLE }));
  }, []);

  useEffect(() => {
    bridge.registerReceiver(
      "DICTIONARY_STATUS",
      guarded("DICTIONARY_STATUS", (payload: unknown) => {
        const status = toDictionaryStatus(payload);
        if (!status) {
          console.warn("[cc3] Ignored malformed DICTIONARY_STATUS:", payload);
          return;
        }
        setState((s) => {
          if (status.state !== "ready")
            return { status, dictionary: s.dictionary, readError: null };
          // A new class list replaces the dictionary. A repeated one keeps it.
          const same = s.dictionary?.classListHash === status.classListHash;
          return { status, dictionary: same ? s.dictionary : null, readError: s.readError };
        });
        // A generation makes a new dictionary even when the class list is the same, so the next
        // ready must fetch it again.
        if (status.state === "generating") expected.current = null;
        if (status.state !== "ready") return;
        const hash = status.classListHash;
        if (expected.current === hash) return;
        expected.current = hash;
        if (status.url === null) {
          bridge.sendToClient("DICTIONARY_DATA_REQUEST");
          return;
        }
        withTimeout(fetchText(status.url), FETCH_TIMEOUT_MS).then(
          (text) => accept(text, hash),
          () => {
            if (expected.current === hash) bridge.sendToClient("DICTIONARY_DATA_REQUEST");
          },
        );
      }),
    );
    bridge.registerReceiver(
      "DICTIONARY_DATA",
      guarded("DICTIONARY_DATA", (payload: unknown) => {
        const text = toDictionaryText(payload);
        if (text === undefined) {
          console.warn("[cc3] Ignored malformed DICTIONARY_DATA");
          return;
        }
        if (expected.current !== null) accept(text, expected.current);
      }),
    );
    return () => {
      bridge.unregisterReceiver("DICTIONARY_STATUS");
      bridge.unregisterReceiver("DICTIONARY_DATA");
    };
  }, [accept, fetchText]);

  const retry = useCallback(() => {
    bridge.sendToClient("DICTIONARY_REQUEST", { action: "retry" });
  }, []);
  const regenerate = useCallback(() => {
    rebuiltOnce.current = false;
    expected.current = null;
    bridge.sendToClient("DICTIONARY_REQUEST", { action: "regenerate" });
  }, []);

  return { ...state, retry, regenerate };
}

/** After this long, the page asks over the bridge instead. */
export const FETCH_TIMEOUT_MS = 10000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

async function fetchFileText(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok && res.status !== 0) throw new Error(`HTTP ${res.status}`);
  return res.text();
}
