import { spawn } from "node:child_process";
import { yearOfMajor } from "./folders";

/**
 * Captures InDesign's window from outside, so a dialog that blocks the script engine still shows
 * (CC3-T99). PrintWindow paints each of InDesign's windows even when it is covered; a copy of the
 * screen would show whatever app lies over InDesign. Windows only.
 */

export interface CapturedWindow {
  class: string;
  title: string;
  /** The texts of its controls, such as an alert's message and buttons, at most TEXTS_MAX. */
  texts: string[];
}

export type CaptureOutcome =
  | {
      ok: true;
      major: number;
      version: string;
      width: number;
      height: number;
      /** The window's own size, before scaling. */
      sourceWidth: number;
      sourceHeight: number;
      windows: CapturedWindow[];
    }
  | {
      ok: false;
      error: "none" | "missing" | "several" | "nowindow" | "minimised" | "failed";
      majors?: number[];
      message?: string;
    };

export interface CaptureRequest {
  /** The InDesign major version to capture, or 0 for the only one running. */
  major: number;
  /** The most that the image's longer side may be, in pixels. */
  size: number;
  out: string;
}

export type Capture = (req: CaptureRequest, signal?: AbortSignal) => Promise<CaptureOutcome>;

export const CAPTURE_TIMEOUT_MS = 30_000;
/**
 * Window class names that turn up among the texts but are not on screen. The first
 * alternative is any identifier with an underscore, such as `Chrome_WidgetWin_1`.
 * shortcut: only the names seen so far, add one when a capture shows it.
 */
