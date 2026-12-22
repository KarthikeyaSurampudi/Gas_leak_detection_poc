# MARS-S2L model I/O (as implemented in `marss2l` 0.2.14)

Source read: `github.com/UNEP-IMEO-MARS/marss2l` (main, Dec 2026), `marshsi` 0.1.8, `georeader-spaceml`,
dataset card `huggingface.co/datasets/UNEP-IMEO/MARS-S2L`, notebook `notebooks/examples/download_and_inference.ipynb`.
File/line references are to that source.

Model: `trained_models/MARSS2L_20250326/best_epoch` (163 MB checkpoint incl. optimiser state →
**54 MB ONNX**, 13.6 M parameters). Licence **CC BY-NC-SA 4.0** (weights + data); code LGPL-3.0.

## 1. Architecture

`marss2l.models.UnetOriginal(in_channels=16, out_channels=1, div_factor=1)`: a plain U-Net
(Conv3x3 + BatchNorm + GELU ×2 per block, 4 × MaxPool down, 4 × bilinear `align_corners=True` up).
No FiLM, no classification head (`config_experiment.json`: `model=UnetOriginal, classification_head=False`).

The checkpoint also contains unused `out_mlp.*` tensors. marss2l loads with `strict=False` and ignores
them; our export does the same but asserts there are no _missing_ keys and no other unexpected keys.

ONNX ops used: Conv, MaxPool, Resize, Erf (GELU), Pad, Concat, plus shape arithmetic. All supported by
onnxruntime-web (WASM and WebGPU).

## 2. Input tensor

Shape **`(N, 16, 200, 200)` float32**, NCHW. Exported with a fixed 200×200 spatial size (training
tiles are 200×200; `window_size_training=192`), dynamic batch.

Built by `MARSS2LModel.tensor_to_predict` (`plume_detection_model.py`):

| Channel | Content                                                        | Scaling                                           |
| ------- | -------------------------------------------------------------- | ------------------------------------------------- |
| 0       | **MBMP** (see §3), computed from channels 1–12 _after_ scaling | none (≈1, methane < 1)                            |
| 1–6     | Target image B02, B03, B04, B08, B11, B12                      | TOA reflectance × 10000 (L1C DN), then **/ 5000** |
| 7–12    | Reference ("background") image, same bands, same grid          | same, **/ 5000**                                  |
| 13      | Wind U (10 m, m/s), constant over tile                         | **/ 8** (`norm_wind=True`)                        |
| 14      | Wind V (10 m, m/s), constant over tile                         | **/ 8**                                           |
| 15      | Cloud mask = `1 − validmask` (1 = cloud/invalid, 0 = clear)    | none                                              |

Note that the MBMP channel is _prepended_ (`np.concatenate([mbmp[None], tensor])`), so it is channel 0
and the cloud mask is last. `norm_data=False`, so the `MEANS_S2/STDS_S2` constants are **not** used.

### Grid / resolution

- 10 m pixels, local **UTM** CRS, 200 × 200 px (2 km × 2 km) centred on the site.
- Imagery: Sentinel-2 **L1C** (`COPERNICUS/S2_HARMONIZED` in Earth Engine), DN = TOA reflectance × 10000.
- 20 m bands (B11, B12) are **not** taken with Earth Engine's nearest-neighbour 10 m resampling:
  `georeader.readers.ee_image.interpolate_20mbands_s2ee` reduces them to the native 20 m grid
  (nearest, factor 2) and upsamples back to 10 m **bilinearly** (`resize(..., interpolation="bilinear",
anti_aliasing=False)`). We must reproduce this (Day 2).
- Reference image is reprojected onto the target grid and **co-registered** with `satalign`
  (`utils.align_images`, max 5 px translation). The dataset tiles already contain the aligned background.

### Wind

`wind_u, wind_v` at 10 m. Training data came from `ECMWF/ERA5_LAND/HOURLY` (column `wind_source`);
the inference notebook uses NASA GEOS-FP. Our plan (Open-Meteo ERA5) is consistent with training.

### Cloud mask

`validmask = cloudmask == 0` where `cloudmask` is the **CloudSEN12** `UNetMobV2_V2` output
(0 clear, 1 thick, 2 thin, 3 shadow, 4 invalid), computed on native-resolution bands before 10 m
interpolation. CloudSEN12 is not in Earth Engine, so we substitute **Cloud Score+** (`cs_cdf`
below a threshold → cloud). This is a documented deviation.

## 3. MBMP as used by the model (`mbmp_torch.to_mbmp`)

On the scaled tensor (values / 5000), with `b11, b12` = target channels and `b11p, b12p` = reference:

