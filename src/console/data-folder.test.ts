import { describe, expect, it, vi } from "vite-plus/test";
import { DATA_FOLDERS } from "../../test/support/data-folders";

const h = vi.hoisted(() => ({
  app: { version: "21.6.0.57" as unknown },
  os: { homedir: (): unknown => "C:\\Users\\u", platform: (): unknown => "win32" },
}));
vi.mock("indesign", () => ({ app: h.app }));
vi.mock("os", () => ({ default: h.os }));

const { dataFolderPath, getDataFolder, inFolder, majorVersion } = await import("./data-folder");

describe("majorVersion", () => {
  it.for([
    ["21.6.0.57", 21],
    ["19.0", 19],
    ["20", 20],
    [" 21.6 ", 21],
  ] as const)("reads %j as %i", ([version, major]) => {
    expect(majorVersion(version)).toBe(major);
  });

  it.for(["", "abc", "0.1", ".21", "21a.0", null, 21, undefined])("refuses %j", (version) => {
    expect(majorVersion(version)).toBeNull();
  });
});

describe("dataFolderPath", () => {
  it("on Windows is %APPDATA%\\Command-Console-III\\IDSN\\Version <major>", () => {
    expect(
      dataFolderPath({ homedir: "C:\\Users\\u", platform: "win32", version: "21.6.0.57" }),
    ).toBe("C:\\Users\\u\\AppData\\Roaming\\Command-Console-III\\IDSN\\Version 21");
  });

  it("on macOS is ~/Library/Application Support/Command-Console-III/IDSN/Version <major>", () => {
    expect(dataFolderPath({ homedir: "/Users/u/", platform: "darwin", version: "20.1" })).toBe(
      "/Users/u/Library/Application Support/Command-Console-III/IDSN/Version 20",
    );
  });

  it("gives each major version its own folder, and minor versions the same one", () => {
    const at = (version: string) =>
      dataFolderPath({ homedir: "C:\\Users\\u", platform: "win32", version });
    expect(at("19.5")).not.toBe(at("20.0"));
    expect(at("21.0.0.1")).toBe(at("21.6.0.57"));
  });

  it.for([
    { homedir: "", platform: "win32", version: "21.0" },
    { homedir: "  ", platform: "win32", version: "21.0" },
    { homedir: null, platform: "win32", version: "21.0" },
    { homedir: "C:\\Users\\u", platform: "linux", version: "21.0" },
    { homedir: "C:\\Users\\u", platform: undefined, version: "21.0" },
    { homedir: "C:\\Users\\u", platform: "win32", version: "garbage" },
  ])("is null for $homedir / $platform / $version", (inputs) => {
    expect(dataFolderPath(inputs)).toBeNull();
  });
});

describe("getDataFolder", () => {
  it("reads the running InDesign and UXP's os module", () => {
    expect(getDataFolder()).toBe(
      "C:\\Users\\u\\AppData\\Roaming\\Command-Console-III\\IDSN\\Version 21",
    );
  });

  it("is null, warned, never a throw, when os fails", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const homedir = h.os.homedir;
    h.os.homedir = () => {
      throw new Error("no os");
    };
    try {
      expect(getDataFolder()).toBeNull();
      expect(warn).toHaveBeenCalled();
    } finally {
      h.os.homedir = homedir;
      warn.mockRestore();
    }
  });

  it("is null when app.version is unusable", () => {
    const version = h.app.version;
    h.app.version = undefined;
    try {
      expect(getDataFolder()).toBeNull();
    } finally {
      h.app.version = version;
    }
  });
});

describe("inFolder", () => {
  it("joins with the folder's own separator", () => {
    expect(inFolder("C:\\a\\b", "x.json")).toBe("C:\\a\\b\\x.json");
    expect(inFolder("/a/b", "x.json")).toBe("/a/b/x.json");
  });
});

describe("the table shared with the MCP helper", () => {
  it.for(DATA_FOLDERS)("$platform $year is $folder", ({ homedir, platform, major, folder }) => {
    expect(dataFolderPath({ homedir, platform, version: `${major}.0.0.1` })).toBe(folder);
  });
});
