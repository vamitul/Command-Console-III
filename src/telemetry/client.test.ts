import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  createTelemetry,
  daysBetween,
  parseStored,
  PRESENCE_STALE_DAYS,
  QUEUE_MAX,
  toVersions,
  type PostReply,
  type Report,
  type TelemetryConfig,
  type TelemetryDeps,
} from "./client";
import { CONSENT_VERSION } from "./texts";

/** Each rule of KTM-D02 to KTM-D05 and KTM-D12 is a test, with its negative. */

const PLUGIN = "COMMAND_CONSOLE_III";
const CONFIG: TelemetryConfig = {
  plugin: PLUGIN,
  endpoint: "https://telemetry.example",
  key: "build-key",
  pluginVersion: "1.0.0",
  fields: ["versions", "coinstalled", "features"],
  features: {
    console_runs_extendscript: { description: "ES runs", max: 100000 },
    console_runs_uxp: { description: "UXP runs", max: 3 },
    inspector_pages: { description: "Inspector pages", max: 100000 },
  },
  beta: false,
};
const STATE = `${PLUGIN}.json`;
const ID1 = "11111111111111111111111111111111";
const ID2 = "22222222222222222222222222222222";

type Call = { url: string; headers: Record<string, string>; body: unknown };

let files: Map<string, string>;
let folderMade: boolean;
let today: string;
let ids: string[];
let calls: Call[];
/** The collector's next replies, in order; an Error is a network failure. Empty: 200 ok. */
let replies: (PostReply | Error)[];
let deps: TelemetryDeps;

beforeEach(() => {
  files = new Map();
  folderMade = false;
  today = "2026-10-15";
  ids = [ID1, ID2];
  calls = [];
  replies = [];
  vi.spyOn(console, "warn").mockImplementation(() => {});
  deps = {
    io: {
      ensureFolders: async () => (folderMade = true),
      read: (name) => files.get(name) ?? null,
      write: (name, text) => {
        if (!folderMade) return false;
        files.set(name, text);
        return true;
      },
      remove: (name) => void files.delete(name),
      list: (dir) =>
        [...files.keys()]
          .filter((k) => k.startsWith(`${dir}/`))
          .map((k) => k.slice(dir.length + 1)),
    },
    post: async (url, headers, body) => {
      calls.push({ url, headers, body: JSON.parse(body) });
      const next = replies.shift() ?? { status: 200, json: { ok: true } };
      if (next instanceof Error) throw next;
      return next;
    },
    today: () => today,
    randomId: () => ids.shift() ?? "f".repeat(32),
    hostVersions: () => ({ indesign: "20.5.5.119", platform: "win32", os: "10.0.26300" }),
  };
});

const make = (config: TelemetryConfig = CONFIG) => createTelemetry(config, deps);
const stored = () => JSON.parse(files.get(STATE) ?? "null");
const reports = () =>
  calls.filter((c) => c.url.endsWith("/v1/report")).map((c) => c.body as Report);
const forgets = () => calls.filter((c) => c.url.endsWith("/v1/forget")).map((c) => c.body);
const ok: PostReply = { status: 200, json: { ok: true } };

async function dayOfUse(t = make(), fields = CONFIG.fields) {
  await t.answer({ share: true, fields });
  t.count("console_runs_uxp");
  t.count("console_runs_uxp");
  t.count("inspector_pages");
  today = "2026-10-16";
  await t.tick();
  return t;
}

describe("before the choice nothing is written or sent", () => {
  it("start, counts and ticks write no file and send nothing", async () => {
    const t = make();
    await t.start();
    t.count("console_runs_uxp");
    await t.tick();
    expect(files.size).toBe(0);
    expect(calls).toEqual([]);
  });

  it("the view asks every offered field, with no choice and no ID", () => {
    expect(make().view()).toMatchObject({
      ask: ["versions", "coinstalled", "features"],
      choice: null,
      installId: null,
      lastSent: null,
    });
  });
});

