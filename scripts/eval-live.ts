/**
 * Scores the live open-data source (lib/server/opendata) against the IMEO labels of the demo sites, next
 * to the pre-computed demo results for the same scenes. Needs network access; results are cached on disk.
 * Follows lib/client/live.ts step by step: same scene list, reference choice, wind, masks and model.
 *
 * Usage: pnpm eval-live [slug ...]      (REFERENCE=imeo uses the dataset's reference scenes instead,
 *                                        WIND=dataset its wind, MASK=dataset its CloudSEN12 cloud mask)
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { fromArrayBuffer } from "geotiff";

import { combine, runPhases } from "@/lib/client/phases";
import { getSession, runModel } from "@/lib/model/infer";
import { buildModelInput, TILE } from "@/lib/model/preprocess";
import { median, selectReference } from "@/lib/processing/analytics";
import { CLOUD_SCORE_CLEAR_THRESHOLD } from "@/lib/processing/constants";
import { computeDetection, DEFAULT_PARAMS } from "@/lib/processing/pipeline";
import { decodeRasters, rastersFromBands, type SceneMeta } from "@/lib/processing/record";
import { fetchTile, findReference, listScenes } from "@/lib/server/opendata";
import { openMeteoWind } from "@/lib/server/wind";
import type { CatalogPlume, Detection } from "@/lib/types";

const DIR = path.resolve(__dirname, "../public/demo");
const P = TILE * TILE;
const MAX_CLOUD = 30; // default of the "Max cloud cover" slider

/** one model run per scene, or four grid phases combined by mean / max (lib/client/phases.ts) */
const MODES = ["single", "mean", "max"] as const;
type Mode = (typeof MODES)[number];
type Outcome = "hit" | "miss" | "extra" | "none" | "excluded";
const outcome = (d: Detection | undefined, plume: boolean): Outcome =>
  !d || d.excludedReason === "cloud" || d.excludedReason === "no-reference"
    ? "excluded"
    : d.detected
      ? plume
        ? "hit"
        : "extra"
      : plume
        ? "miss"
        : "none";

async function bandsOf(id: string, lat: number, lon: number) {
  const t = await fetchTile(id, lat, lon);
  const tif = await fromArrayBuffer(new Uint8Array(t.tiff).buffer);
  const bands = (await (await tif.getImage()).readRasters()) as unknown as Float32Array[];
  const six = new Float32Array(6 * P);
  for (let b = 0; b < 6; b++) six.set(bands[b], b * P);
  return { six, clear: bands[6], grid: t.grid, props: t.props };
}

type Row = { day: string; imeo?: number; by: Record<string, { outcome: Outcome; kgH?: number }> };

function summary(rows: Row[], who: string): string {
  const n = (o: Outcome) => rows.filter((r) => r.by[who].outcome === o).length;
  const e = rows
    .filter((r) => r.imeo && r.by[who].kgH !== undefined)
    .map((r) => r.by[who].kgH! / r.imeo!);
  const err = median(e.map((x) => Math.abs(x - 1)));
  return (
    `${who.padEnd(7)} hits ${n("hit")}, misses ${n("miss")}, extras ${n("extra")}, correct empty ${n("none")}, ` +
    `excluded ${n("excluded")}; rate vs IMEO: median ratio ${median(e)?.toFixed(2)}, ` +
    `median error ${(100 * (err ?? NaN)).toFixed(0)} % (n=${e.length})`
  );
}

