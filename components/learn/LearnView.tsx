"use client";

import { ArrowLeft, ArrowRight, ArrowUpRight, Check, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { useAnalysis } from "@/components/AnalysisProvider";
import { SceneFigure } from "@/components/SceneFigure";
import { stretchUrl } from "@/components/stretchUrl";
import { Term } from "@/components/Term";
import { loadDemoRecord, loadDemoSite } from "@/lib/client/demo";
import { maskUrl, mbmpUrl, probUrl } from "@/lib/client/render";
import { lonLatToPixel, pixelAreaM2 } from "@/lib/geo";
import { A_UEFF_S2, B_UEFF_S2 } from "@/lib/processing/constants";
import { fluxRate } from "@/lib/processing/ime";
import { median } from "@/lib/processing/analytics";
import { computeDetection, DEFAULT_PARAMS } from "@/lib/processing/pipeline";
import type { SceneRecord } from "@/lib/processing/record";
import { airMassFactor, deltaXch4 } from "@/lib/processing/retrieval";
import type { CatalogPlume } from "@/lib/types";

import { BandsFigure } from "./BandsFigure";
import { ACCURACY, BANDS, MBMP_TOTAL, RATES_WITHIN_2X, SCENES, SOURCES, total } from "./facts";
import styles from "./learn.module.css";
import { MASS_MAX_PPB, massUrl } from "./massUrl";

type SceneKey = (typeof SCENES)[number]["key"];
type Loaded = { key: SceneKey; record: SceneRecord; siteName: string; label?: CatalogPlume };

type Step = {
  title: string;
  figure: ReactNode;
  legend?: ReactNode;
  value: ReactNode;
  caption: string;
  body: ReactNode;
  detail: ReactNode;
};

const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
const th = (kgH: number) => (kgH / 1000).toFixed(1);

export function LearnView() {
  const [sceneKey, setSceneKey] = useState<SceneKey>("clear");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState(0);

  useEffect(() => {
    let live = true;
    const want = SCENES.find((s) => s.key === sceneKey)!;
    (async () => {
      const site = await loadDemoSite(want.slug);
      const meta = site.scenes.find((s) => s.datetime.startsWith(want.date));
      if (!meta) throw new Error("the example scene is missing");
      const record = await loadDemoRecord(want.slug, meta);
      if (!live) return;
      const label = site.catalog.find(
        (c) => c.source === "IMEO" && c.datetime.slice(0, 10) === want.date,
      );
      setLoaded({ key: want.key, record, siteName: site.title, label });
      setError(null);
    })().catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [sceneKey]);

  const steps = useMemo(() => (loaded ? buildSteps(loaded) : null), [loaded]);
  const spacecraft = (loaded?.record.meta.spacecraft ?? "S2B") as keyof typeof BANDS;

  return (
    <div className={`workspace-page secondary-page ${styles.page}`}>
      <div className="page-heading">
        <div>
          <h1>How it works</h1>
          <p className={styles.lede}>
            Methane is invisible, but it absorbs a narrow slice of infrared sunlight. Seven steps
            turn that shadow into an emission rate, shown here on a real Sentinel-2 scene.
          </p>
        </div>
        <div className={`segmented ${styles.scenes}`} role="group" aria-label="Example scene">
          {SCENES.map((s) => (
            <button
              key={s.key}
              aria-pressed={sceneKey === s.key}
              onClick={() => {
                setSceneKey(s.key);
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {error ? (
        <p className="surface panel-empty" role="alert">
          The example scene could not be loaded ({error}). Reload the page to try again.
        </p>
      ) : steps && loaded ? (
        <Walkthrough steps={steps} step={step} onStep={setStep} loaded={loaded} />
      ) : (
        <p className={`surface panel-empty ${styles.loading}`} role="status">
          Loading the example scene
        </p>
      )}

      <section className={styles.section} aria-labelledby="bands-heading">
        <div className={styles.prose}>
          <h2 id="bands-heading">Why bands 11 and 12 matter</h2>
          <p>
            Sentinel-2 photographs the ground in 13 colours. Two of them, bands 11 and 12, lie in
            the short-wave infrared, where methane absorbs light.
          </p>
          <p>
            On average methane absorbs about five times more strongly in band 12 than in band 11 (
            <a href={SOURCES.varon2021}>Varon et al. 2021</a>). Sand or a roof changes both bands;
            methane darkens mostly band 12. That difference is the signal.
          </p>
        </div>
        <BandsFigure spacecraft={spacecraft} />
      </section>

      <Limits />
    </div>
  );
}

function Walkthrough({
  steps,
  step,
  onStep,
  loaded,
}: {
  steps: Step[];
  step: number;
  onStep: (n: number) => void;
  loaded: Loaded;
}) {
  const analysis = useAnalysis();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const s = steps[step];
  const slug = SCENES.find((x) => x.key === loaded.key)!.slug;
  const m = loaded.record.meta;

  const go = (n: number, focus = false) => {
    const k = Math.min(steps.length - 1, Math.max(0, n));
    onStep(k);
    if (focus) tabs.current[k]?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const to: Record<string, number> = {
      ArrowDown: step + 1,
      ArrowRight: step + 1,
      ArrowUp: step - 1,
      ArrowLeft: step - 1,
      Home: 0,
      End: steps.length - 1,
    };
    if (!(e.key in to)) return;
    e.preventDefault();
    go(to[e.key], true);
  };

  return (
    <section className={`surface ${styles.walk}`} aria-label="Step-by-step example">
      <div className={styles.steps}>
        <div role="tablist" aria-orientation="vertical" aria-label="Steps" onKeyDown={onKey}>
          {steps.map((x, i) => (
            <button
              key={x.title}
              ref={(el) => {
                tabs.current[i] = el;
              }}
              role="tab"
              id={`step-tab-${i}`}
              aria-selected={i === step}
              aria-controls="step-panel"
              tabIndex={i === step ? 0 : -1}
              onClick={() => go(i)}
            >
              <span>{i + 1}</span>
              {x.title}
            </button>
          ))}
        </div>
        <p className={styles.sceneMeta}>
          {loaded.siteName}
          <br />
          {longDate(m.datetime)}, {m.datetime.slice(11, 16)} UTC
        </p>
        <Link
          className="text-button"
          href={`/?demo=${slug}`}
          onNavigate={() => {
            analysis.queueMonitorDemo(slug);
          }}
        >
          Open site in Monitor <ArrowUpRight size={13} aria-hidden />
        </Link>
      </div>

      <div
        role="tabpanel"
        id="step-panel"
        aria-labelledby={`step-tab-${step}`}
        className={styles.panel}
      >
        <div className={styles.visual}>
          {s.figure}
          <div className={styles.legend}>{s.legend ?? "2 × 2 km, 10 m pixels, north up"}</div>
        </div>
        <div className={styles.copy}>
          <h2>{s.title}</h2>
          <div className={styles.value}>{s.value}</div>
          <p className={styles.valueCaption}>{s.caption}</p>
          <div className={styles.body}>{s.body}</div>
          <div className={styles.detail}>{s.detail}</div>
          <div className={styles.nav}>
            <button className="button" onClick={() => go(step - 1)} disabled={step === 0}>
              <ArrowLeft size={15} aria-hidden /> Back
            </button>
            <button
              className="button button-primary"
              onClick={() => go(step === steps.length - 1 ? 0 : step + 1)}
            >
              {step < steps.length - 1 ? (
                <>
                  Next: {steps[step + 1].title} <ArrowRight size={15} aria-hidden />
                </>
              ) : (
                "Back to step 1"
              )}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Every image and number below comes from the app's own pipeline at its default settings. */
function buildSteps({ record, label }: Loaded): Step[] {
  const m = record.meta;
  const r = record.rasters!;
  const { width: W, height: H } = m.grid;
  const { detection: d, mask, mbmp, components } = computeDetection(record, DEFAULT_PARAMS);
  if (!mask || !mbmp || d.rateKgH === undefined) throw new Error("example scene has no plume");

  const area = pixelAreaM2(m.grid);
  const dx = deltaXch4(mbmp, m.spacecraft, m.sza, m.vza);
  const flux = fluxRate(dx, mask, m.wind.speed, area, { nSamples: 1 });
  let dip = 0;
  let dxSum = 0;
  let peak = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    dip += mbmp[i] - 1;
    dxSum += dx[i];
    peak = Math.max(peak, r.prob[i] / 255);
  }
  dip /= flux.npix;
  const meanDx = dxSum / flux.npix;
  const main = components!.filter((c) => c.passed).sort((a, b) => b.npix - a.npix)[0];
  const days = m.referenceDatetime
    ? Math.round(Math.abs(Date.parse(m.datetime) - Date.parse(m.referenceDatetime)) / 86_400_000)
    : undefined;
  const [lo, hi] = d.rateRangeKgH!;

  // A hot source (a gas flare) is bright in band 12. If it burned on the reference day only, the
  // comparison mistakes the missing glow for methane.
  const [sx, sy] = lonLatToPixel(m.grid, m.site.lon, m.site.lat).map(Math.floor);
  let refSite = 0;
  for (let y = Math.max(0, sy - 8); y <= Math.min(H - 1, sy + 8); y++)
    for (let x = Math.max(0, sx - 8); x <= Math.min(W - 1, sx + 8); x++)
      refSite = Math.max(refSite, r.ratioRef[y * W + x]);
  const refTypical = median([...r.ratioRef]) ?? 1;
  const glow = refSite > 1.3 * refTypical;
  const off = label?.rateKgH ? Math.max(d.rateKgH / label.rateKgH, label.rateKgH / d.rateKgH) : 1;

  const rgb = stretchUrl(r.rgbTarget, W, H);
  const maskImg = maskUrl(mask, W, H);
  const fig = { grid: m.grid };

  return [
    {
      title: "Target image",
      figure: (
        <SceneFigure
          {...fig}
          site={m.site}
          layers={[{ src: rgb }]}
          alt="Natural-colour satellite image of the site. No plume is visible."
        />
      ),
      legend: "Green dot: the site. 2 × 2 km, north up, contrast enhanced.",
      value: longDate(m.datetime),
      caption: `Sentinel-${m.spacecraft.slice(1)}, 786 km above the ground`,
      body: (
        <p>
          This is the day we want to check. In natural colour there is nothing to see: methane is
          transparent to the eye.
        </p>
      ),
      detail: (
        <p>
          The model reads six of the satellite&apos;s bands (2, 3, 4, 8, 11 and 12) on a {W} × {H}{" "}
          pixel tile.
        </p>
      ),
    },
    {
      title: "Reference image",
      figure: (
        <SceneFigure
          {...fig}
          site={m.site}
          layers={[{ src: stretchUrl(r.rgbRef, W, H) }]}
          alt="The same place on an earlier clear day, used for comparison."
        />
      ),
      value: days !== undefined ? `${days} days apart` : "Another clear day",
      caption: m.referenceDatetime ? `Taken on ${longDate(m.referenceDatetime)}` : "",
      body: (
        <p>
          Roads, sand and buildings also look dark in the infrared. Comparing with another clear day
          cancels whatever stays the same, and leaves what changed.
        </p>
      ),
      detail: (
        <p>
          If the surface itself changes between the two dates, or the reference day also had a
          plume, the comparison suffers.
        </p>
      ),
    },
    {
      title: "Methane signal",
      figure: (
        <SceneFigure
          {...fig}
          layers={[{ src: mbmpUrl(mbmp, r.valid, W, H) }]}
          alt="Map of the methane signal. Magenta areas are darker in band 12 than expected."
        />
      ),
      legend: (
        <Ramp
          css="linear-gradient(90deg,#7a0177 0%,#f768a1 37.5%,#fde0dd 62.5%,#f7f7f7 75%,#c8c8c8 100%)"
          left="−6% (methane-like)"
          right="+2%"
        />
      ),
      value: `${dip > 0 ? "+" : "−"}${Math.abs(dip * 100).toFixed(1)}%`,
      caption: "average change in the band 12 / band 11 ratio inside the plume",
      body: (
        <>
          <p>
            We divide band 12 by band 11 on both days and compare. Magenta marks places that lost
            band 12 light, as methane would cause. Other specks are noise from the ground, which is
            why a simple cut-off is not enough.
          </p>
          {glow && (
            <p className={styles.warn}>
              The dark spot at the site is probably not methane. On the reference day that spot
              glowed in band 12 (ratio {refSite.toFixed(2)}, against {refTypical.toFixed(2)} around
              it), most likely from a gas flare. Its absence now looks like missing light.
            </p>
          )}
        </>
      ),
      detail: (
        <>
          <Formula>
            <Term k="mbmp">MBMP</Term> = (B12 / B11)<sub>target</sub> ÷ (B12 / B11)
            <sub>reference</sub>
          </Formula>
          <p>
            Each ratio is first divided by its scene average, leaving the plume out. No change gives
            1; methane pushes it below 1.
          </p>
        </>
      ),
    },
    {
      title: "Model probability",
      figure: (
        <SceneFigure
          {...fig}
          layers={[{ src: rgb, tone: "dim" }, { src: probUrl(r.prob, W, H) }]}
          alt="The model's plume probability for every pixel, highest along the plume."
        />
      ),
      legend: (
        <Ramp
          css="linear-gradient(90deg,#4a4a4a,#a59a25 50%,#ff0000)"
          left="unlikely"
          right="plume, probability 1"
        />
      ),
      value: peak.toFixed(2),
      caption: "highest plume probability in this scene (0 to 1)",
      body: (
        <p>
          <Term k="marss2l">MARS-S2L</Term>, a neural network from UNEP&apos;s methane observatory,
          looks at shape and context as well as darkness. It gives each pixel a probability of being
          plume.
        </p>
      ),
      detail: (
        <p>
          A U-Net with 13.6 million parameters and 16 input layers: the methane signal, six bands
          for each of the two dates, two wind layers and a cloud mask. For the demo sites this map
          was computed beforehand with the same model file the app runs in the browser.
        </p>
      ),
    },
    {
      title: "Mask and checks",
      figure: (
        <SceneFigure
          {...fig}
          site={m.site}
          sourceRadiusM={DEFAULT_PARAMS.sourceRadiusM}
          windFrom={m.wind.direction}
          layers={[{ src: rgb }, { src: maskImg, tone: "mask" }]}
          alt="Plume mask in yellow, with the site, the 500 m source circle and the wind direction."
        />
      ),
      legend:
        "Yellow: plume. Dashed circle: 500 m around the site. Arrow: where the wind blows to.",
      value: `${(flux.areaM2 / 10_000).toFixed(1)} ha`,
      caption: `${flux.npix.toLocaleString("en-GB")} pixels above probability ${DEFAULT_PARAMS.probThreshold}`,
      body: (
        <p>
          Pixels above the threshold become a candidate plume. It counts only if it passes three
          plausibility checks, together called the <Term k="gate">plume gate</Term>.
        </p>
      ),
      detail: (
        <ul className={styles.checks}>
          <Passed ok={main.npix >= DEFAULT_PARAMS.minAreaPx}>
            Big enough: {main.npix.toLocaleString("en-GB")} pixels (minimum{" "}
            {DEFAULT_PARAMS.minAreaPx})
          </Passed>
          <Passed ok={main.touchesSource}>
            Reaches within {DEFAULT_PARAMS.sourceRadiusM} m of the site
          </Passed>
          <Passed ok={main.passed}>
            {main.elongation < 1.5
              ? "Too round to have a direction, so the wind check is skipped"
              : m.wind.speed < 1
                ? "Wind too light to compare directions, so this check is skipped"
                : `Lies ${Math.round(main.windAngleDiff)}° from the wind line (maximum ${DEFAULT_PARAMS.windToleranceDeg}°)`}
          </Passed>
        </ul>
      ),
    },
    {
      title: "Methane mass",
      figure: (
        <SceneFigure
          {...fig}
          layers={[{ src: rgb, tone: "pale" }, { src: massUrl(dx, mask, W, H) }]}
          alt="Extra methane in each plume pixel, darker meaning more."
        />
      ),
      legend: (
        <Ramp
          css="linear-gradient(90deg,#fde0dd,#f768a1 50%,#7a0177)"
          left="0"
          right={`${MASS_MAX_PPB.toLocaleString("en-GB")} ppb or more extra methane`}
        />
      ),
      value: `${Math.round(flux.imeKg).toLocaleString("en-GB")} kg`,
      caption: "extra methane above the ground at the moment of the image",
      body: (
        <p>
          A table from a radiative-transfer model turns each pixel&apos;s dimming into extra
          methane. Adding up the plume pixels gives its mass, the{" "}
          <Term k="ime">integrated mass enhancement</Term> (IME).
        </p>
      ),
      detail: (
        <>
          <Formula>
            IME = Σ ΔX × 8000 m × pixel area × 0.01604 ÷ 22.4 <small>(units converted to kg)</small>
          </Formula>
          <p>
            Here ΔX averages {Math.round(meanDx).toLocaleString("en-GB")} ppb above a 1,800 ppb
            background. Slanted sunlight makes the path down and back up{" "}
            {airMassFactor(m.sza, m.vza).toFixed(2)} times one vertical pass, which the table
            accounts for.
          </p>
        </>
      ),
    },
    {
      title: "Emission rate",
      figure: (
        <SceneFigure
          {...fig}
          site={m.site}
          windFrom={m.wind.direction}
          layers={[{ src: rgb }, { src: maskImg, tone: "mask" }]}
          alt="Plume mask with the wind direction used for the rate."
        />
      ),
      legend: `Wind ${m.wind.speed.toFixed(1)} m/s at 10 m height. Arrow: where it blows to.`,
      value: (
        <>
          {th(d.rateKgH)} <small>t/h</small>
        </>
      ),
      caption: `likely range ${th(lo)} to ${th(hi)} t/h (±1σ)`,
      body: (
        <>
          <p>
            The faster the wind, the more gas must be leaking to keep a plume of this mass in place.
            Wind is the weakest link: we assume it may be off by 50%, which sets most of the range.
          </p>
          {label?.rateKgH && (
            <p className={off > 3 ? styles.warn : undefined}>
              {off > 3 ? "This estimate is wrong. " : ""}UNEP IMEO&apos;s label for the same image
              says {th(label.rateKgH)}
              {label.uncertaintyKgH ? ` ± ${th(label.uncertaintyKgH)}` : ""} t/h
              {off > 3
                ? `, about ${Math.round(off)} times less. ${glow ? "The glow on the reference day (step 3) was counted as methane" : "The band comparison is far off"}, and the stated range does not cover that kind of error. Always look at the images behind an unusual number.`
                : ". This is one of our closer matches; many differ more."}
            </p>
          )}
        </>
      ),
      detail: (
        <>
          <Formula>
            Q = 3600 × U<sub>eff</sub> × IME ÷ L
          </Formula>
          <p>
            U<sub>eff</sub> = {A_UEFF_S2} × {m.wind.speed.toFixed(1)} + {B_UEFF_S2} ={" "}
            {flux.uEff.toFixed(2)} m/s; L = √area = {Math.round(flux.L).toLocaleString("en-GB")} m;
            Q = {Math.round(d.rateKgH).toLocaleString("en-GB")} kg/h.
          </p>
        </>
      ),
    },
  ];
}

const Formula = ({ children }: { children: ReactNode }) => (
  <p className={styles.formula}>{children}</p>
);

const Ramp = ({ css, left, right }: { css: string; left: string; right: string }) => (
  <span className={styles.ramp}>
    {left}
    <i style={{ background: css }} />
    {right}
  </span>
);

const Passed = ({ ok, children }: { ok: boolean; children: ReactNode }) => (
  <li>
    {ok ? <Check size={15} aria-label="Passed" /> : <X size={15} aria-label="Failed" />}
    <span>{children}</span>
  </li>
);

function Limits() {
  const [hits, misses, extras] = [total("hits"), total("misses"), total("extras")];
  return (
    <section className={styles.section} aria-labelledby="limits-heading">
      <div className={styles.prose}>
        <h2 id="limits-heading">What it cannot do</h2>
        <dl>
          <dt>Small leaks</dt>
          <dd>
            Over even, unchanging ground the limit is about 1 to 2 t/h (
            <a href={SOURCES.gorrono2023}>Gorroño et al. 2023</a>), and several times higher over
            varied ground. No detection never means no leak.
          </dd>
          <dt>Clouds and gaps</dt>
          <dd>
            It needs daylight and a clear sky. Two satellites pass each place every five days, so
            short releases between passes are missed.
          </dd>
          <dt>Precise rates</dt>
          <dd>
            Treat a rate as an order of magnitude. On the demo sites {RATES_WITHIN_2X.within} of{" "}
            {RATES_WITHIN_2X.of} matched plumes were within a factor of two of IMEO&apos;s figure,
            and one was 23 times too high.
          </dd>
        </dl>
      </div>
      <div className={styles.accuracy}>
        <h3>Measured on the three demo sites</h3>
        <table>
          <thead>
            <tr>
              <th scope="col">Site</th>
              <th scope="col">Scenes</th>
              <th scope="col">
                <Term k="hits">Hits</Term>
              </th>
              <th scope="col">
                <Term k="misses">Misses</Term>
              </th>
              <th scope="col">
                <Term k="extras">Extras</Term>
              </th>
            </tr>
          </thead>
          <tbody>
            {ACCURACY.map((a) => (
              <tr key={a.slug}>
                <th scope="row">{a.name}</th>
                <td>{a.scenes}</td>
                <td>{a.hits}</td>
                <td>{a.misses}</td>
                <td>{a.extras}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <td>{total("scenes")}</td>
              <td>{hits}</td>
              <td>{misses}</td>
              <td>{extras}</td>
            </tr>
          </tfoot>
        </table>
        <p>
          Model at default settings, compared with <Term k="imeo">IMEO labels</Term>: it found{" "}
          {hits} of {hits + misses} labelled plumes, and {extras} of its {hits + extras} detections
          have no label. The simple signal-only baseline found {MBMP_TOTAL.hits} of{" "}
          {MBMP_TOTAL.hits + MBMP_TOTAL.misses}.
        </p>
        <p>
          These scenes come from the model&apos;s own test data and from only three sites, so do not
          read them as accuracy elsewhere. For 697 unseen sites the authors report finding 78% of
          plumes with an 8% false positive rate (<a href={SOURCES.marss2l}>MARS-S2L paper</a>).
        </p>
        <p className={styles.licence}>
          Model and dataset by UNEP-IMEO, CC BY-NC-SA 4.0, non-commercial use only (
          <a href={SOURCES.dataset}>dataset</a>). Contains modified Copernicus Sentinel data 2024.
        </p>
      </div>
    </section>
  );
}
