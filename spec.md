# Build: Methane Super-Emitter Detection Web App (POC)

You are building a proof-of-concept web app that lets a user pick a location on a map and see methane leak (plume) detections for that location over time, using free satellite data and a pre-trained detection model. I have **one week**. Favour working end-to-end over polish, and keep the code simple and readable.

**Before you write code that calls any external API or library, read its current documentation.** Don't guess endpoints, parameter names or preprocessing details. If something in this spec turns out to be wrong or impossible, stop and tell me, with a proposed alternative, rather than silently working around it.

---

## 1. What the app must do

1. User opens a map, clicks a point or draws a polygon, and picks a date range.
2. App shows **known plumes** near that location from public catalogues (NASA EMIT, Carbon Mapper).
3. App lists clear-sky **Sentinel-2** scenes for the location and, for each scene:
   - fetches target + reference imagery,
   - runs the **pre-trained MARS-S2L model in the browser** (ONNX) to get a plume mask,
   - estimates the emission rate (kg/h) from the enhancement, the mask and wind.
4. App shows the results as: a plume mask overlay on the map, a methane-enhancement (MBMP) map layer, a detections table, and an **emission-rate timeline chart** for the site.
5. 2–3 **demo sites** are pre-computed and load instantly.

The demo story the app must be able to show: _"At site X, a leak appears on date A at ~N t/h, continues for several weeks, then stops on date B."_

---

## 2. Hard constraints

- **Stack:** Next.js (App Router) + TypeScript + React, deployable to **Vercel** with no other servers.
- **Everything in JS/TS at runtime.** The _only_ Python allowed is an offline, one-time script in `/scripts/python/` that exports the model to ONNX and checks parity. It is not part of the deployed app.
- **Model inference runs in the browser** with `onnxruntime-web` (WebGPU if available, WASM fallback).
- **Vercel API routes are thin proxies** (Earth Engine, catalogues, wind). Each request must finish quickly. Never process many scenes in one request; the browser requests scenes one at a time with limited concurrency (default 3).
- **Secrets** (Earth Engine service-account key, Carbon Mapper token, app password) live only in Vercel environment variables and are used only in server code. Never ship them to the client.
- **Access protection:** the deployment must sit behind a simple password gate (Next.js middleware with Basic Auth, password from env var). The model weights are under a non-commercial licence, so the app must not be publicly open.
- Use **pnpm**, ESLint + Prettier, strict TypeScript.

---

## 3. Data sources

| Purpose                        | Source                                                                                                                                                                                                                    | Access from JS                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Satellite imagery              | Sentinel-2 L1C harmonized: Earth Engine `COPERNICUS/S2_HARMONIZED`                                                                                                                                                        | `@google/earthengine` Node client in API routes, service-account auth |
| Cloud mask                     | `GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED`                                                                                                                                                                                | Same                                                                  |
| Known plumes (NASA)            | EMIT L2B Methane Plume Complexes **V002** (`EMITL2BCH4PLM`). Earth Engine `NASA/EMIT/L2B/CH4PLM` may only hold older data, so prefer NASA CMR search (`cmr.earthdata.nasa.gov`) by bounding box for V002 GeoJSON outlines | `fetch` in API route                                                  |
| Known plumes + rates           | Carbon Mapper public API (read their docs for endpoints and auth; token in env var)                                                                                                                                       | `fetch` in API route                                                  |
| Wind                           | Open-Meteo historical (ERA5-based) API: hourly 10 m wind speed and direction at the plume source and acquisition hour. ERA5 in Earth Engine is the fallback                                                               | `fetch` in API route                                                  |
| Model weights + reference code | MARS-S2L on Hugging Face: dataset `UNEP-IMEO/MARS-S2L`, model folder `MARSS2L_20250326`; Python package `marss2l` (GitHub)                                                                                                | Offline Python export only                                            |
| Demo site list                 | MARS-S2L metadata (`validated_images_all.csv`: `location_name`, `lat`, `lon`, `case_study`, `ch4_fluxrate`)                                                                                                               | Offline: pick sites with well-documented, multi-date plumes           |

