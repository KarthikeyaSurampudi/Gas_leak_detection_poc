import { z } from "zod";

import { handle, json, lat, lon, parseQuery, sceneId } from "@/lib/server/http";
import { ConfigError, eeConfigured } from "@/lib/server/ee-config";

const Q = z.object({ targetId: sceneId, referenceId: sceneId, lat, lon });

/** Earth Engine XYZ tile URL for the MBMP enhancement layer (ratio − 1; methane negative). */
export async function GET(req: Request) {
  return handle(async () => {
    const q = parseQuery(req, Q);
    if (!eeConfigured())
      throw new ConfigError(
        "The wide-area MBMP map layer needs Google Earth Engine, which is not set up here",
      );
    const { mbmpTileUrl } = await import("@/lib/server/s2");
    // EE map ids expire after a few hours: short cache
    return json({ urlFormat: await mbmpTileUrl(q.targetId, q.referenceId, q.lat, q.lon) }, 1800);
  });
}
