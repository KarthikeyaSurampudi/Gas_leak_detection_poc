import { setWorkerUrl } from "maplibre-gl";

// MapLibre 6 looks for its worker next to its own module file, which does not exist once Next.js
// bundles it ("Worker failed to load"). The worker is copied to public/ on postinstall.
setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");

const esri = (service: string) =>
  `https://server.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/tile/{z}/{y}/{x}`;

export const OVERLAY_ANCHOR = "overlay-anchor";

/** Esri satellite imagery on a globe that MapLibre blends to the usual flat map when zoomed in. */
export const SATELLITE_STYLE = {
  version: 8 as const,
  projection: { type: "globe" as const },
  sky: {
    "atmosphere-blend": [
      "interpolate" as const,
      ["linear"] as ["linear"],
      ["zoom"] as ["zoom"],
      0,
      1,
      5,
      1,
      7,
      0,
    ] as never,
  },
  sources: {
    esri: {
      type: "raster" as const,
      tiles: [esri("World_Imagery")],
      tileSize: 256,
      attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
      maxzoom: 19,
    },
  },
  layers: [
    {
      id: "esri",
      type: "raster" as const,
      source: "esri",
      paint: { "raster-saturation": -0.26, "raster-brightness-max": 0.88 },
    },
    // invisible: scene overlays go below it, catalogue plumes and the wind arrow above it
    {
      id: OVERLAY_ANCHOR,
      type: "background" as const,
      paint: { "background-opacity": 0 },
    },
  ],
};

/** The same imagery, darker so that plume markers stand out, with borders and place names. */
export const OVERVIEW_STYLE = {
  ...SATELLITE_STYLE,
  sources: {
    ...SATELLITE_STYLE.sources,
    labels: {
      type: "raster" as const,
      tiles: [esri("Reference/World_Boundaries_and_Places")],
      tileSize: 256,
      maxzoom: 19,
    },
  },
  layers: [
    {
      id: "esri",
      type: "raster" as const,
      source: "esri",
      paint: {
        "raster-saturation": -0.45,
        "raster-brightness-max": [
          "interpolate" as const,
          ["linear"] as ["linear"],
          ["zoom"] as ["zoom"],
          6,
          0.62,
          12,
          0.85,
        ] as never,
      },
    },
    {
      id: "labels",
      type: "raster" as const,
      source: "labels",
      paint: { "raster-opacity": 0.75 },
    },
  ],
};
