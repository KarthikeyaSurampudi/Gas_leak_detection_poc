/**
 * Windowed reads of Sentinel-2 JPEG 2000 bands over HTTP range requests.
 *
 * ESA writes each band as one codestream of independent internal tiles (1024 px at 10 m, 512 or 640 px at
 * 20 m), one tile-part each, in raster order. A 2 km site touches 1–4 of them, so we download just those
 * and decode each as its own single-tile codestream. Newer files list tile lengths in a TLM marker;
 * for older ones the tile is found by an interpolation search over the SOT markers.
 * Reference: ISO/IEC 15444-1 Annex A.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";

import { fetchRange, UpstreamError } from "./net";

const SOC = 0xff4f;
const SIZ = 0xff51;
const TLM = 0xff55;
const SOT = 0xff90;

export type Jp2Header = {
  width: number;
  height: number;
  tileW: number;
  tileH: number;
  cols: number;
  rows: number;
  /** main-header marker segments needed for decoding (COD, QCD, …), without SIZ and TLM */
  params: Uint8Array;
  siz: Uint8Array;
  /** file offset of the first tile-part */
  dataStart: number;
  /** tile-part lengths by tile index, when the file has a TLM marker */
  lengths?: number[];
};

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Parses the main header out of the first bytes of a JP2 file. */
export function parseHeader(b: Uint8Array): Jp2Header {
  const dv = view(b);
  let p = -1;
  for (let i = 0; i + 4 <= b.length; i++) {
    if (dv.getUint32(i) === 0xff4fff51) {
      p = i;
      break;
    }
  }
  if (p < 0 || dv.getUint16(p) !== SOC) throw new Error("not a JPEG 2000 codestream");
  p += 2;
  let siz: Uint8Array | undefined;
  const keep: Uint8Array[] = [];
  const lengths: number[] = [];
  for (;;) {
    if (p + 4 > b.length) throw new Error("JPEG 2000 header is longer than expected");
    const marker = dv.getUint16(p);
    if (marker === SOT) break;
    const len = dv.getUint16(p + 2);
    if (p + 2 + len > b.length) throw new Error("JPEG 2000 header is longer than expected");
    const seg = b.subarray(p, p + 2 + len);
    if (marker === SIZ) siz = seg;
    else if (marker === TLM) readTlm(seg, lengths);
    else keep.push(seg);
    p += 2 + len;
  }
  if (!siz) throw new Error("JPEG 2000 header has no SIZ marker");
  const s = view(siz);
  const [width, height, x0, y0] = [6, 10, 14, 18].map((o) => s.getUint32(o));
  const [tileW, tileH, tx0, ty0] = [22, 26, 30, 34].map((o) => s.getUint32(o));
  if (x0 || y0 || tx0 || ty0) throw new Error("unsupported JPEG 2000 image offset");
  const cols = Math.ceil(width / tileW);
  const rows = Math.ceil(height / tileH);
  const params = new Uint8Array(keep.reduce((n, k) => n + k.length, 0));
  let o = 0;
  for (const k of keep) {
    params.set(k, o);
    o += k.length;
  }
  const complete = lengths.length === cols * rows && !lengths.includes(undefined as never);
  return {
    width,
    height,
    tileW,
    tileH,
    cols,
    rows,
    params,
    siz: siz.slice(),
    dataStart: p,
    lengths: complete ? lengths : undefined,
  };
}

function readTlm(seg: Uint8Array, out: number[]) {
  const dv = view(seg);
  const st = (seg[5] >> 4) & 3; // bytes per tile index
  const sp = (seg[5] >> 6) & 1 ? 4 : 2; // bytes per length
  for (let o = 6; o + st + sp <= seg.length; o += st + sp) {
    const idx = st === 0 ? out.length : st === 1 ? seg[o] : dv.getUint16(o);
    out[idx] = sp === 4 ? dv.getUint32(o + st) : dv.getUint16(o + st);
  }
}

export type TilePart = { index: number; offset: number; length: number };

/** Every SOT marker in a chunk that starts at file offset `base`. */
export function scanSot(chunk: Uint8Array, base: number, nTiles: number): TilePart[] {
  const dv = view(chunk);
  const out: TilePart[] = [];
  for (let i = 0; i + 12 <= chunk.length; i++) {
    // FF90 cannot occur inside packet data (a byte after FF is always < 0x90 there)
    if (chunk[i] !== 0xff || chunk[i + 1] !== 0x90 || dv.getUint16(i + 2) !== 10) continue;
    const index = dv.getUint16(i + 4);
    const length = dv.getUint32(i + 6);
    if (index >= nTiles || length < 14 || chunk[i + 10] !== 0) continue;
    if (chunk[i + 11] > 1) throw new Error("JPEG 2000 tiles with several parts are not supported");
    out.push({ index, offset: base + i, length });
  }
  return out;
}

