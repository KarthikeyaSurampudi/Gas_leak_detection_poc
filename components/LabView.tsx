"use client";

import Link from "next/link";
import { useDeferredValue, useMemo, useState, type ReactNode } from "react";
import {
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { maskUrl } from "@/lib/client/render";
import { matchCatalog } from "@/lib/processing/analytics";
import {
  computeDetection,
  DEFAULT_PARAMS,
  iou,
  type DetectionParams,
} from "@/lib/processing/pipeline";
import type { CatalogSource } from "@/lib/types";

import { useAnalysis } from "./AnalysisProvider";
import { SummaryCard } from "./SummaryCard";
import { Timeline } from "./Timeline";
import { stretchUrl } from "./stretchUrl";
import { useSelected } from "./useSelected";
import { Term } from "./Term";

/** Lab (spec §14): threshold playground (T1-6), detector comparison (T1-5), validation view (T1-7). */
export function LabView() {
  const a = useAnalysis();
  // deferred: the sliders update immediately, the 60+ scene re-evaluation follows
  const p = useDeferredValue(a.labParams);
  const labDetections = useMemo(
    () => a.records.map((r) => computeDetection(r, p).detection),
    [a.records, p],
  );
  const other: DetectionParams = { ...p, detector: p.detector === "model" ? "mbmp" : "model" };
  const otherDetections = useMemo(
    () => a.records.map((r) => computeDetection(r, other).detection),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [a.records, p],
  );

  const sel = useSelected();

  return (
    <div className="workspace-page secondary-page">
      <div className="page-heading">
        <div>
          <h1>Detector lab</h1>
          <p className="site-meta">
            Tune detection thresholds and compare results against catalogue observations.
          </p>
        </div>
      </div>
      {!a.records.length ? (
        <div className="surface panel-empty">
          <div>
            <p>Load a demo site or run a location to compare detectors.</p>
            <Link className="button mt-3" href="/">
              Open Monitor
            </Link>
          </div>
        </div>
      ) : (
        <div className="lab-grid">
          <aside className="surface lab-controls space-y-3 text-xs">
            <h2 className="text-sm font-semibold">Threshold playground</h2>
            <p className="text-[color:var(--muted)]">
              Settings here are scoped to the Lab. Results recompute live from cached probability
              maps.
            </p>
            <div className="segmented">
              {(["model", "mbmp"] as const).map((d) => (
                <button
                  key={d}
                  onClick={() => a.setLabParams({ detector: d })}
                  aria-pressed={p.detector === d}
                >
                  {d === "model" ? <Term k="marss2l">Model</Term> : <Term k="mbmp">MBMP</Term>}
                </button>
              ))}
            </div>
            <Slider
              label={<Term k="probThreshold">Model probability threshold</Term>}
              value={p.probThreshold}
              min={0.05}
              max={0.95}
              step={0.05}
              onChange={(v) => a.setLabParams({ probThreshold: v })}
            />
            <Slider
              label={<Term k="mbmpThreshold">MBMP threshold (−Δratio)</Term>}
              value={p.mbmpThreshold}
              min={0.005}
              max={0.08}
              step={0.005}
              onChange={(v) => a.setLabParams({ mbmpThreshold: v })}
            />
            <Slider
              label={<Term k="minArea">Minimum plume area (px, 100 m² each)</Term>}
              value={p.minAreaPx}
              min={5}
              max={400}
              step={5}
              onChange={(v) => a.setLabParams({ minAreaPx: v })}
            />
            <Slider
              label={<Term k="sourceRadius">Source radius (m)</Term>}
              value={p.sourceRadiusM}
              min={50}
              max={1500}
              step={50}
              onChange={(v) => a.setLabParams({ sourceRadiusM: v })}
            />
            <Slider
              label={<Term k="windTolerance">Wind-angle tolerance (°)</Term>}
              value={p.windToleranceDeg}
              min={10}
              max={90}
              step={5}
              onChange={(v) => a.setLabParams({ windToleranceDeg: v })}
            />
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={a.labParams.rejectUpwind}
                onChange={(e) => a.setLabParams({ rejectUpwind: e.target.checked })}
              />
              <Term k="rejectUpwind">Reject upwind plumes</Term>
            </label>
            <div className="flex gap-2">
              <button className="button button-primary flex-1" onClick={a.applyLabToMonitor}>
                Apply to Monitor
              </button>
              <button className="button" onClick={() => a.setLabParams(DEFAULT_PARAMS)}>
                Reset
              </button>
            </div>
            <SummaryCard detections={labDetections} />
          </aside>
          <section className="min-w-0 space-y-4">
            <div className="surface lab-panel">
              <h2 className="text-sm font-semibold">
                Site timeline: {p.detector === "model" ? "model" : "MBMP"} compared with{" "}
                {other.detector === "model" ? "the model" : "MBMP"}
              </h2>
              <Timeline
                detections={labDetections}
                catalog={a.catalog}
                selectedId={sel?.record.meta.sceneId}
                onSelect={a.select}
                compare={{
                  label: `${other.detector === "model" ? "Model" : "MBMP"} detections`,
                  detections: otherDetections,
                }}
              />
            </div>
            <DetectorComparison />
            <ValidationView />
          </section>
        </div>
      )}
    </div>
  );
}

function Slider(props: {
  label: ReactNode;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block space-y-0.5">
      <span className="text-neutral-600">
        {props.label}: <b>{props.value}</b>
      </span>
      <input
        type="range"
        className="w-full"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </label>
  );
}

function MaskImg({ layers, title }: { layers: (string | null)[]; title: string }) {
  return (
    <figure className="space-y-1 text-center text-[11px] text-[color:var(--muted)]">
      <div className="relative aspect-square w-full overflow-hidden rounded">
        {layers.filter(Boolean).map((src, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={i}
            src={src!}
            alt={i === 0 ? title : ""}
            className="absolute inset-0 h-full w-full [image-rendering:pixelated]"
          />
        ))}
      </div>
      <figcaption>{title}</figcaption>
    </figure>
  );
}

function DetectorComparison() {
  const a = useAnalysis();
  const labParams = useDeferredValue(a.labParams);
  const sel = useSelected(labParams);
  const cmp = useMemo(() => {
    if (!sel?.record.rasters) return null;
    const model = computeDetection(sel.record, { ...labParams, detector: "model" });
    const mbmp = computeDetection(sel.record, { ...labParams, detector: "mbmp" });
    const { width: W, height: H } = sel.record.meta.grid;
    const both = new Uint8Array(W * H);
    for (let i = 0; i < both.length; i++)
      both[i] = (model.mask?.[i] ?? 0) | ((mbmp.mask?.[i] ?? 0) << 1);
    return {
      model,
      mbmp,
      iou: iou(model.mask, mbmp.mask),
      rgb: stretchUrl(sel.record.rasters.rgbTarget, W, H),
      mModel: model.mask ? maskUrl(model.mask, W, H, [168, 85, 247]) : null,
      mMbmp: mbmp.mask ? maskUrl(mbmp.mask, W, H, [245, 158, 11]) : null,
    };
  }, [sel, labParams]);
  if (!sel || !cmp) return null;
  const row = (name: string, d: typeof cmp.model) => (
    <tr>
      <td className="pr-3 whitespace-nowrap">{name}</td>
      <td className="pr-3 whitespace-nowrap">{d.detection.detected ? "yes" : "no"}</td>
      <td className="pr-3 whitespace-nowrap">
        {d.detection.areaM2 ? `${(d.detection.areaM2 / 1e4).toFixed(1)} ha` : "–"}
      </td>
      <td className="pr-3 whitespace-nowrap">
        {d.detection.rateKgH ? `${(d.detection.rateKgH / 1000).toFixed(2)} t/h` : "–"}
      </td>
      <td>{d.detection.confidence.toFixed(2)}</td>
    </tr>
  );
  return (
    <div className="surface lab-panel space-y-2 text-xs">
      <h2 className="text-sm font-semibold">
        Detector comparison · {sel.record.meta.datetime.slice(0, 10)}{" "}
        <span className="font-normal text-[color:var(--muted)]">
          (select a scene on the timeline)
        </span>
      </h2>
      <div className="comparison-body">
        <div className="mask-row">
          <MaskImg layers={[cmp.rgb, cmp.mModel]} title="Model mask (purple)" />
          <MaskImg layers={[cmp.rgb, cmp.mMbmp]} title="MBMP mask (amber)" />
          <MaskImg layers={[cmp.rgb, cmp.mMbmp, cmp.mModel]} title="Overlay" />
        </div>
        <div className="catalog-table">
          <table>
            <thead className="text-left text-[color:var(--muted)]">
              <tr>
                <th className="pr-3">Detector</th>
                <th className="pr-3">Plume</th>
                <th className="pr-3">Area</th>
                <th className="pr-3">Rate</th>
                <th>
                  <Term k="confidence">Conf.</Term>
                </th>
              </tr>
            </thead>
            <tbody>
              {row("MARS-S2L", cmp.model)}
              {row("MBMP", cmp.mbmp)}
            </tbody>
          </table>
          <p className="table-note">
            <Term k="iou">IoU</Term> between masks:{" "}
            {cmp.model.mask || cmp.mbmp.mask ? cmp.iou.toFixed(2) : "no mask from either detector"}
          </p>
        </div>
      </div>
    </div>
  );
}

function ValidationView() {
  const a = useAnalysis();
  const labParams = useDeferredValue(a.labParams);
  const dets = useMemo(
    () => a.records.map((r) => computeDetection(r, labParams).detection),
    [a.records, labParams],
  );
  const sources = [...new Set(a.catalog.map((c) => c.source))] as CatalogSource[];
  const [src, setSrc] = useState<CatalogSource | "all">("all");
  const cat = src === "all" ? a.catalog : a.catalog.filter((c) => c.source === src);
  const m = useMemo(() => matchCatalog(dets, cat), [dets, cat]);
  const pts = m.pairs
    .filter((p) => p.ref.rateKgH && p.ours.rateKgH)
    .map((p) => ({
      x: p.ref.rateKgH! / 1000,
      y: p.ours.rateKgH! / 1000,
      date: p.ours.datetime.slice(0, 10),
    }));
  const values = pts.flatMap((p) => [p.x, p.y]);
  const lo = Math.min(...values, 1) / 1.5;
  const hi = Math.max(...values, 10) * 1.5;
  const decades = [0.001, 0.01, 0.1, 1, 10, 100, 1000].filter((v) => v >= lo && v <= hi);
  return (
    <div className="surface lab-panel space-y-2 text-xs">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold">Validation vs catalogue (same site, ±1 day)</h2>
        <select
          value={src}
          onChange={(e) => setSrc(e.target.value as CatalogSource | "all")}
          aria-label="Catalogue source"
        >
          <option value="all">All sources</option>
          {sources.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>
      <p>
        <Term k="hits">Hits</Term> <b>{m.hits}</b> · <Term k="misses">misses</Term>{" "}
        <b>{m.misses.length}</b> (catalogue plume, clear S2 scene, no detection) ·{" "}
        <Term k="extras">extras</Term> <b>{m.extras.length}</b> (our detection, no catalogue plume)
        · not comparable {m.notComparable.length} (no clear S2 scene within ±1 day)
      </p>
      <div className="flex flex-wrap gap-4">
        <div className="h-[260px] w-full max-w-[300px]">
          <ResponsiveContainer>
            <ScatterChart margin={{ top: 8, right: 8, bottom: 16, left: 8 }}>
              <CartesianGrid stroke="#eee" />
              <XAxis
                dataKey="x"
                type="number"
                scale="log"
                domain={[lo, hi]}
                ticks={decades}
                fontSize={11}
                label={{ value: "Catalogue, t/h", position: "bottom", fontSize: 11 }}
              />
              <YAxis
                dataKey="y"
                type="number"
                scale="log"
                domain={[lo, hi]}
                ticks={decades}
                fontSize={11}
                label={{ value: "Ours, t/h", angle: -90, position: "insideLeft", fontSize: 11 }}
              />
              <Tooltip
                isAnimationActive={false}
                content={({ payload }) => {
                  const p = payload?.[0]?.payload as (typeof pts)[number] | undefined;
                  return p ? (
                    <div className="chart-tooltip">
                      <b>{p.date}</b>
                      <div>
                        Ours {p.y.toFixed(2)}, catalogue {p.x.toFixed(2)} t/h
                      </div>
                    </div>
                  ) : null;
                }}
              />
              <ReferenceLine
                segment={[
                  { x: lo, y: lo },
                  { x: hi, y: hi },
                ]}
                stroke="#999"
                strokeDasharray="4 2"
              />
              <Scatter data={pts} fill="#167968" isAnimationActive={false} />
            </ScatterChart>
          </ResponsiveContainer>
        </div>
        <div className="catalog-table validation-pairs">
          <table className="w-full">
            <thead className="text-[color:var(--muted)]">
              <tr>
                <th>Our date</th>
                <th>Source</th>
                <th>Ref. date</th>
                <th>Ours t/h</th>
                <th>Ref. t/h</th>
              </tr>
            </thead>
            <tbody>
              {m.pairs.map((p, i) => (
                <tr
                  key={i}
                  className="cursor-pointer border-t border-neutral-100 hover:bg-neutral-50"
                  onClick={() => a.select(p.ours.sceneId)}
                >
                  <td>
                    <button className="table-date">{p.ours.datetime.slice(0, 10)}</button>
                  </td>
                  <td>{p.ref.source}</td>
                  <td>{p.ref.datetime.slice(0, 10)}</td>
                  <td>{p.ours.rateKgH ? (p.ours.rateKgH / 1000).toFixed(2) : "–"}</td>
                  <td>{p.ref.rateKgH ? (p.ref.rateKgH / 1000).toFixed(2) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="text-[11px] text-[color:var(--muted)]">
        IMEO = analyst-validated MARS-S2L labels (demo sites only). Carbon Mapper rates come from
        other sensors/days, so expect scatter.
      </p>
    </div>
  );
}
