/**
 * Sentinel-2 imagery from public archives that need no account:
 *
 *  - Pixels: Level-1C (top of atmosphere, what MARS-S2L was trained on) from Google Cloud's public
 *    Sentinel-2 dataset, bucket gcp-public-data-sentinel-2, as JPEG 2000 read in windows (jp2.ts).
 *  - Scene search and cloud classes (SCL, from the Level-2A twin of each scene): Element84 Earth Search
 *    STAC and its cloud-optimised GeoTIFFs on the AWS Registry of Open Data.
 *
 * Licence: free and open Copernicus data; credit "Contains modified Copernicus Sentinel data [year]".
 */
import { BaseClient, BaseResponse, fromCustomClient, writeArrayBuffer } from "geotiff";

import { gridForSite, type Grid } from "@/lib/geo";
import { selectReference } from "@/lib/processing/analytics";
import type { Scene } from "@/lib/types";

import { NotFoundError } from "../errors";
import { cachedBytes, cachedJson } from "./cache";
import { readJp2Window } from "./jp2";
import { fetchBytes, fetchJson, UpstreamError } from "./net";
import {
  isClearScl,
  newest,
  overpassKey,
  parseAngles,
  parseGml,
  parseProduct,
  pixelMap,
  radiometricOffset,
  rankTiles,
  sampleBilinear,
  sampleNearest,
  tileFit,
  windowOf,
  type Product,
} from "./products";

const STAC = "https://earth-search.aws.element84.com/v1/search";
const BUCKET = "gcp-public-data-sentinel-2";
const GCS = `https://storage.googleapis.com/${BUCKET}`;
const GCS_LIST = `https://storage.googleapis.com/storage/v1/b/${BUCKET}/o`;
const DAY = 86_400_000;
/** Bump when the meaning of cached results changes. */
const V = "v1";

export const OPEN_TILE_BANDS = ["B02", "B03", "B04", "B08", "B11", "B12", "clear"];
const BANDS: [name: string, res: 10 | 20][] = [
  ["B02", 10],
  ["B03", 10],
  ["B04", 10],
  ["B08", 10],
  ["B11", 20],
  ["B12", 20],
];

/** vza is only known once the scene's pixels are fetched (X-Tile-Meta). */
export type OpenScene = Scene & { orbit: number; sza: number };

// ------------------------------------------------------------------ scene search (STAC)
type Scl = { href: string; epsg: number; x: number; y: number };
type L2A = Product & { datetime: string; sza: number; scl: Scl };
type StacItem = {
  properties: Record<string, string | number | undefined>;
  assets: Record<string, { href: string; "proj:transform"?: number[] } | undefined>;
};
type StacPage = {
  features: StacItem[];
  links?: { rel: string; body?: { next?: string } }[];
};

export function toL2A(it: StacItem): L2A | undefined {
  const p = it.properties;
  const product = parseProduct(String(p["s2:product_uri"] ?? ""));
  const scl = it.assets.scl;
  const t = scl?.["proj:transform"];
  const epsg = Number(p["proj:epsg"]);
  if (!product || !scl?.href.startsWith("https://") || !t || !epsg || !p.datetime) return undefined;
  return {
    ...product,
    datetime: new Date(String(p.datetime)).toISOString(),
    sza: 90 - Number(p["view:sun_elevation"]),
    scl: { href: scl.href, epsg, x: t[2], y: t[5] },
  };
}

async function searchL2A(lat: number, lon: number, from: string, to: string): Promise<L2A[]> {
  const out: L2A[] = [];
  let next: string | undefined;
  for (let page = 0; page < 20; page++) {
    const r = await fetchJson<StacPage>(STAC, {
      timeoutMs: 20_000,
      body: JSON.stringify({
        collections: ["sentinel-2-l2a"],
        intersects: { type: "Point", coordinates: [lon, lat] },
        datetime: `${from}T00:00:00Z/${to}T23:59:59Z`,
        limit: 200,
        ...(next ? { next } : {}),
      }),
    });
    for (const f of r.features) {
      const x = toL2A(f);
      if (x) out.push(x);
    }
    next = r.links?.find((l) => l.rel === "next")?.body?.next;
    if (!next || !r.features.length) break;
  }
  return out;
}

