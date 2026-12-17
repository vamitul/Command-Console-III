import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const h = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  files: {} as Record<string, string>,
  mtimes: {} as Record<string, number>,
  dir: null as string[] | null,
  reset: { isValid: true, name: "Reset Vam" } as { isValid: boolean; name: string },
  applyWorkspace: vi.fn(),
  platform: "win32",
  locale: "en-US" as unknown,
}));

vi.mock("fs", () => ({
  default: {
    readdirSync: () => {
      if (h.dir === null) throw -4058; // a missing folder, as UXP throws it
      return h.dir;
    },
    lstatSync: (p: string) => ({ mtime: h.mtimes[p] ?? 0 }),
    readFileSync: (p: string) => {
      if (!(p in h.files)) throw -4058;
      return h.files[p];
    },
  },
}));
vi.mock("os", () => ({ default: { homedir: () => "C:\\Users\\u", platform: () => h.platform } }));
vi.mock("uxp", () => ({
  host: {
    get uiLocale() {
      return h.locale;
    },
  },
}));
vi.mock("indesign", () => ({
  app: {
    version: "21.6.0.57",
    menuActions: { itemByID: (id: number) => (id === 91219 ? h.reset : { isValid: false }) },
    applyWorkspace: h.applyWorkspace,
  },
}));
vi.mock("./console/state-store", () => ({ readStoredSettings: () => h.settings }));

import { activeWorkspace, dockedIn, restoreDock, workspacesFolder } from "./dock";

const ID = "command-console-iii.dev-beta";
const FOLDER = "C:\\Users\\u\\AppData\\Roaming\\Adobe\\InDesign\\Version 21.0\\en_US\\Workspaces";

/** A dock as InDesign writes it: the leaf's attributes are escaped inside `app-data`. */
const dock = (anchor: string, id = ID, closed = "false") =>
  `<dock anchor="${anchor}" content="palette toolbar" is-closed="false">
\t<tab-pane mode="iconic"><tab-group active-palette="9" is-closed="false">
\t\t<palette id="9" is-closed="false" app-data="#lt;OWLPaletteLeaf name=#quot;Command Console III#quot; id=#quot;137293#quot; UXPExtensionID=#quot;${id}#quot; minimized=#quot;false#quot; closed=#quot;${closed}#quot;>
#lt;/OWLPaletteLeaf>
" host-cached-sizes="false"/>
\t</tab-group></tab-pane>
</dock>`;
const layout = (...docks: string[]) =>
  `<?xml version="1.0"?>\n<workspace>\n<dock anchor="top" content="control-bar" is-closed="false"></dock>\n${docks.join("\n")}\n</workspace>`;

describe("workspacesFolder", () => {
  const base = {
    homedir: "C:\\Users\\u\\",
    platform: "win32",
    version: "21.6.0.57",
    locale: "en-US",
  };

  it("is the version's folder for the UI language, on Windows and macOS", () => {
    expect(workspacesFolder(base)).toBe(FOLDER);
    expect(
      workspacesFolder({ ...base, homedir: "/Users/u", platform: "darwin", locale: "de_DE" }),
    ).toBe("/Users/u/Library/Preferences/Adobe InDesign/Version 21.0/de_DE/Workspaces");
  });

  it("is null for an unusable input (negative)", () => {
    for (const bad of [
      { version: "x" },
      { homedir: "" },
      { platform: "linux" },
      { locale: undefined },
      { locale: "../../x" },
    ])
      expect(workspacesFolder({ ...base, ...bad })).toBeNull();
  });
});

