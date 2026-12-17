import {
  TELEMETRY_FIELDS,
  toFields,
  type TelemetryChoice,
  type TelemetryField,
  type TelemetryView,
} from "../../types/telemetry-protocol";
import { CONSENT_VERSION, NOTICE_TEXT } from "./texts";

/**
 * The behaviour is in KTM-D02 to KTM-D05, the wire format in KTM-D12 and the collector's README
 * (CC3-T95). This file must not depend on the plugin: it is handed its config and its
 * platform (TelemetryDeps).
 *
 * Nothing is written or sent before the user's choice. The state is one JSON file outside
 * UXP's per-version storage, so every InDesign version shares one ID and one choice.
 */

/** One report a day, so the queue keeps 30 days. */
export const QUEUE_MAX = 30;
/** The collector refuses older reports. */
export const REPORT_MAX_AGE_DAYS = 31;
/** A co-installed plugin is reported while its declaration is at most this old. */
export const PRESENCE_FRESH_DAYS = 30;
/** An older declaration is deleted: its plugin was uninstalled. */
export const PRESENCE_STALE_DAYS = 90;
/** The collector's limit on the co-installed list. */
const COINSTALLED_MAX = 32;

/** The collector's own patterns (its src/schema.ts). One value outside them rejects the report. */
const HEX128 = /^[0-9a-f]{32}$/;
const PLUGIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PLUGIN_VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,6}(-[0-9A-Za-z.]{1,20})?$/;
const INDESIGN_VERSION = /^\d{1,3}(\.\d{1,5}){1,3}$/;
const OS_VERSION = /^\d{1,3}(\.\d{1,6}){0,3}$/;
const PLATFORMS = ["win32", "darwin"];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface TelemetryConfig {
  /** The id to report as. */
  plugin: string;
  endpoint: string;
  /** Sent as `x-ktm-key`: a filter, not security. */
  key: string;
  pluginVersion: string;
  fields: TelemetryField[];
  features: Record<string, { description: string; max: number }>;
  beta: boolean;
  /**
   * Names the state and presence files when it differs from `plugin`: a build that reports under its
   * own id shares the release's consent, ID and queue.
   */
  storeAs?: string;
  /**
   * How often the open day's report is sent before the day closes, so a day is not lost when the
   * plugin never runs again. Each send replaces the collector's row for that day.
   * 0 or absent: a day is sent only once closed.
   */
  openDaySends?: number;
}

/** The collector's limit on sends of one day's report. */
export const SENDS_PER_DAY_MAX = 5;

export interface TelemetryIO {
  /** Make the folder and its `installed` subfolder; false when they are not there after. */
  ensureFolders(): Promise<boolean>;
  /** A file's text, or null when it is missing or unreadable. */
  read(name: string): string | null;
  write(name: string, text: string): boolean;
  /** Settles when the file is gone, or was never there. */
  remove(name: string): Promise<void> | void;
  /** The file names in a subfolder; empty when it is missing. */
  list(dir: string): string[];
}

export interface PostReply {
  status: number;
  /** The reply's JSON, or null when it had none. */
  json: unknown;
}

export interface TelemetryDeps {
  io: TelemetryIO;
  /** POST a JSON body with the headers; rejects on a network failure or timeout. */
  post(url: string, headers: Record<string, string>, body: string): Promise<PostReply>;
  /** The local date, YYYY-MM-DD. */
  today(): string;
  /** 128 random bits as 32 lowercase hex characters. */
  randomId(): string;
  /** With null or any malformed part, the report carries no versions. */
  hostVersions(): { indesign: unknown; platform: unknown; os: unknown } | null;
}

interface Versions {
  plugin: string;
  indesign: string;
  platform: string;
  os: string;
}

export interface Report {
  schema: 1;
  plugin: string;
  id: string;
  date: string;
  consent: { version: number; fields: TelemetryField[] };
  versions?: Versions;
  coinstalled?: string[];
  features?: Record<string, number>;
}

