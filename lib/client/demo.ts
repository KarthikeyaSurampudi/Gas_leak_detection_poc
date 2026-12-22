/** Loading pre-computed demo sites (public/demo). */
import { decodeRasters, type SceneMeta, type SceneRecord } from "@/lib/processing/record";
import type { CatalogPlume } from "@/lib/types";

export type DemoSiteSummary = {
  slug: string;
  title: string;
  blurb: string;
  lat: number;
  lon: number;
  from: string;
  to: string;
  nScenes: number;
};

export type DemoSite = DemoSiteSummary & {
  source: string;
  modelVersion: string;
  scenes: SceneMeta[];
  catalog: CatalogPlume[];
};

export async function loadDemoIndex(): Promise<DemoSiteSummary[]> {
  const res = await fetch("/demo/index.json");
  if (!res.ok) return [];
  return ((await res.json()) as { sites: DemoSiteSummary[] }).sites;
}

export async function loadDemoSite(slug: string): Promise<DemoSite> {
  const res = await fetch(`/demo/${slug}/site.json`);
  if (!res.ok) throw new Error(`demo site ${slug} not found`);
  return res.json();
}

/** Raw bytes that may still be gzip-compressed (we compress the .bin files ourselves). */
export async function maybeGunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const b = new Uint8Array(buf, 0, 2);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

export async function loadDemoRecord(slug: string, meta: SceneMeta): Promise<SceneRecord> {
  const res = await fetch(`/demo/${slug}/scenes/${meta.sceneId}.bin`);
  if (!res.ok) throw new Error(`missing raster for ${meta.sceneId}`);
  const { rasters } = decodeRasters(await maybeGunzip(await res.arrayBuffer()));
  return { meta, rasters };
}
