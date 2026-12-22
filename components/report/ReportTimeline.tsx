import type { CatalogPlume, Detection } from "@/lib/types";

import { axisStep, axisTop } from "./reportStats";

const W = 760;
const H = 206;
const M = { left: 34, right: 12, top: 26, bottom: 44 };
const DAY = 86_400_000;

const t = (iso: string) => Date.parse(iso);

/** First of each month inside the range, thinned to at most ~13 ticks. */
function monthTicks(from: number, to: number): number[] {
  const out: number[] = [];
  const d = new Date(from);
  for (let k = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)); +k <= to;) {
    if (+k >= from && +k <= to - 0.03 * (to - from)) out.push(+k);
    k = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth() + 1, 1));
  }
  const every = Math.ceil(out.length / 13);
  return out.filter((_, i) => i % every === 0);
}

/**
 * Static SVG timeline for paper. The interactive Recharts one depends on the container's pixel size,
 * which changes between screen and print; this one scales with the page. Series differ by shape as
 * well as colour, so it survives a black-and-white printer.
 */
export function ReportTimeline({
  detections,
  catalog,
  marker,
}: {
  detections: Detection[];
  catalog: CatalogPlume[];
  marker?: string | null;
}) {
  const times = [...detections, ...catalog].map((d) => t(d.datetime));
  if (!times.length) return null;
  const t0 = Math.min(...times) - 4 * DAY;
  const t1 = Math.max(...times) + 4 * DAY;
  const top = axisTop(detections, catalog);
  const step = axisStep(top);
  const x = (ms: number) => M.left + ((ms - t0) / (t1 - t0)) * (W - M.left - M.right);
  const y = (q: number) => H - M.bottom - (Math.min(q, top) / top) * (H - M.top - M.bottom);
  const base = y(0);
  const ticks = Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step);
  const excluded = detections.filter(
    (d) => d.excludedReason === "cloud" || d.excludedReason === "no-reference",
  );
  const clear = detections.filter((d) => !d.detected && !excluded.includes(d));
  const hits = detections.filter((d) => d.detected);
  const over = (d: { rateKgH?: number }) => (d.rateKgH ?? 0) > top;
  const rated = catalog.filter((c) => c.rateKgH !== undefined);
  const unrated = catalog.filter((c) => c.rateKgH === undefined);
  const mark = marker ? t(`${marker}T00:00:00Z`) : NaN;

  return (
    <figure className="report-timeline">
      <ul className="report-legend">
        <li>
          <svg viewBox="0 0 12 12" aria-hidden>
            <circle className="tl-hit" cx={6} cy={6} r={4} />
          </svg>
          This analysis, ±1σ
        </li>
        {rated.length > 0 && (
          <li>
            <svg viewBox="0 0 12 12" aria-hidden>
              <path className="tl-cat" d="M6 1.5L10.5 6L6 10.5L1.5 6Z" />
            </svg>
            Published plume ({[...new Set(rated.map((c) => sourceName(c.source)))].join(", ")})
          </li>
        )}
        {unrated.length > 0 && (
          <li>
            <svg viewBox="0 0 12 12" aria-hidden>
              <path className="tl-unrated" d="M2 3H10L6 10Z" />
            </svg>
            Published, no rate ({[...new Set(unrated.map((c) => sourceName(c.source)))].join(", ")})
          </li>
        )}
        <li>
          <svg viewBox="0 0 12 12" aria-hidden>
            <path className="tl-clear" d="M6 2V10" />
          </svg>
          Clear scene, no plume
        </li>
        {excluded.length > 0 && (
          <li>
            <svg viewBox="0 0 12 12" aria-hidden>
              <circle className="tl-excluded" cx={6} cy={6} r={3} />
            </svg>
            Not analysed
          </li>
        )}
      </ul>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Emission rate over time in tonnes per hour: ${hits.length} detections and ${clear.length} clear scenes without a detection. The detections are listed in the table below.`}
      >
        {ticks.map((q) => (
          <g key={q}>
            <line className="tl-grid" x1={M.left} x2={W - M.right} y1={y(q)} y2={y(q)} />
            <text x={M.left - 6} y={y(q) + 3} textAnchor="end">
              {q / 1000}
            </text>
          </g>
        ))}
        <text x={4} y={10}>
          t/h
        </text>
        {monthTicks(t0, t1).map((ms, i) => {
          const d = new Date(ms);
          const year = i === 0 || d.getUTCMonth() === 0 ? ` ${d.getUTCFullYear()}` : "";
          return (
            <g key={ms}>
              <line className="tl-axis" x1={x(ms)} x2={x(ms)} y1={base + 16} y2={base + 20} />
              <text x={x(ms)} y={base + 32} textAnchor="middle">
                {d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" })}
                {year}
              </text>
            </g>
          );
        })}
        {Number.isFinite(mark) && mark >= t0 && mark <= t1 && (
          <g>
            <line className="tl-marker" x1={x(mark)} x2={x(mark)} y1={M.top - 8} y2={base + 16} />
            <text
              className="tl-strong"
              x={x(mark)}
              y={M.top - 13}
              textAnchor={x(mark) > W - 110 ? "end" : x(mark) < 110 ? "start" : "middle"}
            >
              Intervention {marker}
            </text>
          </g>
        )}
        {clear.map((d) => (
          <path key={d.sceneId} className="tl-clear" d={`M${x(t(d.datetime))} ${base + 4}v9`} />
        ))}
        {excluded.map((d) => (
          <circle
            key={d.sceneId}
            className="tl-excluded"
            cx={x(t(d.datetime))}
            cy={base + 8.5}
            r={2.5}
          />
        ))}
        {rated.map((c, i) => (
          <path
            key={i}
            className="tl-cat"
            d={`M${x(t(c.datetime))} ${y(c.rateKgH!) - 4.6}l4.6 4.6l-4.6 4.6l-4.6 -4.6Z`}
          />
        ))}
        {unrated.map((c, i) => (
          <path
            key={i}
            className="tl-unrated"
            d={`M${x(t(c.datetime)) - 4} ${M.top - 4}h8l-4 7Z`}
          />
        ))}
        {hits.map((d) => {
          const cx = x(t(d.datetime));
          if (over(d)) {
            // keep the label clear of the right edge and of the intervention line
            const left = cx > W - 130 || (mark > t(d.datetime) && x(mark) < cx + 120);
            return (
              <g key={d.sceneId}>
                <path className="tl-over" d={`M${cx - 5} ${y(top) + 9}h10l-5 -9Z`} />
                <text
                  className="tl-strong"
                  x={left ? cx - 8 : cx + 8}
                  y={y(top) + 20}
                  textAnchor={left ? "end" : "start"}
                >
                  {(d.rateKgH! / 1000).toFixed(0)} t/h, off scale †
                </text>
              </g>
            );
          }
          const [lo, hi] = d.rateRangeKgH ?? [d.rateKgH ?? 0, d.rateKgH ?? 0];
          return (
            <g key={d.sceneId}>
              <line className="tl-err" x1={cx} x2={cx} y1={y(lo)} y2={y(hi)} />
              <circle className="tl-hit" cx={cx} cy={y(d.rateKgH ?? 0)} r={4} />
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

export function sourceName(s: string): string {
  return s === "CarbonMapper" ? "Carbon Mapper" : s;
}