interface Consent {
  version: number;
  share: boolean;
  fields: TelemetryField[];
  /** What the form asked about, so a field added later is asked about once. */
  offered: TelemetryField[];
  /** The day of the choice, kept as the local proof. */
  date: string;
}

interface Day {
  date: string;
  counts: Record<string, number>;
  versions?: Versions;
}

interface Stored {
  consent: Consent | null;
  id: string | null;
  /** Withdrawn IDs, kept until the server confirms the erase. */
  forget: string[];
  day: Day | null;
  queue: Report[];
  lastSent: { date: string; body: string } | null;
  /** The open day's sends so far, and the last body, so an unchanged day is not sent again. */
  openSent: { date: string; n: number; body: string } | null;
  notice: number | null;
  /** Dismissed notice codes, not shown again. */
  noticesSeen: number[];
}

const empty = (): Stored => ({
  consent: null,
  id: null,
  forget: [],
  day: null,
  queue: [],
  lastSent: null,
  openSent: null,
  notice: null,
  noticesSeen: [],
});

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isDate = (v: unknown): v is string => typeof v === "string" && DATE.test(v);
const isId = (v: unknown): v is string => typeof v === "string" && HEX128.test(v);

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/** Undefined when the collector would refuse any part. */
export function toVersions(plugin: string, host: ReturnType<TelemetryDeps["hostVersions"]>) {
  if (!host) return undefined;
  const { indesign, platform, os } = host;
  if (!PLUGIN_VERSION.test(plugin)) return undefined;
  if (typeof indesign !== "string" || !INDESIGN_VERSION.test(indesign)) return undefined;
  if (typeof platform !== "string" || !PLATFORMS.includes(platform)) return undefined;
  if (typeof os !== "string" || !OS_VERSION.test(os)) return undefined;
  return { plugin, indesign, platform, os };
}

function toConsent(v: unknown): Consent | null {
  if (!isObj(v) || typeof v.share !== "boolean" || !isDate(v.date)) return null;
  const fields = toFields(v.fields);
  const offered = toFields(v.offered);
  if (fields === null || offered === null) return null;
  const version = Number.isInteger(v.version) ? (v.version as number) : CONSENT_VERSION;
  return { version, share: v.share, fields: v.share ? fields : [], offered, date: v.date };
}

function toCounts(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObj(v)) return out;
  for (const [k, n] of Object.entries(v)) {
    if (typeof n === "number" && Number.isInteger(n) && n > 0) out[k] = n;
  }
  return out;
}

/** Null for a stored report this client could not have written. */
function toReport(v: unknown): Report | null {
  if (!isObj(v) || v.schema !== 1 || typeof v.plugin !== "string") return null;
  if (!isId(v.id) || !isDate(v.date) || !isObj(v.consent)) return null;
  const fields = toFields(v.consent.fields);
  if (fields === null || !Number.isInteger(v.consent.version)) return null;
  return v as unknown as Report;
}

/** False for a file that another InDesign has not finished writing. */
function isStateText(text: string): boolean {
  try {
    return isObj(JSON.parse(text));
  } catch {
    return false;
  }
}

/** Repaired field by field: one bad field must not lose the rest. */
export function parseStored(text: string | null): Stored {
  if (text === null) return empty();
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return empty();
  }
  if (!isObj(v)) return empty();
  const day = toStoredDay(v.day);
  let consent = toConsent(v.consent);
  // Sharing without a usable ID cannot report, so the form asks again.
  if (consent?.share && !isId(v.id)) consent = null;
  const allowed = consent?.share ? consent.fields : null;
  return {
    consent,
    id: consent?.share ? (v.id as string) : null,
    forget: Array.isArray(v.forget) ? v.forget.filter(isId) : [],
    // Without sharing nothing counts or waits. With it, the queue keeps only the fields allowed now.
    day: allowed ? day : null,
    queue: allowed ? toStoredQueue(v.queue, allowed) : [],
    lastSent: toLastSent(v.lastSent),
    openSent: allowed ? toOpenSent(v.openSent) : null,
    notice: typeof v.notice === "number" && v.notice in NOTICE_TEXT ? v.notice : null,
    noticesSeen: Array.isArray(v.noticesSeen)
      ? v.noticesSeen.filter((n): n is number => typeof n === "number")
      : [],
  };
}