describe("Share nothing", () => {
  it("records the choice only: no ID, no presence, nothing sent, the form gone", async () => {
    const t = make();
    await t.answer({ share: false, fields: [] });
    expect(stored().consent).toMatchObject({ share: false, fields: [], version: CONSENT_VERSION });
    expect(stored().id).toBeNull();
    expect(files.has(`installed/${PLUGIN}.json`)).toBe(false);
    expect(calls).toEqual([]);
    expect(t.view()).toMatchObject({ ask: null, choice: { share: false, fields: [] } });
  });

  it("is final: later starts ask nothing and count nothing (negative)", async () => {
    const t = make();
    await t.answer({ share: false, fields: [] });
    await t.start();
    t.count("console_runs_uxp");
    today = "2026-10-20";
    await t.tick();
    expect(t.view().ask).toBeNull();
    expect(stored().day).toBeNull();
    expect(calls).toEqual([]);
  });

  it("a fields list with share off keeps no field (negative)", async () => {
    await make().answer({ share: false, fields: ["features"] });
    expect(stored().consent.fields).toEqual([]);
  });
});

describe("Share basic usage", () => {
  it("makes a random ID, declares the plugin and opens today", async () => {
    const t = make();
    await t.answer({ share: true, fields: ["versions"] });
    expect(stored()).toMatchObject({
      id: ID1,
      consent: { share: true, fields: ["versions"], offered: CONFIG.fields, date: "2026-10-15" },
      day: { date: "2026-10-15", counts: {} },
    });
    expect(JSON.parse(files.get(`installed/${PLUGIN}.json`)!)).toEqual({
      plugin: PLUGIN,
      seen: "2026-10-15",
    });
    expect(t.view()).toMatchObject({ ask: null, installId: ID1 });
  });

  it("the folder that cannot be made keeps no choice (negative)", async () => {
    deps.io.ensureFolders = async () => false;
    const t = make();
    await t.answer({ share: true, fields: [] });
    expect(files.size).toBe(0);
    expect(t.view().ask).not.toBeNull();
  });

  it("nothing is sent for today: a day's report goes on a later day", async () => {
    const t = make();
    await t.answer({ share: true, fields: CONFIG.fields });
    t.count("console_runs_uxp");
    await t.tick();
    expect(reports()).toEqual([]);
  });
});

describe("the day's report", () => {
  it("is sent the next day with every allowed part, exactly the collector's shape", async () => {
    await dayOfUse();
    expect(calls[0].url).toBe("https://telemetry.example/v1/report");
    expect(calls[0].headers).toEqual({
      "content-type": "application/json",
      "x-ktm-key": "build-key",
    });
    expect(reports()).toEqual([
      {
        schema: 1,
        plugin: PLUGIN,
        id: ID1,
        date: "2026-10-15",
        consent: { version: CONSENT_VERSION, fields: ["versions", "coinstalled", "features"] },
        versions: { plugin: "1.0.0", indesign: "20.5.5.119", platform: "win32", os: "10.0.26300" },
        coinstalled: [],
        features: { console_runs_uxp: 2, inspector_pages: 1 },
      },
    ]);
  });

  it("holds only what was allowed: no switch on is ID, date and consent alone (negative)", async () => {
    await dayOfUse(make(), []);
    expect(reports()).toEqual([
      {
        schema: 1,
        plugin: PLUGIN,
        id: ID1,
        date: "2026-10-15",
        consent: { version: 1, fields: [] },
      },
    ]);
  });

  it("without feature use nothing is counted (negative)", async () => {
    await dayOfUse(make(), ["versions"]);
    expect(reports()[0].features).toBeUndefined();
    expect(Object.keys(reports()[0])).not.toContain("features");
  });

  it("a count stops at the feature's max: a higher one would reject the report", async () => {
    const t = make();
    await t.answer({ share: true, fields: ["features"] });
    for (let i = 0; i < 10; i++) t.count("console_runs_uxp");
    today = "2026-10-16";
    await t.tick();
    expect(reports()[0].features).toEqual({ console_runs_uxp: 3 });
  });

  it("an undeclared feature is never counted (negative)", async () => {
    const t = make();
    await t.answer({ share: true, fields: ["features"] });
    t.count("typed_scripts");
    today = "2026-10-16";
    await t.tick();
    expect(reports()[0].features).toEqual({});
  });

  it("versions the collector would refuse are left out, the report kept", async () => {
    deps.hostVersions = () => ({ indesign: "twenty", platform: "linux", os: "10" });
    await dayOfUse(make(), ["versions"]);
    expect(reports()).toHaveLength(1);
    expect(reports()[0].versions).toBeUndefined();
  });

  it("the accepted report is the last one sent, exactly as sent", async () => {
    const t = await dayOfUse();
    const last = t.view().lastSent!;
    expect(last.date).toBe("2026-10-16");
    expect(JSON.parse(last.body)).toEqual(reports()[0]);
  });
});

