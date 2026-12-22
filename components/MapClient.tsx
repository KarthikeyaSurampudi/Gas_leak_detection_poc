"use client";

import dynamic from "next/dynamic";

/** MapLibre needs `window`: load the map on the client only. */
export const MapClient = dynamic(() => import("./Map"), {
  ssr: false,
  loading: () => <div className="map-loading">Loading map…</div>,
});
