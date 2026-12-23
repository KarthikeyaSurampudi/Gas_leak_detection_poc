"use client";

import { ArrowLeft, Printer } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { useAnalysis } from "@/components/AnalysisProvider";
import { SceneFigure } from "@/components/SceneFigure";
import { stretchUrl } from "@/components/stretchUrl";
import { maskUrl, mbmpUrl } from "@/lib/client/render";
import { matchCatalog, mitigationCheck, siteSummary } from "@/lib/processing/analytics";
import { computeDetection, type DetectionParams } from "@/lib/processing/pipeline";
import type { SceneRecord } from "@/lib/processing/record";
import type { Detection } from "@/lib/types";

import { ratesToReview, REVIEW_FACTOR, typicalScene } from "./reportStats";
import { ReportTimeline } from "./ReportTimeline";

const day = (iso: string) => iso.slice(0, 10);
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
/** Calendar days, with "(2)" where two scenes (overlapping tiles) share a day. */
const dayList = (dets: Detection[]) => {
  const n = new Map<string, number>();
  for (const d of dets) n.set(day(d.datetime), (n.get(day(d.datetime)) ?? 0) + 1);
  return [...n].map(([k, c]) => (c > 1 ? `${k} (${c})` : k)).join(", ");
};
const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
const th = (kgH: number | undefined, digits = 1) =>
  kgH === undefined ? "–" : (kgH / 1000).toFixed(digits);
const int = (n: number) => Math.round(n).toLocaleString("en-GB");
const roundTo2 = (n: number) => Number(n.toPrecision(2)).toLocaleString("en-GB");
const pct = (f: number) => `${Math.round(100 * f)}%`;
const coord = (lat: number, lon: number) =>
  `${Math.abs(lat).toFixed(5)}° ${lat >= 0 ? "N" : "S"}, ${Math.abs(lon).toFixed(5)}° ${lon >= 0 ? "E" : "W"}`;

export function ReportView() {
  const a = useAnalysis();
  const name = a.site.name ?? "Custom location";
  const ready = a.detections.length > 0;

  // The browser proposes the document title as the PDF file name.
  useEffect(() => {
    if (!ready) return;
    const before = document.title;
    document.title = `Methane report, ${name}`;
    return () => {
      document.title = before;
    };
  }, [ready, name]);

  const busy =
    !a.demoIndex.length || a.status.phase === "loading" || (!ready && a.status.phase === "running");
  const partial = ready && a.status.phase === "running";

  return (
    <div className="workspace-page report-page">
      <div className="report-toolbar">
        <Link className="button" href="/">
          <ArrowLeft size={15} aria-hidden /> Back to Monitor
        </Link>
        <p role="status">
          {partial
            ? `Still analysing: ${a.status.done} of ${a.status.total} scenes done. This report will keep updating.`
            : ready
              ? "Choose “Save as PDF” in the print dialog."
              : ""}
        </p>
        <button
          className="button button-primary"
          onClick={() => window.print()}
          disabled={!ready || partial}
        >
          <Printer size={15} aria-hidden /> Print or save as PDF
        </button>
      </div>
      {ready ? (
        <ReportDocument name={name} partial={partial} />
      ) : busy ? (
        <div className="report-sheet report-message" role="status">
          Preparing the report
        </div>
      ) : (
        <div className="report-sheet report-message">
          <h1>No analysis to report yet</h1>
          <p>
            {a.status.errors[0] ??
              "Results of a live analysis stay in the browser tab that ran it and are not stored in the link."}{" "}
            Run the analysis in Monitor, then choose Export, Site report.
          </p>
        </div>
      )}
    </div>
  );
}

