/**
 * MBMP ratio (Irakulis-Loitxate et al. 2022) as used for the ΔXCH4 retrieval:
 * marss2l mixing_ratio_methane.ratio_IL / ratio_bands. See docs/model-io.md §3.
 *
 *   r      = clip(B12/B11, 0, 10), normalised by its MEAN over valid pixels (excluding the plume)
 *   ratio  = r_target / r_reference          (≈ 1 nothing, < 1 methane)
 *   invalid pixels → fill (1 by default, as in the marss2l notebook)
 *
 * Inputs are the raw (un-normalised) B12/B11 ratios stored in the SceneRecord, 0 = invalid.
 */

function normalise(
  raw: Float32Array,
  valid: Uint8Array | null,
  exclude: Uint8Array | null,
): Float32Array {
  const n = raw.length;
  const out = new Float32Array(n);
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    const ok = raw[i] > 0 && Number.isFinite(raw[i]) && (!valid || valid[i]);
    if (ok) {
      const r = Math.min(10, raw[i]);
      out[i] = r;
      if (!exclude || !exclude[i]) {
        sum += r;
        cnt++;
      }
    } else out[i] = 0; // fill_value_ratio = 0
  }
  const mean = cnt > 0 ? sum / cnt : 1;
  for (let i = 0; i < n; i++) if (out[i] !== 0) out[i] /= mean;
  return out;
}

/** ratio_IL: returns the MBMP ratio image (fill value `fill` where either ratio is invalid). */
export function ratioIL(
  ratioTarget: Float32Array,
  ratioRef: Float32Array,
  valid: Uint8Array,
  plumeMask: Uint8Array | null = null,
  fill = 1,
): Float32Array {
  const t = normalise(ratioTarget, valid, plumeMask);
  const r = normalise(ratioRef, null, null);
  const out = new Float32Array(t.length);
  for (let i = 0; i < t.length; i++) {
    out[i] = t[i] === 0 || r[i] === 0 ? fill : Math.min(10, Math.max(0, t[i] / r[i]));
  }
  return out;
}

/** Box mean filter (k×k, odd) that ignores pixels where `valid` is 0. */
export function boxMean(
  img: Float32Array,
  valid: Uint8Array,
  H: number,
  W: number,
  k = 5,
): Float32Array {
  const h = k >> 1;
  const out = new Float32Array(H * W);
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      let s = 0;
      let n = 0;
      for (let dr = -h; dr <= h; dr++) {
        const rr = r + dr;
        if (rr < 0 || rr >= H) continue;
        for (let dc = -h; dc <= h; dc++) {
          const cc = c + dc;
          if (cc < 0 || cc >= W) continue;
          const q = rr * W + cc;
          if (valid[q]) {
            s += img[q];
            n++;
          }
        }
      }
      out[r * W + c] = n ? s / n : 0;
    }
  }
  return out;
}

/**
 * Fallback MBMP detector candidate mask: smoothed (ratio − 1) below −threshold on valid pixels.
 * Returns the candidate mask and the smoothed enhancement (for confidence).
 */
export function mbmpCandidates(
  ratio: Float32Array,
  valid: Uint8Array,
  H: number,
  W: number,
  threshold: number,
): { mask: Uint8Array; smoothed: Float32Array } {
  const d = new Float32Array(ratio.length);
  for (let i = 0; i < d.length; i++) d[i] = valid[i] ? ratio[i] - 1 : 0;
  const smoothed = boxMean(d, valid, H, W, 5);
  const mask = new Uint8Array(d.length);
  for (let i = 0; i < d.length; i++) mask[i] = valid[i] && smoothed[i] < -threshold ? 1 : 0;
  return { mask, smoothed };
}
