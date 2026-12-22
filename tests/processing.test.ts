import { describe, expect, it } from "vitest";

import { gridForSite, lonLatToPixel, pixelToLonLat } from "@/lib/geo";
import {
  isPersistent,
  matchCatalog,
  mitigationCheck,
  selectReference,
  siteSummary,
} from "@/lib/processing/analytics";
import { binaryConnectedPrediction, label8 } from "@/lib/processing/components";
import { applyGate, axisDiff } from "@/lib/processing/gate";
import { fluxRate, KG_PER_M2_PER_PPMM, pixelMassKg } from "@/lib/processing/ime";
import { mbmpCandidates, ratioIL } from "@/lib/processing/mbmp";
import { decodeRasters, encodeRasters } from "@/lib/processing/record";
import { RETRIEVAL_CHECKS, retrievalForScene } from "@/lib/processing/retrieval";
import { speedDirFromUv, uvFromSpeedDir } from "@/lib/processing/wind";
import { normalisedRatio, torchMedian } from "@/lib/model/preprocess";
import type { Detection } from "@/lib/types";

const H = 50;
const W = 50;

describe("MBMP", () => {
  it("is 1 for identical scenes and < 1 where B12 is darkened in the target", () => {
    const P = H * W;
    const rt = new Float32Array(P).fill(0.8);
    const rr = new Float32Array(P).fill(0.8);
    const valid = new Uint8Array(P).fill(1);
    expect(Math.max(...ratioIL(rt, rr, valid).map((x) => Math.abs(x - 1)))).toBeLessThan(1e-6);
    // darken B12/B11 by 5 % in a 10×10 square
    const plume = new Uint8Array(P);
    for (let r = 20; r < 30; r++)
      for (let c = 20; c < 30; c++) {
        rt[r * W + c] = 0.8 * 0.95;
        plume[r * W + c] = 1;
      }
    const withExcl = ratioIL(rt, rr, valid, plume);
    expect(withExcl[25 * W + 25]).toBeCloseTo(0.95, 5); // plume excluded from mean → exact
    expect(withExcl[0]).toBeCloseTo(1, 5);
    const noExcl = ratioIL(rt, rr, valid);
    expect(noExcl[25 * W + 25]).toBeLessThan(0.96);
    const { mask } = mbmpCandidates(withExcl, valid, H, W, 0.02);
    expect(mask[25 * W + 25]).toBe(1);
    expect(mask[0]).toBe(0);
  });

  it("invalid pixels get the fill value", () => {
    const rt = new Float32Array([0.8, 0, 0.8, 0.8]);
    const rr = new Float32Array([0.8, 0.8, 0, 0.8]);
    const out = ratioIL(rt, rr, new Uint8Array([1, 1, 1, 0]));
    expect(Array.from(out.slice(1))).toEqual([1, 1, 1]);
  });

  it("torch.median takes the lower middle value and the model ratio uses it", () => {
    expect(torchMedian(new Float32Array([4, 1, 3, 2]))).toBe(2);
    const r = normalisedRatio(new Float32Array([1, 1, 1, 0]), new Float32Array([1, 2, 4, 5]));
    expect(Array.from(r)).toEqual([0.5, 1, 2, 1]);
  });
});

describe("retrieval LUT", () => {
  it("matches marss2l to within a few ppb on the exported check points", () => {
    for (const c of RETRIEVAL_CHECKS) {
      const v = retrievalForScene(c.sat, c.sza, c.vza)(c.ratio);
      expect(Math.abs(Math.max(-600, v) - Math.max(-600, c.ppb))).toBeLessThan(10);
    }
  });
  it("ratio 1 means no enhancement, ratio < 1 a positive one", () => {
    const f = retrievalForScene("S2A", 30, 5);
    expect(Math.abs(f(1))).toBeLessThan(5);
    expect(f(0.95)).toBeGreaterThan(2800);
    expect(f(0.95)).toBeLessThan(3000);
  });
});

describe("IME / flux", () => {
  it("pixel mass: 1000 ppb over 100 m² ≈ 0.573 kg (equals spec §6.3 P/g form within 0.5 %)", () => {
    const m = pixelMassKg(1000, 100);
    expect(m).toBeCloseTo(8000 * 100 * KG_PER_M2_PER_PPMM, 9); // 1000 ppb = 8000 ppm·m
    const spec = 1000 * 1e-9 * (16.04 / 28.97) * (101325 / 9.81) * 100;
    expect(Math.abs(m - spec) / spec).toBeLessThan(0.005);
  });

  it("synthetic plume: Q = 3600·Ueff·IME/L with known numbers", () => {
    const P = H * W;
    const dx = new Float32Array(P);
    const mask = new Uint8Array(P);
    for (let i = 0; i < 100; i++) {
      dx[i] = 1000;
      mask[i] = 1;
    }
    const f = fluxRate(dx, mask, 3, 100, { nSamples: 5000 });
    const ime = 100 * pixelMassKg(1000, 100);
    expect(f.imeKg).toBeCloseTo(ime, 6);
    expect(f.L).toBeCloseTo(100, 6);
    expect(f.uEff).toBeCloseTo(0.33 * 3 + 0.45, 9);
    expect(f.Q).toBeCloseTo((3600 * (0.33 * 3 + 0.45) * ime) / 100, 6);
    // ±50 % wind dominates: σQ/Q roughly 0.33*3*0.5/1.44 ≈ 0.34
    expect(f.sigmaQ / f.Q).toBeGreaterThan(0.25);
    expect(f.sigmaQ / f.Q).toBeLessThan(0.45);
  });

  it("non-positive enhancement gives Q = 0", () => {
    const f = fluxRate(new Float32Array([-100, -100]), new Uint8Array([1, 1]), 3, 100);
    expect(f.Q).toBe(0);
  });
});

