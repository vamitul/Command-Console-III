import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import { consoleFontStyle, HAS_LIGATURES } from "../../utils/console-font";
import {
  CONSOLE_FONTS,
  DEFAULT_INSPECTOR_SETTINGS,
  DEFAULT_SETTINGS,
  guarded,
  INSPECTOR_FONT_RANGE,
  isConsoleFont,
  isContrast,
  MAX_DEPTH_RANGE,
  mergeSettings,
  toInspectorSettings,
} from "../../../../types/guards";
import type {
  ConsoleEngine,
  ConsoleFont,
  ConsoleSettings,
  DictionaryStatusMessage,
  InspectorSettings,
  PrefsCategory,
} from "../../../../types/messages";
import { IconReset } from "../console/icons";
import { TOAST_TEXT } from "../console/toasts";
import { applyContrast } from "../../utils/contrast";
import { formatInit } from "../../utils/format-init";
import { InitEditor } from "./InitEditor";
import { linkVia, UsagePage } from "../telemetry/ConsentForm";
import type {
  TelemetryChoice,
  TelemetryLink,
  TelemetryView,
} from "../../../../types/telemetry-protocol";
import { NumberField } from "./NumberField";
import {
  CAP_RANGE,
  clampCap,
  clampDepth,
  clampFontSize,
  clampInspectorFontSize,
  FONT_RANGE,
} from "./ranges";

/**
 * Every field edits a draft. OK hands the whole draft to `onOk`. Cancel hands back only the
 * category.
 */

const CATEGORIES: { id: PrefsCategory; label: string }[] = [
  { id: "general", label: "General" },
  { id: "memory", label: "Memory" },
  { id: "inspector", label: "Inspector" },
  { id: "extendscript", label: "ExtendScript Init" },
  { id: "uxp", label: "UXP Init" },
  { id: "agents", label: "AI agents" },
];
const USAGE_CATEGORY = { id: "usage", label: "Usage data" } as const;

const sameChoice = (a: TelemetryChoice | null, b: TelemetryChoice) =>
  a !== null &&
  a.share === b.share &&
  a.fields.length === b.fields.length &&
  a.fields.every((f) => b.fields.includes(f));

// Shown in the tooltip, because placeholders are not allowed.
const INIT_HINTS: Record<ConsoleEngine, string> = {
  extendscript: "var doc = app.activeDocument;\nvar sel = app.selection[0];",
  uxp: "const doc = app.activeDocument;\nconst sel = app.selection[0];",
};

function RestoreDefault({
  shown,
  label,
  defaultText,
  onClick,
}: {
  shown: boolean;
  label: string;
  defaultText: string;
  onClick: () => void;
}) {
  if (!shown) return <span className="w-[1.5em]" aria-hidden="true" />;
  return (
    <button
      type="button"
      aria-label={`Restore default ${label}`}
      title={`Restore the default (${defaultText})`}
      onClick={onClick}
      className="flex items-center justify-center w-[1.5em] h-[1.5em] rounded-xs text-text-700
        hover:text-text-500 hover:bg-widget-background-500"
    >
      <IconReset className="text-xs" />
    </button>
  );
}

function Setting({
  children,
  onRestore,
  ...restore
}: {
  children: ReactNode;
  shown: boolean;
  label: string;
  defaultText: string;
  onRestore: () => void;
}) {
  return (
    <div className="flex items-center gap-gui-sm">
      {children}
      <RestoreDefault {...restore} onClick={onRestore} />
    </div>
  );
}

function Check({
  label,
  title,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  title: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label
      className={cn("flex items-center gap-gui-sm text-xs text-text-600", disabled && "opacity-40")}
      title={title}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      {label}
    </label>
  );
}