```
ratio      = 1 where b11 == 0, else b12 / b11
ratio[b11≠0] /= median(ratio[b11≠0])          # torch.median → LOWER median for even counts
ratio      = clamp(ratio, 0, 10)
(same for ratio_prev from b11p, b12p)
mbmp       = ratio / ratio_prev
mbmp[nan or ±inf] = 0                         # FILL_VALUE_RATIO_IL
mbmp[|mbmp| > 10] = 10
```

The median is over **all** pixels with b11 ≠ 0 (clouds included; no valid mask).

### MBMP used for the ΔXCH₄ retrieval (`mixing_ratio_methane.ratio_IL`)

Slightly different. It normalises by the **mean** (not median), over **valid** (clear and finite) pixels
**excluding the detected plume** (`plumemaskbool`). Invalid pixels are set to 1 (`fill_value_ratio_il=1`
in the notebook). The notebook recomputes this after detection, with the predicted mask excluded.

> Spec §6.2 describes the Varon et al. variant `MBSP = (c·B12 − B11)/B11`, `MBMP = MBSP_t − MBSP_r`.
> marss2l (and therefore the model) uses the Irakulis-Loitxate ratio form above. We use the marss2l
> form everywhere (model input, retrieval, map layer, fallback detector) for consistency. Methane
> appears as values **< 1** (we display `ratio − 1`, so methane is negative as in the spec).

## 4. Output

`logits (N, 200, 200)`. Probability = `sigmoid(logits)`, then **multiplied by validmask**
(`predict_continuous`), so cloudy pixels get probability 0.

Post-processing (`plume_detection.py`, `MODELS["MARS-S2L"]`):

- `threshold_prediction = 0.5` → binary.
- Connected components with **8-connectivity** (`skimage.measure.label(connectivity=2)`); components
  with **< 100 pixels** are removed (`threshold_pixels=100` for MARS-S2L; the package default
  `MINIMUM_NUMBER_PIXELS_PLUME=150` is overridden).
- `is_plume = mask.sum() > 100`.
- Scene score = binary search for the largest threshold t such that the connected pixels of
  `prob ≥ t` in components of ≥ 100 px total ≥ 100 (tolerance 1e-3). We use this as `confidence`.

> Spec §6.1 says the default minimum area is ≥ 10 px. The model was evaluated with 100 px (0.01 km²).
> We default to **100 px for the model detector** and keep the value configurable (Lab).

## 5. Retrieval and flux rate: present in marss2l, ported

### ΔR → ΔXCH₄ (`transmittance_to_ch4.TransmittanceCH4InterpolationFromDict`)

- Input: the `ratio_IL` MBMP, satellite (S2A/S2B/S2C), SZA and VZA (EE image properties
  `MEAN_SOLAR_ZENITH_ANGLE`, `MEAN_INCIDENCE_ZENITH_ANGLE_B12`).
- `AMF = 1/cos(SZA) + 1/cos(VZA)`, clipped to the LUT maximum (3.92).
- Ratio clipped to **[0.3, 1.08]**, then inverted through a radiative-transfer LUT
  (`integrated_transmittances.json`, background 1800 ppb) with chained scipy cubic interpolators.
  Negative ΔXCH₄ is allowed.
- **Port:** `scripts/python/export_retrieval_lut.py` evaluates the exact marss2l function on a
  40 (AMF) × 341 (ratio) grid → `lib/processing/retrievalLut.json` (136 kB gzipped). TS uses bilinear
  interpolation. Max error after the IME clip is 3.4 ppb, against a per-pixel retrieval noise of 206 ppb.
- Example: S2A, SZA 30°, VZA 5°, ratio 0.95 → ΔXCH₄ ≈ 2908 ppb.

### IME and flux (`marshsi.quantification.obtain_flux_rate`, via `obtain_flux_rate_s2l89`)

```
ΔX        = clip(nan_to_num(ΔXCH4_ppb), -600, 100000)
ΔX_ppmm   = ΔX × 8000 / 1000                          # 8 km column, ppb → ppm·m
IME [kg]  = Σ_mask ΔX_ppmm × pixelArea × 1000 × 0.01604 / (1e6 × 22.4)
L [m]     = sqrt(Npix × pixelArea)
U_eff     = 0.33 × U10 + 0.45                         # A_UEFF_S2, B_UEFF_S2 [Varon 2018; Gorroño 2023]
Q [kg/h]  = 3600 × U_eff × IME / L    (Q = 0 if Σ ΔX ≤ 0)
```

