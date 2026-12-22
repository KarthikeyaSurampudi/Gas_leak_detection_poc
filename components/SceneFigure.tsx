import type { Grid } from "@/lib/geo";
import { lonLatToPixel, PIXEL_M } from "@/lib/geo";
import { downwindBearing } from "@/lib/processing/wind";

import styles from "./SceneFigure.module.css";

/**
 * A 2 × 2 km scene tile built from stacked images (bottom first) with optional vector annotations:
 * site point, source radius, downwind arrow and a 500 m scale bar. Used by /learn and /report.
 */
export function SceneFigure({
  layers,
  grid,
  alt,
  site,
  sourceRadiusM,
  windFrom,
  scaleBar = true,
}: {
  layers: { src?: string; tone?: "dim" | "pale" | "mask"; opacity?: number }[];
  grid: Grid;
  alt: string;
  site?: { lat: number; lon: number };
  sourceRadiusM?: number;
  /** meteorological wind direction (degrees, blowing from) */
  windFrom?: number;
  scaleBar?: boolean;
}) {
  const { width: W, height: H } = grid;
  const px = site ? lonLatToPixel(grid, site.lon, site.lat) : undefined;
  const bar = 500 / PIXEL_M;
  return (
    <div
      className={styles.figure}
      style={{ aspectRatio: `${W} / ${H}` }}
      role="img"
      aria-label={alt}
    >
      {/* a mask is drawn twice: once for its dark edge, once on top so the yellow stays bright */}
      {layers
        .flatMap((l) => (l.tone === "mask" ? [l, { src: l.src }] : [l]))
        .map(
          (l, i) =>
            l.src && (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} src={l.src} alt="" data-tone={l.tone} style={{ opacity: l.opacity }} />
            ),
        )}
      <svg viewBox={`0 0 ${W} ${H}`} aria-hidden>
        {px && sourceRadiusM !== undefined && (
          <circle className={styles.radius} cx={px[0]} cy={px[1]} r={sourceRadiusM / PIXEL_M} />
        )}
        {px && <circle className={styles.site} cx={px[0]} cy={px[1]} r={2.6} />}
        {windFrom !== undefined && (
          <g transform={`translate(${W - 21} 21)`}>
            <circle className={styles.plate} r={15} />
            <g transform={`rotate(${downwindBearing(windFrom)})`}>
              <path className={styles.arrow} d="M0 9V-8M-5 -3L0 -9L5 -3" />
            </g>
          </g>
        )}
        {scaleBar && (
          <g transform={`translate(8 ${H - 9})`}>
            <rect className={styles.plate} x={-3} y={-10} width={bar + 6} height={14} rx={2} />
            <path className={styles.bar} d={`M0 -2V0H${bar}V-2`} />
            <text className={styles.text} x={bar / 2} y={-3} textAnchor="middle">
              500 m
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}
