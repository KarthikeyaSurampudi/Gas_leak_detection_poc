/** 10 m wind at a point and hour from Open-Meteo (ERA5-based historical API), no key required. */
import { speedDirFromUv, uvFromSpeedDir } from "@/lib/processing/wind";

import { cachedJson } from "./opendata/cache";
import { fetchJson } from "./opendata/net";

export type WindResult = {
  u: number;
  v: number;
  speed: number;
  direction: number;
  surfacePressurePa?: number;
  source: "open-meteo" | "era5-ee";
};

type OpenMeteoHours = {
  hourly: {
    time: string[];
    wind_speed_10m: (number | null)[];
    wind_direction_10m: (number | null)[];
    surface_pressure: (number | null)[];
  };
};

/**
 * Hourly wind_speed_10m / wind_direction_10m, linearly interpolated (as u/v) to the acquisition time.
 * The archive API lags ~5 days; for recent dates we use the forecast API with past_days.
 */
export async function openMeteoWind(
  lat: number,
  lon: number,
  datetime: string,
): Promise<WindResult> {
  const t = new Date(datetime);
  const day = t.toISOString().slice(0, 10);
  const ageDays = (Date.now() - t.getTime()) / 86_400_000;
  const common = `latitude=${lat}&longitude=${lon}&hourly=wind_speed_10m,wind_direction_10m,surface_pressure&wind_speed_unit=ms&timezone=GMT`;
  const url =
    ageDays > 6
      ? `https://archive-api.open-meteo.com/v1/archive?${common}&start_date=${day}&end_date=${day}`
      : `https://api.open-meteo.com/v1/forecast?${common}&past_days=7&forecast_days=1`;
  // past winds do not change; the last days come from a forecast model that is still being updated
  const j = await cachedJson(`wind|${url}`, () => fetchJson<OpenMeteoHours>(url), {
    maxAgeMs: ageDays > 6 ? undefined : 3 * 3_600_000,
  });
  const times = j.hourly.time.map((s) => new Date(`${s}:00Z`).getTime());
  const target = t.getTime();
  let i = times.findIndex((x) => x > target) - 1;
  if (i < 0) i = Math.max(0, times.length - 2);
  const w = Math.min(1, Math.max(0, (target - times[i]) / 3_600_000));
  const uv = (k: number) =>
    uvFromSpeedDir(j.hourly.wind_speed_10m[k] ?? NaN, j.hourly.wind_direction_10m[k] ?? NaN);
  const a = uv(i);
  const b = uv(Math.min(i + 1, times.length - 1));
  const u = (1 - w) * a.u + w * b.u;
  const v = (1 - w) * a.v + w * b.v;
  if (!Number.isFinite(u) || !Number.isFinite(v))
    throw new Error("Open-Meteo returned no wind for this time");
  const sp = j.hourly.surface_pressure[i];
  return {
    u,
    v,
    ...speedDirFromUv(u, v),
    surfacePressurePa: sp ? sp * 100 : undefined,
    source: "open-meteo",
  };
}