This is numerically the same as spec §6.3's `ΔX·1e-9·(M_CH4/M_air)·(P/g)·A` with P = 101325 Pa
(5.73e-6 vs 5.72e-6 kg m⁻² ppb⁻¹). We use the marss2l constants so our rates match theirs, and
mark `rateMethod: "marss2l"`.

### Uncertainty (Monte Carlo, same function)

`σ_XCH4 = 205.64 ppb` (S2), `σ_IME = σ_XCH4[ppm·m] × sqrt(Npix) × A × 1000 × 0.01604 / (1e6 × 22.4)`;
`U10 ~ U10·(1 + 0.5·N(0,1))` (50 % relative wind error), `a ~ N(0.33, 0.01)`, `b ~ N(0.45, 0.01)`,
`IME ~ N(IME, σ_IME)`; `σ_Q = std(3600·U_eff·IME/L)` over 100 000 samples. We port this with a seeded
RNG and report `[max(0, Q − σ_Q), Q + σ_Q]`.

## 6. Parity results (Day 1)

`scripts/python/parity_test.py`: 24 MARS-S2L `test_2023` S2 tiles (12 plume, 12 no-plume),
preprocessed with marss2l's own `tensor_to_predict`, PyTorch vs ONNX Runtime (CPU):

- max |Δprobability| = **5.0e-5** (tolerance 1e-4) ✅
- max |Δlogit| = 1.25e-3 (large-magnitude logits; float32 accumulation order). The tolerance applies
  to probabilities, the quantity the app uses.

Fixtures for the TS parity test: `tests/fixtures/parity_{0,1,2}.json` (2 plumes, 1 negative).
Each holds raw uint16 bands, validmask, wind, expected MBMP channel and expected probabilities (base64).

## 7. Known deviations of the web app vs marss2l

| Step              | marss2l                                      | Web app                                  | Impact                                              |
| ----------------- | -------------------------------------------- | ---------------------------------------- | --------------------------------------------------- |
| Cloud mask        | CloudSEN12 UNetMobV2                         | Cloud Score+ (EE) or SCL (open data, §9) | Different masks near cloud edges                    |
| Co-registration   | satalign (≤ 5 px)                            | none (same EE grid)                      | Sub-pixel misregistration can create MBMP artefacts |
| Background choice | `BackgroundImageSelector` (similarity-based) | closest clear date, same orbit preferred | Possibly noisier MBMP                               |
| Wind              | ERA5-Land (training) / GEOS-FP               | Open-Meteo ERA5                          | Minor                                               |

## 8. Plume gate: rejecting upwind plumes (tested, off by default)

The gate checks that a plume's axis is aligned with the wind (±60°, modulo 180°), not which side of the
source it is on. `rejectUpwind` also drops a plume when more than half of it lies upwind of the site point
(wind ≥ 1 m/s). Result on the three demo sites, model detector, against IMEO labels (2026-12-14,
`PARAMS='{"rejectUpwind":true}' pnpm eval-demo`):

| Site             | Off: hits / misses / extras | On: hits / misses / extras |
| ---------------- | --------------------------- | -------------------------- |
| Algeria P2       | 27 / 3 / 4                  | 27 / 3 / 4                 |
| Turkmenistan T-7 | 28 / 4 / 11                 | 26 / 6 / 9                 |
| Yemen Y-1        | 17 / 13 / 2                 | 15 / 15 / 1                |
| **Total**        | **72 / 20 / 17**            | **68 / 24 / 14**           |

It removes 4 confirmed plumes to drop 3 extras, so it stays off. Every mostly-upwind detection has wind
≤ 2.3 m/s, so requiring stronger wind would make the rule do nothing here. Likely reasons: wind direction is
unreliable in light wind, and the site point may not be the exact leak. Small sample: 10 such detections.

## 9. Live analysis without Earth Engine: open Sentinel-2 archives

Used automatically when no usable Earth Engine key is set (`GET /api/status` → `imagery: "open-data"`).
Code: `lib/server/opendata/`. No account or key is involved.

| What         | Source                                                                                                           |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| Pixels       | **L1C** products (JPEG 2000) in Google Cloud's public bucket `gcp-public-data-sentinel-2`, read by range request |
| Scene search | Element84 Earth Search STAC, collection `sentinel-2-l2a`                                                         |
| Cloud mask   | SCL band of the same scene's L2A product (cloud-optimised GeoTIFF, AWS Open Data)                                |
| View angles  | `MTD_TL.xml` of the L1C product (B12 mean view zenith)                                                           |

Licence: Copernicus Sentinel data are free and open; show "Contains modified Copernicus Sentinel data [year]".

