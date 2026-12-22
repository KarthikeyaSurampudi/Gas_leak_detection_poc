import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Basic Auth gate for the whole deployment (pages, API routes AND static assets such as
 * /models/marss2l.onnx, whose weights are CC BY-NC-SA and must not be publicly downloadable).
 *
 * Next.js 16 renamed `middleware.ts` to `proxy.ts` (same feature, Node.js runtime by default).
 * Fails closed: if APP_PASSWORD is not set, every request is rejected.
 * Any username is accepted; only the password is checked.
 */
export function proxy(request: NextRequest) {
  const password = process.env.APP_PASSWORD;
  if (!password) {
    return new NextResponse("APP_PASSWORD is not configured on the server.", { status: 503 });
  }

  const header = request.headers.get("authorization") ?? "";
  if (header.startsWith("Basic ")) {
    const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
    const supplied = decoded.slice(decoded.indexOf(":") + 1);
    if (safeEqual(supplied, password)) return NextResponse.next();
  }

  return new NextResponse("Authentication required.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Methane POC", charset="UTF-8"' },
  });
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

// No matcher exclusions on purpose: protect everything, including /public assets.
export const config = {
  matcher: "/:path*",
};
