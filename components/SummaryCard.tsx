"use client";

import { siteSummary } from "@/lib/processing/analytics";
import { DETECTION_LIMIT_KGH } from "@/lib/processing/constants";
import type { Detection } from "@/lib/types";

import { ratesToReview } from "./report/reportStats";
import { Term } from "./Term";

/** Site summary card (T1-3) + the required "no plume" wording (spec §7.2). */
export function SummaryCard({ detections }: { detections: Detection[] }) {
  if (!detections.length) return null;
  const s = siteSummary(detections);
  // same rule as the site report: rates >10x off the median would dominate the total
  const review = ratesToReview(detections);
  const roughTotalT = siteSummary(detections.filter((d) => !review.has(d.sceneId))).roughTotalT;
  const excluded = detections.filter(
    (d) => d.excludedReason === "cloud" || d.excludedReason === "no-reference",
  );
  return (
    <div className="surface summary-card">
      <div className="flex items-center gap-2">
        <h2 className="font-semibold">Site summary</h2>
        {s.persistent && (
          <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-800">
            <Term k="persistent">persistent emitter</Term>
          </span>
        )}
      </div>
      {s.detections === 0 ? (
        <p>
          No plume detected above <Term k="detectionLimit">~{DETECTION_LIMIT_KGH / 1000} t/h</Term>{" "}
          on {s.clearScenes} clear scenes.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-x-3 gap-y-0.5">
          <span className="text-[color:var(--muted)]">Clear scenes analysed</span>
          <span>{s.clearScenes}</span>
          <span className="text-[color:var(--muted)]">Scenes with plume</span>
          <span>
            {s.detections} ({Math.round(100 * s.detectionFraction)}%)
          </span>
          <span className="text-[color:var(--muted)]">First / last detection</span>
          <span>
            {s.firstDetection?.slice(0, 10)} / {s.lastDetection?.slice(0, 10)}
          </span>
          <span className="text-[color:var(--muted)]">
            Median <Term k="rate">rate</Term>
          </span>
          <span>
            {s.medianRateKgH !== undefined ? `${(s.medianRateKgH / 1000).toFixed(2)} t/h` : "–"}
          </span>
          <span className="text-[color:var(--muted)]">
            <Term k="totalEmitted">Total emitted (rough)</Term>
          </span>
          <span title="rough: intermittent sampling">
            {roughTotalT !== undefined
              ? `~${Number(roughTotalT.toPrecision(2)).toLocaleString()} t`
              : "–"}{" "}
            <span className="text-[color:var(--muted)]">
              (rough: intermittent sampling
              {review.size > 0 &&
                `; ${review.size} implausible rate${review.size > 1 ? "s" : ""} left out`}
              )
            </span>
          </span>
        </div>
      )}
      {excluded.length > 0 && (
        <details className="text-[color:var(--muted)]">
          <summary>
            {excluded.length} date(s) <Term k="excluded">excluded</Term> (clouds / missing data)
          </summary>
          <p className="max-h-20 overflow-auto">
            {excluded.map((d) => d.datetime.slice(0, 10)).join(", ")}
          </p>
        </details>
      )}
      <p className="text-[11px] text-[color:var(--muted)]">
        Rates: <Term k="ime">IME</Term> method with MARS-S2L constants; <Term k="range">±1σ</Term>{" "}
        includes ±50 % wind uncertainty. <Term k="detectionLimit">Detection limit</Term> ≈ 1–2 t/h.
      </p>
    </div>
  );
}
