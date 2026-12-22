/**
 * Physical / method constants. All values are taken from marss2l 0.2.14 / marshsi 0.1.8
 * (see docs/model-io.md §5); none are invented.
 */

/** Effective wind U_eff = A·U10 + B for Sentinel-2 [Varon et al. 2018, AMT 11:5673; Gorroño et al. 2023, AMT 16:89]
 *  marshsi.quantification.A_UEFF_S2 / B_UEFF_S2 */
export const A_UEFF_S2 = 0.33;
export const B_UEFF_S2 = 0.45;
/** 1-σ of A and B used in marshsi's Monte-Carlo uncertainty */
export const A_UEFF_STD = 0.01;
export const B_UEFF_STD = 0.01;

/** Per-pixel ΔXCH4 retrieval noise for S2 [ppb] (marshsi SIGMA_CH4_S2_PPB, from simulations) */
export const SIGMA_XCH4_S2_PPB = 205.64270005117675;

/** Column height used to convert ppb ↔ ppm·m (marshsi ATMOSPHERE_HEIGHT_METHANE) */
export const ATMOSPHERE_HEIGHT_M = 8000;
/** CH4 molar mass [kg/mol] and molar volume at STP [L/mol] as used in marshsi's IME formula */
export const CH4_KG_PER_MOL = 0.01604;
export const MOLAR_VOLUME_L = 22.4;

/** ΔXCH4 clip applied before IME [ppb] (marshsi MIN/MAX_CH4_CONCENTRATION_PPB) */
export const MIN_DXCH4_PPB = -600;
export const MAX_DXCH4_PPB = 100_000;

/** Relative wind-speed uncertainty (spec: ±50 % minimum; marshsi default wind_speed_unc=0.5) */
export const WIND_REL_UNCERTAINTY = 0.5;

/** Approximate S2 detection limit, used in UI wording only (Gorroño et al. 2023: ~1–2 t/h) */
export const DETECTION_LIMIT_KGH = 1000;

/** Cloud Score+ cs_cdf below this is treated as cloud (Google recommends 0.5–0.65). */
export const CLOUD_SCORE_CLEAR_THRESHOLD = 0.6;
