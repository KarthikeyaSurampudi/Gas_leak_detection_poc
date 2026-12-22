/**
 * NASA EMIT L2B Methane Plume Complexes V002 (EMITL2BCH4PLM) via the public CMR search API.
 * The plume outline is the granule's spatial extent polygon in CMR (the per-plume GeoJSON file
 * needs an Earthdata login). V002 plume complexes do not carry an emission rate.
 */
import type { CatalogPlume } from "@/lib/types";

type Umm = {
  TemporalExtent?: { SingleDateTime?: string; RangeDateTime?: { BeginningDateTime: string } };
  SpatialExtent?: {
    HorizontalSpatialDomain?: {
      Geometry?: {
        GPolygons?: { Boundary: { Points: { Longitude: number; Latitude: number }[] } }[];
      };
    };
  };
  RelatedUrls?: { URL: string; Type?: string }[];
  GranuleUR?: string;
};

export async function emitPlumes(
  bbox: [number, number, number, number],
  from: string,
  to: string,
): Promise<CatalogPlume[]> {
  const params = new URLSearchParams({
    short_name: "EMITL2BCH4PLM",
    version: "002",
    bounding_box: bbox.join(","),
    temporal: `${from}T00:00:00Z,${to}T23:59:59Z`,
    page_size: "500",
  });
  const res = await fetch(`https://cmr.earthdata.nasa.gov/search/granules.umm_json?${params}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`CMR ${res.status}`);
  const j = (await res.json()) as { items: { meta: { "concept-id": string }; umm: Umm }[] };
  return j.items.map(({ meta, umm }) => {
    const pts =
      umm.SpatialExtent?.HorizontalSpatialDomain?.Geometry?.GPolygons?.[0]?.Boundary.Points ?? [];
    const ring = pts.map((p) => [p.Longitude, p.Latitude]);
    if (ring.length && (ring[0][0] !== ring.at(-1)![0] || ring[0][1] !== ring.at(-1)![1]))
      ring.push(ring[0]);
    const lon = ring.length
      ? ring.reduce((s, p) => s + p[0], 0) / ring.length
      : (bbox[0] + bbox[2]) / 2;
    const lat = ring.length
      ? ring.reduce((s, p) => s + p[1], 0) / ring.length
      : (bbox[1] + bbox[3]) / 2;
    const datetime =
      umm.TemporalExtent?.SingleDateTime ??
      umm.TemporalExtent?.RangeDateTime?.BeginningDateTime ??
      "";
    const png = umm.RelatedUrls?.find(
      (u) => u.URL.startsWith("https") && u.URL.endsWith(".png"),
    )?.URL;
    return {
      source: "EMIT",
      datetime,
      lat,
      lon,
      geometry: ring.length >= 4 ? { type: "Polygon", coordinates: [ring] } : undefined,
      url: png ?? `https://cmr.earthdata.nasa.gov/search/concepts/${meta["concept-id"]}.html`,
    } satisfies CatalogPlume;
  });
}
