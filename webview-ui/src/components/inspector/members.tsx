import { Fragment, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import type { Argument, DictClass, HelpText, Member } from "../../../../types/dictionary";
import type { InspectorSettings } from "../../../../types/messages";
import { IconChevron, rowPad, useInspector } from "./chrome";
import { fourCharCode, namesakes, type SectionId } from "./model";
import {
  ClassLink,
  CorrectionMark,
  HelpBlock,
  helpTitle,
  KindGlyph,
  PlainHelp,
  TypeLabel,
  writeTypes,
} from "./types";

const OBSOLETE = "line-through decoration-text-700";
const OBSOLETE_TITLE = "Obsolete: InDesign ignores it";
const obsolete = (a: Argument) => a.corrected?.obsolete === true;

export function ArgList({ member }: { member: Member }) {
  if (member.access !== "method") return null;
  const args = member.arguments ?? [];
  return (
    <span className="text-text-700">
      (
      {args.map((a, i) => (
        <Fragment key={a.name}>
          {i > 0 && ", "}
          <span
            className={cn(a.optional ? "text-text-700" : "text-text-600", obsolete(a) && OBSOLETE)}
            title={obsolete(a) ? OBSOLETE_TITLE : undefined}
          >
            {a.name}
            {a.optional && "?"}
          </span>
        </Fragment>
      ))}
      )
    </span>
  );
}

/** `ReturnType name(arg:Type, [optional:Type])`, the form that Command Console II used. */
export function FullSignature({
  member,
  owner,
  className,
}: {
  member: Member;
  owner?: string;
  className?: string;
}) {
  const args = member.arguments ?? [];
  return (
    <span className={cn("font-mono [overflow-wrap:anywhere]", className)}>
      <TypeLabel type={member.type} brief owner={owner} />{" "}
      <span className="text-text-500 font-medium">{member.name}</span>
      <span className="text-text-700">(</span>
      {args.map((a, i) => (
        <Fragment key={a.name}>
          {i > 0 && <span className="text-text-700">, </span>}
          <span className="whitespace-nowrap">
            {a.optional && <span className="text-text-700">[</span>}
            <span
              className={cn("text-text-600", obsolete(a) && OBSOLETE)}
              title={obsolete(a) ? OBSOLETE_TITLE : undefined}
            >
              {a.name}
            </span>
            <span className="text-text-700">:</span>
          </span>
          <TypeLabel type={a.type} brief />
          {a.optional && <span className="text-text-700">]</span>}
        </Fragment>
      ))}
      <span className="text-text-700">)</span>
    </span>
  );
}

export function signatureFirst(member: Member, prefs: InspectorSettings) {
  return member.access === "method" && prefs.fullSignature;
}

/** Nothing here is truncated. If the name and the type do not both fit, the row wraps. */
export function NameCell({ member, owner }: { member: Member; owner?: string }) {
  const { prefs } = useInspector();
  if (signatureFirst(member, prefs))
    return <FullSignature member={member} owner={owner} className="min-w-0" />;
  return (
    <span className="min-w-0 font-mono [overflow-wrap:anywhere]">
      <span className="text-text-500">{member.name}</span>
      <ArgList member={member} />
    </span>
  );
}

export function AccessMark({ member }: { member: Member }) {
  if (member.access !== "readonly" || member.value !== undefined) return null;
  return (
    <span
      title="Read-only"
      className="shrink-0 font-sans text-2xs leading-none px-[0.3em] py-[0.15em] rounded-xs border border-border-800 text-text-700"
    >
      RO
    </span>
  );
}

/** Falls back to the first supplement when the item has no description. */
export function firstSentence(item: HelpText) {
  const body = item.help || helpTitle(item).split("\n")[0];
  const m = /^(.+?[.!?])(\s|$)/.exec(body);
  return m ? m[1] : body;
}

export function EnumValue({ member }: { member: Member }) {
  const { prefs } = useInspector();
  const code = prefs.enumCodes ? fourCharCode(member.value) : null;
  return (
    <span className="font-mono text-value-number whitespace-nowrap">
      {member.value}
      {code && <span className="text-text-700"> '{code}'</span>}
    </span>
  );
}

export function MemberRow({
  cls,
  member,
  section,
  open,
  onToggle,
  rowRef,
}: {
  cls: DictClass;
  member: Member;
  section: SectionId;
  open: boolean;
  onToggle: () => void;
  rowRef?: React.Ref<HTMLDivElement>;
}) {
  const { prefs } = useInspector();
  const value = section === "values";
  return (
    <div
      ref={rowRef}
      className={cn("border-b border-border-800/60", open && "bg-widget-background-600")}
    >
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={onToggle}
        onKeyDown={(e) => {
          // A key pressed on a control inside the row (`+N`, a type link) belongs to that control.
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle();
          }
        }}
        className={cn(
          "group flex flex-wrap items-baseline gap-x-gui-md px-gui-lg cursor-pointer hover:bg-accent-500/10",
          rowPad(prefs),
        )}
      >
        <NameCell member={member} owner={`${cls.name}.${member.name}`} />
        <AccessMark member={member} />
        {!signatureFirst(member, prefs) && (
          <span className="ml-auto max-w-full text-right">
            {value ? (
              <EnumValue member={member} />
            ) : (
              <TypeLabel type={member.type} brief owner={`${cls.name}.${member.name}`} />
            )}
          </span>
        )}
      </div>
      {!open && prefs.help !== "none" && member.help && (
        <div
          onClick={onToggle}
          className={cn("px-gui-lg pb-[calc(4*var(--scale))] text-xs text-text-700 cursor-pointer")}
          title={prefs.help === "line" ? helpTitle(member) : undefined}
        >
          {prefs.help === "line" ? (
            <PlainHelp text={firstSentence(member)} />
          ) : (
            <HelpBlock item={member} plain />
          )}
        </div>
      )}
      {open && <MemberDetail cls={cls} member={member} section={section} />}
    </div>
  );
}

