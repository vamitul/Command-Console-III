import { describe, expect, it } from "vite-plus/test";
import { captureError, captureScript, parseCapture, psQuote } from "./screenshot";

describe("psQuote", () => {
  const q = (cp: number) => String.fromCodePoint(cp);
  const [left, right, low, high] = [q(0x2018), q(0x2019), q(0x201a), q(0x201b)];

  it(
    "doubles each typographic single quote: PowerShell reads them as ' too",
    { tags: ["regression"] },
    () => {
      const path = `C:/Users/O${right}Brien/x${left}${low}${high}'.png`;
      expect(psQuote(path)).toBe(
        `'C:/Users/O${right}${right}Brien/x${left}${left}${low}${low}${high}${high}''.png'`,
      );
    },
  );

  it("leaves every other character alone, double quotes included (negative)", () => {
    const s = `a"b${q(0x201c)}${q(0x201d)}${q(0x00e9)}$d${q(0x1f600)}`;
    expect(psQuote(s)).toBe(`'${s}'`);
    expect(psQuote("")).toBe("''");
  });
});

describe("captureScript", () => {
  it("puts the request in as values, the path single-quoted", () => {
    const s = captureScript({ major: 20, size: 1600, out: "C:\\Temp\\it's.png" });
    expect(s).toContain("$major = 20\n");
    expect(s).toContain("$size = 1600\n");
    expect(s).toContain("$out = 'C:\\Temp\\it''s.png'\n");
  });

  it("keeps the C# in a here-string that ends at a line start, with no escapes to lose", () => {
    const s = captureScript({ major: 0, size: 100, out: "C:/a.png" });
    const cs = s.slice(s.indexOf("$cs = @'\n") + 9, s.indexOf("\n'@\n"));
    expect(cs).toContain("public static class Cc3Shot");
    // Nothing in it that TypeScript, PowerShell or C# would read as an escape.
    expect(cs).not.toMatch(/[\\`]/);
    expect(s).not.toContain("`");
  });

  it("refuses a request that is not numbers where numbers go (negative)", () => {
    expect(() => captureScript({ major: -1, size: 100, out: "C:/a.png" })).toThrow();
    expect(() => captureScript({ major: 1.5, size: 100, out: "C:/a.png" })).toThrow();
    expect(() => captureScript({ major: 20, size: 0, out: "C:/a.png" })).toThrow();
  });
});

describe("parseCapture", () => {
  const line = (o: object) => `WARNING: noise\r\n${JSON.stringify(o)}\r\n`;

  it("reads the script's last JSON line, windows checked one by one", () => {
    const got = parseCapture(
      line({
        ok: true,
        major: 20,
        version: "20.5.5.119",
        width: 1600,
        height: 868,
        sourceWidth: 3828,
        sourceHeight: 2076,
        windows: [
          { class: "#32770", title: "Script Alert", texts: ["OK", 3, "Hi"] },
          null,
          { title: 7 },
        ],
      }),
    );
    expect(got).toEqual({
      ok: true,
      major: 20,
      version: "20.5.5.119",
      width: 1600,
      height: 868,
      sourceWidth: 3828,
      sourceHeight: 2076,
      windows: [
        { class: "#32770", title: "Script Alert", texts: ["OK", "Hi"] },
        { class: "", title: "", texts: [] },
      ],
    });
  });

  it("drops the window classes' names from a window's texts, keeps the real ones", () => {
    const real = [
      "Pages",
      "Paragraph Styles",
      "Script Alert",
      "OK",
      "Command Console III",
      "Chrome",
      "My Panel_2",
    ];
    const internal = [
      "OS_ViewContainer",
      "Chrome_WidgetWin_1",
      "Chrome Legacy Window",
      "Intermediate D3D Window",
    ];
    const got = parseCapture(
      line({
        ok: true,
        major: 21,
        version: "21.6",
        width: 10,
        height: 10,
        sourceWidth: 10,
        sourceHeight: 10,
        windows: [
          {
            class: "x",
            title: "t",
            texts: [internal[0], real[0], internal[1], ...real.slice(1), internal[2], internal[3]],
          },
        ],
      }),
    );
    expect(got.ok && got.windows[0]?.texts).toEqual(real);
  });

  it("reads each failure, its majors and message", () => {
    expect(parseCapture(line({ ok: false, error: "several", majors: [20, 21] }))).toEqual({
      ok: false,
      error: "several",
      majors: [20, 21],
    });
    expect(parseCapture(line({ ok: false, error: "failed", message: "x" }))).toEqual({
      ok: false,
      error: "failed",
      message: "x",
    });
  });

  it("anything else is a failure, never a throw (negative)", () => {
    expect(parseCapture("")).toMatchObject({ ok: false, error: "failed" });
    expect(parseCapture("{not json")).toMatchObject({ ok: false, error: "failed" });
    expect(parseCapture(line({ ok: false, error: "rm -rf" }))).toMatchObject({
      ok: false,
      error: "failed",
    });
    expect(parseCapture(line({ ok: true, major: 20, width: 0 }))).toMatchObject({
      ok: false,
      error: "failed",
      message: "the capture script's answer is malformed",
    });
  });
});

describe("captureError", () => {
  it("names the InDesign asked for, or InDesign", () => {
    expect(captureError({ ok: false, error: "nowindow" }, 21)).toBe(
      "InDesign 2026 has no window to capture yet.",
    );
    expect(captureError({ ok: false, error: "minimised" }, 0)).toBe(
      "InDesign is minimised: its window must be restored to be captured.",
    );
    expect(captureError({ ok: false, error: "failed" }, 0)).toBe("The capture failed.");
  });
});
