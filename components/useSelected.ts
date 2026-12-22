"use client";

import { useMemo } from "react";

import { maskUrl, mbmpUrl } from "@/lib/client/render";
import { gridCorners } from "@/lib/geo";
import {
  computeDetection,
  type DetectionDetail,
  type DetectionParams,
} from "@/lib/processing/pipeline";
import type { SceneRecord } from "@/lib/processing/record";

import { useAnalysis } from "./AnalysisProvider";
import { stretchUrl } from "./stretchUrl";

// neutral MBMP (ratio 1) for scenes without one; one shared array per size so its PNG is cached
const flat = new Map<number, Float32Array>();
function flatRatio(n: number): Float32Array {
  let a = flat.get(n);
  if (!a) flat.set(n, (a = new Float32Array(n).fill(1)));
  return a;
}

export type SelectedScene = {
  record: SceneRecord;
  detail: DetectionDetail;
  corners?: ReturnType<typeof gridCorners>;
  images?: { rgb: string; rgbRef: string; mbmp: string; mask?: string };
};

/** The selected scene (or the first detection / first analysable scene) with rendered overlays. */
export function useSelected(paramsOverride?: DetectionParams): SelectedScene | null {
  const { records, detections, selectedId, params } = useAnalysis();
  const p = paramsOverride ?? params;
  const record = useMemo(() => {
    if (!records.length) return null;
    const byId = selectedId ? records.find((r) => r.meta.sceneId === selectedId) : undefined;
    if (byId) return byId;
    const firstDet = detections.find((d) => d.detected);
    return (
      records.find((r) => r.meta.sceneId === firstDet?.sceneId) ??
      records.find((r) => r.rasters) ??
      records[0]
    );
  }, [records, detections, selectedId]);

  return useMemo(() => {
    if (!record) return null;
    const detail = computeDetection(record, p);
    const r = record.rasters;
    if (!r || typeof document === "undefined") return { record, detail };
    const { width: W, height: H } = record.meta.grid;
    return {
      record,
      detail,
      corners: gridCorners(record.meta.grid),
      images: {
        rgb: stretchUrl(r.rgbTarget, W, H),
        rgbRef: stretchUrl(r.rgbRef, W, H),
        mbmp: mbmpUrl(detail.mbmp ?? flatRatio(W * H), r.valid, W, H),
        mask: detail.mask ? maskUrl(detail.mask, W, H) : undefined,
      },
    };
  }, [record, p]);
}
