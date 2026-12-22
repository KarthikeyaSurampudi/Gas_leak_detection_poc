/**
 * Per-scene detection (spec §6.1), pure and cheap: SceneRecord + params → Detection.
 * Inference already happened when the record was built (probability map stored), so Lab sliders
 * and detector switching recompute everything here without new network calls or inference.
 */
import { lonLatToPixel, pixelAreaM2, PIXEL_M } from "@/lib/geo";
import type { Detection } from "@/lib/types";

import { binaryConnectedPrediction, sceneScore } from "./components";
import { applyGate, DEFAULT_GATE, type ComponentInfo, type GateParams } from "./gate";
import { fluxRate } from "./ime";
import { maskToGeoJSON } from "./maskGeo";
import { mbmpCandidates, ratioIL } from "./mbmp";
import type { SceneRecord } from "./record";
import { deltaXch4 } from "./retrieval";

export type DetectorKind = "model" | "mbmp";

export type DetectionParams = GateParams & {
  detector: DetectorKind;
  /** model probability threshold (marss2l: 0.5) */
  probThreshold: number;
  /** MBMP detector: smoothed (ratio − 1) must be below −mbmpThreshold */
  mbmpThreshold: number;
  /** minimum fraction of clear pixels in the tile to analyse the scene */
  minValidFraction: number;
};

export const DEFAULT_PARAMS: DetectionParams = {
  ...DEFAULT_GATE,
  detector: "model",
  probThreshold: 0.5,
  mbmpThreshold: 0.03,
  minValidFraction: 0.5,
};

export type DetectionDetail = {
  detection: Detection;
  /** final (gated) plume mask */
  mask?: Uint8Array;
  /** candidate mask before the gate */
  candidate?: Uint8Array;
  /** MBMP ratio image (plume excluded from the normalisation when a plume was found) */
  mbmp?: Float32Array;
  components?: ComponentInfo[];
};

/**
 * Memoised per scene record (records are immutable once built). Work that does not depend on the
 * parameters (valid fraction, probability map, MBMP image) is computed once; candidate masks are
 * cached per threshold; full results per parameter set. Callers must treat results as read-only.
 */
type RecordCache = {
  validFraction: number;
  prob?: Float32Array;
  /** model scene score per minAreaPx (independent of the probability threshold) */
  modelScore: Map<number, number>;
  mbmpRaw?: Float32Array;
  candidates: Map<string, { candidate: Uint8Array; confidence: number }>;
  results: Map<string, DetectionDetail>;
  /** ΔXCH4 → IME → rate, keyed by a hash of the final mask */
  quantification: Map<string, { mbmp: Float32Array; fields: Partial<Detection> }>;
};
const cache = new WeakMap<SceneRecord, RecordCache>();
// small LRU-ish bounds: a detected result holds ~250 kB (masks + MBMP image)
const MAX_RESULTS_PER_RECORD = 4;
const MAX_CANDIDATES_PER_RECORD = 6;

function remember<V>(m: Map<string, V>, key: string, value: V, max: number): V {
  if (m.size >= max) m.delete(m.keys().next().value!);
  m.set(key, value);
  return value;
}

function paramsKey(p: DetectionParams): string {
  return [
    p.detector,
    p.probThreshold,
    p.mbmpThreshold,
    p.minAreaPx,
    p.sourceRadiusM,
    p.windToleranceDeg,
    p.rejectUpwind,
    p.minValidFraction,
  ].join("|");
}

export function computeDetection(record: SceneRecord, params: DetectionParams): DetectionDetail {
  let c = cache.get(record);
  if (!c) {
    c = {
      validFraction: validFraction(record),
      modelScore: new Map(),
      candidates: new Map(),
      results: new Map(),
      quantification: new Map(),
    };
    cache.set(record, c);
  }
  const key = paramsKey(params);
  const hit = c.results.get(key);
  if (hit) return hit;
  return remember(c.results, key, computeUncached(record, params, c), MAX_RESULTS_PER_RECORD);
}

function validFraction(record: SceneRecord): number {
  const r = record.rasters;
  if (!r) return 0;
  let n = 0;
  for (let i = 0; i < r.valid.length; i++) n += r.valid[i];
  return n / r.valid.length;
}