describe("activeWorkspace", () => {
  const files = [
    { name: "Essentials_CurrentWorkspace.xml", mtime: 1 },
    { name: "Vam_CurrentWorkspace.xml", mtime: 3 },
    { name: "Vam.xml", mtime: 9 },
  ];

  it("is the newest last-quit layout, when the Reset action names it", () => {
    expect(activeWorkspace(files, "Reset Vam")).toBe("Vam");
    // A localized label: only the name has to appear in it.
    expect(activeWorkspace(files, "Vam zurücksetzen")).toBe("Vam");
  });

  it("is null when the two disagree, or either is missing (negative)", () => {
    expect(activeWorkspace(files, "Reset Essentials")).toBeNull();
    expect(activeWorkspace(files, null)).toBeNull();
    expect(activeWorkspace([], "Reset Vam")).toBeNull();
    expect(activeWorkspace([{ name: "Vam.xml", mtime: 1 }], "Reset Vam")).toBeNull();
  });
});

describe("dockedIn", () => {
  it("finds the plugin's open leaf in an anchored dock", () => {
    expect(dockedIn(layout(dock("right")), ID)).toBe(true);
    expect(dockedIn(layout(dock("none", "other"), dock("left")), ID)).toBe(true);
  });

  it("is false floating, closed, for another plugin, or with no id (negative)", () => {
    expect(dockedIn(layout(dock("none")), ID)).toBe(false);
    expect(dockedIn(layout(dock("right", ID, "true")), ID)).toBe(false);
    expect(dockedIn(layout(dock("right", "com.adobe.pluginspanel")), ID)).toBe(false);
    expect(dockedIn(layout(dock("right", `${ID}.x`)), ID)).toBe(false);
    expect(dockedIn(layout(dock("right")), "")).toBe(false);
    expect(dockedIn("not xml", ID)).toBe(false);
  });
});

describe("restoreDock", () => {
  const current = `${FOLDER}\\Vam_CurrentWorkspace.xml`;

  beforeEach(() => {
    h.applyWorkspace.mockReset();
    h.settings = {};
    h.platform = "win32";
    h.locale = "en-US";
    h.reset = { isValid: true, name: "Reset Vam" };
    h.dir = ["Essentials_CurrentWorkspace.xml", "Vam_CurrentWorkspace.xml", "Vam.xml"];
    h.mtimes = { [`${FOLDER}\\Essentials_CurrentWorkspace.xml`]: 1, [current]: 2 };
    h.files = {
      "plugin:/manifest.json": JSON.stringify({ id: ID }),
      [current]: layout(dock("right")),
    };
  });

  it("re-applies the active workspace when the panel was docked; on when the setting is absent", () => {
    expect(restoreDock()).toBe("applied");
    expect(h.applyWorkspace).toHaveBeenCalledExactlyOnceWith("Vam");
    h.settings = { restoreDock: true };
    expect(restoreDock()).toBe("applied");
  });

  it("does nothing when the setting is off (negative)", () => {
    h.settings = { restoreDock: false };
    expect(restoreDock()).toBe("off");
    expect(h.applyWorkspace).not.toHaveBeenCalled();
  });

  it("does nothing when the panel was floating or closed at the last quit (negative)", () => {
    h.files[current] = layout(dock("none"));
    expect(restoreDock()).toBe("not docked");
    h.files[current] = layout(dock("right", ID, "true"));
    expect(restoreDock()).toBe("not docked");
    expect(h.applyWorkspace).not.toHaveBeenCalled();
  });

  it("never applies another workspace than the active one (negative)", () => {
    h.reset = { isValid: true, name: "Reset Essentials" };
    expect(restoreDock()).toBe("no workspace");
    h.reset = { isValid: false, name: "" };
    expect(restoreDock()).toBe("no workspace");
    expect(h.applyWorkspace).not.toHaveBeenCalled();
  });

  it("does nothing when the folder is missing or cannot be worked out (negative)", () => {
    h.dir = null;
    expect(restoreDock()).toBe("no folder");
    h.locale = undefined;
    expect(restoreDock()).toBe("no folder");
    expect(h.applyWorkspace).not.toHaveBeenCalled();
  });

  it("matches the installed plugin's own id: a dev copy does not take the beta's dock (negative)", () => {
    h.files["plugin:/manifest.json"] = JSON.stringify({ id: "command-console-iii.dev" });
    expect(restoreDock()).toBe("not docked");
    expect(h.applyWorkspace).not.toHaveBeenCalled();
  });
});
