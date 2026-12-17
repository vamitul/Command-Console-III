// The tests leave the size as they found it.
import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel } from "../support/panel";

const trigger = (panel: Panel) => panel.page.getByTitle("Console font size", { exact: true });
const inc = (panel: Panel) => panel.page.getByTitle("Increase", { exact: true });
const dec = (panel: Panel) => panel.page.getByTitle("Decrease", { exact: true });
const reset = (panel: Panel) => panel.page.getByTitle("Reset to 14px", { exact: true });
const size = async (panel: Panel) =>
  Number((await trigger(panel).innerText()).trim().replace("px", ""));

const expectClosed = (panel: Panel) => expect.poll(() => inc(panel).count()).toBe(0);
const expectOpen = (panel: Panel) => expect.poll(() => inc(panel).isVisible()).toBe(true);

async function withPopover(panel: Panel, body: () => Promise<void>) {
  const was = await size(panel);
  await trigger(panel).click();
  await inc(panel).waitFor();
  try {
    await body();
  } finally {
    if (!(await inc(panel).isVisible())) await trigger(panel).click();
    for (let i = 0; i < 30 && (await size(panel)) !== was; i++) {
      await ((await size(panel)) < was ? inc(panel) : dec(panel)).click();
    }
    await trigger(panel).click();
    await expectClosed(panel);
  }
}

describe("font-size popover dismissal", () => {
  it("a click on the output closes it", { tags: ["regression"] }, async ({ panel }) => {
    await withPopover(panel, async () => {
      await panel.page.locator("[data-count]").click({ position: { x: 5, y: 5 } });
      await expectClosed(panel);
    });
  });

  it("a click on the input closes it", { tags: ["regression"] }, async ({ panel }) => {
    await withPopover(panel, async () => {
      await panel.editor.click();
      await expectClosed(panel);
    });
  });

  it("Escape closes it", { tags: ["regression"] }, async ({ panel }) => {
    await withPopover(panel, async () => {
      await panel.page.keyboard.press("Escape");
      await expectClosed(panel);
    });
  });

  it("the trigger toggles it open and closed", async ({ panel }) => {
    await withPopover(panel, async () => {
      await trigger(panel).click();
      await expectClosed(panel);
      await trigger(panel).click();
      await expectOpen(panel);
    });
  });

  it("− and + step the size and leave it open", async ({ panel }) => {
    await withPopover(panel, async () => {
      const start = await size(panel);
      const up = start >= 24 ? dec : inc;
      await up(panel).click();
      await expect.poll(() => size(panel)).not.toBe(start);
      await expectOpen(panel);
      await (up === inc ? dec : inc)(panel).click();
      await expect.poll(() => size(panel)).toBe(start);
      await expectOpen(panel);
    });
  });

  it("reset sets 14px and closes it", { tags: ["regression"] }, async ({ panel }) => {
    await withPopover(panel, async () => {
      await reset(panel).click();
      await expect.poll(() => size(panel)).toBe(14);
      await expectClosed(panel);
    });
  });

  it("a click in the popover's padding keeps it open (negative)", async ({ panel }) => {
    await withPopover(panel, async () => {
      await inc(panel)
        .locator("..")
        .click({ position: { x: 1, y: 1 } });
      await expectOpen(panel);
    });
  });

  it("Escape with it closed does nothing (negative)", async ({ panel }) => {
    await panel.page.keyboard.press("Escape");
    await expectClosed(panel);
    expect(await panel.editor.isVisible()).toBe(true);
  });
});

// A text − or + sits wherever the font's metrics put it, so the steppers draw an icon centred in a
// box; every control shares one centre line.
describe("font-size popover layout", () => {
  const MIN_HIT = 24; // px: the smallest button that can be hit without aiming

  const boxes = (panel: Panel) =>
    inc(panel)
      .locator("..")
      .evaluate((row) =>
        [...row.children].map((el) => {
          const r = el.getBoundingClientRect();
          const icon = el.querySelector("svg")?.getBoundingClientRect();
          return {
            title: el.getAttribute("title") ?? el.tagName,
            top: r.top,
            height: r.height,
            width: r.width,
            iconMid: icon ? icon.top + icon.height / 2 : null,
            iconCenterX: icon ? icon.left + icon.width / 2 : null,
            left: r.left,
          };
        }),
      );

  it("every control in the row shares one vertical centre", async ({ panel }) => {
    await withPopover(panel, async () => {
      const row = await boxes(panel);
      expect(row.length).toBe(4);
      const mids = row.map((b) => b.top + b.height / 2);
      for (const m of mids) expect(Math.abs(m - mids[0])).toBeLessThanOrEqual(0.5);
    });
  });

  it("−, + and reset are at least 24px tall, − and + 24px wide", async ({ panel }) => {
    await withPopover(panel, async () => {
      for (const b of await boxes(panel)) {
        if (!["Decrease", "Increase", "Reset to 14px"].includes(b.title)) continue;
        expect(b.height, b.title).toBeGreaterThanOrEqual(MIN_HIT);
        if (b.title !== "Reset to 14px") expect(b.width, b.title).toBeGreaterThanOrEqual(MIN_HIT);
      }
    });
  });

  it("− and + are icons centred in their button", async ({ panel }) => {
    await withPopover(panel, async () => {
      for (const b of await boxes(panel)) {
        if (b.title !== "Decrease" && b.title !== "Increase") continue;
        expect(b.iconMid, b.title).not.toBeNull();
        expect(Math.abs(b.iconMid! - (b.top + b.height / 2)), b.title).toBeLessThanOrEqual(0.5);
        expect(Math.abs(b.iconCenterX! - (b.left + b.width / 2)), b.title).toBeLessThanOrEqual(0.5);
      }
    });
  });

  it("the size readout is not a button (negative)", async ({ panel }) => {
    await withPopover(panel, async () => {
      const row = await boxes(panel);
      expect(row.filter((b) => b.title === "SPAN").length).toBe(1);
    });
  });
});
