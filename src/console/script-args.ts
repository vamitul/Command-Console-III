const UNSAFE = /[^\t\n\r\x20-\x24\x26-\x7e]/g;

const hex = (n: number, width: number) => n.toString(16).toUpperCase().padStart(width, "0");

/**
 * doScript damages an argument that holds an emoji, a lone surrogate or a NUL (CC3-F35), so every
 * string is sent as plain ASCII in `escape`'s format. The engines decode it with `unescape`:
 * ExtendScript's `decodeURIComponent` gives wrong characters.
 */
export function encodeArg(s: string): string {
  return s.replace(UNSAFE, (c) => {
    const n = c.charCodeAt(0);
    return n < 0x100 ? `%${hex(n, 2)}` : `%u${hex(n, 4)}`;
  });
}

/**
 * Part of both engine scripts, so ES3 (CC3-R08). `un` is the `unescape` to use: in the persistent
 * ExtendScript engine user code can overwrite the global one, so that engine passes the native one
 * it kept on its first run.
 *
 * Null means the argument is damaged: the engine must not run it.
 */
export const ARG_DECODE_FN = String.raw`(function (un) {
  return function (s) {
    var r;
    if (typeof s !== "string") { return ""; }
    if (/%(?![0-9A-F]{2}|u[0-9A-F]{4})/.test(s)) { return null; }
    r = un(s);
    return typeof r === "string" ? r : null;
  };
})`;

export const ARG_NO_DECODER =
  "The ExtendScript engine has no unescape to read the console's arguments with, so the command did not run. Restart InDesign to restore it";

export const ARG_DAMAGED =
  "The console's arguments did not arrive intact, so the command did not run";

/**
 * At most `max` code points of `s`, ending in "…" when cut. Never cuts an emoji in half: in an
 * undo name the half would show as U+FFFD (CC3-F35).
 */
export function truncateCodePoints(s: string, max: number): string {
  const cps = Array.from(s);
  return cps.length > max ? cps.slice(0, max - 3).join("") + "…" : s;
}
