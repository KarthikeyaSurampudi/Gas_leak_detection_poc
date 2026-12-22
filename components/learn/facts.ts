/**
 * Numbers quoted on /learn. Measured ones are re-computed from public/demo by
 * tests/learn-facts.test.ts, so they cannot drift from the code; literature ones carry a source.
 */

/** Model detector at default settings against IMEO labels (same counts as `pnpm eval-demo`). */
export const ACCURACY = [
  { slug: "algeria-p2", name: "Algeria P2", scenes: 63, hits: 27, misses: 3, extras: 4 },
  {
    slug: "turkmenistan-t-7",
    name: "Turkmenistan T-7",
    scenes: 65,
    hits: 28,
    misses: 4,
    extras: 11,
  },
  { slug: "yemen-y-1", name: "Yemen Y-1", scenes: 55, hits: 17, misses: 13, extras: 2 },
] as const;

/** MBMP baseline on the same scenes (`pnpm eval-demo mbmp`). */
export const MBMP_TOTAL = { hits: 9, misses: 83, extras: 19 } as const;

/** Hits whose rate is within a factor of two of the IMEO label's rate. */
export const RATES_WITHIN_2X = { within: 61, of: 72 } as const;

export const total = (k: "scenes" | "hits" | "misses" | "extras") =>
  ACCURACY.reduce((s, a) => s + a[k], 0);

/** Central wavelength and bandwidth in nm: ESA SentiWiki, S2 Mission, spectral tables. */
export const BANDS = {
  S2A: { B11: [1613.7, 89], B12: [2202.4, 180] },
  S2B: { B11: [1610.4, 93], B12: [2185.7, 181] },
  S2C: { B11: [1612.0, 90], B12: [2191.3, 181] },
} as const;

export const SOURCES = {
  sentiwiki: "https://sentiwiki.copernicus.eu/web/s2-mission",
  varon2021: "https://doi.org/10.5194/amt-14-2771-2021",
  gorrono2023: "https://doi.org/10.5194/amt-16-89-2023",
  marss2l: "https://arxiv.org/abs/2511.21777",
  dataset: "https://huggingface.co/datasets/UNEP-IMEO/MARS-S2L",
} as const;

export const SCENES = [
  {
    key: "clear",
    label: "A clear plume",
    slug: "turkmenistan-t-7",
    date: "2024-08-01",
  },
  {
    key: "failed",
    label: "A rate that went wrong",
    slug: "algeria-p2",
    date: "2024-10-12",
  },
] as const;
