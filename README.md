# Methane super-emitter detection (POC)

Pick a location, list clear Sentinel-2 scenes, run the **MARS-S2L** plume-detection model **in the
browser** (onnxruntime-web), estimate emission rates, and compare with EMIT / Carbon Mapper catalogues.
Spec: [spec.md](spec.md). Model details: [docs/model-io.md](docs/model-io.md).

## Status (demo version, 2026-12-17)

Everything in Tier 1 is implemented. Demo walkthrough: [docs/demo-script.md](docs/demo-script.md).

| Area                                                      | State                                                                                                                                             |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Model in browser (ONNX, WebGPU → WASM fallback)           | ✅ Python + JS parity tests pass; all 22 live-run demo scenes match in headless Chromium (CPU). WebGPU on a real GPU, Safari and Firefox untested |
| Processing (MBMP, retrieval LUT, IME + Monte Carlo, gate) | ✅ unit-tested                                                                                                                                    |
| API routes: wind (Open-Meteo), catalogue (EMIT + CM)      | ✅ verified against live services                                                                                                                 |
| Live analysis from open Sentinel-2 L1C archives (no key)  | ✅ tested end to end in a browser; accuracy in docs/model-io.md §9                                                                                |
| Live analysis through Earth Engine, MBMP map layer (EE)   | ⚠️ written, **untested**: needs `EE_SERVICE_ACCOUNT_JSON` + `EE_PROJECT`                                                                          |
| Demo sites (precomputed from the MARS-S2L test split)     | ✅ Algeria P2, Turkmenistan T-7, Yemen Y-1; detection rates agree with IMEO labels                                                                |
| Monitor view: map, timeline, table, swipe, time-lapse     | ✅ T1-1, T1-2                                                                                                                                     |
| Summary card, mitigation check, shareable URL, export     | ✅ T1-3, T1-4, T1-8, T1-9                                                                                                                         |
| Lab view: detector comparison, thresholds, validation     | ✅ T1-5, T1-6, T1-7                                                                                                                               |
| Vercel deploy                                             | Not needed for the demo (runs locally); not set up                                                                                                |

Known weak points to improve next:

- The **MBMP baseline** is noisy (default threshold 0.03, tuned by eye on the demo sites).
- Yemen Y-1 misses 13 of 30 IMEO-labelled plumes (weak or cloudy scenes).
- There is no co-registration between target and reference, and clouds use SCL (or Cloud Score+ with Earth
  Engine) instead of CloudSEN12 (see [docs/model-io.md](docs/model-io.md) §7).
- Live analysis runs the model four times per scene (docs/model-io.md §9), about 25 s for a month of scenes on a 24-core server without a GPU.
- On the same labelled scenes live analysis finds fewer plumes than the demo data (65 of 91, against 72 of 92).
- The live Earth Engine path has not been exercised.

## Pages

- `/` **Monitor**: choose a demo site or click the map and run a live analysis. Shows the timeline,
  detections table, scene viewer (swipe, play), summary card, mitigation check and export.
- `/lab`: threshold playground, model vs MBMP comparison, validation against catalogue plumes.
- `/explore`: world map of 44,521 EMIT and Carbon Mapper plumes (snapshot 2026-12-17; refresh with
  `pnpm fetch-plumes`), with a jump to live analysis of a site.
- `/learn`: step-by-step explanation of how a detection works.
- `/report`: printable site report (Monitor → Export).

**Globe**: the site map opens on a spinning globe and flies to the site (once per browser tab; skipped
when the system asks for reduced motion). **Globe view** returns to it, with the demo sites as markers.
Logic in `components/useGlobe.ts`.