// ------------------------------------------------------------------ L1C products (Google Cloud)
const tilePath = (t: string) => `tiles/${t.slice(0, 2)}/${t[2]}/${t.slice(3)}`;
const compact = (d: string) => d.replaceAll("-", "");

async function listL1C(tile: string, from: string, to: string): Promise<Product[]> {
  const after = new Date(Date.parse(to) + DAY).toISOString().slice(0, 10);
  const perSat = await Promise.all(
    ["S2A", "S2B", "S2C"].map(async (sat) => {
      const base = `${tilePath(tile)}/${sat}_MSIL1C_`;
      const out: Product[] = [];
      let pageToken: string | undefined;
      do {
        const q = new URLSearchParams({
          prefix: base,
          delimiter: "/",
          startOffset: base + compact(from),
          endOffset: base + compact(after),
          fields: "prefixes,nextPageToken",
        });
        if (pageToken) q.set("pageToken", pageToken);
        const r = await fetchJson<{ prefixes?: string[]; nextPageToken?: string }>(
          `${GCS_LIST}?${q}`,
        );
        for (const p of r.prefixes ?? []) {
          const x = parseProduct(p.split("/").at(-2) ?? "");
          if (x) out.push(x);
        }
        pageToken = r.nextPageToken;
      } while (pageToken);
      return out;
    }),
  );
  return perSat.flat();
}

// ------------------------------------------------------------------ cloud classes (COG)
class CogResponse extends BaseResponse {
  constructor(private r: Awaited<ReturnType<typeof fetchBytes>>) {
    super();
  }
  get ok() {
    return true;
  }
  get status() {
    return this.r.status;
  }
  getHeader(name: string) {
    return this.r.headers.get(name) ?? undefined;
  }
  async getData() {
    const b = this.r.bytes;
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  }
}

/** Routes geotiff.js requests through our bounded, retrying fetch. */
class CogClient extends BaseClient {
  async request(o: RequestInit = {}) {
    return new CogResponse(
      await fetchBytes(this.url, { headers: o.headers as Record<string, string> }),
    );
  }
}

async function readScl(scl: Scl, grid: Grid): Promise<Float32Array> {
  const map = pixelMap(grid, { ...scl, res: 20 });
  const w = windowOf(map);
  const img = await (await fromCustomClient(new CogClient(scl.href))).getImage();
  const x0 = Math.max(0, w.x0);
  const y0 = Math.max(0, w.y0);
  const x1 = Math.min(img.getWidth(), w.x0 + w.width);
  const y1 = Math.min(img.getHeight(), w.y0 + w.height);
  if (x1 <= x0 || y1 <= y0) return new Float32Array(grid.width * grid.height);
  const [data] = (await img.readRasters({ window: [x0, y0, x1, y1] })) as unknown as Uint8Array[];
  return sampleNearest(map, { x0, y0, width: x1 - x0, height: y1 - y0, data });
}

// ------------------------------------------------------------------ scene list
/** Scenes over the point between two dates (both inclusive), one per overpass, with cloud % around it. */
export async function listScenes(
  lat: number,
  lon: number,
  radiusKm: number,
  from: string,
  to: string,
): Promise<OpenScene[]> {
  // a range that ended over two weeks ago no longer changes; newer ones get new scenes
  const settled = Date.now() - Date.parse(to) > 14 * DAY;
  return cachedJson(
    `${V}|scenes|${lat.toFixed(5)},${lon.toFixed(5)}|${radiusKm}|${from}|${to}`,
    () => findScenes(lat, lon, radiusKm, from, to),
    { maxAgeMs: settled ? undefined : 3_600_000 },
  );
}