function toStoredDay(day: unknown): Stored["day"] {
  if (!isObj(day) || !isDate(day.date)) return null;
  return {
    date: day.date,
    counts: toCounts(day.counts),
    ...(isObj(day.versions) ? { versions: day.versions as unknown as Versions } : {}),
  };
}

function toStoredQueue(queue: unknown, allowed: readonly TelemetryField[]): Report[] {
  if (!Array.isArray(queue)) return [];
  return queue
    .map(toReport)
    .filter((r): r is Report => r !== null)
    .map((r) => narrowReport(r, allowed));
}

function toLastSent(v: unknown): Stored["lastSent"] {
  return isObj(v) && isDate(v.date) && typeof v.body === "string"
    ? { date: v.date, body: v.body }
    : null;
}

function toOpenSent(v: unknown): Stored["openSent"] {
  return isObj(v) && isDate(v.date) && Number.isInteger(v.n) && typeof v.body === "string"
    ? { date: v.date, n: v.n as number, body: v.body }
    : null;
}

function narrowReport(r: Report, allowed: readonly TelemetryField[]): Report {
  const fields = r.consent.fields.filter((f) => allowed.includes(f));
  const out: Report = { ...r, consent: { ...r.consent, fields } };
  if (!fields.includes("versions")) delete out.versions;
  if (!fields.includes("coinstalled")) delete out.coinstalled;
  if (!fields.includes("features")) delete out.features;
  return out;
}

export interface Telemetry {
  start(): Promise<void>;
  /** Called hourly. On a new day it closes the previous day's report and sends it. */
  tick(): Promise<void>;
  view(): TelemetryView;
  answer(choice: TelemetryChoice): Promise<void>;
  change(choice: TelemetryChoice): Promise<void>;
  count(feature: string): void;
  dismissNotice(): void;
  onChange(listener: () => void): void;
}

const INSTALLED_DIR = "installed";

