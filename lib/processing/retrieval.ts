/**
 * ΔXCH4 [ppb] from the MBMP ratio: port of marss2l
 * TransmittanceCH4InterpolationFromDict.deltach4_from_ratio_transmittance via a dense lookup table
 * (scripts/python/export_retrieval_lut.py → retrievalLut.json), bilinear in (AMF, ratio).
 */
import lut from "./retrievalLut.json";

type Lut = {
  amf: number[];
  ratio: number[];
  table: Record<string, number[][]>;
};
const L = lut as unknown as Lut;

export function airMassFactor(szaDeg: number, vzaDeg: number): number {
  const rad = Math.PI / 180;
  return 1 / Math.cos(vzaDeg * rad) + 1 / Math.cos(szaDeg * rad);
}

function bracket(axis: number[], x: number): [number, number] {
  let lo = 0;
  let hi = axis.length - 1;
  if (x <= axis[0]) return [0, 0];
  if (x >= axis[hi]) return [hi - 1, 1];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (axis[mid] <= x) lo = mid;
    else hi = mid;
  }
  return [lo, (x - axis[lo]) / (axis[lo + 1] - axis[lo])];
}

/** Returns a function ratio → ΔXCH4 for one scene geometry (AMF fixed per scene). */
export function retrievalForScene(
  spacecraft: string,
  sza: number,
  vza: number,
): (ratio: number) => number {
  const table = L.table[spacecraft] ?? L.table.S2A;
  const amf = Math.min(Math.max(airMassFactor(sza, vza), L.amf[0]), L.amf[L.amf.length - 1]);
  const [ia, ta] = bracket(L.amf, amf);
  const ia1 = Math.min(ia + 1, L.amf.length - 1);
  // collapse the AMF dimension once
  const curve = L.ratio.map((_, j) => (1 - ta) * table[ia][j] + ta * table[ia1][j]);
  const rMin = L.ratio[0];
  const rMax = L.ratio[L.ratio.length - 1];
  return (ratio: number) => {
    if (!Number.isFinite(ratio) || ratio === 0) return 0; // invalid → 0 (marss2l)
    const r = Math.min(Math.max(ratio, rMin), rMax); // clip_values_retrieval [0.3, 1.08]
    const [j, t] = bracket(L.ratio, r);
    return (1 - t) * curve[j] + t * curve[Math.min(j + 1, curve.length - 1)];
  };
}

/** ΔXCH4 image [ppb] from an MBMP ratio image. */
export function deltaXch4(
  ratio: Float32Array,
  spacecraft: string,
  sza: number,
  vza: number,
): Float32Array {
  const f = retrievalForScene(spacecraft, sza, vza);
  const out = new Float32Array(ratio.length);
  for (let i = 0; i < ratio.length; i++) out[i] = f(ratio[i]);
  return out;
}

export const RETRIEVAL_CHECKS = (
  lut as unknown as {
    checks: { sat: string; sza: number; vza: number; ratio: number; ppb: number }[];
  }
).checks;