const INTERNAL_TEXT =
  /^(?:[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+|Chrome Legacy Window|Intermediate D3D Window|Default IME|MSCTFIME UI|GDI\+ Window.*|CefBrowserWindow)$/;

const TEXTS_MAX = 30;
const TEXT_MAX = 500;

// No backslash or backtick in it: TypeScript, PowerShell or C# would read one as an escape.
const CSHARP = String.raw`
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
public static class Cc3Shot {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h, EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int size);
  public class Win { public IntPtr Handle; public string Class; public string Title; public RECT Rect; }
  static RECT RectOf(IntPtr h) {
    RECT r;
    if (DwmGetWindowAttribute(h, 9, out r, 16) != 0) GetWindowRect(h, out r);
    return r;
  }
  static string ClassOf(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
  static string TextOf(IntPtr h, int n) { var s = new StringBuilder(n + 1); GetWindowText(h, s, n + 1); return s.ToString(); }
  // The process's visible top-level windows, topmost first.
  public static List<Win> Windows(uint pid) {
    var list = new List<Win>();
    EnumWindows((h, l) => {
      uint p;
      GetWindowThreadProcessId(h, out p);
      if (p == pid && IsWindowVisible(h) && !IsIconic(h)) {
        var r = RectOf(h);
        if (r.R > r.L && r.B > r.T) list.Add(new Win { Handle = h, Class = ClassOf(h), Title = TextOf(h, 512), Rect = r });
      }
      return true;
    }, IntPtr.Zero);
    return list;
  }
  public static List<string> Texts(IntPtr h, int max, int len) {
    var list = new List<string>();
    EnumChildWindows(h, (k, l) => {
      if (list.Count >= max) return false;
      if (IsWindowVisible(k)) { var t = TextOf(k, len); if (t.Trim().Length > 0) list.Add(t); }
      return true;
    }, IntPtr.Zero);
    return list;
  }
  // Paints the process's windows over the main one, bottom first, and scales the result down to
  // size. Shadow windows are skipped because they paint black.
  // Returns { w, h, srcW, srcH }.
  public static int[] Capture(uint pid, IntPtr main, int size, string file) {
    var m = RectOf(main);
    int w = m.R - m.L, h = m.B - m.T;
    var wins = Windows(pid);
    wins.Reverse();
    using (var full = new Bitmap(w, h)) {
      using (var g = Graphics.FromImage(full)) {
        foreach (var win in wins) {
          if (win.Handle != main && win.Class == "OWL.ShadowView") continue;
          var r = win.Rect;
          if (r.R <= m.L || r.L >= m.R || r.B <= m.T || r.T >= m.B) continue;
          using (var one = new Bitmap(r.R - r.L, r.B - r.T)) {
            using (var og = Graphics.FromImage(one)) {
              var dc = og.GetHdc();
              PrintWindow(win.Handle, dc, 2);
              og.ReleaseHdc(dc);
            }
            g.DrawImageUnscaled(one, r.L - m.L, r.T - m.T);
          }
        }
      }
      int longer = Math.Max(w, h);
      if (longer <= size) { full.Save(file, ImageFormat.Png); return new int[] { w, h, w, h }; }
      int sw = Math.Max(1, (int)Math.Round((double)w * size / longer)), sh = Math.Max(1, (int)Math.Round((double)h * size / longer));
      using (var small = new Bitmap(sw, sh)) {
        using (var g = Graphics.FromImage(small)) {
          g.InterpolationMode = InterpolationMode.HighQualityBicubic;
          g.PixelOffsetMode = PixelOffsetMode.HighQuality;
          g.DrawImage(full, 0, 0, sw, sh);
        }
        small.Save(file, ImageFormat.Png);
      }
      return new int[] { sw, sh, w, h };
    }
  }
}
`;

// Prints one JSON line whatever happens. No backticks in it: they are PowerShell's escape.
const BODY = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
function Done($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress -Depth 6)); exit 0 }
try {
  Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition $cs
  [Cc3Shot]::SetProcessDPIAware() | Out-Null
  $all = @(Get-Process InDesign, 'InDesign (Prerelease)' -ErrorAction SilentlyContinue | ForEach-Object {
    try { [pscustomobject]@{ P = $_; Major = [int]$_.MainModule.FileVersionInfo.ProductMajorPart; Version = [string]$_.MainModule.FileVersionInfo.ProductVersion } } catch { }
  })
  $majors = @($all | ForEach-Object { $_.Major })
  if ($all.Count -eq 0) { Done @{ ok = $false; error = 'none'; majors = $majors } }
  if ($major -gt 0) { $pick = @($all | Where-Object { $_.Major -eq $major }) } else { $pick = $all }
  if ($pick.Count -eq 0) { Done @{ ok = $false; error = 'missing'; majors = $majors } }
  if ($pick.Count -gt 1) { Done @{ ok = $false; error = 'several'; majors = $majors } }
  $p = $pick[0].P
  $h = $p.MainWindowHandle
  if ($h -eq [IntPtr]::Zero) { Done @{ ok = $false; error = 'nowindow'; majors = $majors } }
  if ([Cc3Shot]::IsIconic($h)) { Done @{ ok = $false; error = 'minimised'; majors = $majors } }
  $dims = [Cc3Shot]::Capture([uint32]$p.Id, $h, $size, $out)
  $wins = @()
  foreach ($w in [Cc3Shot]::Windows([uint32]$p.Id)) {
    if ($w.Handle -ne $h -and $w.Class -ne 'OWL.ShadowView') {
      $wins += @{ class = $w.Class; title = $w.Title; texts = @([Cc3Shot]::Texts($w.Handle, $textsMax, $textMax)) }
    }
  }
  Done @{ ok = $true; major = $pick[0].Major; version = $pick[0].Version; width = $dims[0]; height = $dims[1]; sourceWidth = $dims[2]; sourceHeight = $dims[3]; windows = $wins }
} catch {
  Done @{ ok = $false; error = 'failed'; message = $_.Exception.Message }
}
`;

/**
 * PowerShell also reads the typographic single quotes as `'`, so they are doubled too. Otherwise
 * one in the user name of a temp path would end the string.
 */
export const psQuote = (s: string) => `'${s.replace(/['\u2018-\u201b]/g, "$&$&")}'`;