export function createTelemetry(config: TelemetryConfig, deps: TelemetryDeps): Telemetry {
  const { io } = deps;
  const fileKey = config.storeAs ?? config.plugin;
  const STATE_FILE = () => `${fileKey}.json`;
  const presenceFile = () => `${INSTALLED_DIR}/${fileKey}.json`;
  // One of the collector's sends stays free for the closing report.
  const openDaySends = Math.max(0, Math.min(config.openDaySends ?? 0, SENDS_PER_DAY_MAX - 1));
  const offered = TELEMETRY_FIELDS.filter((f) => config.fields.includes(f));
  const featureNames = Object.keys(config.features);
  let listener: (() => void) | null = null;
  const changed = () => {
    try {
      listener?.();
    } catch (e) {
      console.warn("[telemetry] the change listener failed:", e);
    }
  };

  const load = (): Stored => parseStored(io.read(STATE_FILE()));
  /**
   * Reads the file again first, because another InDesign may have written it. An unreadable file is
   * being written by another one and is never replaced, or a choice or a waiting erase could be lost.
   * Returns null when nothing was written.
   */
  const update = (fn: (s: Stored) => void): Stored | null => {
    const text = io.read(STATE_FILE());
    if (text !== null && !isStateText(text)) {
      console.warn("[telemetry] the state file is unreadable; nothing changed");
      return null;
    }
    const s = parseStored(text);
    fn(s);
    return io.write(STATE_FILE(), JSON.stringify(s)) ? s : null;
  };

  const sharing = (s: Stored) => s.consent?.share === true && s.id !== null;
  const allows = (s: Stored, f: TelemetryField) =>
    sharing(s) && (s.consent?.fields.includes(f) ?? false);

  const declare = (today: string) => {
    io.write(presenceFile(), JSON.stringify({ plugin: config.plugin, seen: today }));
  };
  const undeclare = () => io.remove(presenceFile());

  const coinstalled = (today: string): string[] => {
    const out: string[] = [];
    for (const name of io.list(INSTALLED_DIR)) {
      if (!name.endsWith(".json")) continue;
      let v: unknown;
      try {
        v = JSON.parse(io.read(`${INSTALLED_DIR}/${name}`) ?? "null");
      } catch {
        v = null;
      }
      if (!isObj(v) || typeof v.plugin !== "string" || !isDate(v.seen)) continue;
      if (!PLUGIN_ID.test(v.plugin) || v.plugin === config.plugin || v.plugin === fileKey) continue;
      const age = daysBetween(v.seen, today);
      if (age > PRESENCE_STALE_DAYS) void io.remove(`${INSTALLED_DIR}/${name}`);
      else if (age <= PRESENCE_FRESH_DAYS && !out.includes(v.plugin)) out.push(v.plugin);
    }
    return out.sort().slice(0, COINSTALLED_MAX);
  };

  const buildReport = (s: Stored, day: Day, today: string): Report | null => {
    if (!s.consent || s.id === null) return null;
    const fields = s.consent.fields;
    const report: Report = {
      schema: 1,
      plugin: config.plugin,
      id: s.id,
      date: day.date,
      consent: { version: s.consent.version, fields: [...fields] },
    };
    if (fields.includes("versions") && day.versions) report.versions = day.versions;
    if (fields.includes("coinstalled")) report.coinstalled = coinstalled(today);
    if (fields.includes("features")) {
      const features: Record<string, number> = {};
      for (const name of featureNames) {
        const n = day.counts[name];
        if (n) features[name] = Math.min(n, config.features[name].max);
      }
      report.features = features;
    }
    return report;
  };

  const rollOver = (s: Stored, today: string) => {
    if (!sharing(s)) {
      s.day = null;
      return;
    }
    if (s.day && s.day.date !== today) {
      const report = buildReport(s, s.day, today);
      if (report) s.queue.push(report);
      if (s.queue.length > QUEUE_MAX) s.queue.splice(0, s.queue.length - QUEUE_MAX);
      s.day = null;
    }
    if (!s.day) s.day = { date: today, counts: {} };
    if (allows(s, "versions")) {
      const versions = toVersions(config.pluginVersion, deps.hostVersions());
      if (versions) s.day.versions = versions;
    } else delete s.day.versions;
  };

  const headers = { "content-type": "application/json", "x-ktm-key": config.key };
  const noticeOf = (json: unknown): number | null =>
    isObj(json) && typeof json.notice === "number" && json.notice in NOTICE_TEXT
      ? json.notice
      : null;
  const errorOf = (json: unknown): string | null =>
    isObj(json) && typeof json.error === "string" ? json.error : null;
  /**
   * The report is settled and leaves the queue: accepted, refused (400), or over the day's limit, when
   * the collector already holds the day.
   */
  const isFinal = (reply: PostReply) =>
    reply.status === 200 ||
    reply.status === 400 ||
    (reply.status === 429 && errorOf(reply.json) === "daily_limit");
  const same = (a: Report, b: Report) => a.id === b.id && a.date === b.date;

  /** Null when the network failed. Also stores the notice that a reply may carry. */
  const send = async (path: string, body: string): Promise<PostReply | null> => {
    let reply: PostReply;
    try {
      reply = await deps.post(`${config.endpoint}${path}`, headers, body);
    } catch {
      return null;
    }
    const notice = noticeOf(reply.json);
    if (notice !== null) {
      update((s) => {
        if (!s.noticesSeen.includes(notice)) s.notice = notice;
      });
      changed();
    }
    return reply;
  };

  /** Withdrawals go first, then the queue, oldest first. Stops at the first reply that is not final. */
  const sendAll = async () => {
    for (const id of load().forget) {
      const reply = await send(
        "/v1/forget",
        JSON.stringify({ schema: 1, plugin: config.plugin, id }),
      );
      // Only the server's confirmation deletes the ID. Until then it is sent again later.
      if (reply === null || reply.status !== 200) return;
      if (!update((s) => void (s.forget = s.forget.filter((x) => x !== id)))) return;
      changed();
    }
    const today = deps.today();
    for (;;) {
      const fresh = (r: Report) => daysBetween(r.date, today) <= REPORT_MAX_AGE_DAYS;
      let s = load();
      if (!s.queue.every(fresh)) {
        const kept = update((st) => {
          st.queue = st.queue.filter(fresh);
        });
        if (!kept) return;
        s = kept;
      }
      const report = s.queue[0];
      if (!report) return sendOpenDay(today);
      if (!sharing(s)) return;
      // The report may have been queued by a build that reports under another id.
      let body = JSON.stringify({ ...report, plugin: config.plugin });
      // The collector already holds this exact report, from when the day was open.
      if (s.openSent?.date === report.date && s.openSent.body === body) {
        if (!update((st) => void (st.queue = st.queue.filter((r) => !same(r, report))))) return;
        continue;
      }
      let reply = await send("/v1/report", body);
      // One co-installed plugin that the collector does not know rejects the whole report, so
      // it is sent again without the list.
      if (
        reply?.status === 400 &&
        errorOf(reply.json) === "bad_coinstalled" &&
        report.coinstalled
      ) {
        // Read again: the user may have changed or withdrawn the choice meanwhile.
        const now = load();
        const current = now.queue.find((r) => r.id === report.id && r.date === report.date);
        if (!sharing(now) || !current) continue;
        const rest: Report = { ...current, plugin: config.plugin };
        delete rest.coinstalled;
        body = JSON.stringify(rest);
        reply = await send("/v1/report", body);
      }
      if (reply === null || !isFinal(reply)) return;
      const accepted = reply.status === 200;
      const done = update((st) => {
        st.queue = st.queue.filter((r) => !same(r, report));
        if (accepted && st.id === report.id) st.lastSent = { date: today, body };
      });
      // The report is still queued, so going round again would send it in a loop.
      if (!done) return;
      if (!accepted) console.warn("[telemetry] a report was refused:", errorOf(reply.json));
      changed();
    }
  };

  /** Sent only when it changed, at most openDaySends times a day. */
  const sendOpenDay = async (today: string) => {
    if (openDaySends === 0) return;
    const s = load();
    if (!sharing(s) || !s.day || s.day.date !== today) return;
    const report = buildReport(s, s.day, today);
    if (!report) return;
    const body = JSON.stringify(report);
    const sent = s.openSent?.date === today ? s.openSent : null;
    if (sent && (sent.n >= openDaySends || sent.body === body)) return;
    const reply = await send("/v1/report", body);
    if (reply === null || !isFinal(reply)) return;
    const accepted = reply.status === 200;
    const done = update((st) => {
      // The choice was withdrawn or the ID changed meanwhile, so this send is not recorded.
      if (st.id !== report.id) return;
      // After a refusal this day is sent only once more, when it closes.
      st.openSent = {
        date: today,
        n: accepted ? (sent?.n ?? 0) + 1 : openDaySends,
        body: accepted ? body : "",
      };
      if (accepted) st.lastSent = { date: today, body };
    });
    if (!done) return;
    if (!accepted)
      console.warn("[telemetry] the open day's report was refused:", errorOf(reply.json));
    changed();
  };

  let sending: Promise<void> | null = null;
  let again = false;
  /** One sender at a time. A request during a run makes it go round once more. */
  const flush = (): Promise<void> => {
    if (sending) {
      again = true;
      return sending;
    }
    sending = (async () => {
      try {
        do {
          again = false;
          await sendAll();
        } while (again);
      } catch (e) {
        console.warn("[telemetry] sending failed:", e);
      } finally {
        sending = null;
      }
    })();
    return sending;
  };

  /** Choices apply one at a time, in the order they were made. */
  let choosing: Promise<void> = Promise.resolve();
  const apply = (next: { share: boolean; fields: TelemetryField[] }): Promise<void> => {
    const run = choosing.then(() => applyNow(next));
    choosing = run.catch(() => {});
    return run;
  };

  const applyNow = async (next: { share: boolean; fields: TelemetryField[] }) => {
    const fields = next.share ? offered.filter((f) => next.fields.includes(f)) : [];
    // Even a "no" is recorded, so the folder must exist.
    if (!(await io.ensureFolders())) {
      console.warn("[telemetry] the telemetry folder could not be made; the choice is not kept");
      return;
    }
    const today = deps.today();
    const written = update((s) => {
      const was = sharing(s);
      // A past day that is still open closes under the choice it was used under.
      if (was) rollOver(s, today);
      s.consent = { version: CONSENT_VERSION, share: next.share, fields, offered, date: today };
      if (next.share && !was) {
        s.id = deps.randomId();
        s.day = null;
        s.queue = [];
        s.lastSent = null;
        s.openSent = null;
      } else if (!next.share && was) {
        // Withdrawal: the server is asked to forget the ID, and everything unsent is dropped.
        if (s.id !== null && !s.forget.includes(s.id)) s.forget.push(s.id);
        s.id = null;
        s.day = null;
        s.queue = [];
        s.lastSent = null;
        s.openSent = null;
      } else if (next.share) {
        // Fields no longer allowed are taken out of the reports that wait.
        s.queue = s.queue.map((r) => narrowReport(r, fields));
        if (s.day && !fields.includes("features")) s.day.counts = {};
      }
      rollOver(s, today);
    });
    if (!written) {
      // The choice is not recorded, so nothing may follow from it, above all no sending.
      console.warn("[telemetry] the choice could not be written");
      return;
    }
    if (next.share) declare(today);
    else await undeclare();
    changed();
    await flush();
  };

  return {
    async start() {
      const s = load();
      if (s.consent === null && s.forget.length === 0) return; // never asked: nothing is written
      const today = deps.today();
      if (sharing(s)) {
        if (!(await io.ensureFolders())) return;
        update((st) => rollOver(st, today));
        declare(today);
      }
      changed();
      await flush();
    },

    async tick() {
      if (!sharing(load())) return flush();
      update((s) => rollOver(s, deps.today()));
      await flush();
    },

    view(): TelemetryView {
      const s = load();
      const asked = s.consent?.offered ?? [];
      const fresh = offered.filter((f) => !asked.includes(f));
      return {
        ask: s.consent === null ? [...offered] : fresh.length ? fresh : null,
        offered: [...offered],
        choice: s.consent ? { share: s.consent.share, fields: [...s.consent.fields] } : null,
        features: featureNames.map((name) => ({
          name,
          description: config.features[name].description,
        })),
        installId: sharing(s) ? s.id : null,
        forgetPending: s.forget.length > 0,
        lastSent: s.lastSent,
        notice: s.notice,
        beta: config.beta,
      };
    },

    async answer(choice) {
      const s = load();
      if (s.consent === null) return apply(choice);
      // Only the new fields were asked about. The others stay as chosen.
      const asked = offered.filter((f) => !s.consent!.offered.includes(f));
      const keep = s.consent.fields.filter((f) => !asked.includes(f));
      const added = choice.share ? choice.fields.filter((f) => asked.includes(f)) : [];
      if (s.consent.share) return apply({ share: true, fields: [...keep, ...added] });
      return apply(choice.share ? { share: true, fields: added } : { share: false, fields: [] });
    },

    change: (choice) => apply(choice),

    count(feature) {
      if (!featureNames.includes(feature)) {
        console.warn(`[telemetry] count of an undeclared feature ${feature} ignored`);
        return;
      }
      if (!allows(load(), "features")) return;
      update((s) => {
        if (!allows(s, "features")) return;
        rollOver(s, deps.today());
        const n = (s.day!.counts[feature] ?? 0) + 1;
        s.day!.counts[feature] = Math.min(n, config.features[feature].max);
      });
    },

    dismissNotice() {
      if (load().notice === null) return;
      update((s) => {
        if (s.notice !== null && !s.noticesSeen.includes(s.notice)) s.noticesSeen.push(s.notice);
        s.notice = null;
      });
      changed();
    },

    onChange(fn) {
      listener = fn;
    },
  };
}
