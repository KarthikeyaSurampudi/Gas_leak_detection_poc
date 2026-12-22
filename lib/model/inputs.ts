/**
 * Raw model inputs of a demo scene, as shipped in public/demo/<slug>/inputs/<sceneId>.bin (gzip).
 * This is what the network is fed (before buildModelInput): 12 Sentinel-2 bands, clear-pixel mask and
 * wind, stored without loss, so running the model on it must reproduce the precomputed result.
 *
 * Layout (little endian): magic "MIv1", u32 width, u32 height, f64 wind u, f64 wind v, then for each of
 * the 12 bands (target ×6, background ×6) the row-wise differences mod 2^16 as a plane of low bytes
 * followed by a plane of high bytes (compresses far better than plain u16), then valid (u8).
 */
import { N_BANDS, type ModelInputs } from "./preprocess";

const MAGIC = 0x3176494d; // "MIv1"
const HEADER = 12 + 16;
const BANDS = 2 * N_BANDS;

export type StoredInputs = ModelInputs & {
  target: Uint16Array;
  background: Uint16Array;
  validmask: Uint8Array;
  width: number;
  height: number;
};

export function encodeInputs(inp: StoredInputs): Uint8Array {
  const { width: W, height: H } = inp;
  const P = W * H;
  if (
    inp.target.length !== N_BANDS * P ||
    inp.background.length !== N_BANDS * P ||
    inp.validmask.length !== P
  ) {
    throw new Error("Model inputs do not match the stated size");
  }
  const out = new Uint8Array(HEADER + BANDS * 2 * P + P);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, W, true);
  dv.setUint32(8, H, true);
  dv.setFloat64(12, inp.windUV[0], true);
  dv.setFloat64(20, inp.windUV[1], true);
  let o = HEADER;
  for (const src of [inp.target, inp.background]) {
    for (let b = 0; b < N_BANDS; b++) {
      for (let i = 0; i < P; i++) {
        const left = i % W === 0 ? 0 : src[b * P + i - 1];
        const diff = (src[b * P + i] - left) & 0xffff;
        out[o + i] = diff & 0xff;
        out[o + P + i] = diff >> 8;
      }
      o += 2 * P;
    }
  }
  out.set(inp.validmask, o);
  return out;
}

export function decodeInputs(buf: ArrayBuffer): StoredInputs {
  const dv = new DataView(buf);
  if (buf.byteLength < HEADER || dv.getUint32(0, true) !== MAGIC) {
    throw new Error("Not a model input file");
  }
  const width = dv.getUint32(4, true);
  const height = dv.getUint32(8, true);
  const P = width * height;
  if (buf.byteLength !== HEADER + BANDS * 2 * P + P) throw new Error("Truncated model input file");
  const bytes = new Uint8Array(buf);
  const target = new Uint16Array(N_BANDS * P);
  const background = new Uint16Array(N_BANDS * P);
  let o = HEADER;
  for (const dst of [target, background]) {
    for (let b = 0; b < N_BANDS; b++) {
      for (let i = 0; i < P; i++) {
        const left = i % width === 0 ? 0 : dst[b * P + i - 1];
        dst[b * P + i] = left + (bytes[o + i] | (bytes[o + P + i] << 8)); // wraps mod 2^16
      }
      o += 2 * P;
    }
  }
  return {
    target,
    background,
    validmask: bytes.slice(o, o + P),
    windUV: [dv.getFloat64(12, true), dv.getFloat64(20, true)],
    width,
    height,
  };
}

/** Why a scene was chosen for the live demo: model/app verdict against the IMEO expert label. */
export type InputKind = "strong" | "weak" | "none" | "miss" | "gated" | "false-alarm";

export type InputsManifest = {
  modelVersion: string;
  sites: Record<string, { sceneId: string; kind: InputKind; bytes: number }[]>;
};

/** The stored map is rounded to 1/255, so up to half a step (0.00196) is rounding, not disagreement. */
export const STORED_ROUNDING = 0.5 / 255;
/** Half a storage step plus 0.0005 for float32 differences (CPU backends). */
export const MATCH_TOLERANCE = STORED_ROUNDING + 5e-4;
/** GPUs round differently; 0.01 in probability is still the same picture and verdict. */
export const GPU_TOLERANCE = 0.01;

/** Compares a live probability map with the stored one (probability × 255 as u8). */
export function compareWithStored(
  live: ArrayLike<number>,
  stored: Uint8Array,
): { maxDiff: number; identical: number; matches: boolean } {
  if (live.length !== stored.length) throw new Error("Probability maps differ in size");
  let maxDiff = 0;
  let identical = 0;
  for (let i = 0; i < stored.length; i++) {
    const d = Math.abs(live[i] - stored[i] / 255);
    if (!Number.isFinite(d)) return { maxDiff: Infinity, identical, matches: false };
    if (d > maxDiff) maxDiff = d;
    if (Math.round(live[i] * 255) === stored[i]) identical++;
  }
  return { maxDiff, identical, matches: maxDiff <= MATCH_TOLERANCE };
}

/** A strong-plume demo scene with a known answer; used to check that a GPU computes correctly. */
export const SELF_TEST = "/demo/yemen-y-1";
export const SELF_TEST_SCENE = "S2B_MSIL1C_20240312T071659_N0510_R006_T38PNC_20240312T091914";
