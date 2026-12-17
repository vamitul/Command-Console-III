import { createHash } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import { CONSENT_VERSION, FIELD_TEXT, FORM_TEXT, LINK_TEXT, NOTICE_TEXT } from "./texts";

/**
 * The form's words are the consent's version: every report carries CONSENT_VERSION, so
 * a change to the words after a release must bump it. This pin fails on any change; then bump
 * CONSENT_VERSION and add the new hash under it. Never edit a released line (1 is unreleased).
 */
const SIGNED: Record<number, string> = {
  1: "97e45a5f7ea70b913e6048154525bf59956b0553708d5f94637dc8de346affe0",
};

describe("the consent texts", () => {
  it("are the ones the current CONSENT_VERSION was given under", () => {
    const hash = createHash("sha256")
      .update(JSON.stringify({ FORM_TEXT, FIELD_TEXT, LINK_TEXT }))
      .digest("hex");
    expect(SIGNED[CONSENT_VERSION]).toBe(hash);
  });

  it("every row fits one line: a short name and a short detail (Vlad, 2026-10-15)", () => {
    for (const { label, detail } of [...Object.values(FIELD_TEXT), FORM_TEXT.basic])
      expect(`${label} — ${detail}`.length).toBeLessThanOrEqual(64);
  });
});

describe("the incident notices", () => {
  it("are fixed texts for codes 1 and 2 only", () => {
    expect(Object.keys(NOTICE_TEXT)).toEqual(["1", "2"]);
  });
});
