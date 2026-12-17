import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel } from "../support/panel";

describe.each(["es", "uxp"] as const)("%s", (engine) => {
  it("expression echo", async ({ panel }) => {
    expect(await panel.run("1 + 1", { engine })).toMatchObject({ state: "ok", result: "2" });
  });

  it("multi-arg log", async ({ panel }) => {
    const got = await panel.run('console.log("doc:", { pages: 1 });', { engine });
    expect(got).toMatchObject({
      state: "ok",
      logs: [expect.stringMatching(/^"doc:"\s+\{pages: 1\}$/)],
    });
    const log = panel.page.locator("[data-entry]").last();
    await expect.poll(() => log.locator("[data-opener]").count()).toBe(1);
  });

  it("thrown error", async ({ panel }) => {
    const got = await panel.run('function inner() {\n  throw new Error("boom");\n}\ninner();', {
      engine,
    });
    expect(got).toMatchObject({ state: "error", error: expect.stringMatching(/^Error: boom/) });
  });

  it("syntax error is an entry, not a modal", async ({ panel }) => {
    const got = await panel.run("const ((", { engine });
    expect(got).toMatchObject({ state: "error", error: expect.stringMatching(/SyntaxError/) });
  });

  it("error as a value is data", async ({ panel }) => {
    const got = await panel.run('new Error("just data")', { engine });
    expect(got).toMatchObject({ state: "ok", result: expect.stringMatching(/just data/) });
  });
});

it("newest entry scrolls into view", async ({ panel }) => {
  await panel.run("'last'", { engine: "es" });
  const box = await panel.page
    .locator("[data-entry]")
    .last()
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, h: window.innerHeight };
    });
  expect(box.bottom).toBeGreaterThan(0);
  expect(box.top).toBeLessThan(box.h);
});

describe.each(["es", "uxp"] as const)("%s", (engine) => {
  it("expanding a result shows the kind tokens Object and Array(n)", async ({ panel }) => {
    const got = await panel.run("({ a: 1, b: [1, 2] })", { engine });
    expect(got).toMatchObject({
      state: "ok",
      result: expect.stringMatching(/\{a: 1, b: \[1, 2\]\}$/),
    });
    const result = panel.page.locator('[data-part="result"]').last();
    await result.getByRole("button").first().click();
    await expect.poll(() => result.innerText()).toMatch(/Object/);
    await result.getByRole("button", { name: /b:/ }).click();
    await expect.poll(() => result.innerText()).toMatch(/Array\(2\)/);
  });
});

async function meta(panel: Panel, command: string) {
  const before = await panel.entryCount();
  await panel.type(command);
  await panel.editor.press("Enter");
  await expect.poll(() => panel.entryCount()).toBe(before + 1);
  const last = panel.page.locator("[data-entry]").last();
  return { id: await last.getAttribute("data-entry"), text: await last.innerText() };
}

// These add an entry in the UI and change nothing else, so they are safe in the real panel. `:cls`
// and `:history clear` would wipe its console memory, so they are tested in test/harness/ and in
// webview-ui/.
it(":help adds a system entry listing the meta-commands and keys", async ({ panel }) => {
  const { id, text } = await meta(panel, ":help");
  expect(id).toMatch(/^sys-/);
  // The version comes first, after the echoed input. Neither the harness nor a dev panel is the
  // beta package, so nothing follows the number.
  const build = /^Command Console III \d+\.\d+\.\d+$/m.exec(text);
  expect(build).not.toBeNull();
  expect(build!.index).toBeLessThan(text.indexOf("Metacommands:"));
  for (const part of [":cls all", ":history clear", ":reset", "Shift+Enter"]) {
    expect(text).toContain(part);
  }
  expect(text).not.toContain("Ctrl+");
});

it(":cls with an unknown scope clears nothing and says so", async ({ panel }) => {
  await panel.run("'kept'", { engine: "es" });
  const before = await panel.entryCount();
  const { id, text } = await meta(panel, ":cls nonsense");
  expect(id).toMatch(/^sys-/);
  expect(text).toContain('Unknown :cls scope "nonsense" — see :help');
  expect(await panel.entryCount()).toBe(before + 1);
});

// All shows both engines with tinted tags. An engine filter hides the other engine and the tint
// (CC3-D10).
it("the filter hides the other engine, and only All tints the tags", async ({ panel }) => {
  const filter = await panel.filter();
  const engine = await panel.engine();
  const tag = (id: string) => panel.page.locator(`[data-entry="${id}"] [title^="Ran in the"]`);
  const colour = (id: string) => tag(id).evaluate((el) => getComputedStyle(el).color);
  const token = (name: string) =>
    panel.page.evaluate((n) => {
      const probe = document.createElement("span");
      probe.style.color = `var(${n})`;
      document.body.appendChild(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c;
    }, name);
  try {
    await panel.setFilter("Show both engines");
    const idOf = async (code: string, e: "es" | "uxp") => {
      const before = await panel.entryCount();
      await panel.run(code, { engine: e });
      return panel.newEntry(before);
    };
    const es = await idOf("'tint-es'", "es");
    const uxp = await idOf("'tint-uxp'", "uxp");
    expect(await colour(es)).toBe(await token("--color-engine-es-500"));
    expect(await colour(uxp)).toBe(await token("--color-engine-uxp-500"));

    await panel.setFilter("Show only ExtendScript entries");
    await expect.poll(() => panel.page.locator(`[data-entry="${uxp}"]`).count()).toBe(0);
    await expect.poll(() => panel.page.locator(`[data-entry="${es}"]`).count()).toBe(1);
    expect(await colour(es)).toBe(await token("--color-text-700"));
    expect(await panel.engine()).toBe("uxp");

    await panel.setFilter("Show only UXP entries");
    await expect.poll(() => panel.page.locator(`[data-entry="${es}"]`).count()).toBe(0);
    await expect.poll(() => panel.page.locator(`[data-entry="${uxp}"]`).count()).toBe(1);
  } finally {
    await panel.setEngine(engine);
    if (filter) await panel.setFilter(filter);
  }
});
