import { z } from "zod";

import { handle, lat, lon, parseQuery, sceneId } from "@/lib/server/http";
import { fetchTile } from "@/lib/server/imagery";

const Q = z.object({ sceneId, lat, lon });

/**
 * GeoTIFF (float32) of B02,B03,B04,B08,B11,B12 (L1C DN) + a clear-sky score (compare with
 * CLOUD_SCORE_CLEAR_THRESHOLD) on the 200×200 px, 10 m UTM grid centred on the site. Grid, scene
 * metadata and the imagery source are returned in the X-Tile-Meta header.
 */
export async function GET(req: Request) {
  return handle(async () => {
    const q = parseQuery(req, Q);
    const { tiff, ...meta } = await fetchTile(q.sceneId, q.lat, q.lon);
    return new Response(tiff, {
      headers: {
        "Content-Type": "image/tiff",
        "Cache-Control": "private, max-age=604800, immutable",
        "X-Tile-Meta": JSON.stringify(meta),
      },
    });
  });
}
