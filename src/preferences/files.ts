import { storage } from "uxp";
import type { ConsoleEngine } from "../../types/messages";
import { errorMessage } from "../../types/guards";

/**
 * Every outcome is a value, never a throw: the Preferences dialog waits for the answer. The pickers
 * run over the open dialog, which stays usable.
 */

export const MAX_INIT_FILE_BYTES = 1024 * 1024;

export type LoadOutcome =
  | { kind: "text"; text: string; name: string }
  | { kind: "cancelled" }
  | { kind: "error"; message: string };

export type SaveOutcome =
  | { kind: "saved"; name: string }
  | { kind: "cancelled" }
  | { kind: "error"; message: string };

export interface PrefsFiles {
  load(engine: ConsoleEngine): Promise<LoadOutcome>;
  save(engine: ConsoleEngine, text: string): Promise<SaveOutcome>;
}

const TYPES: Record<ConsoleEngine, string[]> = {
  extendscript: ["jsx", "js", "txt"],
  uxp: ["idjs", "js", "txt"],
};
const SUGGESTED: Record<ConsoleEngine, string> = {
  extendscript: "init.jsx",
  uxp: "init.idjs",
};

interface UxpFile {
  name?: unknown;
  read?: (o?: unknown) => Promise<unknown>;
  write?: (data: string, o?: unknown) => Promise<unknown>;
  getMetadata?: () => Promise<{ size?: unknown }>;
}
interface LocalFileSystem {
  getFileForOpening?: (o: { types: string[] }) => Promise<unknown>;
  getFileForSaving?: (name: string, o: { types: string[] }) => Promise<unknown>;
}

const fileSystem = (): LocalFileSystem | null => {
  const fs = (storage as { localFileSystem?: LocalFileSystem } | undefined)?.localFileSystem;
  return fs ?? null;
};

const isFile = (v: unknown): v is UxpFile => typeof v === "object" && v !== null;
const nameOf = (f: UxpFile) => (typeof f.name === "string" ? f.name : "the file");

export const prefsFiles: PrefsFiles = {
  async load(engine) {
    try {
      const fs = fileSystem();
      if (!fs || typeof fs.getFileForOpening !== "function") {
        return { kind: "error", message: "This InDesign cannot open files from here." };
      }
      const picked = await fs.getFileForOpening({ types: TYPES[engine] });
      if (!isFile(picked)) return { kind: "cancelled" };
      const name = nameOf(picked);
      if (typeof picked.read !== "function") {
        return { kind: "error", message: `Could not read ${name}.` };
      }
      // Ask the size before reading it into memory, when the entry can say.
      if (typeof picked.getMetadata === "function") {
        const size = (await picked.getMetadata()).size;
        if (typeof size === "number" && size > MAX_INIT_FILE_BYTES) {
          return { kind: "error", message: tooBig(name) };
        }
      }
      const text = await picked.read();
      if (typeof text !== "string") {
        return { kind: "error", message: `${name} is not a text file.` };
      }
      // An entry that could not tell its size: the text's length is the next best check.
      if (text.length > MAX_INIT_FILE_BYTES) return { kind: "error", message: tooBig(name) };
      return { kind: "text", text, name };
    } catch (e) {
      return { kind: "error", message: `Could not load the file: ${errorMessage(e)}` };
    }
  },

  async save(engine, text) {
    try {
      const fs = fileSystem();
      if (!fs || typeof fs.getFileForSaving !== "function") {
        return { kind: "error", message: "This InDesign cannot save files from here." };
      }
      const picked = await fs.getFileForSaving(SUGGESTED[engine], { types: TYPES[engine] });
      if (!isFile(picked)) return { kind: "cancelled" };
      const name = nameOf(picked);
      if (typeof picked.write !== "function") {
        return { kind: "error", message: `Could not write ${name}.` };
      }
      await picked.write(text);
      return { kind: "saved", name };
    } catch (e) {
      return { kind: "error", message: `Could not save the file: ${errorMessage(e)}` };
    }
  },
};

const tooBig = (name: string) =>
  `${name} is larger than ${MAX_INIT_FILE_BYTES / 1024 / 1024} MB: it was not loaded.`;
