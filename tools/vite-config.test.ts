import { describe, expect, it } from "vite-plus/test";
import config from "../vite.config";

describe("vite.config test projects", () => {
  it("gives a project with its own maxWorkers its own groupOrder, or a plain `pnpm test` runs nothing (negative)", async () => {
    const { test } = await config({ command: "serve", mode: "test" });
    const inline = test!.projects!.flatMap((p) =>
      typeof p === "object" && "test" in p && p.test ? [p.test] : [],
    );
    const capped = inline.filter((t) => t.maxWorkers !== undefined);
    expect(capped.map((t) => t.name)).toContain("harness");
    for (const t of capped) {
      const order = t.sequence?.groupOrder ?? 0;
      const sharing = inline.filter((o) => o !== t && (o.sequence?.groupOrder ?? 0) === order);
      expect(
        sharing.map((o) => o.name),
        String(t.name),
      ).toEqual([]);
    }
  });
});
