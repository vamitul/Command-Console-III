import { describe, expect, it } from "vite-plus/test";
import type { ID_to_UI, UI_to_ID } from "./messages";

/**
 * Every bridge payload must survive JSON, checked here by the type checker. `Jsonify<T>`
 * is what is left after a round trip, with `never` for what JSON cannot carry: a function, a method
 * (so a Map, Set, Date or class instance), a bigint, a symbol. A class instance with only fields
 * passes. src/main.test.ts checks the values sent, for what types cannot catch.
 */
type Jsonify<T> = T extends string | number | boolean | null | undefined
  ? T
  : T extends bigint | symbol | ((...args: never[]) => unknown)
    ? never
    : { [K in keyof T]: Jsonify<T[K]> };

type JsonSafe<M> = {
  [K in keyof M]: M[K] extends Jsonify<M[K]> ? never : K;
}[keyof M] extends never
  ? true
  : { notJson: { [K in keyof M]: M[K] extends Jsonify<M[K]> ? never : K }[keyof M] };

const assertJson = <T extends true>(): T => true as T;

describe("the protocol carries JSON only", () => {
  it("every host -> UI payload type is JSON-serializable", () => {
    expect(assertJson<JsonSafe<ID_to_UI>>()).toBe(true);
  });

  it("every UI -> host payload type is JSON-serializable", () => {
    expect(assertJson<JsonSafe<UI_to_ID>>()).toBe(true);
  });

  it("refuses a Map, a Set, a Date, a function, a class with a method, a bigint and a symbol", () => {
    class Live {
      name = "x";
      get(): string {
        return this.name;
      }
    }
    // @ts-expect-error a Map has methods
    assertJson<JsonSafe<{ A: Map<string, string> }>>();
    // @ts-expect-error a Set has methods
    assertJson<JsonSafe<{ A: { items: Set<number> } }>>();
    // @ts-expect-error a Date has methods
    assertJson<JsonSafe<{ A: { at: Date } }>>();
    // @ts-expect-error a function is dropped by JSON
    assertJson<JsonSafe<{ A: { cb: () => void } }>>();
    // @ts-expect-error a class instance with a method is live, not data
    assertJson<JsonSafe<{ A: Live[] }>>();
    // @ts-expect-error JSON.stringify throws on a bigint
    assertJson<JsonSafe<{ A: { n: bigint } }>>();
    // @ts-expect-error a symbol is dropped by JSON
    assertJson<JsonSafe<{ A: symbol }>>();
    expect(assertJson<JsonSafe<{ A: { s: string; n?: number; a: null[]; u: undefined } }>>()).toBe(
      true,
    );
  });
});
