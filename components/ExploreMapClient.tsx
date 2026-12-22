"use client";

import dynamic from "next/dynamic";

export const ExploreMapClient = dynamic(() => import("./ExploreMap"), {
  ssr: false,
  loading: () => <div className="map-loading">Loading map…</div>,
});
