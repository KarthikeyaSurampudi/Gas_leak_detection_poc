/**
 * Live processing in the browser: scenes are processed one at a time per worker slot
 * (concurrency 3 by default). Each API call is small and quick; heavy work (inference) runs here.
 */
import { fromArrayBuffer } from "geotiff";
import { get, set } from "idb-keyval";

import type { Grid } from "@/lib/geo";
import { MODEL_VERSION, runModel } from "@/lib/model/infer";
import { buildModelInput, TILE } from "@/lib/model/preprocess";
import { selectReference } from "@/lib/processing/analytics";
import { CLOUD_SCORE_CLEAR_THRESHOLD } from "@/lib/processing/constants";
import { rastersFromBands, type SceneMeta, type SceneRecord } from "@/lib/processing/record";
import type { CatalogPlume, ImagerySource, Scene } from "@/lib/types";

import { combine, runPhases } from "./phases";

/** vza can be missing from the list; the tile's metadata always has it. */
export type LiveScene = Scene & { orbit?: number; sza: number; vza?: number };
export type Site = { lat: number; lon: number };

async function errorText(res: Response): Promise<string> {
  try {
    return ((await res.json()) as { error?: string }).error ?? String(res.status);
  } catch {
    return String(res.status);
  }
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`${url.split("?")[0]}: ${await errorText(res)}`);
  return res.json();
}

const q = (o: Record<string, string | number>) =>
  new URLSearchParams(Object.entries(o).map(([k, v]) => [k, String(v)]));

export function listScenes(site: Site, from: string, to: string, signal?: AbortSignal) {
  return getJson<{ scenes: LiveScene[]; total: number; source: ImagerySource }>(
    `/api/scenes?${q({ lat: site.lat, lon: site.lon, from, to, radiusKm: 1 })}`,
    signal,
  );
}

export function fetchCatalog(site: Site, from: string, to: string, signal?: AbortSignal) {
  return getJson<{ plumes: CatalogPlume[]; errors: string[] }>(
    `/api/catalog?${q({ lat: site.lat, lon: site.lon, from, to, radiusKm: 5 })}`,
    signal,
  );
}

type TileMeta = { grid: Grid; sza?: number; vza?: number; source?: ImagerySource };
type Tile = TileMeta & { bands: Float32Array[] };

async function fetchTile(sceneId: string, site: Site, signal?: AbortSignal): Promise<Tile> {
  const res = await fetch(`/api/tile?${q({ sceneId, lat: site.lat, lon: site.lon })}`, { signal });
  if (!res.ok) throw new Error(`/api/tile: ${await errorText(res)}`);
  const meta = JSON.parse(res.headers.get("X-Tile-Meta") ?? "{}") as TileMeta;
  const tiff = await fromArrayBuffer(await res.arrayBuffer());
  const img = await tiff.getImage();
  const rasters = (await img.readRasters({ interleave: false })) as unknown as Float32Array[];
  return { ...meta, bands: Array.from(rasters) };
}

const cacheKey = (sceneId: string, site: Site) =>
  `scene-4phase|${sceneId}|${site.lat.toFixed(4)},${site.lon.toFixed(4)}|${MODEL_VERSION}`;

let modelQueue: Promise<unknown> = Promise.resolve();

/**
 * Plume probability: mean over the four grid phases (see phases.ts).
 * Scenes are prepared in parallel, but one onnxruntime-web session cannot run twice at the same time
 * ("Session already started" / "Session mismatch"), so scenes take turns here.
 */
function plumeProbability(
  input: Float32Array,
  valid: Uint8Array,
  signal?: AbortSignal,
): Promise<Float32Array> {
  const everywhere = new Uint8Array(valid.length).fill(1); // the mask is applied after combining
  const run = modelQueue.then(async () => {
    const runs = await runPhases(input, async (x) => {
      signal?.throwIfAborted();
      return (await runModel(x, everywhere)).probability;
    });
    return combine(runs, "mean", valid);
  });
  modelQueue = run.catch(() => {});
  return run;
}

