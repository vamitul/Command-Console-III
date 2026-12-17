// The click is caught before the bridge, so the real panel opens no browser here: that the host
// opens it is CC3-F87, measured once by hand.
import { describe, expect } from "vite-plus/test";
import { it } from "../support/ui";
import type { Panel } from "../support/panel";

declare global {
  interface Window {
    __cc3Opened?: number;
  }
}

const logo = (panel: Panel) => panel.page.getByRole("button", { name: "Krommatine website" });

async function box(panel: Panel) {
  const b = await logo(panel).boundingBox();
  if (!b) throw new Error("the signature is not rendered");
  return b;
}

describe("signature line", () => {
  it("sits under the status bar, right-aligned, one short line", async ({ panel }) => {
    const sig = await box(panel);
    const engine = await panel.engineButton.boundingBox();
    const width = await panel.page.evaluate(() => document.documentElement.clientWidth);
    const height = await panel.page.evaluate(() => document.documentElement.clientHeight);
    expect(sig.y).toBeGreaterThanOrEqual(engine!.y + engine!.height);
    expect(width - (sig.x + sig.width)).toBeLessThanOrEqual(16);
    expect(sig.x).toBeGreaterThan(width / 2);
    expect(height - sig.y).toBeLessThanOrEqual(16);
    expect(sig.width).toBe(64);
    expect(sig.height).toBe(8);
  });

  it("stays in the same place in the Inspector", async ({ panel }) => {
    const before = await box(panel);
    await panel.page.getByRole("button", { name: "Inspector", exact: true }).click();
    try {
      await expect.poll(() => logo(panel).isVisible()).toBe(true);
      expect(await box(panel)).toEqual(before);
    } finally {
      await panel.page.getByRole("button", { name: "Console", exact: true }).click();
    }
  });

  it("breathes; under reduced motion it is still", async ({ panel }) => {
    const animation = () => logo(panel).evaluate((el) => getComputedStyle(el).animationName);
    expect(await animation()).toBe("signature-breathe");
    await panel.page.emulateMedia({ reducedMotion: "reduce" });
    try {
      expect(await animation()).toBe("none");
    } finally {
      await panel.page.emulateMedia({ reducedMotion: null });
    }
    expect(await animation()).toBe("signature-breathe");
  });

  it("on hover it stops breathing and takes the accent, fully", async ({ panel }) => {
    const style = () =>
      logo(panel).evaluate((el) => {
        const s = getComputedStyle(el);
        const probe = document.createElement("span");
        probe.style.color = "var(--color-accent-500)";
        document.body.append(probe);
        const accent = getComputedStyle(probe).color;
        probe.remove();
        return { animation: s.animationName, color: s.color, opacity: s.opacity, accent };
      });
    const rest = await style();
    expect(rest.animation).toBe("signature-breathe");
    expect(Number(rest.opacity)).toBeLessThan(1);
    await logo(panel).hover();
    await expect.poll(async () => (await style()).opacity).toBe("1");
    const hovered = await style();
    expect(hovered.animation).toBe("none");
    expect(hovered.color).toBe(hovered.accent);
    await panel.page.mouse.move(0, 0);
  });

  it("a click sends OPEN_WEBSITE, nothing else, once", async ({ panel }) => {
    // Catch the page's own message to the host, so no browser opens; let every other one through.
    await panel.page.evaluate(() => {
      const host = (window as unknown as { uxpHost: { postMessage: (m: unknown) => void } })
        .uxpHost;
      const real = host.postMessage.bind(host);
      window.__cc3Opened = 0;
      host.postMessage = (m: unknown) => {
        if ((m as { action?: string })?.action === "OPEN_WEBSITE") window.__cc3Opened!++;
        else real(m);
      };
    });
    try {
      await logo(panel).click();
      await expect.poll(() => panel.page.evaluate(() => window.__cc3Opened)).toBe(1);
      expect(await panel.run("1 + 1", { engine: "uxp" })).toMatchObject({ state: "ok" });
      expect(await panel.page.evaluate(() => window.__cc3Opened)).toBe(1);
    } finally {
      await panel.page.reload();
      await panel.editor.waitFor();
    }
  });
});
