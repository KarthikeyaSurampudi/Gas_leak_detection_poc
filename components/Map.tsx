"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import type * as GeoJSON from "geojson";
import { Globe, LocateFixed } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import MapGL, {
  Layer,
  Marker,
  NavigationControl,
  ScaleControl,
  Source,
  type MapRef,
} from "react-map-gl/maplibre";

import { offsetLonLat } from "@/lib/geo";
import { downwindBearing } from "@/lib/processing/wind";

import { useAnalysis } from "./AnalysisProvider";
import { OVERLAY_ANCHOR, SATELLITE_STYLE } from "./mapStyle";
import { Term } from "./Term";
import { useGlobe } from "./useGlobe";
import { useRemountKey } from "./useRemountKey";
import { useSelected } from "./useSelected";

const CATALOG_COLORS: Record<string, string> = {
  EMIT: "#22d3ee",
  CarbonMapper: "#f97316",
  IMEO: "#a3e635",
};

export default function SiteMap() {
  const { site, setSite, catalog, layers, status, from, to, demoIndex, activeDemo, loadDemo } =
    useAnalysis();
  const sel = useSelected();
  const mapRef = useRef<MapRef>(null);
  const mapKey = useRemountKey();
  const [ee, setEe] = useState<{ key: string; url: string } | null>(null);

  // follows site changes, plays the opening animation and drives the globe view
  const globe = useGlobe(mapRef, site);

  // optional server-side MBMP layer (Earth Engine tiles); live sites only
  const refId = sel?.record.meta.referenceId;
  const sceneId = sel?.record.meta.sceneId;
  const isDataset = sel?.record.meta.wind.source === "marss2l-dataset";
  useEffect(() => {
    if (!layers.eeMbmp || !sceneId || !refId || isDataset) return;
    const q = new URLSearchParams({
      targetId: sceneId,
      referenceId: refId,
      lat: String(site.lat),
      lon: String(site.lon),
    });
    fetch(`/api/mbmp-tiles?${q}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.urlFormat && setEe({ key: `${sceneId}|${refId}`, url: j.urlFormat }))
      .catch(() => undefined);
  }, [layers.eeMbmp, sceneId, refId, isDataset, site.lat, site.lon]);

  const eeUrl = layers.eeMbmp && ee && ee.key === `${sceneId}|${refId}` ? ee.url : null;

  const catalogGeo = useMemo<GeoJSON.FeatureCollection>(() => {
    const t0 = `${from}T00:00:00Z`;
    const t1 = `${to}T23:59:59Z`;
    return {
      type: "FeatureCollection",
      features: catalog
        .filter((c) => c.datetime >= t0 && c.datetime <= t1)
        .map((c) => ({
          type: "Feature",
          properties: {
            source: c.source,
            color: CATALOG_COLORS[c.source],
            date: c.datetime.slice(0, 10),
          },
          geometry:
            c.geometry && c.geometry.type !== "Point"
              ? c.geometry
              : { type: "Point", coordinates: [c.lon, c.lat] },
        })),
    };
  }, [catalog, from, to]);

  const windGeo = useMemo<GeoJSON.FeatureCollection | null>(() => {
    if (!sel) return null;
    const w = sel.record.meta.wind;
    if (!w.speed) return null;
    const b = (downwindBearing(w.direction) * Math.PI) / 180;
    const len = 150 + 120 * Math.min(w.speed, 8); // metres, scaled by speed
    const { lat, lon } = sel.record.meta.site;
    const tip = offsetLonLat(lon, lat, Math.sin(b) * len, Math.cos(b) * len);
    const head = (s: number) => {
      const a = b + Math.PI + s * 0.45;
      return offsetLonLat(tip[0], tip[1], Math.sin(a) * 90, Math.cos(a) * 90);
    };
    return {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: {},
          geometry: { type: "LineString", coordinates: [[lon, lat], tip] },
        },
        {
          type: "Feature",
          properties: {},
          geometry: { type: "LineString", coordinates: [head(-1), tip, head(1)] },
        },
      ],
    };
  }, [sel]);

  const corners = sel?.corners;
  const img = sel?.images;

  return (
    <div className="map-space relative h-full w-full">
      <MapGL
        key={mapKey}
        ref={mapRef}
        initialViewState={globe.initialViewState}
        {...globe.handlers}
        mapStyle={SATELLITE_STYLE}
        style={{ width: "100%", height: "100%" }}
        onClick={(e) => {
          if (globe.isGlobe) {
            // too coarse to place an analysis point: just go closer
            mapRef.current?.flyTo({ center: e.lngLat, zoom: 9, duration: 2200 });
            return;
          }
          if (status.phase === "running" || status.phase === "loading") return;
          setSite({ lat: Number(e.lngLat.lat.toFixed(6)), lon: Number(e.lngLat.lng.toFixed(6)) });
        }}
        canvasContextAttributes={{ preserveDrawingBuffer: true }}
        cursor="crosshair"
      >
        <NavigationControl position="top-right" />
        <ScaleControl position="bottom-right" unit="metric" />
        {corners && img && layers.rgb && (
          <Source id="rgb" type="image" url={img.rgb} coordinates={corners}>
            <Layer
              id="rgb"
              type="raster"
              beforeId={OVERLAY_ANCHOR}
              paint={{
                "raster-opacity": 0.72,
                "raster-fade-duration": 0,
                "raster-saturation": -0.18,
              }}
            />
          </Source>
        )}
        {corners && img && layers.mbmp && (
          <Source id="mbmp" type="image" url={img.mbmp} coordinates={corners}>
            <Layer
              id="mbmp"
              type="raster"
              beforeId={OVERLAY_ANCHOR}
              paint={{ "raster-opacity": 0.85, "raster-fade-duration": 0 }}
            />
          </Source>
        )}
        {eeUrl && (
          <Source id="ee-mbmp" type="raster" tiles={[eeUrl]} tileSize={256}>
            <Layer
              id="ee-mbmp"
              type="raster"
              beforeId={OVERLAY_ANCHOR}
              paint={{ "raster-opacity": 0.8 }}
            />
          </Source>
        )}
        {corners && img?.mask && layers.mask && (
          <Source id="mask" type="image" url={img.mask} coordinates={corners}>
            <Layer
              id="mask"
              type="raster"
              beforeId={OVERLAY_ANCHOR}
              paint={{
                "raster-opacity": 0.75,
                "raster-fade-duration": 0,
                "raster-resampling": "nearest",
              }}
            />
          </Source>
        )}
        {layers.catalog && (
          <Source id="catalog" type="geojson" data={catalogGeo}>
            <Layer
              id="catalog-fill"
              type="fill"
              filter={["==", ["geometry-type"], "Polygon"]}
              paint={{ "fill-color": ["get", "color"], "fill-opacity": 0.05 }}
            />
            <Layer
              id="catalog-line"
              type="line"
              filter={["==", ["geometry-type"], "Polygon"]}
              paint={{
                "line-color": ["get", "color"],
                "line-width": 1.5,
                "line-dasharray": [2, 1],
              }}
            />
            <Layer
              id="catalog-pt"
              type="circle"
              filter={["==", ["geometry-type"], "Point"]}
              paint={{
                "circle-radius": 5,
                "circle-color": ["get", "color"],
                "circle-stroke-color": "#000",
                "circle-stroke-width": 1,
                "circle-opacity": 0.8,
              }}
            />
          </Source>
        )}
        {windGeo && layers.wind && (
          <Source id="wind" type="geojson" data={windGeo}>
            <Layer
              id="wind"
              type="line"
              paint={{ "line-color": "#38bdf8", "line-width": 3 }}
              layout={{ "line-cap": "round" }}
            />
          </Source>
        )}
        {!(globe.isGlobe && activeDemo) && (
          <Marker longitude={site.lon} latitude={site.lat} opacityWhenCovered="0">
            <div className="map-source-marker" title="Source point" />
          </Marker>
        )}
        {globe.isGlobe &&
          demoIndex.map((d) => (
            <Marker
              key={d.slug}
              longitude={d.lon}
              latitude={d.lat}
              opacityWhenCovered="0"
              onClick={(e) => e.originalEvent.stopPropagation()}
            >
              <button
                type="button"
                className="globe-site"
                title={d.title}
                aria-label={`Open demo site: ${d.title}`}
                onClick={() => (d.slug === activeDemo ? globe.flyToSite() : loadDemo(d.slug))}
              >
                <span>{d.title.split(" – ")[0]}</span>
              </button>
            </Marker>
          ))}
      </MapGL>
      <button
        type="button"
        className="button map-globe-toggle"
        onClick={globe.isGlobe ? globe.flyToSite : globe.showGlobe}
      >
        {globe.isGlobe ? (
          <>
            <LocateFixed size={14} aria-hidden /> Go to site
          </>
        ) : (
          <>
            <Globe size={14} aria-hidden /> Globe view
          </>
        )}
      </button>
      {globe.isGlobe ? (
        <div className="map-legend map-hint">Pick a demo site, or click anywhere to zoom in.</div>
      ) : (
        <div className="map-legend">
          <div>
            <span className="inline-block h-2 w-3 bg-yellow-400" /> <Term k="mask">plume mask</Term>{" "}
            · <span className="inline-block h-2 w-3 bg-pink-500" /> <Term k="mbmp">MBMP</Term>{" "}
            (methane &lt; 0) · <span className="inline-block h-0.5 w-3 bg-sky-400 align-middle" />{" "}
            <Term k="wind">wind (downwind)</Term>
          </div>
          <div>
            <Term k="catalogue">Catalogue</Term>:{" "}
            <span style={{ color: CATALOG_COLORS.EMIT }}>
              ■ <Term k="emit">EMIT</Term>
            </span>{" "}
            <span style={{ color: CATALOG_COLORS.CarbonMapper }}>
              ● <Term k="carbonmapper">Carbon Mapper</Term>
            </span>{" "}
            <span style={{ color: CATALOG_COLORS.IMEO }}>
              ● <Term k="imeo">IMEO label</Term>
            </span>
          </div>
          <div className="map-hint">Click the map to pick a new location.</div>
        </div>
      )}
    </div>
  );
}