describe("connected components", () => {
  it("uses 8-connectivity and removes small components", () => {
    const bin = new Uint8Array(9);
    bin[0] = 1;
    bin[4] = 1; // diagonal neighbour
    expect(label8(bin, 3, 3).sizes.length - 1).toBe(1);
    const prob = new Float32Array(9).fill(0.9);
    expect(binaryConnectedPrediction(prob, 3, 3, 0.5, 10).reduce((a, b) => a + b, 0)).toBe(0);
  });
});

describe("plume gate", () => {
  // elongated plume along north-south from the source at (25, 25)
  const makePlume = () => {
    const m = new Uint8Array(H * W);
    for (let r = 5; r < 26; r++) for (let c = 23; c < 28; c++) m[r * W + c] = 1; // 21×5 = 105 px
    return m;
  };
  const src: [number, number] = [25, 25.5];

  it("passes a plume pointing downwind", () => {
    // wind FROM the south (180°) blows north → plume extends north → passes
    const { mask, components } = applyGate(
      makePlume(),
      H,
      W,
      10,
      src,
      { speed: 4, direction: 180 },
      {
        minAreaPx: 100,
        sourceRadiusM: 50,
        windToleranceDeg: 60,
        rejectUpwind: false,
      },
    );
    expect(components[0].passed).toBe(true);
    expect(mask.reduce((a, b) => a + b, 0)).toBe(105);
    expect(axisDiff(components[0].axisDeg, 0)).toBeLessThan(5);
  });

  it("rejects a crosswind plume, a small one, and one far from the source", () => {
    const p = { minAreaPx: 100, sourceRadiusM: 50, windToleranceDeg: 60, rejectUpwind: false };
    expect(
      applyGate(makePlume(), H, W, 10, src, { speed: 4, direction: 90 }, p).components[0].reason,
    ).toBe("wind");
    expect(
      applyGate(makePlume(), H, W, 10, src, { speed: 4, direction: 180 }, { ...p, minAreaPx: 200 })
        .components[0].reason,
    ).toBe("area");
    expect(
      applyGate(makePlume(), H, W, 10, [5, 45], { speed: 4, direction: 180 }, p).components[0]
        .reason,
    ).toBe("source");
  });

  it("rejects an upwind plume only when rejectUpwind is on and there is wind", () => {
    const p = { minAreaPx: 100, sourceRadiusM: 50, windToleranceDeg: 60, rejectUpwind: true };
    const gate = (direction: number, speed = 4, params = p) =>
      applyGate(makePlume(), H, W, 10, src, { speed, direction }, params).components[0];
    // the plume extends north of the source
    expect(gate(180).passed).toBe(true); // wind blows north
    expect(gate(180).downwindFraction).toBeGreaterThan(0.9);
    expect(gate(0).reason).toBe("upwind"); // wind blows south
    expect(gate(0).downwindFraction).toBeLessThan(0.1);
    expect(gate(0, 0.5).passed).toBe(true); // calm: direction is meaningless
    expect(gate(0, 4, { ...p, rejectUpwind: false }).passed).toBe(true);
  });
});

describe("wind and geometry", () => {
  it("u/v ↔ speed/direction round trip (meteorological convention)", () => {
    const { u, v } = uvFromSpeedDir(5, 270); // from the west → blows east
    expect(u).toBeCloseTo(5, 9);
    expect(v).toBeCloseTo(0, 9);
    const back = speedDirFromUv(u, v);
    expect(back.speed).toBeCloseTo(5, 9);
    expect(back.direction).toBeCloseTo(270, 9);
  });

  it("site grid is 200×200 at 10 m, centred on the site, 20 m aligned", () => {
    const g = gridForSite(53.775, 39.4616);
    expect(g.crs).toBe("EPSG:32639");
    expect(g.transform[2] % 20).toBe(0);
    const [col, row] = lonLatToPixel(g, 53.775, 39.4616);
    expect(Math.abs(col - 100)).toBeLessThan(2.1);
    expect(Math.abs(row - 100)).toBeLessThan(2.1);
    const [lon, lat] = pixelToLonLat(g, col, row);
    expect(lon).toBeCloseTo(53.775, 6);
    expect(lat).toBeCloseTo(39.4616, 6);
  });

  it("scene rasters survive the binary round trip", () => {
    const P = 4;
    const r = {
      prob: new Uint8Array([0, 128, 255, 3]),
      ratioTarget: new Float32Array([0.5, 1, 1.2, 0]),
      ratioRef: new Float32Array([0.6, 0.9, 1.1, 2]),
      valid: new Uint8Array([1, 0, 1, 1]),
      rgbTarget: new Uint8Array(3 * P).fill(7),
      rgbRef: new Uint8Array(3 * P).fill(9),
    };
    const out = decodeRasters(encodeRasters(r, 2, 2).buffer as ArrayBuffer).rasters;
    expect(Array.from(out.prob)).toEqual(Array.from(r.prob));
    out.ratioTarget.forEach((x, i) => expect(x).toBeCloseTo(r.ratioTarget[i], 4));
    expect(out.rgbRef[5]).toBe(9);
  });
});

