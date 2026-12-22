/**
 * Exact TypeScript port of marss2l's MARSS2LModel.tensor_to_predict + mbmp_torch.to_mbmp
 * for the MARS-S2L model. See docs/model-io.md §2–3.
 *
 * All intermediate arrays are Float32Array so every operation rounds to float32 like PyTorch/NumPy.
 */

export const MODEL_BANDS = ["B02", "B03", "B04", "B08", "B11", "B12"] as const;
export const N_BANDS = MODEL_BANDS.length; // 6
export const TILE = 200;
export const IN_CHANNELS = 2 * N_BANDS + 2 + 1 + 1; // 16
const REFLECTANCE_SCALE = 5000; // tensor /= 5000  (norm_data=False)
const WIND_SCALE = 8; // norm_wind=True
const B11 = 4;
const B12 = 5;

export type ModelInputs = {
  /** Target image, band-sequential (6 × H × W), L1C DN (TOA reflectance × 10000), bands MODEL_BANDS. */
  target: ArrayLike<number>;
  /** Reference image on the SAME grid, same layout. */
  background: ArrayLike<number>;
  /** 1 = clear/valid, 0 = cloud/invalid. Length H × W. */
  validmask: ArrayLike<number>;
  /** 10 m wind (u, v) in m/s. */
  windUV: [number, number];
  height?: number;
  width?: number;
};

/**
 * Builds the (16, H, W) model input:
 * [MBMP, target/5000 ×6, background/5000 ×6, u/8, v/8, 1 − validmask]
 */
export function buildModelInput(inp: ModelInputs): Float32Array {
  const H = inp.height ?? TILE;
  const W = inp.width ?? TILE;
  const P = H * W;
  if (inp.target.length !== N_BANDS * P || inp.background.length !== N_BANDS * P) {
    throw new Error(`Expected ${N_BANDS}×${H}×${W} band arrays`);
  }
  if (inp.validmask.length !== P) throw new Error("validmask has the wrong size");

  const out = new Float32Array(IN_CHANNELS * P);
  // channels 1..6 target, 7..12 background (scaled). Float32Array assignment rounds to f32.
  for (let b = 0; b < N_BANDS; b++) {
    const t = out.subarray((1 + b) * P, (2 + b) * P);
    const r = out.subarray((1 + N_BANDS + b) * P, (2 + N_BANDS + b) * P);
    for (let i = 0; i < P; i++) {
      t[i] = inp.target[b * P + i] / REFLECTANCE_SCALE;
      r[i] = inp.background[b * P + i] / REFLECTANCE_SCALE;
    }
  }
  // wind: float32(wind) / 8
  const u = Math.fround(Math.fround(inp.windUV[0]) / WIND_SCALE);
  const v = Math.fround(Math.fround(inp.windUV[1]) / WIND_SCALE);
  out.subarray((1 + 2 * N_BANDS) * P, (2 + 2 * N_BANDS) * P).fill(u);
  out.subarray((2 + 2 * N_BANDS) * P, (3 + 2 * N_BANDS) * P).fill(v);
  // cloud mask = 1 - validmask
  const cm = out.subarray((3 + 2 * N_BANDS) * P, (4 + 2 * N_BANDS) * P);
  for (let i = 0; i < P; i++) cm[i] = inp.validmask[i] ? 0 : 1;

  // channel 0: MBMP from the scaled channels
  const ch = (c: number) => out.subarray(c * P, (c + 1) * P);
  const mbmp = mbmpRatio(ch(1 + B11), ch(1 + B12), ch(1 + N_BANDS + B11), ch(1 + N_BANDS + B12));
  out.set(mbmp, 0);
  return out;
}

/** Normalised B12/B11 ratio as in to_mbmp: 1 where b11 == 0, else (b12/b11)/median, clamped [0,10]. */
export function normalisedRatio(b11: Float32Array, b12: Float32Array): Float32Array {
  const n = b11.length;
  const ratio = new Float32Array(n).fill(1);
  const vals: number[] = [];
  for (let i = 0; i < n; i++) {
    if (b11[i] !== 0) {
      ratio[i] = b12[i] / b11[i];
      vals.push(ratio[i]);
    }
  }
  if (vals.length > 0) {
    const med = Math.fround(torchMedian(Float32Array.from(vals)));
    for (let i = 0; i < n; i++) if (b11[i] !== 0) ratio[i] = ratio[i] / med;
  }
  for (let i = 0; i < n; i++) ratio[i] = clamp(ratio[i], 0, 10);
  return ratio;
}

/**
 * MBMP (Irakulis-Loitxate et al. 2022) exactly as mbmp_torch.to_mbmp:
 * ratio_target / ratio_reference; NaN/±Inf → 0; |x| > 10 → 10.
 * ≈ 1 where nothing changed, < 1 where methane absorbs in B12.
 */
export function mbmpRatio(
  b11: Float32Array,
  b12: Float32Array,
  b11Ref: Float32Array,
  b12Ref: Float32Array,
): Float32Array {
  const r = normalisedRatio(b11, b12);
  const rp = normalisedRatio(b11Ref, b12Ref);
  const out = new Float32Array(r.length);
  for (let i = 0; i < r.length; i++) {
    let m = r[i] / rp[i];
    if (!Number.isFinite(m)) m = 0; // FILL_VALUE_RATIO_IL
    if (Math.abs(m) > 10) m = 10;
    out[i] = m;
  }
  return out;
}

/** torch.median: for an even count it returns the LOWER of the two middle values (no averaging). */
export function torchMedian(values: Float32Array): number {
  const s = Float32Array.from(values).sort();
  return s[(s.length - 1) >> 1];
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}
