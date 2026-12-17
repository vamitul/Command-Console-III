/**
 * Everything here is read from `toXML()`. The lists keep the dictionary's own
 * order; the UI sorts them.
 */

/** Raise it when a type below changes, so that older caches are rebuilt. */
export const DICTIONARY_FORMAT = 4;

// Raw: what DICT_ENGINE sends. The keys are short to keep its lines small.

export interface RawType {
  /** The type's name; "undefined" for a method that declares none. */
  t: string;
  /** It is an array. */
  ar?: 1;
  /** An enum value's number, or a default, which can be "". */
  v?: string;
  /** `mn` and `mx`: the bounds. */
  mn?: string;
  mx?: string;
}

export interface RawArg extends RawType {
  n: string;
  h: string;
  /** `@optional="true"`, which only an argument with a default value has. */
  o?: 1;
}

export interface RawMember extends RawType {
  n: string;
  h: string;
  /** For a property its `@rwaccess`; the XML leaves out `readwrite`. */
  k: "readonly" | "readwrite" | "method";
  args?: RawArg[];
}

export interface RawClass {
  n: string;
  h: string;
  en?: 1;
  dy?: 1;
  sc?: string;
  p: RawMember[];
  m: RawMember[];
  sp: RawMember[];
  sm: RawMember[];
}

export interface RawClassError {
  n: string;
  err: string;
}

export interface RawTopic {
  title: string;
  ref?: string;
  topics?: RawTopic[];
}

export interface RawList {
  appName: string;
  appVersion: string;
  /**
   * The root `<map>`'s `name` and `time`, "" when missing. InDesign writes new ones when the DOM
   * changes, so together they identify it.
   */
  domName: string;
  /** Day first. */
  domTime: string;
  classes: string[];
  toc: RawTopic[];
}

// Built: what the host makes from the raw records and caches, and the UI reads.

export type Topic = RawTopic;

export interface TypeRef {
  name: string;
  isArray: boolean;
  kind: "class" | "primitive";
  /** As in "Array of Arrays of 2 Reals". */
  arrayOfArrays?: true;
  /** The array's length, as in "Array of 3 Reals". */
  count?: number;
  /** As the help text gives it: "0 - 8640 points". */
  range?: string;
  /** An array of exactly these types, `[A, B]`. Only the UI's corrections set it. */
  tuple?: TypeRef[];
}

export interface TypeInfo {
  /** `bool` is written `boolean`. */
  declared: string;
  isArray: boolean;
  /**
   * The declared type and every type the help text names; for a property, what a read
   * gives. A primitive named "null" means the property can be empty.
   */
  union: TypeRef[];
  /** Types only a write takes. A write also takes `union`, less `null`. */
  accepts?: TypeRef[];
  /** Types the help text names that the dictionary does not have, as text. */
  unresolved?: string[];
  /**
   * `full`: every type the help text names is known. `partial`: some are in `unresolved`. `none`:
   * an `any` the help text says nothing about.
   */
  inferred: "declared" | "full" | "partial" | "none";
  /** The XML's `min` and `max`, or else a range in the declared type or the help text. */
  min?: number;
  max?: number;
  /** It takes a Number, or a String with a unit. */
  measurementUnit?: true;
}

export type Access = "readonly" | "readwrite" | "method";

export interface Supplement {
  /**
   * `types` is a "Can return" or "Can accept" clause; `aside` is a parenthetical, such as a range
   * (CC3-T73).
   */
  kind: "note" | "types" | "grammar" | "original" | "aside" | "optional";
  label?: string;
  text: string;
}

export interface HelpText {
  /** With its typing mistakes repaired. Types are inferred from the original text. */
  help: string;
  supplements?: Supplement[];
}

/** Set by the page, never by the host: the cache holds InDesign's own text. */
export interface Correction {
  why: string;
  help: HelpText;
  type: TypeInfo;
  /** InDesign ignores it. It is drawn struck through. */
  obsolete?: true;
}

export interface Argument extends HelpText {
  name: string;
  type: TypeInfo;
  /** `@optional`, or "(Optional)" in its help. */
  optional: boolean;
  /** Can be "". Absent: no default. */
  defaultValue?: string;
  corrected?: Correction;
}

export interface Member extends HelpText {
  name: string;
  access: Access;
  /** For a method what it returns; "undefined" when it returns nothing. */
  type: TypeInfo;
  value?: string;
  arguments?: Argument[];
  corrected?: Correction;
}

export interface MemberRef {
  className: string;
  member: string;
}

export interface Relations {
  subclasses: string[];
  /** Methods that return this class (or an array of it). */
  returnedBy: MemberRef[];
  /** Properties of this type (or an array of it). */
  memberOf: MemberRef[];
}

export type ClassKind = "class" | "enum" | "collection";

export interface DictClass extends HelpText {
  name: string;
  kind: ClassKind;
  /** Instances can have properties of their own (`@dynamic`). */
  dynamic?: true;
  superClass?: string;
  /** The class of a collection's items, read from its `everyItem`. */
  baseClass?: string;
  properties: Member[];
  methods: Member[];
  staticProperties: Member[];
  staticMethods: Member[];
  relations: Relations;
}

export interface Dictionary {
  format: typeof DICTIONARY_FORMAT;
  app: { name: string; version: string };
  /** Adding or removing an InDesign plugin changes it. */
  classListHash: string;
  toc: Topic[];
  classes: DictClass[];
  failed: RawClassError[];
}
