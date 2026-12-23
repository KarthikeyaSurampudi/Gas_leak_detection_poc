"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  CartesianGrid,
  ErrorBar,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { monthTicks, timelineScale, type ScaleMode } from "@/lib/client/timelineScale";
import type { CatalogPlume, CatalogSource, Detection } from "@/lib/types";

type Point = {
  t: number;
  y: number;
  err?: [number, number];
  /** tooltip lines */
  title: string;
  text: string;
  sceneId?: string;
};

const DAY = 86_400_000;
const fmtDate = (t: number) => new Date(t).toISOString().slice(0, 10);
const fmtMonth = (t: number) =>
  new Date(t).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
const tph = (kgH: number) => `${(kgH / 1000).toFixed(2)} t/h`;

// Filled marks are ours, outlined marks come from catalogues.
const OURS = "#007a96";
const OTHER = "#b45309";
const NEUTRAL = "#6b7780";
const CATALOG: Record<CatalogSource, { color: string; name: string }> = {
  EMIT: { color: "#7c3aed", name: "EMIT" },
  CarbonMapper: { color: "#c2410c", name: "Carbon Mapper" },
  IMEO: { color: "#4d7c0f", name: "IMEO label" },
};

type MarkProps = { cx?: number; cy?: number };
const dot = ({ cx = 6, cy = 6 }: MarkProps) => <circle cx={cx} cy={cy} r={4.5} fill={OURS} />;
const diamond = ({ cx = 6, cy = 6 }: MarkProps) => (
  <path d={`M${cx} ${cy - 5.5}l5.5 5.5l-5.5 5.5l-5.5 -5.5z`} fill={OTHER} />
);
const cross = ({ cx = 6, cy = 6 }: MarkProps) => (
  <path
    d={`M${cx - 3.5} ${cy}h7M${cx} ${cy - 3.5}v7`}
    stroke={NEUTRAL}
    strokeWidth={1.8}
    // invisible fill area: easier to click than the thin lines
    fill="none"
    pointerEvents="all"
  />
);
const triangle = ({ cx = 6, cy = 6 }: MarkProps) => (
  <path d={`M${cx} ${cy - 4.5}l4.5 8h-9z`} fill="#ffffff" stroke={NEUTRAL} strokeWidth={1.2} />
);
const square = (color: string) =>
  function Square({ cx = 6, cy = 6 }: MarkProps) {
    return (
      <rect
        x={cx - 4.5}
        y={cy - 4.5}
        width={9}
        height={9}
        fill="none"
        stroke={color}
        strokeWidth={1.8}
      />
    );
  };
const CATALOG_SHAPES = {
  EMIT: square(CATALOG.EMIT.color),
  CarbonMapper: square(CATALOG.CarbonMapper.color),
  IMEO: square(CATALOG.IMEO.color),
};
const ring = ({ cx = 0, cy = 0 }: MarkProps) => (
  <circle cx={cx} cy={cy} r={9} fill="none" stroke="#0c2631" strokeWidth={2} />
);

/**
 * Emission-rate timeline: our detections (with ±1σ range), scenes without a plume, excluded scenes
 * and catalogue plumes. One extreme day would flatten a linear axis, so the axis is logarithmic
 * unless the user switches; both show every point.
 */