describe("the queue", () => {
  it("keeps a report on a network failure and sends it at the next start", async () => {
    replies = [new Error("offline")];
    const t = await dayOfUse();
    expect(stored().queue).toHaveLength(1);
    await make().start();
    expect(reports()).toHaveLength(2);
    expect(stored().queue).toEqual([]);
  });

  it.each([401, 413, 415, 429, 500, 503])("keeps it on a %i reply", async (status) => {
    replies = [{ status, json: { ok: false, error: "x" } }];
    await dayOfUse();
    expect(stored().queue).toHaveLength(1);
  });

  it("drops it on a 400: it will never succeed (negative)", async () => {
    replies = [{ status: 400, json: { ok: false, error: "bad_versions" } }];
    const t = await dayOfUse();
    expect(stored().queue).toEqual([]);
    expect(t.view().lastSent).toBeNull();
  });

  it("caps at 30 reports, the oldest dropped", async () => {
    replies = Array.from({ length: 50 }, () => new Error("offline"));
    const t = make();
    await t.answer({ share: true, fields: [] });
    // 2026-11-01, then a day at a time to 2026-12-05: 34 days closed after the first.
    for (let d = 0; d <= QUEUE_MAX + 4; d++) {
      today = new Date(Date.UTC(2026, 10, 1 + d)).toISOString().slice(0, 10);
      await t.tick();
    }
    const queue = stored().queue as Report[];
    expect(queue).toHaveLength(QUEUE_MAX);
    expect(queue[0].date).toBe("2026-11-05");
  });

  it("drops a report older than the collector takes, unsent (negative)", async () => {
    replies = [new Error("offline")];
    await dayOfUse();
    today = "2026-12-01";
    calls = [];
    await make().tick();
    // 2026-10-15's report and 2026-10-16's (closed now) are both past 31 days.
    expect(reports()).toEqual([]);
    expect(stored().queue).toEqual([]);
  });

  it("sends oldest first and stops at the first failure", async () => {
    replies = [new Error("offline"), new Error("offline")];
    const t = make();
    await t.answer({ share: true, fields: [] });
    today = "2026-10-16";
    await t.tick();
    today = "2026-10-17";
    await t.tick();
    calls = [];
    await t.tick();
    expect(reports().map((r) => r.date)).toEqual(["2026-10-15", "2026-10-16"]);
  });

  it("a plugin the collector does not know in the co-installed list: sent again without it", async () => {
    replies = [{ status: 400, json: { ok: false, error: "bad_coinstalled" } }, ok];
    files.set("installed/OTHER.json", JSON.stringify({ plugin: "OTHER", seen: "2026-10-15" }));
    const t = await dayOfUse();
    expect(reports()).toHaveLength(2);
    expect(reports()[0].coinstalled).toEqual(["OTHER"]);
    expect(reports()[1].coinstalled).toBeUndefined();
    expect(stored().queue).toEqual([]);
    expect(JSON.parse(t.view().lastSent!.body).coinstalled).toBeUndefined();
  });
});

