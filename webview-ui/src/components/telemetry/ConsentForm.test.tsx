import { describe, expect, it, vi } from "vite-plus/test";
import { fireEvent, render, screen } from "@testing-library/react";
import type {
  TelemetryChoice,
  TelemetryField,
  TelemetryLink,
  TelemetryView,
} from "../../../../types/telemetry-protocol";
import { FORM_TEXT } from "../../../../src/telemetry/texts";
import {
  FirstRunForm,
  linkVia,
  nextChoice,
  NoticeBanner,
  prettyReport,
  UsagePage,
} from "./ConsentForm";

// The usage-data consent form: KTM-D03's rules, each with its negative.

const VIEW: TelemetryView = {
  ask: ["versions", "coinstalled", "features"],
  offered: ["versions", "coinstalled", "features"],
  choice: null,
  features: [],
  installId: null,
  forgetPending: false,
  lastSent: null,
  notice: null,
  beta: false,
};

const opened = vi.fn<(l: TelemetryLink) => void>();
const link = linkVia(opened);
const box = (name: RegExp) => screen.getByRole("checkbox", { name });
const button = (name: string) => screen.getByRole("button", { name });

function firstRun(view: Partial<TelemetryView> = {}) {
  const onAnswer = vi.fn<(c: TelemetryChoice) => void>();
  render(<FirstRunForm view={{ ...VIEW, ...view }} onAnswer={onAnswer} link={link} />);
  return onAnswer;
}

describe("the tree's rule (Vlad, 2026-10-15)", () => {
  const OFF = { share: false, fields: [] as TelemetryField[] };
  const all = VIEW.offered;

  it("an option on turns the main switch on", () => {
    expect(nextChoice(OFF, all, "features", true)).toEqual({ share: true, fields: ["features"] });
  });

  it("the main switch or Basic usage on turns sharing on with no option", () => {
    expect(nextChoice(OFF, all, "main", true)).toEqual({ share: true, fields: [] });
    expect(nextChoice(OFF, all, "basic", true)).toEqual({ share: true, fields: [] });
  });

  it("Basic usage or the main switch off clears every option", () => {
    const on = { share: true, fields: ["versions", "features"] as TelemetryField[] };
    expect(nextChoice(on, all, "basic", false)).toEqual(OFF);
    expect(nextChoice(on, all, "main", false)).toEqual(OFF);
  });

  it("the last option off keeps Basic usage, so sharing stays on (negative)", () => {
    const on = { share: true, fields: ["features"] as TelemetryField[] };
    expect(nextChoice(on, all, "features", false)).toEqual({ share: true, fields: [] });
  });
});

describe("the first-run form", () => {
  it("is the tree with every box off, nothing locked", () => {
    firstRun();
    for (const name of [
      /Share usage data/,
      /Basic usage/,
      /Feature use/,
      /Versions/,
      /Other Krommatine/,
    ]) {
      expect(box(name)).not.toBeChecked();
      expect(box(name)).toBeEnabled();
    }
    expect(screen.getByText(FORM_TEXT.intro)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(FORM_TEXT.later))).toBeInTheDocument();
  });

  it("OK with nothing checked answers: share nothing", () => {
    const onAnswer = firstRun();
    fireEvent.click(button("OK"));
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({ share: false, fields: [] });
  });

  it("checking an option checks Share and Basic usage; OK sends it", () => {
    const onAnswer = firstRun();
    fireEvent.click(box(/Feature use/));
    expect(box(/Share usage data/)).toBeChecked();
    expect(box(/Basic usage/)).toBeChecked();
    fireEvent.click(box(/Versions/));
    fireEvent.click(button("OK"));
    expect(onAnswer).toHaveBeenCalledExactlyOnceWith({
      share: true,
      fields: ["versions", "features"],
    });
  });

  it("unchecking Basic usage unchecks everything (negative)", () => {
    const onAnswer = firstRun();
    fireEvent.click(box(/Feature use/));
    fireEvent.click(box(/Basic usage/));
    expect(box(/Share usage data/)).not.toBeChecked();
    expect(box(/Feature use/)).not.toBeChecked();
    fireEvent.click(button("OK"));
    expect(onAnswer).toHaveBeenCalledWith({ share: false, fields: [] });
  });

  it("has only OK and the privacy link, and Esc does not answer (negative)", () => {
    const onAnswer = firstRun();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Privacy policy",
      "OK",
    ]);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onAnswer).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("the privacy link asks the host to open it", () => {
    opened.mockClear();
    firstRun();
    fireEvent.click(button("Privacy policy"));
    expect(opened).toHaveBeenCalledExactlyOnceWith("privacy");
  });

  it("asked again after an update, it shows only the new kind of data", () => {
    const onAnswer = firstRun({
      ask: ["coinstalled"],
      choice: { share: true, fields: ["features"] },
    });
    expect(screen.getByText(FORM_TEXT.askAgain)).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    fireEvent.click(box(/Other Krommatine plugins/));
    fireEvent.click(button("OK"));
    expect(onAnswer).toHaveBeenCalledWith({ share: true, fields: ["coinstalled"] });
  });

  it("asked again, OK with the new box off declines it (negative)", () => {
    const onAnswer = firstRun({
      ask: ["coinstalled"],
      choice: { share: true, fields: ["features"] },
    });
    fireEvent.click(button("OK"));
    expect(onAnswer).toHaveBeenCalledWith({ share: false, fields: [] });
  });

  it("the beta note shows in a beta build only", () => {
    firstRun({ beta: true });
    expect(screen.getByText(FORM_TEXT.beta)).toBeInTheDocument();
  });

  it("a normal build has no beta note (negative)", () => {
    firstRun();
    expect(screen.queryByText(FORM_TEXT.beta)).toBeNull();
  });
});

