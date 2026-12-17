// No value makes the output scroll sideways. The 280px width is set on <body>, because
// the panel's viewport cannot be resized over CDP.
import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel } from "../support/panel";

const LONG = "a".repeat(300);
const PATH =
  "C:/Users/vladv/AppData/Local/Temp/Adobe/UXP/PluginsStorage/IDSN/21/Developer/" +
  "COMMAND_CONSOLE_III/PluginData/cc3-bridge.txt";
const KEY = "k".repeat(200);

// These also run on ExtendScript, which has no `repeat` of its own, so the long text is spliced in.
const CASES: [string, string][] = [
  ["a 300-char spaceless string", `"${LONG}"`],
  ["a long path in an array", `["${PATH}"]`],
  ["a long object key", `({"${KEY}": 1})`],
  ["a long error message", `throw new Error("${LONG}")`],
];

/**
 * Measures the case's own entry: its rightmost descendant against the scroller's client width. The
 * scroller's scrollWidth would count every older entry too. The scroller itself must not scroll
 * either.
 */
const sideways = (panel: Panel) =>
  panel.page.locator("[data-count]").evaluate((el) => {
    const scroller = el.closest(".overflow-y-auto") as HTMLElement;
    const entries = [...el.querySelectorAll("[data-entry]:not([data-entry^='sys-'])")];
    const newest = entries[entries.length - 1];
    const left = scroller.getBoundingClientRect().left;
    let reach = 0;
    for (const d of [newest, ...newest.querySelectorAll("*")])
      reach = Math.max(reach, d.getBoundingClientRect().right - left);
    return { reach: Math.round(reach), client: scroller.clientWidth };
  });

async function expandAll(panel: Panel) {
  const entry = panel.page.locator("[data-entry]:not([data-entry^='sys-'])").last();
  const rows = entry.locator('[data-part="result"] button');
  for (let i = 0; i < 5 && (await rows.count()) > i; i++) await rows.nth(i).click();
}

describe.each([undefined, 280])("at width %s", (width) => {
  for (const [name, code] of CASES) {
    it(`${name} wraps: the output does not scroll sideways`, async ({ panel }) => {
      const { page } = panel;
      const was = await page.evaluate((w) => {
        const prev = document.body.style.width;
        if (w) document.body.style.width = `${w}px`;
        return prev;
      }, width);
      try {
        const got = await panel.run(code);
        expect(got.state).toBe(code.startsWith("throw") ? "error" : "ok");
        let m = await sideways(panel);
        expect(m.reach, `collapsed: ${JSON.stringify(m)}`).toBeLessThanOrEqual(m.client);
        await expandAll(panel);
        m = await sideways(panel);
        expect(m.reach, `expanded: ${JSON.stringify(m)}`).toBeLessThanOrEqual(m.client);
      } finally {
        await page.evaluate((prev) => (document.body.style.width = prev), was);
      }
    });
  }
});

it("a short value stays on one line", async ({ panel }) => {
  await panel.run('"short"');
  const entry = panel.page.locator("[data-entry]:not([data-entry^='sys-'])").last();
  const { height, line } = await entry.locator('[data-part="result"]').evaluate((el) => {
    const cs = getComputedStyle(el.querySelector("span:last-child, div")!);
    return {
      height: el.getBoundingClientRect().height,
      line: parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5,
    };
  });
  // One line, plus the row's own top padding.
  expect(height).toBeLessThan(line * 1.5 + 8);
});

// A log line shows each argument as a value tree, in a row that wraps.
const LOG_CASES: [string, string][] = [
  [
    "a warned object with a long path, key and string",
    `console.warn({ p: "${PATH}", "${KEY}": 1, s: "${LONG}" })`,
  ],
  ["a logged 300-char string", `console.log("${LONG}")`],
  ["a logged label and a path array", `console.log("label", ["${PATH}"])`],
  ["an errored nested object", `console.error({ outer: { inner: "${PATH}" } })`],
];

async function expandLogs(panel: Panel) {
  const entry = panel.page.locator("[data-entry]:not([data-entry^='sys-'])").last();
  const rows = entry.locator('[data-part="log"] button');
  for (let i = 0; i < 6 && (await rows.count()) > i; i++) await rows.nth(i).click();
}

