import { describe, expect, it } from "vite-plus/test";
import { toFields, toTelemetryChoice, toTelemetryView } from "./telemetry-protocol";

/** The form's protocol guards: consent is never guessed at (R26). */

describe("toTelemetryChoice", () => {
  it("keeps known fields once, in form order", () => {
    expect(
      toTelemetryChoice({ share: true, fields: ["features", "versions", "features"] }),
    ).toEqual({ share: true, fields: ["versions", "features"] });
  });

  it("share off carries no fields", () => {
    expect(toTelemetryChoice({ share: false, fields: ["versions"] })).toEqual({
      share: false,
      fields: [],
    });
  });

  it.each([
    null,
    "yes",
    { share: "true", fields: [] },
    { share: true },
    { share: true, fields: "versions" },
    { share: true, fields: ["versions", "email"] },
  ])("%j is no choice, never a narrower one (negative)", (v) => {
    expect(toTelemetryChoice(v)).toBeNull();
  });
});

describe("toTelemetryView", () => {
  const view = {
    ask: ["versions"],
    offered: ["versions", "features"],
    choice: null,
    features: [{ name: "a", description: "A" }, { name: 3 }],
    installId: null,
    forgetPending: false,
    lastSent: { date: "2026-10-15", body: "{}" },
    notice: 1,
    beta: true,
  };

  it("passes a good view, dropping a bad feature row", () => {
    expect(toTelemetryView(view)).toEqual({ ...view, features: [{ name: "a", description: "A" }] });
  });

  it("repairs bad fields one by one", () => {
    expect(
      toTelemetryView({
        ...view,
        lastSent: { date: "today", body: "{}" },
        notice: "1",
        beta: "yes",
      }),
    ).toMatchObject({ lastSent: null, notice: null, beta: false });
  });

  it.each([null, [], { offered: "all" }])("%j is no view: no form (negative)", (v) => {
    expect(toTelemetryView(v)).toBeNull();
  });

  it("toFields drops unknown names", () => {
    expect(toFields(["coinstalled", "x"])).toEqual(["coinstalled"]);
    expect(toFields("x")).toBeNull();
  });
});
