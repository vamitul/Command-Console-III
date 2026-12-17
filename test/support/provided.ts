// Typed here: augmenting Vitest's ProvidedContext would mean naming bare `vitest`.
import { inject } from "vite-plus/test";
import type { TestProject } from "vite-plus/test/node";

export type PanelTarget = { kind: "harness"; url: string } | { kind: "panel"; cdpUrl: string };

export interface Provided {
  target: PanelTarget;
  initScratch: string;
}

export const provided = <K extends keyof Provided>(key: K): Provided[K] =>
  (inject as unknown as (key: K) => Provided[K])(key);

export const provide = <K extends keyof Provided>(
  project: TestProject,
  key: K,
  value: Provided[K],
) => (project.provide as unknown as (key: K, value: Provided[K]) => void)(key, value);
