import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Hide the idle Next.js badge in dev; it still appears when there is a real error.
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
  // lib/server/opendata/jp2.ts reads the JPEG 2000 decoder from disk at runtime, which the build
  // cannot see. Without this the file is missing on hosts that only ship traced files (Vercel).
  outputFileTracingIncludes: {
    "/api/tile": ["./node_modules/@cornerstonejs/codec-openjpeg/dist/openjpegwasm_decode.wasm"],
  },
  // Static files in public/ default to max-age=0 (revalidated on every visit). Let the browser keep
  // the heavy ones. "private" because everything sits behind the password gate: shared caches/CDNs
  // must not serve it to anyone else.
  async headers() {
    const cache = (source: string, maxAge: number) => ({
      source,
      headers: [
        {
          key: "Cache-Control",
          value: `private, max-age=${maxAge}, stale-while-revalidate=${7 * 86400}`,
        },
      ],
    });
    return [
      {
        // Cross-origin isolation gives the model worker SharedArrayBuffer, i.e. several CPU threads
        // (measured: 0.35 s instead of 2.5 s per scene with 8 threads). "credentialless" still lets map tiles from other sites load, without
        // cookies; browsers that do not know it just stay single-threaded.
        source: "/:path*",
        headers: [
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Embedder-Policy", value: "credentialless" },
        ],
      },
      cache("/demo/:path*", 300), // index.json / site.json: small, may change on re-precompute (last match wins)
      cache("/demo/:slug/scenes/:file*", 7 * 86400), // per-scene rasters (~200 kB each)
      cache("/demo/:slug/inputs/:file*", 7 * 86400), // raw model inputs (~500 kB each)
      cache("/models/:file*", 7 * 86400), // 54 MB ONNX model
      cache("/ort/:file*", 86400),
      cache("/maplibre/:file*", 86400),
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