Optional, only if time remains: a regional TROPOMI CH4 layer (`COPERNICUS/S5P/OFFL/L3_CH4`) as Earth Engine map tiles.

---

## 4. Model: export and in-browser inference (do this FIRST, day 1)

### 4.1 Offline export (`/scripts/python/export_onnx.py`)

1. Install `marss2l`, download **only** the model folder plus a small slice of the test split (not the full ~100 GB).
2. **Read the `marss2l` source** and write down in `/docs/model-io.md` exactly:
   - input tensor shape and channel order (which bands, target vs background image, any extra channels),
   - scaling/normalisation applied to reflectances,
   - tile size and resolution,
   - output tensor meaning (logits / probability / enhancement?) and the threshold they use,
   - any post-processing,
   - whether the package contains retrieval or flux-rate code (ΔR → ΔXCH₄, IME, effective-wind calibration). If it does, document the formulas and constants so they can be ported to TS.
3. Export with `torch.onnx.export` (opset 17, dynamic batch).
4. **Parity test** (`/scripts/python/parity_test.py`): run PyTorch and ONNX Runtime on ≥ 20 test tiles; assert max abs difference < 1e-4 on outputs. Also save 3 tiles plus their expected outputs as JSON fixtures in `/tests/fixtures/` for the JS parity test.

If the export fails because of unsupported operations, stop and report. **Fallback:** the app runs with the MBMP detector (§6.2) only, behind the same interface.

### 4.2 In-browser inference (`/lib/model/`)

