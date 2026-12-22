"use client";

import { ArrowLeft, ArrowUpRight, LocateFixed } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import {
  analysisWindow,
  dayToIso,
  formatLatLon,
  formatRate,
  placeLabel,
  type PlumeSite,
  type PlumeTable,
} from "@/lib/explore/plumes";
import { EMIT_NASA } from "@/lib/explore/upstream";
import { haversineM } from "@/lib/geo";
import { DETECTION_LIMIT_KGH } from "@/lib/processing/constants";
import type { CatalogPlume } from "@/lib/types";

import { useAnalysis } from "./AnalysisProvider";
import { Term } from "./Term";

/** One site from the plume catalogue: the selected plume, its neighbours and the way into Monitor. */
export function PlumeDetails({
  table: t,
  site,
  selected,
  onSelect,
  onZoom,
  onClose,
}: {
  table: PlumeTable;
  site: PlumeSite;
  selected: number;
  onSelect: (plume: number) => void;
  onZoom: () => void;
  onClose: () => void;
}) {
  const a = useAnalysis();
  const [today] = useState(() => Math.floor(Date.now() / 86_400_000));
  const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => backRef.current?.focus({ preventScroll: true }), []);

  const label = placeLabel(site.place, site.lat, site.lon);
  const lat = t.lat[selected];
  const lon = t.lon[selected];
  const rate = t.rate[selected];
  const unc = t.unc[selected];
  const range = analysisWindow(t.day[selected], today);
  const rows = [...site.plumes].sort((x, y) => t.day[y] - t.day[x]);

  const name = label.detail === "Place not stated" ? undefined : `${label.title}, ${label.detail}`;
  // the same place and dates as a plain URL, for "open in new tab"
  const href = `/?${new URLSearchParams({ lat: lat.toFixed(5), lon: lon.toFixed(5), ...range })}`;

  return (
    <div className="plume-details">
      <div className="panel-heading">
        <button type="button" className="text-button" onClick={onClose} ref={backRef}>
          <ArrowLeft size={14} aria-hidden /> Top emitters
        </button>
        <button type="button" className="text-button" onClick={onZoom}>
          <LocateFixed size={14} aria-hidden /> Zoom to site
        </button>
      </div>
      <div className="plume-body">
        <div>
          <h2 className="section-title">{label.title}</h2>
          <p className="settings-note">{label.detail}</p>
        </div>
        <PlumePreview key={selected} table={t} plume={selected} />
        <dl className="plume-facts">
          <dt>Observed</dt>
          <dd>{dayToIso(t.day[selected])}</dd>
          <dt>
            <Term k="rate">Rate</Term>
          </dt>
          <dd>
            {Number.isNaN(rate) ? (
              "Not published"
            ) : (
              <>
                <b>{formatRate(rate)}</b>
                {!Number.isNaN(unc) && ` ± ${(unc / 1000).toFixed(2)}`}
              </>
            )}
          </dd>
          <dt>Instrument</dt>
          <dd>{t.instruments[t.instrument[selected]]}</dd>
          <dt>Sector</dt>
          <dd>{t.sectors[t.sector[selected]]}</dd>
          <dt>Position</dt>
          <dd>{formatLatLon(lat, lon)}</dd>
        </dl>
        <div className="analyse-box">
          <Link
            href={href}
            onNavigate={() => a.queueMonitorSite({ lat, lon, name }, range.from, range.to)}
            className="button button-primary"
          >
            Analyse this site <ArrowUpRight size={14} aria-hidden />
          </Link>
          <p className="settings-note">
            Opens Monitor here for {range.from} to {range.to}, where you start the Sentinel-2 run.
            {!Number.isNaN(rate) && rate < DETECTION_LIMIT_KGH && (
              <>
                {" "}
                This plume is below what Sentinel-2 can usually see (
                <Term k="detectionLimit">{DETECTION_LIMIT_KGH / 1000} t/h</Term>), so expect no
                detection for it.
              </>
            )}
          </p>
        </div>
        <div>
          <h3 className="field-label">
            {rows.length === 1
              ? "Only published plume at this site"
              : `${rows.length} plumes on ${site.days} ${site.days === 1 ? "day" : "days"}`}
          </h3>
          {site.medianRate !== null && rows.length > 1 && (
            <p className="settings-note">
              Highest {formatRate(site.peakRate)}, median {formatRate(site.medianRate)} of those
              with a rate
            </p>
          )}
        </div>
      </div>
      {rows.length > 1 && (
        <ul className="plume-list" aria-label="Plumes at this site">
          {rows.map((i) => (
            <li key={i}>
              <button
                type="button"
                aria-current={i === selected || undefined}
                onClick={() => onSelect(i)}
              >
                <span>{dayToIso(t.day[i])}</span>
                <span>{t.instruments[t.instrument[i]]}</span>
                <span>{formatRate(t.rate[i])}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Preview = { kind: "loading" } | { kind: "image"; url: string } | { kind: "none" };

/** The catalogue's own plume picture. Its link is signed and short-lived, so it is looked up live. */
function PlumePreview({ table: t, plume }: { table: PlumeTable; plume: number }) {
  const [preview, setPreview] = useState<Preview>({ kind: "loading" });
  useEffect(() => {
    const ac = new AbortController();
    const lat = t.lat[plume];
    const lon = t.lon[plume];
    const date = dayToIso(t.day[plume]);
    const source = t.instruments[t.instrument[plume]] === EMIT_NASA ? "EMIT" : "CarbonMapper";
    const q = new URLSearchParams({
      lat: String(lat),
      lon: String(lon),
      radiusKm: "0.2",
      from: date,
      to: date,
    });
    const timeout = setTimeout(() => ac.abort("timeout"), 15_000);
    fetch(`/api/catalog?${q}`, { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(({ plumes }: { plumes: CatalogPlume[] }) => {
        const distance = (p: CatalogPlume) => haversineM(lon, lat, p.lon, p.lat);
        const match = plumes
          .filter((p) => p.source === source && p.url?.split("?")[0].endsWith(".png"))
          .sort((x, y) => distance(x) - distance(y))[0];
        setPreview(
          match && distance(match) < 50 ? { kind: "image", url: match.url! } : { kind: "none" },
        );
      })
      .catch(() => {
        if (!ac.signal.aborted || ac.signal.reason === "timeout") setPreview({ kind: "none" });
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      ac.abort("closed");
    };
  }, [t, plume]);

  return (
    <div className="plume-preview">
      {preview.kind === "image" ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={preview.url}
          alt={`Methane plume observed on ${dayToIso(t.day[plume])}`}
          onError={() => setPreview({ kind: "none" })}
        />
      ) : (
        <span>
          {preview.kind === "loading" ? "Loading plume image…" : "No plume image available"}
        </span>
      )}
    </div>
  );
}
