import "server-only";

/**
 * Place search via OpenStreetMap Nominatim, proxied so that its usage policy is enforced in one
 * place (https://operations.osmfoundation.org/policies/nominatim/):
 *  - at most 1 request per second from this server (requests are queued, not dropped);
 *  - an application User-Agent (stock library agents are refused);
 *  - results cached here, so identical searches do not reach Nominatim again;
 *  - search on submit only. The policy forbids autocomplete/search-as-you-type, so the UI must
 *    never call this per keystroke;
 *  - attribution ("© OpenStreetMap contributors", ODbL) is shown next to the results in the UI;
 *  - can be switched off (GEOCODER_DISABLED=1) or pointed at another Nominatim (NOMINATIM_URL).
 * Note: on serverless hosting each instance has its own queue and cache; fine for a small POC.
 */
import type { Place } from "@/lib/types";

import { ConfigError } from "./ee-config";

const USER_AGENT = "methane-plume-poc/0.1 (server-side proxy; low volume, cached)";
const MIN_INTERVAL_MS = 1100;
const CACHE_TTL_MS = 24 * 3600 * 1000;
const CACHE_MAX = 500;

const cache = new Map<string, { at: number; places: Place[] }>();
let queue: Promise<unknown> = Promise.resolve();
let lastRequestAt = 0;

/** Serialise upstream calls and keep them ≥ MIN_INTERVAL_MS apart. */
function throttled<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const wait = lastRequestAt + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastRequestAt = Date.now();
    return fn();
  });
  queue = run.catch(() => undefined);
  return run;
}

export async function searchPlaces(query: string, language = "en"): Promise<Place[]> {
  if (process.env.GEOCODER_DISABLED === "1") {
    throw new ConfigError("Place search is disabled on this server (GEOCODER_DISABLED=1).");
  }
  const key = `${language}|${query.toLowerCase().replace(/\s+/g, " ")}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.places;

  const base = process.env.NOMINATIM_URL || "https://nominatim.openstreetmap.org";
  const url = new URL("/search", base);
  url.search = new URLSearchParams({
    q: query,
    format: "jsonv2",
    limit: "6",
    "accept-language": language,
  }).toString();

  const res = await throttled(() =>
    fetch(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    }),
  );
  if (!res.ok) throw new Error(`Place search failed (Nominatim ${res.status})`);
  const rows = (await res.json()) as {
    lat: string;
    lon: string;
    name?: string;
    display_name: string;
    boundingbox?: [string, string, string, string];
    category?: string;
    type?: string;
  }[];
  const places: Place[] = rows
    .map((r) => ({
      name: r.name || r.display_name.split(",")[0],
      displayName: r.display_name,
      lat: Number(r.lat),
      lon: Number(r.lon),
      bbox: r.boundingbox?.map(Number) as Place["bbox"],
      category: r.category,
      type: r.type,
    }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));

  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, { at: Date.now(), places });
  return places;
}
