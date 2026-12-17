// The mock host answers with the same shared code as the real host;
// test/panel/bridge-size.test.ts measures the large sizes.
import { expect } from "vite-plus/test";
import { it } from "../support/ui";
import type {} from "../../webview-ui/src/utils/probe";

it("window.__cc3Probe round trips 1MB of each shape both ways, adding no entry", async ({
  panel,
}) => {
  const before = await panel.entryCount();
  const results = await panel.page.evaluate(async () => {
    const p = window.__cc3Probe!;
    const out = [];
    for (const shape of ["string", "entries"] as const) {
      out.push(await p.fetch(shape, 2 ** 20, 30000), await p.send(shape, 2 ** 20, 30000));
    }
    return out;
  });
  for (const r of results) expect(r).toMatchObject({ ok: true, size: 2 ** 20 });
  expect(results.map((r) => `${r.direction}:${r.shape}`)).toEqual([
    "down:string",
    "up:string",
    "down:entries",
    "up:entries",
  ]);
  expect(await panel.entryCount()).toBe(before);
});

it("window.__cc3Probe refuses a bad size without sending it", async ({ panel }) => {
  const results = await panel.page.evaluate(async () => {
    const p = window.__cc3Probe!;
    return [
      await p.fetch("string", 0),
      await p.send("string", -1),
      await p.fetch("string", 2 ** 29),
    ];
  });
  expect(results.map((r) => r.ok)).toEqual([false, false, false]);
  expect(results[2].problem).toMatch(/over the cap/);
});
