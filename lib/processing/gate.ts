/**
 * Plume gate (spec §6.1.3): keep a connected component only if
 *  - it has ≥ minAreaPx pixels,
 *  - it touches a disc of radius sourceRadiusM around the source point,
 *  - its main axis is within ±windToleranceDeg of the wind direction (axis is undirected, so the
 *    comparison is modulo 180°). Compact blobs (elongation < 1.5) and calm wind (< 1 m/s) have no
 *    meaningful axis / direction and pass this test;
 *  - optionally (rejectUpwind, off by default; not in the spec): at least half of it lies downwind
 *    of the source point. Off because on the demo sites it removed more IMEO-confirmed plumes than
 *    extras: see docs/model-io.md §8.
 */
import { label8 } from "./components";
import { downwindBearing } from "./wind";

export type GateParams = {
  minAreaPx: number;
  sourceRadiusM: number;
  windToleranceDeg: number;
  rejectUpwind: boolean;
};

export const DEFAULT_GATE: GateParams = {
  minAreaPx: 100,
  sourceRadiusM: 500,
  windToleranceDeg: 60,
  rejectUpwind: false,
};

export type ComponentInfo = {
  label: number;
  npix: number;
  touchesSource: boolean;
  /** main-axis bearing in [0,180) degrees (north = 0, east = 90), image north-up */
  axisDeg: number;
  elongation: number;
  windAngleDiff: number;
  /** share of the component's pixels on the downwind side of the source point, 0–1 */
  downwindFraction: number;
  passed: boolean;
  reason?: "area" | "source" | "wind" | "upwind";
};

/** Undirected angle difference in [0, 90]. */
export function axisDiff(a: number, b: number): number {
  const d = Math.abs((((a - b) % 180) + 180) % 180);
  return Math.min(d, 180 - d);
}

export function applyGate(
  candidate: Uint8Array,
  H: number,
  W: number,
  pixelM: number,
  sourcePx: [number, number], // (col, row), fractional
  wind: { speed: number; direction: number },
  p: GateParams,
): { mask: Uint8Array; components: ComponentInfo[] } {
  const { labels, sizes } = label8(candidate, H, W);
  const n = sizes.length;
  const sx = new Float64Array(n);
  const sy = new Float64Array(n);
  const sxx = new Float64Array(n);
  const syy = new Float64Array(n);
  const sxy = new Float64Array(n);
  const touches = new Uint8Array(n);
  const downwind = new Uint32Array(n);
  const bearing = (downwindBearing(wind.direction) * Math.PI) / 180;
  const [windX, windY] = [Math.sin(bearing), Math.cos(bearing)]; // x east, y north
  const r2 = (p.sourceRadiusM / pixelM) ** 2;
  for (let row = 0; row < H; row++) {
    for (let col = 0; col < W; col++) {
      const l = labels[row * W + col];
      if (!l) continue;
      // x east, y north
      const x = col + 0.5;
      const y = -(row + 0.5);
      sx[l] += x;
      sy[l] += y;
      sxx[l] += x * x;
      syy[l] += y * y;
      sxy[l] += x * y;
      const dx = col + 0.5 - sourcePx[0];
      const dy = row + 0.5 - sourcePx[1];
      if (dx * dx + dy * dy <= r2) touches[l] = 1;
      if (dx * windX - dy * windY > 0) downwind[l]++; // rows run south
    }
  }
  const windAxis = downwindBearing(wind.direction) % 180;
  const comps: ComponentInfo[] = [];
  const keep = new Uint8Array(n);
  for (let l = 1; l < n; l++) {
    const m = sizes[l];
    const cxx = sxx[l] / m - (sx[l] / m) ** 2;
    const cyy = syy[l] / m - (sy[l] / m) ** 2;
    const cxy = sxy[l] / m - (sx[l] / m) * (sy[l] / m);
    const tr = cxx + cyy;
    const det = cxx * cyy - cxy * cxy;
    const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
    const l1 = tr / 2 + disc;
    const l2 = Math.max(1e-9, tr / 2 - disc);
    const elongation = Math.sqrt(l1 / l2);
    // principal axis angle from x(east) axis, converted to a bearing from north
    const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    const axisDeg = (((90 - (theta * 180) / Math.PI) % 180) + 180) % 180;
    const windAngleDiff = axisDiff(axisDeg, windAxis);
    const downwindFraction = downwind[l] / m;
    let reason: ComponentInfo["reason"];
    if (m < p.minAreaPx) reason = "area";
    else if (!touches[l]) reason = "source";
    else if (elongation >= 1.5 && wind.speed >= 1 && windAngleDiff > p.windToleranceDeg)
      reason = "wind";
    else if (p.rejectUpwind && wind.speed >= 1 && downwindFraction < 0.5) reason = "upwind";
    const passed = !reason;
    if (passed) keep[l] = 1;
    comps.push({
      label: l,
      npix: m,
      touchesSource: !!touches[l],
      axisDeg,
      elongation,
      windAngleDiff,
      downwindFraction,
      passed,
      reason,
    });
  }
  const mask = new Uint8Array(H * W);
  for (let i = 0; i < mask.length; i++) mask[i] = keep[labels[i]] ? 1 : 0;
  return { mask, components: comps };
}
