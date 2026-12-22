/** Rasters → PNG data URLs for map image overlays and the scene viewer (browser only). */

/**
 * PNG encoding is the slow part, and several components render the same arrays (map, scene viewer,
 * Lab), so URLs are memoised per source array (and style variant). Arrays are never mutated.
 */
const urlCache = new WeakMap<object, Map<string, string>>();
function memo(src: object, variant: string, make: () => string): string {
  let m = urlCache.get(src);
  if (!m) urlCache.set(src, (m = new Map()));
  let url = m.get(variant);
  if (url === undefined) m.set(variant, (url = make()));
  return url;
}

function toDataUrl(W: number, H: number, fill: (rgba: Uint8ClampedArray) => void): string {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(W, H);
  fill(img.data);
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL("image/png");
}

export function rgbUrl(rgb: Uint8Array, W: number, H: number): string {
  return memo(rgb, "rgb", () => rgbUrlUncached(rgb, W, H));
}
function rgbUrlUncached(rgb: Uint8Array, W: number, H: number): string {
  return toDataUrl(W, H, (d) => {
    for (let i = 0; i < W * H; i++) {
      d[4 * i] = rgb[3 * i];
      d[4 * i + 1] = rgb[3 * i + 1];
      d[4 * i + 2] = rgb[3 * i + 2];
      d[4 * i + 3] = 255;
    }
  });
}

// Magenta-to-white ramp for methane (negative MBMP); stops are (value, r, g, b)
const RAMP: [number, number, number, number][] = [
  [-0.06, 122, 1, 119],
  [-0.03, 247, 104, 161],
  [-0.01, 253, 224, 221],
  [0, 247, 247, 247],
  [0.02, 200, 200, 200],
];

function ramp(v: number): [number, number, number] {
  if (v <= RAMP[0][0]) return [RAMP[0][1], RAMP[0][2], RAMP[0][3]];
  for (let k = 1; k < RAMP.length; k++) {
    if (v <= RAMP[k][0]) {
      const [a, b] = [RAMP[k - 1], RAMP[k]];
      const t = (v - a[0]) / (b[0] - a[0]);
      return [a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2]), a[3] + t * (b[3] - a[3])];
    }
  }
  const l = RAMP[RAMP.length - 1];
  return [l[1], l[2], l[3]];
}

/** MBMP ratio image shown as (ratio − 1): methane magenta. Invalid (fill = exactly 1 & invalid) → transparent. */
export function mbmpUrl(ratio: Float32Array, valid: Uint8Array, W: number, H: number): string {
  return memo(ratio, "mbmp", () => mbmpUrlUncached(ratio, valid, W, H));
}
function mbmpUrlUncached(ratio: Float32Array, valid: Uint8Array, W: number, H: number): string {
  return toDataUrl(W, H, (d) => {
    for (let i = 0; i < W * H; i++) {
      const [r, g, b] = ramp(ratio[i] - 1);
      d[4 * i] = r;
      d[4 * i + 1] = g;
      d[4 * i + 2] = b;
      d[4 * i + 3] = valid[i] ? 255 : 60;
    }
  });
}

export function maskUrl(
  mask: Uint8Array,
  W: number,
  H: number,
  color: [number, number, number] = [255, 214, 0],
): string {
  return memo(mask, `mask${color.join(",")}`, () =>
    toDataUrl(W, H, (d) => {
      for (let i = 0; i < W * H; i++) {
        if (!mask[i]) continue;
        d[4 * i] = color[0];
        d[4 * i + 1] = color[1];
        d[4 * i + 2] = color[2];
        d[4 * i + 3] = 200;
      }
    }),
  );
}

export function probUrl(prob: Uint8Array, W: number, H: number): string {
  return memo(prob, "prob", () => probUrlUncached(prob, W, H));
}
function probUrlUncached(prob: Uint8Array, W: number, H: number): string {
  return toDataUrl(W, H, (d) => {
    for (let i = 0; i < W * H; i++) {
      const p = prob[i];
      d[4 * i] = 255;
      d[4 * i + 1] = 255 - p;
      d[4 * i + 2] = 0;
      d[4 * i + 3] = p;
    }
  });
}
