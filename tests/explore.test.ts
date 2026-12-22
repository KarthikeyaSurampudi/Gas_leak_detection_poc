import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { explainFailure } from "@/lib/client/errors";
import { monthTicks, timelineScale } from "@/lib/client/timelineScale";
import {
  analysisWindow,
  dayToIso,
  encodeSnapshot,
  filterPlumes,
  formatRate,
  groupSites,
  isoToDay,
  mergeRows,
  NO_FILTERS,
  parseSnapshot,
  placeLabel,
  rankSites,
} from "@/lib/explore/plumes";
import {
  carbonMapperRow,
  EMIT_NASA,
  emitRow,
  parseCsv,
  type PlumeRow,
} from "@/lib/explore/upstream";

const row = (o: Partial<PlumeRow>): PlumeRow => ({
  lat: 31,
  lon: 6,
  date: "2025-03-01",
  rate: 1500,
  unc: 200,
  sector: "Oil & Gas (1B2)",
  instrument: "Tanager",
  place: "Hassi|Ouargla|Algeria",
  ...o,
});
const table = (rows: PlumeRow[]) => parseSnapshot(encodeSnapshot(rows, "2026-12-17T00:00:00.000Z"));
const everywhere = () => true;

describe("catalogue rows", () => {
  it("reads quoted CSV fields", () => {
    expect(parseCsv('a,b\n"x, ""y""\nz",2\r\n,3')).toEqual([
      { a: 'x, "y"\nz', b: "2" },
      { a: "", b: "3" },
    ]);
  });

  it("keeps a missing rate missing", () => {
    const r = carbonMapperRow({
      plume_latitude: "1.5",
      plume_longitude: "-2.5",
      datetime: "2025-01-02T03:04:05+00",
      emission_auto: "",
      emission_uncertainty_auto: "12",
      instrument: "tan",
      country: "Ghana",
    });
    expect(r).toMatchObject({ rate: null, unc: null, date: "2025-01-02", place: "||Ghana" });
    expect(carbonMapperRow({ plume_latitude: "", plume_longitude: "1", datetime: "" })).toBeNull();
  });

  it("places an EMIT plume in the middle of its outline, without a rate", () => {
    const r = emitRow({
      umm: {
        TemporalExtent: { SingleDateTime: "2024-05-06T07:08:09Z" },
        SpatialExtent: {
          HorizontalSpatialDomain: {
            Geometry: {
              GPolygons: [
                {
                  Boundary: {
                    Points: [
                      { Longitude: 10, Latitude: 20 },
                      { Longitude: 12, Latitude: 22 },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    });
    expect(r).toMatchObject({ lat: 21, lon: 11, rate: null, instrument: EMIT_NASA });
    expect(emitRow({ umm: {} })).toBeNull();
  });
});

describe("snapshot", () => {
  it("round-trips rows, oldest first", () => {
    const t = table([
      row({ date: "2025-03-02", lat: -10.12348, rate: null, unc: null }),
      row({ date: "2016-09-10" }),
    ]);
    expect(Array.from(t.day, dayToIso)).toEqual(["2016-09-10", "2025-03-02"]);
    expect(t.lat[1]).toBeCloseTo(-10.1235, 4);
    expect(t.rate[0]).toBe(1500);
    expect(t.rate[1]).toBeNaN();
  });

  it("rejects damaged files", () => {
    const s = encodeSnapshot([row({})], "x");
    expect(() => parseSnapshot({ ...s, lon: [] })).toThrow(/wrong length/);
    expect(() => parseSnapshot({ ...s, place: [7] })).toThrow(/unknown label/);
    expect(() => parseSnapshot({})).toThrow();
  });

  it("adds only plumes it does not hold yet", () => {
    const t = table([row({})]);
    const m = mergeRows(t, [row({}), row({ date: "2026-12-18", sector: "New", rate: null })]);
    expect(m.added).toBe(1);
    expect(m.table.n).toBe(2);
    expect(m.table.sectors[m.table.sector[1]]).toBe("New");
    expect(m.table.rate[1]).toBeNaN();
    expect(mergeRows(t, [row({})]).table).toBe(t);
  });

  it("the shipped file is valid and within its size budget", () => {
    const text = readFileSync(path.resolve(__dirname, "../public/explore/plumes.json"), "utf8");
    expect(text.length).toBeLessThan(2e6);
    const t = parseSnapshot(JSON.parse(text));
    expect(t.n).toBeGreaterThan(40_000);
    for (let i = 0; i < t.n; i++)
      if (Math.abs(t.lat[i]) > 90 || Math.abs(t.lon[i]) > 180 || t.rate[i] === 0)
        throw new Error(`implausible plume in row ${i}`);
  });
});

describe("filters", () => {
  const t = table([
    row({ date: "2025-01-01", rate: 500 }),
    row({ date: "2025-01-02", rate: 5000, sector: "Coal" }),
    row({ date: "2025-01-03", rate: null, instrument: EMIT_NASA }),
  ]);
  const match = (f: object) => Array.from(filterPlumes(t, { ...NO_FILTERS, ...f }).index);

  it("applies date limits inclusively", () => {
    expect(match({})).toEqual([0, 1, 2]);
    expect(match({ from: "2025-01-02", to: "2025-01-02" })).toEqual([1]);
  });
  it("filters by source and sector", () => {
    expect(match({ source: "EMIT" })).toEqual([2]);
    expect(match({ source: "CarbonMapper" })).toEqual([0, 1]);
    expect(match({ sector: "Coal" })).toEqual([1]);
  });
  it("counts the plumes a minimum rate hides for lack of a rate", () => {
    const r = filterPlumes(t, { ...NO_FILTERS, minRate: 500 });
    expect(Array.from(r.index)).toEqual([0, 1]);
    expect(r.hiddenNoRate).toBe(1);
  });
});

describe("sites and ranking", () => {
  const t = table([
    row({ lat: 31, date: "2025-01-01", rate: 1000 }),
    row({ lat: 31.005, date: "2025-01-02", rate: 3000 }), // 550 m away: same site
    row({ lat: 31.005, date: "2025-01-03", rate: null, place: "||" }),
    row({ lat: 40, date: "2025-01-04", rate: 9000 }),
    row({ lat: 50, date: "2025-01-05", rate: null }),
  ]);
  const { sites, siteOf } = groupSites(t, filterPlumes(t, NO_FILTERS).index);

  it("groups plumes within 1 km around the strongest", () => {
    expect(sites).toHaveLength(3);
    const s = sites[siteOf.get(0)!];
    expect(s.plumes).toEqual([1, 0, 2]);
    expect(s).toMatchObject({ lat: 31.005, peakRate: 3000, medianRate: 2000, days: 3 });
  });
  it("ranks by rate with unrated sites last, or by days seen", () => {
    const peak = rankSites(sites, "peak", everywhere, 10).top.map((s) => s.peakRate);
    expect(peak).toEqual([9000, 3000, null]);
    expect(rankSites(sites, "days", everywhere, 1).top[0].days).toBe(3);
  });
  it("only ranks what is in view", () => {
    const r = rankSites(sites, "peak", (lat) => lat < 45, 1);
    expect(r.total).toBe(2);
    expect(r.top).toHaveLength(1);
  });
  it("groups across cell borders at high latitude", () => {
    const north = table([
      row({ lat: 69.9999, lon: 50.0001 }),
      row({ lat: 70.0001, lon: 49.9801, rate: 10 }), // ~760 m
    ]);
    expect(groupSites(north, filterPlumes(north, NO_FILTERS).index).sites).toHaveLength(1);
  });
});

describe("labels", () => {
  it("formats rates and places", () => {
    expect(formatRate(62000)).toBe("62.0 t/h");
    expect(formatRate(49)).toBe("0.05 t/h");
    expect(formatRate(NaN)).toBe("No rate");
    expect(placeLabel("||Iran", 1, 2)).toEqual({ title: "Iran", detail: "1.000° N, 2.000° E" });
    expect(placeLabel("||", -1, -2).title).toBe("1.000° S, 2.000° W");
  });
  it("never asks for analysis dates in the future", () => {
    const today = isoToDay("2026-12-17");
    expect(analysisWindow(isoToDay("2025-06-15"), today)).toEqual({
      from: "2025-05-01",
      to: "2025-07-30",
    });
    expect(analysisWindow(isoToDay("2026-12-10"), today).to).toBe("2026-12-17");
  });
});

describe("timeline axis", () => {
  it.each(["log", "linear"] as const)("%s: every rate and error bar is inside the axis", (mode) => {
    const rates = [36, 2000, 57_000];
    const s = timelineScale(mode, rates, [79_000], true);
    for (const r of [...rates, 79_000, s.none, s.noRate]) {
      expect(r).toBeGreaterThanOrEqual(s.domain[0]);
      expect(r).toBeLessThanOrEqual(s.domain[1]);
    }
    expect(s.noRate).toBeGreaterThan(79_000);
    expect(s.ticks[0].label).toBe("none");
    expect(s.ticks.at(-1)!.label).toBe("no rate");
  });
  it("labels decades in t/h and works without any rate", () => {
    const s = timelineScale("log", [150, 2000], [], false);
    expect(s.ticks.map((t) => t.label)).toEqual(["none", "0.1", "1"]);
    expect(timelineScale("log", [], [], false).domain[0]).toBeGreaterThan(0);
  });
  it("puts x labels on month starts", () => {
    const t = monthTicks(Date.UTC(2024, 10, 15), Date.UTC(2025, 1, 2));
    expect(t.map((v) => new Date(v).toISOString().slice(0, 10))).toEqual([
      "2024-12-01",
      "2025-01-01",
      "2025-02-01",
    ]);
    expect(monthTicks(Date.UTC(2020, 0, 1), Date.UTC(2024, 0, 1)).length).toBeLessThanOrEqual(8);
  });
});

describe("failure messages", () => {
  it("explains missing credentials and keeps a fallback", () => {
    expect(explainFailure(["/api/scenes: EE_SERVICE_ACCOUNT_JSON is not set"]).title).toMatch(
      /not set up/,
    );
    expect(explainFailure(["Failed to fetch"]).title).toMatch(/could not be reached/);
    expect(explainFailure(["boom"]).title).toMatch(/could not be completed/);
  });
});
