/**
 * Pre-computes demo sites → public/demo/<slug>/site.json + scenes/<sceneId>.bin (gzip).
 *
 * Source "marss2l" (default, no credentials): real Sentin-2 L1C tiles of the MARS-S2L test split
 * (target + IMEO-selected reference on the same 10 m UTM grid, CloudSEN12 cloud mask, ERA5-Land wind,
 * SZA/VZA) downloaded from huggingface.co/datasets/UNEP-IMEO/MARS-S2L. Each tile goes through the SAME
 * TypeScript preprocessing + ONNX inference as the browser. Detections are computed in the app from
 * these records, so the demo and live paths share all processing code.
 *
 * Usage:  pnpm precompute-demo [slug ...]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

import { fromArrayBuffer } from "geotiff";

import type { Affine } from "@/lib/geo";
import { getSession, MODEL_VERSION, runModel } from "@/lib/model/infer";
import { buildModelInput } from "@/lib/model/preprocess";
import { encodeRasters, rastersFromBands, type SceneMeta } from "@/lib/processing/record";
import { speedDirFromUv } from "@/lib/processing/wind";
import { catalog } from "@/lib/server/catalog";
import type { CatalogPlume } from "@/lib/types";

const ROOT = path.resolve(__dirname, "..");
const CACHE = path.join(ROOT, ".cache", "marss2l");
const OUT = path.join(ROOT, "public", "demo");
const HF = "https://huggingface.co/datasets/UNEP-IMEO/MARS-S2L/resolve/main/";

export type DemoSiteConfig = {
  slug: string;
  locationName: string;
  title: string;
  from: string;
  to: string;
  blurb: string;
};

export const SITES: DemoSiteConfig[] = [
  {
    slug: "yemen-y-1",
    locationName: "Y_1",
    title: "Yemen – oil & gas site Y-1",
    from: "2024-01-01",
    to: "2024-12-31",
    blurb:
      "A leak appears in early January 2024, continues intermittently for most of the year, then stops in December.",
  },
  {
    slug: "algeria-p2",
    locationName: "P2",
    title: "Algeria – oil & gas site P2",
    from: "2024-07-01",
    to: "2024-12-31",
    blurb: "Persistent emitter through the second half of 2024 that stops in late October.",
  },
  {
    slug: "turkmenistan-t-7",
    locationName: "T_7",
    title: "Turkmenistan – oil & gas site T-7",
    from: "2024-04-01",
    to: "2024-12-31",
    blurb: "Large persistent emissions in spring and summer 2024; no plumes after August.",
  },
];

// ------------------------------------------------------------------ helpers
export async function cached(rel: string): Promise<Buffer> {
  const p = path.join(CACHE, rel);
  if (existsSync(p)) return readFileSync(p);
  const res = await fetch(HF + rel.split("/").map(encodeURIComponent).join("/"));
  if (!res.ok) throw new Error(`HF ${res.status} for ${rel}`);
  const buf = Buffer.from(await res.arrayBuffer());
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, buf);
  return buf;
}

/** Minimal RFC-4180 CSV parser (quoted fields may contain commas/newlines). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') q = false;
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field || row.length) rows.push([...row, field]);
  const [header, ...body] = rows;
  return body
    .filter((r) => r.length === header.length)
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

export async function readTif(
  buf: Buffer,
): Promise<{ bands: (Uint16Array | Uint8Array)[]; w: number; h: number }> {
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  const tiff = await fromArrayBuffer(ab);
  const img = await tiff.getImage();
  const rasters = (await img.readRasters({ interleave: false })) as unknown as (
    Uint16Array | Uint8Array
  )[];
  return { bands: Array.from(rasters), w: img.getWidth(), h: img.getHeight() };
}

const tileDate = (tile: string) => {
  // S2A_MSIL1C_20240613T100031_N0510_... → 2024-06-13T10:00:31Z
  const m = tile.match(/_(\d{8})T(\d{6})_/);
  if (!m) return undefined;
  const [d, t] = [m[1], m[2]];
  return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}Z`;
};

async function pool<T>(items: T[], n: number, fn: (x: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i], i);
      }
    }),
  );
}

// ------------------------------------------------------------------ main
async function main() {
  const only = process.argv.slice(2);
  const sites = only.length ? SITES.filter((s) => only.includes(s.slug)) : SITES;
  console.log("loading test split metadata…");
  const csv = parseCsv((await cached("test.csv")).toString("utf8"));
  await getSession(new Uint8Array(readFileSync(path.join(ROOT, "public/models/marss2l.onnx"))));

  const index: object[] = existsSync(path.join(OUT, "index.json"))
    ? JSON.parse(readFileSync(path.join(OUT, "index.json"), "utf8")).sites.filter(
        (s: { slug: string }) => !sites.some((x) => x.slug === s.slug),
      )
    : [];

  for (const site of sites) {
    const rows = csv
      .filter((r) => r.location_name === site.locationName && r.satellite.startsWith("S2"))
      .map((r): Record<string, string> & { iso: string } => ({
        ...r,
        iso: new Date(r.tile_date.replace(" ", "T")).toISOString(),
      }))
      .filter((r) => r.iso >= site.from && r.iso <= `${site.to}T23:59:59Z`)
      .sort((a, b) => a.iso.localeCompare(b.iso));
    if (!rows.length) throw new Error(`no rows for ${site.locationName}`);
    const lat = Number(rows[0].lat);
    const lon = Number(rows[0].lon);
    const dir = path.join(OUT, site.slug);
    mkdirSync(path.join(dir, "scenes"), { recursive: true });
    console.log(`\n${site.slug}: ${rows.length} scenes at ${lat}, ${lon}`);

    const metas: SceneMeta[] = [];
    const labels: CatalogPlume[] = [];
    await pool(rows, 4, async (r, i) => {
      const [s2, cm] = await Promise.all([cached(r.s2path), cached(r.cloudmaskpath)]);
      const { bands, w, h } = await readTif(s2);
      const cloud = (await readTif(cm)).bands[0];
      const P = w * h;
      const target = new Uint16Array(6 * P);
      const bg = new Uint16Array(6 * P);
      for (let b = 0; b < 6; b++) {
        target.set(bands[b], b * P);
        bg.set(bands[6 + b], b * P);
      }
      const valid = new Uint8Array(P);
      let nValid = 0;
      for (let k = 0; k < P; k++) nValid += valid[k] = cloud[k] === 0 ? 1 : 0;
      const u = Number(r.wind_u);
      const v = Number(r.wind_v);
      const x = buildModelInput({
        target,
        background: bg,
        validmask: valid,
        windUV: [u, v],
        height: h,
        width: w,
      });
      const { probability } = await runModel(x, valid);
      const rasters = rastersFromBands(target, bg, valid, probability, P);
      writeFileSync(
        path.join(dir, "scenes", `${r.tile}.bin`),
        gzipSync(encodeRasters(rasters, w, h), { level: 9 }),
      );
      const transform = ["a", "b", "c", "d", "e", "f"].map((k) =>
        Number(r[`transform_${k}`]),
      ) as Affine;
      metas[i] = {
        sceneId: r.tile,
        datetime: r.iso,
        spacecraft: r.satellite,
        sza: Number(r.sza),
        vza: Number(r.vza),
        cloudPct: Math.round((100 - Number(r.percentage_clear)) * 10) / 10,
        referenceId: r.background_image_tile,
        referenceDatetime: tileDate(r.background_image_tile),
        wind: { u, v, ...speedDirFromUv(u, v), source: "marss2l-dataset" },
        grid: { crs: r.crs, transform, width: w, height: h },
        site: { lat, lon },
        validFraction: nValid / P,
        modelVersion: MODEL_VERSION,
      };
      if (r.isplume === "True") {
        labels.push({
          source: "IMEO",
          datetime: r.iso,
          lat,
          lon,
          rateKgH: r.ch4_fluxrate ? Number(r.ch4_fluxrate) : undefined,
          uncertaintyKgH: r.ch4_fluxrate_std ? Number(r.ch4_fluxrate_std) : undefined,
        });
      }
      let px = 0;
      for (let k = 0; k < P; k++) px += probability[k] > 0.5 ? 1 : 0;
      console.log(
        `  [${i + 1}/${rows.length}] ${r.iso.slice(0, 10)} clear=${r.percentage_clear} label=${r.isplume} px>0.5=${px}`,
      );
    });

    let external: CatalogPlume[] = [];
    try {
      const c = await catalog(lat, lon, 5, site.from, site.to);
      external = c.plumes;
      if (c.errors.length) console.warn("  catalogue errors:", c.errors);
    } catch (e) {
      console.warn("  catalogue failed:", (e as Error).message);
    }
    labels.sort((a, b) => a.datetime.localeCompare(b.datetime));
    const siteJson = {
      slug: site.slug,
      title: site.title,
      blurb: site.blurb,
      lat,
      lon,
      from: site.from,
      to: site.to,
      source:
        "MARS-S2L test split (UNEP-IMEO, CC BY-NC-SA 4.0), MARS-S2L model run with onnxruntime",
      modelVersion: MODEL_VERSION,
      scenes: metas,
      catalog: [...external, ...labels],
    };
    writeFileSync(path.join(dir, "site.json"), JSON.stringify(siteJson));
    index.push({
      slug: site.slug,
      title: site.title,
      blurb: site.blurb,
      lat,
      lon,
      from: site.from,
      to: site.to,
      nScenes: metas.length,
    });
    console.log(`  catalogue: ${external.length} external plumes, ${labels.length} IMEO labels`);
  }
  writeFileSync(path.join(OUT, "index.json"), JSON.stringify({ sites: index }, null, 1));
  console.log("\ndone →", OUT);
}

// Only when run directly: precompute-inputs.ts imports the helpers above.
if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
