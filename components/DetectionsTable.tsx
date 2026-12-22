"use client";

import { useEffect, useRef } from "react";

import type { SceneRecord } from "@/lib/processing/record";
import type { Detection } from "@/lib/types";

import { Term } from "./Term";

const fmtRate = (d: Detection) =>
  d.rateKgH === undefined
    ? "–"
    : (d.rateKgH / 1000).toFixed(2) +
      (d.rateRangeKgH
        ? ` (${(d.rateRangeKgH[0] / 1000).toFixed(2)}–${(d.rateRangeKgH[1] / 1000).toFixed(2)})`
        : "");

const reasonText: Record<string, string> = {
  cloud: "excluded: cloud",
  "no-reference": "excluded: no reference",
  "gate-failed": "candidate rejected by gate",
};

export function DetectionsTable({
  detections,
  records,
  selectedId,
  onSelect,
}: {
  detections: Detection[];
  records: SceneRecord[];
  selectedId?: string | null;
  onSelect: (id: string) => void;
}) {
  const isDataset = records[0]?.meta.wind.source === "marss2l-dataset";
  const box = useRef<HTMLDivElement>(null);
  // Keep the selected row in sight when it was picked on the timeline or by the player. Scrolls the
  // table only, never the page.
  useEffect(() => {
    const el = box.current;
    const row = el?.querySelector<HTMLElement>("tr[data-selected]");
    if (!el || !row) return;
    const head = el.querySelector("thead")?.clientHeight ?? 0;
    const top = row.offsetTop - head;
    const bottom = row.offsetTop + row.offsetHeight;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
  }, [selectedId]);
  return (
    <div className="observations-table text-xs" ref={box}>
      <table className="w-full">
        <thead className="sticky top-0 bg-white text-left text-[color:var(--muted)]">
          <tr>
            <th className="py-1 pr-2">Date</th>
            <th className="pr-2">Plume</th>
            <th className="pr-2">
              <Term k="rate">Rate</Term> t/h <Term k="range">(±1σ)</Term>
            </th>
            <th className="pr-2">
              <Term k="confidence">Conf.</Term>
            </th>
            <th className="pr-2">
              <Term k="wind">Wind</Term>
            </th>
            <th>Scene</th>
          </tr>
        </thead>
        <tbody>
          {detections.map((d) => (
            <tr
              key={d.sceneId}
              onClick={() => onSelect(d.sceneId)}
              data-selected={d.sceneId === selectedId || undefined}
              className="cursor-pointer border-t border-neutral-100 hover:bg-neutral-50"
            >
              <td className="py-1 pr-2 whitespace-nowrap">
                <button
                  className="table-date"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelect(d.sceneId);
                  }}
                  aria-current={d.sceneId === selectedId ? "true" : undefined}
                >
                  {d.datetime.slice(0, 10)}
                </button>
              </td>
              <td className="pr-2">
                {d.detected ? (
                  <span className="detection-status">Yes</span>
                ) : d.excludedReason && d.excludedReason !== "gate-failed" ? (
                  <span className="text-[color:var(--muted)]">{reasonText[d.excludedReason]}</span>
                ) : (
                  <span
                    className="text-[color:var(--muted)]"
                    title={d.excludedReason ? reasonText[d.excludedReason] : undefined}
                  >
                    {d.excludedReason === "gate-failed" ? <Term k="gate">No*</Term> : "No"}
                  </span>
                )}
              </td>
              <td className="pr-2 whitespace-nowrap">{fmtRate(d)}</td>
              <td className="pr-2">
                {d.excludedReason === "cloud" ? "" : d.confidence.toFixed(2)}
              </td>
              <td className="pr-2 whitespace-nowrap">
                {d.wind.speed
                  ? `${d.wind.speed.toFixed(1)} m/s ${Math.round(d.wind.direction)}°`
                  : ""}
              </td>
              <td>
                {isDataset ? (
                  <span className="text-[color:var(--muted)]" title={d.sceneId}>
                    {d.sceneId.slice(0, 3)}
                  </span>
                ) : (
                  <a
                    className="text-blue-700 hover:underline"
                    target="_blank"
                    rel="noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    href={`https://browser.dataspace.copernicus.eu/?lat=${d.lat}&lng=${d.lon}&zoom=14&fromTime=${d.datetime.slice(0, 10)}T00:00:00.000Z&toTime=${d.datetime.slice(0, 10)}T23:59:59.999Z&datasetId=S2_L1C_CDAS`}
                  >
                    view
                  </a>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="table-note">
        * a candidate was found but failed the <Term k="gate">plume gate</Term> (area, source
        distance or wind direction).
      </p>
    </div>
  );
}
