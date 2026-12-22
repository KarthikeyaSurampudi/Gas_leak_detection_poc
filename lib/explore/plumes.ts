/**
 * Global plume explorer: snapshot format and the pure logic behind the filters and the ranked list.
 * ~45,000 plumes are held as columns (typed arrays) so filtering and ranking stay within a frame or two.
 */
import { z } from "zod";

import { haversineM } from "@/lib/geo";

import { EMIT_NASA, type PlumeRow } from "./upstream";

const DAY_MS = 86_400_000;
export const isoToDay = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
export const dayToIso = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

const ints = z.array(z.number().int());
export const snapshotSchema = z.object({
  version: z.literal(1),
  /** when the catalogues were read (ISO date-time) */
  retrieved: z.string(),
  counts: z.object({ carbonMapper: z.number(), emit: z.number() }),
  sectors: z.array(z.string()),
  instruments: z.array(z.string()),
  /** "place|region|country" */
  places: z.array(z.string()),
  /** lat/lon in 1e-4 degrees (~11 m); day = days since 1970, delta coded; rate/unc in kg/h, -1 = not published */
  lat: ints,
  lon: ints,
  day: ints,
  rate: ints,
  unc: ints,
  sector: ints,
  instrument: ints,
  place: ints,
});
export type Snapshot = z.infer<typeof snapshotSchema>;

export type PlumeTable = {
  n: number;
  retrieved: string;
  sectors: string[];
  instruments: string[];
  places: string[];
  lat: Float64Array;
  lon: Float64Array;
  day: Int32Array;
  /** kg/h; NaN = the catalogue publishes no rate */
  rate: Float32Array;
  unc: Float32Array;
  sector: Uint16Array;
  instrument: Uint16Array;
  place: Uint16Array;
};

function indexer() {
  const list: string[] = [];
  const seen = new Map<string, number>();
  return {
    list,
    of(s: string) {
      let i = seen.get(s);
      if (i === undefined) {
        i = list.length;
        seen.set(s, i);
        list.push(s);
      }
      return i;
    },
  };
}

export function encodeSnapshot(rows: PlumeRow[], retrieved: string): Snapshot {
  const sorted = [...rows].sort(
    (a, b) => a.date.localeCompare(b.date) || a.lon - b.lon || a.lat - b.lat,
  );
  const sectors = indexer();
  const instruments = indexer();
  const places = indexer();
  const emit = rows.filter((r) => r.instrument === EMIT_NASA).length;
  let prev = 0;
  return {
    version: 1,
    retrieved,
    counts: { carbonMapper: rows.length - emit, emit },
    lat: sorted.map((r) => Math.round(r.lat * 1e4)),
    lon: sorted.map((r) => Math.round(r.lon * 1e4)),
    day: sorted.map((r) => {
      const d = isoToDay(r.date);
      const delta = d - prev;
      prev = d;
      return delta;
    }),
    rate: sorted.map((r) => (r.rate === null ? -1 : Math.round(r.rate))),
    unc: sorted.map((r) => (r.unc === null ? -1 : Math.round(r.unc))),
    sector: sorted.map((r) => sectors.of(r.sector)),
    instrument: sorted.map((r) => instruments.of(r.instrument)),
    place: sorted.map((r) => places.of(r.place)),
    sectors: sectors.list,
    instruments: instruments.list,
    places: places.list,
  };
}

export function parseSnapshot(json: unknown): PlumeTable {
  const s = snapshotSchema.parse(json);
  const n = s.lat.length;
  for (const k of ["lon", "day", "rate", "unc", "sector", "instrument", "place"] as const)
    if (s[k].length !== n) throw new Error(`plume snapshot is damaged: ${k} has the wrong length`);
  const outOfRange = (col: number[], list: string[]) => col.some((i) => i < 0 || i >= list.length);
  if (
    outOfRange(s.sector, s.sectors) ||
    outOfRange(s.instrument, s.instruments) ||
    outOfRange(s.place, s.places)
  )
    throw new Error("plume snapshot is damaged: unknown label");
  let day = 0;
  const missing = (v: number) => (v < 0 ? NaN : v);
  return {
    n,
    retrieved: s.retrieved,
    sectors: s.sectors,
    instruments: s.instruments,
    places: s.places,
    lat: Float64Array.from(s.lat, (v) => v / 1e4),
    lon: Float64Array.from(s.lon, (v) => v / 1e4),
    day: Int32Array.from(s.day, (d) => (day += d)),
    rate: Float32Array.from(s.rate, missing),
    unc: Float32Array.from(s.unc, missing),
    sector: Uint16Array.from(s.sector),
    instrument: Uint16Array.from(s.instrument),
    place: Uint16Array.from(s.place),
  };
}

