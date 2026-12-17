/**
 * Pins the rule once for the host's `src/console/data-folder.ts` and the MCP helper's
 * `mcp/src/folders.ts`: a change to the rule changes this table, and both tests follow.
 */
export const DATA_FOLDERS = [
  {
    homedir: "C:\\Users\\u",
    platform: "win32",
    year: 2025,
    major: 20,
    folder: "C:\\Users\\u\\AppData\\Roaming\\Command-Console-III\\IDSN\\Version 20",
  },
  {
    homedir: "C:\\Users\\u\\",
    platform: "win32",
    year: 2026,
    major: 21,
    folder: "C:\\Users\\u\\AppData\\Roaming\\Command-Console-III\\IDSN\\Version 21",
  },
  {
    homedir: "/Users/u",
    platform: "darwin",
    year: 2025,
    major: 20,
    folder: "/Users/u/Library/Application Support/Command-Console-III/IDSN/Version 20",
  },
  {
    homedir: "/Users/u/",
    platform: "darwin",
    year: 2026,
    major: 21,
    folder: "/Users/u/Library/Application Support/Command-Console-III/IDSN/Version 21",
  },
] as const;
