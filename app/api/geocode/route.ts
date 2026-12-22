import { z } from "zod";

import { searchPlaces } from "@/lib/server/geocode";
import { handle, json, parseQuery } from "@/lib/server/http";

const Q = z.object({ q: z.string().trim().min(2).max(200) });

/** Place-name search (OpenStreetMap Nominatim). Called on submit only, never per keystroke. */
export async function GET(req: Request) {
  return handle(async () => {
    const { q } = parseQuery(req, Q);
    const language = (req.headers.get("accept-language") ?? "en").split(",")[0].slice(0, 12);
    return json({ places: await searchPlaces(q, language) }, 86400);
  });
}
