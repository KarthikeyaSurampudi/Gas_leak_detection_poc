"use client";

import { CircleAlert, X } from "lucide-react";
import { useEffect, useRef } from "react";

import { explainFailure } from "@/lib/client/errors";

import { useAnalysis } from "./AnalysisProvider";

/** What went wrong in the last analysis: failures that stopped it, or scenes it had to skip. */
export function AnalysisAlert() {
  const a = useAnalysis();
  const { phase, errors } = a.status;
  // the run button sits far down the page: bring the explanation to the user
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (phase === "error") box.current?.scrollIntoView({ block: "center" });
  }, [phase]);
  if (!errors.length || phase === "loading" || phase === "running") return null;
  const failed = phase === "error";
  const { title, detail } = failed
    ? explainFailure(errors)
    : {
        title: `Finished with ${errors.length} ${errors.length === 1 ? "problem" : "problems"}`,
        detail: "Results below leave out whatever could not be read.",
      };
  const demo = a.activeDemo
    ? undefined
    : (a.demoIndex.find((d) => d.title === a.site.name) ?? a.demoIndex[0]);
  return (
    <div
      ref={box}
      className={`analysis-alert${failed ? " failed" : ""}`}
      role={failed ? "alert" : "status"}
    >
      <CircleAlert size={18} aria-hidden />
      <div>
        <strong>{title}</strong>
        <p>{detail}</p>
        <details>
          <summary>Technical details</summary>
          <ul>
            {errors.slice(0, 50).map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </details>
      </div>
      {failed && demo && (
        <button type="button" className="button" onClick={() => a.loadDemo(demo.slug)}>
          {demo.title === a.site.name ? "Back to the demo data" : "Open a demo site"}
        </button>
      )}
      <button type="button" className="icon-button" aria-label="Dismiss" onClick={a.dismissErrors}>
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}
