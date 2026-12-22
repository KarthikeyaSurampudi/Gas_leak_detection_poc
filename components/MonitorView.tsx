"use client";

import {
  Activity,
  CalendarDays,
  Crosshair,
  Database,
  Layers3,
  List,
  MapPin,
  Satellite,
  Wind,
} from "lucide-react";
import { siteSummary } from "@/lib/processing/analytics";
import { AnalysisAlert } from "./AnalysisAlert";
import { useAnalysis } from "./AnalysisProvider";
import { DetectionsTable } from "./DetectionsTable";
import { ExportBar } from "./ExportBar";
import { MapClient } from "./MapClient";
import { MitigationCheck } from "./MitigationCheck";
import { SceneViewer } from "./SceneViewer";
import { SitePanel } from "./SitePanel";
import { SummaryCard } from "./SummaryCard";
import { Timeline } from "./Timeline";

export function MonitorView() {
  const a = useAnalysis();
  const summary = siteSummary(a.detections);
  const hasData = a.detections.length > 0;
  const busy = a.status.phase === "loading" || a.status.phase === "running";
  const waiting = busy
    ? "Loading scenes…"
    : "No scenes yet. Run a live analysis or choose a demo site.";
  const selectedId =
    a.selectedId ??
    a.detections.find((d) => d.detected)?.sceneId ??
    a.records.find((r) => r.rasters)?.meta.sceneId ??
    a.records[0]?.meta.sceneId;
  const selectedDate = a.records
    .find((r) => r.meta.sceneId === selectedId)
    ?.meta.datetime.slice(0, 10);
  const metrics = [
    {
      label: "Scenes analysed",
      value: a.records.length,
      detail: `${summary.clearScenes} clear · ${summary.excluded} excluded`,
      icon: Layers3,
    },
    {
      label: "Plume detections",
      value: summary.detections,
      detail: `${Math.round(summary.detectionFraction * 100)}% of clear scenes`,
      icon: Crosshair,
    },
    {
      label: "Median emission rate",
      value: summary.medianRateKgH === undefined ? "—" : (summary.medianRateKgH / 1000).toFixed(2),
      unit: "t/h",
      detail: "Across detected plumes",
      icon: Wind,
    },
  ];

  return (
    <div className="workspace-page monitor-page">
      <div className="page-heading">
        <div>
          <div className="site-mode">
            <span />
            {a.activeDemo ? "Demo dataset" : "Site monitoring"}
          </div>
          <h1>{a.site.name ?? "Custom location"}</h1>
          <div className="site-meta">
            <span>
              <MapPin size={14} aria-hidden /> {a.site.lat.toFixed(4)}°, {a.site.lon.toFixed(4)}°
            </span>
            <span>
              <CalendarDays size={14} aria-hidden /> {a.from || "—"} to {a.to || "—"}
            </span>
          </div>
        </div>
        <ExportBar detections={a.detections} mapId="monitor-map" timelineId="monitor-timeline" />
      </div>

      <AnalysisAlert />

      <section className="metric-grid" aria-label="Site metrics">
        {metrics.map(({ label, value, unit, detail, icon: Icon }) => (
          <div className="surface metric" key={label}>
            <div>
              <div className="metric-label">{label}</div>
              <div className="metric-value">
                {hasData ? value : "—"} {hasData && value !== "—" && unit && <small>{unit}</small>}
              </div>
              <div className="metric-detail">
                {hasData ? detail : busy ? "Loading…" : "No scenes yet"}
              </div>
            </div>
            <span className="metric-icon">
              <Icon size={18} aria-hidden />
            </span>
          </div>
        ))}
      </section>

      <div className="monitor-grid">
        <aside className="monitor-controls">
          <SitePanel />
        </aside>
        <div className="monitor-primary">
          <section className="surface map-panel" aria-labelledby="map-heading">
            <div className="panel-heading">
              <h2 id="map-heading">
                <MapPin size={16} aria-hidden /> Site map
              </h2>
              <span className="panel-meta">
                <Satellite size={13} aria-hidden />{" "}
                {selectedDate ? `Scene of ${selectedDate}` : "Background imagery only"}
              </span>
            </div>
            <div id="monitor-map">
              <MapClient />
            </div>
          </section>
          <section
            id="monitor-timeline"
            className="surface chart-panel"
            aria-labelledby="timeline-heading"
          >
            <div className="panel-heading">
              <h2 id="timeline-heading">
                <Activity size={16} aria-hidden /> Emission rate timeline
              </h2>
              <span className="panel-meta">Click a mark to inspect the scene</span>
            </div>
            {hasData || a.catalog.length ? (
              <Timeline
                detections={a.detections}
                catalog={a.catalog}
                selectedId={selectedId}
                onSelect={a.select}
                marker={a.intervention}
              />
            ) : (
              <p className="panel-empty">{waiting}</p>
            )}
          </section>
          <section className="surface" aria-labelledby="observations-heading">
            <div className="panel-heading">
              <h2 id="observations-heading">
                <List size={16} aria-hidden /> Scene observations
              </h2>
              <span className="panel-meta">{a.records.length} scenes</span>
            </div>
            {hasData ? (
              <DetectionsTable
                detections={a.detections}
                records={a.records}
                selectedId={selectedId}
                onSelect={a.select}
              />
            ) : (
              <p className="panel-empty">{waiting}</p>
            )}
          </section>
        </div>
        <aside className="monitor-inspector" aria-label="Scene and site details">
          <section className="surface">
            <div className="panel-heading">
              <h2>
                <Satellite size={16} aria-hidden /> Scene inspector
              </h2>
            </div>
            <SceneViewer />
          </section>
          <SummaryCard detections={a.detections} />
          <MitigationCheck
            detections={a.detections}
            date={a.intervention}
            onDate={a.setIntervention}
          />
          <div className="source-note">
            <Database size={14} aria-hidden />{" "}
            {a.activeDemo ? "Precomputed Sentinel-2 scenes" : "Live Sentinel-2 scenes"}
          </div>
        </aside>
      </div>
    </div>
  );
}
