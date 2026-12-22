/**
 * Connected-component post-processing, ported from marss2l/mars_sentinel2/plume_detection.py.
 * 8-connectivity (skimage.measure.label(connectivity=2)).
 */

/** Labels 8-connected foreground pixels. Returns labels (0 = background) and component sizes (index = label). */
export function label8(
  binary: Uint8Array,
  H: number,
  W: number,
): { labels: Int32Array; sizes: number[] } {
  const labels = new Int32Array(H * W);
  const sizes: number[] = [0];
  const stack = new Int32Array(H * W);
  let next = 1;
  for (let start = 0; start < H * W; start++) {
    if (!binary[start] || labels[start]) continue;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = next;
    let size = 0;
    while (sp > 0) {
      const p = stack[--sp];
      size++;
      const r = (p / W) | 0;
      const c = p - r * W;
      for (let dr = -1; dr <= 1; dr++) {
        const rr = r + dr;
        if (rr < 0 || rr >= H) continue;
        for (let dc = -1; dc <= 1; dc++) {
          const cc = c + dc;
          if ((dr === 0 && dc === 0) || cc < 0 || cc >= W) continue;
          const q = rr * W + cc;
          if (binary[q] && !labels[q]) {
            labels[q] = next;
            stack[sp++] = q;
          }
        }
      }
    }
    sizes.push(size);
    next++;
  }
  return { labels, sizes };
}

/** binary_connected_prediction: (prob > threshold), drop components with < minPixels pixels. */
export function binaryConnectedPrediction(
  prob: ArrayLike<number>,
  H: number,
  W: number,
  threshold: number,
  minPixels: number,
): Uint8Array {
  const bin = new Uint8Array(H * W);
  for (let i = 0; i < H * W; i++) bin[i] = prob[i] > threshold ? 1 : 0;
  const { labels, sizes } = label8(bin, H, W);
  const out = new Uint8Array(H * W);
  for (let i = 0; i < H * W; i++) out[i] = labels[i] && sizes[labels[i]] >= minPixels ? 1 : 0;
  return out;
}

/**
 * threshold_cutoff_connected_components: binary search (tol 1e-3) for the largest threshold such that
 * the pixels in components of ≥ minPixels still total ≥ minPixels. Used as the scene-level score.
 */
export function sceneScore(
  prob: ArrayLike<number>,
  H: number,
  W: number,
  minPixels: number,
  tol = 1e-3,
): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < H * W; i++) {
    if (prob[i] < lo) lo = prob[i];
    if (prob[i] > hi) hi = prob[i];
  }
  let t = (lo + hi) / 2;
  while (hi - lo > tol) {
    const mask = binaryConnectedPrediction(prob, H, W, t, minPixels);
    let n = 0;
    for (let i = 0; i < mask.length; i++) n += mask[i];
    if (n >= minPixels) lo = t;
    else hi = t;
    t = (lo + hi) / 2;
  }
  return t;
}
