export function pngSize(b: Uint8Array): { width: number; height: number } | null {
  const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 24 || SIGNATURE.some((x, i) => b[i] !== x)) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  // The first chunk, at 8, must be IHDR: length, "IHDR", then width and height.
  if (String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!) !== "IHDR") return null;
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : null;
}
