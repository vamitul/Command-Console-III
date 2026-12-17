import { shell } from "uxp";

// Krommatine's site, like the name, the icon and the signature: a fork you distribute replaces them.
export const WEBSITE_URL = "https://www.krommatine.eu/";

export const DOCS_URL = "https://www.krommatine.eu/plugins/command-console-iii/";

/**
 * Needs the manifest's launchProcess https scheme. A refusal (permission, a declined consent
 * prompt) is warned and goes no further (R26): a rejected openExternal must not surface as an
 * unhandled rejection in InDesign.
 */
export function openExternal(url: string): void {
  const warn = (err: unknown) => console.warn("[cc3] Could not open", url, err);
  try {
    void Promise.resolve(shell.openExternal(url)).catch(warn);
  } catch (err) {
    warn(err);
  }
}
