/**
 * Sentinel-2 source used by the API routes: Google Earth Engine when a service account is configured,
 * otherwise the public archives (no account needed). Both deliver Level-1C reflectance.
 */
import "server-only";

import type { Grid } from "@/lib/geo";
import type { ImagerySource, Scene } from "@/lib/types";

import { eeConfigured } from "./ee-config";
import * as open from "./opendata";

export const activeSource = (): ImagerySource => (eeConfigured() ? "earth-engine" : "open-data");

/** vza is missing when the source only learns it with the pixels; then use the tile's. */
export type SceneInfo = Scene & { orbit?: number; sza: number; vza?: number };

export async function listScenes(
  ...a: [lat: number, lon: number, radiusKm: number, from: string, to: string]
): Promise<{ scenes: SceneInfo[]; source: ImagerySource }> {
  const source = activeSource();
  const impl = source === "earth-engine" ? await import("./s2") : open;
  return { scenes: await impl.listScenes(...a), source };
}

export async function findReference(
  ...a: [sceneId: string, lat: number, lon: number]
): Promise<SceneInfo | undefined> {
  const impl = activeSource() === "earth-engine" ? await import("./s2") : open;
  return impl.findReference(...a);
}

export type TileAnswer = {
  tiff: ArrayBuffer;
  grid: Grid;
  bands: string[];
  source: ImagerySource;
  sza: number;
  vza: number;
  spacecraft: string;
  datetime: string;
};

export async function fetchTile(sceneId: string, lat: number, lon: number): Promise<TileAnswer> {
  if (activeSource() === "earth-engine") {
    const ee = await import("./s2");
    const [tile, props] = await Promise.all([
      ee.fetchTile(sceneId, lat, lon),
      ee.sceneProperties(sceneId),
    ]);
    return { ...tile, ...props, source: "earth-engine" };
  }
  const { tiff, props, ...tile } = await open.fetchTile(sceneId, lat, lon);
  return { ...tile, ...props, tiff: new Uint8Array(tiff).buffer, source: "open-data" };
}
