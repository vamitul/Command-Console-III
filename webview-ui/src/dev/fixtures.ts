import { DEFAULT_SETTINGS } from "../../../types/guards";
import type {
  ConsoleEngine,
  ConsoleEntry,
  ConsoleState,
  Envelope,
  ExecuteLogEntry,
} from "../../../types/messages";

/**
 * Every rendering path in the console UI at once, including one forever-running entry (a restored
 * crash).
 */

let seq = 0;
function entry(
  engine: ConsoleEngine,
  input: string,
  result?: { ok: boolean; result?: Envelope; error?: Envelope; logs?: ExecuteLogEntry[] },
): ConsoleEntry {
  seq += 1;
  const requestId = `fixture-${seq}`;
  return {
    requestId,
    engine,
    input,
    timestamp: Date.UTC(2026, 6, 17, 10, 0, seq),
    ...(result && {
      result: {
        requestId,
        engine,
        ok: result.ok,
        result: result.result,
        error: result.error,
        logs: result.logs ?? [],
        durationMs: 5 + seq,
      },
    }),
  };
}

const str = (s: string): Envelope => ({ dataType: "STRING", response: s });
const num = (n: number): Envelope => ({ dataType: "NUMBER", response: n });
const reflInfo = (
  name: string,
  type: string,
  dataType: string,
  members: Record<string, Envelope> = {},
): Envelope => ({ dataType: "REFLINFO", response: { name, type, dataType, members } });

const kitchenSinkObject: Envelope = {
  dataType: "OBJECT",
  response: {
    label: str("kitchen sink"),
    count: num(42),
    ratio: num(0.618),
    active: { dataType: "BOOLEAN", response: true },
    pattern: { dataType: "REGEXP", response: "/^cc[23]$/gi" },
    nothing: { dataType: "NULL", response: "null" },
    missing: { dataType: "UNDEFINED", response: "undefined" },
    when: { dataType: "DATE", response: "7/17/2026, 10:00:00 AM" },
    handler: { dataType: "FUNCTION", response: { name: "onReady" } },
    nested: {
      dataType: "OBJECT",
      response: {
        deeper: {
          dataType: "OBJECT",
          response: {
            deepest: { dataType: "NTD", response: "NESTING TOO DEEP" },
          },
        },
      },
    },
  },
};

