// SIL OFL 1.1 requires the licence to travel with the fonts; vite.config.ts copies both into the
// build.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { CONSOLE_FONTS } from "../../types/guards";

const FONTS = resolve(__dirname, "../fonts");
const css = readFileSync(resolve(__dirname, "index.css"), "utf8");

describe("bundled console fonts", () => {
  it.for(Object.keys(CONSOLE_FONTS))("%s has its faces, a readme and a licence", (id) => {
    const dir = join(FONTS, id);
    const files = readdirSync(dir);
    expect(files).toContain("README.md");
    expect(
      files.some((f) => /^(LICENSE(\.md)?|OFL\.txt)$/.test(f)),
      "a licence file",
    ).toBe(true);

    // The faces index.css declares for this family: regular, bold, italic, bold italic (Fira
    // Code has no italic design: two).
    const faces = [...css.matchAll(/@font-face\s*{([^}]*)}/g)]
      .map((m) => m[1])
      .filter((body) => new RegExp(`font-family:\\s*${id};`).test(body));
    const want = id === "fira-code" ? 2 : 4;
    expect(faces).toHaveLength(want);
    const styles = faces.map(
      (b) => `${/font-style:\s*(\w+)/.exec(b)?.[1]} ${/font-weight:\s*(\d+)/.exec(b)?.[1]}`,
    );
    expect(new Set(styles).size, "each face once").toBe(want);
    for (const body of faces) {
      const url = /url\("\.\.\/fonts\/([^"]+)"\)/.exec(body)?.[1];
      expect(url, "a font url").toMatch(new RegExp(`^${id}/`));
      expect(existsSync(join(FONTS, url!)), `${url} exists`).toBe(true);
    }
  });
});