async function findScenes(
  lat: number,
  lon: number,
  radiusKm: number,
  from: string,
  to: string,
): Promise<OpenScene[]> {
  const items = await searchL2A(lat, lon, from, to);
  if (!items.length) return [];
  const site = gridForSite(lon, lat);
  const tiles = new Map(items.map((i) => [i.tile, { tile: i.tile, ...i.scl }]));
  const ranked = rankTiles(site, [...tiles.values()])
    .filter((t, i) => i === 0 || tileFit(site, t).margin >= 0)
    .slice(0, 2);

  // best tile that has both the L1C pixels and the L2A cloud classes of an overpass
  const chosen = new Map<string, { l1c: Product; l2a: L2A }>();
  const l1cLists = await Promise.all(ranked.map((t) => listL1C(t.tile, from, to)));
  ranked.forEach((t, i) => {
    const l1c = new Map<string, Product>();
    for (const p of l1cLists[i]) l1c.set(overpassKey(p), newest(l1c.get(overpassKey(p)), p));
    const l2a = new Map<string, L2A>();
    for (const p of items)
      if (p.tile === t.tile) l2a.set(overpassKey(p), newest(l2a.get(overpassKey(p)), p));
    for (const [k, a] of l2a) {
      const p = l1c.get(k);
      if (p && !chosen.has(k)) chosen.set(k, { l1c: p, l2a: a });
    }
  });

  // 20 m pixels are enough for a percentage
  const size = Math.round((radiusKm * 2000) / 20);
  const g = gridForSite(lon, lat, size * 2);
  const aoi: Grid = {
    crs: g.crs,
    transform: [20, 0, g.transform[2], 0, -20, g.transform[5]],
    width: size,
    height: size,
  };
  const scenes = await Promise.all(
    [...chosen.values()].map(async ({ l1c, l2a }): Promise<OpenScene> => {
      const cloudPct = await cachedJson(
        `${V}|cloud|${l2a.id}|${lat.toFixed(5)},${lon.toFixed(5)}|${radiusKm}`,
        async () => {
          const scl = await readScl(l2a.scl, aoi);
          const cloudy = scl.reduce((n, c) => n + (isClearScl(c) ? 0 : 1), 0);
          return Math.round((cloudy / scl.length) * 1000) / 10;
        },
      );
      return {
        id: l1c.id,
        datetime: l2a.datetime,
        cloudPct,
        spacecraft: l1c.spacecraft,
        orbit: l1c.orbit,
        sza: l2a.sza,
      };
    }),
  );
  return scenes.sort((a, b) => a.datetime.localeCompare(b.datetime));
}

/** Best reference for a scene: clear (≤ 10 % cloud), within ±60 days, same orbit preferred. */
export async function findReference(
  sceneId: string,
  lat: number,
  lon: number,
): Promise<OpenScene | undefined> {
  const p = requireProduct(sceneId);
  const t = Date.parse(dayOf(p));
  const d = (days: number) => new Date(t + days * DAY).toISOString().slice(0, 10);
  const scenes = await listScenes(lat, lon, 1, d(-60), d(60));
  const target = scenes.find((s) => s.id === sceneId);
  return target && selectReference(target, scenes);
}

// ------------------------------------------------------------------ pixels
const dayOf = (p: Product) => p.datatake.replace(/^(\d{4})(\d{2})(\d{2}).*/, "$1-$2-$3");

function requireProduct(sceneId: string): Product {
  const p = parseProduct(sceneId);
  if (!p || !sceneId.includes("_MSIL1C_"))
    throw new NotFoundError(`${sceneId} is not a Sentinel-2 L1C product name`);
  return p;
}

export type OpenTile = {
  tiff: Uint8Array;
  grid: Grid;
  bands: string[];
  props: { sza: number; vza: number; spacecraft: string; datetime: string };
};

/**
 * 200×200 px, 10 m UTM tile centred on the site: L1C DN (reflectance × 10000, offset removed, like
 * COPERNICUS/S2_HARMONIZED) for B02,B03,B04,B08,B11,B12, then 1 where the pixel is clear, else 0.
 */
export async function fetchTile(sceneId: string, lat: number, lon: number): Promise<OpenTile> {
  const product = requireProduct(sceneId);
  const grid = gridForSite(lon, lat);
  const key = `${V}|tile|${sceneId}|${lat.toFixed(5)},${lon.toFixed(5)}`;
  // the metadata is stored in its own entry, written before the pixels by the same run
  let props: OpenTile["props"] | undefined;
  const load = async () => {
    const r = await loadTile(product, grid, lat, lon);
    props = r.props;
    await cachedJson(`${key}|meta`, async () => r.props);
    return r.tiff;
  };
  const tiff = await cachedBytes(key, load);
  props ??= await cachedJson(`${key}|meta`, async () => {
    const r = await loadTile(product, grid, lat, lon);
    return r.props;
  });
  return { tiff, grid, bands: OPEN_TILE_BANDS, props };
}