export function MemberDetail({
  cls,
  member,
  section,
}: {
  cls: DictClass;
  member: Member;
  section: SectionId;
}) {
  const { model } = useInspector();
  const others = useMemo(
    () => namesakes(model, member.name).filter((c) => c.name !== cls.name),
    [model, member.name, cls.name],
  );
  const [allOthers, setAllOthers] = useState(false);
  const shownOthers = allOthers ? others : others.slice(0, 6);
  const args = member.arguments ?? [];
  const label = "text-text-700 text-xs";
  return (
    <div className="px-gui-lg pb-gui-lg pt-gui-xs flex flex-col gap-gui-md text-sm">
      {(member.help || member.supplements || member.corrected) && (
        <div className="flex items-start gap-gui-md">
          <HelpBlock item={member} className="flex-1 min-w-0 text-text-600 leading-snug" />
          <CorrectionMark item={member} />
        </div>
      )}
      {section === "values" ? (
        <div className="grid grid-cols-[auto_1fr] gap-x-gui-lg gap-y-gui-xs items-baseline">
          <span className={label}>Value</span>
          <EnumValue member={member} />
          <span className={label}>Use</span>
          <span className="font-mono text-text-600 select-all">
            {cls.name}.{member.name}
          </span>
        </div>
      ) : (
        <div className="grid grid-cols-[auto_1fr] gap-x-gui-lg gap-y-gui-xs items-baseline">
          {member.access === "method" ? (
            <>
              <span className={label}>Returns</span>
              <TypeLabel
                type={member.type}
                className="break-words"
                owner={`${cls.name}.${member.name}`}
              />
            </>
          ) : (
            <>
              {writeTypes(member.type) ? (
                <>
                  <span className={label}>Returns</span>
                  <TypeLabel
                    type={member.type}
                    side="returns"
                    className="break-words"
                    owner={`${cls.name}.${member.name}`}
                  />
                  <span className={label}>Accepts</span>
                  <TypeLabel
                    type={member.type}
                    side="accepts"
                    className="break-words"
                    owner={`${cls.name}.${member.name}`}
                  />
                </>
              ) : (
                <>
                  <span className={label}>Type</span>
                  <TypeLabel
                    type={member.type}
                    className="break-words"
                    owner={`${cls.name}.${member.name}`}
                  />
                </>
              )}
              <span className={label}>Access</span>
              <span className="text-text-600">
                {member.access === "readonly" ? "read-only" : "read/write"}
              </span>
            </>
          )}
          {member.value !== undefined && (
            <>
              <span className={label}>Value</span>
              <span className="font-mono text-value-string">{member.value}</span>
            </>
          )}
        </div>
      )}
      {args.length > 0 && (
        <div className="flex flex-col border-l-2 border-border-800 pl-gui-lg gap-gui-sm">
          {args.map((a) => (
            <div key={a.name} className="flex flex-col">
              <div className="flex items-baseline gap-gui-md flex-wrap">
                <span
                  className={cn("font-mono text-text-500", obsolete(a) && OBSOLETE)}
                  title={obsolete(a) ? OBSOLETE_TITLE : undefined}
                >
                  {a.name}
                  {a.optional && <span className="text-text-700">?</span>}
                </span>
                <TypeLabel type={a.type} />
                {a.defaultValue !== undefined && (
                  <span className="text-xs text-text-700">
                    ={" "}
                    <span className="font-mono">
                      {a.defaultValue === "" ? '""' : a.defaultValue}
                    </span>
                  </span>
                )}
                <CorrectionMark item={a} />
              </div>
              {(a.help || a.supplements) && (
                <HelpBlock item={a} className="text-xs text-text-700 leading-snug" />
              )}
            </div>
          ))}
        </div>
      )}
      {others.length > 0 && section !== "values" && (
        <div className="text-xs text-text-700 leading-snug">
          Also on {others.length} {others.length === 1 ? "class" : "classes"}:{" "}
          {shownOthers.map((c, i) => (
            <Fragment key={c.name}>
              {i > 0 && ", "}
              <ClassLink name={c.name} member={member.name} showBase={false} />
            </Fragment>
          ))}
          {!allOthers && others.length > shownOthers.length && (
            <button
              type="button"
              onClick={() => setAllOthers(true)}
              className="ml-gui-sm text-accent-400 hover:underline"
            >
              +{others.length - shownOthers.length}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function ClassHeader({ cls }: { cls: DictClass }) {
  const [relOpen, setRelOpen] = useState(false);
  const r = cls.relations;
  const nRel = r.returnedBy.length + r.memberOf.length;
  return (
    <div className="px-gui-lg pt-gui-md pb-gui-sm flex flex-col gap-gui-xs border-b border-border-800">
      <div className="flex items-baseline gap-gui-md flex-wrap">
        <KindGlyph kind={cls.kind} />
        <span className="font-mono font-medium text-base text-text-500 select-all">{cls.name}</span>
        {cls.kind === "collection" && cls.baseClass && (
          <span className="text-xs text-text-700">
            of <ClassLink name={cls.baseClass} showBase={false} />
          </span>
        )}
        {cls.superClass && (
          <span className="text-xs text-text-700">
            extends <ClassLink name={cls.superClass} />
          </span>
        )}
      </div>
      {(cls.help || cls.supplements) && <HelpBlock item={cls} className="text-text-600" />}
      {(r.subclasses.length > 0 || nRel > 0) && (
        <div className="text-xs text-text-700 flex flex-col gap-gui-xs">
          {r.subclasses.length > 0 && (
            <span>
              Subclasses:{" "}
              {r.subclasses.map((s, i) => (
                <Fragment key={s}>
                  {i > 0 && ", "}
                  <ClassLink name={s} />
                </Fragment>
              ))}
            </span>
          )}
          {nRel > 0 && (
            <button
              type="button"
              onClick={() => setRelOpen((o) => !o)}
              className="self-start flex items-center gap-gui-xs hover:text-text-500"
            >
              <IconChevron open={relOpen} />
              Returned by {r.returnedBy.length} · Property of {r.memberOf.length}
            </button>
          )}
          {relOpen && <Relations cls={cls} />}
        </div>
      )}
    </div>
  );
}

function Relations({ cls }: { cls: DictClass }) {
  const groups = [
    ["Returned by", cls.relations.returnedBy],
    ["Property of", cls.relations.memberOf],
  ] as const;
  return (
    <div className="flex flex-col gap-gui-xs pl-gui-xl">
      {groups.map(
        ([title, refs]) =>
          refs.length > 0 && (
            <div key={title} className="leading-snug">
              <span className="text-text-600">{title}: </span>
              {refs.map((ref, i) => (
                <Fragment key={`${ref.className}.${ref.member}`}>
                  {i > 0 && ", "}
                  <span className="font-mono whitespace-nowrap">
                    <ClassLink name={ref.className} member={ref.member} showBase={false} />
                    <span className="text-text-600">.{ref.member}</span>
                  </span>
                </Fragment>
              ))}
            </div>
          ),
      )}
    </div>
  );
}
