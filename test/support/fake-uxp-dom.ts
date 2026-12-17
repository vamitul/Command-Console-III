// Shaped like the real one: no DOM value has an own property; every member lives on its
// class prototype; one shared base prototype sits under app, natives, collections and Enumerators;
// enumerations are accessor exports whose Enumerators are fresh each read and compare with
// equals(), never ===. A fake with own `toSpecifier`/`everyItem` passed while the real pages
// rendered as `[Pages]`.

class DomBase {}

const invalid = () => new ReferenceError("Object is invalid");

export class Enumerator extends DomBase {
  #name: string;
  #code: number;
  constructor(name: string, code: number) {
    super();
    this.#name = name;
    this.#code = code;
  }
  equals(other: unknown) {
    return other instanceof Enumerator && other.#code === this.#code;
  }
  toString() {
    return this.#name;
  }
}

class EnumerationBase extends DomBase {}
function enumeration(members: Record<string, number>) {
  const E = class Enumeration extends EnumerationBase {};
  for (const [name, code] of Object.entries(members)) {
    Object.defineProperty(E.prototype, name, { get: () => new Enumerator(name, code) });
  }
  return new E();
}

class Native extends DomBase {
  #valid: boolean;
  #spec: string;
  constructor(spec: string, valid = true) {
    super();
    this.#spec = spec;
    this.#valid = valid;
  }
  get isValid() {
    return this.#valid;
  }
  toSpecifier() {
    return this.#spec;
  }
  protected check() {
    if (!this.#valid) throw invalid();
  }
}

export class Page extends Native {
  #name: string | string[];
  constructor(name: string | string[], valid = true) {
    super(
      Array.isArray(name) ? "/document[@id=1]/page" : `/document[@id=1]/page[@name="${name}"]`,
      valid,
    );
    this.#name = name;
  }
  get name() {
    this.check(); // a real invalid object throws on every property read
    return this.#name;
  }
}
class Rectangle extends Native {
  constructor(_name: string | string[], valid: boolean) {
    super("/rectangle", valid);
  }
}
class DocumentPreference extends Native {
  get pageBinding() {
    return new Enumerator("LEFT_TO_RIGHT", 1819570786);
  }
  get mystery() {
    return new Enumerator("MYSTERY", 1);
  }
}

type Make<T> = (name: string | string[], valid: boolean) => T;
/** How a collection's length answers once its parent is gone: CC3-F31 measured "undefined". */
type Stale = false | "undefined" | "throws";
const nameOf = (x: object) => (x as { name?: unknown }).name;
class Collection<T extends object> extends DomBase {
  #items: T[];
  #make: Make<T>;
  #stale: Stale;
  constructor(items: T[], make: Make<T>, stale: Stale = false) {
    super();
    this.#items = items;
    this.#make = make;
    this.#stale = stale;
  }
  get length() {
    if (this.#stale === "throws") throw invalid();
    return this.#stale ? undefined : this.#items.length;
  }
  count() {
    if (this.#stale) throw new Error("Error No.30465");
    return this.#items.length;
  }
  toString() {
    return `[object ${this.constructor.name}]`;
  }
  item(i: number) {
    return this.#items[i] ?? this.#make(String(i), false);
  }
  itemByName(name: string) {
    return this.#items.find((x) => nameOf(x) === name) ?? this.#make(name, false);
  }
  everyItem() {
    return this.#make(
      this.#items.map((x) => String(nameOf(x))),
      true,
    );
  }
}
export class Pages extends Collection<Page> {}
class Rectangles extends Collection<Rectangle> {}
class TextFrame extends Native {
  constructor(_name: string | string[], valid: boolean) {
    super("/text-frame", valid);
  }
}
class TextFrames extends Collection<TextFrame> {}
class Paragraphs extends Collection<TextFrame> {}

class Document extends Native {
  get name() {
    return "Untitled-1";
  }
  #pages = new Pages([new Page("1"), new Page("2"), new Page("3")], (n, v) => new Page(n, v));
  get pages() {
    return this.#pages;
  }
  get rectangles() {
    return new Rectangles([], (n, v) => new Rectangle(n, v));
  }
  get documentPreferences() {
    return new DocumentPreference("/document[@id=1]/@document-preferences");
  }
  /** A frame's paragraphs, kept after the frame was removed. */
  get staleParagraphs() {
    return new Paragraphs([], (n, v) => new TextFrame(n, v), "undefined");
  }
  /** Test-only, not seen in InDesign: a collection whose `length` getter throws. */
  get brokenFrames() {
    return new TextFrames([], (n, v) => new TextFrame(n, v), "throws");
  }
}
class Documents extends Collection<Document> {}

export type FakeDoScript = (
  script: unknown,
  language: unknown,
  args: unknown[],
  undoMode?: unknown,
  undoName?: string,
) => unknown;
const callNow: FakeDoScript = (script) => (typeof script === "function" ? script() : undefined);

class Application extends Native {
  #doc = new Document("/document[@id=1]");
  #doScript: FakeDoScript;
  constructor(spec: string, doScript: FakeDoScript) {
    super(spec);
    this.#doScript = doScript;
  }
  doScript(...a: Parameters<FakeDoScript>) {
    return this.#doScript(...a);
  }
  get name() {
    return "FakeInDesign";
  }
  get activeDocument() {
    return this.#doc;
  }
  get documents() {
    return new Documents([this.#doc], (_n, v) => new Document("/document", v));
  }
}

export function fakeIndesign({ doScript = callNow }: { doScript?: FakeDoScript } = {}) {
  const app = new Application("/", doScript);
  const mod: Record<string, unknown> = { Pages, Page };
  const accessors: Record<string, () => unknown> = {
    app: () => app,
    PageBindingOptions: () => enumeration({ LEFT_TO_RIGHT: 1819570786, RIGHT_TO_LEFT: 1920219250 }),
    PageTransitionDirectionOptions: () => enumeration({ LEFT_TO_RIGHT: 1819570786 }),
    // Same name, different code: equals() must tell them apart.
    StoryDirectionOptions: () => enumeration({ LEFT_TO_RIGHT: 1 }),
    ScriptLanguage: () => enumeration({ UXPSCRIPT: 1431522407 }),
    UndoModes: () => enumeration({ ENTIRE_SCRIPT: 1699963733 }),
  };
  for (const [k, get] of Object.entries(accessors)) Object.defineProperty(mod, k, { get });
  return mod;
}
