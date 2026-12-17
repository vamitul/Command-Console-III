import cc3 from "./guide/cc3.md?raw";
import dom from "./guide/dom.md?raw";
import extendscript from "./guide/extendscript.md?raw";
import performance from "./guide/performance.md?raw";
import text from "./guide/text.md?raw";
import uxp from "./guide/uxp.md?raw";

/**
 * Served as MCP resources `cc3://guide/<topic>`, and by read_guide for clients that do not show
 * resources to the model. The build inlines the files.
 */

export interface GuideTopic {
  topic: string;
  title: string;
  about: string;
  text: string;
}

export const GUIDE: readonly GuideTopic[] = [
  {
    topic: "cc3",
    title: "How Command Console III runs your code",
    about:
      "Read first: undo, results, the Babel step and polyfills, what persists, UXP's last value",
    text: cc3,
  },
  {
    topic: "extendscript",
    title: "ExtendScript: the language",
    about: "Grouping and parsing traps, regex limits, scope, errors, no event loop",
    text: extendscript,
  },
  {
    topic: "uxp",
    title: "UXP scripting: what differs from ExtendScript",
    about:
      "equals() and isValid, collections without index access, plural proxies, property bags, paths",
    text: uxp,
  },
  {
    topic: "dom",
    title: "InDesign's document model",
    about: "References and live collections, pages and spreads, units and geometry, preferences",
    text: dom,
  },
  {
    topic: "text",
    title: "Text, styles, tables and GREP",
    about: "Stories and overset, contents and breaks, overrides, find/change, tables",
    text,
  },
  {
    topic: "performance",
    title: "Fast, safe scripts",
    about:
      "Fewer round trips, guards over try/catch, undo and rollback, long runs, care with the user's document",
    text: performance,
  },
];

export const guideUri = (topic: string) => `cc3://guide/${topic}`;

export function guideIndex(): string {
  return [
    "Command Console III's scripting guide. read_guide({ topic }) for one; start with cc3.",
    ...GUIDE.map((g) => `- ${g.topic}: ${g.title}. ${g.about}.`),
  ].join("\n");
}