async function main() {
  await getSession(new Uint8Array(readFileSync(path.resolve(DIR, "../models/marss2l.onnx"))));
  const all = JSON.parse(readFileSync(path.join(DIR, "index.json"), "utf8")).sites as {
    slug: string;
  }[];
  const slugs = process.argv.slice(2).length ? process.argv.slice(2) : all.map((s) => s.slug);
  for (const slug of slugs) {
    const site = JSON.parse(readFileSync(path.join(DIR, slug, "site.json"), "utf8")) as {
      lat: number;
      lon: number;
      from: string;
      to: string;
      scenes: SceneMeta[];
      catalog: CatalogPlume[];
    };
    const { lat, lon } = site;
    const labels = new Map(
      site.catalog.filter((c) => c.source === "IMEO").map((c) => [c.datetime, c]),
    );
    const list = await listScenes(lat, lon, 1, site.from, site.to);
    const rows: Row[] = [];
    let i = 0;
    const work = async () => {
      while (i < site.scenes.length) {
        const meta = site.scenes[i++];
        const buf = gunzipSync(readFileSync(path.join(DIR, slug, "scenes", `${meta.sceneId}.bin`)));
        const demoRasters = decodeRasters(new Uint8Array(buf).buffer).rasters;
        const demo = computeDetection({ meta, rasters: demoRasters }, DEFAULT_PARAMS).detection;
        const label = labels.get(meta.datetime);
        const scene = list.find((s) => s.id === meta.sceneId);
        let live: Partial<Record<Mode, Detection>> = {};
        if (scene && scene.cloudPct <= MAX_CLOUD) {
          const refId =
            process.env.REFERENCE === "imeo"
              ? meta.referenceId
              : (selectReference(scene, list) ?? (await findReference(scene.id, lat, lon)))?.id;
          try {
            if (!refId) throw new Error("no reference");
            const [t, r] = await Promise.all([
              bandsOf(scene.id, lat, lon),
              bandsOf(refId, lat, lon),
            ]);
            const wind =
              process.env.WIND === "dataset"
                ? meta.wind
                : await openMeteoWind(lat, lon, scene.datetime);
            const valid = new Uint8Array(P);
            for (let k = 0; k < P; k++)
              valid[k] =
                (process.env.MASK === "dataset"
                  ? demoRasters.valid[k]
                  : t.clear[k] >= CLOUD_SCORE_CLEAR_THRESHOLD) && t.six[4 * P + k] > 0
                  ? 1
                  : 0;
            const x = buildModelInput({
              target: t.six,
              background: r.six,
              validmask: valid,
              windUV: [wind.u, wind.v],
            });
            const ones = new Uint8Array(P).fill(1);
            const ps = await runPhases(x, async (v) => (await runModel(v, ones)).probability);
            const detect = (probability: Float32Array) =>
              computeDetection(
                {
                  meta: {
                    ...meta,
                    datetime: scene.datetime,
                    sza: t.props.sza,
                    vza: t.props.vza,
                    cloudPct: scene.cloudPct,
                    wind,
                    grid: t.grid,
                    validFraction: valid.reduce((a, b) => a + b, 0) / P,
                  },
                  rasters: rastersFromBands(t.six, r.six, valid, probability, P),
                },
                DEFAULT_PARAMS,
              ).detection;
            live = {
              single: detect(combine([ps[0]], "mean", valid)),
              mean: detect(combine(ps, "mean", valid)),
              max: detect(combine(ps, "max", valid)),
            };
          } catch (e) {
            console.log(`  ${meta.datetime.slice(0, 10)} ${(e as Error).message}`);
          }
        }
        const entry = (d: Detection | undefined) => ({
          outcome: outcome(d, !!label),
          kgH: d?.detected ? d.rateKgH : undefined,
        });
        rows.push({
          day: meta.datetime.slice(0, 10),
          imeo: label?.rateKgH || undefined,
          by: {
            demo: entry(demo),
            ...Object.fromEntries(MODES.map((m) => [m, entry(live[m])])),
          },
        });
      }
    };
    await Promise.all(Array.from({ length: 4 }, work));
    rows.sort((a, b) => a.day.localeCompare(b.day));
    if (process.env.DEBUG)
      for (const r of rows)
        console.log(
          `  ${r.day} IMEO ${Math.round(r.imeo ?? 0)}`,
          Object.entries(r.by)
            .map(([k, v]) => `${k} ${v.outcome} ${Math.round(v.kgH ?? 0)}`)
            .join(" | "),
        );
    console.log(`${slug}: ${rows.length} labelled scenes, ${labels.size} with a plume`);
    for (const who of ["demo", ...MODES]) console.log(`   ${summary(rows, who)}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