type ReadRange = (start: number, end: number) => Promise<Uint8Array>;

/**
 * Finds one tile-part in a file without TLM: guess its offset by interpolating between known tiles, read
 * forward from there to the next SOT marker, then narrow the bounds.
 */
export async function locateTile(
  h: Jp2Header,
  size: number,
  index: number,
  read: ReadRange,
  /** where the tile sat in a similar file, as a fraction of the data; only speeds up the search */
  hint?: number,
): Promise<TilePart> {
  const n = h.cols * h.rows;
  // the target starts at or after lo.offset (where tile lo.index starts) and before hi.offset
  let lo = { index: 0, offset: h.dataStart };
  let hi = { index: n, offset: size };
  for (let step = 0; step < 30; step++) {
    const mean = (hi.offset - lo.offset) / (hi.index - lo.index); // local bytes per tile
    // The archive needs about as long for 1 MB as for 0.2 MB (latency and TCP ramp-up dominate), so
    // read several tiles' worth at once: it then usually contains the whole target tile too.
    const near = index - lo.index <= 2;
    const want = near ? mean * (index - lo.index + 1.3) : mean * 7;
    const chunk = Math.ceil(Math.min(3_000_000, Math.max(65_536, want)));
    const guess =
      step === 0 && hint !== undefined
        ? h.dataStart + hint * (size - h.dataStart)
        : lo.offset + mean * (index - lo.index);
    const start = near ? lo.offset : Math.max(lo.offset, Math.floor(guess + mean / 2 - chunk / 2));
    let parts: TilePart[] = [];
    let at = start;
    while (!parts.length && at < hi.offset) {
      const end = Math.min(size, at + chunk);
      parts = scanSot(await read(at, end), at, n);
      at = Math.max(at + 1, end - 11); // overlap, in case a marker straddles two chunks
    }
    const hit = parts.find((q) => q.index === index);
    if (hit) return hit;
    if (start === lo.offset && !parts.length) break;
    const before = parts.filter((q) => q.index < index).at(-1);
    const after = parts.find((q) => q.index > index);
    if (before) lo = { index: before.index + 1, offset: before.offset + before.length };
    // nothing up to the target starts after `start`, so the target itself starts before it
    if (!before) hi = { index: after?.index ?? hi.index, offset: start };
    else if (after) hi = { index: after.index, offset: after.offset };
  }
  throw new Error(`JPEG 2000 tile ${index} not found`);
}

/** Standalone codestream holding one tile at its original coordinates (so it decodes identically). */
export function singleTileCodestream(h: Jp2Header, part: TilePart, data: Uint8Array): Uint8Array {
  const col = part.index % h.cols;
  const row = Math.floor(part.index / h.cols);
  const x0 = col * h.tileW;
  const y0 = row * h.tileH;
  const siz = h.siz.slice();
  const s = view(siz);
  s.setUint32(6, Math.min(h.width, x0 + h.tileW));
  s.setUint32(10, Math.min(h.height, y0 + h.tileH));
  s.setUint32(14, x0);
  s.setUint32(18, y0);
  s.setUint32(30, x0);
  s.setUint32(34, y0);
  const out = new Uint8Array(2 + siz.length + h.params.length + data.length + 2);
  out.set([0xff, 0x4f], 0);
  out.set(siz, 2);
  out.set(h.params, 2 + siz.length);
  const at = 2 + siz.length + h.params.length;
  out.set(data, at);
  view(out).setUint16(at + 4, 0); // tile index 0
  out.set([0xff, 0xd9], out.length - 2);
  return out;
}

// ---------------------------------------------------------------- decoder (OpenJPEG, WebAssembly)
type Decoder = {
  getEncodedBuffer(n: number): Uint8Array;
  getDecodedBuffer(): Uint8Array;
  getFrameInfo(): { width: number; height: number; bitsPerSample: number; componentCount: number };
  decode(): void;
  delete(): void;
};
type Codec = { J2KDecoder: new () => Decoder };
let codec: Promise<Codec> | null = null;

function getCodec(): Promise<Codec> {
  codec ??= (async () => {
    const factory = (await import("@cornerstonejs/codec-openjpeg/decodewasmjs")).default as (
      o: object,
    ) => Promise<Codec>;
    // passed in explicitly: the package looks for it next to its own file, which bundling moves
    const wasmBinary = await readFile(
      path.join(
        /* turbopackIgnore: true */ process.cwd(),
        "node_modules/@cornerstonejs/codec-openjpeg/dist/openjpegwasm_decode.wasm",
      ),
    );
    return factory({ wasmBinary, print: () => {}, printErr: () => {} });
  })();
  codec.catch(() => (codec = null));
  return codec;
}

