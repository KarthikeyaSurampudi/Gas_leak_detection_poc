"use client";

import { ChevronDown, LocateFixed, Play, SlidersHorizontal, Square } from "lucide-react";
import { useEffect, useState } from "react";

import type { ImagerySource } from "@/lib/types";
import { useAnalysis } from "./AnalysisProvider";
import { LocationSearch } from "./LocationSearch";
import { ProgressBar } from "./ProgressBar";
import { Term } from "./Term";

export function SitePanel() {
  const a = useAnalysis();
  const busy = a.status.phase === "running" || a.status.phase === "loading";
  return (
    <section className="surface">
      <div className="panel-heading">
        <h2>
          <SlidersHorizontal size={16} aria-hidden /> Analysis setup
        </h2>
      </div>
      <div className="settings">
        <LocationSearch onPick={(site) => a.setSite(site)} />
        <div className="settings-group">
          <label htmlFor="demo-site" className="field-label">
            Demo site
          </label>
          <div className="select-wrap">
            <select
              id="demo-site"
              value={a.activeDemo ?? ""}
              onChange={(e) => e.target.value && a.loadDemo(e.target.value)}
            >
              <option value="" disabled>
                Custom location
              </option>
              {a.demoIndex.map((d) => (
                <option key={d.slug} value={d.slug}>
                  {d.title}
                </option>
              ))}
            </select>
            <ChevronDown size={14} aria-hidden />
          </div>
        </div>
        <LocationInput
          key={`${a.site.lat},${a.site.lon}`}
          lat={a.site.lat}
          lon={a.site.lon}
          onSet={(lat, lon) => a.setSite({ lat, lon })}
        />
        <fieldset className="settings-group">
          <legend className="field-label">Date range</legend>
          <label className="subfield">
            Start date{" "}
            <input type="date" value={a.from} onChange={(e) => a.setDates(e.target.value, a.to)} />
          </label>
          <label className="subfield">
            End date{" "}
            <input type="date" value={a.to} onChange={(e) => a.setDates(a.from, e.target.value)} />
          </label>
        </fieldset>
        <div className="settings-group">
          <div className="cloud-label">
            <label className="field-label" htmlFor="cloud-limit">
              Max <Term k="cloud">cloud cover</Term>
            </label>
            <output htmlFor="cloud-limit">{a.maxCloud}%</output>
          </div>
          <input
            id="cloud-limit"
            type="range"
            min={0}
            max={100}
            value={a.maxCloud}
            onChange={(e) => a.setMaxCloud(Number(e.target.value))}
          />
        </div>
        <fieldset className="settings-group">
          <legend className="field-label">Detector</legend>
          <div className="segmented">
            {(["model", "mbmp"] as const).map((d) => (
              <button
                key={d}
                onClick={() => a.setParams({ detector: d })}
                aria-pressed={a.params.detector === d}
              >
                {d === "model" ? <Term k="marss2l">MARS-S2L</Term> : <Term k="mbmp">MBMP</Term>}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="settings-group">
          {busy ? (
            <button className="button" onClick={a.cancel}>
              <Square size={14} aria-hidden /> Cancel
            </button>
          ) : (
            <button className="button button-primary" onClick={a.runLiveAnalysis}>
              <Play size={14} aria-hidden />{" "}
              {a.activeDemo ? "Re-run live analysis" : "Run live analysis"}
            </button>
          )}
          <ProgressBar />
          <LiveSourceNote />
        </div>
      </div>
    </section>
  );
}

const SOURCE_NOTES: Record<ImagerySource, string> = {
  "open-data":
    "Live imagery: open Sentinel-2 L1C archive, works anywhere on land since 2017. The first run of a location downloads each scene; later runs are fast. Results are automatic and not analyst-checked.",
  "earth-engine":
    "Live imagery: Sentinel-2 L1C from Google Earth Engine. Results are automatic and not analyst-checked.",
};

/** Which imagery live analysis uses, from /api/status. */
function LiveSourceNote() {
  const [status, setStatus] = useState<{ imagery: ImagerySource; attribution: string } | null>(
    null,
  );
  useEffect(() => {
    const ac = new AbortController();
    fetch("/api/status", { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(setStatus)
      .catch(() => {}); // only a note: live analysis reports its own errors
    return () => ac.abort();
  }, []);
  if (!status) return null;
  return (
    <p className="settings-note">
      {SOURCE_NOTES[status.imagery]} {status.attribution}.
    </p>
  );
}

function LocationInput({
  lat,
  lon,
  onSet,
}: {
  lat: number;
  lon: number;
  onSet: (lat: number, lon: number) => void;
}) {
  const [latitude, setLatitude] = useState(String(lat));
  const [longitude, setLongitude] = useState(String(lon));
  return (
    <form
      className="settings-group"
      onSubmit={(e) => {
        e.preventDefault();
        onSet(Number(latitude), Number(longitude));
      }}
    >
      <div className="field-label">Coordinates</div>
      <div className="coordinate-fields">
        <label className="subfield">
          Latitude{" "}
          <input
            required
            type="number"
            min={-90}
            max={90}
            step="any"
            value={latitude}
            onChange={(e) => setLatitude(e.target.value)}
          />
        </label>
        <label className="subfield">
          Longitude{" "}
          <input
            required
            type="number"
            min={-180}
            max={180}
            step="any"
            value={longitude}
            onChange={(e) => setLongitude(e.target.value)}
          />
        </label>
      </div>
      <button className="text-button" type="submit">
        <LocateFixed size={14} aria-hidden /> Set location
      </button>
    </form>
  );
}
