import { z } from "zod";

import { handle, json, parseQuery } from "@/lib/server/http";
import { plumesSince } from "@/lib/server/plumes";

const Q = z.object({ since: z.iso.datetime() });

/** Plumes the public catalogues added after the snapshot in public/explore/plumes.json was made. */
export async function GET(req: Request) {
  return handle(async () => {
    const { since } = parseQuery(req, Q);
    const result = await plumesSince(since);
    return json(result, result.errors.length ? 0 : 900);
  });
}
