"use client";

import { useId, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Plain-language explanations for the jargon used in the UI. One place so wording stays consistent;
 * wrap a term with <Term k="…">label</Term> to get a dotted underline + tooltip (hover or focus).
 */
export const GLOSSARY = {
  marss2l:
    "MARS-S2L: a deep-learning methane plume detector from UNEP's International Methane Emissions Observatory (IMEO), trained on Sentinel-2 and Landsat images. Demo results were computed in advance with it; 'Run model now' and live analysis run it in your browser.",
  mbmp: "MBMP (Multi-Band Multi-Pass): a simple physics baseline. Methane absorbs light strongly in Sentinel-2 band 12 but only weakly in band 11, so the B12/B11 ratio today is compared with a clear reference day. A plume shows as a dip below 0 (magenta).",
  reference:
    "Reference scene: an earlier clear image of the same place, used to cancel out surface features (roads, sand, buildings) so that only changes such as a plume remain.",
  target: "Target scene: the image being analysed for a plume.",
  mask: "Plume mask: the pixels the detector classifies as methane plume (yellow).",
  ime: "IME (Integrated Mass Enhancement): the total extra methane mass, in kg, inside the plume mask.",
  rate: "Emission rate: how much methane leaks per hour, estimated as Q = U_eff × IME / L, with L = √(plume area) and U_eff an effective wind speed derived from the 10 m wind (MARS-S2L constants).",
  range:
    "Uncertainty range: ±1σ from a Monte-Carlo simulation of retrieval noise and a ±50 % wind-speed error.",
  th: "t/h = tonnes of methane per hour (1 t/h = 1000 kg/h).",
  confidence:
    "Confidence (0–1): how sure the detector is that the scene contains a plume. For the model it comes from the probability map; for MBMP from the depth of the signal.",
  gate: "Plume gate: sanity checks on a candidate. It must be large enough, touch the source area, and line up with the wind direction. 'No*' = a candidate existed but failed the gate.",
  wind: "Wind at 10 m height at the time of the image: speed and the direction it blows FROM (meteorological convention). The blue arrow on the map points downwind.",
  windSource:
    "Wind source: 'marss2l-dataset' = the wind supplied with the MARS-S2L dataset (demo sites); 'open-meteo' = Open-Meteo historical weather; 'era5-ee' = ERA5 via Earth Engine.",
  sza: "SZA (Solar Zenith Angle): the sun's angle from straight overhead. Larger angles mean a longer light path through the plume, which the retrieval accounts for.",
  spacecraft:
    "Sentinel-2A / 2B / 2C: identical ESA satellites; together they image each place every ~5 days.",
  cloud:
    "Cloud cover over the 2 × 2 km analysis area (AOI), from Google's Cloud Score+ cloud mask. Cloudy scenes are skipped.",
  aoi: "AOI (Area Of Interest): the 2 × 2 km tile (200 × 200 pixels of 10 m) centred on the site.",
  detectionLimit:
    "Detection limit: Sentinel-2 typically cannot see plumes smaller than ~1–2 t/h, so 'no plume' means 'nothing above that', not 'zero'.",
  persistent:
    "Persistent emitter: detected on at least 50 % of clear scenes over a period of 3 months or more.",
  mitigation:
    "Mitigation check: pick the date of a repair or intervention to compare how often and how strongly the site emitted before vs after it.",
  catalogue:
    "Catalogues: plumes published by other missions (NASA EMIT, Carbon Mapper) and expert labels (IMEO), used to cross-check our detections.",
  emit: "EMIT: NASA's imaging spectrometer on the International Space Station. Publishes methane plume outlines (no emission rates in the public product).",
  carbonmapper:
    "Carbon Mapper: a non-profit publishing methane plumes and emission rates from aircraft and the Tanager satellite.",
  imeo: "IMEO labels: plumes checked by UNEP IMEO analysts in the MARS-S2L dataset; the 'ground truth' for the demo sites.",
  probThreshold:
    "Probability threshold: pixels where the model's plume probability is above this value become candidates. MARS-S2L default: 0.5. Lower = more sensitive but more false alarms.",
  mbmpThreshold:
    "MBMP threshold: how deep the (smoothed) B12/B11 dip must be to count as methane. Smaller = more sensitive but noisier.",
  minArea:
    "Minimum plume area: smaller blobs are ignored as noise. 1 px = 10 × 10 m = 100 m², so 100 px = 1 hectare.",
  sourceRadius:
    "Source radius: the plume must reach within this distance of the site point, otherwise it is attributed to something else.",
  windTolerance:
    "Wind-angle tolerance: maximum angle between the plume's long axis and the wind direction. It checks alignment only, not which side of the source the plume is on.",
  rejectUpwind:
    "Also reject a plume when more than half of it lies upwind of the site point. Off by default: in light wind the wind data is unreliable and the site point may not be the exact leak, so on the demo sites this removes more real plumes than false ones.",
  iou: "IoU (Intersection over Union): overlap between two masks, from 0 (no overlap) to 1 (identical).",
  hits: "Hit: a catalogue plume that we also detected on a clear Sentinel-2 scene within ±1 day.",
  misses: "Miss: a catalogue plume on a day with a clear Sentinel-2 scene, but no detection by us.",
  extras:
    "Extra: our detection with no catalogue plume. Could be a false alarm, or a plume the catalogue never observed.",
  excluded:
    "Excluded: the scene could not be analysed (too cloudy, or no clear reference image available).",
  totalEmitted:
    "Rough total: rates integrated over time between clear scenes. Sampling is intermittent, so treat it as an order of magnitude.",
  liveRun:
    "Live run: finds Sentinel-2 scenes for the chosen place and dates in open archives, then runs the model in your browser.",
} as const;

export type GlossaryKey = keyof typeof GLOSSARY;

type Pos = { left: number; top: number; above: boolean };

const WIDTH = 280;

export function Term({ k, children }: { k: GlossaryKey; children: ReactNode }) {
  const id = useId();
  const [pos, setPos] = useState<Pos | null>(null);

  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const left = Math.min(Math.max(8, r.left), window.innerWidth - WIDTH - 8);
    const above = r.bottom + 140 > window.innerHeight;
    setPos({ left, top: above ? r.top - 6 : r.bottom + 6, above });
  };
  const hide = () => setPos(null);

  return (
    <>
      <span
        tabIndex={0}
        aria-describedby={pos ? id : undefined}
        className="cursor-help underline decoration-neutral-400 decoration-dotted underline-offset-2"
        onMouseEnter={(e) => show(e.currentTarget)}
        onMouseLeave={hide}
        onFocus={(e) => show(e.currentTarget)}
        onBlur={hide}
      >
        {children}
      </span>
      {pos &&
        createPortal(
          <span
            id={id}
            role="tooltip"
            className="pointer-events-none fixed z-[1000] rounded bg-neutral-900 px-2.5 py-1.5 text-[11px] leading-snug font-normal text-white normal-case shadow-lg"
            style={{
              left: pos.left,
              top: pos.top,
              width: WIDTH,
              transform: pos.above ? "translateY(-100%)" : undefined,
            }}
          >
            {GLOSSARY[k]}
          </span>,
          document.body,
        )}
    </>
  );
}
