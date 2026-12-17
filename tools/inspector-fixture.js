#!/usr/bin/env node
// Cuts the fixture for the browser harness and the Inspector's tests from this machine's dictionary
// cache. The classes in FULL are whole. Every other class is a stub without
// members, so that links, the class list and the jump field still find it.
//
//   pnpm inspector:fixture                writes webview-ui/src/dev/inspector-fixture.json
//   pnpm inspector:fixture --version 20   reads that major version's cache, not the newest
//   pnpm inspector:fixture --full         also copies the whole cache to webview-ui/src/dev/local/
//                                         (git-ignored), for the harness's ?dictionary=full
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "webview-ui/src/dev");
const FULL = ["Application", "TextFrame", "PageItem", "Justification", "TextFrames"];

const appData = process.env.APPDATA;
if (!appData) throw new Error("APPDATA is not set: this reads the Windows data folder");
const folder = path.join(appData, "Command-Console-III", "IDSN");
const versions = fs.existsSync(folder)
  ? fs.readdirSync(folder).filter((v) => fs.existsSync(path.join(folder, v, "dictionary.json")))
  : [];
if (!versions.length)
  throw new Error(`No dictionary.json under ${folder}: open the Inspector once`);
// The newest first. The names are like "Version 21".
versions.sort((a, b) => Number(b.replace(/\D/g, "")) - Number(a.replace(/\D/g, "")));
const asked = process.argv.indexOf("--version");
const version = asked >= 0 ? `Version ${process.argv[asked + 1]}` : versions[0];
if (!versions.includes(version))
  throw new Error(`No ${version} dictionary under ${folder}; there are: ${versions.join(", ")}`);
const source = path.join(folder, version, "dictionary.json");
const dict = JSON.parse(fs.readFileSync(source, "utf8"));
const FORMAT = Number(
  /DICTIONARY_FORMAT = (\d+)/.exec(
    fs.readFileSync(path.join(ROOT, "types/dictionary.ts"), "utf8"),
  )[1],
);
if (dict.format !== FORMAT)
  throw new Error(`${source} is format ${dict.format}, not ${FORMAT}: open the Inspector once`);

const missing = FULL.filter((n) => !dict.classes.some((c) => c.name === n));
if (missing.length) throw new Error(`The dictionary lacks ${missing.join(", ")}`);

const emptyRelations = { subclasses: [], returnedBy: [], memberOf: [] };
const classes = dict.classes.map((c) =>
  FULL.includes(c.name)
    ? c
    : {
        name: c.name,
        kind: c.kind,
        help: c.help,
        ...(c.supplements ? { supplements: c.supplements } : {}),
        ...(c.superClass ? { superClass: c.superClass } : {}),
        ...(c.baseClass ? { baseClass: c.baseClass } : {}),
        properties: [],
        methods: [],
        staticProperties: [],
        staticMethods: [],
        relations: emptyRelations,
        stub: true,
      },
);
const fixture = { ...dict, classes };
fs.writeFileSync(path.join(OUT, "inspector-fixture.json"), JSON.stringify(fixture));
console.log(
  `inspector-fixture.json: ${FULL.length} full classes, ${classes.length - FULL.length} stubs, from ${source}`,
);

if (process.argv.includes("--full")) {
  fs.mkdirSync(path.join(OUT, "local"), { recursive: true });
  fs.copyFileSync(source, path.join(OUT, "local", "dictionary.json"));
  console.log(`local/dictionary.json: all ${dict.classes.length} classes (git-ignored)`);
}
