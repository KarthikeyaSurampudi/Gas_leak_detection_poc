import { z } from "zod";

import { eeConfigured } from "@/lib/server/ee-config";
import { handle, json, lat, lon, parseQuery } from "@/lib/server/http";
import { openMeteoWind } from "@/lib/server/wind";
import { speedDirFromUv } from "@/lib/processing/wind";

const Q = z.object({ lat, lon, datetime: z.iso.datetime({ offset: true }) });

/** 10 m wind (u, v, speed, direction) at the acquisition hour. Open-Meteo first, ERA5-Land (EE) fallback. */
export async function GET(req: Request) {
  return handle(async () => {
    const q = parseQuery(req, Q);
    try {
      return json(await openMeteoWind(q.lat, q.lon, q.datetime), 86400);
    } catch (e) {
      if (!eeConfigured()) throw e;
      console.warn("Open-Meteo failed, trying ERA5 in Earth Engine", e);
      const { era5Wind } = await import("@/lib/server/s2");
      const { u, v } = await era5Wind(q.lat, q.lon, q.datetime);
      return json({ u, v, ...speedDirFromUv(u, v), source: "era5-ee" }, 86400);
    }
  });
}
