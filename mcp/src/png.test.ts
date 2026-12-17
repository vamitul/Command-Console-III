import { describe, expect, it } from "vite-plus/test";
import { pngSize } from "./png";

const header = (width: number, height: number, chunk = "IHDR") => {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write(chunk, 12, "latin1");
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
};

describe("pngSize", () => {
  it("reads the width and height from IHDR, from a view into a larger buffer too", () => {
    expect(pngSize(header(1600, 868))).toEqual({ width: 1600, height: 868 });
    const big = Buffer.concat([Buffer.alloc(5), header(3, 4)]);
    expect(pngSize(big.subarray(5))).toEqual({ width: 3, height: 4 });
  });

  it("is null for anything that is not a PNG (negative)", () => {
    expect(pngSize(Buffer.from("not a png at all, really not one"))).toBeNull();
    expect(pngSize(header(1, 1).subarray(0, 20))).toBeNull();
    expect(pngSize(header(1, 1, "IDAT"))).toBeNull();
    expect(pngSize(header(0, 5))).toBeNull();
  });
});
