"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import type * as GeoJSON from "geojson";
import type { GeoJSONSource, MapLayerMouseEvent } from "maplibre-gl";
import { Globe, Map as FlatMapIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import MapGL, {
  Layer,
  NavigationControl,
  ScaleControl,
  Source,
  type MapRef,
} from "react-map-gl/maplibre";

import type { PlumeTable } from "@/lib/explore/plumes";

import { OVERVIEW_STYLE } from "./mapStyle";
import { globeZoom } from "./useGlobe";
import { useRemountKey } from "./useRemountKey";

/** One hue from light to dark red by rate class; the 1 t/h step is Sentinel-2's detection limit. */
const RATE_CLASSES = [
  { min: 0, color: "#fdd9a0", label: "under 0.1" },
  { min: 100, color: "#fdae61", label: "0.1–1" },
  { min: 1000, color: "#f46d43", label: "1–10" },
  { min: 10000, color: "#d7191c", label: "over 10 t/h" },
];
const NO_RATE = "#b9cbd6";
const colorBy = (property: string) =>
  [
    "case",
    ["<", ["get", property], 0],
    NO_RATE,
    [
      "step",
      ["get", property],
      RATE_CLASSES[0].color,
      ...RATE_CLASSES.slice(1).flatMap((c) => [c.min, c.color]),
    ],
  ] as never;

/** The globe may fill this larger panel almost completely. */
const worldZoom = (el: HTMLElement, projection: "globe" | "mercator") =>
  projection === "globe"
    ? globeZoom(Math.min(el.clientHeight, el.clientWidth)) + 0.25
    : Math.max(0, Math.log2(el.clientWidth / 512));

export type IsVisible = (lat: number, lon: number) => boolean;
export type Focus = { lat: number; lon: number; zoom: number };

export default function ExploreMap({
  table,
  index,
  selected,
  focus,
  onSelect,
  onView,
}: {
  table: PlumeTable;
  index: Uint32Array;
  selected: number | null;
  focus: Focus | null;
  onSelect: (plume: number) => void;
  onView: (visible: IsVisible) => void;
}) {
  const mapRef = useRef<MapRef>(null);
  const mapKey = useRemountKey();
  const [projection, setProjection] = useState<"globe" | "mercator">("globe");
  // kept while another page is open: the map itself is rebuilt on return
  const [view, setView] = useState({ longitude: 45, latitude: 25, zoom: 1.6, moved: false });
  const [hover, setHover] = useState(false);

  const data = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: "FeatureCollection",
      features: Array.from(index, (i) => ({
        type: "Feature",
        properties: { i, r: Number.isNaN(table.rate[i]) ? -1 : table.rate[i] },
        geometry: { type: "Point", coordinates: [table.lon[i], table.lat[i]] },
      })),
    }),
    [table, index],
  );
  const selectedGeo = useMemo<GeoJSON.Feature | null>(
    () =>
      selected === null
        ? null
        : {
            type: "Feature",
            properties: {},
            geometry: { type: "Point", coordinates: [table.lon[selected], table.lat[selected]] },
          },
    [table, selected],
  );

  const reportView = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const { clientWidth: w, clientHeight: h } = map.getContainer();
    const centre = map.getCenter().lng;
    onView((lat, lon) => {
      const near = lon + 360 * Math.round((centre - lon) / 360);
      const p = map.project([near, lat]);
      if (p.x < 0 || p.y < 0 || p.x > w || p.y > h) return false;
      // a point on the far side of the globe projects onto a different place on the near side
      const back = map.unproject(p);
      const dLon = Math.abs(((back.lng - near + 540) % 360) - 180);
      return Math.abs(back.lat - lat) < 1 && dLon * Math.cos((lat * Math.PI) / 180) < 1;
    });
  }, [onView]);

  useEffect(() => {
    if (!focus) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    mapRef.current?.flyTo({
      center: [focus.lon, focus.lat],
      zoom: focus.zoom,
      duration: reduced ? 0 : 1800,
    });
  }, [focus]);

  const onClick = async (e: MapLayerMouseEvent) => {
    const f = e.features?.[0];
    const map = mapRef.current;
    if (!f || !map) return;
    if (f.layer.id === "plume") {
      onSelect(f.properties.i as number);
      return;
    }
    const source = map.getSource<GeoJSONSource>("plumes");
    const zoom = await source?.getClusterExpansionZoom(f.properties.cluster_id as number);
    const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates;
    map.easeTo({ center: [lng, lat], zoom: Math.min((zoom ?? 5) + 0.6, 16), duration: 700 });
  };

  const world = () => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({
      center: [map.getCenter().lng, 25],
      zoom: worldZoom(map.getContainer(), projection),
      duration: 900,
    });
  };

  return (
    <div className="map-space relative h-full w-full">
      <MapGL
        key={mapKey}
        ref={mapRef}
        initialViewState={view}
        minZoom={0}
        maxZoom={17}
        mapStyle={OVERVIEW_STYLE}
        projection={{ type: projection }}
        style={{ width: "100%", height: "100%" }}
        interactiveLayerIds={["cluster", "plume"]}
        cursor={hover ? "pointer" : "grab"}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onClick={onClick}
        onLoad={() => {
          const map = mapRef.current;
          if (!view.moved && map) map.jumpTo({ zoom: worldZoom(map.getContainer(), projection) });
          reportView();
        }}
        onMoveEnd={(e) => {
          setView({ ...e.viewState, moved: true });
          reportView();
        }}
        onResize={reportView}
      >
        <NavigationControl position="top-right" />
        <ScaleControl position="bottom-right" unit="metric" />
        <Source
          id="plumes"
          type="geojson"
          data={data}
          cluster
          clusterRadius={46}
          clusterMaxZoom={12}
          clusterProperties={{ max: ["max", ["get", "r"]] }}
        >
          <Layer
            id="cluster"
            type="circle"
            filter={["has", "point_count"]}
            paint={{
              "circle-color": "#1b2722",
              "circle-opacity": 0.88,
              "circle-radius": [
                "interpolate",
                ["linear"],
                ["log10", ["get", "point_count"]],
                0.3,
                11,
                2,
                17,
                4,
                28,
              ],
              "circle-stroke-color": colorBy("max"),
              "circle-stroke-width": 2.5,
            }}
          />
          <Layer
            id="cluster-count"
            type="symbol"
            filter={["has", "point_count"]}
            layout={{
              "text-field": ["get", "point_count_abbreviated"],
              "text-size": 11,
              "text-allow-overlap": true,
            }}
            paint={{ "text-color": "#ffffff" }}
          />
          <Layer
            id="plume"
            type="circle"
            filter={["!", ["has", "point_count"]]}
            layout={{ "circle-sort-key": ["get", "r"] }}
            paint={{
              "circle-color": colorBy("r"),
              "circle-radius": ["step", ["get", "r"], 4.5, 100, 5.5, 1000, 7, 10000, 9],
              "circle-stroke-color": "#16201b",
              "circle-stroke-width": 1,
            }}
          />
        </Source>
        {selectedGeo && (
          <Source id="selected" type="geojson" data={selectedGeo}>
            <Layer
              id="selected"
              type="circle"
              paint={{
                "circle-radius": 13,
                "circle-color": "transparent",
                "circle-stroke-color": "#ffffff",
                "circle-stroke-width": 2.5,
              }}
            />
          </Source>
        )}
      </MapGL>
      <div className="map-buttons">
        <button type="button" className="button" onClick={world}>
          <Globe size={14} aria-hidden /> Whole world
        </button>
        <button
          type="button"
          className="button"
          onClick={() => {
            setProjection((p) => (p === "globe" ? "mercator" : "globe"));
            mapRef.current?.once("idle", reportView); // what is in view changes without a move
          }}
        >
          <FlatMapIcon size={14} aria-hidden /> {projection === "globe" ? "Flat map" : "Globe"}
        </button>
      </div>
      <div className="map-legend explore-legend">
        <div>Emission rate (t/h); clusters show their highest</div>
        <div className="legend-items">
          {RATE_CLASSES.map((c) => (
            <span key={c.min}>
              <i style={{ background: c.color }} /> {c.label}
            </span>
          ))}
          <span>
            <i style={{ background: NO_RATE }} /> rate not published
          </span>
        </div>
      </div>
    </div>
  );
}
