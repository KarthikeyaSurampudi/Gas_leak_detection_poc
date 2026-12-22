/**
 * Integrated Mass Enhancement and flux rate: port of marshsi.quantification.obtain_flux_rate
 * with the MARS-S2L settings of obtain_flux_rate_s2l89 (docs/model-io.md §5).
 */
import {
  A_UEFF_S2,
  A_UEFF_STD,
  ATMOSPHERE_HEIGHT_M,
  B_UEFF_S2,
  B_UEFF_STD,
  CH4_KG_PER_MOL,
  MAX_DXCH4_PPB,
  MIN_DXCH4_PPB,
  MOLAR_VOLUME_L,
  SIGMA_XCH4_S2_PPB,
  WIND_REL_UNCERTAINTY,
} from "./constants";

/** kg of CH4 per m² per (ppm·m) of column enhancement: 1000 × 0.01604 / (1e6 × 22.4) */
export const KG_PER_M2_PER_PPMM = (1000 * CH4_KG_PER_MOL) / (1e6 * MOLAR_VOLUME_L);
export const ppbToPpmm = (ppb: number) => (ppb * ATMOSPHERE_HEIGHT_M) / 1000;

/** Mass of CH4 [kg] in one pixel for a ΔXCH4 [ppb]. */
export function pixelMassKg(dxch4Ppb: number, pixelAreaM2: number): number {
  return ppbToPpmm(dxch4Ppb) * pixelAreaM2 * KG_PER_M2_PER_PPMM;
}

export const effectiveWind = (u10: number) => A_UEFF_S2 * u10 + B_UEFF_S2;

export type FluxResult = {
  /** kg/h */
  Q: number;
  /** kg/h, 1σ (Monte Carlo) */
  sigmaQ: number;
  imeKg: number;
  /** plume length scale sqrt(area) [m] */
  L: number;
  npix: number;
  areaM2: number;
  uEff: number;
};

/** Deterministic PRNG (mulberry32) + Box–Muller normal. */
function rng(seed: number) {
  let a = seed >>> 0;
  const uni = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => {
    const u = Math.max(uni(), 1e-12);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * uni());
  };
}

export function fluxRate(
  dxch4Ppb: ArrayLike<number>,
  mask: ArrayLike<number>,
  windSpeed: number,
  pixelAreaM2: number,
  opts: { nSamples?: number; seed?: number; windRelUnc?: number } = {},
): FluxResult {
  let sumPpmm = 0;
  let npix = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    npix++;
    const v = Number.isFinite(dxch4Ppb[i]) ? dxch4Ppb[i] : 0;
    sumPpmm += ppbToPpmm(Math.min(MAX_DXCH4_PPB, Math.max(MIN_DXCH4_PPB, v)));
  }
  const areaM2 = npix * pixelAreaM2;
  const imeKg = sumPpmm * pixelAreaM2 * KG_PER_M2_PER_PPMM;
  const L = Math.sqrt(areaM2);
  const uEff = effectiveWind(windSpeed);
  const Q = sumPpmm > 0 && L > 0 ? (3600 * uEff * imeKg) / L : 0;

  // Monte-Carlo uncertainty, as in obtain_flux_rate(return_std=True)
  let sigmaQ = 0;
  if (npix > 0 && L > 0) {
    const n = opts.nSamples ?? 20000;
    const windUnc = opts.windRelUnc ?? WIND_REL_UNCERTAINTY;
    const sigIme =
      ppbToPpmm(SIGMA_XCH4_S2_PPB) * Math.sqrt(npix) * pixelAreaM2 * KG_PER_M2_PER_PPMM;
    const randn = rng(opts.seed ?? 1);
    let s = 0;
    let s2 = 0;
    for (let k = 0; k < n; k++) {
      const u10 = windSpeed * (1 + randn() * windUnc);
      const ueff = u10 * (A_UEFF_S2 + A_UEFF_STD * randn()) + (B_UEFF_S2 + B_UEFF_STD * randn());
      const q = (3600 * ueff * (imeKg + sigIme * randn())) / L;
      s += q;
      s2 += q * q;
    }
    sigmaQ = Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
  }
  return { Q, sigmaQ, imeKg, L, npix, areaM2, uEff };
}
