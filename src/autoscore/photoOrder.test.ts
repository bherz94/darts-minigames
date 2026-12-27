import { describe, expect, it } from "vitest";
import { exifTime, nameTime, sortByTaken } from "./photoOrder";

/** A minimal JPEG header with an EXIF block holding DateTimeOriginal (big- or little-endian). */
function jpegWithExif(dateTime: string, little = false): Uint8Array<ArrayBuffer> {
  const tiff = new DataView(new ArrayBuffer(8 + 2 + 12 + 4 + 2 + 12 + 4 + 20));
  const u16 = (at: number, v: number) => tiff.setUint16(at, v, little);
  const u32 = (at: number, v: number) => tiff.setUint32(at, v, little);
  u16(0, little ? 0x4949 : 0x4d4d);
  u16(2, 42);
  u32(4, 8); // IFD0
  u16(8, 1);
  u16(10, 0x8769); // Exif IFD pointer
  u16(12, 4);
  u32(14, 1);
  u32(18, 26);
  u32(22, 0); // next IFD
  u16(26, 1); // Exif IFD
  u16(28, 0x9003); // DateTimeOriginal
  u16(30, 2);
  u32(32, 20);
  u32(36, 44);
  u32(40, 0);
  for (let i = 0; i < 19; i++) tiff.setUint8(44 + i, dateTime.charCodeAt(i));

  const body = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0, ...new Uint8Array(tiff.buffer)]);
  const size = body.length + 2;
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, size >> 8, size & 0xff, ...body, 0xff, 0xda, 0, 2]);
}

describe("exifTime", () => {
  it("reads DateTimeOriginal in both byte orders", () => {
    const expected = new Date(2026, 11, 26, 14, 20, 9).getTime();
    expect(exifTime(jpegWithExif("2026:12:26 14:20:09").buffer)).toBe(expected);
    expect(exifTime(jpegWithExif("2026:12:26 14:20:09", true).buffer)).toBe(expected);
  });

  it("returns null without EXIF", () => {
    expect(exifTime(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]).buffer)).toBeNull();
    expect(exifTime(new Uint8Array([1, 2, 3, 4]).buffer)).toBeNull();
    expect(exifTime(jpegWithExif("0000:00:00 00:00:00").buffer)).toBeNull();
  });
});

describe("nameTime", () => {
  it("reads the common camera and capture-page names", () => {
    const t = new Date(2026, 11, 26, 14, 20, 9, 123).getTime();
    expect(nameTime("capture_2026-12-26_14-20-09-123.jpg")).toBe(t);
    expect(nameTime("PXL_20261226_142009123.jpg")).toBe(t);
    expect(nameTime("IMG_20261226_142009.jpg")).toBe(t - 123);
    expect(nameTime("photo_2026-12-26_14-20-09.jpg")).toBe(t - 123);
  });

  it("returns null for names without a time", () => {
    expect(nameTime("board.jpg")).toBeNull();
    expect(nameTime("IMG_1234.jpg")).toBeNull();
  });
});

describe("sortByTaken", () => {
  it("orders by EXIF, then name, then lastModified, ties by name", async () => {
    const files = [
      new File([jpegWithExif("2026:12:26 15:00:00")], "z_exif.jpg", { lastModified: 1 }),
      new File(["x"], "PXL_20261226_140000000.jpg", { lastModified: 9e12 }),
      new File(["x"], "b.jpg", { lastModified: new Date(2026, 11, 26, 14, 30).getTime() }),
      new File(["x"], "a.jpg", { lastModified: new Date(2026, 11, 26, 14, 30).getTime() }),
    ];
    const sorted = await sortByTaken(files);
    expect(sorted.map((f) => f.name)).toEqual(["PXL_20261226_140000000.jpg", "a.jpg", "b.jpg", "z_exif.jpg"]);
  });
});