const rowKey = (instrument: string, day: number, lat: number, lon: number) =>
  `${instrument}|${day}|${Math.round(lat * 1e4)}|${Math.round(lon * 1e4)}`;

/** Adds newly published plumes to the table; rows it already holds are skipped. */
export function mergeRows(t: PlumeTable, rows: PlumeRow[]): { table: PlumeTable; added: number } {
  const keys = new Set<string>();
  for (let i = 0; i < t.n; i++)
    keys.add(rowKey(t.instruments[t.instrument[i]], t.day[i], t.lat[i], t.lon[i]));
  const fresh = rows.filter((r) => {
    const k = rowKey(r.instrument, isoToDay(r.date), r.lat, r.lon);
    if (keys.has(k)) return false;
    keys.add(k);
    return true;
  });
  if (!fresh.length) return { table: t, added: 0 };
  const sectors = indexer();
  const instruments = indexer();
  const places = indexer();
  t.sectors.forEach(sectors.of);
  t.instruments.forEach(instruments.of);
  t.places.forEach(places.of);
  const n = t.n + fresh.length;
  const grow = <A extends Float64Array | Float32Array | Int32Array | Uint16Array>(
    old: A,
    value: (r: PlumeRow) => number,
  ): A => {
    const a = new (old.constructor as new (n: number) => A)(n);
    a.set(old);
    fresh.forEach((r, i) => (a[t.n + i] = value(r)));
    return a;
  };
  return {
    added: fresh.length,
    table: {
      n,
      retrieved: t.retrieved,
      lat: grow(t.lat, (r) => r.lat),
      lon: grow(t.lon, (r) => r.lon),
      day: grow(t.day, (r) => isoToDay(r.date)),
      rate: grow(t.rate, (r) => r.rate ?? NaN),
      unc: grow(t.unc, (r) => r.unc ?? NaN),
      sector: grow(t.sector, (r) => sectors.of(r.sector)),
      instrument: grow(t.instrument, (r) => instruments.of(r.instrument)),
      place: grow(t.place, (r) => places.of(r.place)),
      sectors: sectors.list,
      instruments: instruments.list,
      places: places.list,
    },
  };
}

export type PlumeFilters = {
  from: string;
  to: string;
  /** kg/h; 0 = any, which also keeps plumes without a published rate */
  minRate: number;
  source: "all" | "CarbonMapper" | "EMIT";
  sector: string | null;
};
export const NO_FILTERS: PlumeFilters = {
  from: "",
  to: "",
  minRate: 0,
  source: "all",
  sector: null,
};

export function filterPlumes(
  t: PlumeTable,
  f: PlumeFilters,
): { index: Uint32Array; hiddenNoRate: number } {
  const from = f.from ? isoToDay(f.from) : -Infinity;
  const to = f.to ? isoToDay(f.to) : Infinity;
  const sector = f.sector === null ? -1 : t.sectors.indexOf(f.sector);
  const emit = t.instruments.indexOf(EMIT_NASA);
  const out = new Uint32Array(t.n);
  let k = 0;
  let hiddenNoRate = 0;
  for (let i = 0; i < t.n; i++) {
    if (t.day[i] < from || t.day[i] > to) continue;
    if (f.sector !== null && t.sector[i] !== sector) continue;
    if (f.source !== "all" && (t.instrument[i] === emit) !== (f.source === "EMIT")) continue;
    if (f.minRate > 0) {
      if (Number.isNaN(t.rate[i])) {
        hiddenNoRate++;
        continue;
      }
      if (t.rate[i] < f.minRate) continue;
    }
    out[k++] = i;
  }
  return { index: out.slice(0, k), hiddenNoRate };
}

/** Plumes within SITE_RADIUS_M of a strong plume are treated as one site. */
export const SITE_RADIUS_M = 1000;

export type PlumeSite = {
  id: number;
  lat: number;
  lon: number;
  /** "place|region|country" of the strongest plume that has one */
  place: string;
  /** rows of the table, strongest first; plumes without a rate last, newest first */
  plumes: number[];
  peakRate: number | null;
  medianRate: number | null;
  /** number of different days with a published plume */
  days: number;
  firstDay: number;
  lastDay: number;
};

/**
 * Groups plumes into sites: taken from the strongest down, each plume joins the nearest site centre
 * within SITE_RADIUS_M or starts a new site. The centre is therefore the site's strongest plume.
 */
