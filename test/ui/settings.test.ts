// In the real panel the depth goes through the plugin's own runScript and app.doScript into each
// engine.
import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel } from "../support/panel";

// The collapsed preview of `[[[1]]]` shows the third level as `Array(1)`, or as `…` when a depth of
// 2 stopped before it.
const DEEP = "[[[1]]]";

describe.each(["es", "uxp"] as const)("%s", (engine) => {
  it("Max depth 2 stops the third level; back to 4, it renders", async ({ panel }) => {
    const was = await panel.maxDepth();
    try {
      await panel.setMaxDepth(2);
      expect(await panel.run(DEEP, { engine })).toMatchObject({
        state: "ok",
        result: expect.stringMatching(/\[\[…\]\]$/),
      });
      await panel.setMaxDepth(4);
      expect(await panel.run(DEEP, { engine })).toMatchObject({
        state: "ok",
        result: expect.stringMatching(/\[\[Array\(1\)\]\]$/),
      });
    } finally {
      await panel.setMaxDepth(was);
    }
  });
});

it("Max depth takes no value out of range", async ({ panel }) => {
  const was = await panel.maxDepth();
  try {
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "Memory" }).click();
      const input = p.getByLabel("Max depth", { exact: true });
      await input.fill("50");
      await input.press("Tab");
      await expect.poll(() => input.inputValue()).toBe("20");
      await input.fill("0");
      await input.press("Tab");
      await expect.poll(() => input.inputValue()).toBe("1");
    });
  } finally {
    await panel.setMaxDepth(was);
  }
});

// A value clamped on every keystroke would make 12, typed after clearing, come out as 20. In the
// dialog the value goes into the draft, and OK stores it.
it(
  "Max depth can be cleared and retyped key by key",
  { tags: ["regression"] },
  async ({ panel }) => {
    const was = await panel.maxDepth();
    const target = was === 12 ? 13 : 12;
    try {
      await panel.withPreferences(async (p) => {
        await p.getByRole("button", { name: "Memory" }).click();
        const input = p.getByLabel("Max depth", { exact: true });
        await input.click();
        await input.press("Control+A");
        await input.press("Backspace");
        expect(await input.inputValue()).toBe("");
        await input.pressSequentially(String(target));
        expect(await input.inputValue()).toBe(String(target));
        await input.press("Tab");
        await expect.poll(() => input.inputValue()).toBe(String(target));
        await p.getByRole("button", { name: "OK" }).click();
        await panel.waitPreferencesClosed();
      });
      expect(await panel.maxDepth()).toBe(target);
    } finally {
      await panel.setMaxDepth(was);
    }
  },
);

it("Max depth: a cleared field or Escape reverts to the stored value", async ({ panel }) => {
  const was = await panel.maxDepth();
  try {
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "Memory" }).click();
      const input = p.getByLabel("Max depth", { exact: true });
      // An empty field is not a value: when it is left, the stored one comes back.
      await input.click();
      await input.press("Control+A");
      await input.press("Backspace");
      await input.press("Tab");
      await expect.poll(() => input.inputValue()).toBe(String(was));
      // Escape drops what was typed and does not close the dialog.
      await input.click();
      await input.press("Control+A");
      await input.pressSequentially(was === 7 ? "8" : "7");
      await input.press("Escape");
      await expect.poll(() => input.inputValue()).toBe(String(was));
      expect(await panel.preferencesOpen()).toBe(true);
    });
    expect(await panel.maxDepth()).toBe(was);
  } finally {
    await panel.setMaxDepth(was);
  }
});

// Every control is put back as it was.
const fontLabel = (panel: Panel) => panel.page.getByTitle("Console font size", { exact: true });
const fontSize = async (panel: Panel) =>
  Number((await fontLabel(panel).innerText()).trim().replace("px", ""));
const editorPx = (panel: Panel) =>
  panel.page.locator(".cm-editor").evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
const babel = (panel: Panel) => panel.page.getByTitle(/^Babel transpile is (ON|OFF)/);