describe("other Krommatine plugins declare themselves (Vlad, 2026-10-15)", () => {
  const declare = (plugin: string, seen: string, name = `${plugin}.json`) =>
    files.set(`installed/${name}`, JSON.stringify({ plugin, seen }));

  it("lists fresh declarations, never the plugin itself, sorted", async () => {
    declare("ZED_PLUGIN", "2026-10-10");
    declare("26785cf2", "2026-09-20");
    declare("my.test-build_2", "2026-10-15");
    await dayOfUse(make(), ["coinstalled"]);
    expect(reports()[0].coinstalled).toEqual(["26785cf2", "ZED_PLUGIN", "my.test-build_2"].sort());
  });

  it("leaves out stale and malformed declarations, and deletes the long-stale ones", async () => {
    declare("STALE", "2026-09-01"); // 45 days: not counted, kept
    declare("GONE", "2026-01-01"); // over PRESENCE_STALE_DAYS: deleted
    declare("has spaces", "2026-10-15");
    files.set("installed/garbage.json", "{not json");
    files.set("installed/README.txt", "x");
    await dayOfUse(make(), ["coinstalled"]);
    expect(reports()[0].coinstalled).toEqual([]);
    expect(files.has("installed/STALE.json")).toBe(true);
    expect(files.has("installed/GONE.json")).toBe(false);
    expect(daysBetween("2026-01-01", "2026-10-16")).toBeGreaterThan(PRESENCE_STALE_DAYS);
  });

  it("without the switch the folder is not read (negative)", async () => {
    declare("OTHER", "2026-10-15");
    await dayOfUse(make(), []);
    expect(reports()[0].coinstalled).toBeUndefined();
  });

  it("every start renews this plugin's declaration", async () => {
    const t = make();
    await t.answer({ share: true, fields: [] });
    today = "2026-11-01";
    await make().start();
    expect(JSON.parse(files.get(`installed/${PLUGIN}.json`)!).seen).toBe("2026-11-01");
  });
});

describe("withdrawal", () => {
  it("sends forget, purges the queue and the day, removes the declaration; the ID goes after ok", async () => {
    replies = [new Error("offline")];
    const t = await dayOfUse();
    expect(stored().queue).toHaveLength(1);
    calls = [];
    await t.change({ share: false, fields: [] });
    expect(forgets()).toEqual([{ schema: 1, plugin: PLUGIN, id: ID1 }]);
    expect(reports()).toEqual([]);
    expect(stored()).toMatchObject({ id: null, queue: [], day: null, forget: [], lastSent: null });
    expect(files.has(`installed/${PLUGIN}.json`)).toBe(false);
    expect(t.view()).toMatchObject({ installId: null, forgetPending: false });
  });

  it("offline, the ID waits and is sent again at each start until ok", async () => {
    const t = make();
    await t.answer({ share: true, fields: [] });
    replies = [new Error("offline"), { status: 503, json: { ok: false, error: "paused" } }];
    await t.change({ share: false, fields: [] });
    expect(stored().forget).toEqual([ID1]);
    expect(t.view().forgetPending).toBe(true);
    await make().start(); // 503: still waiting
    expect(stored().forget).toEqual([ID1]);
    await make().start();
    expect(stored().forget).toEqual([]);
    expect(forgets()).toHaveLength(3);
  });

  it("a forget answered 400 is kept: only the server's ok deletes the ID (negative)", async () => {
    const t = make();
    await t.answer({ share: true, fields: [] });
    replies = [{ status: 400, json: { ok: false, error: "bad_shape" } }];
    await t.change({ share: false, fields: [] });
    expect(stored().forget).toEqual([ID1]);
  });

  it("opting in again makes a new ID; the old one is still forgotten", async () => {
    const t = make();
    await t.answer({ share: true, fields: [] });
    replies = [new Error("offline")];
    await t.change({ share: false, fields: [] });
    await t.change({ share: true, fields: [] });
    expect(stored().id).toBe(ID2);
    expect(forgets().map((f) => (f as { id: string }).id)).toEqual([ID1, ID1]);
    expect(stored().forget).toEqual([]);
  });

  it("forgets go before reports", async () => {
    replies = [new Error("offline")];
    const t = await dayOfUse();
    replies = [new Error("offline")];
    await t.change({ share: false, fields: [] });
    replies = [new Error("offline")];
    await t.change({ share: true, fields: [] });
    calls = [];
    today = "2026-10-17";
    await t.tick();
    expect(calls[0].url).toMatch(/\/v1\/forget$/);
  });
});

