/**
 * Puts a batch of photos into the order they were taken, so a labelling
 * session works through one phone position after another and the carried-over
 * board points fit most photos without a nudge.
 *
 * The time comes from, in order of trust:
 * 1. EXIF DateTimeOriginal: the camera's own clock, survives copying.
 * 2. A date and time in the file name (capture_2026-12-26_14-20-09-123.jpg,
 *    PXL_20261226_142009123.jpg, IMG_20261226_142009.jpg …).
 * 3. The file's lastModified, which copying or downloading often resets.
 * Ties fall back to the file name, so the order is always stable.
 */

/** Reads EXIF DateTimeOriginal (or DateTime) from a JPEG's header, as local-time ms. */
export function exifTime(bytes: ArrayBuffer): number | null {
  const view = new DataView(bytes);
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return null;
  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    if (view.getUint8(offset) !== 0xff) return null;
    const marker = view.getUint8(offset + 1);
    const size = view.getUint16(offset + 2);
    if (marker === 0xda || marker === 0xd9) return null; // image data starts: no EXIF
    if (marker === 0xe1 && offset + 10 <= view.byteLength && view.getUint32(offset + 4) === 0x45786966) {
      return tiffTime(view, offset + 10, Math.min(view.byteLength, offset + 2 + size));
    }
    offset += 2 + size;
  }
  return null;
}

function tiffTime(view: DataView, start: number, end: number): number | null {
  if (start + 8 > end) return null;
  const order = view.getUint16(start);
  if (order !== 0x4949 && order !== 0x4d4d) return null;
  const little = order === 0x4949;
  const u16 = (at: number) => view.getUint16(at, little);
  const u32 = (at: number) => view.getUint32(at, little);

  /** Entries of the IFD at `ifd` (relative to the TIFF start) as tag → value offset/value. */
  function entries(ifd: number): Map<number, { count: number; value: number }> | null {
    const at = start + ifd;
    if (at + 2 > end) return null;
    const n = u16(at);
    const out = new Map<number, { count: number; value: number }>();
    for (let i = 0; i < n; i++) {
      const e = at + 2 + i * 12;
      if (e + 12 > end) break;
      out.set(u16(e), { count: u32(e + 4), value: u32(e + 8) });
    }
    return out;
  }

  function ascii(entry: { count: number; value: number } | undefined): string | null {
    if (!entry || entry.count < 19) return null;
    const at = start + entry.value;
    if (at + 19 > end) return null;
    let s = "";
    for (let i = 0; i < 19; i++) s += String.fromCharCode(view.getUint8(at + i));
    return s;
  }

  const ifd0 = entries(u32(start + 4));
  if (!ifd0) return null;
  const exifPointer = ifd0.get(0x8769);
  const exif = exifPointer ? entries(exifPointer.value) : null;
  const text = ascii(exif?.get(0x9003)) ?? ascii(exif?.get(0x9004)) ?? ascii(ifd0.get(0x0132));
  const m = text?.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return null;
  const time = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
  return Number.isFinite(time) && +m[1] > 1990 ? time : null;
}

/** A date and time in a file name, as local-time ms. Milliseconds count when present. */
export function nameTime(name: string): number | null {
  const m = name.match(
    /(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})[-_. T]?(\d{2})[-_.:]?(\d{2})[-_.:]?(\d{2})(?:[-_.:]?(\d{1,3}))?/,
  );
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const ms = m[7] ? Number(m[7].padEnd(3, "0")) : 0;
  return new Date(y, mo - 1, d, h, mi, s, ms).getTime();
}

/** EXIF lives in the first few KB; 256 KB leaves room for a big embedded thumbnail. */
const HEADER_BYTES = 256 * 1024;

/** When `file` was taken: EXIF, else the file name, else lastModified. */
export async function photoTime(file: File): Promise<number> {
  try {
    const fromExif = exifTime(await file.slice(0, HEADER_BYTES).arrayBuffer());
    if (fromExif !== null) return fromExif;
  } catch {
    // Unreadable header: fall through to the name.
  }
  return nameTime(file.name) ?? file.lastModified;
}

/** `files` in the order they were taken, oldest first. */
export async function sortByTaken<T extends File>(files: T[]): Promise<T[]> {
  const times = await Promise.all(files.map(photoTime));
  return files
    .map((file, i) => ({ file, time: times[i] }))
    .sort((a, b) => a.time - b.time || a.file.name.localeCompare(b.file.name, undefined, { numeric: true }))
    .map((x) => x.file);
}
