/** Binary mask → GeoJSON MultiPolygon (one rectangle per horizontal run of plume pixels). */
import type * as GeoJSON from "geojson";

import { pixelToLonLat, type Grid } from "@/lib/geo";

export function maskToGeoJSON(
  mask: Uint8Array,
  grid: Grid,
  properties: Record<string, unknown> = {},
): GeoJSON.FeatureCollection {
  const { width: W, height: H } = grid;
  const polys: GeoJSON.Position[][][] = [];
  for (let r = 0; r < H; r++) {
    let c = 0;
    while (c < W) {
      if (!mask[r * W + c]) {
        c++;
        continue;
      }
      const c0 = c;
      while (c < W && mask[r * W + c]) c++;
      const ring = [
        pixelToLonLat(grid, c0, r),
        pixelToLonLat(grid, c, r),
        pixelToLonLat(grid, c, r + 1),
        pixelToLonLat(grid, c0, r + 1),
        pixelToLonLat(grid, c0, r),
      ].map(([x, y]) => [round6(x), round6(y)]);
      polys.push([ring]);
    }
  }
  return {
    type: "FeatureCollection",
    features: polys.length
      ? [{ type: "Feature", properties, geometry: { type: "MultiPolygon", coordinates: polys } }]
      : [],
  };
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;