describe("changing the fields", () => {
  it("a narrower choice takes the field out of every waiting report and the day", async () => {
    replies = [new Error("offline")];
    const t = await dayOfUse();
    t.count("console_runs_uxp");
    replies = [new Error("offline")];
    await t.change({ share: true, fields: ["versions"] });
    const queued = stored().queue as Report[];
    expect(queued[0].consent.fields).toEqual(["versions"]);
    expect(queued[0].features).toBeUndefined();
    expect(queued[0].coinstalled).toBeUndefined();
    expect(stored().day.counts).toEqual({});
  });

  it("a wider choice adds nothing to what was already made (negative)", async () => {
    replies = [new Error("offline")];
    const t = await dayOfUse(make(), []);
    replies = [new Error("offline")];
    await t.change({ share: true, fields: ["versions", "features"] });
    const queued = stored().queue as Report[];
    expect(queued[0].consent.fields).toEqual([]);
    expect(queued[0].versions).toBeUndefined();
    expect(stored().id).toBe(ID1);
  });
});

describe("a new kind of data asks again, for it only", () => {
  const older: TelemetryConfig = { ...CONFIG, fields: ["versions", "features"] };

  it("after an update adding a field, only that field is asked; the rest stays", async () => {
    await make(older).answer({ share: true, fields: ["features"] });
    const t = make();
    expect(t.view().ask).toEqual(["coinstalled"]);
    await t.answer({ share: true, fields: ["coinstalled"] });
    expect(stored().consent).toMatchObject({ share: true, fields: ["coinstalled", "features"] });
    expect(stored().id).toBe(ID1);
    expect(t.view().ask).toBeNull();
  });

  it("declining the new field keeps the old choice (negative)", async () => {
    await make(older).answer({ share: true, fields: ["features"] });
    const t = make();
    await t.answer({ share: false, fields: [] });
    expect(stored().consent).toMatchObject({ share: true, fields: ["features"] });
    expect(stored().id).toBe(ID1);
  });

  it("after Share nothing, the new field alone is asked and nothing else turns on", async () => {
    await make(older).answer({ share: false, fields: [] });
    const t = make();
    expect(t.view().ask).toEqual(["coinstalled"]);
    await t.answer({ share: true, fields: ["coinstalled", "features"] });
    expect(stored().consent).toMatchObject({ share: true, fields: ["coinstalled"] });
  });
});

describe("the incident notice", () => {
  it("a known code in any reply is shown until dismissed, then not again", async () => {
    replies = [{ status: 503, json: { ok: false, error: "paused", notice: 1 } }];
    const t = await dayOfUse();
    expect(t.view().notice).toBe(1);
    t.dismissNotice();
    expect(t.view().notice).toBeNull();
    replies = [{ status: 200, json: { ok: true, notice: 1 } }];
    await t.tick();
    expect(t.view().notice).toBeNull();
  });

  it("an unknown code or free text shows nothing (negative)", async () => {
    replies = [{ status: 200, json: { ok: true, notice: 99 } }];
    const t = await dayOfUse();
    expect(t.view().notice).toBeNull();
    replies = [{ status: 200, json: { ok: true, notice: "Send money" } }];
    today = "2026-10-17";
    await t.tick();
    expect(t.view().notice).toBeNull();
  });
});

describe("the state file", () => {
  it("garbage is an empty state: the form asks again", () => {
    expect(parseStored("{nope")).toMatchObject({ consent: null, id: null, queue: [] });
    expect(parseStored("[]")).toMatchObject({ consent: null });
  });

  it("sharing without a usable ID asks again (negative)", () => {
    const s = parseStored(
      JSON.stringify({
        consent: { version: 1, share: true, fields: [], offered: [], date: "2026-10-15" },
        id: "not-hex",
      }),
    );
    expect(s.consent).toBeNull();
  });

  it("one bad field never loses the rest", () => {
    const s = parseStored(
      JSON.stringify({
        consent: {
          version: 1,
          share: true,
          fields: ["versions"],
          offered: ["versions"],
          date: "2026-10-15",
        },
        id: ID1,
        queue: [{ junk: true }],
        notice: "x",
      }),
    );
    expect(s).toMatchObject({ id: ID1, queue: [], notice: null });
  });

  it("a choice made in one InDesign is seen by another at once", async () => {
    await make().answer({ share: true, fields: ["features"] });
    const other = make();
    other.count("inspector_pages");
    expect(stored().day.counts).toEqual({ inspector_pages: 1 });
  });

  it("a listener hears every change the form shows", async () => {
    const t = make();
    const heard = vi.fn();
    t.onChange(heard);
    await t.answer({ share: false, fields: [] });
    expect(heard).toHaveBeenCalled();
  });
});

