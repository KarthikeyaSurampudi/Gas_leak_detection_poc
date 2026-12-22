"use client";

import { mitigationCheck } from "@/lib/processing/analytics";
import type { Detection } from "@/lib/types";

import { Term } from "./Term";

const COLORS = {
  reduced: "text-green-700",
  "no change": "text-neutral-700",
  increased: "text-red-700",
  "insufficient data": "text-[color:var(--muted)]",
};

/** Mitigation check (T1-4): compare detection frequency and median rate before/after a date. */
export function MitigationCheck({
  detections,
  date,
  onDate,
}: {
  detections: Detection[];
  date: string | null;
  onDate: (d: string | null) => void;
}) {
  const r = date ? mitigationCheck(detections, `${date}T00:00:00Z`) : null;
  const fmt = (x: {
    clear: number;
    detections: number;
    frequency: number;
    medianRateKgH?: number;
  }) =>
    `${x.detections}/${x.clear} scenes (${Math.round(100 * x.frequency)}%), median ${x.medianRateKgH !== undefined ? `${(x.medianRateKgH / 1000).toFixed(2)} t/h` : "–"}`;
  return (
    <div className="surface mitigation-card">
      <div className="mitigation-heading">
        <span className="font-semibold">
          <Term k="mitigation">Mitigation check</Term>
        </span>
        <input
          type="date"
          aria-label="Intervention date"
          value={date ?? ""}
          onChange={(e) => onDate(e.target.value || null)}
          className="rounded border border-neutral-300 px-1"
        />
        {date && (
          <button className="text-button" onClick={() => onDate(null)}>
            Clear
          </button>
        )}
      </div>
      {!r ? (
        <p className="text-[color:var(--muted)]">
          Pick a repair or intervention date to compare emissions before and after it.
        </p>
      ) : (
        <>
          <p>
            Verdict: <span className={`font-semibold ${COLORS[r.verdict]}`}>{r.verdict}</span>
          </p>
          <p className="text-neutral-600">Before: {fmt(r.before)}</p>
          <p className="text-neutral-600">After: {fmt(r.after)}</p>
          {r.verdict === "insufficient data" && (
            <p className="text-[color:var(--muted)]">Needs ≥ 3 clear scenes on each side.</p>
          )}
        </>
      )}
    </div>
  );
}
