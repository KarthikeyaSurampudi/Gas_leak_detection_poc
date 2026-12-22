import { z } from "zod";

import { catalog } from "@/lib/server/catalog";
import { handle, isoDate, json, lat, lon, parseQuery } from "@/lib/server/http";

const Q = z.object({
  lat,
  lon,
  radiusKm: z.coerce.number().min(0.2).max(50).default(5),
  from: isoDate,
  to: isoDate,
});

/** Known plumes near the site: NASA EMIT (CMR) + Carbon Mapper, unified. */
export async function GET(req: Request) {
  return handle(async () => {
    const q = parseQuery(req, Q);
    return json(await catalog(q.lat, q.lon, q.radiusKm, q.from, q.to), 3600);
  });
}
