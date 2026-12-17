import { useState, type ReactNode } from "react";
import type {
  TelemetryChoice,
  TelemetryField,
  TelemetryLink,
  TelemetryView,
} from "../../../../types/telemetry-protocol";
import { FIELD_TEXT, FORM_TEXT, LINK_TEXT, NOTICE_TEXT } from "../../../../src/telemetry/texts";

/**
 * These forms must not depend on the rest of CC3, except for the theme's class names, so that they
 * can move into a shared package with src/telemetry/.
 */

/** The page sends the link's name. Only the host knows its URL. */
export type LinkRenderer = (link: TelemetryLink) => ReactNode;

export function linkVia(open: (link: TelemetryLink) => void): LinkRenderer {
  return (link) => (
    <button
      type="button"
      data-link={link}
      onClick={() => open(link)}
      className="text-accent-400 underline hover:text-accent-500"
    >
      {LINK_TEXT[link]}
    </button>
  );
}

const ROW_ORDER: readonly TelemetryField[] = ["features", "versions", "coinstalled"];

function Row({
  label,
  detail,
  checked,
  field,
  onChange,
}: {
  label: string;
  detail: string;
  checked: boolean;
  field: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="flex items-baseline gap-gui-sm text-xs text-text-500">
      <input
        type="checkbox"
        data-field={field}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="translate-y-[0.15em]"
      />
      <span>
        {label} <span className="text-text-700">— {detail}</span>
      </span>
    </label>
  );
}

/**
 * "main" and "basic" are the same switch, because every report has the basic part. Turning an
 * option on turns them on too. Turning them off clears every option.
 */
export function nextChoice(
  value: TelemetryChoice,
  offered: readonly TelemetryField[],
  box: "main" | "basic" | TelemetryField,
  on: boolean,
): TelemetryChoice {
  if (box === "main" || box === "basic")
    return on ? { share: true, fields: value.fields } : { share: false, fields: [] };
  const fields = offered.filter((f) => (f === box ? on : value.fields.includes(f)));
  return { share: on ? true : value.share, fields };
}

export function UsageTree({
  offered,
  value,
  onChange,
}: {
  offered: readonly TelemetryField[];
  value: TelemetryChoice;
  onChange: (next: TelemetryChoice) => void;
}) {
  const set = (box: "main" | "basic" | TelemetryField, on: boolean) =>
    onChange(nextChoice(value, offered, box, on));
  return (
    <div className="flex flex-col gap-gui-sm" data-part="usage-fields">
      <label className="flex items-center gap-gui-sm text-sm text-text-500">
        <input
          type="checkbox"
          data-field="share"
          checked={value.share}
          onChange={(e) => set("main", e.target.checked)}
        />
        {FORM_TEXT.main}
      </label>
      <div className="flex flex-col gap-gui-sm pl-gui-2xl">
        <Row
          field="basic"
          label={FORM_TEXT.basic.label}
          detail={FORM_TEXT.basic.detail}
          checked={value.share}
          onChange={(on) => set("basic", on)}
        />
        {ROW_ORDER.filter((f) => offered.includes(f)).map((f) => (
          <Row
            key={f}
            field={f}
            label={FIELD_TEXT[f].label}
            detail={FIELD_TEXT[f].detail}
            checked={value.share && value.fields.includes(f)}
            onChange={(on) => set(f, on)}
          />
        ))}
      </div>
    </div>
  );
}

const okButton =
  "self-end px-gui-2xl py-gui-md text-sm font-medium rounded-sm bg-accent-600 " +
  "hover:bg-accent-hover-600 text-on-accent-500";

/**
 * Has no close button and no Esc on purpose: OK is the only way to answer.
 */