// ---------------------------------------------------------------- analytics
const det = (
  date: string,
  detected: boolean,
  rate?: number,
  excluded?: Detection["excludedReason"],
): Detection => ({
  sceneId: date,
  datetime: `${date}T10:00:00Z`,
  lat: 39.46,
  lon: 53.77,
  detected,
  confidence: detected ? 0.9 : 0.1,
  wind: { speed: 3, direction: 0, source: "open-meteo" },
  rateKgH: rate,
  rateMethod: rate ? "marss2l" : "none",
  detector: "marss2l-onnx",
  excludedReason: excluded,
});

describe("site analytics", () => {
  const series = [
    det("2024-01-05", true, 3000),
    det("2024-01-20", true, 4000),
    det("2024-02-10", false, undefined, "cloud"),
    det("2024-03-01", true, 5000),
    det("2024-04-15", false),
    det("2024-05-01", true, 3500),
  ];

  it("persistent emitter rule: ≥ 50 % of clear scenes over ≥ 3 months", () => {
    expect(isPersistent(series)).toBe(true);
    expect(isPersistent(series.slice(0, 4))).toBe(false); // < 3 months
    expect(
      isPersistent([
        det("2024-01-01", true, 1),
        det("2024-02-01", false),
        det("2024-03-01", false),
        det("2024-06-01", false),
      ]),
    ).toBe(false);
  });

  it("summary counts clear scenes and detections", () => {
    const s = siteSummary(series);
    expect(s.clearScenes).toBe(5);
    expect(s.excluded).toBe(1);
    expect(s.detections).toBe(4);
    expect(s.medianRateKgH).toBe(3750);
    expect(s.firstDetection?.startsWith("2024-01-05")).toBe(true);
    expect(s.roughTotalT).toBeGreaterThan(0);
  });

  it("mitigation verdicts", () => {
    const before = ["2024-01-01", "2024-01-11", "2024-01-21", "2024-01-31"].map((d) =>
      det(d, true, 4000),
    );
    const afterNone = ["2024-02-10", "2024-02-20", "2024-03-01"].map((d) => det(d, false));
    expect(mitigationCheck([...before, ...afterNone], "2024-02-05").verdict).toBe("reduced");
    const afterSame = ["2024-02-10", "2024-02-20", "2024-03-01"].map((d) => det(d, true, 4100));
    expect(mitigationCheck([...before, ...afterSame], "2024-02-05").verdict).toBe("no change");
    expect(mitigationCheck([...before, afterNone[0]], "2024-02-05").verdict).toBe(
      "insufficient data",
    );
  });

  it("catalogue matching: ±1 day and distance", () => {
    const cat = [
      { source: "EMIT" as const, datetime: "2024-01-06T08:00:00Z", lat: 39.461, lon: 53.771 }, // hit (1 day)
      {
        source: "CarbonMapper" as const,
        datetime: "2024-04-15T09:00:00Z",
        lat: 39.46,
        lon: 53.77,
        rateKgH: 2000,
      }, // miss
      { source: "EMIT" as const, datetime: "2024-03-01T09:00:00Z", lat: 40.5, lon: 53.77 }, // too far → not comparable
      { source: "EMIT" as const, datetime: "2024-07-01T09:00:00Z", lat: 39.46, lon: 53.77 }, // no scene
    ];
    const m = matchCatalog(series, cat);
    expect(m.hits).toBe(1);
    expect(m.misses.length).toBe(1);
    expect(m.notComparable.length).toBe(2);
    expect(m.extras.map((d) => d.sceneId)).toEqual(["2024-01-20", "2024-03-01", "2024-05-01"]);
  });

  it("reference selection prefers same orbit and close, clear dates", () => {
    const sc = (id: string, d: string, cloud: number, orbit: number) => ({
      id,
      datetime: `${d}T10:00:00Z`,
      cloudPct: cloud,
      spacecraft: "S2A" as const,
      orbit,
    });
    const target = sc("t", "2024-03-10", 0, 1);
    const ref = selectReference(target, [
      target,
      sc("cloudy", "2024-03-05", 80, 1),
      sc("other-orbit", "2024-03-08", 0, 2),
      sc("same-orbit", "2024-03-15", 0, 1),
    ]);
    expect(ref?.id).toBe("same-orbit");
  });
});
