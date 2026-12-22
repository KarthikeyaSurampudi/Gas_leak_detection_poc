import { describe, expect, it } from "vitest";

import { axisStep, axisTop, ratesToReview, typicalScene } from "@/components/report/reportStats";
import type { Detection } from "@/lib/types";

const det = (sceneId: string, rateKgH?: number): Detection => ({
  sceneId,
  datetime: "2024-01-01T00:00:00Z",
  lat: 0,
  lon: 0,
  detected: rateKgH !== undefined,
  confidence: 1,
  wind: { speed: 3, direction: 0, source: "marss2l-dataset" },
  rateKgH,
  rateRangeKgH: rateKgH === undefined ? undefined : [rateKgH / 2, rateKgH * 1.5],
  rateMethod: "marss2l",
  detector: "marss2l-onnx",
});

describe("report statistics", () => {
  const dets = [det("a", 2000), det("b", 2200), det("c", 57_000), det("d", 0), det("e")];

  it("marks zero and far-off rates for review, never non-detections", () => {
    expect([...ratesToReview(dets)].sort()).toEqual(["c", "d"]);
    expect(ratesToReview([]).size).toBe(0);
  });
  it("illustrates the detection closest to the median rate", () => {
    expect(typicalScene(dets)?.sceneId).toBe("a"); // median 2100: tie, first wins
    expect(typicalScene([det("e")])).toBeUndefined();
  });
  it("keeps rates under review from stretching the axis", () => {
    const top = axisTop(dets, []);
    expect(top).toBe(4000);
    expect(top % axisStep(top)).toBe(0);
    expect(axisTop([], [])).toBeGreaterThanOrEqual(1000);
  });
});
