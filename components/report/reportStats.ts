import { median } from "@/lib/processing/analytics";
import type { CatalogPlume, Detection } from "@/lib/types";

/** Rates more than this factor away from the site median are marked for manual review. */
export const REVIEW_FACTOR = 10;

/** Scene ids whose rate is implausibly far from the site's median, or came out as zero. */
export function ratesToReview(detections: Detection[]): Set<string> {
  const hits = detections.filter((d) => d.detected);
  const mid = median(hits.map((d) => d.rateKgH ?? 0)) ?? 0;
  return new Set(
    hits
      .filter((d) => {
        const q = d.rateKgH ?? 0;
        return q <= 0 || (mid > 0 && (q > mid * REVIEW_FACTOR || q < mid / REVIEW_FACTOR));
      })
      .map((d) => d.sceneId),
  );
}

/** The scene illustrated in the report: the detection whose rate is closest to the site median. */
export function typicalScene(detections: Detection[]): Detection | undefined {
  const hits = detections.filter((d) => d.detected);
  const mid = median(hits.map((d) => d.rateKgH ?? 0)) ?? 0;
  const gap = (d: Detection) => Math.abs((d.rateKgH ?? 0) - mid);
  return [...hits].sort((a, b) => gap(a) - gap(b))[0];
}

/**
 * Top of the timeline's rate axis (kg/h). Rates marked for review are left out, so that one broken
 * estimate does not flatten the rest; the chart draws those at the top edge with their value.
 */
export function axisTop(detections: Detection[], catalog: CatalogPlume[]): number {
  const review = ratesToReview(detections);
  const top = Math.max(
    1000,
    ...detections
      .filter((d) => d.detected && !review.has(d.sceneId))
      .map((d) => d.rateRangeKgH?.[1] ?? d.rateKgH ?? 0),
    ...catalog.map((c) => c.rateKgH ?? 0),
  );
  const step = [1000, 2000, 5000, 10_000, 20_000, 50_000].find((s) => top / s <= 6) ?? 100_000;
  return Math.ceil((top * 1.02) / step) * step;
}

export const axisStep = (top: number) =>
  [1000, 2000, 5000, 10_000, 20_000, 50_000].find((s) => top / s <= 6) ?? 100_000;
