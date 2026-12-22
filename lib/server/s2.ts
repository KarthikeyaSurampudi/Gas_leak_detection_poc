/** Sentinel-2 L1C (COPERNICUS/S2_HARMONIZED) + Cloud Score+ queries for the API routes. */
import "server-only";

import { gridForSite, type Grid } from "@/lib/geo";
import { selectReference } from "@/lib/processing/analytics";
import { CLOUD_SCORE_CLEAR_THRESHOLD } from "@/lib/processing/constants";
import type { Scene } from "@/lib/types";

import { computePixelsGeoTiff, ee, evaluate, initEE, mapTileUrl } from "./ee";

const S2 = "COPERNICUS/S2_HARMONIZED";
const CSP = "GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED";
/** Bands in MARS-S2L order (B02,B03,B04,B08,B11,B12) using EE names, + Cloud Score+ cs_cdf */
export const TILE_BANDS = ["B2", "B3", "B4", "B8", "B11", "B12", "cs_cdf"];

export type SceneInfo = Scene & { orbit?: number; sza: number; vza: number };

const SPACECRAFT: Record<string, Scene["spacecraft"]> = {
  "Sentinel-2A": "S2A",
  "Sentinel-2B": "S2B",
  "Sentinel-2C": "S2C",
};

export async function listScenes(
  lat: number,
  lon: number,
  radiusKm: number,
  from: string,
  to: string,
): Promise<SceneInfo[]> {
  await initEE();
  const point = ee.Geometry.Point([lon, lat]);
  const aoi = point.buffer(radiusKm * 1000);
  const col = ee
    .ImageCollection(S2)
    .filterBounds(point)
    .filterDate(from, to)
    .linkCollection(ee.ImageCollection(CSP), ["cs_cdf"]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const feats = col.map((img: any) => {
    const cloudy = img.select("cs_cdf").lt(CLOUD_SCORE_CLEAR_THRESHOLD);
    const frac = cloudy.reduceRegion({
      reducer: ee.Reducer.mean(),
      geometry: aoi,
      scale: 20,
      maxPixels: 1e8,
    });
    return ee.Feature(null, {
      id: img.get("system:index"),
      t: img.get("system:time_start"),
      spacecraft: img.get("SPACECRAFT_NAME"),
      orbit: img.get("SENSING_ORBIT_NUMBER"),
      sza: img.get("MEAN_SOLAR_ZENITH_ANGLE"),
      vza: img.get("MEAN_INCIDENCE_ZENITH_ANGLE_B12"),
      cloud: frac.get("cs_cdf"),
    });
  });
  const fc = await evaluate<{ features: { properties: Record<string, unknown> }[] }>(
    ee.FeatureCollection(feats),
  );
  const byDate = new Map<string, SceneInfo>();
  for (const { properties: p } of fc.features) {
    const datetime = new Date(p.t as number).toISOString();
    const s: SceneInfo = {
      id: p.id as string,
      datetime,
      cloudPct: p.cloud == null ? 100 : Math.round((p.cloud as number) * 1000) / 10,
      spacecraft: SPACECRAFT[p.spacecraft as string] ?? "S2A",
      orbit: p.orbit as number,
      sza: p.sza as number,
      vza: p.vza as number,
    };
    // the same acquisition can appear in two overlapping MGRS tiles: keep the clearest
    const key = datetime.slice(0, 16);
    const prev = byDate.get(key);
    if (!prev || s.cloudPct < prev.cloudPct) byDate.set(key, s);
  }
  return [...byDate.values()].sort((a, b) => a.datetime.localeCompare(b.datetime));
}

/** Best reference for a scene: clear (≤ 10 % AOI cloud), ±60 days, same orbit preferred. */
export async function findReference(
  sceneId: string,
  lat: number,
  lon: number,
): Promise<SceneInfo | undefined> {
  await initEE();
  const t = await evaluate<number>(ee.Image(`${S2}/${sceneId}`).get("system:time_start"));
  const d = (days: number) => new Date(t + days * 86_400_000).toISOString().slice(0, 10);
  const scenes = await listScenes(lat, lon, 1, d(-60), d(61));
  const target = scenes.find((s) => s.id === sceneId);
  if (!target) return undefined;
  return selectReference(target, scenes);
}

export type TileResult = { tiff: ArrayBuffer; grid: Grid; bands: string[] };

/**
 * 200×200 px 10 m UTM tile centred on the site. 20 m bands are bilinearly resampled from their native
 * grid (approximates georeader.interpolate_20mbands_s2ee; EE's default would be nearest neighbour).
 * Values: L1C DN (reflectance × 10000) as float32, last band Cloud Score+ cs_cdf.
 */
export async function fetchTile(sceneId: string, lat: number, lon: number): Promise<TileResult> {
  await initEE();
  const grid = gridForSite(lon, lat);
  const img = ee.Image(`${S2}/${sceneId}`);
  const b10 = img.select(["B2", "B3", "B4", "B8"]);
  const b20 = img.select(["B11", "B12"]).resample("bilinear");
  const cs = ee.Image(`${CSP}/${sceneId}`).select("cs_cdf");
  const stack = b10.addBands(b20).addBands(cs).toFloat();
  const tiff = await computePixelsGeoTiff(stack, grid, TILE_BANDS);
  return { tiff, grid, bands: TILE_BANDS };
}

export async function sceneProperties(
  sceneId: string,
): Promise<{ sza: number; vza: number; spacecraft: string; datetime: string }> {
  await initEE();
  const img = ee.Image(`${S2}/${sceneId}`);
  const p = await evaluate<Record<string, unknown>>(
    ee.Dictionary({
      sza: img.get("MEAN_SOLAR_ZENITH_ANGLE"),
      vza: img.get("MEAN_INCIDENCE_ZENITH_ANGLE_B12"),
      spacecraft: img.get("SPACECRAFT_NAME"),
      t: img.get("system:time_start"),
    }),
  );
  return {
    sza: p.sza as number,
    vza: p.vza as number,
    spacecraft: SPACECRAFT[p.spacecraft as string] ?? "S2A",
    datetime: new Date(p.t as number).toISOString(),
  };
}

/**
 * MBMP enhancement layer as XYZ tiles: (B12/B11 normalised by its AOI mean)_target ÷ (same)_reference − 1.
 * Same ratio form as marss2l ratio_IL; methane is negative.
 */
export async function mbmpTileUrl(
  targetId: string,
  referenceId: string,
  lat: number,
  lon: number,
): Promise<string> {
  await initEE();
  const aoi = ee.Geometry.Point([lon, lat]).buffer(1500);
  const norm = (id: string) => {
    const img = ee.Image(`${S2}/${id}`);
    const r = img.select("B12").divide(img.select("B11"));
    const mean = r
      .reduceRegion({ reducer: ee.Reducer.mean(), geometry: aoi, scale: 20, maxPixels: 1e8 })
      .get("B12");
    return r.divide(ee.Number(mean));
  };
  const mbmp = norm(targetId).divide(norm(referenceId)).subtract(1).rename("mbmp");
  return mapTileUrl(mbmp, {
    min: -0.06,
    max: 0.02,
    palette: ["#7a0177", "#f768a1", "#fde0dd", "#f7f7f7", "#d9d9d9"],
  });
}

/** ERA5-Land 10 m wind from Earth Engine at the hour of `datetime` (fallback for Open-Meteo). */
export async function era5Wind(
  lat: number,
  lon: number,
  datetime: string,
): Promise<{ u: number; v: number }> {
  await initEE();
  const t = new Date(datetime);
  t.setUTCMinutes(0, 0, 0);
  const img = ee
    .ImageCollection("ECMWF/ERA5_LAND/HOURLY")
    .filterDate(t.toISOString(), new Date(t.getTime() + 3_600_000).toISOString())
    .first()
    .select(["u_component_of_wind_10m", "v_component_of_wind_10m"]);
  const v = await evaluate<Record<string, number>>(
    img.reduceRegion({
      reducer: ee.Reducer.first(),
      geometry: ee.Geometry.Point([lon, lat]),
      scale: 11132,
    }),
  );
  return { u: v.u_component_of_wind_10m, v: v.v_component_of_wind_10m };
}