export function groupSites(
  t: PlumeTable,
  index: Uint32Array,
): { sites: PlumeSite[]; siteOf: Map<number, number> } {
  const order = Array.from(index).sort((a, b) => {
    const ra = Number.isNaN(t.rate[a]) ? -1 : t.rate[a];
    const rb = Number.isNaN(t.rate[b]) ? -1 : t.rate[b];
    return rb - ra || t.day[b] - t.day[a] || a - b;
  });
  // hash cells of ~1.1 km in latitude; in longitude, widened with latitude so +-1 cell always covers the radius
  const CELL = 0.01;
  const row = (lat: number) => Math.floor(lat / CELL);
  const lonCell = (r: number) =>
    CELL / Math.max(0.02, Math.cos((Math.min(89, Math.abs(r * CELL) + CELL) * Math.PI) / 180));
  const cells = new Map<string, number[]>();
  const sites: PlumeSite[] = [];
  const siteOf = new Map<number, number>();
  for (const i of order) {
    const lat = t.lat[i];
    const lon = t.lon[i];
    let best = -1;
    let bestD = SITE_RADIUS_M;
    const r0 = row(lat);
    for (let r = r0 - 1; r <= r0 + 1; r++) {
      const c0 = Math.floor(lon / lonCell(r));
      for (let c = c0 - 1; c <= c0 + 1; c++)
        for (const s of cells.get(`${r},${c}`) ?? []) {
          const d = haversineM(lon, lat, sites[s].lon, sites[s].lat);
          if (d <= bestD) {
            bestD = d;
            best = s;
          }
        }
    }
    if (best < 0) {
      best = sites.length;
      sites.push({
        id: best,
        lat,
        lon,
        place: "||",
        plumes: [],
        peakRate: null,
        medianRate: null,
        days: 0,
        firstDay: t.day[i],
        lastDay: t.day[i],
      });
      const key = `${r0},${Math.floor(lon / lonCell(r0))}`;
      const cell = cells.get(key);
      if (cell) cell.push(best);
      else cells.set(key, [best]);
    }
    sites[best].plumes.push(i);
    siteOf.set(i, best);
  }
  for (const s of sites) {
    const rates = s.plumes.map((i) => t.rate[i]).filter((r) => !Number.isNaN(r));
    if (rates.length) {
      s.peakRate = rates[0];
      const m = rates.length >> 1;
      s.medianRate = rates.length % 2 ? rates[m] : (rates[m - 1] + rates[m]) / 2;
    }
    const days = new Set(s.plumes.map((i) => t.day[i]));
    s.days = days.size;
    s.firstDay = Math.min(...days);
    s.lastDay = Math.max(...days);
    const named = s.plumes.find((i) => t.places[t.place[i]] !== "||");
    if (named !== undefined) s.place = t.places[t.place[named]];
  }
  return { sites, siteOf };
}

export type Ranking = "peak" | "days";

/** The `limit` highest-ranked sites that satisfy `visible`, plus how many sites are visible in all. */
export function rankSites(
  sites: PlumeSite[],
  by: Ranking,
  visible: (lat: number, lon: number) => boolean,
  limit: number,
): { top: PlumeSite[]; total: number } {
  const inView = sites.filter((s) => visible(s.lat, s.lon));
  const peak = (s: PlumeSite) => s.peakRate ?? -1;
  inView.sort((a, b) =>
    by === "peak"
      ? peak(b) - peak(a) || b.days - a.days || a.id - b.id
      : b.days - a.days || peak(b) - peak(a) || a.id - b.id,
  );
  return { top: inView.slice(0, limit), total: inView.length };
}

/** "Mentone, Texas, United States" → title and the rest; falls back to the coordinates. */
export function placeLabel(
  place: string,
  lat: number,
  lon: number,
): { title: string; detail: string } {
  const parts = place.split("|").filter(Boolean);
  const coords = formatLatLon(lat, lon);
  if (!parts.length) return { title: coords, detail: "Place not stated" };
  return { title: parts[0], detail: parts.slice(1).join(", ") || coords };
}

export function formatLatLon(lat: number, lon: number): string {
  return `${Math.abs(lat).toFixed(3)}° ${lat < 0 ? "S" : "N"}, ${Math.abs(lon).toFixed(3)}° ${lon < 0 ? "W" : "E"}`;
}

/** kg/h → "1.24 t/h"; small rates keep enough digits to stay distinguishable. */
export function formatRate(kgH: number | null): string {
  if (kgH === null || Number.isNaN(kgH)) return "No rate";
  const t = kgH / 1000;
  return `${t >= 10 ? t.toFixed(1) : t.toFixed(2)} t/h`;
}

/** Analysis window around a plume: 45 days each side (~18 Sentinel-2 passes), never in the future. */
export function analysisWindow(day: number, today: number): { from: string; to: string } {
  const to = Math.min(day + 45, today);
  return { from: dayToIso(Math.min(day, to) - 45), to: dayToIso(to) };
}
