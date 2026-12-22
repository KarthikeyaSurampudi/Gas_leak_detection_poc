/**
 * RGB preview with a 1–99 percentile contrast stretch, for pages that show a single scene large.
 * The stored previews use one fixed stretch for all sites, which leaves bright deserts washed out.
 */
const cache = new WeakMap<Uint8Array, string>();

export function stretchUrl(rgb: Uint8Array, W: number, H: number): string {
  const hit = cache.get(rgb);
  if (hit) return hit;
  // Stretch brightness only and keep each pixel's own hue, so sand stays sand-coloured.
  const P = W * H;
  const lum = new Uint8Array(P);
  const hist = new Uint32Array(256);
  for (let i = 0; i < P; i++) {
    lum[i] = 0.3 * rgb[3 * i] + 0.59 * rgb[3 * i + 1] + 0.11 * rgb[3 * i + 2];
    hist[lum[i]]++;
  }
  const at = (q: number) => {
    let n = 0;
    for (let v = 0; v < 256; v++) if ((n += hist[v]) >= q * P) return v;
    return 255;
  };
  const lo = at(0.01);
  const k = 165 / Math.max(1, at(0.99) - lo);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(W, H);
  for (let i = 0; i < P; i++) {
    const gain = Math.max(0, 55 + (lum[i] - lo) * k) / Math.max(1, lum[i]);
    for (let c = 0; c < 3; c++) img.data[4 * i + c] = rgb[3 * i + c] * gain;
    img.data[4 * i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL("image/png");
  cache.set(rgb, url);
  return url;
}
