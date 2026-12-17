/** Import nothing from CC3 here: this moves to a shared package later. */

/** The optional parts of a report, one switch each. `features` is every usage count. */
export type TelemetryField = "versions" | "coinstalled" | "features";
export const TELEMETRY_FIELDS: readonly TelemetryField[] = ["versions", "coinstalled", "features"];

export interface TelemetryChoice {
  /** False for "Share nothing" and for basic usage off in Preferences; `fields` is then empty. */
  share: boolean;
  fields: TelemetryField[];
}

/** The host holds the URLs, so the page can open nothing else. */
export type TelemetryLink = "privacy" | "newsletter" | "notice";
export const TELEMETRY_LINKS: readonly TelemetryLink[] = ["privacy", "newsletter", "notice"];

/** Sent by the host at panel start and after every change. */
export interface TelemetryView {
  /**
   * What the form asks about: everything before the first choice, then only what an update adds
   * (KTM-D04). Null: no form.
   */
  ask: TelemetryField[] | null;
  offered: TelemetryField[];
  choice: TelemetryChoice | null;
  features: { name: string; description: string }[];
  installId: string | null;
  /** The server has not confirmed a withdrawal yet. It is sent again at each start. */
  forgetPending: boolean;
  lastSent: { date: string; body: string } | null;
  /** The server's code for a security notice, until the user dismisses it. */
  notice: number | null;
  /** The form adds the beta note. */
  beta: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export const isTelemetryField = (v: unknown): v is TelemetryField =>
  typeof v === "string" && (TELEMETRY_FIELDS as readonly string[]).includes(v);

export const isTelemetryLink = (v: unknown): v is TelemetryLink =>
  typeof v === "string" && (TELEMETRY_LINKS as readonly string[]).includes(v);

export function toFields(v: unknown): TelemetryField[] | null {
  if (!Array.isArray(v)) return null;
  return TELEMETRY_FIELDS.filter((f) => v.includes(f));
}

/** An unknown field makes the whole choice invalid, not a narrower one: consent is not guessed. */
export function toTelemetryChoice(v: unknown): TelemetryChoice | null {
  if (!isObj(v) || typeof v.share !== "boolean" || !Array.isArray(v.fields)) return null;
  if (!v.fields.every(isTelemetryField)) return null;
  const fields = toFields(v.fields) ?? [];
  return { share: v.share, fields: v.share ? fields : [] };
}

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Repaired field by field. Null when it is not a view; then there is no form. */
export function toTelemetryView(v: unknown): TelemetryView | null {
  if (!isObj(v)) return null;
  const offered = toFields(v.offered);
  if (offered === null) return null;
  const features = Array.isArray(v.features)
    ? v.features.filter(
        (f): f is { name: string; description: string } =>
          isObj(f) && typeof f.name === "string" && typeof f.description === "string",
      )
    : [];
  const lastSent =
    isObj(v.lastSent) && isDate(v.lastSent.date) && typeof v.lastSent.body === "string"
      ? { date: v.lastSent.date, body: v.lastSent.body }
      : null;
  return {
    ask: v.ask === null ? null : toFields(v.ask),
    offered,
    choice: toTelemetryChoice(v.choice),
    features: features.map(({ name, description }) => ({ name, description })),
    installId: typeof v.installId === "string" ? v.installId : null,
    forgetPending: v.forgetPending === true,
    lastSent,
    notice: typeof v.notice === "number" && Number.isInteger(v.notice) ? v.notice : null,
    beta: v.beta === true,
  };
}