export function Timeline({
  detections,
  catalog,
  selectedId,
  onSelect,
  marker,
  compare,
  height = 230,
}: {
  detections: Detection[];
  catalog: CatalogPlume[];
  selectedId?: string | null;
  onSelect?: (sceneId: string) => void;
  marker?: string | null;
  compare?: { label: string; detections: Detection[] };
  height?: number;
}) {
  const [mode, setMode] = useState<ScaleMode>("log");
  const data = useMemo(() => {
    const t = (iso: string) => new Date(iso).getTime();
    const rated = (ds: Detection[]) => ds.filter((d) => d.detected && d.rateKgH !== undefined);
    const scale = timelineScale(
      mode,
      [
        ...rated(detections).map((d) => d.rateKgH!),
        ...rated(compare?.detections ?? []).map((d) => d.rateKgH!),
        ...catalog.flatMap((c) => (c.rateKgH === undefined ? [] : [c.rateKgH])),
      ],
      rated(detections).map((d) => d.rateRangeKgH?.[1] ?? 0),
      catalog.some((c) => c.rateKgH === undefined),
    );
    const ours: Point[] = [];
    const none: Point[] = [];
    const excluded: Point[] = [];
    for (const d of detections) {
      const p = { t: t(d.datetime), sceneId: d.sceneId, title: d.datetime.slice(0, 10) };
      if (d.detected && d.rateKgH !== undefined) {
        const [lo, hi] = d.rateRangeKgH ?? [d.rateKgH, d.rateKgH];
        ours.push({
          ...p,
          y: d.rateKgH,
          err: [d.rateKgH - Math.max(lo, Math.min(scale.floor, d.rateKgH)), hi - d.rateKgH],
          text: `${tph(d.rateKgH)} (${(lo / 1000).toFixed(2)}–${(hi / 1000).toFixed(2)})`,
        });
      } else if (d.excludedReason === "cloud" || d.excludedReason === "no-reference")
        excluded.push({
          ...p,
          y: scale.none,
          text: d.excludedReason === "cloud" ? "Excluded: cloud" : "Excluded: no reference scene",
        });
      else none.push({ ...p, y: scale.none, text: "No plume found" });
    }
    const cat: Partial<Record<CatalogSource, Point[]>> = {};
    for (const c of catalog)
      (cat[c.source] ??= []).push({
        t: t(c.datetime),
        y: c.rateKgH ?? scale.noRate,
        title: `${c.datetime.slice(0, 10)}, ${CATALOG[c.source].name}`,
        text: c.rateKgH === undefined ? "Plume, no published rate" : tph(c.rateKgH),
      });
    const cmp: Point[] = rated(compare?.detections ?? []).map((d) => ({
      t: t(d.datetime),
      y: d.rateKgH!,
      sceneId: d.sceneId,
      title: `${d.datetime.slice(0, 10)}, ${compare!.label}`,
      text: tph(d.rateKgH!),
    }));
    const times = [...ours, ...none, ...excluded, ...cmp, ...Object.values(cat).flat()].map(
      (p) => p.t,
    );
    const first = Math.min(...times);
    const last = Math.max(...times);
    const pad = Math.max(2 * DAY, (30 * DAY - (last - first)) / 2);
    const x: [number, number] = [first - pad, last + pad];
    let months = monthTicks(...x);
    if (months.length < 2) months = [x[0] + 2 * DAY, (x[0] + x[1]) / 2, x[1] - 2 * DAY];
    return { scale, ours, none, excluded, cat, cmp, x, months };
  }, [detections, catalog, compare, mode]);

  const { scale } = data;
  const tickLabel = new Map(scale.ticks.map((k) => [k.value, k.label]));
  const selected = [...data.ours, ...data.none, ...data.excluded].find(
    (p) => p.sceneId === selectedId,
  );
  const click = (p: { payload?: Point }) => p?.payload?.sceneId && onSelect?.(p.payload.sceneId);
  const shortRange = data.x[1] - data.x[0] < 70 * DAY;

  return (
    <>
      <div className="chart-controls">
        <ul className="chart-legend" aria-label="Legend">
          <Key mark={dot({})} label="Our detections (±1σ)" />
          {compare && <Key mark={diamond({})} label={compare.label} />}
          {(Object.keys(data.cat) as CatalogSource[]).map((s) => (
            <Key key={s} mark={CATALOG_SHAPES[s]({})} label={CATALOG[s].name} />
          ))}
          <Key mark={cross({})} label="No plume" />
          {data.excluded.length > 0 && <Key mark={triangle({})} label="Excluded" />}
        </ul>
        <div className="segmented" role="group" aria-label="Rate axis">
          {(["log", "linear"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>
              {m === "log" ? "Log scale" : "Linear"}
            </button>
          ))}
        </div>
      </div>
      <ResponsiveContainer width="100%" height={height}>
        <ScatterChart margin={{ top: 8, right: 18, bottom: 2, left: 6 }}>
          <CartesianGrid vertical={false} stroke="#dfeaee" />
          <XAxis
            dataKey="t"
            type="number"
            domain={data.x}
            ticks={data.months}
            tickFormatter={shortRange ? fmtDate : fmtMonth}
            tickLine={false}
            axisLine={false}
            fontSize={11}
            tick={{ fill: "#4a626d" }}
          />
          <YAxis
            dataKey="y"
            type="number"
            scale={mode}
            domain={scale.domain}
            // timelineScale already makes room for every point; keep recharts from re-deriving it
            allowDataOverflow
            ticks={scale.ticks.map((k) => k.value)}
            tickFormatter={(v: number) => tickLabel.get(v) ?? ""}
            interval={0}
            fontSize={11}
            width={56}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "#4a626d" }}
            label={{
              value: "t/h",
              angle: -90,
              position: "insideLeft",
              fontSize: 11,
              fill: "#4a626d",
            }}
          />
          <Tooltip
            isAnimationActive={false}
            content={({ payload }) => {
              const p = payload?.[0]?.payload as Point | undefined;
              if (!p) return null;
              return (
                <div className="chart-tooltip">
                  <b>{p.title}</b>
                  <div>{p.text}</div>
                </div>
              );
            }}
          />
          {selected && <ReferenceLine x={selected.t} stroke="#0c2631" strokeDasharray="4 2" />}
          {marker && (
            <ReferenceLine
              x={new Date(marker).getTime()}
              stroke="#b91c1c"
              label={{
                value: "intervention",
                fontSize: 11,
                fill: "#b91c1c",
                position: "insideTopLeft",
              }}
            />
          )}
          <Scatter
            data={data.none}
            onClick={click}
            cursor="pointer"
            shape={cross}
            isAnimationActive={false}
          />
          <Scatter
            data={data.excluded}
            onClick={click}
            cursor="pointer"
            shape={triangle}
            isAnimationActive={false}
          />
          <Scatter
            data={data.ours}
            onClick={click}
            cursor="pointer"
            shape={dot}
            isAnimationActive={false}
          >
            <ErrorBar dataKey="err" direction="y" stroke={OURS} width={3} strokeOpacity={0.6} />
          </Scatter>
          {compare && (
            <Scatter
              data={data.cmp}
              onClick={click}
              cursor="pointer"
              shape={diamond}
              isAnimationActive={false}
            />
          )}
          {(Object.keys(data.cat) as CatalogSource[]).map((s) => (
            <Scatter
              key={s}
              data={data.cat[s]}
              shape={CATALOG_SHAPES[s]}
              isAnimationActive={false}
            />
          ))}
          {selected && (
            <Scatter
              data={[selected]}
              shape={ring}
              isAnimationActive={false}
              style={{ pointerEvents: "none" }}
            />
          )}
        </ScatterChart>
      </ResponsiveContainer>
    </>
  );
}

function Key({ mark, label }: { mark: ReactNode; label: string }) {
  return (
    <li>
      <svg width={12} height={12} aria-hidden>
        {mark}
      </svg>
      {label}
    </li>
  );
}
