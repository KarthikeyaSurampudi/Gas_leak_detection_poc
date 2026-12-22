/** Pure helpers for Sentinel-2 product names, tile choice, cloud classes and resampling. */
import { lonLatToUtm, utmToLonLat, type Grid } from "@/lib/geo";
import type { Scene } from "@/lib/types";

export type Product = {
  id: string;
  spacecraft: Scene["spacecraft"];
  /** datatake start, e.g. 20240701T100559: the same for L1C and L2A of one overpass */
  datatake: string;
  /** processing baseline × 100, e.g. 510 for N0510 */
  baseline: number;
  orbit: number;
  /** MGRS tile, e.g. 31SGR */
  tile: string;
  generated: string;
};

const NAME =
  /^(S2[ABC])_MSIL(?:1C|2A)_(\d{8}T\d{6})_N(\d{4})_R(\d{3})_T(\d{2}[A-Z]{3})_(\d{8}T\d{6})$/;

/** Parses a compact (since December 2016) product name, with or without ".SAFE". */
export function parseProduct(name: string): Product | undefined {
  const id = name.replace(/\.SAFE$/, "");
  const m = NAME.exec(id);
  if (!m) return undefined;
  return {
    id,
    spacecraft: m[1] as Product["spacecraft"],
    datatake: m[2],
    baseline: Number(m[3]),
    orbit: Number(m[4]),
    tile: m[5],
    generated: m[6],
  };
}

/** One overpass seen in one MGRS tile. */
export const overpassKey = (p: Product) => `${p.spacecraft}_${p.datatake}`;

/** Reprocessed products coexist with the originals: keep the newest baseline, then newest run. */
export function newest<T extends Pick<Product, "baseline" | "generated">>(
  a: T | undefined,
  b: T,
): T {
  if (!a) return b;
  if (a.baseline !== b.baseline) return b.baseline > a.baseline ? b : a;
  return b.generated > a.generated ? b : a;
}

/**
 * Since baseline 04.00 (January 2022) ESA stores L1C as DN = reflectance × 10000 + 1000
 * (RADIO_ADD_OFFSET = −1000). The raw archive has not removed it; Earth Engine's
 * S2_HARMONIZED, used to train the model, has.
 */
export const radiometricOffset = (baseline: number) => (baseline >= 400 ? -1000 : 0);

/** Width of a Sentinel-2 tile in metres. */
export const TILE_M = 109_800;

/**
 * How well a tile suits a site grid: first the same UTM zone (no reprojection), then the margin between
 * the grid and the tile edge. Neighbouring tiles overlap by about 10 km, so one tile always holds the
 * whole 2 km window and no mosaicking is needed. Negative margin = window sticks out.
 */
export function tileFit(grid: Grid, t: { epsg: number; x: number; y: number }) {
  const crs = `EPSG:${t.epsg}`;
  const [a, , x0, , e, y0] = grid.transform;
  const corners = [
    [x0, y0],
    [x0 + a * grid.width, y0 + e * grid.height],
  ].map(([x, y]) => (crs === grid.crs ? [x, y] : lonLatToUtm(crs, ...utmToLonLat(grid.crs, x, y))));
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const margin = Math.min(
    Math.min(...xs) - t.x,
    t.x + TILE_M - Math.max(...xs),
    t.y - Math.max(...ys),
    Math.min(...ys) - (t.y - TILE_M),
  );
  return { sameZone: crs === grid.crs, margin };
}

export function rankTiles<T extends { epsg: number; x: number; y: number }>(
  grid: Grid,
  tiles: T[],
): T[] {
  const s = (t: T) => {
    const f = tileFit(grid, t);
    return (f.margin >= 0 ? 1e9 : 0) + (f.sameZone ? 1e8 : 0) + f.margin;
  };
  return [...tiles].sort((a, b) => s(b) - s(a));
}

/**
 * Scene classes (SCL) counted as clear: 2 dark/topographic shadow, 4 vegetation, 5 bare soil, 6 water,
 * 7 unclassified. Not clear: 0 no data, 1 saturated, 3 cloud shadow, 8–9 cloud, 10 cirrus, 11 snow/ice
 * (snow is dark in the SWIR bands that carry the methane signal).
 */
const CLEAR = new Set([2, 4, 5, 6, 7]);
export const isClearScl = (c: number) => CLEAR.has(c);

/** Continuous source pixel position (centres at +0.5) of every grid pixel centre. */
export type PixelMap = { col: Float64Array; row: Float64Array };

