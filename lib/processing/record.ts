/**
 * SceneRecord: everything needed to (re)compute a Detection for one scene without refetching or
 * re-running inference ("one cache, many views", spec §14.3). Same structure for live results
 * (IndexedDB) and pre-computed demo sites (public/demo/<site>/scenes/<id>.bin).
 */
import type { Grid } from "@/lib/geo";
import type { ImagerySource, WindSource } from "@/lib/types";

export type SceneMeta = {
  sceneId: string;
  datetime: string;
  spacecraft: string; // S2A | S2B | S2C
  sza: number;
  vza: number;
  cloudPct: number;
  referenceId?: string;
  referenceDatetime?: string;
  wind: { u: number; v: number; speed: number; direction: number; source: WindSource };
  grid: Grid;
  /** source point used for the plume gate */
  site: { lat: number; lon: number };
  /** Set when the scene could not be analysed (then rasters may be absent). */
  excludedReason?: "cloud" | "no-reference";
  /** Fraction of valid (clear) pixels in the tile. */
  validFraction?: number;
  modelVersion: string;
  /** Live scenes only: where the pixels came from. */
  imagerySource?: ImagerySource;
};

export type SceneRasters = {
  /** model probability × 255 (sigmoid(logits) × validmask), row-major */
  prob: Uint8Array;
  /** raw B12/B11 ratio of the target (not normalised), 0 where B11 == 0 */
  ratioTarget: Float32Array;
  /** raw B12/B11 ratio of the reference on the same grid */
  ratioRef: Float32Array;
  /** 1 = clear */
  valid: Uint8Array;
  /** RGB (B04, B03, B02) of target / reference, 8-bit, interleaved RGB */
  rgbTarget: Uint8Array;
  rgbRef: Uint8Array;
};

export type SceneRecord = { meta: SceneMeta; rasters?: SceneRasters };

// ---------- binary (de)serialisation of rasters, used by the demo files ----------
// Layout: magic "SRv1", u32 width, u32 height, then prob(u8) ratioT(u16) ratioR(u16) valid(u8)
// rgbT(u8×3) rgbR(u8×3). Ratios are stored as u16 = round(ratio × RATIO_SCALE).

const MAGIC = 0x31765253; // "SRv1"
export const RATIO_SCALE = 20000; // ratios up to 3.27, resolution 5e-5

export function encodeRasters(r: SceneRasters, width: number, height: number): Uint8Array {
  const P = width * height;
  const size = 12 + P + 2 * P * 2 + P + 6 * P;
  const buf = new ArrayBuffer(size);
  const dv = new DataView(buf);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, width, true);
  dv.setUint32(8, height, true);
  let o = 12;
  new Uint8Array(buf, o, P).set(r.prob);
  o += P;
  for (const arr of [r.ratioTarget, r.ratioRef]) {
    for (let i = 0; i < P; i++) {
      dv.setUint16(o + 2 * i, Math.max(0, Math.min(65535, Math.round(arr[i] * RATIO_SCALE))), true);
    }
    o += 2 * P;
  }
  new Uint8Array(buf, o, P).set(r.valid);
  o += P;
  new Uint8Array(buf, o, 3 * P).set(r.rgbTarget);
  o += 3 * P;
  new Uint8Array(buf, o, 3 * P).set(r.rgbRef);
  return new Uint8Array(buf);
}

export function decodeRasters(bytes: ArrayBuffer): {
  rasters: SceneRasters;
  width: number;
  height: number;
} {
  const dv = new DataView(bytes);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error("Not a scene raster file");
  const width = dv.getUint32(4, true);
  const height = dv.getUint32(8, true);
  const P = width * height;
  let o = 12;
  const prob = new Uint8Array(bytes.slice(o, o + P));
  o += P;
  const ratios: Float32Array[] = [];
  for (let k = 0; k < 2; k++) {
    const a = new Float32Array(P);
    for (let i = 0; i < P; i++) a[i] = dv.getUint16(o + 2 * i, true) / RATIO_SCALE;
    ratios.push(a);
    o += 2 * P;
  }
  const valid = new Uint8Array(bytes.slice(o, o + P));
  o += P;
  const rgbTarget = new Uint8Array(bytes.slice(o, o + 3 * P));
  o += 3 * P;
  const rgbRef = new Uint8Array(bytes.slice(o, o + 3 * P));
  return {
    rasters: { prob, ratioTarget: ratios[0], ratioRef: ratios[1], valid, rgbTarget, rgbRef },
    width,
    height,
  };
}

/** Builds the record rasters from band arrays (6×H×W, MODEL_BANDS order) plus model probability. */
export function rastersFromBands(
  target: ArrayLike<number>,
  background: ArrayLike<number>,
  valid: Uint8Array,
  probability: Float32Array,
  P: number,
): SceneRasters {
  const ratio = (bands: ArrayLike<number>) => {
    const out = new Float32Array(P);
    for (let i = 0; i < P; i++) {
      const b11 = bands[4 * P + i];
      out[i] = b11 !== 0 ? bands[5 * P + i] / b11 : 0;
    }
    return out;
  };
  const rgb = (bands: ArrayLike<number>) => {
    const out = new Uint8Array(3 * P);
    for (let i = 0; i < P; i++) {
      // bands 2,1,0 = B04,B03,B02 ; DN/3000 stretch with gamma for display
      for (let k = 0; k < 3; k++) {
        const v = bands[(2 - k) * P + i] / 3000;
        out[3 * i + k] = Math.round(255 * Math.min(1, Math.max(0, v)) ** (1 / 1.4));
      }
    }
    return out;
  };
  const prob = new Uint8Array(P);
  for (let i = 0; i < P; i++) prob[i] = Math.round(probability[i] * 255);
  return {
    prob,
    ratioTarget: ratio(target),
    ratioRef: ratio(background),
    valid,
    rgbTarget: rgb(target),
    rgbRef: rgb(background),
  };
}
