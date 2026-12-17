// The globalSetup loads the page once before the files start (test/support/harness-setup.ts): cold
// and side by side, the first load ran into the first case's 30 s budget.
import { expect, it } from "vite-plus/test";
import { warm } from "../support/harness-setup";
import { provided } from "../support/provided";

const regression = { tags: ["regression"] };

it("the warm-up load resolves once the editor renders", regression, async () => {
  const target = provided("target");
  if (target.kind !== "harness") throw new Error("harness project only");
  await expect(warm(target.url, 30000)).resolves.toBeUndefined();
});

it("the warm-up load rejects a page that never renders the editor", regression, async () => {
  await expect(warm("data:text/html,<p>no editor</p>", 1000)).rejects.toThrow(/Timeout/);
});