/** Full per-scene step: reference choice → tiles + wind → model → SceneRecord (cached in IndexedDB). */
export async function processScene(
  scene: LiveScene,
  all: LiveScene[],
  site: Site,
  signal?: AbortSignal,
): Promise<SceneRecord> {
  const key = cacheKey(scene.id, site);
  const hit = await get<SceneRecord>(key);
  if (hit) return hit;

  let ref = selectReference(scene, all);
  if (!ref) {
    const r = await getJson<{ reference: LiveScene | null }>(
      `/api/reference?${q({ sceneId: scene.id, lat: site.lat, lon: site.lon })}`,
      signal,
    );
    ref = r.reference ?? undefined;
  }
  const baseMeta = {
    sceneId: scene.id,
    datetime: scene.datetime,
    spacecraft: scene.spacecraft,
    sza: scene.sza,
    vza: scene.vza ?? 0,
    cloudPct: scene.cloudPct,
    site,
    modelVersion: MODEL_VERSION,
  };
  const wind = await getJson<{
    u: number;
    v: number;
    speed: number;
    direction: number;
    source: "open-meteo" | "era5-ee";
  }>(`/api/wind?${q({ lat: site.lat, lon: site.lon, datetime: scene.datetime })}`, signal);
  if (!ref) {
    const meta: SceneMeta = {
      ...baseMeta,
      wind,
      grid: { crs: "EPSG:4326", transform: [0, 0, 0, 0, 0, 0], width: 0, height: 0 },
      excludedReason: "no-reference",
    };
    const rec = { meta };
    await set(key, rec);
    return rec;
  }
  const [t, r] = await Promise.all([
    fetchTile(scene.id, site, signal),
    fetchTile(ref.id, site, signal),
  ]);
  const P = TILE * TILE;
  const target = new Float32Array(6 * P);
  const bg = new Float32Array(6 * P);
  for (let b = 0; b < 6; b++) {
    target.set(t.bands[b], b * P);
    bg.set(r.bands[b], b * P);
  }
  // validmask from Cloud Score+ or Sentinel-2 SCL (stand-ins for CloudSEN12, see docs/model-io.md §7)
  const valid = new Uint8Array(P);
  let nValid = 0;
  for (let i = 0; i < P; i++) {
    const cs = t.bands[6][i];
    const ok = cs >= CLOUD_SCORE_CLEAR_THRESHOLD && target[4 * P + i] > 0 ? 1 : 0;
    valid[i] = ok;
    nValid += ok;
  }
  const x = buildModelInput({ target, background: bg, validmask: valid, windUV: [wind.u, wind.v] });
  const probability = await plumeProbability(x, valid, signal);
  const rec: SceneRecord = {
    meta: {
      ...baseMeta,
      sza: t.sza ?? scene.sza,
      vza: t.vza ?? scene.vza ?? 0,
      imagerySource: t.source,
      referenceId: ref.id,
      referenceDatetime: ref.datetime,
      wind,
      grid: t.grid,
      validFraction: nValid / P,
    },
    rasters: rastersFromBands(target, bg, valid, probability, P),
  };
  await set(key, rec);
  return rec;
}

/** Runs processScene over scenes with limited concurrency, reporting each record as it completes. */
export async function runLive(
  scenes: LiveScene[],
  all: LiveScene[],
  site: Site,
  onRecord: (rec: SceneRecord) => void,
  onError: (scene: LiveScene, err: Error) => void,
  opts: { concurrency?: number; signal?: AbortSignal } = {},
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < scenes.length && !opts.signal?.aborted) {
      const s = scenes[next++];
      try {
        onRecord(await processScene(s, all, site, opts.signal));
      } catch (e) {
        if (!opts.signal?.aborted) onError(s, e as Error);
      }
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency ?? 3 }, worker));
}

/** Records for scenes skipped up front because of clouds (no fetch, no inference). */
export function cloudyRecord(scene: LiveScene, site: Site): SceneRecord {
  return {
    meta: {
      sceneId: scene.id,
      datetime: scene.datetime,
      spacecraft: scene.spacecraft,
      sza: scene.sza,
      vza: scene.vza ?? 0,
      cloudPct: scene.cloudPct,
      site,
      wind: { u: 0, v: 0, speed: 0, direction: 0, source: "open-meteo" },
      grid: { crs: "EPSG:4326", transform: [0, 0, 0, 0, 0, 0], width: 0, height: 0 },
      excludedReason: "cloud",
      modelVersion: MODEL_VERSION,
    },
  };
}