**No L2A domain shift.** The pixels are the L1C the model was trained on, not surface reflectance.
Checked against the MARS-S2L dataset tiles on their own grid: B02 is identical in all 12 Yemen scenes compared,
B11/B12 differ by 0.2–0.3 DN on average (bilinear rounding), and sun/view angles are equal.

- **Offset:** raw L1C from baseline 04.00 on is stored as reflectance × 10000 + 1000. We subtract 1000
  (Earth Engine's `S2_HARMONIZED` already has), once, by the baseline in the product name.
- **Clear** = SCL 2, 4, 5, 6, 7. Not clear: no data, saturated, shadow, cloud, cirrus, snow.
- **Tiles:** the MGRS tile in the site's own UTM zone with the largest margin. Tiles overlap by ~10 km, so
  one tile always holds the 2 km window. Otherwise pixels are reprojected bilinearly.

### The model depends on where the pixel grid starts

Shifting the window by **one 10 m pixel** can remove a clear plume. Yemen Y-1, 2024-03-12: 1299 plume pixels
on the dataset's grid, 1346 when shifted by 2 pixels, **0** when shifted by 1 in x. In the four scenes
we mapped (three sites) the response was strongest at the dataset's own grid phase, whatever that phase is at
that site; the effect is severe in Yemen and mild in Turkmenistan. A likely reason is that the model was trained on tiles of these same sites with these same grids, but
we have not confirmed this. Consequences:

- The demo sites are scored on their native grid, so their numbers are probably **optimistic for new places**.
- For live scenes we run the model at all four one-pixel phases and average the probabilities
  (`lib/client/phases.ts`). This costs four model runs per scene.

### Accuracy against IMEO labels

`pnpm eval-live` (2026-12-17), all 183 labelled scenes of the demo sites, default parameters. "Live" is the
exact live path: our own reference choice, SCL clouds and Open-Meteo wind. Hits / misses / extras:

| Site             | Demo (native grid) | Live, 1 run     | **Live, mean of 4** (used) | Live, max of 4   |
| ---------------- | ------------------ | --------------- | -------------------------- | ---------------- |
| Algeria P2       | 27 / 3 / 4         | 25 / 5 / 3      | **26 / 4 / 3**             | 26 / 4 / 5       |
| Turkmenistan T-7 | 28 / 4 / 11        | 22 / 9 / 2      | **24 / 7 / 2**             | 25 / 6 / 6       |
| Yemen Y-1        | 17 / 13 / 2        | 7 / 23 / 1      | **15 / 15 / 1**            | 22 / 8 / 4       |
| **Total**        | **72 / 20 / 17**   | **54 / 37 / 6** | **65 / 26 / 6**            | **73 / 18 / 15** |

So live finds about 7 in 10 labelled plumes (71 %, demo 78 %) and 92 % of its detections are labelled plumes
(demo 81 %). 6 of the 183 scenes were left out live because of clouds or a missing scene, one of them with a
plume. The mean was chosen over the maximum because it adds hits without adding false alarms. It was chosen
on these same scenes, so expect slightly worse elsewhere.

**Emission rates are less accurate than in the demo:** the median difference from IMEO is 29–38 % per site
(demo 10–21 %), and live rates are typically 8–25 % lower. With a single model run, using the
dataset's references or masks alone did not help, but adding its wind brought the difference back to 12–13 % on
Algeria and Turkmenistan. So most of it comes from the wind data (Open-Meteo instead of the dataset's), not the
pixels.

Known weak point: at a source that emits almost every day, the closest clear reference scene often has a
plume too, and the two cancel (Algeria, 2024-08-13 and 2024-08-18 use each other as reference: both missed).

### How to label this mode

"Live imagery: open Sentinel-2 L1C archive. Results are automatic and not analyst-checked." Do not call it
L2A or approximate imagery: the pixels are the same as Earth Engine's. The uncertainty is in detection
(about 3 in 10 plumes missed) and in the rates.

### Speed and caching

Measured on the development machine: listing 6 months ≈ 4 s; a new 2 km tile ≈ 3 s (4–6 s for the first scene of an
orbit); a cached tile ≈ 20 ms. Each new scene
downloads about 13–33 MB, so rehearse a location before showing it on a slow connection. Older products (all
samples up to October 2025) have no tile index (TLM), so the tile is found by an interpolation search. Results are kept in `.cache/live` (`LIVE_CACHE_DIR`), so a rehearsed location
reloads quickly, also after a restart. The browser keeps finished scenes as well.

Coverage: land since December 2016 (older products use another naming scheme). A scene is listed once its L2A
product is published, usually within a day.