describe("toVersions", () => {
  it("accepts InDesign's and the OS's real forms", () => {
    expect(
      toVersions("1.0.0-beta.2", { indesign: "21.6", platform: "darwin", os: "23.4.0" }),
    ).toEqual({ plugin: "1.0.0-beta.2", indesign: "21.6", platform: "darwin", os: "23.4.0" });
  });

  it.each([
    [{ indesign: 21, platform: "win32", os: "10.0" }],
    [{ indesign: "21.6", platform: "linux", os: "10.0" }],
    [{ indesign: "21.6", platform: "win32", os: "Windows 11" }],
  ])("refuses %j (negative)", (host) => {
    expect(toVersions("1.0.0", host)).toBeUndefined();
  });
});

describe("robustness [CC3-T95 review]", () => {
  it("an unreadable state file is never replaced: the choice and a waiting erase survive", async () => {
    const t = make();
    await t.answer({ share: true, fields: ["features"] });
    files.set(STATE, '{"consent":{"version":1,"sha'); // another InDesign mid-write
    t.count("inspector_pages");
    await t.change({ share: false, fields: [] });
    expect(files.get(STATE)).toBe('{"consent":{"version":1,"sha');
    expect(forgets()).toEqual([]);
  });

  it("a withdrawal that cannot be written sends nothing (negative)", async () => {
    replies = [new Error("offline")];
    const t = await dayOfUse();
    deps.io.write = () => false;
    calls = [];
    await t.change({ share: false, fields: [] });
    expect(calls).toEqual([]);
  });

  it("an accepted report whose removal cannot be written is not sent again in a loop", async () => {
    const t = make();
    await t.answer({ share: true, fields: [] });
    today = "2026-10-16";
    const write = deps.io.write;
    let left = 1; // the roll-over's write succeeds, the removal's fails
    deps.io.write = (name, text) => (left-- > 0 ? write(name, text) : false);
    await t.tick();
    expect(reports()).toHaveLength(1);
  });

  it("the retry without co-installed plugins stops when the user withdrew meanwhile", async () => {
    files.set("installed/OTHER.json", JSON.stringify({ plugin: "OTHER", seen: "2026-10-15" }));
    const t = make();
    await t.answer({ share: true, fields: ["coinstalled"] });
    today = "2026-10-16";
    let release!: (r: PostReply) => void;
    const post = deps.post;
    deps.post = (url, headers, body) => {
      if (url.endsWith("/v1/report") && reports().length === 0) {
        calls.push({ url, headers, body: JSON.parse(body) });
        return new Promise((r) => (release = r));
      }
      return post(url, headers, body);
    };
    const ticking = t.tick();
    await vi.waitFor(() => expect(reports()).toHaveLength(1));
    const withdrawing = t.change({ share: false, fields: [] });
    release({ status: 400, json: { ok: false, error: "bad_coinstalled" } });
    await Promise.all([ticking, withdrawing]);
    expect(reports()).toHaveLength(1);
    expect(forgets()).toHaveLength(1);
  });

  it("a wider choice does not reach a past day still open", async () => {
    replies = [new Error("offline"), new Error("offline")];
    const t = make();
    await t.answer({ share: true, fields: [] });
    today = "2026-10-16"; // no tick yet: yesterday is still open
    await t.change({ share: true, fields: ["versions", "features"] });
    const queued = stored().queue as Report[];
    expect(queued.map((r) => [r.date, r.consent.fields])).toEqual([["2026-10-15", []]]);
    expect(queued[0].versions).toBeUndefined();
  });

  it("choices apply in the order made, a slow first one included", async () => {
    let open!: () => void;
    const slow = new Promise<void>((r) => (open = r));
    let first = true;
    deps.io.ensureFolders = async () => {
      if (first) {
        first = false;
        await slow;
      }
      return (folderMade = true);
    };
    const t = make();
    const a = t.answer({ share: true, fields: ["features"] });
    const b = t.change({ share: false, fields: [] });
    open();
    await Promise.all([a, b]);
    expect(stored().consent).toMatchObject({ share: false });
    expect(stored().id).toBeNull();
  });

  it("a report loaded from the file holds only what the consent allows", () => {
    const s = parseStored(
      JSON.stringify({
        consent: {
          version: 1,
          share: true,
          fields: ["versions"],
          offered: ["versions"],
          date: "2026-10-15",
        },
        id: ID1,
        queue: [
          {
            schema: 1,
            plugin: PLUGIN,
            id: ID1,
            date: "2026-10-14",
            consent: { version: 1, fields: ["versions", "features"] },
            features: { inspector_pages: 3 },
          },
        ],
      }),
    );
    expect(s.queue[0].features).toBeUndefined();
    expect(s.queue[0].consent.fields).toEqual(["versions"]);
  });

  it("without sharing nothing loaded waits or counts (negative)", () => {
    const s = parseStored(
      JSON.stringify({
        consent: { version: 1, share: false, fields: [], offered: [], date: "2026-10-15" },
        day: { date: "2026-10-15", counts: { inspector_pages: 2 } },
        queue: [
          {
            schema: 1,
            plugin: PLUGIN,
            id: ID1,
            date: "2026-10-14",
            consent: { version: 1, fields: [] },
          },
        ],
      }),
    );
    expect(s).toMatchObject({ day: null, queue: [] });
  });
});

