/**
 * Geometry helpers: the 200×200 px, 10 m, local-UTM analysis grid used by MARS-S2L, and
 * conversions between pixel, UTM and lon/lat (proj4).
 */
import proj4 from "proj4";

import { TILE } from "@/lib/model/preprocess";

export const PIXEL_M = 10;

/** GDAL-style affine transform [a, b, c, d, e, f]: x = a*col + b*row + c ; y = d*col + e*row + f */
export type Affine = [number, number, number, number, number, number];

export type Grid = {
  /** e.g. "EPSG:32639" */
  crs: string;
  transform: Affine;
  width: number;
  height: number;
};

export function utmEpsg(lon: number, lat: number): string {
  const zone = Math.min(60, Math.floor((lon + 180) / 6) + 1);
  return `EPSG:${lat >= 0 ? 32600 + zone : 32700 + zone}`;
}

function projDef(crs: string): string {
  const code = Number(crs.split(":")[1]);
  if (code >= 32601 && code <= 32660)
    return `+proj=utm +zone=${code - 32600} +datum=WGS84 +units=m +no_defs`;
  if (code >= 32701 && code <= 32760)
    return `+proj=utm +zone=${code - 32700} +south +datum=WGS84 +units=m +no_defs`;
  throw new Error(`Unsupported CRS ${crs} (only UTM WGS84 zones)`);
}

const converters = new Map<string, proj4.Converter>();
function conv(crs: string): proj4.Converter {
  let c = converters.get(crs);
  if (!c) {
    c = proj4("EPSG:4326", projDef(crs));
    converters.set(crs, c);
  }
  return c;
}

export const lonLatToUtm = (crs: string, lon: number, lat: number) =>
  conv(crs).forward([lon, lat]) as [number, number];
export const utmToLonLat = (crs: string, x: number, y: number) =>
  conv(crs).inverse([x, y]) as [number, number];

/**
 * Analysis grid centred on (lon, lat): 200×200 px at 10 m in the local UTM zone, with the
 * origin snapped to a multiple of 20 m so the 20 m Sentinel-2 bands (B11, B12) align with it.
 */
export function gridForSite(lon: number, lat: number, size = TILE): Grid {
  const crs = utmEpsg(lon, lat);
  const [x, y] = lonLatToUtm(crs, lon, lat);
  const half = (size * PIXEL_M) / 2;
  const x0 = Math.round((x - half) / 20) * 20;
  const y0 = Math.round((y + half) / 20) * 20;
  return { crs, transform: [PIXEL_M, 0, x0, 0, -PIXEL_M, y0], width: size, height: size };
}

/** Pixel (col, row) — can be fractional; pixel centres are at +0.5 — to lon/lat. */
export function pixelToLonLat(grid: Grid, col: number, row: number): [number, number] {
  const [a, b, c, d, e, f] = grid.transform;
  return utmToLonLat(grid.crs, a * col + b * row + c, d * col + e * row + f);
}

export function lonLatToPixel(grid: Grid, lon: number, lat: number): [number, number] {
  const [a, , c, , e, f] = grid.transform; // north-up grids only
  const [x, y] = lonLatToUtm(grid.crs, lon, lat);
  return [(x - c) / a, (y - f) / e];
}

/** Corners for a MapLibre image source: top-left, top-right, bottom-right, bottom-left. */
export function gridCorners(
  grid: Grid,
): [[number, number], [number, number], [number, number], [number, number]] {
  return [
    pixelToLonLat(grid, 0, 0),
    pixelToLonLat(grid, grid.width, 0),
    pixelToLonLat(grid, grid.width, grid.height),
    pixelToLonLat(grid, 0, grid.height),
  ];
}

export function pixelAreaM2(grid: Grid): number {
  return Math.abs(grid.transform[0] * grid.transform[4]);
}

/** Great-circle distance in metres. */
export function haversineM(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const R = 6371008.8;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Offset a lon/lat by (east, north) metres (small distances). */
export function offsetLonLat(
  lon: number,
  lat: number,
  eastM: number,
  northM: number,
): [number, number] {
  const dLat = northM / 111320;
  const dLon = eastM / (111320 * Math.cos((lat * Math.PI) / 180));
  return [lon + dLon, lat + dLat];
}
