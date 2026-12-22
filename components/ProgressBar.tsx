"use client";

import { useAnalysis } from "./AnalysisProvider";

/** Progress of the current load or run. What went wrong is explained by AnalysisAlert. */
export function ProgressBar() {
  const { status } = useAnalysis();
  if (status.phase === "idle") return null;
  const failed = status.phase === "error";
  const pct = status.total
    ? (100 * status.done) / status.total
    : failed || status.phase === "done"
      ? 100
      : 5;
  const text = failed
    ? "Analysis failed. The reason is shown at the top of the page."
    : (status.message ??
      (status.phase === "done"
        ? `${status.total} scenes ready`
        : `${status.done} / ${status.total} scenes`));
  return (
    <div className="analysis-progress space-y-1 text-xs" role="status">
      <div className="h-1.5 overflow-hidden rounded bg-neutral-200">
        <div
          className={`h-full ${failed ? "bg-red-700" : "bg-teal-700"} transition-all`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className={failed ? "text-red-800" : "text-neutral-600"}>
        {text.charAt(0).toUpperCase() + text.slice(1)}
      </p>
    </div>
  );
}
