import type * as GeoJSON from "geojson";

/** "marss2l-dataset": ERA5-Land wind shipped with the MARS-S2L tiles (demo sites). */
export type WindSource = "open-meteo" | "era5-ee" | "marss2l-dataset";

/** Where live Sentinel-2 pixels come from (GET /api/status). */
export type ImagerySource = "earth-engine" | "open-data";

export type Detection = {
  sceneId: string;
  datetime: string;
  lat: number;
  lon: number;
  detected: boolean;
  /** 0–1. For the model detector: marss2l scene score (threshold at which ≥ minArea px stay connected). */
  confidence: number;
  maskGeoJSON?: GeoJSON.FeatureCollection;
  areaM2?: number;
  imeKg?: number;
  wind: { speed: number; direction: number; source: WindSource };
  rateKgH?: number;
  rateRangeKgH?: [number, number];
  rateMethod: "marss2l" | "fitted-approx" | "none";
  detector: "marss2l-onnx" | "mbmp";
  excludedReason?: "cloud" | "no-reference" | "gate-failed";
};

/** IMEO = analyst-validated MARS-S2L labels (only available for demo sites built from the dataset). */
export type CatalogSource = "EMIT" | "CarbonMapper" | "IMEO";

export type CatalogPlume = {
  source: CatalogSource;
  datetime: string;
  lat: number;
  lon: number;
  rateKgH?: number;
  uncertaintyKgH?: number;
  geometry?: GeoJSON.Geometry;
  url?: string;
};

export type Scene = {
  id: string;
  datetime: string;
  /** Cloud percentage around the site (Cloud Score+, or Sentinel-2 SCL for the open-data source) */
  cloudPct: number;
  spacecraft: "S2A" | "S2B" | "S2C";
};

/** A geocoding result (OpenStreetMap Nominatim via /api/geocode). */
export type Place = {
  name: string;
  displayName: string;
  lat: number;
  lon: number;
  /** [south, north, west, east] */
  bbox?: [number, number, number, number];
  category?: string;
  type?: string;
};