export function makeFixtureState(): ConsoleState {
  seq = 0;
  const entries: ConsoleEntry[] = [
    entry("extendscript", "1 + 1", { ok: true, result: num(2) }),
    entry("uxp", 'await Promise.resolve("top-level await works")', {
      ok: true,
      result: str("top-level await works"),
    }),
    entry("extendscript", "({ label: 'kitchen sink', count: 42 /* … */ })", {
      ok: true,
      result: kitchenSinkObject,
    }),
    entry("extendscript", "app.selection[0]", {
      ok: true,
      result: { dataType: "NATIVE", response: "TextFrame" },
    }),
    entry("extendscript", "app.activeDocument.pages", {
      ok: true,
      result: { dataType: "COLLECTION", response: "Pages (12)" },
    }),
    entry("extendscript", "AnchorPosition.CENTER_ANCHOR", {
      ok: true,
      result: { dataType: "ENUM", response: "AnchorPosition.CENTER_ANCHOR" },
    }),
    // The kinds only one engine sends, each in its own colour.
    entry("extendscript", "[File('~/a.txt'), Folder.temp, xml, new UnitValue(12, 'mm'), …]", {
      ok: true,
      result: {
        dataType: "ARRAY",
        response: [
          { dataType: "FILE", response: "C:\\Users\\me\\a.txt" },
          { dataType: "FOLDER", response: "C:\\Users\\me\\AppData\\Local\\Temp" },
          { dataType: "XML", response: '<a x="1">\n  <b>t</b>\n</a>' },
          { dataType: "UNITVALUE", response: "12 mm" },
          { dataType: "NUMBER", response: "NaN" },
          {
            dataType: "MAP",
            polyfill: true,
            response: [
              [str("a"), num(1)],
              [num(2), { dataType: "SET", polyfill: true, response: [num(1), str("b")] }],
            ],
          },
          { dataType: "FUNCTION", response: { name: "forEach" }, polyfill: true },
          { dataType: "INSTANCE", response: { className: "Socket" } },
          { dataType: "OBJECT", className: "Point", response: { x: num(1), y: num(2) } },
        ],
      },
    }),
    entry("extendscript", "app.reflect", {
      ok: true,
      result: {
        dataType: "REFLECTION",
        response: {
          name: "Application",
          members: {
            properties: {
              dataType: "ARRAY",
              response: [
                reflInfo("activeDocument", "readwrite", "Document", {
                  help: str("The front-most document."),
                }),
                reflInfo("documents", "readonly", "Documents", {
                  isCollection: { dataType: "BOOLEAN", response: false },
                }),
              ],
            },
            methods: {
              dataType: "ARRAY",
              response: [
                reflInfo("doScript", "method", "any", {
                  description: str(
                    "Executes the script in the specified language as a single transaction.",
                  ),
                  arguments: {
                    dataType: "ARRAY",
                    response: [
                      reflInfo("script", "argument", "String"),
                      reflInfo("language", "argument", "ScriptLanguage"),
                    ],
                  },
                }),
              ],
            },
          },
        },
      },
    }),
    entry("uxp", "return [12n, Symbol('s'), Promise.resolve(1), new Set([1, 'b'])];", {
      ok: true,
      result: {
        dataType: "ARRAY",
        response: [
          { dataType: "BIGINT", response: "12" },
          { dataType: "SYMBOL", response: "Symbol(s)" },
          { dataType: "PROMISE", response: "Promise" },
          { dataType: "SET", response: [num(1), str("b")] },
        ],
      },
    }),
    entry("uxp", "[1, 'two', true, null, { three: 3 }]", {
      ok: true,
      result: {
        dataType: "ARRAY",
        response: [
          num(1),
          str("two"),
          { dataType: "BOOLEAN", response: true },
          { dataType: "NULL", response: "null" },
          { dataType: "OBJECT", response: { three: num(3) } },
        ],
      },
    }),
    entry(
      "uxp",
      "console.log('all'); console.info('four'); console.warn('log'); console.error('levels');",
      {
        ok: true,
        result: { dataType: "UNDEFINED", response: "undefined" },
        logs: [
          { level: "log", parts: [str("plain log line"), kitchenSinkObject] },
          { level: "info", parts: [str("informational note")] },
          { level: "warn", parts: [str("warning: something looks off")] },
          { level: "error", parts: [str("error-level log (not a thrown error)")] },
        ],
      },
    ),
    entry("extendscript", "new Error('constructed, not thrown — plain data')", {
      ok: true,
      result: {
        dataType: "ERROR",
        response: { name: "Error", message: "constructed, not thrown — plain data" },
      },
    }),
    entry("uxp", "riskyOperation()", {
      ok: false,
      error: {
        dataType: "ERROR",
        response: {
          name: "TypeError",
          message: "Cannot read properties of undefined (reading 'geometricBounds')",
          line: 3,
          stack: "    at riskyOperation (line 3)\n    at run (line 1)",
        },
      },
    }),
    entry("extendscript", "$.dictionary.unknownThing", {
      ok: true,
      result: { dataType: "UKN", response: "[object Mystery]" },
    }),
    entry(
      "extendscript",
      "app.activeDocument.stories.everyItem().paragraphs.everyItem().getElements().filter(function (p) { return p.appliedParagraphStyle.name === 'Body' && p.words.length > 12; }).length",
      { ok: true, result: num(87) },
    ),
    entry(
      "uxp",
      [
        "const doc = app.activeDocument;",
        "const frames = doc.pages.everyItem().getElements()",
        "  .flatMap((p) => p.textFrames.everyItem().getElements());",
        "frames.length",
      ].join("\n"),
      { ok: true, result: num(23) },
    ),
  ];

  // Filler entries: enough volume to scroll, alternating engines so the
  // engine filter has something to bite on.
  for (let i = 1; i <= 18; i++) {
    const engine: ConsoleEngine = i % 2 === 0 ? "uxp" : "extendscript";
    entries.push(
      entry(engine, `"filler ${i}: ${engine} entry"`, {
        ok: true,
        result: str(`filler ${i}: ${engine} entry`),
      }),
    );
  }

  // A restored crash: input persisted up front, result never arrived.
  entries.push(entry("extendscript", "while (true) {} // this one froze InDesign"));

  return {
    entries,
    inputHistory: [
      "1 + 1",
      "app.selection[0]",
      "app.activeDocument.pages",
      "AnchorPosition.CENTER_ANCHOR",
      "console.log('all', 'four', 'levels')",
      "new Error('constructed, not thrown — plain data')",
      "riskyOperation()",
      "$.dictionary.unknownThing",
      ":cls",
      "'persisted history walks back this far'",
    ],
    settings: {
      ...DEFAULT_SETTINGS,
      engine: "extendscript",
      fontSize: 14,
      initScripts: { uxp: "", extendscript: "" },
      undoPerCommand: false,
      transpileBypass: false,
      displayFilter: "all",
      maxEntries: 10_000,
      maxHistory: 10_000,
      maxDepth: 4,
    },
  };
}
