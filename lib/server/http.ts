import "server-only";

import { unstable_rethrow } from "next/navigation";
import { z } from "zod";

import { ConfigError } from "./ee-config";
import { NotFoundError } from "./errors";

export const lat = z.coerce.number().min(-90).max(90);
export const lon = z.coerce.number().min(-180).max(180);
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");
export const sceneId = z.string().regex(/^[0-9A-Za-z_]{10,80}$/, "invalid scene id");

export function parseQuery<T extends z.ZodType>(req: Request, schema: T): z.infer<T> {
  const params = Object.fromEntries(new URL(req.url).searchParams);
  return schema.parse(params);
}

/** cache: seconds of CDN/browser caching (results for past dates do not change). */
export function json(data: unknown, cacheSeconds = 3600): Response {
  return Response.json(data, {
    headers: { "Cache-Control": `private, max-age=${cacheSeconds}` },
  });
}

export function errorResponse(err: unknown): Response {
  if (err instanceof z.ZodError) {
    const first = err.issues[0];
    const where = first?.path.join(".");
    const detail = first ? `: ${where ? `${where}: ` : ""}${first.message}` : "";
    return Response.json({ error: `invalid input${detail}`, issues: err.issues }, { status: 400 });
  }
  if (err instanceof NotFoundError) {
    return Response.json({ error: err.message, code: "not-found" }, { status: 404 });
  }
  if (err instanceof ConfigError) {
    return Response.json({ error: err.message, code: "not-configured" }, { status: 503 });
  }
  console.error(err);
  return Response.json({ error: (err as Error).message ?? "internal error" }, { status: 502 });
}

export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    // Let Next.js internal control-flow errors (e.g. prerender bail-out) propagate.
    unstable_rethrow(e);
    return errorResponse(e);
  }
}