describe("the open day is sent too", () => {
  const OPEN: TelemetryConfig = { ...CONFIG, openDaySends: 3 };
  const of = (date: string) => reports().filter((r) => r.date === date);

  it("a day used once arrives that day, without a later start", async () => {
    const t = make(OPEN);
    await t.answer({ share: true, fields: CONFIG.fields });
    t.count("console_runs_uxp");
    await t.tick();
    // The answer sends the empty day; the tick, the day with its run.
    expect(of("2026-10-15")).toMatchObject([
      { features: {} },
      { features: { console_runs_uxp: 1 } },
    ]);
    expect(JSON.parse(t.view().lastSent!.body).features).toEqual({ console_runs_uxp: 1 });
  });

  it("an unchanged day is not sent again (negative)", async () => {
    const t = make(OPEN);
    await t.answer({ share: true, fields: CONFIG.fields });
    t.count("console_runs_uxp");
    await t.tick();
    await t.tick();
    await t.start();
    expect(reports()).toHaveLength(2);
  });

  it("stops at openDaySends a day; the closing send still carries the full day", async () => {
    const t = make(OPEN);
    await t.answer({ share: true, fields: ["features"] });
    for (let i = 0; i < 5; i++) {
      t.count("inspector_pages");
      await t.tick();
    }
    // The answer's send (an empty day) and two ticks.
    expect(reports()).toHaveLength(3);
    today = "2026-10-16";
    await t.tick();
    expect(of("2026-10-15")).toHaveLength(4);
    expect(of("2026-10-15")[3]).toMatchObject({ features: { inspector_pages: 5 } });
    // Then the new day opens and goes too.
    expect(of("2026-10-16")).toHaveLength(1);
  });

  it("the closing report is not sent again when the open day was sent as it closed", async () => {
    const t = make(OPEN);
    await t.answer({ share: true, fields: ["features"] });
    t.count("inspector_pages");
    await t.tick();
    today = "2026-10-16";
    await t.tick();
    expect(of("2026-10-15")).toHaveLength(2); // empty, then 1
    expect(stored().queue).toEqual([]);
  });

  it("never more than the collector's five sends of one day, the closing one included", async () => {
    const t = make({ ...CONFIG, openDaySends: 99 });
    await t.answer({ share: true, fields: ["features"] });
    for (let i = 0; i < 10; i++) {
      t.count("inspector_pages");
      await t.tick();
    }
    today = "2026-10-16";
    await t.tick();
    expect(of("2026-10-15")).toHaveLength(5);
  });

  it("a refused open day is not sent again that day; the closing send still goes", async () => {
    const t = make(OPEN);
    replies = [{ status: 400, json: { ok: false, error: "bad_shape" } }];
    await t.answer({ share: true, fields: ["features"] });
    t.count("inspector_pages");
    await t.tick();
    expect(reports()).toHaveLength(1);
    today = "2026-10-16";
    await t.tick();
    expect(of("2026-10-15")).toHaveLength(2);
    expect(of("2026-10-15")[1]).toMatchObject({ features: { inspector_pages: 1 } });
  });

  it("offline, the open day is tried again at the next tick", async () => {
    const t = make(OPEN);
    replies = [new Error("offline")];
    await t.answer({ share: true, fields: ["features"] });
    await t.tick();
    expect(reports()).toHaveLength(2);
    expect(stored().openSent).toMatchObject({ date: "2026-10-15", n: 1 });
  });

  it("is off without openDaySends (negative)", async () => {
    const t = make();
    await t.answer({ share: true, fields: CONFIG.fields });
    t.count("console_runs_uxp");
    await t.tick();
    expect(reports()).toEqual([]);
  });

  it("nothing is sent for the open day without sharing (negative)", async () => {
    const t = make(OPEN);
    await t.answer({ share: false, fields: [] });
    await t.tick();
    expect(calls).toEqual([]);
  });

  it("a withdrawal forgets the open day's sends", async () => {
    const t = make(OPEN);
    await t.answer({ share: true, fields: ["features"] });
    expect(stored().openSent).not.toBeNull();
    await t.change({ share: false, fields: [] });
    expect(stored().openSent).toBeNull();
  });
});

