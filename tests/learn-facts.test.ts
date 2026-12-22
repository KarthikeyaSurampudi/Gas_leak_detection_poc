/** The accuracy figures printed on /learn must match what the code measures on the demo data. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { ACCURACY, MBMP_TOTAL, RATES_WITHIN_2X } from "@/components/learn/facts";
import { matchCatalog } from "@/lib/processing/analytics";
import { computeDetection, DEFAULT_PARAMS } from "@/lib/processing/pipeline";
import { decodeRasters, type SceneMeta, type SceneRecord } from "@/lib/processing/record";
import type { CatalogPlume } from "@/lib/types";

const demo = path.resolve(__dirname, "../public/demo");

function load(slug: string) {
  const site = JSON.parse(readFileSync(path.join(demo, slug, "site.json"), "utf8")) as {
    scenes: SceneMeta[];
    catalog: CatalogPlume[];
  };
  const records = site.scenes.map((meta): SceneRecord => {
    const b = gunzipSync(readFileSync(path.join(demo, slug, "scenes", `${meta.sceneId}.bin`)));
    const { rasters } = decodeRasters(new Uint8Array(b).buffer);
    return { meta, rasters };
  });
  return { records, labels: site.catalog.filter((c) => c.source === "IMEO") };
}

describe("figures quoted on /learn", () => {
  it("match the demo data", () => {
    const mbmp = { hits: 0, misses: 0, extras: 0 };
    const rates = { within: 0, of: 0 };
    let worst = 0;
    for (const fact of ACCURACY) {
      const { records, labels } = load(fact.slug);
      const run = (detector: "model" | "mbmp") =>
        matchCatalog(
          records.map((r) => computeDetection(r, { ...DEFAULT_PARAMS, detector }).detection),
          labels,
        );
      const m = run("model");
      expect(
        {
          scenes: records.length,
          hits: m.hits,
          misses: m.misses.length,
          extras: m.extras.length,
        },
        fact.slug,
      ).toEqual({
        scenes: fact.scenes,
        hits: fact.hits,
        misses: fact.misses,
        extras: fact.extras,
      });
      for (const { ours, ref } of m.pairs) {
        if (!ref.rateKgH) continue;
        const k = (ours.rateKgH ?? 0) / ref.rateKgH;
        rates.of++;
        worst = Math.max(worst, k);
        if (k >= 0.5 && k <= 2) rates.within++;
      }
      const b = run("mbmp");
      mbmp.hits += b.hits;
      mbmp.misses += b.misses.length;
      mbmp.extras += b.extras.length;
    }
    expect(mbmp).toEqual(MBMP_TOTAL);
    expect(rates).toEqual(RATES_WITHIN_2X);
    expect(Math.round(worst)).toBe(23); // "23 times too high"
  }, 120_000);
});
