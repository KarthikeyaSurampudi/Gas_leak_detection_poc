/** Client-side exports (T1-9): CSV, GeoJSON, PNG snapshot of map + timeline. */
import type * as GeoJSON from "geojson";

import type { Detection } from "@/lib/types";

function download(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function exportCsv(dets: Detection[], name = "detections.csv") {
  const cols = [
    "sceneId",
    "datetime",
    "lat",
    "lon",
    "detected",
    "confidence",
    "rateKgH",
    "rateLowKgH",
    "rateHighKgH",
    "areaM2",
    "imeKg",
    "windSpeed",
    "windDirection",
    "windSource",
    "detector",
    "rateMethod",
    "excludedReason",
  ];
  const rows = dets.map((d) =>
    [
      d.sceneId,
      d.datetime,
      d.lat,
      d.lon,
      d.detected,
      d.confidence.toFixed(3),
      d.rateKgH?.toFixed(0) ?? "",
      d.rateRangeKgH?.[0].toFixed(0) ?? "",
      d.rateRangeKgH?.[1].toFixed(0) ?? "",
      d.areaM2?.toFixed(0) ?? "",
      d.imeKg?.toFixed(1) ?? "",
      d.wind.speed.toFixed(2),
      d.wind.direction.toFixed(0),
      d.wind.source,
      d.detector,
      d.rateMethod,
      d.excludedReason ?? "",
    ].join(","),
  );
  download(name, new Blob([[cols.join(","), ...rows].join("\n")], { type: "text/csv" }));
}

export function exportGeoJson(dets: Detection[], name = "detections.geojson") {
  const features: GeoJSON.Feature[] = dets.map((d) => {
    const { maskGeoJSON, ...props } = d;
    const geom = maskGeoJSON?.features[0]?.geometry ?? {
      type: "Point",
      coordinates: [d.lon, d.lat],
    };
    return {
      type: "Feature",
      properties: {
        ...props,
        wind: undefined,
        windSpeed: d.wind.speed,
        windDirection: d.wind.direction,
      },
      geometry: geom,
    };
  });
  download(
    name,
    new Blob([JSON.stringify({ type: "FeatureCollection", features })], {
      type: "application/geo+json",
    }),
  );
}

/** Composes the map canvas and the timeline SVG into one PNG. */
export async function exportPng(
  mapContainer: HTMLElement | null,
  timelineContainer: HTMLElement | null,
  name = "snapshot.png",
) {
  const mapCanvas = mapContainer?.querySelector("canvas") as HTMLCanvasElement | null;
  const svg = timelineContainer?.querySelector("svg.recharts-surface") as SVGSVGElement | null;
  const mw = mapCanvas?.width ?? 0;
  const mh = mapCanvas?.height ?? 0;
  let tlImg: HTMLImageElement | null = null;
  let tw = 0;
  let th = 0;
  if (svg) {
    const xml = new XMLSerializer().serializeToString(svg);
    tlImg = new Image();
    tlImg.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
    await tlImg.decode().catch(() => undefined);
    tw = svg.clientWidth;
    th = svg.clientHeight;
  }
  const W = Math.max(mw, tw);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = mh + th;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (mapCanvas) ctx.drawImage(mapCanvas, 0, 0);
  if (tlImg) ctx.drawImage(tlImg, 0, mh, tw, th);
  canvas.toBlob((b) => b && download(name, b), "image/png");
}