export function captureScript(req: CaptureRequest): string {
  if (!Number.isSafeInteger(req.major) || req.major < 0) throw new Error("bad major");
  if (!Number.isSafeInteger(req.size) || req.size < 1) throw new Error("bad size");
  return [
    `$major = ${req.major}`,
    `$size = ${req.size}`,
    `$out = ${psQuote(req.out)}`,
    `$textsMax = ${TEXTS_MAX}`,
    `$textMax = ${TEXT_MAX}`,
    `$cs = @'${CSHARP}'@`,
    BODY,
  ].join("\n");
}

export function parseCapture(stdout: string): CaptureOutcome {
  const line = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("{"))
    .pop();
  let v: unknown;
  try {
    v = JSON.parse(line ?? "");
  } catch {
    return { ok: false, error: "failed", message: "the capture script gave no answer" };
  }
  const o = v as Record<string, unknown>;
  if (typeof o !== "object" || o === null) return { ok: false, error: "failed" };
  const majors = Array.isArray(o.majors)
    ? o.majors.filter((m): m is number => Number.isSafeInteger(m))
    : undefined;
  if (o.ok === true) {
    const nums = [o.major, o.width, o.height, o.sourceWidth, o.sourceHeight];
    if (!nums.every((n) => Number.isSafeInteger(n) && (n as number) > 0))
      return { ok: false, error: "failed", message: "the capture script's answer is malformed" };
    const windows: CapturedWindow[] = (Array.isArray(o.windows) ? o.windows : []).flatMap(
      (w: unknown) => {
        const x = w as Record<string, unknown> | null;
        if (typeof x !== "object" || x === null) return [];
        return [
          {
            class: typeof x.class === "string" ? x.class : "",
            title: typeof x.title === "string" ? x.title : "",
            texts: Array.isArray(x.texts)
              ? x.texts.filter((t): t is string => typeof t === "string" && !INTERNAL_TEXT.test(t))
              : [],
          },
        ];
      },
    );
    return {
      ok: true,
      major: o.major as number,
      version: typeof o.version === "string" ? o.version : "",
      width: o.width as number,
      height: o.height as number,
      sourceWidth: o.sourceWidth as number,
      sourceHeight: o.sourceHeight as number,
      windows,
    };
  }
  const errors = ["none", "missing", "several", "nowindow", "minimised", "failed"] as const;
  const error = errors.find((e) => e === o.error) ?? "failed";
  return {
    ok: false,
    error,
    ...(majors ? { majors } : {}),
    ...(typeof o.message === "string" ? { message: o.message } : {}),
  };
}

/** The script goes in -EncodedCommand, which the execution policy does not block. */
export const captureWindow: Capture = (req, signal) =>
  new Promise((resolve) => {
    let script: string;
    try {
      script = captureScript(req);
    } catch (e) {
      resolve({ ok: false, error: "failed", message: String(e) });
      return;
    }
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      { windowsHide: true, signal },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (d: string) => (stdout += d));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (stderr += d));
    const timer = setTimeout(() => child.kill(), CAPTURE_TIMEOUT_MS);
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ ok: false, error: "failed", message: e.message });
    });
    child.on("close", () => {
      clearTimeout(timer);
      const got = parseCapture(stdout);
      if (!got.ok && got.error === "failed" && got.message === undefined && stderr.trim() !== "")
        resolve({ ...got, message: stderr.trim().slice(0, 1000) });
      else resolve(got);
    });
  });

const years = (majors: readonly number[] | undefined) =>
  [...new Set(majors ?? [])]
    .sort((a, b) => a - b)
    .map(yearOfMajor)
    .join(", ");

export function captureError(o: Extract<CaptureOutcome, { ok: false }>, major: number): string {
  const which = major > 0 ? `InDesign ${yearOfMajor(major)}` : "InDesign";
  switch (o.error) {
    case "none":
      return "InDesign is not running.";
    case "missing":
      return `${which} is not running. Running: InDesign ${years(o.majors)}.`;
    case "several":
      return `Several InDesigns are running (${years(o.majors)}); name one with "indesign".`;
    case "nowindow":
      return `${which} has no window to capture yet.`;
    case "minimised":
      return `${which} is minimised: its window must be restored to be captured.`;
    case "failed":
      return `The capture failed${o.message ? `: ${o.message}` : "."}`;
  }
}
