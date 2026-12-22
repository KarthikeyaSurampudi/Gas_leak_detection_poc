/** Shipped raw model inputs (public/demo/<slug>/inputs): format, manifest, and reproducibility. */
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { getSession, MODEL_VERSION, runModel } from "@/lib/model/infer";
import {
  compareWithStored,
  decodeInputs,
  encodeInputs,
  SELF_TEST,
  SELF_TEST_SCENE,
  STORED_ROUNDING,
  type InputsManifest,
} from "@/lib/model/inputs";
import { buildModelInput } from "@/lib/model/preprocess";
import { decodeRasters } from "@/lib/processing/record";

const PUBLIC = path.join(__dirname, "..", "public");
const MODEL = path.join(PUBLIC, "models", "marss2l.onnx");
const manifest: InputsManifest = JSON.parse(
  readFileSync(path.join(PUBLIC, "demo", "inputs.json"), "utf8"),
);
const read = (p: string) => {
  const b = gunzipSync(readFileSync(path.join(PUBLIC, p)));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

describe("model input files", () => {
  const [width, height] = [7, 5];
  const P = width * height;
  const sample = () => ({
    // includes 0 ↔ 65535 jumps, which must survive the mod 2^16 differences
    target: Uint16Array.from({ length: 6 * P }, (_, i) => [0, 65535, 256, 255, 12345][i % 5]),
    background: Uint16Array.from({ length: 6 * P }, (_, i) => (i * 7919) & 0xffff),
    validmask: Uint8Array.from({ length: P }, (_, i) => (i % 3 ? 1 : 0)),
    windUV: [-1.2345678901234567, 8.1] as [number, number],
    width,
    height,
  });

  it("round-trips without loss", () => {
    expect(decodeInputs(encodeInputs(sample()).buffer as ArrayBuffer)).toEqual(sample());
  });

  it("rejects wrong sizes, truncated files and other formats", () => {
    expect(() => encodeInputs({ ...sample(), width: 6 })).toThrow();
    const bytes = encodeInputs(sample());
    expect(() => decodeInputs(bytes.slice(0, -1).buffer)).toThrow(/Truncated/);
    expect(() => decodeInputs(new ArrayBuffer(400))).toThrow(/Not a model input/);
  });

  it("the manifest matches the files", () => {
    expect(manifest.modelVersion).toBe(MODEL_VERSION);
    for (const [slug, scenes] of Object.entries(manifest.sites)) {
      for (const s of scenes) {
        const f = path.join(PUBLIC, "demo", slug, "inputs", `${s.sceneId}.bin`);
        expect(statSync(f).size).toBe(s.bytes);
      }
    }
    // used by the worker to check GPUs
    for (const kind of ["inputs", "scenes"]) {
      expect(existsSync(path.join(PUBLIC, SELF_TEST, kind, `${SELF_TEST_SCENE}.bin`))).toBe(true);
    }
  });
});

describe("compareWithStored", () => {
  it("accepts rounding, reports real differences and never hides NaN", () => {
    const stored = Uint8Array.from([0, 128, 255]);
    const ok = compareWithStored([0.0019, 128 / 255, 1], stored);
    expect(ok.matches).toBe(true);
    expect(ok.identical).toBe(3);
    expect(ok.maxDiff).toBeLessThanOrEqual(STORED_ROUNDING);
    expect(compareWithStored([0.2, 0.5, 1], stored).matches).toBe(false);
    expect(compareWithStored([NaN, 0.5, 1], stored)).toMatchObject({
      matches: false,
      maxDiff: Infinity,
    });
  });
});

describe.skipIf(!existsSync(MODEL))("shipped inputs reproduce the stored results", () => {
  it("also when several runs are requested at once", async () => {
    await getSession(new Uint8Array(readFileSync(MODEL)));
    const scenes = Object.entries(manifest.sites).map(([slug, s]) => [slug, s[0].sceneId]);
    const results = await Promise.all(
      scenes.map(async ([slug, id]) => {
        const inputs = decodeInputs(read(`demo/${slug}/inputs/${id}.bin`));
        const { probability } = await runModel(buildModelInput(inputs), inputs.validmask);
        const { prob } = decodeRasters(read(`demo/${slug}/scenes/${id}.bin`)).rasters;
        return compareWithStored(probability, prob);
      }),
    );
    for (const r of results) expect(r.matches).toBe(true);
  }, 120_000);
});
