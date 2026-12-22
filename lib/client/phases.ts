/**
 * Test-time augmentation over the pixel grid. MARS-S2L reacts strongly to where the 10 m grid starts
 * relative to Sentinel-2's 20 m SWIR pixels: moving the window by one pixel can make a clear plume vanish
 * (docs/model-io.md §9). A new location has no "right" start, so we look at all four and combine them.
 */
import { IN_CHANNELS, TILE } from "@/lib/model/preprocess";

/** One-pixel window shifts (columns, rows) covering every position within a 20 m pixel. */
export const PHASES: [dx: number, dy: number][] = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
];

/** Moves every channel by (dx, dy) pixels: out(x, y) = in(x + dx, y + dy), repeating the far edge. */
export function shiftChannels(
  src: Float32Array,
  dx: number,
  dy: number,
  channels = IN_CHANNELS,
  size = TILE,
): Float32Array {
  const out = new Float32Array(src.length);
  const at = (i: number) => Math.min(size - 1, Math.max(0, i));
  for (let c = 0; c < channels; c++)
    for (let y = 0; y < size; y++) {
      const from = (c * size + at(y + dy)) * size;
      const to = (c * size + y) * size;
      for (let x = 0; x < size; x++) out[to + x] = src[from + at(x + dx)];
    }
  return out;
}

/** Runs `run` (model input → probability) at each phase and returns the results on the original grid. */
export async function runPhases(
  input: Float32Array,
  run: (shifted: Float32Array) => Promise<Float32Array>,
): Promise<Float32Array[]> {
  const out: Float32Array[] = [];
  for (const [dx, dy] of PHASES) {
    if (!dx && !dy) out.push(await run(input));
    else out.push(shiftChannels(await run(shiftChannels(input, dx, dy)), -dx, -dy, 1));
  }
  return out;
}

export function combine(ps: Float32Array[], how: "mean" | "max", valid: Uint8Array): Float32Array {
  const out = new Float32Array(ps[0].length);
  for (let i = 0; i < out.length; i++) {
    if (!valid[i]) continue;
    let v = 0;
    for (const p of ps) v = how === "max" ? Math.max(v, p[i]) : v + p[i] / ps.length;
    out[i] = v;
  }
  return out;
}
