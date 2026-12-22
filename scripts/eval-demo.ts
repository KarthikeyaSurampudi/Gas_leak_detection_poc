/** Prints our detections vs IMEO labels for the demo sites (sanity check). Usage: pnpm tsx scripts/eval-demo.ts [detector] */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { DEFAULT_PARAMS, computeDetection } from "@/lib/processing/pipeline";
import { decodeRasters, type SceneMeta } from "@/lib/processing/record";
import { matchCatalog } from "@/lib/processing/analytics";
import type { CatalogPlume, Detection } from "@/lib/types";

const detector = (process.argv[2] ?? "model") as "model" | "mbmp";
const dir = path.resolve(__dirname, "../public/demo");
for (const slug of readdirSync(dir).filter((d) => !d.endsWith(".json"))) {
  const site = JSON.parse(readFileSync(path.join(dir, slug, "site.json"), "utf8")) as {
    scenes: SceneMeta[];
    catalog: CatalogPlume[];
  };
  const dets: Detection[] = [];
  let seq = "";
  const imeo = new Map(site.catalog.filter((c) => c.source === "IMEO").map((c) => [c.datetime, c]));
  const pairs: string[] = [];
  for (const meta of site.scenes) {
    const buf = gunzipSync(readFileSync(path.join(dir, slug, "scenes", `${meta.sceneId}.bin`)));
    const { rasters } = decodeRasters(
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer,
    );
    const lab = imeo.get(meta.datetime);
    const over = JSON.parse(process.env.PARAMS ?? "{}");
    const dd = computeDetection({ meta, rasters }, { ...DEFAULT_PARAMS, detector, ...over });
    const d = dd.detection;
    if (process.env.DEBUG && lab && !d.detected)
      console.log(
        "   miss",
        meta.datetime.slice(0, 10),
        JSON.stringify(
          dd.components
            ?.filter((c) => c.npix > 5)
            .map((c) => [c.npix, c.reason, Math.round(c.windAngleDiff), c.touchesSource])
            .slice(0, 4),
        ),
      );
    dets.push(d);
    seq +=
      d.excludedReason === "cloud"
        ? "c"
        : d.detected
          ? lab
            ? "P"
            : "x"
          : lab
            ? "m"
            : d.excludedReason === "gate-failed"
              ? "g"
              : ".";
    if (d.detected && lab?.rateKgH)
      pairs.push(`${Math.round(d.rateKgH!)}/${Math.round(lab.rateKgH)}`);
  }
  const m = matchCatalog(
    dets,
    site.catalog.filter((c) => c.source === "IMEO"),
  );
  console.log(
    `${slug.padEnd(26)} ${seq}\n   hits=${m.hits} misses=${m.misses.length} extras=${m.extras.length}   ours/IMEO kg/h: ${pairs.slice(0, 12).join(" ")}`,
  );
}
console.log("legend: P hit, m missed IMEO plume, x extra, g gate rejected, . no plume, c cloudy");
