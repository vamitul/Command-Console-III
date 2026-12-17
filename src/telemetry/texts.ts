import type { TelemetryField, TelemetryLink } from "../../types/telemetry-protocol";

/**
 * The texts are short on purpose. Changing any of them after a release means raising
 * CONSENT_VERSION, which every report carries. texts.test.ts fails until it is raised.
 */
export const CONSENT_VERSION = 1;

export const FORM_TEXT = {
  title: "Usage data",
  intro:
    "Help decide what to improve next by sharing a few usage numbers with Krommatine. Nothing is sent unless you choose to.",
  beta: "This is a beta: usage numbers show which new features work. It works the same either way.",
  main: "Share usage data",
  /** What every report holds, so it is on whenever anything is shared. */
  basic: { label: "Basic usage", detail: "helps count how many people use the plugin" },
  ok: "OK",
  /** Shown when a version adds a new kind of data: only that is asked about. */
  askAgain: "This version can also share:",
  later: "You can change these settings any time in the Preferences dialog.",
  /** Shown while the main switch is turned off and not yet applied. */
  erase: "Turning this off erases what was sent.",
  erasePending: "Erasing what was sent: waiting for the server.",
  installId: "Install ID",
  lastSent: "Last report",
  noneSent: "No report sent yet",
} as const;

export const FIELD_TEXT: Record<TelemetryField, { label: string; detail: string }> = {
  features: {
    label: "Feature use",
    detail: "how often each feature is used, never what you run",
  },
  versions: { label: "Versions", detail: "of the plugin, InDesign and your system" },
  coinstalled: { label: "Other Krommatine plugins", detail: "which ones are installed" },
};

/**
 * The texts are fixed here and never come from the server, which sends only a code. An
 * unknown code shows nothing.
 */
export const NOTICE_TEXT: Record<number, string> = {
  1: "Krommatine had a security incident involving plugin usage data.",
  2: "Krommatine had a security incident involving contact details.",
};

/**
 * The page sends only a link's name, and the host opens the URL from here. Krommatine's pages, about
 * Krommatine's endpoint: a build sending usage data elsewhere links its own.
 */
export const LINK_URL: Record<TelemetryLink, string> = {
  privacy: "https://www.krommatine.eu/privacy",
  notice: "https://www.krommatine.eu/notice",
  newsletter: "https://www.krommatine.eu/",
};
export const LINK_TEXT: Record<TelemetryLink, string> = {
  privacy: "Privacy policy",
  notice: "What happened",
  newsletter: "Newsletter",
};
