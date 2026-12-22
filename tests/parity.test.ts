/**
 * JS parity test (spec §4.2): TS preprocessing + onnxruntime-web inference must match the
 * PyTorch/marss2l outputs saved by scripts/python/parity_test.py (tolerance 1e-4).
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

import { getSession, runModel } from "@/lib/model/infer";
import { buildModelInput, TILE } from "@/lib/model/preprocess";
import { binaryConnectedPrediction } from "@/lib/processing/components";

const FIXTURES = path.join(__dirname, "fixtures");
const MODEL = path.join(__dirname, "..", "public", "models", "marss2l.onnx");

type Fixture = {
  description: string;
  target_u16_b64: string;
  background_u16_b64: string;
  validmask_u8_b64: string;
  wind_uv: [number, number];
  expected_mbmp_f32_b64: string;
  expected_input_channel_means: number[];
  expected_prob_f32_b64: string;
  expected_pixels_above_05: number;
  tolerance: number;
};

const bytes = (b64: string) => {
  const buf = Buffer.from(b64, "base64");
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
};
const u16 = (b64: string) => new Uint16Array(bytes(b64));
const u8 = (b64: string) => new Uint8Array(bytes(b64));
const f32 = (b64: string) => new Float32Array(bytes(b64));

const maxAbsDiff = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
};

const files = existsSync(FIXTURES)
  ? readdirSync(FIXTURES).filter((f) => f.startsWith("parity_"))
  : [];
const haveModel = existsSync(MODEL);

describe.skipIf(!haveModel || files.length === 0)("MARS-S2L TS/ONNX parity vs PyTorch", () => {
  beforeAll(async () => {
    await getSession(new Uint8Array(readFileSync(MODEL)));
  }, 120_000);

  for (const file of files) {
    const fx: Fixture = JSON.parse(readFileSync(path.join(FIXTURES, file), "utf8"));
    const inputs = {
      target: u16(fx.target_u16_b64),
      background: u16(fx.background_u16_b64),
      validmask: u8(fx.validmask_u8_b64),
      windUV: fx.wind_uv,
    };

    it(`${file}: preprocessing matches marss2l (${fx.description})`, () => {
      const x = buildModelInput(inputs);
      const P = TILE * TILE;
      expect(maxAbsDiff(x.subarray(0, P), f32(fx.expected_mbmp_f32_b64))).toBeLessThan(1e-6);
      fx.expected_input_channel_means.forEach((m, c) => {
        let s = 0;
        for (let i = c * P; i < (c + 1) * P; i++) s += x[i];
        expect(Math.abs(s / P - m)).toBeLessThan(1e-5);
      });
    });

    it(`${file}: ONNX probabilities match PyTorch within ${fx.tolerance}`, async () => {
      const x = buildModelInput(inputs);
      const { probability } = await runModel(x, inputs.validmask);
      const expected = f32(fx.expected_prob_f32_b64);
      expect(maxAbsDiff(probability, expected)).toBeLessThan(fx.tolerance);
      let n = 0;
      for (let i = 0; i < probability.length; i++) n += probability[i] > 0.5 ? 1 : 0;
      expect(n).toBe(fx.expected_pixels_above_05);
      // post-processing sanity: connected mask never has more pixels than the raw threshold
      const mask = binaryConnectedPrediction(probability, TILE, TILE, 0.5, 100);
      expect(mask.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(n);
    }, 120_000);
  }
});