export function pixelMap(
  grid: Grid,
  src: { epsg: number; x: number; y: number; res: number },
): PixelMap {
  const crs = `EPSG:${src.epsg}`;
  const n = grid.width * grid.height;
  const col = new Float64Array(n);
  const row = new Float64Array(n);
  const [a, , x0, , e, y0] = grid.transform;
  for (let r = 0, i = 0; r < grid.height; r++)
    for (let c = 0; c < grid.width; c++, i++) {
      let x = x0 + a * (c + 0.5);
      let y = y0 + e * (r + 0.5);
      if (crs !== grid.crs) [x, y] = lonLatToUtm(crs, ...utmToLonLat(grid.crs, x, y));
      col[i] = (x - src.x) / src.res;
      row[i] = (src.y - y) / src.res;
    }
  return { col, row };
}

/** Pixel window covering a map, with a margin for bilinear neighbours. */
export function windowOf(m: PixelMap) {
  let [c0, c1, r0, r1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < m.col.length; i++) {
    c0 = Math.min(c0, m.col[i]);
    c1 = Math.max(c1, m.col[i]);
    r0 = Math.min(r0, m.row[i]);
    r1 = Math.max(r1, m.row[i]);
  }
  const x = Math.floor(c0) - 1;
  const y = Math.floor(r0) - 1;
  return { x0: x, y0: y, width: Math.floor(c1) + 2 - x, height: Math.floor(r1) + 2 - y };
}

type Win = { x0: number; y0: number; width: number; height: number; data: ArrayLike<number> };

/** Bilinear sampling. Exact copy when the grids coincide. 0 (no data) if any contributing pixel is 0. */
export function sampleBilinear(m: PixelMap, w: Win, offset = 0): Float32Array {
  const out = new Float32Array(m.col.length);
  for (let i = 0; i < out.length; i++) {
    const c = m.col[i] - 0.5 - w.x0;
    const r = m.row[i] - 0.5 - w.y0;
    const ci = Math.floor(c + 1e-6);
    const ri = Math.floor(r + 1e-6);
    const fc = Math.max(0, c - ci);
    const fr = Math.max(0, r - ri);
    let sum = 0;
    let bad = false;
    for (const [dc, dr, k] of [
      [0, 0, (1 - fc) * (1 - fr)],
      [1, 0, fc * (1 - fr)],
      [0, 1, (1 - fc) * fr],
      [1, 1, fc * fr],
    ]) {
      if (k < 1e-6) continue;
      const x = ci + dc;
      const y = ri + dr;
      const v = x < 0 || y < 0 || x >= w.width || y >= w.height ? 0 : w.data[y * w.width + x];
      if (!v) bad = true;
      sum += k * v;
    }
    out[i] = bad ? 0 : Math.max(0, sum + offset);
  }
  return out;
}

export function sampleNearest(m: PixelMap, w: Win): Float32Array {
  const out = new Float32Array(m.col.length);
  for (let i = 0; i < out.length; i++) {
    const x = Math.floor(m.col[i]) - w.x0;
    const y = Math.floor(m.row[i]) - w.y0;
    out[i] = x < 0 || y < 0 || x >= w.width || y >= w.height ? 0 : w.data[y * w.width + x];
  }
  return out;
}

/** Tile-mean sun and B12 view zenith angles from (the end of) a granule's MTD_TL.xml. */
export function parseAngles(xml: string): { sza?: number; vza?: number } {
  const num = (s: string | undefined) => (s === undefined ? undefined : Number(s));
  const sun = /<Mean_Sun_Angle>\s*<ZENITH_ANGLE[^>]*>([\d.]+)</.exec(xml)?.[1];
  // bandId 12 = B12 (B8A is 8, so B09 is 9 … B12 is 12)
  const view = /<Mean_Viewing_Incidence_Angle bandId="12">\s*<ZENITH_ANGLE[^>]*>([\d.]+)</.exec(
    xml,
  )?.[1];
  return { sza: num(sun), vza: num(view) };
}

/** Tile origin and zone from the GML box at the start of a Sentinel-2 JP2 (gives a pixel centre). */
export function parseGml(
  head: string,
  res: number,
): { epsg: number; x: number; y: number } | undefined {
  const epsg = /EPSG::(\d{5})/.exec(head)?.[1];
  const pos = /<gml:pos>\s*(-?[\d.]+)\s+(-?[\d.]+)\s*<\/gml:pos>/.exec(head);
  if (!epsg || !pos) return undefined;
  return { epsg: Number(epsg), x: Number(pos[1]) - res / 2, y: Number(pos[2]) + res / 2 };
}
