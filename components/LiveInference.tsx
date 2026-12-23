"use client";

import {
  Check,
  ChevronDown,
  CircleAlert,
  Cpu,
  ListChecks,
  LoaderCircle,
  Play,
  Square,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { maybeGunzip } from "@/lib/client/demo";
import { probUrl, rgbUrl } from "@/lib/client/render";
import { preloadModel } from "@/lib/model/client";
import { infer } from "@/lib/model/infer";
import {
  compareWithStored,
  decodeInputs,
  GPU_TOLERANCE,
  type InputKind,
  type InputsManifest,
} from "@/lib/model/inputs";
import { backendLabel, useModelStatus } from "@/lib/model/status";
import { computeDetection, type DetectionParams } from "@/lib/processing/pipeline";
import type { SceneRecord } from "@/lib/processing/record";
import type { Detection } from "@/lib/types";

import { useAnalysis } from "./AnalysisProvider";
import { Term } from "./Term";

/** Demo scenes carry the dataset's own wind; live analysis never does. */
export const isPrecomputed = (r: SceneRecord) => r.meta.wind.source === "marss2l-dataset";

/** Brings the live-run panel into view and focuses its main button. */
export function showLiveRun() {
  const panel = document.getElementById("live-run");
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  panel?.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
  panel?.querySelector("button")?.focus({ preventScroll: true });
}

type Run = {
  /** live probability × 255, same encoding as the stored map */
  prob: Uint8Array;
  score: number;
  isPlume: boolean;
  pixels: number;
  ms: number;
  backend: string;
  threads?: number;
  maxDiff: number;
  identical: number;
};

const KIND: Record<InputKind, string> = {
  strong: "strong plume",
  weak: "weaker plume",
  none: "no plume",
  miss: "missed by the model",
  gated: "rejected by the plume gate",
  "false-alarm": "no expert label",
};

const day = (r: SceneRecord) => r.meta.datetime.slice(0, 10);
const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 9950 ? 2 : 1)} s`;

let manifestPromise: Promise<InputsManifest | null> | null = null;
function loadManifest() {
  manifestPromise ??= fetch("/demo/inputs.json")
    .then((r) => (r.ok ? (r.json() as Promise<InputsManifest>) : null))
    .catch(() => null)
    .then((m) => {
      if (!m) manifestPromise = null; // try again next time
      return m;
    });
  return manifestPromise;
}

async function runScene(slug: string, record: SceneRecord): Promise<Run> {
  const res = await fetch(`/demo/${slug}/inputs/${record.meta.sceneId}.bin`);
  if (!res.ok) throw new Error(`Could not load the satellite bands (${res.status})`);
  const inputs = decodeInputs(await maybeGunzip(await res.arrayBuffer()));
  const r = await infer(inputs);
  const { maxDiff, identical } = compareWithStored(r.probability, record.rasters!.prob);
  return {
    prob: Uint8Array.from(r.probability, (p) => Math.round(p * 255)),
    score: r.sceneScore,
    isPlume: r.isPlume,
    pixels: r.pixels,
    ms: r.ms ?? 0,
    backend: r.backend,
    threads: r.threads,
    maxDiff,
    identical,
  };
}

/**
 * Runs the real network on the visitor's machine for demo scenes whose raw bands are shipped
 * (public/demo/<slug>/inputs) and compares the outcome with the precomputed result.
 */
export function LiveInference({ record }: { record: SceneRecord }) {
  const [manifest, setManifest] = useState<InputsManifest | null>(null);
  const precomputed = isPrecomputed(record);
  useEffect(() => {
    if (precomputed) void loadManifest().then(setManifest);
  }, [precomputed]);

  const { records } = useAnalysis();
  const slug = useMemo(() => {
    const ids = new Set(records.map((r) => r.meta.sceneId));
    return Object.entries(manifest?.sites ?? {}).find(([, s]) =>
      s.some((x) => ids.has(x.sceneId)),
    )?.[0];
  }, [manifest, records]);

  if (!precomputed || !manifest || !slug) return null;
  // keyed: results and a running batch belong to one site
  return <SiteInference key={slug} slug={slug} manifest={manifest} record={record} />;
}

function SiteInference({
  slug,
  manifest,
  record,
}: {
  slug: string;
  manifest: InputsManifest;
  record: SceneRecord;
}) {
  const { records, select, params, catalog } = useAnalysis();
  const [runs, setRuns] = useState<Record<string, Run>>({});
  const [current, setCurrent] = useState<{ id: string; batch?: [number, number] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef(false);
  useEffect(() => {
    stop.current = false;
    return () => {
      stop.current = true;
    };
  }, []);

  const available = useMemo(
    () =>
      manifest.sites[slug].flatMap((s) => {
        const r = records.find((x) => x.meta.sceneId === s.sceneId);
        return r?.rasters ? [{ record: r, kind: s.kind }] : [];
      }),
    [manifest, slug, records],
  );

  const id = record.meta.sceneId;
  const hasInputs = available.some((s) => s.record.meta.sceneId === id);
  const run = runs[id];

  const start = async (list: SceneRecord[], batch: boolean) => {
    stop.current = false;
    setError(null);
    try {
      for (const [i, r] of list.entries()) {
        if (stop.current) break;
        setCurrent({ id: r.meta.sceneId, batch: batch ? [i + 1, list.length] : undefined });
        const result = await runScene(slug, r);
        setRuns((o) => ({ ...o, [r.meta.sceneId]: result }));
      }
    } catch (e) {
      setError((e as Error).message);
    }
    setCurrent(null);
  };

  const preload = () => void preloadModel().catch(() => {}); // a failure shows up on the real run
  const nearest = useMemo(() => {
    const t = Date.parse(record.meta.datetime);
    const gap = (r: SceneRecord) => Math.abs(Date.parse(r.meta.datetime) - t);
    return [...available].sort((a, b) => gap(a.record) - gap(b.record))[0];
  }, [available, record]);

  if (!available.length) return null;
  const done = available.filter((s) => runs[s.record.meta.sceneId]);
  const expert = catalog.find((c) => c.source === "IMEO" && c.datetime === record.meta.datetime);

  return (
    <section id="live-run" className="live-run" aria-labelledby="live-run-heading">
      <h3 id="live-run-heading">
        <Cpu size={14} aria-hidden /> Live model run
      </h3>

      {!hasInputs && (
        <p className="live-run-note">
          This scene shows its precomputed result only. The raw bands needed for a live run are
          included for {available.length} of the {records.length} scenes here.
        </p>
      )}
      {hasInputs && !run && !current && (
        <p className="live-run-note">
          Run the actual network on this scene, on your own computer, and compare it with the
          precomputed result.
        </p>
      )}

      <div className="live-run-actions">
        {hasInputs ? (
          <button
            className="button button-primary"
            onClick={() => start([record], false)}
            onPointerEnter={preload}
            onFocus={preload}
            disabled={!!current}
          >
            <Play size={14} aria-hidden /> {run ? "Run again" : "Run model now"}
          </button>
        ) : (
          <button className="button" onClick={() => select(nearest.record.meta.sceneId)}>
            Go to {day(nearest.record)} ({KIND[nearest.kind]})
          </button>
        )}
        {current?.batch ? (
          <button className="button" onClick={() => (stop.current = true)}>
            <Square size={12} aria-hidden /> Stop
          </button>
        ) : (
          <button
            className="button"
            onClick={() =>
              start(
                available.map((s) => s.record),
                true,
              )
            }
            disabled={!!current}
          >
            <ListChecks size={14} aria-hidden /> Run all {available.length}
          </button>
        )}
      </div>

      <Progress current={current} records={records} />
      {error && (
        <p className="live-run-error" role="alert">
          <CircleAlert size={14} aria-hidden /> {error}. Check the connection and try again.
        </p>
      )}

      {run && (
        <RunResult run={run} record={record} params={params} expert={expert?.rateKgH ?? !!expert} />
      )}

      <label className="live-run-picker">
        Scenes you can run live
        <span className="select-wrap">
          <select value={hasInputs ? id : ""} onChange={(e) => select(e.target.value)}>
            {!hasInputs && (
              <option value="" disabled>
                Choose a scene
              </option>
            )}
            {available.map((s) => (
              <option key={s.record.meta.sceneId} value={s.record.meta.sceneId}>
                {day(s.record)} · {KIND[s.kind]}
              </option>
            ))}
          </select>
          <ChevronDown size={14} aria-hidden />
        </span>
      </label>

      {done.length > 1 && (
        <table className="live-run-table">
          <caption>
            {done.length} live {done.length === 1 ? "run" : "runs"},{" "}
            {done.filter((s) => runs[s.record.meta.sceneId].maxDiff <= GPU_TOLERANCE).length} match
            the stored result
          </caption>
          <thead>
            <tr>
              <th scope="col">Scene</th>
              <th scope="col">Network</th>
              <th scope="col">Time</th>
              <th scope="col">Max diff.</th>
            </tr>
          </thead>
          <tbody>
            {done.map(({ record: r }) => {
              const x = runs[r.meta.sceneId];
              return (
                <tr key={r.meta.sceneId} data-selected={r.meta.sceneId === id || undefined}>
                  <td>
                    <button className="table-date" onClick={() => select(r.meta.sceneId)}>
                      {day(r)}
                    </button>
                  </td>
                  <td>{x.isPlume ? "plume" : "no plume"}</td>
                  <td>{seconds(x.ms)}</td>
                  <td>{x.maxDiff.toFixed(4)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Download and start-up progress; also visible while the model is being preloaded. */
function Progress({
  current,
  records,
}: {
  current: { id: string; batch?: [number, number] } | null;
  records: SceneRecord[];
}) {
  const m = useModelStatus();
  const loading = m.phase === "downloading" || m.phase === "starting";
  if (!current && !loading) return null;
  const mb = (n: number) => Math.round(n / 1e6);
  const scene = current && records.find((r) => r.meta.sceneId === current.id);
  const stage =
    m.phase === "downloading"
      ? m.total > 0
        ? "Downloading the model"
        : "Loading the model" // from this browser's own copy, or the download has not started
      : m.phase === "starting"
        ? m.fallbackReason
          ? "GPU not usable, starting on the CPU"
          : "Starting the model"
        : `Running the network${scene ? ` on ${day(scene)}` : ""}`;
  const pct = m.total ? (100 * m.loaded) / m.total : 0;
  return (
    <div className="live-run-progress">
      <p>
        <LoaderCircle size={14} className="spin" aria-hidden />
        <span role="status">
          {stage}
          {current?.batch && ` (${current.batch[0]} of ${current.batch[1]})`}
        </span>
        {m.phase === "downloading" && m.total > 0 && (
          <output>
            {mb(m.loaded)} of {mb(m.total)} MB
          </output>
        )}
      </p>
      {m.phase === "downloading" && (
        <div
          className="live-run-bar"
          role="progressbar"
          aria-label="Model download"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
        >
          <div style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

function RunResult({
  run,
  record,
  params,
  expert,
}: {
  run: Run;
  record: SceneRecord;
  params: DetectionParams;
  /** expert rate in kg/h, or whether there is an expert label at all */
  expert: number | boolean;
}) {
  const m = useModelStatus();
  const { width: W, height: H } = record.meta.grid;
  const rasters = record.rasters!;
  // Same gate and rate code as the rest of the app, fed with the live probabilities.
  const verdict = useMemo(
    () =>
      computeDetection(
        { meta: record.meta, rasters: { ...record.rasters!, prob: run.prob } },
        { ...params, detector: "model" },
      ).detection,
    [record, run, params],
  );
  const rgb = rgbUrl(rasters.rgbTarget, W, H);
  const matches = run.maxDiff <= GPU_TOLERANCE;

  return (
    <div className="live-run-result">
      <div className="live-run-maps">
        {(
          [
            ["Live, just now", run.prob],
            ["Precomputed", rasters.prob],
          ] as const
        ).map(([label, prob]) => (
          <figure key={label}>
            <div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={rgb} alt="" className="live-run-base" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={probUrl(prob, W, H)}
                alt={`Plume probability map, ${label.toLowerCase()}`}
              />
            </div>
            <figcaption>{label}</figcaption>
          </figure>
        ))}
      </div>
      <div className="live-run-legend" aria-hidden>
        Plume probability <span>0</span>
        <i />
        <span>1</span>
      </div>
      <p className={matches ? "live-run-match" : "live-run-error"}>
        {matches ? <Check size={14} aria-hidden /> : <CircleAlert size={14} aria-hidden />}
        <span>
          {matches ? "Matches" : "Differs from"} the stored result: max difference{" "}
          {run.maxDiff.toFixed(4)}.{" "}
          <span className="live-run-fine">
            {run.identical.toLocaleString("en")} of {run.prob.length.toLocaleString("en")} pixels
            are identical at the stored precision (1/255).
          </span>
        </span>
      </p>
      <dl>
        <dt>Network</dt>
        <dd>
          {run.isPlume ? `Plume: yes, ${run.pixels.toLocaleString("en")} pixels` : "Plume: no"}
        </dd>
        <dt>
          <Term k="confidence">Scene score</Term>
        </dt>
        <dd>{run.score.toFixed(2)}</dd>
        <dt>
          <Term k="gate">After gate</Term>
        </dt>
        <dd>{gateText(verdict)}</dd>
        <dt>
          <Term k="imeo">Expert label</Term>
        </dt>
        <dd>
          {typeof expert === "number"
            ? `plume, ${(expert / 1000).toFixed(2)} t/h`
            : expert
              ? "plume"
              : "none recorded"}
        </dd>
        <dt>Run time</dt>
        <dd>{seconds(run.ms)}</dd>
        <dt>Ran on</dt>
        <dd title={m.fallbackReason}>{backendLabel(run.backend, run.threads)}</dd>
      </dl>
    </div>
  );
}

function gateText(d: Detection): string {
  if (d.detected) return `plume, ${((d.rateKgH ?? 0) / 1000).toFixed(2)} t/h`;
  if (d.excludedReason === "cloud") return "excluded: clouds";
  if (d.excludedReason === "gate-failed") return "candidate rejected";
  return "no plume";
}
