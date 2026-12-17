/// <reference types="indesign-uxp-types" />
/**
 * Fixes to Adobe's declarations, which indesign-uxp-types loads.
 *
 * `fs` cannot be fixed here, because it uses `export =`. Adobe requires a callback for unlink and
 * mkdir, but without one UXP returns a promise, so the callers that need it cast `fs`.
 */
declare module "*?raw" {
  const text: string;
  export default text;
}

declare module "uxp" {
  namespace storage {
    /** Adobe declares the FileSystemProvider class but not the instance. */
    const localFileSystem: FileSystemProvider;
    interface FileSystemProvider {
      /** Adobe declares `any`. */
      createEntryWithUrl(
        url: string,
        options?: { type?: symbol; overwrite?: boolean },
      ): Promise<Entry>;
    }
  }
  interface Shell {
    /** Adobe also requires the consent text; UXP takes the URL alone. */
    openExternal(url: string): Promise<string>;
  }
  interface EntryPoints {
    /** Adobe types `panels` as an array and every hook as required; it is a map by panel id. */
    setup(entrypoints: Record<string, unknown>): void;
  }
}
