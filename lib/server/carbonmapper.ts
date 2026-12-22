/**
 * Carbon Mapper public catalogue: GET https://api.carbonmapper.org/api/v1/catalog/plumes/annotated
 * (bbox, datetime interval, plume_gas). Works without a token; CARBON_MAPPER_TOKEN is sent if set.
 * Access tokens expire after about 7 days and an expired one gets a 401, so on 401 we retry without it.
 */
import type { CatalogPlume } from "@/lib/types";

type Item = {
  plume_id: string;
  geometry_json?: { type: "Point"; coordinates: [number, number] };
  scene_timestamp: string;
  emission_auto?: number | null;
  emission_uncertainty_auto?: number | null;
  platform?: string;
  plume_png?: string;
  hide_emission?: boolean;
};

async function fetchCatalogPage(url: string): Promise<Response> {
  const headers = { Accept: "application/json" };
  const token = process.env.CARBON_MAPPER_TOKEN;
  if (!token) return fetch(url, { headers });
  const res = await fetch(url, { headers: { ...headers, Authorization: `Bearer ${token}` } });
  if (res.status !== 401) return res;
  console.warn("CARBON_MAPPER_TOKEN was rejected (expired?); using public access instead.");
  return fetch(url, { headers });
}

export async function carbonMapperPlumes(
  bbox: [number, number, number, number],
  from: string,
  to: string,
): Promise<CatalogPlume[]> {
  const out: CatalogPlume[] = [];
  const limit = 500;
  for (let offset = 0; offset < 5000; offset += limit) {
    const q = new URLSearchParams();
    bbox.forEach((b) => q.append("bbox", String(b)));
    q.set("datetime", `${from}T00:00:00Z/${to}T23:59:59Z`);
    q.set("plume_gas", "CH4");
    q.set("limit", String(limit));
    q.set("offset", String(offset));
    const res = await fetchCatalogPage(
      `https://api.carbonmapper.org/api/v1/catalog/plumes/annotated?${q}`,
    );
    if (!res.ok) throw new Error(`Carbon Mapper ${res.status}`);
    const j = (await res.json()) as { items: Item[]; bbox_count?: number };
    for (const it of j.items) {
      if (!it.geometry_json) continue;
      const [lon, lat] = it.geometry_json.coordinates;
      out.push({
        source: "CarbonMapper",
        datetime: it.scene_timestamp,
        lat,
        lon,
        rateKgH: it.hide_emission ? undefined : (it.emission_auto ?? undefined),
        uncertaintyKgH: it.hide_emission ? undefined : (it.emission_uncertainty_auto ?? undefined),
        geometry: it.geometry_json,
        url: it.plume_png,
      });
    }
    if (j.items.length < limit) break;
  }
  return out;
}
