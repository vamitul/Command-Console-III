// Measures the nesting-depth guard the same way in the prelude unit tests and over COM.
import type { Envelope } from "../../types/messages";

export const nestedArrays = (n: number) => "[".repeat(n) + "1" + "]".repeat(n);

export function renderedDepth(env: Envelope | undefined): { arrays: number; end: string } {
  let arrays = 0;
  let e = env;
  while (e && e.dataType === "ARRAY") {
    arrays++;
    e = e.response[0];
  }
  return { arrays, end: e ? e.dataType : "none" };
}