export function FirstRunForm({
  view,
  onAnswer,
  link,
}: {
  view: TelemetryView;
  onAnswer: (choice: TelemetryChoice) => void;
  link: LinkRenderer;
}) {
  const ask = view.ask ?? [];
  const [value, setValue] = useState<TelemetryChoice>({ share: false, fields: [] });
  const [added, setAdded] = useState<TelemetryField[]>([]);
  // A user who already shares is asked only about the new kinds of data.
  const again = view.choice?.share === true;
  const ok = () =>
    onAnswer(
      again
        ? { share: added.length > 0, fields: added }
        : {
            share: value.share,
            fields: value.share ? ask.filter((f) => value.fields.includes(f)) : [],
          },
    );
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-panel-background-600/80 p-gui-xl"
      data-part="usage-form"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="usage-form-title"
        className="flex w-full max-w-110 max-h-full flex-col gap-gui-lg overflow-auto rounded-sm border
          border-border-500 bg-panel-background-500 p-gui-xl shadow-lg"
      >
        <h2 id="usage-form-title" className="text-sm font-semibold text-text-500">
          {FORM_TEXT.title}
        </h2>
        <p className="text-xs text-text-500">{again ? FORM_TEXT.askAgain : FORM_TEXT.intro}</p>
        {again ? (
          <div className="flex flex-col gap-gui-sm" data-part="usage-fields">
            {ROW_ORDER.filter((f) => ask.includes(f)).map((f) => (
              <Row
                key={f}
                field={f}
                label={FIELD_TEXT[f].label}
                detail={FIELD_TEXT[f].detail}
                checked={added.includes(f)}
                onChange={(on) =>
                  setAdded((cur) => (on ? [...cur, f] : cur.filter((x) => x !== f)))
                }
              />
            ))}
          </div>
        ) : (
          <UsageTree offered={ask} value={value} onChange={setValue} />
        )}
        {view.beta && <p className="text-xs text-text-600">{FORM_TEXT.beta}</p>}
        <p className="text-xs text-text-600">
          {FORM_TEXT.later} {link("privacy")}
        </p>
        <button type="button" className={okButton} onClick={ok}>
          {FORM_TEXT.ok}
        </button>
      </div>
    </div>
  );
}

/**
 * Edits the dialog's draft, which becomes the choice on OK. The fold shows the last report exactly
 * as it was sent.
 */
export function UsagePage({
  view,
  draft,
  onChange,
  link,
}: {
  view: TelemetryView;
  draft: TelemetryChoice;
  onChange: (next: TelemetryChoice) => void;
  link: LinkRenderer;
}) {
  const withdrawing = view.choice?.share === true && !draft.share;
  return (
    <div className="flex flex-col gap-gui-lg" data-part="usage-page">
      <p className="text-xs text-text-600">{FORM_TEXT.intro}</p>
      <UsageTree offered={view.offered} value={draft} onChange={onChange} />
      {withdrawing && (
        <p className="text-xs text-warn-500" data-part="usage-withdraw">
          {FORM_TEXT.erase}
        </p>
      )}
      {view.forgetPending && (
        <p className="text-xs text-text-600" data-part="usage-forget-pending">
          {FORM_TEXT.erasePending}
        </p>
      )}
      {view.installId && (
        <p className="text-xs text-text-700">
          {FORM_TEXT.installId}{" "}
          <span data-part="usage-id" className="font-mono select-text">
            {view.installId}
          </span>
        </p>
      )}
      {view.lastSent ? (
        <details className="text-xs text-text-700">
          <summary className="cursor-pointer">
            {FORM_TEXT.lastSent}, {view.lastSent.date}
          </summary>
          <pre
            data-part="usage-last-sent"
            className="mt-gui-sm font-mono text-text-500 whitespace-pre-wrap break-all select-text
              rounded-sm border border-widget-border-500 bg-widget-background-500 p-gui-md"
          >
            {prettyReport(view.lastSent.body)}
          </pre>
        </details>
      ) : (
        view.choice?.share && <p className="text-xs text-text-700">{FORM_TEXT.noneSent}</p>
      )}
      <p className="flex gap-gui-lg text-xs">
        {link("privacy")}
        {link("newsletter")}
      </p>
    </div>
  );
}

export function prettyReport(body: string): string {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

export function NoticeBanner({
  code,
  onDismiss,
  link,
}: {
  code: number;
  onDismiss: () => void;
  link: LinkRenderer;
}) {
  const text = NOTICE_TEXT[code];
  if (!text) return null;
  return (
    <div
      role="alert"
      data-part="usage-notice"
      className="flex items-center gap-gui-lg px-gui-lg py-gui-sm text-xs border-b border-border-800
        bg-warn-row-500 text-text-500"
    >
      <span className="flex-1">
        {text} {link("notice")}
      </span>
      <button
        type="button"
        aria-label="Close the notice"
        onClick={onDismiss}
        className="px-gui-md rounded-xs text-text-600 hover:text-text-500"
      >
        ✕
      </button>
    </div>
  );
}
