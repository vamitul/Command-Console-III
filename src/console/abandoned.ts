/**
 * The user stopped waiting for a UXP run. Its own module, free of InDesign imports, so
 * the executor can tell it from a transport failure.
 */
export const ABANDONED_MESSAGE =
  "Stopped waiting for this command. It may still be running in InDesign; what it logs or returns from now on is not shown.";

export class RunAbandonedError extends Error {
  constructor() {
    super(ABANDONED_MESSAGE);
    this.name = "RunAbandonedError";
  }
}
