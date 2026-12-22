import { offsetLonLat } from "@/lib/geo";
import type { CatalogPlume } from "@/lib/types";

import { carbonMapperPlumes } from "./carbonmapper";
import { emitPlumes } from "./emit";

export function bboxAround(
  lat: number,
  lon: number,
  radiusKm: number,
): [number, number, number, number] {
  const [w, s] = offsetLonLat(lon, lat, -radiusKm * 1000, -radiusKm * 1000);
  const [e, n] = offsetLonLat(lon, lat, radiusKm * 1000, radiusKm * 1000);
  return [w, s, e, n];
}

/** Unified catalogue; a failing source is reported in `errors` rather than failing the whole call. */
export async function catalog(
  lat: number,
  lon: number,
  radiusKm: number,
  from: string,
  to: string,
): Promise<{ plumes: CatalogPlume[]; errors: string[] }> {
  const bbox = bboxAround(lat, lon, radiusKm);
  const results = await Promise.allSettled([
    emitPlumes(bbox, from, to),
    carbonMapperPlumes(bbox, from, to),
  ]);
  const plumes: CatalogPlume[] = [];
  const errors: string[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") plumes.push(...r.value);
    else errors.push(`${i === 0 ? "EMIT" : "CarbonMapper"}: ${(r.reason as Error).message}`);
  });
  plumes.sort((a, b) => a.datetime.localeCompare(b.datetime));
  return { plumes, errors };
}
