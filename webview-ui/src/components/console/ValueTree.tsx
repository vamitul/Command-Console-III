import {
  Component,
  createContext,
  Fragment,
  memo,
  useContext,
  useMemo,
  useState,
  type HTMLAttributes,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import type { Envelope, ResultPath } from "../../../../types/messages";
import { isEnvelopeNode } from "../../../../types/guards";
import type { Location } from "../inspector/model";
import {
  itemScope,
  keyScope,
  NO_HINT,
  resolveEnum,
  rootScope,
  type Classes,
  type EnumScope,
} from "../../utils/enum-resolve";
import { IconChevronRight } from "./icons";
import { EnumGuess } from "./EnumGuess";
import { useCopyRow } from "./CopyMenu";
import {
  InspectorLink,
  ReflectionOwner,
  useInspectorClasses,
  useReflectionOwner,
} from "./InspectorLink";

/**
 * Values behave here as they do in the Chrome DevTools console.
 *
 * A typed value shows a tinted chip with what the engine returned (`File`, `Map(2)`), then the
 * console's own help in italic brackets (`[C:\a.txt]`). Primitives are bold, without a chip
 * (CC3-T49). Names of native, collection, enum and reflection values link to the Inspector
 * (CC3-D26).
 */

const PREVIEW_CHILD_LIMIT = 5;

/** The command as typed. A guessed enum whose name appears in it ranks first. */
const SourceContext = createContext("");

interface Ctx {
  classes?: Classes;
  scope: EnumScope;
  source?: string;
}
const NO_CTX: Ctx = { scope: NO_HINT };

function enumLine(text: string, ctx: Ctx): string {
  if (!ctx.classes) return text;
  const r = resolveEnum(text, ctx.scope.hint, ctx.classes, ctx.source);
  return r.how === "prior" ? `${r.pick}?` : r.pick;
}

type DataType = Envelope["dataType"];

/**
 * Each colour is defined in all four theme blocks of index.css. ERROR is not
 * here: a thrown one takes the error colours, and one that is data takes the plain text colour.
 * Write each class name out whole: Tailwind only generates the names it finds in the source.
 */
const TYPE_COLOUR: Record<Exclude<DataType, "ERROR">, string> = {
  STRING: "text-value-string",
  NUMBER: "text-value-number",
  BOOLEAN: "text-value-boolean",
  BIGINT: "text-value-bigint",
  SYMBOL: "text-value-symbol",
  REGEXP: "text-value-regexp",
  NULL: "text-value-null",
  UNDEFINED: "text-value-undefined",
  DATE: "text-value-date",
  FUNCTION: "text-value-function",
  ENUM: "text-value-enum",
  NATIVE: "text-value-native",
  COLLECTION: "text-value-collection",
  ARRAY: "text-value-array",
  OBJECT: "text-value-object",
  MAP: "text-value-map",
  SET: "text-value-set",
  PROMISE: "text-value-promise",
  INSTANCE: "text-value-instance",
  FILE: "text-value-file",
  FOLDER: "text-value-folder",
  XML: "text-value-xml",
  UNITVALUE: "text-value-unitvalue",
  REFLECTION: "text-value-reflection",
  REFLINFO: "text-value-reflinfo",
  UKN: "text-value-ukn",
  NTD: "text-value-ntd",
};

/** Each type's own colour at 10%. The names are written out whole, as in TYPE_COLOUR. */
const TYPE_TINT: Partial<Record<DataType, string>> = {
  NATIVE: "bg-value-native/10",
  COLLECTION: "bg-value-collection/10",
  MAP: "bg-value-map/10",
  SET: "bg-value-set/10",
  OBJECT: "bg-value-object/10",
  PROMISE: "bg-value-promise/10",
  INSTANCE: "bg-value-instance/10",
  FILE: "bg-value-file/10",
  FOLDER: "bg-value-folder/10",
  XML: "bg-value-xml/10",
  UNITVALUE: "bg-value-unitvalue/10",
  REFLECTION: "bg-value-reflection/10",
  REFLINFO: "bg-value-reflinfo/10",
};

const BOLD = new Set<DataType>([
  "STRING",
  "NUMBER",
  "BOOLEAN",
  "BIGINT",
  "SYMBOL",
  "NULL",
  "UNDEFINED",
  "FUNCTION",
]);

function previewList(items: string[], total: number): string {
  return (
    items.slice(0, PREVIEW_CHILD_LIMIT).join(", ") + (total > PREVIEW_CHILD_LIMIT ? ", …" : "")
  );
}

function chipOf(env: Envelope): string | undefined {
  switch (env.dataType) {
    case "NATIVE":
      return env.response;
    case "COLLECTION":
      return env.response.replace(/ \(\d+\)$/, "");
    case "MAP":
      return `Map(${env.response.length})`;
    case "SET":
      return `Set(${env.response.length})`;
    case "OBJECT":
      // UXP's class names are minified (`n`), so the kind comes first.
      return env.className === undefined ? undefined : `Object "${env.className}"`;
    case "PROMISE":
      return "Promise";
    case "INSTANCE":
      return env.response.className;
    case "FILE":
      return "File";
    case "FOLDER":
      return "Folder";
    case "XML":
      return "XML";
    case "UNITVALUE":
      return "UnitValue";
    case "REFLECTION":
      return "Reflection";
    case "REFLINFO":
      return "ReflectionInfo";
    default:
      return undefined;
  }
}

function detailOf(env: Envelope): string | undefined {
  switch (env.dataType) {
    case "COLLECTION":
      return /\((\d+)\)$/.exec(env.response)?.[1];
    case "INSTANCE":
      return env.response.text;
    case "FILE":
    case "FOLDER":
    case "UNITVALUE":
      return env.response;
    case "REFLECTION":
    case "REFLINFO":
      return env.response.name || undefined;
    default:
      return undefined;
  }
}

/** A malformed child previews as its raw text, so it cannot break its parent's preview. */
function preview(env: Envelope, depth = 0, ctx: Ctx = NO_CTX): string {
  if (!isEnvelopeNode(env)) return rawText(env);
  try {
    return previewOf(env, depth, ctx);
  } catch {
    return rawText(env);
  }
}

function contentsOf(env: Envelope, depth: number, ctx: Ctx = NO_CTX): string {
  const itemsCtx = { ...ctx, scope: itemScope(ctx.scope) };
  const plain = { ...ctx, scope: NO_HINT };
  switch (env.dataType) {
    case "ARRAY": {
      if (depth > 1) return `Array(${env.response.length})`;
      const shown = env.response
        .slice(0, PREVIEW_CHILD_LIMIT)
        .map((item) => preview(item, depth + 1, itemsCtx));
      return `[${previewList(shown, env.response.length)}]`;
    }
    case "SET": {
      if (depth > 1) return "{…}";
      const shown = env.response
        .slice(0, PREVIEW_CHILD_LIMIT)
        .map((item) => preview(item, depth + 1, itemsCtx));
      return `{${previewList(shown, env.response.length)}}`;
    }
    case "MAP": {
      if (depth > 1) return "{…}";
      const items = env.response
        .slice(0, PREVIEW_CHILD_LIMIT)
        .map((pair) =>
          Array.isArray(pair)
            ? `${preview(pair[0], depth + 1, plain)} => ${preview(pair[1], depth + 1, plain)}`
            : preview(pair, depth + 1, plain),
        );
      return `{${previewList(items, env.response.length)}}`;
    }
    case "OBJECT": {
      if (depth > 1) return "{…}";
      const keys = Object.keys(env.response);
      const items = keys
        .slice(0, PREVIEW_CHILD_LIMIT)
        .map(
          (key) =>
            `${key}: ${preview(env.response[key], depth + 1, { ...ctx, scope: keyScope(ctx.scope, key) })}`,
        );
      return `{${previewList(items, keys.length)}}`;
    }
    default:
      return "";
  }
}

function previewOf(env: Envelope, depth: number, ctx: Ctx): string {
  switch (env.dataType) {
    case "STRING":
      return depth === 0 ? env.response : `"${env.response}"`;
    case "NUMBER":
    case "BOOLEAN":
    case "REGEXP":
    case "SYMBOL":
      return String(env.response);
    case "BIGINT":
      return `${env.response}n`;
    case "UNDEFINED":
      return "undefined";
    case "NULL":
      return "null";
    case "DATE":
      return env.response;
    case "FUNCTION":
      return `ƒ ${env.response.name}()`;
    case "ENUM":
      return enumLine(env.response, ctx);
    case "XML":
      return `XML ${env.response.replace(/\s*\n\s*/g, "")}`;
    case "NTD":
      return "…";
    case "UKN":
      return env.response;
    case "ERROR":
      return `${env.response.name}: ${env.response.message}`;
    case "ARRAY":
      return contentsOf(env, depth, ctx);
    case "SET":
    case "MAP":
    case "OBJECT": {
      const chip = chipOf(env);
      const contents = contentsOf(env, depth, ctx);
      return chip ? `${chip} ${contents}` : contents;
    }
    case "REFLINFO":
      // In a list's preview a member goes by its name.
      return depth > 0 ? env.response.name : chipText(env);
    default:
      return chipText(env);
  }
}

function chipText(env: Envelope): string {
  const detail = detailOf(env);
  return detail === undefined ? (chipOf(env) ?? "") : `${chipOf(env)} [${detail}]`;
}

/**
 * Long unbroken tokens (a path, a key) wrap instead of pushing the output sideways. A
 * flex child needs min-w-0 for that.
 */
const WRAP = "min-w-0 [overflow-wrap:anywhere]";
/**
 * A long key wraps at 60% of the line. `cqi` measures the line, which is the `@container` below. A
 * plain percentage would measure the row, which is only as wide as its content, and would wrap
 * short keys mid-word.
 */
const LABEL = `text-accent-300 shrink-0 max-w-[60cqi] ${WRAP}`;

function Chip({ type, children, ...data }: { type: DataType; children: ReactNode } & DataAttrs) {
  return (
    <span
      {...data}
      data-chip
      className={cn(
        "font-bold not-italic px-gui-xs rounded-xs shrink-0",
        TYPE_TINT[type],
        type !== "ERROR" && TYPE_COLOUR[type],
      )}
    >
      {children}
    </span>
  );
}

function Detail({ children, raw, to }: { children: ReactNode; raw?: boolean; to?: Location }) {
  const text = to === undefined ? children : <InspectorLink to={to}>{children}</InspectorLink>;
  return (
    <span data-detail className={cn("italic font-normal", WRAP, raw && "whitespace-pre-wrap")}>
      {raw ? text : <>[{text}]</>}
    </span>
  );
}

/**
 * A Reflection links to its class, and a ReflectionInfo to its member of the class being reflected.
 * An argument is not a member, so it does not link.
 */
function detailLink(env: Envelope, owner: string | undefined): Location | undefined {
  if (env.dataType === "REFLECTION" && env.response.name) return { cls: env.response.name };
  if (env.dataType === "REFLINFO" && owner !== undefined && env.response.name)
    return { cls: owner, member: env.response.name };
  return undefined;
}

function EnumName({ name }: { name: string }) {
  const dot = name.indexOf(".");
  return dot > 0 ? (
    <InspectorLink to={{ cls: name.slice(0, dot), member: name.slice(dot + 1) }}>
      {name}
    </InspectorLink>
  ) : (
    <>{name}</>
  );
}

/**
 * Shows one `Enum.VALUE` when the owning class's property or the property's name settles which enum
 * it is. Otherwise it shows the likeliest in italics and `or N others ▾`, which lists
 * every candidate. Without a dictionary it shows the engine's text, and each name in a shared value
 * (`A.X| B.X`) is its own link.
 */
function EnumText({ text, scope }: { text: string; scope: EnumScope }) {
  const classes = useInspectorClasses();
  const source = useContext(SourceContext);
  if (!classes) return <EngineEnumText text={text} />;
  const r = resolveEnum(text, scope.hint, classes, source);
  if (r.how !== "prior") return <EnumName name={r.pick} />;
  return (
    <>
      <span data-enum-guess className="italic">
        <EnumName name={r.pick} />
      </span>
      <EnumGuess pick={r.pick} rest={r.rest} renderName={(name) => <EnumName name={name} />} />
    </>
  );
}

function EngineEnumText({ text }: { text: string }) {
  return (
    <>
      {text.split("|").map((part, i) => {
        const name = part.trim();
        const lead = part.slice(0, part.indexOf(name));
        return (
          <Fragment key={i}>
            {i > 0 && "|"}
            {lead}
            <EnumName name={name} />
            {part.slice(lead.length + name.length)}
          </Fragment>
        );
      })}
    </>
  );
}

type DataAttrs = { "data-native-class"?: string };

/** Marks a value that the console's polyfill made, not ExtendScript. */
function PolyfillTag() {
  return (
    <span
      data-polyfill
      title="Polyfill: not native to ExtendScript. The console added it; a script run outside the console does not have it."
      className="text-value-polyfill border border-value-polyfill rounded-xs px-gui-xs text-2xs shrink-0 not-italic font-normal"
    >
      polyfill
    </span>
  );
}

function ChippedLeaf({ env }: { env: Envelope }) {
  const chip = chipOf(env) ?? env.dataType;
  const detail = detailOf(env);
  const nativeClass = env.dataType === "NATIVE" || env.dataType === "COLLECTION" ? chip : undefined;
  const owner = useReflectionOwner();
  return (
    <span
      className={cn(
        "inline-flex flex-wrap items-baseline gap-x-gui-sm",
        env.dataType !== "ERROR" && TYPE_COLOUR[env.dataType],
        WRAP,
      )}
    >
      <Chip type={env.dataType} data-native-class={nativeClass}>
        {nativeClass === undefined ? (
          chip
        ) : (
          <InspectorLink to={{ cls: nativeClass }}>{chip}</InspectorLink>
        )}
      </Chip>
      {env.dataType === "XML" ? (
        <Detail raw>{env.response}</Detail>
      ) : (
        detail !== undefined && <Detail to={detailLink(env, owner)}>{detail}</Detail>
      )}
    </span>
  );
}

type LeafEnvelope = Exclude<
  Envelope,
  { dataType: "ERROR" | "ARRAY" | "OBJECT" | "MAP" | "SET" | "REFLECTION" | "REFLINFO" }
>;

function Leaf({ env, scope }: { env: LeafEnvelope; scope: EnumScope }) {
  const colour = cn(TYPE_COLOUR[env.dataType], BOLD.has(env.dataType) && "font-bold");
  switch (env.dataType) {
    case "STRING":
      return <span className={`${colour} ${WRAP}`}>"{env.response}"</span>;
    case "UNDEFINED":
    case "NULL":
      return <span className={colour}>{env.dataType === "NULL" ? "null" : "undefined"}</span>;
    case "FUNCTION":
      return (
        <span className={`${colour} italic ${WRAP}`}>
          ƒ {env.response.name}() {env.polyfill && <PolyfillTag />}
        </span>
      );
    case "ENUM":
      return (
        <span
          data-enum={env.response}
          className={`${colour} underline decoration-dotted underline-offset-2 ${WRAP}`}
        >
          <EnumText text={env.response} scope={scope} />
        </span>
      );
    case "NATIVE":
    case "COLLECTION":
    case "PROMISE":
    case "INSTANCE":
    case "FILE":
    case "FOLDER":
    case "XML":
    case "UNITVALUE":
      return <ChippedLeaf env={env} />;
    case "NTD":
      return <span className={colour}>… (nesting too deep)</span>;
    case "UKN":
      // pre-wrap keeps the line breaks of free-form text (class stringforms, :help).
      return <span className={`${colour} whitespace-pre-wrap ${WRAP}`}>{env.response}</span>;
    default:
      return <span className={`${colour} ${WRAP}`}>{preview(env)}</span>;
  }
}

function Label({ label, sep }: { label?: string; sep: string }) {
  if (label === undefined) return null;
  return (
    <span data-label className={LABEL}>
      {label}
      {sep}
    </span>
  );
}

function ExpandableRow({
  label,
  sep = ":",
  type,
  chip,
  kind,
  summary,
  detail,
  detailTo,
  polyfill,
  copy,
  children,
}: {
  label?: string;
  sep?: string;
  type: Exclude<DataType, "ERROR">;
  chip?: string;
  kind?: string;
  summary: string;
  detail?: string;
  detailTo?: Location;
  polyfill?: boolean;
  copy: RowProps;
  /** Called only while the row is open, so a large collapsed array builds no rows. */
  children: () => ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const colour = TYPE_COLOUR[type];
  return (
    <div>
      <button
        type="button"
        aria-expanded={expanded}
        {...copy}
        className="flex items-baseline gap-gui-sm text-left w-fit max-w-full px-gui-sm rounded-xs
          bg-widget-background-500 hover:bg-selected-500"
        onClick={() => setExpanded((v) => !v)}
      >
        {/* Centred on the row: on the baseline a small glyph sits low. */}
        <IconChevronRight
          data-opener
          className={cn(
            "text-text-700 w-[0.7em] h-[0.7em] shrink-0 self-center transition-transform",
            expanded && "rotate-90",
          )}
        />
        <Label label={label} sep={sep} />
        {chip !== undefined && <Chip type={type}>{chip}</Chip>}
        {detail !== undefined && <Detail to={detailTo}>{detail}</Detail>}
        {chip === undefined && expanded && (
          <span className={`${colour} italic shrink-0`}>{kind}</span>
        )}
        {!expanded && summary !== "" && (
          <span className={cn(colour, "truncate min-w-0", chip !== undefined && "italic")}>
            {summary}
          </span>
        )}
        {polyfill && <PolyfillTag />}
      </button>
      {expanded && (
        <div className="@container pl-gui-xl border-l border-border-800 ml-gui-xs min-w-0">
          {children()}
        </div>
      )}
    </div>
  );
}

type Reflective = Extract<Envelope, { dataType: "REFLECTION" | "REFLINFO" }>;

/**
 * `about` is the `description`, or the `help` when that is empty. `fields` leaves that one out. It
 * starts with a ReflectionInfo's `type` and `dataType`, then has the members in the engine's order.
 */
function reflectionRows(env: Reflective): { about?: string; fields: [string, Envelope][] } {
  const members = env.response.members;
  const text = (e: Envelope | undefined) =>
    e?.dataType === "STRING" && e.response.trim() !== "" ? e.response : undefined;
  const used =
    text(members.description) !== undefined
      ? "description"
      : text(members.help) !== undefined
        ? "help"
        : undefined;
  const fields: [string, Envelope][] = [];
  if (env.dataType === "REFLINFO") {
    for (const key of ["type", "dataType"] as const) {
      const value = env.response[key];
      if (value !== "") fields.push([key, { dataType: "STRING", response: value }]);
    }
  }
  for (const [key, child] of Object.entries(members)) if (key !== used) fields.push([key, child]);
  return { about: used === undefined ? undefined : text(members[used]), fields };
}

const itemLabel = (item: Envelope, i: number) =>
  item.dataType === "REFLINFO" && item.response.name ? item.response.name : String(i);

/** Text for a value this renderer cannot read. JSON.stringify itself may throw. */
function rawText(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return "[unreadable value]";
  }
}

interface NodeProps {
  env: Envelope;
  label?: string;
  sep?: string;
  /**
   * True only for the error that made a command fail. An Error that was returned or logged is data,
   * and shows without the failure styling, line or stack.
   */
  thrown?: boolean;
  scope?: EnumScope;
}

type RowProps = HTMLAttributes<HTMLElement> & { "data-copy"?: string };

/** A row that is not a button takes focus on a click, so the Menu key and Shift+F10 reach it. */
const leafRow = (copy: RowProps): RowProps =>
  copy.onContextMenu ? { ...copy, tabIndex: -1 } : copy;
const ROW = "flex items-baseline gap-gui-sm outline-none focus-visible:bg-widget-background-500/40";

/** Memoised, so a row renders again only when its own value or place changes. */
const Node = memo(function Node({ env, label, sep = ":", thrown, scope = NO_HINT }: NodeProps) {
  const source = useContext(SourceContext);
  const copy: RowProps = useCopyRow(
    useMemo(
      () => ({ kind: "value" as const, env, thrown, scope, source }),
      [env, thrown, scope, source],
    ),
  );
  const row$ = leafRow(copy);
  const owner = useReflectionOwner();
  const ctx: Ctx = { classes: useInspectorClasses(), scope, source };
  if (!isEnvelopeNode(env)) {
    return (
      <div {...row$} className={ROW}>
        <Label label={label} sep={sep} />
        <span className={`${TYPE_COLOUR.UKN} whitespace-pre-wrap ${WRAP}`}>{rawText(env)}</span>
      </div>
    );
  }
  const row = { label, sep };
  if (env.dataType === "ARRAY") {
    return (
      <ExpandableRow
        {...row}
        copy={copy}
        type="ARRAY"
        kind={`Array(${env.response.length})`}
        summary={preview(env, 0, ctx)}
      >
        {() =>
          env.response.map((item, i) => (
            <Node key={i} env={item} label={itemLabel(item, i)} scope={itemScope(scope)} />
          ))
        }
      </ExpandableRow>
    );
  }
  if (env.dataType === "SET") {
    return (
      <ExpandableRow
        {...row}
        copy={copy}
        type="SET"
        chip={chipOf(env)}
        summary={contentsOf(env, 0, ctx)}
        polyfill={env.polyfill}
      >
        {() =>
          env.response.map((item, i) => (
            <Node key={i} env={item} label={String(i)} scope={itemScope(scope)} />
          ))
        }
      </ExpandableRow>
    );
  }
  if (env.dataType === "MAP") {
    return (
      <ExpandableRow
        {...row}
        copy={copy}
        type="MAP"
        chip={chipOf(env)}
        summary={contentsOf(env, 0, ctx)}
        polyfill={env.polyfill}
      >
        {() =>
          env.response.map((pair, i) =>
            Array.isArray(pair) ? (
              <Node key={i} env={pair[1]} label={preview(pair[0], 1)} sep=" =>" />
            ) : (
              <Node key={i} env={pair} label={String(i)} />
            ),
          )
        }
      </ExpandableRow>
    );
  }
  if (env.dataType === "OBJECT") {
    return (
      <ExpandableRow
        {...row}
        copy={copy}
        type="OBJECT"
        chip={chipOf(env)}
        kind="Object"
        summary={contentsOf(env, 0, ctx)}
        polyfill={env.polyfill}
      >
        {() =>
          Object.entries(env.response).map(([key, child]) => (
            <Node key={key} env={child} label={key} scope={keyScope(scope, key)} />
          ))
        }
      </ExpandableRow>
    );
  }
  if (env.dataType === "REFLECTION" || env.dataType === "REFLINFO") {
    const { about, fields } = reflectionRows(env);
    if (about === undefined && fields.length === 0) {
      return (
        <div {...row$} className={ROW}>
          <Label label={label} sep={sep} />
          <ChippedLeaf env={env} />
        </div>
      );
    }
    return (
      <ExpandableRow
        {...row}
        copy={copy}
        type={env.dataType}
        chip={chipOf(env)}
        summary=""
        detail={detailOf(env)}
        detailTo={detailLink(env, owner)}
      >
        {() => (
          // Only a Reflection's members belong to its class. Under a member are its arguments.
          <ReflectionOwner
            value={env.dataType === "REFLECTION" ? env.response.name || undefined : undefined}
          >
            {about !== undefined && (
              <div data-about className={`text-text-600 italic whitespace-pre-wrap ${WRAP}`}>
                {about}
              </div>
            )}
            {fields.map(([key, child]) => (
              <Node key={key} env={child} label={key} />
            ))}
          </ReflectionOwner>
        )}
      </ExpandableRow>
    );
  }
  if (env.dataType === "ERROR") {
    const { name, message, line, stack } = env.response;
    if (!thrown) {
      return (
        <div {...row$} className={ROW}>
          <Label label={label} sep={sep} />
          <span className={`text-text-500 ${WRAP}`}>
            <span className="font-medium">{name}</span>: {message}
          </span>
        </div>
      );
    }
    return (
      <div {...row$} className={`text-error-500 outline-none ${WRAP}`}>
        <span className="font-medium">{name}</span>: {message}
        {line !== undefined && <span className="text-error-600"> (line {line})</span>}
        {stack && (
          <pre className={`text-2xs text-error-600 whitespace-pre-wrap mt-gui-xs ${WRAP}`}>
            {stack}
          </pre>
        )}
      </div>
    );
  }
  return (
    <div {...row$} className={ROW}>
      <Label label={label} sep={sep} />
      <Leaf env={env} scope={scope} />
    </div>
  );
});

class RenderGuard extends Component<{ value: unknown; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <span className={`${TYPE_COLOUR.UKN} whitespace-pre-wrap ${WRAP}`}>
        This value could not be shown: {rawText(this.props.value)}
      </span>
    );
  }
}

/**
 * `path` is where the command's result was read from. It settles which enums its values belong to
 * (CC3-T77). `source` is the command as typed, which ranks the guesses.
 */
export function ValueTree({
  path,
  source = "",
  ...props
}: Omit<NodeProps, "scope"> & { path?: ResultPath; source?: string }) {
  const classes = useInspectorClasses();
  // The rows are memoised on this object, so it must stay the same between renders.
  const scope = useMemo(() => (classes ? rootScope(path, classes) : NO_HINT), [path, classes]);
  return (
    <RenderGuard value={props.env}>
      <SourceContext.Provider value={source}>
        <Node {...props} scope={scope} />
      </SourceContext.Provider>
    </RenderGuard>
  );
}
