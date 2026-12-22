/**
 * Site-level analytics on top of per-scene detections: summary card (T1-3), mitigation check (T1-4),
 * catalogue matching for validation (T1-7), reference-scene selection.
 */
import { haversineM } from "@/lib/geo";
import type { CatalogPlume, Detection, Scene } from "@/lib/types";

const DAY = 86_400_000;
const t = (iso: string) => new Date(iso).getTime();
const isClear = (d: Detection) => !d.excludedReason || d.excludedReason === "gate-failed";

export function median(xs: number[]): number | undefined {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export type SiteSummary = {
  clearScenes: number;
  excluded: number;
  detections: number;
  detectionFraction: number;
  firstDetection?: string;
  lastDetection?: string;
  medianRateKgH?: number;
  persistent: boolean;
  /** rough total mass [t]: trapezoid over the time series of rates (non-detections count as 0) */
  roughTotalT?: number;
};

/** Persistent emitter: detected on ≥ 50 % of clear scenes over a span of ≥ 3 months (spec T1-3). */
export function isPersistent(dets: Detection[]): boolean {
  const clear = dets.filter(isClear);
  if (!clear.length) return false;
  const hits = clear.filter((d) => d.detected);
  if (hits.length / clear.length < 0.5) return false;
  const times = clear.map((d) => t(d.datetime));
  return Math.max(...times) - Math.min(...times) >= 90 * DAY;
}

export function siteSummary(dets: Detection[]): SiteSummary {
  const clear = dets.filter(isClear).sort((a, b) => t(a.datetime) - t(b.datetime));
  const hits = clear.filter((d) => d.detected);
  let total = 0;
  for (let i = 1; i < clear.length; i++) {
    const q0 = clear[i - 1].rateKgH ?? 0;
    const q1 = clear[i].rateKgH ?? 0;
    total += (((q0 + q1) / 2) * (t(clear[i].datetime) - t(clear[i - 1].datetime))) / 3_600_000;
  }
  return {
    clearScenes: clear.length,
    excluded: dets.length - clear.length,
    detections: hits.length,
    detectionFraction: clear.length ? hits.length / clear.length : 0,
    firstDetection: hits[0]?.datetime,
    lastDetection: hits[hits.length - 1]?.datetime,
    medianRateKgH: median(hits.map((d) => d.rateKgH ?? 0)),
    persistent: isPersistent(dets),
    roughTotalT: clear.length > 1 ? total / 1000 : undefined,
  };
}

export type MitigationVerdict = "reduced" | "no change" | "increased" | "insufficient data";
export type MitigationResult = {
  verdict: MitigationVerdict;
  before: { clear: number; detections: number; frequency: number; medianRateKgH?: number };
  after: { clear: number; detections: number; frequency: number; medianRateKgH?: number };
};

/**
 * Compares before/after an intervention date. Needs ≥ 3 clear scenes on each side.
 * "reduced" if the detection frequency falls by ≥ 0.3 (absolute) or the median rate falls by ≥ 50 %;
 * "increased" for the symmetric case; otherwise "no change".
 */
export function mitigationCheck(
  dets: Detection[],
  interventionIso: string,
  minScenes = 3,
): MitigationResult {
  const tc = t(interventionIso);
  const side = (xs: Detection[]) => {
    const clear = xs.filter(isClear);
    const hits = clear.filter((d) => d.detected);
    return {
      clear: clear.length,
      detections: hits.length,
      frequency: clear.length ? hits.length / clear.length : 0,
      medianRateKgH: median(hits.map((d) => d.rateKgH ?? 0)),
    };
  };
  const before = side(dets.filter((d) => t(d.datetime) < tc));
  const after = side(dets.filter((d) => t(d.datetime) >= tc));
  if (before.clear < minScenes || after.clear < minScenes) {
    return { verdict: "insufficient data", before, after };
  }
  const df = after.frequency - before.frequency;
  const rb = before.medianRateKgH ?? 0;
  const ra = after.medianRateKgH ?? 0;
  let verdict: MitigationVerdict = "no change";
  if (df <= -0.3 || (rb > 0 && ra <= 0.5 * rb && df <= 0)) verdict = "reduced";
  else if (df >= 0.3 || (rb > 0 && ra >= 2 * rb && df >= 0)) verdict = "increased";
  return { verdict, before, after };
}

export type MatchResult = {
  pairs: { ours: Detection; ref: CatalogPlume; dtDays: number; distM: number }[];
  hits: number;
  /** catalogue plumes with no detection of ours (only counted when we had a clear scene within ±1 day) */
  misses: CatalogPlume[];
  /** our detections with no catalogue plume within ±1 day */
  extras: Detection[];
  /** catalogue plumes with no clear S2 scene within ±1 day (not comparable) */
  notComparable: CatalogPlume[];
};

/** Match our detections with catalogue plumes: same site (≤ maxDistM), |Δt| ≤ maxDays (spec T1-7: ±1 day). */
export function matchCatalog(
  dets: Detection[],
  catalog: CatalogPlume[],
  maxDays = 1,
  maxDistM = 5000,
): MatchResult {
  const clear = dets.filter(isClear);
  const ours = clear.filter((d) => d.detected);
  const used = new Set<Detection>();
  const pairs: MatchResult["pairs"] = [];
  const misses: CatalogPlume[] = [];
  const notComparable: CatalogPlume[] = [];
  for (const ref of catalog) {
    const near = (d: Detection) =>
      Math.abs(t(d.datetime) - t(ref.datetime)) <= maxDays * DAY &&
      haversineM(d.lon, d.lat, ref.lon, ref.lat) <= maxDistM;
    const cand = ours
      .filter((d) => !used.has(d) && near(d))
      .sort(
        (a, b) =>
          Math.abs(t(a.datetime) - t(ref.datetime)) - Math.abs(t(b.datetime) - t(ref.datetime)),
      );
    if (cand.length) {
      used.add(cand[0]);
      pairs.push({
        ours: cand[0],
        ref,
        dtDays: (t(cand[0].datetime) - t(ref.datetime)) / DAY,
        distM: haversineM(cand[0].lon, cand[0].lat, ref.lon, ref.lat),
      });
    } else if (clear.some(near)) misses.push(ref);
    else notComparable.push(ref);
  }
  const extras = ours.filter(
    (d) =>
      !used.has(d) &&
      !catalog.some(
        (c) =>
          Math.abs(t(d.datetime) - t(c.datetime)) <= maxDays * DAY &&
          haversineM(d.lon, d.lat, c.lon, c.lat) <= maxDistM,
      ),
  );
  return { pairs, hits: pairs.length, misses, extras, notComparable };
}

/**
 * Reference ("background") scene: clear, different date, prefer same relative orbit, closest in time,
 * prefer within ±60 days. Mirrors the spirit of marss2l BackgroundImageSelector (simplified).
 */
export function selectReference<S extends Scene & { orbit?: number }>(
  target: S,
  candidates: S[],
  maxCloudPct = 10,
): S | undefined {
  const day = (s: string) => s.slice(0, 10);
  const ok = candidates.filter(
    (c) =>
      c.id !== target.id && day(c.datetime) !== day(target.datetime) && c.cloudPct <= maxCloudPct,
  );
  const score = (c: S) => {
    const dt = Math.abs(t(c.datetime) - t(target.datetime)) / DAY;
    return dt + (c.orbit !== undefined && c.orbit === target.orbit ? 0 : 30) + (dt > 60 ? 1000 : 0);
  };
  return ok.sort((a, b) => score(a) - score(b))[0];
}