**Location search** (top of Analysis setup) accepts a place name or coordinates (`31.78, 5.99`,
`31.78N 5.99E`, `31°46'40"N 5°59'42"E`). Coordinates are parsed in the browser. Names are looked up
via `/api/geocode`, a server-side proxy to OpenStreetMap Nominatim. The public Nominatim service has
a strict [usage policy](https://operations.osmfoundation.org/policies/nominatim/): at most 1
request/s, no autocomplete, an identifying User-Agent, cached results and OSM attribution. The proxy
enforces all of these (search runs on Enter only). For heavier use, point `NOMINATIM_URL` at your own
or a commercial instance, or set `GEOCODER_DISABLED=1`.

The URL holds the site, date range and selected scene, so any view can be shared as a link.

## Look and feel

The interface follows soothsayeranalytics.com: colours are variables at the top of `app/globals.css`, large
headings use General Sans (`app/fonts/`), text uses Inter Tight, the logo is `public/brand/soothsayer-logo.webp`.

## Demo data

`public/demo/` (~42 MB) is generated from MARS-S2L test tiles, so the demo works without Earth
Engine:

```bash
pnpm precompute-demo   # downloads the needed tiles into .cache/marss2l, runs the model, writes public/demo
pnpm eval-demo # compares detections with IMEO labels
```

## Live analysis

Works for any place on land without an account: pixels come from the public Sentinel-2 L1C archive on Google
Cloud, scene search and cloud masks from Element84 Earth Search on AWS. Downloads are cached in
`.cache/live` (safe to delete), so a location analysed once loads quickly again. If a usable Earth Engine key
is set, that is used instead; `/api/status` says which one is active.

```bash
pnpm eval-live # scores the live path against the IMEO labels (downloads several GB on the first run)
```

## Setup

```bash
pnpm install          # postinstall copies the onnxruntime-web runtime (public/ort) and the MapLibre worker (public/maplibre)
cp .env.example .env.local   # set APP_PASSWORD at least
pnpm dev              # http://localhost:3000 (any username + APP_PASSWORD)
pnpm test             # unit + JS parity tests (vitest)
pnpm lint && pnpm typecheck
```

### Environment variables (server-only; set them in Vercel → Settings → Environment Variables)

| Name                      | Purpose                                                                                            |
| ------------------------- | -------------------------------------------------------------------------------------------------- |
| `APP_PASSWORD`            | Basic Auth password for the whole site, static assets included. Without it every request gets 503. |
| `EE_SERVICE_ACCOUNT_JSON` | Optional: Earth Engine service-account key (JSON)                                                  |
| `EE_PROJECT`              | Optional: Google Cloud project registered for Earth Engine                                         |
| `LIVE_CACHE_DIR`          | Optional: folder for downloaded live scenes (default `.cache/live`)                                |
| `CARBON_MAPPER_TOKEN`     | Carbon Mapper API token                                                                            |

## Re-exporting the model (offline, Python)

```bash
python3 -m venv .venv-export
.venv-export/bin/pip install --index-url https://download.pytorch.org/whl/cpu torch==2.15.0 torchvision==0.29.2
.venv-export/bin/pip install -r scripts/python/requirements.txt
.venv-export/bin/python scripts/python/export_onnx.py           # → public/models/marss2l.onnx (54 MB)
.venv-export/bin/python scripts/python/parity_test.py           # 24 test tiles, writes tests/fixtures/
.venv-export/bin/python scripts/python/export_retrieval_lut.py  # → lib/processing/retrievalLut.json
```

Only the model folder files and about 50 test tiles are downloaded (into `.cache/`), not the 100 GB dataset.

## Licences and limitations

- MARS-S2L weights and data: **CC BY-NC-SA 4.0** (non-commercial). `marss2l` code: LGPL-3.0. Keep the
  deployment password-protected.
- Live imagery: contains modified Copernicus Sentinel data (free and open licence, attribution required).
- Earth Engine terms of use apply to all imagery derived from it.
- Rates are estimates (IME method, ±50 % wind uncertainty at least). The detection limit is about 1 t/h.
- Deviations from the reference pipeline are listed in docs/model-io.md §7.
- Node 22+ is required. Here it is installed at `~/.local/node/bin`, which is not on PATH by default.
