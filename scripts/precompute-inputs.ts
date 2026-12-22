/**
 * Raw model inputs for a few demo scenes per site → public/demo/<slug>/inputs/<sceneId>.bin (gzip) and
 * public/demo/inputs.json, so a visitor can run the real network in their browser ("Run model now").
 *
 * Reads the same cached tiles as precompute-demo.ts and never writes scenes/*.bin or site.json. Each
 * file is decoded again and run through the model; the script fails if the probabilities do not match
 * the stored ones.
 *
 * Usage:  pnpm precompute-inputs
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

import { getSession, MODEL_VERSION, runModel } from "@/lib/model/infer";
import {
  compareWithStored,
  decodeInputs,
  encodeInputs,
  type InputKind,
  type InputsManifest,
} from "@/lib/model/inputs";
import { buildModelInput } from "@/lib/model/preprocess";
import { binaryConnectedPrediction } from "@/lib/processing/components";
import { computeDetection, DEFAULT_PARAMS } from "@/lib/processing/pipeline";
import { decodeRasters, type SceneMeta } from "@/lib/processing/record";
import type { CatalogPlume } from "@/lib/types";

import { cached, parseCsv, readTif, SITES } from "./precompute-demo";

const ROOT = path.resolve(__dirname, "..");
const DEMO = path.join(ROOT, "public", "demo");

/**
 * Acquisition dates, chosen by hand for variety: strong and weak plumes, empty scenes, and the cases
 * the app gets wrong. The first detected scene of each site is included because it opens by default.
 */
const DATES: Record<string, string[]> = {
  "yemen-y-1": ["0107", "0226", "0312", "0421", "0809", "1018", "1102", "1227"],
  "algeria-p2": ["0706", "0716", "0721", "0808", "1002", "1017", "1206"],
  "turkmenistan-t-7": ["0401", "0418", "0421", "0617", "0712", "0829", "0831"],
};

const toArrayBuffer = (b: Buffer) =>
  b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

async function main() {
  // One satellite tile can cover several locations of the dataset, so key on both.
  const csv = new Map(
    parseCsv((await cached("test.csv")).toString("utf8")).map(
      (r) => [`${r.location_name}|${r.tile}`, r] as const,
    ),
  );
  await getSession(new Uint8Array(readFileSync(path.join(ROOT, "public/models/marss2l.onnx"))));
  const manifest: InputsManifest = { modelVersion: MODEL_VERSION, sites: {} };
  let total = 0;

  for (const { slug, locationName } of SITES) {
    const site = JSON.parse(readFileSync(path.join(DEMO, slug, "site.json"), "utf8")) as {
      scenes: SceneMeta[];
      catalog: CatalogPlume[];
    };
    const labels = new Map(
      site.catalog.filter((c) => c.source === "IMEO").map((c) => [c.datetime, c]),
    );
    const dir = path.join(DEMO, slug, "inputs");
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    manifest.sites[slug] = [];

    for (const date of DATES[slug]) {
      const metas = site.scenes.filter((m) => m.datetime.slice(5, 10).replace("-", "") === date);
      if (metas.length !== 1) throw new Error(`${slug} ${date}: ${metas.length} scenes`);
      const meta = metas[0];
      const row = csv.get(`${locationName}|${meta.sceneId}`);
      if (!row) throw new Error(`${meta.sceneId} is not in test.csv`);

      const { bands, w, h } = await readTif(await cached(row.s2path));
      const cloud = (await readTif(await cached(row.cloudmaskpath))).bands[0];
      const P = w * h;
      const target = new Uint16Array(6 * P);
      const background = new Uint16Array(6 * P);
      for (let b = 0; b < 6; b++) {
        target.set(bands[b], b * P);
        background.set(bands[6 + b], b * P);
      }
      const validmask = Uint8Array.from(cloud.subarray(0, P), (c) => (c === 0 ? 1 : 0));
      const gz = gzipSync(
        encodeInputs({
          target,
          background,
          validmask,
          windUV: [Number(row.wind_u), Number(row.wind_v)],
          width: w,
          height: h,
        }),
        { level: 9 },
      );
      writeFileSync(path.join(dir, `${meta.sceneId}.bin`), gz);
      total += gz.length;

      // Verify what was written, not what is in memory.
      const inputs = decodeInputs(toArrayBuffer(gunzipSync(gz)));
      const { probability } = await runModel(buildModelInput(inputs), inputs.validmask);
      const { rasters } = decodeRasters(
        toArrayBuffer(
          gunzipSync(readFileSync(path.join(DEMO, slug, "scenes", `${meta.sceneId}.bin`))),
        ),
      );
      const { maxDiff, matches } = compareWithStored(probability, rasters.prob);
      if (!matches)
        throw new Error(`${meta.sceneId}: differs from the stored result by ${maxDiff}`);

      const label = labels.get(meta.datetime);
      const { detected } = computeDetection({ meta, rasters }, DEFAULT_PARAMS).detection;
      const pixels = binaryConnectedPrediction(probability, w, h, 0.5, 100).reduce(
        (a, b) => a + b,
        0,
      );
      let kind: InputKind;
      if (!label) kind = detected ? "false-alarm" : "none";
      else if (detected) kind = pixels >= 700 ? "strong" : "weak";
      else kind = pixels > 0 ? "gated" : "miss";
      manifest.sites[slug].push({ sceneId: meta.sceneId, kind, bytes: gz.length });
      console.log(
        `${slug} ${meta.datetime.slice(0, 10)} ${kind.padEnd(11)} ${(gz.length / 1e3).toFixed(0)} kB  px=${pixels}  max diff=${maxDiff.toFixed(5)}`,
      );
    }
  }
  writeFileSync(path.join(DEMO, "inputs.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log(`total ${(total / 1e6).toFixed(1)} MB`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
