/**
 * Bulk access to the two public plume catalogues, shared by scripts/fetch-plumes.ts (the snapshot
 * in public/explore/plumes.json) and /api/plumes (plumes published since that snapshot).
 *
 * Carbon Mapper: GET /api/v1/catalog/plume-csv, works without an account. Paged by limit/offset,
 * at most 10,000 rows a page. Terms (https://carbonmapper.org/terms): non-commercial use only,
 * attribution required, redistribution under the same terms.
 * NASA EMIT: EMITL2BCH4PLM V002 granules in CMR; plume outlines, no emission rates.
 */
export const EMIT_NASA = "EMIT (NASA)";

/** One published plume. Missing rates stay `null`; they are never replaced by a number. */
export type PlumeRow = {
  lat: number;
  lon: number;
  /** YYYY-MM-DD (UTC) */
  date: string;
  rate: number | null;
  unc: number | null;
  sector: string;
  instrument: string;
  /** "place|region|country", parts may be empty */
  place: string;
};

/** Minimal RFC 4180 parser (quoted fields, doubled quotes, line breaks inside quotes). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field.endsWith("\r") ? field.slice(0, -1) : field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [head, ...body] = rows;
  if (!head) return [];
  return body
    .filter((r) => r.length === head.length)
    .map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const INSTRUMENTS: Record<string, string> = {
  tan: "Tanager",
  GAO: "Global Airborne Observatory",
  ang: "AVIRIS-NG",
  av3: "AVIRIS-3",
  emi: "EMIT (Carbon Mapper)",
};

const numberOrNull = (s: string | undefined): number | null => {
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

export function carbonMapperRow(r: Record<string, string>): PlumeRow | null {
  const lat = numberOrNull(r.plume_latitude);
  const lon = numberOrNull(r.plume_longitude);
  const date = r.datetime?.slice(0, 10);
  if (lat === null || lon === null || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const rate = numberOrNull(r.emission_auto);
  return {
    lat,
    lon,
    date,
    rate,
    unc: rate === null ? null : numberOrNull(r.emission_uncertainty_auto),
    sector: r.ipcc_sector || "Not stated",
    instrument: INSTRUMENTS[r.instrument] ?? (r.platform || r.instrument || "Other"),
    place: [r.place, r.region, r.country].map((s) => (s ?? "").replaceAll("|", "/")).join("|"),
  };
}

const CM_PAGE = 10_000;
const UNUSED_COLUMNS = [
  "plume_bounds",
  "emission_cmf_type",
  "modified",
  "emission_version",
  "processing_software",
  "gsd",
  "sensitivity_mode",
  "off_nadir",
  "wind_speed_avg_auto",
  "wind_speed_std_auto",
  "wind_direction_avg_auto",
  "wind_direction_std_auto",
  "wind_source_auto",
  "plume_tif",
  "plume_png",
  "con_tif",
  "rgb_tif",
  "rgb_png",
];

/** All published CH4 plumes, or only those published after `since` (ISO date-time). */
export async function fetchCarbonMapperRows(
  opts: { since?: string; signal?: AbortSignal } = {},
): Promise<PlumeRow[]> {
  const out: PlumeRow[] = [];
  for (let offset = 0; offset < 200_000; offset += CM_PAGE) {
    const q = new URLSearchParams({
      plume_gas: "CH4",
      sort: "asc",
      limit: String(CM_PAGE),
      offset: String(offset),
    });
    if (opts.since) q.set("published_at_datetime", `${opts.since}/..`);
    UNUSED_COLUMNS.forEach((c) => q.append("exclude_columns", c));
    const res = await fetch(`https://api.carbonmapper.org/api/v1/catalog/plume-csv?${q}`, {
      signal: opts.signal,
    });
    if (!res.ok) throw new Error(`Carbon Mapper answered ${res.status}`);
    const rows = parseCsv(await res.text());
    for (const r of rows) {
      const row = carbonMapperRow(r);
      if (row) out.push(row);
    }
    if (rows.length < CM_PAGE) break;
  }
  return out;
}

type Granule = {
  umm: {
    TemporalExtent?: { SingleDateTime?: string; RangeDateTime?: { BeginningDateTime: string } };
    SpatialExtent?: {
      HorizontalSpatialDomain?: {
        Geometry?: {
          GPolygons?: { Boundary: { Points: { Longitude: number; Latitude: number }[] } }[];
        };
      };
    };
  };
};

export function emitRow({ umm }: Granule): PlumeRow | null {
  const pts =
    umm.SpatialExtent?.HorizontalSpatialDomain?.Geometry?.GPolygons?.[0]?.Boundary.Points ?? [];
  const when =
    umm.TemporalExtent?.SingleDateTime ?? umm.TemporalExtent?.RangeDateTime?.BeginningDateTime;
  if (!pts.length || !when) return null;
  return {
    // middle of the plume outline: EMIT does not publish the source point
    lat: pts.reduce((s, p) => s + p.Latitude, 0) / pts.length,
    lon: pts.reduce((s, p) => s + p.Longitude, 0) / pts.length,
    date: when.slice(0, 10),
    rate: null,
    unc: null,
    sector: "Not stated",
    instrument: EMIT_NASA,
    place: "||",
  };
}

export async function fetchEmitRows(
  opts: { since?: string; signal?: AbortSignal } = {},
): Promise<PlumeRow[]> {
  const out: PlumeRow[] = [];
  let after: string | null = null;
  for (let page = 0; page < 50; page++) {
    const q = new URLSearchParams({
      short_name: "EMITL2BCH4PLM",
      version: "002",
      page_size: "1000",
    });
    if (opts.since) q.append("created_at[]", `${opts.since},`);
    const res: Response = await fetch(
      `https://cmr.earthdata.nasa.gov/search/granules.umm_json?${q}`,
      { signal: opts.signal, headers: after ? { "CMR-Search-After": after } : {} },
    );
    if (!res.ok) throw new Error(`NASA CMR answered ${res.status}`);
    const { items } = (await res.json()) as { items: Granule[] };
    for (const g of items) {
      const row = emitRow(g);
      if (row) out.push(row);
    }
    after = res.headers.get("cmr-search-after");
    if (!after || !items.length) break;
  }
  return out;
}