function computeUncached(
  record: SceneRecord,
  params: DetectionParams,
  c: RecordCache,
): DetectionDetail {
  const { meta, rasters } = record;
  const base: Detection = {
    sceneId: meta.sceneId,
    datetime: meta.datetime,
    lat: meta.site.lat,
    lon: meta.site.lon,
    detected: false,
    confidence: 0,
    wind: { speed: meta.wind.speed, direction: meta.wind.direction, source: meta.wind.source },
    rateMethod: "none",
    detector: params.detector === "model" ? "marss2l-onnx" : "mbmp",
  };
  if (meta.excludedReason || !rasters) {
    return { detection: { ...base, excludedReason: meta.excludedReason ?? "no-reference" } };
  }
  const { width: W, height: H } = meta.grid;
  const P = W * H;
  if (c.validFraction < params.minValidFraction) {
    return { detection: { ...base, excludedReason: "cloud" } };
  }

  // 1. candidate mask + confidence
  const mbmpRaw = (c.mbmpRaw ??= ratioIL(rasters.ratioTarget, rasters.ratioRef, rasters.valid));
  const candKey =
    params.detector === "model"
      ? `m|${params.probThreshold}|${params.minAreaPx}`
      : `b|${params.mbmpThreshold}`;
  const { candidate, confidence } =
    c.candidates.get(candKey) ??
    remember(
      c.candidates,
      candKey,
      candidateMask(rasters, mbmpRaw, H, W, params, c),
      MAX_CANDIDATES_PER_RECORD,
    );

  // 2. plume gate
  const sourcePx = lonLatToPixel(meta.grid, meta.site.lon, meta.site.lat);
  const { mask, components } = applyGate(candidate, H, W, PIXEL_M, sourcePx, meta.wind, params);
  let npix = 0;
  for (let i = 0; i < P; i++) npix += mask[i];
  const anyCandidate = components.length > 0;
  if (npix === 0) {
    return {
      detection: { ...base, confidence, excludedReason: anyCandidate ? "gate-failed" : undefined },
      candidate,
      mbmp: mbmpRaw,
      components,
    };
  }

  // 3. ΔXCH4 (MBMP recomputed with the plume excluded from normalisation) → IME → Q
  //    Depends only on the final mask, so gate-only parameter changes that keep the same mask reuse it.
  const maskKey = maskHash(mask);
  let q = c.quantification.get(maskKey);
  if (!q) {
    const mbmp = ratioIL(rasters.ratioTarget, rasters.ratioRef, rasters.valid, mask);
    const dx = deltaXch4(mbmp, meta.spacecraft, meta.sza, meta.vza);
    const area = pixelAreaM2(meta.grid);
    const f = fluxRate(dx, mask, meta.wind.speed, area, { seed: hashSeed(meta.sceneId) });
    q = remember(
      c.quantification,
      maskKey,
      {
        mbmp,
        fields: {
          maskGeoJSON: maskToGeoJSON(mask, meta.grid, {
            sceneId: meta.sceneId,
            datetime: meta.datetime,
          }),
          areaM2: f.areaM2,
          imeKg: f.imeKg,
          rateKgH: f.Q,
          rateRangeKgH: [Math.max(0, f.Q - f.sigmaQ), f.Q + f.sigmaQ],
          rateMethod: "marss2l",
        },
      },
      MAX_RESULTS_PER_RECORD,
    );
  }
  const detection: Detection = { ...base, detected: true, confidence, ...q.fields };
  return { detection, mask, candidate, mbmp: q.mbmp, components };
}

function candidateMask(
  rasters: NonNullable<SceneRecord["rasters"]>,
  mbmpRaw: Float32Array,
  H: number,
  W: number,
  params: DetectionParams,
  c: RecordCache,
): { candidate: Uint8Array; confidence: number } {
  const P = H * W;
  if (params.detector === "model") {
    if (!c.prob) {
      c.prob = new Float32Array(P);
      for (let i = 0; i < P; i++) c.prob[i] = rasters.prob[i] / 255;
    }
    // threshold only; the area filter is part of the gate so it is reported as a gate reason
    let score = c.modelScore.get(params.minAreaPx);
    if (score === undefined) {
      score = Math.max(0, Math.min(1, sceneScore(c.prob, H, W, params.minAreaPx)));
      if (c.modelScore.size >= MAX_CANDIDATES_PER_RECORD) c.modelScore.clear();
      c.modelScore.set(params.minAreaPx, score);
    }
    return {
      candidate: binaryConnectedPrediction(c.prob, H, W, params.probThreshold, 1),
      confidence: score,
    };
  }
  const { mask, smoothed } = mbmpCandidates(mbmpRaw, rasters.valid, H, W, params.mbmpThreshold);
  let depth = 0;
  let n = 0;
  for (let i = 0; i < P; i++)
    if (mask[i]) {
      depth -= smoothed[i];
      n++;
    }
  return { candidate: mask, confidence: n ? Math.min(1, depth / n / 0.05) : 0 };
}

/** Exact identity of a mask: pixel count + two independent FNV-1a hashes of the set indices. */
function maskHash(mask: Uint8Array): string {
  let h1 = 2166136261;
  let h2 = 5381;
  let n = 0;
  for (let i = 0; i < mask.length; i++)
    if (mask[i]) {
      n++;
      h1 = Math.imul(h1 ^ i, 16777619);
      h2 = (Math.imul(h2, 33) + i) | 0;
    }
  return `${n}:${h1 >>> 0}:${h2 >>> 0}`;
}

function hashSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Intersection-over-union of two masks. */
export function iou(a?: Uint8Array, b?: Uint8Array): number {
  if (!a || !b) return 0;
  let inter = 0;
  let uni = 0;
  for (let i = 0; i < a.length; i++) {
    inter += a[i] & b[i];
    uni += a[i] | b[i];
  }
  return uni ? inter / uni : 0;
}
