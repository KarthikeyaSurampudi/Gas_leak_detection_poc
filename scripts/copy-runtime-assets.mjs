// Copies browser runtime files that bundlers cannot inline into public/, so they are served from
// our own (password-protected) origin. Runs on postinstall.
//  - onnxruntime-web .wasm/.mjs  → public/ort
//  - maplibre-gl web worker      → public/maplibre (MapLibre 6 looks for it next to its own
//    module, which does not exist once Next.js bundles it; Map.tsx calls setWorkerUrl)
import { cpSync, mkdirSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

function copy(dist, outDir, re) {
  const out = path.resolve(outDir);
  mkdirSync(out, { recursive: true });
  for (const f of readdirSync(dist)) if (re.test(f)) cpSync(path.join(dist, f), path.join(out, f));
  console.log("copied runtime files to", out);
}

// resolve package entries (".../dist/<file>") to find their dist folders
copy(
  path.dirname(require.resolve("onnxruntime-web")),
  "public/ort",
  /^ort-wasm-simd-threaded(\.jsep|\.asyncify)?\.(wasm|mjs)$/,
);
copy(
  path.dirname(fileURLToPath(import.meta.resolve("maplibre-gl"))),
  "public/maplibre",
  /^maplibre-gl-worker\.mjs$/,
);
