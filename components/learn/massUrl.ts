/** ΔXCH4 (ppb) inside a mask → PNG data URL, one hue from light (little) to dark (much). */
export const MASS_STOPS: [number, number, number][] = [
  [253, 224, 221],
  [247, 104, 161],
  [122, 1, 119],
];
/** ppb shown at full colour; larger values are clipped */
export const MASS_MAX_PPB = 1_500;

export function massUrl(dx: Float32Array, mask: Uint8Array, W: number, H: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    if (!mask[i]) continue;
    const t = Math.min(1, Math.max(0, dx[i] / MASS_MAX_PPB)) * (MASS_STOPS.length - 1);
    const k = Math.min(MASS_STOPS.length - 2, Math.floor(t));
    for (let c = 0; c < 3; c++)
      img.data[4 * i + c] = MASS_STOPS[k][c] + (t - k) * (MASS_STOPS[k + 1][c] - MASS_STOPS[k][c]);
    img.data[4 * i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL("image/png");
}