export type Raster = { data: Uint16Array; width: number; height: number };

export async function decodeCodestream(bytes: Uint8Array): Promise<Raster> {
  const { J2KDecoder } = await getCodec();
  const d = new J2KDecoder();
  try {
    d.getEncodedBuffer(bytes.length).set(bytes);
    d.decode();
    const { width, height, bitsPerSample, componentCount } = d.getFrameInfo();
    const raw = d.getDecodedBuffer();
    if (componentCount !== 1 || raw.length === 0) throw new Error("JPEG 2000 decoding failed");
    const n = width * height;
    const data =
      bitsPerSample <= 8
        ? Uint16Array.from(raw.subarray(0, n))
        : new Uint16Array(raw.slice().buffer, 0, n);
    return { data, width, height };
  } finally {
    d.delete();
  }
}

// ---------------------------------------------------------------- windowed read
export type Window = { x0: number; y0: number; width: number; height: number };
const HEADER_BYTES = 16_384;

const PART = 1_000_000;

/** Range reader that splits long reads over parallel requests and reuses bytes it already has. */
function chunkReader(url: string): ReadRange {
  const chunks: { start: number; bytes: Uint8Array }[] = [];
  return async (a, b) => {
    const c = chunks.find((k) => k.start <= a && k.start + k.bytes.length >= b);
    if (c) return c.bytes.subarray(a - c.start, b - c.start);
    const n = Math.ceil((b - a) / PART);
    const step = Math.ceil((b - a) / n);
    const parts = await Promise.all(
      Array.from({ length: n }, (_, i) =>
        fetchRange(url, a + i * step, Math.min(b, a + (i + 1) * step)),
      ),
    );
    const bytes = new Uint8Array(b - a);
    parts.forEach((p, i) => bytes.set(p.bytes, i * step));
    chunks.push({ start: a, bytes });
    return bytes;
  };
}

const positions = new Map<string, number>();

function remember(key: string, part: TilePart, h: Jp2Header, size: number) {
  if (positions.size > 5000) positions.clear();
  positions.set(key, (part.offset - h.dataStart) / (size - h.dataStart));
}

/**
 * Reads the pixel window chosen by `choose`, which gets the text of the file's metadata boxes (GML
 * georeferencing). Pixels outside the image are 0 (the Sentinel-2 nodata value).
 */
export async function readJp2Window(
  url: string,
  choose: (metadata: string) => Window,
  /** files with the same key (tile, orbit, band) have their tiles in about the same relative places */
  similar = url,
): Promise<Raster & Window> {
  const { bytes, size } = await fetchRange(url, 0, HEADER_BYTES);
  if (!size) throw new UpstreamError("image size missing from the archive's answer");
  const h = parseHeader(bytes);
  const w = choose(new TextDecoder("latin1").decode(bytes.subarray(0, h.dataStart)));
  const out = new Uint16Array(w.width * w.height);
  const c0 = Math.max(0, Math.floor(w.x0 / h.tileW));
  const c1 = Math.min(h.cols - 1, Math.floor((w.x0 + w.width - 1) / h.tileW));
  const r0 = Math.max(0, Math.floor(w.y0 / h.tileH));
  const r1 = Math.min(h.rows - 1, Math.floor((w.y0 + w.height - 1) / h.tileH));
  const jobs: Promise<void>[] = [];
  const read = chunkReader(url);
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++)
      jobs.push(
        (async () => {
          const index = r * h.cols + c;
          const part = h.lengths
            ? {
                index,
                offset: h.dataStart + h.lengths.slice(0, index).reduce((a, b) => a + b, 0),
                length: h.lengths[index],
              }
            : await locateTile(h, size, index, read, positions.get(`${similar}|${index}`));
          if (!h.lengths) remember(`${similar}|${index}`, part, h, size);
          const data = await read(part.offset, part.offset + part.length);
          if (data[0] !== 0xff || data[1] !== 0x90 || view(data).getUint16(4) !== index)
            throw new Error("JPEG 2000 tile index does not match the file");
          const t = await decodeCodestream(singleTileCodestream(h, part, data));
          const tx = c * h.tileW;
          const ty = r * h.tileH;
          const xa = Math.max(w.x0, tx);
          const xb = Math.min(w.x0 + w.width, tx + t.width);
          for (let y = Math.max(w.y0, ty); y < Math.min(w.y0 + w.height, ty + t.height); y++) {
            const src = (y - ty) * t.width;
            out.set(
              t.data.subarray(src + xa - tx, src + xb - tx),
              (y - w.y0) * w.width + xa - w.x0,
            );
          }
        })(),
      );
  await Promise.all(jobs);
  return { ...w, data: out };
}