async function setFontSize(panel: Panel, size: number) {
  await fontLabel(panel).click();
  try {
    for (let i = 0; i < 20 && (await fontSize(panel)) !== size; i++) {
      const dir = (await fontSize(panel)) < size ? "Increase" : "Decrease";
      const was = await fontSize(panel);
      await panel.page.getByTitle(dir, { exact: true }).click();
      await expect.poll(() => fontSize(panel)).not.toBe(was);
    }
  } finally {
    await fontLabel(panel).click();
  }
  expect(await fontSize(panel)).toBe(size);
}

it("the font popover steps the size, and the editor follows at once", async ({ panel }) => {
  const was = await fontSize(panel);
  const start = was >= 24 ? 23 : was;
  try {
    await setFontSize(panel, start);
    await fontLabel(panel).click();
    await panel.page.getByTitle("Increase", { exact: true }).click();
    await expect.poll(() => fontSize(panel)).toBe(start + 1);
    await expect.poll(() => editorPx(panel)).toBe(start + 1);
    await panel.page.getByTitle("Reset to 14px", { exact: true }).click();
    await expect.poll(() => fontSize(panel)).toBe(14);
    await expect.poll(() => editorPx(panel)).toBe(14);
  } finally {
    await setFontSize(panel, was);
  }
});

it("the Babel switch flips the transpile bypass, and back", async ({ panel }) => {
  const title = async () => (await babel(panel).getAttribute("title")) ?? "";
  const was = await title();
  await babel(panel).click();
  await expect.poll(title).not.toBe(was);
  await babel(panel).click();
  await expect.poll(title).toBe(was);
});

it("the engine, Babel switch and font size survive a reload", async ({ panel }) => {
  const engine = await panel.engine();
  const font = await fontSize(panel);
  const bypass = await babel(panel).getAttribute("title");
  const other = engine === "es" ? "uxp" : "es";
  const otherFont = font === 14 ? 15 : 14;
  try {
    await panel.setEngine(other);
    await setFontSize(panel, otherFont);
    await babel(panel).click();
    await expect.poll(() => babel(panel).getAttribute("title")).not.toBe(bypass);
    // Read once, without polling: reload() must return with the restore already in.
    await panel.reload();
    expect(await panel.engine()).toBe(other);
    expect(await fontSize(panel)).toBe(otherFont);
    expect(await babel(panel).getAttribute("title")).not.toBe(bypass);
  } finally {
    await panel.setEngine(engine);
    await setFontSize(panel, font);
    if ((await babel(panel).getAttribute("title")) !== bypass) await babel(panel).click();
    await expect.poll(() => babel(panel).getAttribute("title")).toBe(bypass);
  }
});

it("panel.reload() returns with the saved engine already back", async ({ panel }) => {
  const engine = await panel.engine();
  const other = engine === "es" ? "uxp" : "es";
  try {
    await panel.setEngine(other);
    await panel.reload();
    // Read once, without polling: the restore must already be in.
    expect(await panel.engine()).toBe(other);
    await panel.setEngine(engine);
    await panel.page.waitForTimeout(300);
    expect(await panel.engine()).toBe(engine);
  } finally {
    await panel.setEngine(engine);
  }
});

it("Max depth: a chevron click and the arrow keys step it, the bound disables it", async ({
  panel,
}) => {
  const was = await panel.maxDepth();
  try {
    await panel.setMaxDepth(5);
    await panel.withPreferences(async (p) => {
      await p.getByRole("button", { name: "Memory" }).click();
      const input = p.getByLabel("Max depth", { exact: true });
      await p.getByLabel("Increase Max depth", { exact: true }).click();
      await expect.poll(() => input.inputValue()).toBe("6");
      await p.getByLabel("Decrease Max depth", { exact: true }).click();
      await p.getByLabel("Decrease Max depth", { exact: true }).click();
      await expect.poll(() => input.inputValue()).toBe("4");
      await input.focus();
      await input.press("Shift+ArrowUp");
      await expect.poll(() => input.inputValue()).toBe("14");
      await input.press("Shift+ArrowUp");
      await expect.poll(() => input.inputValue()).toBe("20");
      expect(await p.getByLabel("Increase Max depth", { exact: true }).isDisabled()).toBe(true);
      await input.press("ArrowUp");
      expect(await input.inputValue()).toBe("20");
      await p.getByRole("button", { name: "OK" }).click();
      await panel.waitPreferencesClosed();
    });
    expect(await panel.maxDepth()).toBe(20);
  } finally {
    await panel.setMaxDepth(was);
  }
});
