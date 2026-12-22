import { z } from "zod";

import { handle, json, lat, lon, parseQuery, sceneId } from "@/lib/server/http";
import { findReference } from "@/lib/server/imagery";

const Q = z.object({ sceneId, lat, lon });

/** Best reference scene: clear, close in time (±60 d), different date, same relative orbit preferred. */
export async function GET(req: Request) {
  return handle(async () => {
    const q = parseQuery(req, Q);
    const reference = await findReference(q.sceneId, q.lat, q.lon);
    return json({ reference: reference ?? null }, 86400);
  });
}