function usagePage(view: Partial<TelemetryView>, draft: TelemetryChoice) {
  const onChange = vi.fn<(c: TelemetryChoice) => void>();
  render(<UsagePage view={{ ...VIEW, ...view }} draft={draft} onChange={onChange} link={link} />);
  return onChange;
}

describe("Preferences › Usage data", () => {
  const sharing: Partial<TelemetryView> = {
    ask: null,
    choice: { share: true, fields: ["features"] },
    installId: "0123456789abcdef0123456789abcdef",
    lastSent: { date: "2026-10-15", body: '{"schema":1,"id":"0123"}' },
  };

  it("shows the install ID and, folded, the last report exactly as sent", () => {
    usagePage(sharing, { share: true, fields: ["features"] });
    expect(screen.getByText("0123456789abcdef0123456789abcdef")).toBeInTheDocument();
    expect(screen.getByText(/Last report, 2026-10-15/)).toBeInTheDocument();
    const pre = document.querySelector("[data-part=usage-last-sent]")!;
    expect(pre.textContent).toBe(prettyReport('{"schema":1,"id":"0123"}'));
    expect(pre.closest("details")!.open).toBe(false);
  });

  it("a field switch edits the draft, in protocol order", () => {
    const onChange = usagePage(sharing, { share: true, fields: ["features"] });
    fireEvent.click(box(/Versions/));
    expect(onChange).toHaveBeenCalledWith({ share: true, fields: ["versions", "features"] });
  });

  it("switching usage data off clears the fields", () => {
    const onChange = usagePage(sharing, { share: true, fields: ["features"] });
    fireEvent.click(box(/Share usage data/));
    expect(onChange).toHaveBeenCalledWith({ share: false, fields: [] });
  });

  it("with usage data off every row is off, and the erase is said (negative)", () => {
    usagePage(sharing, { share: false, fields: [] });
    expect(box(/Feature use/)).not.toBeChecked();
    expect(box(/Basic usage/)).not.toBeChecked();
    expect(screen.getByText(FORM_TEXT.erase)).toBeInTheDocument();
  });

  it("checking an option there turns usage data back on", () => {
    const onChange = usagePage(sharing, { share: false, fields: [] });
    fireEvent.click(box(/Feature use/));
    expect(onChange).toHaveBeenCalledWith({ share: true, fields: ["features"] });
  });

  it("no ID and no report line before anything was shared (negative)", () => {
    usagePage({ ask: null, choice: { share: false, fields: [] } }, { share: false, fields: [] });
    expect(document.querySelector("[data-part=usage-id]")).toBeNull();
    expect(screen.queryByText(FORM_TEXT.noneSent)).toBeNull();
    expect(screen.queryByText(FORM_TEXT.erase)).toBeNull();
  });

  it("a waiting erase request says so", () => {
    usagePage({ ask: null, forgetPending: true }, { share: false, fields: [] });
    expect(screen.getByText(FORM_TEXT.erasePending)).toBeInTheDocument();
  });

  it("the privacy policy and the newsletter are real links through the host", () => {
    opened.mockClear();
    usagePage(sharing, { share: true, fields: [] });
    fireEvent.click(button("Privacy policy"));
    fireEvent.click(button("Newsletter"));
    expect(opened.mock.calls).toEqual([["privacy"], ["newsletter"]]);
  });
});

describe("the incident notice", () => {
  it("shows the fixed text for its code, and closes", () => {
    const onDismiss = vi.fn();
    render(<NoticeBanner code={1} onDismiss={onDismiss} link={link} />);
    expect(screen.getByRole("alert").textContent).toMatch(
      /security incident involving plugin usage data/,
    );
    fireEvent.click(button("Close the notice"));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("an unknown code shows nothing (negative)", () => {
    render(<NoticeBanner code={7} onDismiss={() => {}} link={link} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