- Load `marss2l.onnx` from `/public/models/` (or Vercel Blob if it's too large).
- `preprocess.ts` reproduces the Python preprocessing **exactly** as documented in `model-io.md`.
- `infer.ts` runs the session and returns a probability map + binary mask.
- **JS parity test:** using the fixtures from 4.1, TS preprocessing + ONNX inference must match the Python outputs (same tolerance).

---

## 5. API routes (`/app/api/*`)

All routes validate inputs (zod), return JSON or binary, and send sensible cache headers. Earth Engine init happens once per instance in `/lib/server/ee.ts`.

| Route                 | Input                                                | Output                                                                                                                                  |
| --------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/scenes`     | `lat, lon, radiusKm (default 3), from, to, maxCloud` | Sentinel-2 scenes over the AOI: `id, datetime, cloudPct (AOI-level from Cloud Score+), spacecraft`                                      |
| `GET /api/reference`  | `sceneId, lat, lon`                                  | Best reference scene: clear, close in time (prefer ±60 days), different date, same relative orbit if possible                           |
| `GET /api/tile`       | `sceneId, lat, lon`                                  | GeoTIFF (or raw array) of the bands the model needs, on the exact grid and size from `model-io.md`, centred on the location             |
| `GET /api/mbmp-tiles` | `targetId, referenceId`                              | Earth Engine `getMapId` XYZ tile URL for the MBMP enhancement layer                                                                     |
| `GET /api/wind`       | `lat, lon, datetime`                                 | `u, v, speed, direction` at 10 m for that hour                                                                                          |
| `GET /api/catalog`    | `lat, lon, radiusKm, from, to`                       | Unified list of known plumes: `source (EMIT \| CarbonMapper), datetime, lat, lon, emissionRate?, uncertainty?, geometry (GeoJSON), url` |

Use `geotiff.js` on the client to decode tiles.

---

## 6. Processing logic (`/lib/processing/`, pure TS, unit-tested)

### 6.1 Per-scene pipeline (runs in the browser)

1. Fetch target tile + reference tile.
2. Build the model input → run ONNX → plume probability + mask.
3. **Plume gate:** report a detection only if the mask passes all of:
   - minimum area (configurable, default ≥ 10 pixels),
   - the connected component touches a disc of configurable radius around the selected source point,
   - the plume's main axis is within ±60° of the downwind direction (configurable).
     Otherwise report "no plume detected".
4. Compute the methane enhancement inside the mask (§6.3) and the emission rate (§6.4).
5. Return a `Detection` object (schema in §8).

### 6.2 MBMP (baseline detector and map layer)

For each date: `c` = least-squares scale factor fitting B12 to B11 over the AOI (cloud-free pixels); `MBSP = (c·B12 − B11) / B11`. Then `MBMP = MBSP_target − MBSP_reference`. Methane shows as negative values. Implement it both in Earth Engine (for the map tile layer) and in TS (for the fallback detector, which thresholds MBMP plus applies the plume gate).

### 6.3 Enhancement to methane mass

- Prefer the ΔR → ΔXCH₄ conversion from `marss2l` if it exists (port it to TS).
- Otherwise, **fit a linear conversion from data**: on MARS-S2L positive samples (which include a ΔXCH₄ map), regress ΔXCH₄ against MBMP offline, and store the coefficient in `/lib/processing/constants.ts` with a comment on how it was derived. Label rates computed this way as **approximate** in the UI.
- Mass per pixel: `m = ΔXCH₄[ppb] × 1e-9 × (M_CH4 / M_air) × (P_surface / g) × pixelArea`, with M_CH4 = 16.04 g/mol, M_air = 28.97 g/mol, g = 9.81 m/s², P_surface from Open-Meteo (or 101325 Pa default), pixelArea in m².

### 6.4 Emission rate (IME)

- `IME = Σ m` over mask pixels; `L = sqrt(maskArea)`; `Q [kg/s] = IME × U_eff / L` → convert to kg/h.
- `U_eff` as a function of 10 m wind speed: use the calibration from `marss2l` if present; otherwise the published Sentinel-2 calibration (Varon et al., 2021). Keep the coefficients in `constants.ts` with a citation comment. **Do not invent coefficients.** If you can't find a sourced value, leave it configurable and flag it to me.
- Report the uncertainty as a range (propagate ±50% wind uncertainty as a minimum).

---

## 7. Frontend

### 7.1 Layout (single page, `/app/page.tsx`)

- **Left panel:** location search (lat/lon input + demo-site dropdown), date range, max-cloud slider, "Detector: Model / MBMP" toggle, Run button.
- **Centre:** map (MapLibre GL via `react-map-gl`, or react-leaflet if simpler) with a satellite basemap, click-to-select point, optional polygon draw (terra-draw), and layers: RGB, MBMP enhancement, predicted plume masks, catalogue plumes (EMIT/Carbon Mapper outlines, distinct styles), and a wind arrow for the selected scene. Layer toggles.
- **Right / bottom panel:**
  - Timeline chart (Recharts): emission rate per date with uncertainty bars; our detections vs catalogue plumes in different colours; cloudy/no-data dates shown as gaps.
  - Detections table: date, detected Y/N, rate ± range, confidence, source, link to the scene.
  - Selecting a row zooms the map to that scene and shows its layers.

### 7.2 Behaviour

- Scenes process progressively, with a progress indicator ("12 / 48 scenes"), so the timeline fills in live.
- Concurrency limit 3; cache per-scene results in IndexedDB keyed by `sceneId + location + modelVersion`.
- Wording: never say "no leak". Say **"No plume detected above ~1 t/h on N clear scenes"**, and list the dates excluded for clouds or missing data.
- Every detection view shows the MBMP map and wind vector so a person can verify it by eye.
- Responsive enough for a laptop demo; no mobile polish needed.
- Clean, neutral UI (Tailwind + shadcn/ui is fine).

### 7.3 Demo sites

- `/scripts/precompute-demo.ts` (Node) runs the same pipeline for 2–3 sites over a fixed date range and writes `/public/demo/<site>.json`.
- When a demo site is selected, the app loads the JSON instantly; a "Re-run live" button triggers live processing.

---

## 8. Core types (`/lib/types.ts`)

```ts
type Detection = {
  sceneId: string;
  datetime: string;
  lat: number;
  lon: number;
  detected: boolean;
  confidence: number; // 0–1
  maskGeoJSON?: GeoJSON.FeatureCollection;
  areaM2?: number;
  imeKg?: number;
  wind: { speed: number; direction: number; source: "open-meteo" | "era5-ee" };
  rateKgH?: number;
  rateRangeKgH?: [number, number];
  rateMethod: "marss2l" | "fitted-approx" | "none";
  detector: "marss2l-onnx" | "mbmp";
  excludedReason?: "cloud" | "no-reference" | "gate-failed";
};

type CatalogPlume = {
  source: "EMIT" | "CarbonMapper";
  datetime: string;
  lat: number;
  lon: number;
  rateKgH?: number;
  uncertaintyKgH?: number;
  geometry?: GeoJSON.Geometry;
  url?: string;
};
```

---

## 9. Project structure

```
/app
  page.tsx, layout.tsx
  /api/{scenes,reference,tile,mbmp-tiles,wind,catalog}/route.ts
/components   Map, LayerToggles, SitePanel, Timeline, DetectionsTable, ProgressBar
/lib
  /server     ee.ts, emit.ts, carbonmapper.ts, wind.ts
  /model      preprocess.ts, infer.ts
  /processing mbmp.ts, gate.ts, ime.ts, constants.ts, pipeline.ts
  types.ts
/middleware.ts            Basic Auth gate
/public/models/marss2l.onnx
/public/demo/*.json
/scripts
  /python   export_onnx.py, parity_test.py, fit_conversion.py, requirements.txt
  precompute-demo.ts
/tests      unit tests (vitest) + fixtures
/docs       model-io.md, README sections below
.env.example
```

---

## 10. Testing

- **Unit tests (vitest):** MBMP maths on synthetic arrays; plume gate (area, source distance, wind alignment); mass and IME on a synthetic plume with a known answer; unit conversions.
- **Parity test:** TS preprocessing + ONNX inference vs Python fixtures.
- **API smoke tests:** each route returns valid data for one known site and date (skippable in CI without credentials).
- **Manual acceptance:** for each demo site, our detections roughly coincide in time with EMIT / Carbon Mapper plumes, and rates are within the same order of magnitude.

---

## 11. Milestones (one week)

| Day | Deliverable                                                                                                                                                           |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Model I/O documented, ONNX export + Python parity test passing. Next.js skeleton deployed to Vercel behind the password gate                                          |
| 2   | Earth Engine auth; `/api/scenes`, `/api/reference`, `/api/tile` working; tiles decode in the browser                                                                  |
| 3   | In-browser inference + JS parity test; mask overlay on the map; MBMP tile layer                                                                                       |
| 4   | Wind + IME + rate range; plume gate; MBMP fallback detector toggle                                                                                                    |
| 5   | `/api/catalog` (EMIT + Carbon Mapper); timeline chart, detections table, progressive processing, IndexedDB cache                                                      |
| 6   | Demo-site precompute script + JSON; Tier 1 features T1-1 to T1-4 (swipe, time-lapse, summary card, mitigation check)                                                  |
| 7   | Tier 1 features T1-5 to T1-9 (Lab: detector comparison, threshold playground, validation view; shareable URLs; export); README; final deploy with a short demo script |

If the core pipeline (days 1–5) slips, cut Tier 1 features from the end of the list first. Never trade core correctness for features.

At the end of each day, give me a short status: what works, what doesn't, any decisions you made.

---

## 12. Definition of done

- Deployed on Vercel, password-protected, no secrets in client bundles (verify by searching the built output).
- Selecting a demo site shows its timeline instantly; clicking any other location runs live and fills the timeline progressively.
- Model and MBMP detectors both selectable; parity tests pass.
- Tier 1 features (§14.1) work on every demo site.
- Catalogue plumes appear alongside our detections.
- README covers: setup, env vars (`EE_SERVICE_ACCOUNT_JSON`, `EE_PROJECT`, `CARBON_MAPPER_TOKEN`, `APP_PASSWORD`), how to re-export the model, how to precompute demo sites, known limitations (≥ ~1 t/h detection limit, clouds, approximate rates, data and model licences are non-commercial, Earth Engine licence terms).

## 13. Out of scope

Model training or fine-tuning, SAM, hyperspectral (EMIT radiance) processing, user accounts, a server-side database, mobile UI, alert notifications.

---

## 14. Explore & Lab features

Beyond the core flow, the app should let users **explore** emissions and **experiment** with how detection works. Organise the app into three routes:

- `/` **Monitor**: the core site analysis from §7.
- `/explore` **Explore**: browsing and comparing emissions.
- `/lab` **Lab**: interactive experiments on the detection method.

Most features reuse cached per-scene results (IndexedDB / demo JSON), so they are cheap to build once the core pipeline works. **Build Tier 1 within the week. Do Tier 2 only after the definition of done (§12) is met, in the listed order.** Every feature must work on the demo sites without live processing.

### 14.1 Tier 1 (in scope for the week)

| #    | Feature                  | Route   | What the user does / sees                                                                                                                                                                                            | Notes                                                                         |
| ---- | ------------------------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| T1-1 | **Before / after swipe** | Monitor | Drag a slider between target and reference image, or RGB and MBMP, for the selected scene                                                                                                                            | `maplibre-gl-compare` or a custom clip-path swipe                             |
| T1-2 | **Time-lapse player**    | Monitor | Play / pause / step through all scenes at a site; mask and MBMP animate; timeline cursor follows                                                                                                                     | Uses cached results only                                                      |
| T1-3 | **Site summary card**    | Monitor | Clear scenes analysed, % with detections, first and last detection date, median rate, a **"persistent emitter"** badge (detected on ≥ 50% of clear scenes over ≥ 3 months), rough total emitted mass over the period | Label total mass "rough: intermittent sampling"                               |
| T1-4 | **Mitigation check**     | Monitor | Pick a "repair / intervention date" on the timeline; app compares detection frequency and median rate before vs after and gives a verdict: "reduced / no change / insufficient data"                                 | Needs ≥ 3 clear scenes each side, otherwise "insufficient data"               |
| T1-5 | **Detector comparison**  | Lab     | For a scene, show the model mask and the MBMP-threshold mask side by side and overlaid, with IoU, area and rate for each; across a site, a timeline with both detectors                                              |                                                                               |
| T1-6 | **Threshold playground** | Lab     | Sliders for model probability threshold, MBMP threshold, minimum plume area, source radius, wind-angle tolerance. Detections, timeline and summary recompute live                                                    | Store raw probability maps in the cache so recomputing needs no new inference |
| T1-7 | **Validation view**      | Lab     | Match our detections with catalogue plumes (same site, ±1 day): hit / miss / extra counts, our rate vs reference rate scatter plot (log axes, 1:1 line), table of matched pairs                                      |                                                                               |
| T1-8 | **Shareable state**      | All     | Location, dates, layers, thresholds and selected scene encoded in the URL query string; "Copy link" button                                                                                                           | Links work only behind the password gate                                      |
| T1-9 | **Export**               | All     | Download detections as CSV and GeoJSON; PNG snapshot of the map + timeline                                                                                                                                           | Client-side only                                                              |

### 14.2 Tier 2 (stretch, in priority order)

| #     | Feature                                  | Route    | What the user does / sees                                                                                                                                                                                                                                                           | Notes                                                                                                                                        |
| ----- | ---------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| T2-1  | **Detection-limit simulator**            | Lab      | Pick a clean scene, set a flux (kg/h) and use the scene's wind; the app injects a **synthetic plume** into the image, runs the detector, and shows whether it was found. "Sweep" mode runs fluxes from 100 to 20,000 kg/h and plots **detection probability vs flux** for that site | Gaussian-plume column model → ΔXCH₄ → darken B12 using the inverse of the §6.3 conversion. Label as approximate. Pure TS + browser inference |
| T2-2  | **Global plume explorer**                | Explore  | Map of all catalogue plumes (EMIT + Carbon Mapper) for the current view, clustered; filters for date range, sector, country, min rate; click a plume → "Analyse this site" opens it in Monitor                                                                                      | Query by map bounding box with debounce; respect API rate limits                                                                             |
| T2-3  | **Top emitters in view**                 | Explore  | Ranked list of sites in the current map view by catalogue rate or detection frequency                                                                                                                                                                                               | Builds on T2-2                                                                                                                               |
| T2-4  | **Infrastructure overlay & attribution** | Monitor  | Toggle OpenStreetMap oil & gas features (wells, pipelines, compressor / processing sites, landfills) via the Overpass API; each detection shows the **nearest upwind facility** and its distance                                                                                    | New route `/api/infrastructure` proxying Overpass; cache responses                                                                           |
| T2-5  | **Wind sensitivity**                     | Lab      | Compare rates using Open-Meteo vs Earth Engine ERA5 wind, plus a manual wind-speed / direction override slider; shows how much the rate moves                                                                                                                                       |                                                                                                                                              |
| T2-6  | **Reference-date explorer**              | Lab      | Pick alternative reference scenes for one target date and see how MBMP and the model output change; flags results that depend strongly on the reference choice                                                                                                                      |                                                                                                                                              |
| T2-7  | **Analyst feedback labels**              | Monitor  | Mark each detection "confirmed / false positive / unsure" with a note; stored in localStorage; export as GeoJSON labels for future training                                                                                                                                         | The start of an active-learning loop                                                                                                         |
| T2-8  | **Site report**                          | Monitor  | One-click printable report page (map, timeline, summary card, detections table, method notes, limitations) → browser "Save as PDF"                                                                                                                                                  | Print stylesheet; no server PDF generation                                                                                                   |
| T2-9  | **Compare sites**                        | Explore  | Two or three sites side by side: summary cards and overlaid timelines                                                                                                                                                                                                               |                                                                                                                                              |
| T2-10 | **Regional context layer**               | Explore  | TROPOMI CH₄ heatmap (monthly mean) to show which regions are hotspots                                                                                                                                                                                                               | Earth Engine map tiles                                                                                                                       |
| T2-11 | **How it works**                         | `/learn` | Interactive explainer: methane absorption spectrum with Sentinel-2 B11 / B12 bands marked; step-through of target → reference → MBMP → mask → IME on a demo scene                                                                                                                   | Static content + cached demo data                                                                                                            |
| T2-12 | **Benchmark page**                       | Lab      | Offline metrics of the model on the MARS-S2L test split (recall, false-positive rate, precision–recall curve, per-sector breakdown) as static JSON from a Python script                                                                                                             | `/scripts/python/benchmark.py` → `/public/benchmark.json`                                                                                    |
| T2-13 | **Watchlist**                            | All      | Save sites to a local watchlist with their latest status; open any saved site in one click                                                                                                                                                                                          | localStorage                                                                                                                                 |

### 14.3 Implementation rules for these features

- **One cache, many views.** Per-scene records keep the raw probability map, the MBMP array (downsampled as needed), wind and metadata, so the Lab features recompute without refetching or re-running inference.
- **Every number that depends on an assumption carries a label** (approximate rate, rough total, synthetic plume), with a tooltip explaining it.
- **Lab features never overwrite Monitor results.** Experiment settings are scoped to the Lab session; "Apply to Monitor" is an explicit button.
- Add unit tests for: the persistent-emitter rule, the mitigation verdict, catalogue matching (±1 day, distance), and the Gaussian plume forward model (mass conservation on a synthetic grid).
