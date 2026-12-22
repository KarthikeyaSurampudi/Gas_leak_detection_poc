"use client";

import { ArrowUpRight, Filter, ListOrdered, MapPin, RefreshCw } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useCallback, useDeferredValue, useMemo, useState } from "react";

import {
  filterPlumes,
  formatRate,
  groupSites,
  NO_FILTERS,
  placeLabel,
  rankSites,
  dayToIso,
  type PlumeFilters,
  type Ranking,
} from "@/lib/explore/plumes";

import { useAnalysis } from "./AnalysisProvider";
import type { Focus, IsVisible } from "./ExploreMap";
import { ExploreMapClient } from "./ExploreMapClient";
import { LocationSearch } from "./LocationSearch";
import { PlumeDetails } from "./PlumeDetails";
import { Term } from "./Term";
import { usePlumes, type Refresh } from "./usePlumes";

const LIST_LENGTH = 25;
const count = (n: number) => n.toLocaleString("en-GB");

/** Explore (spec §14, T2-2/T2-3): published plumes worldwide, top emitters in view, demo sites. */
export function ExploreView() {
  const { table, error, load, refresh, refreshState } = usePlumes();
  const [filters, setFiltersState] = useState<PlumeFilters>(NO_FILTERS);
  const setFilters = (f: Partial<PlumeFilters>) => setFiltersState((o) => ({ ...o, ...f }));
  const [ranking, setRanking] = useState<Ranking>("peak");
  const [visible, setVisible] = useState<IsVisible | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [focus, setFocus] = useState<Focus | null>(null);
  const onView = useCallback((v: IsVisible) => setVisible(() => v), []);

  // the controls answer at once; the map and the list follow
  const applied = useDeferredValue(filters);
  const filtered = useMemo(() => table && filterPlumes(table, applied), [table, applied]);
  const grouped = useMemo(
    () => table && filtered && groupSites(table, filtered.index),
    [table, filtered],
  );
  const ranked = useMemo(
    () => grouped && visible && rankSites(grouped.sites, ranking, visible, LIST_LENGTH),
    [grouped, ranking, visible],
  );
  const site =
    selected !== null && grouped?.siteOf.has(selected)
      ? grouped.sites[grouped.siteOf.get(selected)!]
      : null;
  const badDates = Boolean(filters.from && filters.to && filters.from > filters.to);

  return (
    <div className="workspace-page secondary-page">
      <div className="page-heading">
        <div>
          <h1>Explore published plumes</h1>
          <p className="site-meta">
            {table ? (
              <>
                <span>{count(table.n)} methane plumes from Carbon Mapper and NASA EMIT</span>
                <span>Snapshot of {table.retrieved.slice(0, 10)}</span>
              </>
            ) : (
              "Methane plumes published by Carbon Mapper and NASA EMIT."
            )}
          </p>
        </div>
        <div className="refresh-control">
          <span role="status">{refreshText(refreshState)}</span>
          <button
            type="button"
            className="button"
            onClick={refresh}
            disabled={!table || refreshState.kind === "loading"}
          >
            <RefreshCw
              size={14}
              aria-hidden
              className={refreshState.kind === "loading" ? "spin" : undefined}
            />{" "}
            Check for newer plumes
          </button>
        </div>
      </div>

      <section className="surface explore-filters" aria-label="Plume filters">
        <LocationSearch onPick={(p) => setFocus({ lat: p.lat, lon: p.lon, zoom: 8 })} />
        <label className="settings-group">
          <span className="field-label">From</span>
          <input
            type="date"
            value={filters.from}
            aria-invalid={badDates}
            onChange={(e) => setFilters({ from: e.target.value })}
          />
        </label>
        <label className="settings-group">
          <span className="field-label">To</span>
          <input
            type="date"
            value={filters.to}
            aria-invalid={badDates}
            onChange={(e) => setFilters({ to: e.target.value })}
          />
        </label>
        <label className="settings-group">
          <span className="field-label">Minimum rate</span>
          <select
            value={filters.minRate}
            onChange={(e) => setFilters({ minRate: Number(e.target.value) })}
          >
            <option value={0}>Any, or not published</option>
            <option value={100}>0.1 t/h</option>
            <option value={500}>0.5 t/h</option>
            <option value={1000}>1 t/h</option>
            <option value={5000}>5 t/h</option>
            <option value={10000}>10 t/h</option>
          </select>
        </label>
        <label className="settings-group">
          <span className="field-label">Source</span>
          <select
            value={filters.source}
            onChange={(e) => setFilters({ source: e.target.value as PlumeFilters["source"] })}
          >
            <option value="all">All sources</option>
            <option value="CarbonMapper">Carbon Mapper</option>
            <option value="EMIT">NASA EMIT</option>
          </select>
        </label>
        <label className="settings-group">
          <span className="field-label">Sector</span>
          <select
            value={filters.sector ?? ""}
            onChange={(e) => setFilters({ sector: e.target.value || null })}
          >
            <option value="">All sectors</option>
            {table &&
              [...table.sectors].sort().map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
          </select>
        </label>
        <button type="button" className="button" onClick={() => setFiltersState(NO_FILTERS)}>
          Reset
        </button>
        <p className="filter-result" role="status">
          <Filter size={13} aria-hidden />
          {badDates
            ? "The start date is after the end date."
            : filtered && table
              ? `${count(filtered.index.length)} of ${count(table.n)} plumes match` +
                (filtered.hiddenNoRate
                  ? `. ${count(filtered.hiddenNoRate)} more have no published rate, so the minimum rate hides them.`
                  : ".")
              : "Loading plumes…"}
        </p>
      </section>

      <div className="explore-layout">
        <section className="surface map-panel explore-map" aria-label="Map of published plumes">
          {table && filtered ? (
            <ExploreMapClient
              table={table}
              index={filtered.index}
              selected={site ? selected : null}
              focus={focus}
              onSelect={setSelected}
              onView={onView}
            />
          ) : (
            <div className="map-loading" role={error ? "alert" : undefined}>
              {error ? (
                <div className="space-y-3 text-center">
                  <p>{error}</p>
                  <button type="button" className="button text-[color:var(--ink)]" onClick={load}>
                    Try again
                  </button>
                </div>
              ) : (
                "Loading plumes…"
              )}
            </div>
          )}
        </section>

        <section className="surface explore-side" aria-label="Plume list and details">
          {site && table && selected !== null ? (
            <PlumeDetails
              key={site.plumes[0]}
              table={table}
              site={site}
              selected={selected}
              onSelect={setSelected}
              onZoom={() => setFocus({ lat: site.lat, lon: site.lon, zoom: 14 })}
              onClose={() => setSelected(null)}
            />
          ) : (
            <>
              <div className="panel-heading">
                <h2>
                  <ListOrdered size={16} aria-hidden /> Top emitters in view
                </h2>
                <span className="panel-meta">{ranked ? `${count(ranked.total)} sites` : ""}</span>
              </div>
              <div className="segmented rank-choice" role="group" aria-label="Rank sites by">
                <button aria-pressed={ranking === "peak"} onClick={() => setRanking("peak")}>
                  Highest rate
                </button>
                <button aria-pressed={ranking === "days"} onClick={() => setRanking("days")}>
                  Most days seen
                </button>
              </div>
              {!ranked ? (
                <p className="panel-empty">{error ? "No data." : "Loading…"}</p>
              ) : ranked.top.length === 0 ? (
                <p className="panel-empty">
                  No plumes in view. Zoom out, move the map or relax the filters.
                </p>
              ) : (
                <ol className="emitter-list">
                  {ranked.top.map((s, i) => {
                    const label = placeLabel(s.place, s.lat, s.lon);
                    return (
                      <li key={s.plumes[0]}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelected(s.plumes[0]);
                            setFocus({ lat: s.lat, lon: s.lon, zoom: 11 });
                          }}
                        >
                          <span className="emitter-rank">{i + 1}</span>
                          <span className="emitter-name">
                            <strong>{label.title}</strong>
                            <small>{label.detail}</small>
                          </span>
                          <span className="emitter-value">
                            <strong>
                              {ranking === "peak"
                                ? formatRate(s.peakRate)
                                : `${s.days} ${s.days === 1 ? "day" : "days"}`}
                            </strong>
                            <small>
                              {ranking === "peak"
                                ? `${s.days} ${s.days === 1 ? "day" : "days"}`
                                : `max ${formatRate(s.peakRate).toLowerCase()}`}
                              , last {dayToIso(s.lastDay).slice(0, 7)}
                            </small>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              )}
              <p className="table-note">
                A site is all plumes within 1 km of its strongest one. The ranking reflects where
                and how often these instruments looked, not every emitter.
              </p>
            </>
          )}
        </section>
      </div>
      <p className="data-credit">
        Source:{" "}
        <a href="https://data.carbonmapper.org" target="_blank" rel="noreferrer">
          Carbon Mapper (data.carbonmapper.org)
        </a>
        , non-commercial use only under its{" "}
        <a href="https://carbonmapper.org/terms" target="_blank" rel="noreferrer">
          terms of use
        </a>
        , and{" "}
        <a href="https://doi.org/10.5067/EMIT/EMITL2BCH4PLM.002" target="_blank" rel="noreferrer">
          NASA EMIT L2B plume complexes V002
        </a>{" "}
        (LP DAAC). Coordinates are rounded to about 10 m and rates to 1 kg/h. The same{" "}
        <Term k="emit">EMIT</Term> observation can appear in both catalogues; only Carbon Mapper
        gives it a rate. Carbon Mapper notes that its catalogue may include early, uncalibrated
        Tanager results.
      </p>

      <section aria-labelledby="demo-sites">
        <h2 className="section-title" id="demo-sites">
          Demo sites, ready to open
        </h2>
        <DemoSites />
      </section>
    </div>
  );
}

function refreshText(r: Refresh): string {
  if (r.kind === "loading") return "Asking both catalogues…";
  if (r.kind === "error") return "Could not check. The snapshot is still shown.";
  if (r.kind === "idle") return "";
  const found = r.added ? `${count(r.added)} newer plumes added` : "No newer plumes";
  return r.errors.length ? `${found}. ${r.errors.join("; ")}.` : found;
}

function DemoSites() {
  const a = useAnalysis();
  return (
    <div className="explore-grid">
      {a.demoIndex.map((d) => (
        <article key={d.slug} className="surface explore-card">
          <div className="explore-image">
            <Image src={`/demo/${d.slug}/preview.png`} alt="" fill unoptimized />
          </div>
          <div className="explore-card-body">
            <h3>{d.title}</h3>
            <p>{d.blurb}</p>
            <div className="site-meta">
              <span>
                <MapPin size={13} aria-hidden /> {d.lat.toFixed(3)}°, {d.lon.toFixed(3)}°
              </span>
              <span>{d.nScenes} scenes</span>
            </div>
            <p>
              {d.from} to {d.to}
            </p>
            <Link
              href={`/?demo=${d.slug}`}
              onNavigate={() => a.queueMonitorDemo(d.slug)}
              className="button"
            >
              Open in Monitor <ArrowUpRight size={14} aria-hidden />
            </Link>
          </div>
        </article>
      ))}
    </div>
  );
}
