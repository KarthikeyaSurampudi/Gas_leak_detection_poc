"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { MapRef } from "react-map-gl/maplibre";

import { haversineM } from "@/lib/geo";

/** Below this zoom the map is treated as "the globe": site markers shown, clicks only zoom in. */
export const GLOBE_MAX_ZOOM = 6;
const SITE_ZOOM = 14;
const SPIN_DEG_PER_S = 9;
const INTRO_SPIN_MS = 2400;
const INTRO_KEY = "methane-globe-intro-seen";

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function introWanted(): boolean {
  try {
    return !reducedMotion() && sessionStorage.getItem(INTRO_KEY) === null;
  } catch {
    return false; // storage blocked: skip rather than replay on every visit
  }
}

type LatLon = { lat: number; lon: number };

/**
 * Globe behaviour for the site map: an opening spin that flies down to the site (once per browser
 * tab, skipped for prefers-reduced-motion), and a globe view that can be opened at any time.
 * Any drag, scroll or touch stops the animation and hands control to the user.
 */
export function useGlobe(mapRef: RefObject<MapRef | null>, site: LatLon) {
  const [intro, setIntro] = useState(introWanted);
  const [isGlobe, setIsGlobe] = useState(intro);
  const siteRef = useRef(site);
  const frame = useRef(0);
  const introTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const introRunning = useRef(intro);
  const spinAfterMove = useRef(false);

  const stop = useCallback(() => {
    cancelAnimationFrame(frame.current);
    clearTimeout(introTimer.current);
    introRunning.current = false;
    spinAfterMove.current = false;
  }, []);

  const spin = useCallback(() => {
    cancelAnimationFrame(frame.current);
    if (reducedMotion()) return;
    let last = performance.now();
    const step = (now: number) => {
      const map = mapRef.current;
      if (!map) return;
      const dt = Math.min(now - last, 100) / 1000; // no jump after a background tab or long task
      last = now;
      const c = map.getCenter();
      map.jumpTo({ center: [c.lng + SPIN_DEG_PER_S * dt, c.lat] });
      frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  }, [mapRef]);

  const flyToSite = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    stop();
    const { lat, lon } = siteRef.current;
    const c = map.getCenter();
    const far = map.getZoom() < GLOBE_MAX_ZOOM || haversineM(c.lng, c.lat, lon, lat) > 100_000;
    map.flyTo({ center: [lon, lat], zoom: SITE_ZOOM, duration: far ? 3800 : 800 });
  }, [mapRef, stop]);

  const showGlobe = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    stop();
    spinAfterMove.current = true;
    map.flyTo({
      center: [siteRef.current.lon, 20],
      zoom: globeZoom(map.getContainer().clientHeight),
      duration: 2600,
    });
  }, [mapRef, stop]);

  // Follow the selected site. During the opening spin only the target changes; the timer flies there.
  useEffect(() => {
    siteRef.current = { lat: site.lat, lon: site.lon };
    if (!introRunning.current) flyToSite();
  }, [site.lat, site.lon, flyToSite]);

  useEffect(() => stop, [stop]);

  const onLoad = useCallback(() => {
    // the map is rebuilt when the user comes back to the page: start at the site then
    setIntro(false);
    setIsGlobe((mapRef.current?.getZoom() ?? SITE_ZOOM) < GLOBE_MAX_ZOOM);
    if (!introRunning.current) {
      flyToSite();
      return;
    }
    const map = mapRef.current;
    if (!map) return;
    map.jumpTo({ zoom: globeZoom(map.getContainer().clientHeight) });
    spin();
    introTimer.current = setTimeout(() => {
      try {
        sessionStorage.setItem(INTRO_KEY, "1");
      } catch {
        // ignore: only means the intro may replay
      }
      flyToSite();
    }, INTRO_SPIN_MS);
  }, [mapRef, spin, flyToSite]);

  const onZoom = useCallback(
    (e: { viewState: { zoom: number } }) => setIsGlobe(e.viewState.zoom < GLOBE_MAX_ZOOM),
    [],
  );
  const onMoveEnd = useCallback(() => {
    if (!spinAfterMove.current) return;
    spinAfterMove.current = false;
    spin();
  }, [spin]);

  return {
    isGlobe,
    flyToSite,
    showGlobe,
    stop,
    initialViewState: intro
      ? { longitude: site.lon - 60, latitude: 20, zoom: 1 }
      : { longitude: site.lon, latitude: site.lat, zoom: SITE_ZOOM },
    handlers: {
      onLoad,
      onZoom,
      onMoveEnd,
      onMouseDown: stop,
      onTouchStart: stop,
      onWheel: stop,
    },
  };
}

/** Zoom at which the whole globe fits the panel with some sky around it. */
export function globeZoom(heightPx: number): number {
  const diameter = Math.max(160, heightPx * 0.8);
  return Math.log2((diameter * Math.PI) / 512) + Math.log2(Math.cos((20 * Math.PI) / 180));
}
