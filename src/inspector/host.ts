import fs from "fs";
import type { DictionaryStatusMessage } from "../../types/messages";
import { getDataFolder, inFolder } from "../console/data-folder";
import { runDictionary } from "../console/run-script";
import {
  DICTIONARY_FILE,
  createDictionaryStore,
  type DictionaryFiles,
  type DictionaryStatus,
  type DictionaryStore,
} from "./dictionary-store";

/**
 * A file:// URL the page can fetch. A UNC path, `\\server\share\…`, becomes
 * `file://server/share/…`.
 */
export function fileUrl(nativePath: string): string {
  const unc = /^[\\/]{2}([^\\/]+)[\\/](.*)$/.exec(nativePath);
  if (unc) {
    const rest = unc[2].replace(/\\/g, "/").split("/").map(encodeURIComponent).join("/");
    return `file://${encodeURIComponent(unc[1])}/${rest}`;
  }
  const parts = nativePath.replace(/\\/g, "/").split("/");
  const encoded = parts.map((p, i) =>
    i === 0 && /^[A-Za-z]:$/.test(p) ? p : encodeURIComponent(p),
  );
  const path = encoded.join("/");
  return path.startsWith("/") ? `file://${path}` : `file:///${path}`;
}

/**
 * The URL carries the class list's hash and the DOM's time, so the page never gets an older copy
 * from its cache after a rebuild.
 */
export function statusMessage(
  status: DictionaryStatus,
  folder: string | null,
): DictionaryStatusMessage {
  if (status.state !== "ready") return status;
  const { meta } = status;
  const url =
    status.cached && folder !== null
      ? `${fileUrl(inFolder(folder, DICTIONARY_FILE))}?h=${encodeURIComponent(meta.classListHash)}&t=${encodeURIComponent(meta.domTime ?? "")}`
      : null;
  return {
    state: "ready",
    url,
    appVersion: meta.appVersion,
    domName: meta.domName ?? "",
    domTime: meta.domTime ?? "",
    classListHash: meta.classListHash,
    classes: status.classes,
    stale: status.stale,
  };
}

export interface DictionaryFs {
  readFileSync(path: string, options: { encoding: string }): string | ArrayBuffer;
  writeFileSync(path: string, data: string, options: { encoding: string }): unknown;
}

export function folderFiles(fsys: DictionaryFs, folder: string): DictionaryFiles {
  return {
    read(name) {
      try {
        const text = fsys.readFileSync(inFolder(folder, name), { encoding: "utf-8" });
        return typeof text === "string" ? text : null;
      } catch {
        return null;
      }
    },
    write(name, text) {
      fsys.writeFileSync(inFolder(folder, name), text, { encoding: "utf-8" });
    },
  };
}

/**
 * `status` starts a check only when nothing has run yet, `retry` always checks again and
 * `regenerate` rebuilds. A request during a run joins that run.
 */
export function answerDictionaryRequest(
  store: Pick<DictionaryStore, "ensure" | "status">,
  folder: string | null,
  action: "status" | "retry" | "regenerate",
  send: (message: DictionaryStatusMessage) => void,
): void {
  if (action === "status") {
    const status = store.status();
    if (status !== null) {
      send(statusMessage(status, folder));
      return;
    }
  }
  void store.ensure(action === "regenerate");
}

export function isDictionaryBusy(): boolean {
  return instance?.store.isBusy() ?? false;
}

let instance: { store: DictionaryStore; folder: string | null } | null = null;

/**
 * The one store, made on first use. It outlives a page reload, so `send` must deliver to whichever
 * page is current.
 */
export function getDictionaryStore(send: (message: DictionaryStatusMessage) => void): {
  store: DictionaryStore;
  folder: string | null;
} {
  if (instance === null) {
    const folder = getDataFolder();
    const store = createDictionaryStore({
      run: runDictionary,
      files: folder === null ? null : folderFiles(fs, folder),
      onStatus: (status) => send(statusMessage(status, folder)),
    });
    instance = { store, folder };
  }
  return instance;
}
