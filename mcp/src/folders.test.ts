import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { DATA_FOLDERS } from "../../test/support/data-folders";
import {
  dataRoot,
  listTargets,
  majorOfYear,
  parseYears,
  versionFolder,
  yearOfMajor,
} from "./folders";

const temps: string[] = [];
const temp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "cc3-mcp-folders-"));
  temps.push(d);
  return d;
};
afterEach(() => {
  for (const d of temps.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("the data folder, as the host works it out", () => {
  it.for(DATA_FOLDERS)("$platform $year is $folder", ({ homedir, platform, year, folder }) => {
    const root = dataRoot(homedir, platform);
    expect(root).not.toBeNull();
    expect(versionFolder(root!, majorOfYear(year), platform)).toBe(folder);
  });

  it.for(["linux", "aix", ""])("has no root on %j", (platform) => {
    expect(dataRoot("/home/u", platform)).toBeNull();
  });

  it("has no root for an empty home", () => {
    expect(dataRoot("  ", "win32")).toBeNull();
  });

  it("maps years and majors both ways", () => {
    expect(majorOfYear(2025)).toBe(20);
    expect(majorOfYear(2026)).toBe(21);
    expect(yearOfMajor(21)).toBe(2026);
  });
});

describe("listTargets", () => {
  it("lists every Version N folder, sorted, and nothing else", () => {
    const root = temp();
    for (const d of ["Version 21", "Version 20", "Version x", "Other"])
      fs.mkdirSync(path.join(root, d));
    fs.writeFileSync(path.join(root, "Version 19"), "a file, not a folder");
    expect(listTargets(root, process.platform).map((t) => t.major)).toEqual([20, 21]);
  });

  it("is empty for a missing root", () => {
    expect(listTargets(path.join(temp(), "nope"), process.platform)).toEqual([]);
  });

  it("sees a folder created after the first scan", () => {
    const root = temp();
    expect(listTargets(root, process.platform)).toEqual([]);
    fs.mkdirSync(path.join(root, "Version 21"));
    expect(listTargets(root, process.platform).map((t) => t.major)).toEqual([21]);
  });

  it("with years, gives only those and creates a missing folder", () => {
    const root = temp();
    fs.mkdirSync(path.join(root, "Version 20"));
    fs.mkdirSync(path.join(root, "Version 21"));
    const targets = listTargets(root, process.platform, [2026, 2027]);
    expect(targets.map((t) => t.major)).toEqual([21, 22]);
    expect(fs.statSync(path.join(root, "Version 22")).isDirectory()).toBe(true);
  });
});

describe("parseYears", () => {
  it.for([
    ["2025", [2025]],
    ["2025,2026", [2025, 2026]],
    [" 2026 , 2025 ", [2026, 2025]],
    ["2025,2025", [2025]],
  ] as const)("reads %j", ([s, years]) => {
    expect(parseYears(s)).toEqual(years);
  });

  it.for(["", "25", "2025,", "twenty", "2025;2026", "1999", "2019"])("refuses %j", (s) => {
    expect(parseYears(s)).toBeNull();
  });
});
