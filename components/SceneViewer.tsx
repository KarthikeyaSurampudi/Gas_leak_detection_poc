"use client";

import { ArrowDown, ChevronsLeftRight, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { useEffect, useState } from "react";

import { DETECTION_LIMIT_KGH } from "@/lib/processing/constants";

import { useAnalysis } from "./AnalysisProvider";
import { isPrecomputed, LiveInference, showLiveRun } from "./LiveInference";
import { useSelected } from "./useSelected";
import { Term } from "./Term";

type Pair = "target-ref" | "rgb-mbmp";

/**
 * Selected-scene viewer: before/after swipe (T1-1) between target/reference or RGB/MBMP, mask outline,
 * wind, rate; plus the time-lapse player (T1-2).
 */
export function SceneViewer() {
  const { records, detections, select, layers, setLayers } = useAnalysis();
  const sel = useSelected();
  const [pair, setPair] = useState<Pair>("target-ref");
  const [split, setSplit] = useState(50);
  const [playing, setPlaying] = useState(false);

  const playable = records.filter((r) => r.rasters);
  const idx = sel ? playable.findIndex((r) => r.meta.sceneId === sel.record.meta.sceneId) : -1;
  const step = (k: number) => {
    if (!playable.length) return;
    const n = (Math.max(idx, 0) + k + playable.length) % playable.length;
    select(playable[n].meta.sceneId);
  };
  useEffect(() => {
    if (!playing) return;
    const h = setInterval(() => step(1), 900);
    return () => clearInterval(h);
  });

  if (!sel) return <p className="panel-empty">No scene selected.</p>;
  const d = detections.find((x) => x.sceneId === sel.record.meta.sceneId) ?? sel.detail.detection;
  const m = sel.record.meta;
  const left = sel.images?.rgb;
  const right = pair === "target-ref" ? sel.images?.rgbRef : sel.images?.mbmp;

  return (
    <div className="scene-body">
      <div className="scene-toolbar">
        <div>
          <time dateTime={m.datetime}>{m.datetime.slice(0, 10)}</time>
          <div className="scene-time">
            {m.datetime.slice(11, 16)} UTC ·{" "}
            {idx >= 0 ? `Scene ${idx + 1} of ${playable.length}` : "No playable raster"}
          </div>
        </div>
        <div className="scene-playback">
          <button
            className="icon-button"
            onClick={() => step(-1)}
            disabled={!playable.length}
            aria-label="Previous scene"
          >
            <SkipBack size={14} />
          </button>
          <button
            className="icon-button"
            onClick={() => setPlaying((p) => !p)}
            disabled={!playable.length}
            aria-label={playing ? "Pause" : "Play"}
          >
            {playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button
            className="icon-button"
            onClick={() => step(1)}
            disabled={!playable.length}
            aria-label="Next scene"
          >
            <SkipForward size={14} />
          </button>
        </div>
      </div>
      {sel.record.rasters && (
        <div className="scene-origin">
          <span className="result-origin">
            {d.detector === "mbmp"
              ? "Computed in the browser"
              : isPrecomputed(sel.record)
                ? "Precomputed model result"
                : "Computed by live analysis"}
          </span>
          {isPrecomputed(sel.record) && (
            <button className="text-button" onClick={showLiveRun}>
              Run it live <ArrowDown size={12} aria-hidden />
            </button>
          )}
        </div>
      )}
      <div className="scene-content">
        {sel.images ? (
          <div className="scene-comparison">
            <div
              className="scene-image"
              style={{ aspectRatio: `${m.grid.width} / ${m.grid.height}` }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={right}
                alt=""
                className="absolute inset-0 h-full w-full [image-rendering:pixelated]"
              />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={left}
                alt=""
                className="absolute inset-0 h-full w-full [image-rendering:pixelated]"
                style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
              />
              {sel.images.mask && layers.mask && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={sel.images.mask}
                  alt=""
                  className="absolute inset-0 h-full w-full opacity-60 [image-rendering:pixelated]"
                />
              )}
              <div className="scene-divider" style={{ left: `${split}%` }}>
                <span>
                  <ChevronsLeftRight size={14} aria-hidden />
                </span>
              </div>
              <span className="image-label image-label-left">
                {pair === "target-ref" ? <Term k="target">target</Term> : "RGB"}
              </span>
              <span className="image-label image-label-right">
                {pair === "target-ref" ? (
                  <Term k="reference">reference {m.referenceDatetime?.slice(0, 10) ?? ""}</Term>
                ) : (
                  <Term k="mbmp">MBMP</Term>
                )}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={split}
              onChange={(e) => setSplit(Number(e.target.value))}
              className="scene-swipe"
              aria-label="Image comparison split"
            />
            <div className="segmented">
              {(["target-ref", "rgb-mbmp"] as const).map((p) => (
                <button key={p} onClick={() => setPair(p)} aria-pressed={pair === p}>
                  {p === "target-ref" ? "Target ↔ reference" : "RGB ↔ MBMP"}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="scene-no-image">
            {d.excludedReason === "cloud" ? "cloudy" : "no imagery"}
          </div>
        )}
        <div className="scene-details">
          <p>
            {d.detected ? (
              <span className="detection-status">
                Plume detected · <Term k="rate">{(d.rateKgH! / 1000).toFixed(2)}</Term>{" "}
                <Term k="th">t/h</Term> (
                <Term k="range">
                  {(d.rateRangeKgH![0] / 1000).toFixed(2)}–{(d.rateRangeKgH![1] / 1000).toFixed(2)}
                </Term>
                )
              </span>
            ) : d.excludedReason === "cloud" || d.excludedReason === "no-reference" ? (
              <span className="text-neutral-500">
                <Term k="excluded">Excluded</Term>:{" "}
                {d.excludedReason === "cloud" ? "clouds" : "no reference scene"}
              </span>
            ) : (
              <span>
                No plume detected above{" "}
                <Term k="detectionLimit">~{DETECTION_LIMIT_KGH / 1000} t/h</Term>
              </span>
            )}
          </p>
          <p className="text-neutral-600">
            Detector:{" "}
            <Term k={d.detector === "mbmp" ? "mbmp" : "marss2l"}>
              {d.detector === "mbmp" ? "MBMP" : "MARS-S2L"}
            </Term>{" "}
            · <Term k="confidence">confidence</Term> {d.confidence.toFixed(2)}
          </p>
          {d.areaM2 !== undefined && (
            <p className="text-neutral-600">
              Area {(d.areaM2 / 1e4).toFixed(1)} ha · <Term k="ime">IME</Term>{" "}
              {Math.round(d.imeKg ?? 0)} kg
            </p>
          )}
          <p className="text-neutral-600">
            <Term k="wind">Wind</Term> {m.wind.speed.toFixed(1)} m/s from{" "}
            {Math.round(m.wind.direction)}° (<Term k="windSource">{m.wind.source}</Term>)
          </p>
          <p className="text-neutral-600">
            <Term k="spacecraft">{m.spacecraft}</Term> · <Term k="sza">SZA</Term> {m.sza.toFixed(1)}
            ° · <Term k="cloud">cloud</Term> {m.cloudPct}%
          </p>
          {sel.detail.components &&
            sel.detail.components.some((c) => !c.passed && c.npix >= 20) && (
              <p className="text-neutral-500">
                <Term k="gate">Rejected candidates</Term>:{" "}
                {sel.detail.components
                  .filter((c) => !c.passed && c.npix >= 20)
                  .slice(0, 3)
                  .map((c) => `${c.npix} px (${c.reason})`)
                  .join(", ")}
              </p>
            )}
          <LiveInference record={sel.record} />
          <fieldset className="scene-layers">
            <legend className="field-label">Map layers</legend>
            {(["rgb", "mbmp", "mask", "catalog", "wind"] as const).map((k) => (
              <label key={k} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={layers[k]}
                  onChange={(e) => setLayers({ [k]: e.target.checked })}
                />
                {
                  {
                    rgb: "RGB",
                    mbmp: <Term k="mbmp">MBMP</Term>,
                    mask: <Term k="mask">Mask</Term>,
                    catalog: <Term k="catalogue">Catalogue</Term>,
                    wind: <Term k="wind">Wind</Term>,
                  }[k]
                }
              </label>
            ))}
          </fieldset>
        </div>
      </div>
    </div>
  );
}