async function loadTile(product: Product, grid: Grid, lat: number, lon: number) {
  const bands = readL1C(product, grid);
  const day = dayOf(product);
  const l2a = searchL2A(lat, lon, day, day).then((items) => {
    let best: L2A | undefined;
    for (const i of items)
      if (i.tile === product.tile && overpassKey(i) === overpassKey(product))
        best = newest(best, i);
    if (!best) throw new NotFoundError(`no cloud mask has been published for ${product.id}`);
    return best;
  });
  const [{ dn, sza, vza }, a, scl] = await Promise.all([
    bands,
    l2a,
    l2a.then((x) => readScl(x.scl, grid)),
  ]);
  const clear = scl.map((c) => (isClearScl(c) ? 1 : 0));
  return {
    tiff: encodeTile([...dn, clear], grid),
    props: {
      sza: sza ?? a.sza,
      vza,
      spacecraft: product.spacecraft as string,
      datetime: a.datetime,
    },
  };
}

/** The six model bands on `grid` plus the viewing geometry, straight from the L1C product. */
export async function readL1C(product: Product, grid: Grid) {
  const prefix = `${tilePath(product.tile)}/${product.id}.SAFE/GRANULE/`;
  const list = await fetchJson<{ items?: { name: string }[] }>(
    `${GCS_LIST}?${new URLSearchParams({ prefix, fields: "items(name)", maxResults: "200" })}`,
  );
  const url = (suffix: string) => {
    const name = list.items?.find((i) => i.name.endsWith(suffix))?.name;
    if (!name) throw new NotFoundError(`${product.id} is not in the public archive`);
    return `${GCS}/${name}`;
  };
  const offset = radiometricOffset(product.baseline);
  const angles = fetchBytes(url("/MTD_TL.xml")).then((r) =>
    parseAngles(new TextDecoder().decode(r.bytes)),
  );
  const [{ sza, vza }, ...dn] = await Promise.all([
    angles,
    ...BANDS.map(async ([name, res]) => {
      let map: ReturnType<typeof pixelMap> | undefined;
      const choose = (metadata: string) => {
        const g = parseGml(metadata, res);
        if (!g) throw new Error(`${product.id}: no georeferencing in ${name}`);
        map = pixelMap(grid, { ...g, res });
        return windowOf(map);
      };
      const similar = `${product.tile}|${product.orbit}|${name}`;
      const w = await readJp2Window(url(`_${name}.jp2`), choose, similar);
      return sampleBilinear(map!, w, offset);
    }),
  ]);
  if (vza === undefined) throw new UpstreamError(`${product.id}: no viewing angle in the metadata`);
  return { dn, sza, vza };
}

/** Float32 GeoTIFF, one sample per band. */
export function encodeTile(bands: Float32Array[], grid: Grid): Uint8Array {
  const n = grid.width * grid.height;
  const k = bands.length;
  const chunky = new Float32Array(n * k);
  for (let b = 0; b < k; b++) for (let i = 0; i < n; i++) chunky[i * k + b] = bands[b][i];
  const [a, , x0, , e, y0] = grid.transform;
  return new Uint8Array(
    writeArrayBuffer(chunky, {
      width: grid.width,
      height: grid.height,
      SamplesPerPixel: k,
      BitsPerSample: Array<number>(k).fill(32),
      SampleFormat: Array<number>(k).fill(3),
      ModelPixelScale: [a, -e, 0],
      ModelTiepoint: [0, 0, 0, x0, y0, 0],
      ProjectedCSTypeGeoKey: Number(grid.crs.split(":")[1]),
      GTModelTypeGeoKey: 1,
      GTRasterTypeGeoKey: 1,
    } as Parameters<typeof writeArrayBuffer>[1]),
  );
}
