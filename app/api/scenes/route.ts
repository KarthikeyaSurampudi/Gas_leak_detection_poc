import { z } from "zod";

import { handle, isoDate, json, lat, lon, parseQuery } from "@/lib/server/http";
import { listScenes } from "@/lib/server/imagery";

const MAX_DAYS = 2 * 366;
const DAY = 86_400_000;

const Q = z
  .object({
    lat,
    lon,
    radiusKm: z.coerce.number().min(0.2).max(20).default(3),
    from: isoDate,
    to: isoDate,
    maxCloud: z.coerce.number().min(0).max(100).default(100),
  })
  .refine((q) => q.from <= q.to, "the start date is after the end date")
  .refine(
    (q) => Date.parse(q.to) - Date.parse(q.from) <= MAX_DAYS * DAY,
    "choose a date range of at most 2 years",
  );

/** Sentinel-2 scenes over the AOI with the cloud percentage around the site, and where they come from. */
export async function GET(req: Request) {
  return handle(async () => {
    const q = parseQuery(req, Q);
    const { scenes, source } = await listScenes(q.lat, q.lon, q.radiusKm, q.from, q.to);
    // new scenes keep arriving for recent dates
    const settled = Date.now() - Date.parse(q.to) > 14 * DAY;
    return json(
      { scenes: scenes.filter((s) => s.cloudPct <= q.maxCloud), total: scenes.length, source },
      settled ? 86400 : 900,
    );
  });
}