function ReportDocument({ name, partial }: { name: string; partial: boolean }) {
  const { detections, records, catalog, params, activeDemo, site, from, to, ...a } = useAnalysis();
  // mounted only in the browser, once there is data, so this is the time the report was opened
  const [generated] = useState(() => new Date().toISOString());

  const s = siteSummary(detections);
  const review = useMemo(() => ratesToReview(detections), [detections]);
  // implausible rates would dominate the total, so it is integrated without those scenes
  const usable = siteSummary(detections.filter((d) => !review.has(d.sceneId)));
  const hits = detections.filter((d) => d.detected);
  const excluded = detections.filter(
    (d) => d.excludedReason === "cloud" || d.excludedReason === "no-reference",
  );
  const clear = detections.filter((d) => !d.detected && !excluded.includes(d));
  const gated = clear.filter((d) => d.excludedReason === "gate-failed").length;
  const mitigation = a.intervention
    ? mitigationCheck(detections, `${a.intervention}T00:00:00Z`)
    : null;
  const isModel = params.detector === "model";

  const picked = a.selectedId
    ? records.find((r) => r.meta.sceneId === a.selectedId && r.rasters)
    : undefined;
  const typical = typicalScene(detections);
  const scene =
    picked ??
    records.find((r) => r.meta.sceneId === typical?.sceneId) ??
    records.find((r) => r.rasters);

  const sources = [...new Set(catalog.map((c) => c.source))];
  const comparison = sources.map((src) => ({
    src,
    m: matchCatalog(
      detections,
      catalog.filter((c) => c.source === src),
    ),
    n: catalog.filter((c) => c.source === src).length,
  }));

  return (
    <article className="report-sheet">
      <header className="report-header">
        <p className="report-kind">Soothsayer Analytics · Methane site report</p>
        <h1>{name}</h1>
        <dl>
          <Fact k="Location">{coord(site.lat, site.lon)}</Fact>
          <Fact k="Period">
            {shortDate(from)} to {shortDate(to)}
          </Fact>
          <Fact k="Detector">{isModel ? "MARS-S2L neural network" : "MBMP threshold"}</Fact>
          <Fact k="Report created">{shortDate(generated)}</Fact>
        </dl>
      </header>

      <section>
        <p className="report-finding">
          {s.detections > 0
            ? `Plumes were detected on ${s.detections} of ${s.clearScenes} clear satellite scenes (${pct(s.detectionFraction)}), with a median estimated rate of ${th(s.medianRateKgH)} t/h.`
            : `No plume detected above ~1 t/h on ${s.clearScenes} clear scenes.`}
          {s.persistent && " It counts as a persistent emitter."}
        </p>
        {!isModel && (
          <p className="report-note">
            Made with the simple MBMP baseline, which finds few plumes and often gives implausible
            rates. Use the MARS-S2L detector for conclusions about this site.
          </p>
        )}
        {partial && (
          <p className="report-note">
            The analysis was still running when this was created, so scenes are missing.
          </p>
        )}
        <table className="report-summary">
          <tbody>
            <tr>
              <th scope="row">Clear scenes analysed</th>
              <td>{s.clearScenes}</td>
              <th scope="row">First detection</th>
              <td>{s.firstDetection ? longDate(s.firstDetection) : "–"}</td>
            </tr>
            <tr>
              <th scope="row">Scenes with a plume</th>
              <td>
                {s.detections} ({pct(s.detectionFraction)})
              </td>
              <th scope="row">Last detection</th>
              <td>{s.lastDetection ? longDate(s.lastDetection) : "–"}</td>
            </tr>
            <tr>
              <th scope="row">Scenes not analysed</th>
              <td>{excluded.length}</td>
              <th scope="row">Median rate</th>
              <td>{s.medianRateKgH === undefined ? "–" : `${th(s.medianRateKgH)} t/h`}</td>
            </tr>
            {usable.detections > 0 && usable.roughTotalT !== undefined && (
              <tr>
                <th scope="row">Rough total emitted</th>
                <td colSpan={3}>
                  about {roundTo2(usable.roughTotalT)} t{" "}
                  <span>
                    (order of magnitude: assumes a steady change between scenes
                    {review.size > 0 && `; leaves out implausible rates, marked †`})
                  </span>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <section>
        <h2>Emission rate over time</h2>
        <ReportTimeline detections={detections} catalog={catalog} marker={a.intervention} />
      </section>

      {scene && (
        <SceneSection
          record={scene}
          params={params}
          why={
            picked
              ? "Scene selected in Monitor."
              : typical
                ? "Shown because its rate is closest to the site's median."
                : "First analysed scene."
          }
          review={review}
        />
      )}

      {mitigation && (
        <section className="report-keep">
          <h2>Before and after {longDate(a.intervention!)}</h2>
          <p>
            <strong>{verdictText[mitigation.verdict]}</strong>{" "}
            {mitigation.verdict === "insufficient data"
              ? "At least three clear scenes are needed on each side."
              : "This compares detection frequency and median rate only. It cannot show why they changed."}
          </p>
          <table>
            <thead>
              <tr>
                <th scope="col">Period</th>
                <th scope="col" className="num">
                  Clear scenes
                </th>
                <th scope="col" className="num">
                  With a plume
                </th>
                <th scope="col" className="num">
                  Share
                </th>
                <th scope="col" className="num">
                  Median rate (t/h)
                </th>
              </tr>
            </thead>
            <tbody>
              {(["before", "after"] as const).map((k) => (
                <tr key={k}>
                  <th scope="row">{k === "before" ? "Before" : "From that date on"}</th>
                  <td className="num">{mitigation[k].clear}</td>
                  <td className="num">{mitigation[k].detections}</td>
                  <td className="num">{pct(mitigation[k].frequency)}</td>
                  <td className="num">{th(mitigation[k].medianRateKgH)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {comparison.length > 0 && (
        <section className="report-keep">
          <h2>Comparison with published plumes</h2>
          <table>
            <thead>
              <tr>
                <th scope="col">Source</th>
                <th scope="col" className="num">
                  Plumes
                </th>
                <th scope="col" className="num">
                  Also detected here
                </th>
                <th scope="col" className="num">
                  Not detected here
                </th>
                <th scope="col" className="num">
                  No clear scene ±1 day
                </th>
              </tr>
            </thead>
            <tbody>
              {comparison.map(({ src, m, n }) => (
                <tr key={src}>
                  <th scope="row">{sourceLabel[src] ?? src}</th>
                  <td className="num">{n}</td>
                  <td className="num">{m.hits}</td>
                  <td className="num">{m.misses.length}</td>
                  <td className="num">{m.notComparable.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="report-note">
            Matched within 5 km and one day. Emissions can start or stop within a day, so a mismatch
            with another satellite or aircraft is not necessarily an error.
          </p>
        </section>
      )}

      {hits.length > 0 && (
        <section>
          <h2>Detections</h2>
          <DetectionRows hits={hits} records={records} review={review} />
          <p className="report-note">
            Range is ±1σ, with wind speed assumed uncertain by 50%. Wind is the direction it blows
            from.
            {review.size > 0 &&
              ` † Rate is zero or more than ${REVIEW_FACTOR} times away from the site median: do not use it without checking the images.`}
          </p>
        </section>
      )}

      {(clear.length > 0 || excluded.length > 0) && (
        <section className="report-dates">
          {clear.length > 0 && (
            <p>
              <strong>
                No plume detected above ~1 t/h on {clear.length} clear{" "}
                {clear.length === 1 ? "scene" : "scenes"}:
              </strong>{" "}
              {dayList(clear)}.
              {gated > 0 &&
                ` On ${gated} of these a candidate was found but rejected by the plausibility checks.`}
            </p>
          )}
          {excluded.length > 0 && (
            <p>
              <strong>Not analysed (cloud or no reference image):</strong> {dayList(excluded)}.
            </p>
          )}
        </section>
      )}

      <section>
        <h2>Method</h2>
        <p>
          Each Sentinel-2 scene is compared with a reference scene of the same place from another
          day. Methane absorbs more light in band 12 (about 2,200 nm) than in band 11 (about 1,610
          nm), so a plume lowers the ratio of the two.{" "}
          {isModel
            ? `The MARS-S2L neural network (version ${scene?.meta.modelVersion ?? "MARSS2L_20250326"}) reads both scenes, the wind and a cloud mask, and gives each pixel a plume probability.`
            : "The smoothed ratio is compared with a fixed threshold. This simple baseline gives many false and missed detections; the neural network is the recommended detector."}
        </p>
        <p>
          The mass of extra methane in the plume (IME) is converted to a rate with Q = U
          <sub>eff</sub> × IME / L, where L is the square root of the plume area and U<sub>eff</sub>{" "}
          = 0.33 × wind speed + 0.45 m/s.
        </p>
        <p>
          <strong>Settings used:</strong> {settingsText(params)}
        </p>
      </section>

      <section>
        <h2>Limitations</h2>
        <ul>
          <li>
            Plumes below about 1 to 2 t/h are usually not visible to Sentinel-2, and the limit is
            higher over varied ground. No detection does not mean no emission.
          </li>
          <li>
            Rates are estimates from one image and modelled wind, not measurements. Treat them as
            orders of magnitude.
          </li>
          <li>
            Satellites pass every few days in daylight and need clear sky. Nothing is known about
            the time between scenes.
          </li>
          <li>
            Detections are automatic and can be false. They have not been checked on the ground and
            do not identify the responsible equipment or operator.
          </li>
        </ul>
      </section>

      <section className="report-sources">
        <h2>Data sources and licences</h2>
        <ul>
          <li>
            Imagery: contains modified Copernicus Sentinel data {yearsText(records)}, processed for
            this report.
          </li>
          {(isModel || activeDemo) && (
            <li>
              {activeDemo
                ? "Scenes, wind and model weights: MARS-S2L dataset and model"
                : "Model weights: MARS-S2L"}
              , UNEP International Methane Emissions Observatory, CC BY-NC-SA 4.0. Non-commercial
              use only; share adaptations under the same licence.
            </li>
          )}
          {records.some((r) => r.meta.wind.source === "open-meteo") && (
            <li>Wind: Open-Meteo.com historical weather data, CC BY 4.0.</li>
          )}
          {sources.length > 0 && (
            <li>
              Published plumes: {sources.map((x) => sourceLabel[x] ?? x).join("; ")}. Each source
              has its own terms of use.
            </li>
          )}
          <li>
            Method: Mateo-Garcia et al. 2025 (arXiv:2511.21777); Varon et al. 2021 (AMT 14, 2771);
            Gorroño et al. 2023 (AMT 16, 89).
          </li>
        </ul>
        <p className="report-note">
          Produced by a proof-of-concept tool for non-commercial demonstration. Not a compliance or
          regulatory document.
        </p>
      </section>
    </article>
  );
}

const verdictText = {
  reduced: "Emissions seen from space were lower afterwards.",
  increased: "Emissions seen from space were higher afterwards.",
  "no change": "No clear change.",
  "insufficient data": "Not enough clear scenes to compare.",
} as const;

const sourceLabel: Record<string, string> = {
  IMEO: "UNEP IMEO labels (same images)",
  EMIT: "NASA EMIT",
  CarbonMapper: "Carbon Mapper",
};

function settingsText(p: DetectionParams): string {
  return [
    p.detector === "model"
      ? `probability threshold ${p.probThreshold}`
      : `signal threshold ${p.mbmpThreshold}`,
    `minimum plume area ${p.minAreaPx} pixels (${(p.minAreaPx / 100).toLocaleString("en-GB")} ha)`,
    `plume must reach within ${p.sourceRadiusM} m of the site`,
    `at most ${p.windToleranceDeg}° from the wind line`,
    ...(p.rejectUpwind ? ["mostly upwind plumes rejected"] : []),
  ]
    .join("; ")
    .concat(".");
}

function yearsText(records: SceneRecord[]): string {
  const y = records.map((r) => r.meta.datetime.slice(0, 4)).sort();
  return y[0] === y[y.length - 1] ? y[0] : `${y[0]}–${y[y.length - 1]}`;
}

function Fact({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div>
      <dt>{k}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function SceneSection({
  record,
  params,
  why,
  review,
}: {
  record: SceneRecord;
  params: DetectionParams;
  why: string;
  review: Set<string>;
}) {
  const m = record.meta;
  const r = record.rasters!;
  const { width: W, height: H } = m.grid;
  const { detection: d, mask, mbmp } = computeDetection(record, params);
  const rgb = stretchUrl(r.rgbTarget, W, H);
  return (
    <section className="report-keep">
      <h2>
        Example scene, {longDate(m.datetime)}, {m.datetime.slice(11, 16)} UTC, Sentinel-
        {m.spacecraft.slice(1)}
      </h2>
      <div className="report-scene">
        <figure>
          <SceneFigure
            grid={m.grid}
            site={m.site}
            windFrom={m.wind.direction}
            layers={[{ src: rgb }, { src: mask && maskUrl(mask, W, H), tone: "mask" }]}
            alt={mask ? "Satellite image with the detected plume in yellow" : "Satellite image"}
          />
          <figcaption>
            Natural colour, enhanced{mask ? ", plume in yellow" : ""}. Blue dot: site. Arrow: where
            the wind blows to.
          </figcaption>
        </figure>
        {mbmp && (
          <figure>
            <SceneFigure
              grid={m.grid}
              layers={[{ src: mbmpUrl(mbmp, r.valid, W, H) }]}
              scaleBar={false}
              alt="Methane signal map, with methane-like areas in magenta"
            />
            <figcaption>
              Methane signal (band 12 / band 11 against the reference). Magenta: methane-like.
            </figcaption>
          </figure>
        )}
        <dl>
          <Fact k="Result">
            {d.detected
              ? "Plume detected"
              : d.excludedReason === "cloud"
                ? "Too cloudy"
                : "No plume detected above ~1 t/h"}
          </Fact>
          {d.detected && (
            <>
              <Fact k="Rate">
                {th(d.rateKgH)} t/h ({th(d.rateRangeKgH?.[0])} to {th(d.rateRangeKgH?.[1])})
                {review.has(d.sceneId) && " †"}
              </Fact>
              <Fact k="Plume">
                {((d.areaM2 ?? 0) / 10_000).toFixed(1)} ha, {int(d.imeKg ?? 0)} kg of extra methane
              </Fact>
            </>
          )}
          <Fact k="Confidence">{d.confidence.toFixed(2)} of 1</Fact>
          <Fact k="Wind">
            {m.wind.speed.toFixed(1)} m/s from {Math.round(m.wind.direction)}°
          </Fact>
          {m.referenceDatetime && <Fact k="Compared with">{longDate(m.referenceDatetime)}</Fact>}
          <p>{why}</p>
        </dl>
      </div>
    </section>
  );
}

function DetectionRows({
  hits,
  records,
  review,
}: {
  hits: Detection[];
  records: SceneRecord[];
  review: Set<string>;
}) {
  const craft = new Map(records.map((r) => [r.meta.sceneId, r.meta.spacecraft]));
  return (
    <table className="report-detections">
      <thead>
        <tr>
          <th scope="col">Date</th>
          <th scope="col">Satellite</th>
          <th scope="col" className="num">
            Rate (t/h)
          </th>
          <th scope="col" className="num">
            Range (t/h)
          </th>
          <th scope="col" className="num">
            Area (ha)
          </th>
          <th scope="col" className="num">
            Mass (kg)
          </th>
          <th scope="col" className="num">
            Confidence
          </th>
          <th scope="col" className="num">
            Wind
          </th>
        </tr>
      </thead>
      <tbody>
        {hits.map((d) => (
          <tr key={d.sceneId}>
            <th scope="row">{day(d.datetime)}</th>
            <td>{craft.get(d.sceneId)}</td>
            <td className="num">
              {review.has(d.sceneId) && "† "}
              {th(d.rateKgH, 2)}
            </td>
            <td className="num">
              {th(d.rateRangeKgH?.[0], 2)} to {th(d.rateRangeKgH?.[1], 2)}
            </td>
            <td className="num">{((d.areaM2 ?? 0) / 10_000).toFixed(1)}</td>
            <td className="num">{int(d.imeKg ?? 0)}</td>
            <td className="num">{d.confidence.toFixed(2)}</td>
            <td className="num">
              {d.wind.speed.toFixed(1)} m/s, {Math.round(d.wind.direction)}°
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