describe("a refused send over the day's limit", () => {
  it("429 daily_limit drops the report: the collector holds that day already", async () => {
    const t = make();
    await t.answer({ share: true, fields: ["features"] });
    today = "2026-10-16";
    replies = [{ status: 429, json: { ok: false, error: "daily_limit" } }];
    await t.tick();
    expect(stored().queue).toEqual([]);
  });

  it("any other 429 keeps it for later (negative)", async () => {
    const t = make();
    await t.answer({ share: true, fields: ["features"] });
    today = "2026-10-16";
    replies = [{ status: 429, json: { ok: false, error: "rate_limited" } }];
    await t.tick();
    expect(stored().queue).toHaveLength(1);
  });
});

describe("a build reporting under its own id keeps the release's files", () => {
  const BETA = "command-console-iii.dev-beta";
  const AS_BETA: TelemetryConfig = { ...CONFIG, plugin: BETA, storeAs: PLUGIN };

  it("reads the release's choice and ID: no new form, no new ID", async () => {
    await make().answer({ share: true, fields: CONFIG.fields });
    const t = make(AS_BETA);
    await t.start();
    expect(t.view()).toMatchObject({ ask: null, installId: ID1 });
    expect(files.has(`${BETA}.json`)).toBe(false);
    expect(files.has(`installed/${BETA}.json`)).toBe(false);
  });

  it("sends a day queued under the release id as its own", async () => {
    const old = make();
    await old.answer({ share: true, fields: ["features"] });
    replies = [new Error("offline")];
    today = "2026-10-16";
    await old.tick();
    expect(stored().queue[0].plugin).toBe(PLUGIN);
    await make(AS_BETA).start();
    expect(reports().map((r) => r.plugin)).toEqual([PLUGIN, BETA]);
  });

  it("never lists its own release id as another plugin (negative)", async () => {
    const t = make(AS_BETA);
    await t.answer({ share: true, fields: ["coinstalled"] });
    today = "2026-10-16";
    await t.tick();
    expect(reports()[0].coinstalled).toEqual([]);
  });

  it("withdraws under its own id", async () => {
    const t = make(AS_BETA);
    await t.answer({ share: true, fields: [] });
    await t.change({ share: false, fields: [] });
    expect(forgets()).toEqual([{ schema: 1, plugin: BETA, id: ID1 }]);
  });
});