function Choice<T extends string>({
  id,
  label,
  title,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  title: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (next: T) => void;
}) {
  return (
    <div className="flex items-center gap-gui-sm text-xs text-text-600">
      <label htmlFor={`prefs-${id}`}>{label}</label>
      <select
        id={`prefs-${id}`}
        data-part={id}
        title={title}
        value={value}
        onChange={(e) => {
          const next = options.find(([v]) => v === e.target.value);
          if (next) onChange(next[0]);
        }}
        className="px-gui-sm py-gui-xs text-xs rounded-sm border border-widget-border-500
          bg-widget-background-500 text-text-500 hover:border-accent-500 focus:border-accent-500"
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

const DENSITIES = [
  ["compact", "Compact"],
  ["comfortable", "Comfortable"],
] as const;
const CONTRASTS = [
  ["normal", "Normal"],
  ["high", "High"],
] as const;
const MEMBER_ORDERS = [
  ["az", "A–Z"],
  ["declared", "As declared"],
] as const;
const HELP_SHOWN = [
  ["none", "None"],
  ["line", "First sentence"],
  ["full", "Full"],
] as const;
const labelOf = (options: readonly (readonly [string, string])[], v: string) =>
  options.find(([id]) => id === v)?.[1] ?? v;

export type FileDone = { text?: string; notice?: string };

export function PreferencesForm({
  initial,
  category: initialCategory,
  onOk,
  onCancel,
  onFile,
  dictionary = null,
  onRegenerate,
  usage = null,
}: {
  usage?: {
    view: TelemetryView;
    draft: TelemetryChoice;
    edited?: boolean;
    open?: (link: TelemetryLink) => void;
  } | null;
  initial: ConsoleSettings;
  category: PrefsCategory;
  dictionary?: DictionaryStatusMessage | null;
  /** The host closes this dialog, regenerates the dictionary and reopens on the draft. */
  onRegenerate?: (
    settings: ConsoleSettings,
    category: PrefsCategory,
    telemetry?: TelemetryChoice,
  ) => void;
  /** `telemetry` is sent only when the Usage data page changed the choice. */
  onOk: (settings: ConsoleSettings, category: PrefsCategory, telemetry?: TelemetryChoice) => void;
  onCancel: (category: PrefsCategory) => void;
  /**
   * Opens the host's file picker over this dialog and settles when the picker closes.
   * `text` is the script to save.
   */
  onFile: (kind: "load" | "save", engine: ConsoleEngine, text: string) => Promise<FileDone>;
}) {
  // Fills in the settings that an older build did not write.
  const [draft, setDraftState] = useState(() => mergeSettings(DEFAULT_SETTINGS, initial));
  const draftRef = useRef(draft);
  // A build without usage data has no such page.
  const startCategory = initialCategory === "usage" && !usage ? "general" : initialCategory;
  const [category, setCategory] = useState(startCategory);
  const [usageDraft, setUsageDraftState] = useState<TelemetryChoice | null>(usage?.draft ?? null);
  const usageRef = useRef<TelemetryChoice | null>(usage?.draft ?? null);
  // OK must not record a choice that the user did not make on the Usage data page.
  const usageEdited = useRef(usage?.edited === true);
  const setUsageDraft = useCallback((next: TelemetryChoice) => {
    usageEdited.current = true;
    usageRef.current = next;
    setUsageDraftState(next);
  }, []);
  const changedUsage = useCallback((): TelemetryChoice | undefined => {
    const d = usageRef.current;
    if (!usage || d === null || !usageEdited.current) return undefined;
    // Before the first choice, a switch left off is no answer, so the first-run form still asks.
    if (usage.view.choice === null && !d.share) return undefined;
    return sameChoice(usage.view.choice, d) ? undefined : d;
  }, [usage]);
  const categories = usage ? [...CATEGORIES, USAGE_CATEGORY] : CATEGORIES;
  const categoryRef = useRef<PrefsCategory>(startCategory);
  const root = useRef<HTMLDivElement>(null);
  // Shown as the Format button's tooltip until the next edit.
  const [formatError, setFormatError] = useState<string | null>(null);
  // Disables the file and Regenerate buttons while a picker is open or a regeneration is starting.
  const [filing, setFiling] = useState(false);
  // The message of a failed Load or Save, shown until the next one starts.
  const [notice, setNotice] = useState<string | undefined>(undefined);

  /**
   * Updates the ref at once, because one Enter can commit a field and then reach OK before the next
   * render.
   */
  const edit = useCallback((fn: (s: ConsoleSettings) => ConsoleSettings) => {
    draftRef.current = fn(draftRef.current);
    setDraftState(draftRef.current);
  }, []);
  const patch = useCallback((p: Partial<ConsoleSettings>) => edit((s) => ({ ...s, ...p })), [edit]);
  const pick = (next: PrefsCategory) => {
    categoryRef.current = next;
    setCategory(next);
  };

  const ok = useCallback(() => {
    const usageChoice = changedUsage();
    if (usageChoice) onOk(draftRef.current, categoryRef.current, usageChoice);
    else onOk(draftRef.current, categoryRef.current);
  }, [onOk, changedUsage]);
  const cancel = useCallback(() => onCancel(categoryRef.current), [onCancel]);

  useEffect(() => {
    root.current
      ?.querySelector<HTMLElement>(
        "[data-page] input, [data-page] textarea, [data-page] .cm-content",
      )
      ?.focus();
  }, []);

  // On the window, so the keys work with nothing focused too. A number field that holds a
  // draft stops its own Escape, so that one does not get here.
  useEffect(() => {
    const onKey = guarded("prefs keydown", (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const t = e.target;
      if (e.key === "Escape") {
        // The editor has already used this Escape.
        if (e.defaultPrevented) return;
        e.preventDefault();
        // In an init editor Esc only leaves the editor, so one key cannot lose a long unsaved
        // script. The next Esc cancels.
        const inEditor = t instanceof Element ? t.closest<HTMLElement>(".cm-editor") : null;
        if (inEditor) (document.activeElement as HTMLElement | null)?.blur();
        else cancel();
      } else if (e.key === "Enter") {
        // These use Enter themselves: for a newline, to press a button, or to open a list or a fold
        // (CC3-T168).
        if (
          t instanceof HTMLTextAreaElement ||
          t instanceof HTMLButtonElement ||
          t instanceof HTMLSelectElement
        )
          return;
        if (t instanceof Element && t.closest(".cm-editor, summary")) return;
        e.preventDefault();
        ok();
      }
    });
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ok, cancel]);

  const setInit = (engine: ConsoleEngine, script: string) => {
    setFormatError(null);
    edit((s) => ({ ...s, initScripts: { ...s.initScripts, [engine]: script } }));
  };

  const format = async (engine: ConsoleEngine) => {
    const before = draftRef.current.initScripts[engine];
    const result = await formatInit(before);
    // The user typed while it ran, so the result is for text that is gone.
    if (draftRef.current.initScripts[engine] !== before) return;
    if (result.ok) setInit(engine, result.text);
    else setFormatError(result.message);
  };

  const file = async (kind: "load" | "save", engine: ConsoleEngine) => {
    setFiling(true);
    setNotice(undefined);
    try {
      const done = await onFile(kind, engine, draftRef.current.initScripts[engine]);
      if (typeof done.text === "string") setInit(engine, done.text);
      setNotice(done.notice);
    } catch {
      setNotice("The file step failed.");
    } finally {
      setFiling(false);
    }
  };
  const regenerate = onRegenerate
    ? () => {
        setFiling(true);
        const usageChoice = changedUsage();
        if (usageChoice) onRegenerate(draftRef.current, categoryRef.current, usageChoice);
        else onRegenerate(draftRef.current, categoryRef.current);
      }
    : undefined;

  const { maxEntries, maxHistory, maxDepth, consoleFont, ligatures } = draft;
  const hidden = draft.hiddenToasts;
  // The switch is disabled for a font without ligatures, but keeps its value for the next font.
  const noLigatures = !HAS_LIGATURES[consoleFont];
  const contrast = isContrast(draft.contrast) ? draft.contrast : "normal";
  // This dialog shows the draft's contrast at once. The panel takes it after OK.
  useEffect(() => applyContrast(contrast), [contrast]);
  const inspector = toInspectorSettings(draft.inspector);
  const inspectorDefaults = DEFAULT_INSPECTOR_SETTINGS;
  const patchInspector = (next: Partial<InspectorSettings>) =>
    edit((s) => ({ ...s, inspector: { ...toInspectorSettings(s.inspector), ...next } }));
  const inspectorRestore = (key: keyof InspectorSettings, label: string, defaultText: string) => ({
    shown: inspector[key] !== inspectorDefaults[key],
    label,
    defaultText,
    onRestore: () => patchInspector({ [key]: inspectorDefaults[key] }),
  });

  const initEngine: ConsoleEngine = category === "uxp" ? "uxp" : "extendscript";

  return (
    <div
      ref={root}
      className="flex flex-col h-screen bg-panel-background-500 text-text-500 font-sans
        p-gui-2xl gap-gui-2xl"
    >
      <div className="flex flex-1 min-h-0 gap-gui-2xl">
        <nav
          aria-label="Categories"
          className="flex flex-col w-40 shrink-0 gap-gui-xs border-r border-border-800 pr-gui-lg"
        >
          {categories.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              data-category={id}
              aria-current={category === id ? "page" : undefined}
              onClick={() => pick(id)}
              className={cn(
                "text-left text-sm px-gui-lg py-gui-md rounded-sm transition-colors",
                category === id
                  ? "bg-selected-500 text-accent-400 font-medium"
                  : "text-text-600 hover:text-text-500 hover:bg-widget-background-500",
              )}
            >
              {label}
            </button>
          ))}
        </nav>

        <div
          data-page={category}
          className="flex flex-col flex-1 min-w-0 min-h-0 gap-gui-xl overflow-auto"
        >
          {category === "general" && (
            <>
              <Setting
                shown={draft.fontSize !== FONT_RANGE.default}
                label="Font size"
                defaultText={`${FONT_RANGE.default} px`}
                onRestore={() => patch({ fontSize: FONT_RANGE.default })}
              >
                <NumberField
                  label="Font size"
                  title="Size of the console's output and input text"
                  unit="px"
                  value={draft.fontSize}
                  min={FONT_RANGE.min}
                  max={FONT_RANGE.max}
                  step={1}
                  normalize={clampFontSize}
                  onCommit={(fontSize) => patch({ fontSize })}
                  className="w-14"
                />
              </Setting>
              <Setting
                shown={consoleFont !== DEFAULT_SETTINGS.consoleFont}
                label="Console font"
                defaultText={CONSOLE_FONTS[DEFAULT_SETTINGS.consoleFont]}
                onRestore={() => patch({ consoleFont: DEFAULT_SETTINGS.consoleFont })}
              >
                <div className="flex items-center gap-gui-sm text-xs text-text-600">
                  <label htmlFor="prefs-console-font">Console font</label>
                  <select
                    id="prefs-console-font"
                    data-part="console-font"
                    title="Font of the console's output and input text, and of the Init editors"
                    value={consoleFont}
                    onChange={(e) => {
                      const next = e.target.value;
                      if (isConsoleFont(next)) patch({ consoleFont: next });
                    }}
                    className="px-gui-sm py-gui-xs text-xs rounded-sm border border-widget-border-500
                      bg-widget-background-500 text-text-500 hover:border-accent-500 focus:border-accent-500"
                  >
                    {(Object.keys(CONSOLE_FONTS) as ConsoleFont[]).map((id) => (
                      <option key={id} value={id}>
                        {CONSOLE_FONTS[id]}
                      </option>
                    ))}
                  </select>
                </div>
              </Setting>
              <Setting
                shown={ligatures}
                label="Ligatures"
                defaultText="off"
                onRestore={() => patch({ ligatures: false })}
              >
                <Check
                  label="Ligatures"
                  title={
                    noLigatures
                      ? "Source Code Pro has no ligatures"
                      : "Show operators such as => and !== as single symbols in the console"
                  }
                  checked={ligatures}
                  disabled={noLigatures}
                  onChange={(next) => patch({ ligatures: next })}
                />
              </Setting>
              <Setting
                shown={contrast !== "normal"}
                label="Contrast"
                defaultText={labelOf(CONTRASTS, "normal")}
                onRestore={() => patch({ contrast: "normal" })}
              >
                <Choice
                  id="contrast"
                  label="Contrast"
                  title="High makes all the panel's text, the coloured values included, read more strongly, and draws field edges and separators"
                  value={contrast}
                  options={CONTRASTS}
                  onChange={(next) => patch({ contrast: next })}
                />
              </Setting>
              <Setting
                shown={draft.undoPerCommand}
                label="Undo per command"
                defaultText="off"
                onRestore={() => patch({ undoPerCommand: false })}
              >
                <Check
                  label="Undo per command"
                  title="One undo step per command (UndoModes.ENTIRE_SCRIPT) instead of one per DOM change"
                  checked={draft.undoPerCommand}
                  onChange={(undoPerCommand) => patch({ undoPerCommand })}
                />
              </Setting>
              <Setting
                shown={draft.transpileBypass}
                label="Skip transpile (ES)"
                defaultText="off"
                onRestore={() => patch({ transpileBypass: false })}
              >
                <Check
                  label="Skip transpile (ES)"
                  title="Send ExtendScript code exactly as typed instead of transpiling modern syntax to ES3"
                  checked={draft.transpileBypass}
                  onChange={(transpileBypass) => patch({ transpileBypass })}
                />
              </Setting>
              <Setting
                shown={draft.restoreDock === false}
                label="Dock the panel at launch"
                defaultText="on"
                onRestore={() => patch({ restoreDock: true })}
              >
                <Check
                  label="Dock the panel at launch"
                  title="InDesign drops a docked plugin panel when it starts. When the panel was docked at the last quit, reload the workspace once at launch to dock it again (other plugin panels come back too); this takes a few seconds."
                  checked={draft.restoreDock !== false}
                  onChange={(restoreDock) => patch({ restoreDock })}
                />
              </Setting>
              <div className="flex items-center gap-gui-lg text-xs text-text-600">
                Hidden notifications
                <span data-part="hidden-toasts" className="text-text-500 tabular-nums">
                  {hidden.length}
                </span>
                <button
                  type="button"
                  disabled={hidden.length === 0}
                  title={
                    hidden.length === 0
                      ? "No notification is hidden"
                      : `Show these again: ${hidden.map((id) => TOAST_TEXT[id].label).join(", ")}`
                  }
                  onClick={() => patch({ hiddenToasts: [] })}
                  className="px-gui-lg rounded-sm border border-widget-border-500 bg-widget-background-500
                    text-text-500 hover:border-accent-500 disabled:opacity-40 disabled:hover:border-widget-border-500"
                >
                  Reset
                </button>
              </div>
            </>
          )}

          {category === "memory" && (
            <>
              <Setting
                shown={maxEntries !== CAP_RANGE.default}
                label="Max entries"
                defaultText={CAP_RANGE.default.toLocaleString("en-US")}
                onRestore={() => patch({ maxEntries: CAP_RANGE.default })}
              >
                <NumberField
                  label="Max entries"
                  title="Console memory cap — oldest entries drop first once exceeded (CC II parity default: 10,000)"
                  value={maxEntries}
                  min={CAP_RANGE.min}
                  max={CAP_RANGE.max}
                  step={100}
                  normalize={clampCap}
                  onCommit={(next) => patch({ maxEntries: next })}
                  className="w-20"
                />
              </Setting>
              <Setting
                shown={maxHistory !== CAP_RANGE.default}
                label="Max history"
                defaultText={CAP_RANGE.default.toLocaleString("en-US")}
                onRestore={() => patch({ maxHistory: CAP_RANGE.default })}
              >
                <NumberField
                  label="Max history"
                  title="Input history cap — oldest commands drop first once exceeded (CC II parity default: 10,000)"
                  value={maxHistory}
                  min={CAP_RANGE.min}
                  max={CAP_RANGE.max}
                  step={100}
                  normalize={clampCap}
                  onCommit={(next) => patch({ maxHistory: next })}
                  className="w-20"
                />
              </Setting>
              <Setting
                shown={maxDepth !== MAX_DEPTH_RANGE.default}
                label="Max depth"
                defaultText={String(MAX_DEPTH_RANGE.default)}
                onRestore={() => patch({ maxDepth: MAX_DEPTH_RANGE.default })}
              >
                <NumberField
                  label="Max depth"
                  title={`Nesting depth of arrays and objects in results and logs — deeper levels show NESTING TOO DEEP (${MAX_DEPTH_RANGE.min}–${MAX_DEPTH_RANGE.max}, default ${MAX_DEPTH_RANGE.default})`}
                  value={maxDepth}
                  min={MAX_DEPTH_RANGE.min}
                  max={MAX_DEPTH_RANGE.max}
                  step={1}
                  normalize={clampDepth}
                  onCommit={(next) => patch({ maxDepth: next })}
                  className="w-14"
                />
              </Setting>
            </>
          )}

          {category === "inspector" && (
            <>
              <Setting
                {...inspectorRestore("fontSize", "Text size", `${INSPECTOR_FONT_RANGE.default} px`)}
              >
                <NumberField
                  label="Text size"
                  title="Size of the Inspector's text"
                  unit="px"
                  value={inspector.fontSize}
                  min={INSPECTOR_FONT_RANGE.min}
                  max={INSPECTOR_FONT_RANGE.max}
                  step={1}
                  normalize={clampInspectorFontSize}
                  onCommit={(fontSize) => patchInspector({ fontSize })}
                  className="w-14"
                />
              </Setting>
              <Setting
                {...inspectorRestore(
                  "density",
                  "Density",
                  labelOf(DENSITIES, inspectorDefaults.density),
                )}
              >
                <Choice
                  id="inspector-density"
                  label="Density"
                  title="How much space the Inspector's rows take"
                  value={inspector.density}
                  options={DENSITIES}
                  onChange={(density) => patchInspector({ density })}
                />
              </Setting>
              <Setting
                {...inspectorRestore(
                  "memberOrder",
                  "Members",
                  labelOf(MEMBER_ORDERS, inspectorDefaults.memberOrder),
                )}
              >
                <Choice
                  id="inspector-member-order"
                  label="Members"
                  title="A class's members A–Z or in the dictionary's order; an enumeration's values are always in its order"
                  value={inspector.memberOrder}
                  options={MEMBER_ORDERS}
                  onChange={(memberOrder) => patchInspector({ memberOrder })}
                />
              </Setting>
              <Setting
                {...inspectorRestore(
                  "help",
                  "Help in the list",
                  labelOf(HELP_SHOWN, inspectorDefaults.help),
                )}
              >
                <Choice
                  id="inspector-help"
                  label="Help in the list"
                  title="How much of a member's help shows under it before it is opened"
                  value={inspector.help}
                  options={HELP_SHOWN}
                  onChange={(help) => patchInspector({ help })}
                />
              </Setting>
              <Setting {...inspectorRestore("fullSignature", "Full method signature", "on")}>
                <Check
                  label="Full method signature"
                  title="Show a method as Type name(arg:Type, [optional:Type]), as Command Console II did; off, name(arg?) with its type on the right"
                  checked={inspector.fullSignature}
                  onChange={(fullSignature) => patchInspector({ fullSignature })}
                />
              </Setting>
              <Setting {...inspectorRestore("enumCodes", "Enumeration codes", "on")}>
                <Check
                  label="Enumeration codes"
                  title="Show an enumeration value's four-character code beside its number: 1818584692 'left'"
                  checked={inspector.enumCodes}
                  onChange={(enumCodes) => patchInspector({ enumCodes })}
                />
              </Setting>
              <Setting {...inspectorRestore("advancedSearch", "Advanced search", "on")}>
                <Check
                  label="Advanced search"
                  title="Let the Inspector's search field find members by type (type:Swatch) and by words in their help (help:baseline)"
                  checked={inspector.advancedSearch}
                  onChange={(advancedSearch) => patchInspector({ advancedSearch })}
                />
              </Setting>
              <DictionaryBlock status={dictionary} busy={filing} onRegenerate={regenerate} />
            </>
          )}

          {category === "agents" && (
            <Setting
              shown={draft.allowAgents === true}
              label="Allow agents"
              defaultText="off"
              onRestore={() => patch({ allowAgents: false })}
            >
              <Check
                label="Allow agents to run code in InDesign"
                title="AI agents linked through the cc3-mcp helper may run scripts in this InDesign and read its documents and selection. Each run shows in the console and is one undo step."
                checked={draft.allowAgents === true}
                onChange={(next) => patch({ allowAgents: next })}
              />
            </Setting>
          )}

          {category === "usage" && usage && usageDraft && (
            <UsagePage
              view={usage.view}
              draft={usageDraft}
              onChange={setUsageDraft}
              link={linkVia((l) => usage.open?.(l))}
            />
          )}

          {(category === "extendscript" || category === "uxp") && (
            <InitPage
              engine={initEngine}
              value={draft.initScripts[initEngine]}
              onChange={(script) => setInit(initEngine, script)}
              formatError={formatError}
              filing={filing}
              notice={notice}
              fontStyle={consoleFontStyle(draft)}
              onFormat={() => void format(initEngine)}
              onLoad={() => void file("load", initEngine)}
              onSave={() => void file("save", initEngine)}
            />
          )}
        </div>
      </div>

      <div className="flex justify-end gap-gui-lg">
        <button
          type="button"
          data-action="ok"
          onClick={ok}
          className="bg-accent-600 hover:bg-accent-hover-600 text-on-accent-500 text-sm font-medium
            px-gui-2xl py-gui-md rounded-sm transition-colors"
        >
          OK
        </button>
        <button
          type="button"
          data-action="cancel"
          onClick={cancel}
          className="px-gui-2xl py-gui-md text-sm rounded-sm border border-widget-border-500
            bg-widget-background-500 text-text-500 hover:border-accent-500"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

/**
 * InDesign writes the DOM's time month first and without padding: `9-30-2026 10:2:0` is
 * 30 Sep 2026, 10:02. Any other form is returned as it is.
 */
export function domTimeText(time: string): string {
  const m = /^(\d{1,2})-(\d{1,2})-(\d{4}) (\d{1,2}):(\d{1,2})(?::\d{1,2})?$/.exec(time.trim());
  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const month = m ? months[Number(m[1]) - 1] : undefined;
  if (!m || month === undefined || Number(m[2]) < 1 || Number(m[2]) > 31) return time;
  if (Number(m[4]) > 23 || Number(m[5]) > 59) return time;
  return `${Number(m[2])} ${month} ${m[3]}, ${m[4].padStart(2, "0")}:${m[5].padStart(2, "0")}`;
}

/** Shows no text until the dictionary has been checked once. */
function DictionaryBlock({
  status,
  busy,
  onRegenerate,
}: {
  status: DictionaryStatusMessage | null;
  busy: boolean;
  onRegenerate?: () => void;
}) {
  return (
    <div
      data-part="dictionary"
      className="flex items-start gap-gui-lg mt-gui-md pt-gui-lg border-t border-border-800 text-xs"
    >
      <div className="flex-1 min-w-0 flex flex-col gap-gui-xs">
        {status?.state === "ready" && (
          <>
            <span className="text-text-600">
              Generated from InDesign {status.appVersion}
              {status.domName && ` · DOM ${status.domName}`}
              {status.domTime && `, ${domTimeText(status.domTime)}`}
            </span>
            {status.stale && (
              <span data-part="dictionary-stale" className="text-warn-500">
                InDesign's DOM has changed since
              </span>
            )}
          </>
        )}
        {status?.state === "failed" && (
          <span className="text-error-500 wrap-break-word">
            The last generation failed: {status.message}
          </span>
        )}
      </div>
      <button
        type="button"
        title="Read InDesign's scripting dictionary again for the Inspector"
        onClick={onRegenerate}
        disabled={busy || !onRegenerate}
        className={tool}
      >
        Regenerate
      </button>
    </div>
  );
}

const tool = cn(
  "px-gui-lg py-gui-xs text-xs rounded-sm border border-widget-border-500 bg-widget-background-500",
  "text-text-500 hover:border-accent-500 disabled:opacity-40 disabled:hover:border-widget-border-500",
);

function InitPage({
  engine,
  value,
  onChange,
  formatError,
  filing,
  notice,
  fontStyle,
  onFormat,
  onLoad,
  onSave,
}: {
  engine: ConsoleEngine;
  value: string;
  onChange: (script: string) => void;
  formatError: string | null;
  filing: boolean;
  notice?: string;
  fontStyle: CSSProperties;
  onFormat: () => void;
  onLoad: () => void;
  onSave: () => void;
}) {
  const label =
    engine === "uxp"
      ? "UXP init script (runs before every command)"
      : "ExtendScript init script (runs before every command)";
  return (
    <div className="flex flex-col flex-1 min-h-0 gap-gui-sm">
      <div className="flex items-center gap-gui-sm text-xs text-text-600">
        <span className="mr-auto">{label}</span>
        <button
          type="button"
          data-action="format"
          disabled={value.trim() === ""}
          title={
            formatError ??
            (engine === "extendscript"
              ? "Format the script with Prettier (no trailing commas: ExtendScript is ES3)"
              : "Format the script with Prettier")
          }
          aria-invalid={formatError !== null ? true : undefined}
          onClick={onFormat}
          className={cn(tool, formatError !== null && "border-error-500 text-error-500")}
        >
          Format
        </button>
        <button
          type="button"
          data-action="load"
          disabled={filing}
          title="Replace the script with a file's text"
          onClick={onLoad}
          className={tool}
        >
          Load…
        </button>
        <button
          type="button"
          data-action="save"
          disabled={filing || value === ""}
          title="Save the script to a file"
          onClick={onSave}
          className={tool}
        >
          Save…
        </button>
      </div>
      <InitEditor
        key={engine}
        label={label}
        title={`For example:\n${INIT_HINTS[engine]}`}
        value={value}
        onChange={onChange}
        fontStyle={fontStyle}
      />
      {notice && (
        <div data-part="notice" role="status" className="text-xs text-error-500">
          {notice}
        </div>
      )}
    </div>
  );
}
