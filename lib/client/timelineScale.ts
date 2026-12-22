export type ScaleMode = "log" | "linear";

export type TimelineScale = {
  domain: [number, number];
  ticks: { value: number; label: string }[];
  /** where scenes without a plume are drawn */
  none: number;
  /** where catalogue plumes without a published rate are drawn */
  noRate: number;
  /** lowest value an error bar may reach */
  floor: number;
};

const label = (kgH: number) => String(Number((kgH / 1000).toPrecision(3)));

/**
 * Emission axis (kg/h, labelled in t/h). Every rate is always inside the domain, so nothing is cut
 * off. "No plume" and "no rate" are not numbers: they get their own labelled lanes at the edges.
 */
export function timelineScale(
  mode: ScaleMode,
  rates: number[],
  upperErrors: number[],
  hasNoRate: boolean,
): TimelineScale {
  const positive = rates.filter((r) => r > 0);
  const hi = Math.max(1000, ...positive, ...upperErrors);
  if (mode === "linear") {
    const raw = hi / 4;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].find((m) => m * mag >= raw)! * mag;
    const ticks = [{ value: 0, label: "none" }];
    for (let v = step; v <= hi * 1.001; v += step) ticks.push({ value: v, label: label(v) });
    const noRate = Math.max(hi * 1.1, ticks.at(-1)!.value * 1.1);
    if (hasNoRate) ticks.push({ value: noRate, label: "no rate" });
    return {
      domain: [-hi * 0.05, hasNoRate ? noRate * 1.05 : hi * 1.05],
      ticks,
      none: 0,
      noRate,
      floor: 0,
    };
  }
  const floor = 10 ** Math.floor(Math.log10(Math.max(1, Math.min(1000, ...positive))));
  const none = floor / 2.6;
  const noRate = hi * 2;
  const ticks = [{ value: none, label: "none" }];
  for (let v = floor; v <= hi * 1.001; v *= 10) ticks.push({ value: v, label: label(v) });
  if (hasNoRate) ticks.push({ value: noRate, label: "no rate" });
  return { domain: [floor / 4.5, hi * (hasNoRate ? 3 : 1.4)], ticks, none, noRate, floor };
}

/** First day of each month in the range, thinned to at most `max` labels. */
export function monthTicks(from: number, to: number, max = 8): number[] {
  const out: number[] = [];
  const d = new Date(from);
  for (let y = d.getUTCFullYear(), m = d.getUTCMonth(); ; m++) {
    const t = Date.UTC(y, m, 1);
    if (t > to) break;
    if (t >= from) out.push(t);
  }
  const every = Math.ceil(out.length / max);
  return out.filter((_, i) => i % every === 0);
}