describe.each([undefined, 280])("log lines at width %s", (width) => {
  for (const [name, code] of LOG_CASES) {
    it(`${name} wraps: the output does not scroll sideways`, async ({ panel }) => {
      const { page } = panel;
      const was = await page.evaluate((w) => {
        const prev = document.body.style.width;
        if (w) document.body.style.width = `${w}px`;
        return prev;
      }, width);
      try {
        const got = await panel.run(code);
        expect(got.state).toBe("ok");
        let m = await sideways(panel);
        expect(m.reach, `collapsed: ${JSON.stringify(m)}`).toBeLessThanOrEqual(m.client);
        await expandLogs(panel);
        m = await sideways(panel);
        expect(m.reach, `expanded: ${JSON.stringify(m)}`).toBeLessThanOrEqual(m.client);
      } finally {
        await page.evaluate((prev) => (document.body.style.width = prev), was);
      }
    });
  }
});

it("short log parts share one line (negative)", async ({ panel }) => {
  await panel.run('console.log("a", "b", 1)');
  const entry = panel.page.locator("[data-entry]:not([data-entry^='sys-'])").last();
  // The last log line, because the panel's init script warns first when no document is open.
  const tops = await entry
    .locator('[data-part="log"]')
    .last()
    .locator("> div:last-child > *")
    .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(tops.length).toBe(3);
  expect(new Set(tops).size).toBe(1);
});

// A short key must stay on one line: `pages:` split into `page` and `s:` looks like an extra member
// (CC3-F84).
const KEY_CASES: [string, string][] = [
  ["a logged { pages: 1 }", "console.log({ pages: 1 })"],
  ["a logged key longer than its value", "console.log({ appliedParagraphStyle: 1 })"],
  ["a logged object after a label", 'console.log("x", { pages: 1 })'],
  ["a logged object before another part", 'console.log({ pages: 1 }, "x")'],
  ["a logged { a: 1 } (negative)", "console.log({ a: 1 })"],
  ["a returned ({ pages: 1 }) (negative)", "({ pages: 1 })"],
];

for (const [name, code] of KEY_CASES) {
  it(`${name}: expanded, its key stays on one line`, async ({ panel }) => {
    const got = await panel.run(code);
    expect(got.state).toBe("ok");
    const entry = panel.page.locator("[data-entry]:not([data-entry^='sys-'])").last();
    await entry.locator("button[aria-expanded=false]").first().click();
    const labels = await entry.locator("[data-label]").evaluateAll((els) =>
      els.map((el) => {
        const cs = getComputedStyle(el);
        const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
        return {
          text: el.textContent,
          lines: Math.round(el.getBoundingClientRect().height / line),
        };
      }),
    );
    expect(labels.length).toBe(1);
    expect(labels[0].lines, JSON.stringify(labels)).toBe(1);
  });
}

// A nested row that expands is as wide as its content, so a width limit on its key relative to the
// row would wrap `selection:`.
const NESTED_CASES: [string, string][] = [
  ["a returned nested array", "({ selection: [], selectedPageItems: [1] })"],
  ["a returned nested object", "({ preferences: {}, pages: { a: 1 } })"],
  ["a logged nested array", "console.log({ selection: [], selectedPageItems: [1] })"],
  ["a nested short key (negative)", "({ a: [] })"],
];

for (const [name, code] of NESTED_CASES) {
  it(`${name}: collapsed, its key stays on one line`, async ({ panel }) => {
    const got = await panel.run(code);
    expect(got.state).toBe("ok");
    const entry = panel.page.locator("[data-entry]:not([data-entry^='sys-'])").last();
    await entry.locator("button[aria-expanded=false]").first().click();
    const labels = await entry.locator("[data-label]").evaluateAll((els) =>
      els.map((el) => {
        const cs = getComputedStyle(el);
        const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
        return {
          text: el.textContent,
          lines: Math.round(el.getBoundingClientRect().height / line),
        };
      }),
    );
    expect(labels.length).toBeGreaterThan(0);
    for (const l of labels) expect(l.lines, JSON.stringify(labels)).toBe(1);
  });
}

it("a nested long key still wraps within its row", async ({ panel }) => {
  const got = await panel.run(`({ o: {"${KEY}": []} })`);
  expect(got.state).toBe("ok");
  await expandAll(panel);
  const m = await sideways(panel);
  expect(m.reach, JSON.stringify(m)).toBeLessThanOrEqual(m.client);
  const entry = panel.page.locator("[data-entry]:not([data-entry^='sys-'])").last();
  const key = entry.locator("[data-label]", { hasText: "kkkk" });
  const lines = await key.evaluate((el) => {
    const cs = getComputedStyle(el);
    const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
    return Math.round(el.getBoundingClientRect().height / line);
  });
  expect(lines).toBeGreaterThan(1);
});
