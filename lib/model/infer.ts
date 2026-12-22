/**
 * MARS-S2L inference with onnxruntime-web: in a Web Worker in browsers (WebGPU when it works, WASM
 * otherwise; see client.ts), in-process WASM in Node.
 * Model: public/models/marss2l.onnx, input "input" (N,16,200,200) → output "logits" (N,200,200).
 */
import type * as OrtTypes from "onnxruntime-web";

import { binaryConnectedPrediction, sceneScore } from "@/lib/processing/components";
import { runInWorker } from "./client";
import { probabilityFromLogits } from "./postprocess";
import { buildModelInput, IN_CHANNELS, TILE, type ModelInputs } from "./preprocess";

export { MODEL_URL, MODEL_VERSION } from "./client";
/** marss2l MODELS["MARS-S2L"] defaults */
export const DEFAULT_PROB_THRESHOLD = 0.5;
export const DEFAULT_MIN_PIXELS = 100;

export type InferenceResult = {
  /** sigmoid(logits) × validmask, row-major H×W */
  probability: Float32Array;
  /** prob > threshold with connected components < minPixels removed */
  mask: Uint8Array;
  /** marss2l scene-level score (0–1) */
  sceneScore: number;
  isPlume: boolean;
  /** pixels in the mask */
  pixels: number;
} & Omit<ModelRun, "probability">;

type Ort = typeof OrtTypes;
let sessionPromise: Promise<{
  session: OrtTypes.InferenceSession;
  ort: Ort;
  backend: string;
}> | null = null;

/**
 * Node only (tests, scripts): creates the session once from model bytes, on WASM. Browsers never get
 * here: runModel() goes through the Web Worker in client.ts.
 */
export function getSession(model?: Uint8Array) {
  if (!sessionPromise) {
    if (!model) throw new Error("Call getSession(modelBytes) before runModel() outside a browser");
    sessionPromise = (async () => {
      const ort: Ort = await import("onnxruntime-web");
      const session = await ort.InferenceSession.create(model, {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      });
      return { session, ort, backend: "wasm" };
    })();
    sessionPromise.catch(() => (sessionPromise = null));
  }
  return sessionPromise;
}

// onnxruntime-web rejects overlapping session.run() calls, so they are queued here too.
let queue: Promise<unknown> = Promise.resolve();

async function runInNode(input: Float32Array): Promise<{ logits: Float32Array; backend: string }> {
  const { session, ort, backend } = await getSession();
  const run = queue.then(async () => {
    const tensor = new ort.Tensor("float32", input, [1, IN_CHANNELS, TILE, TILE]);
    const out = await session.run({ input: tensor });
    tensor.dispose();
    return out.logits.data as Float32Array;
  });
  queue = run.catch(() => {});
  return { logits: await run, backend };
}

export type ModelRun = {
  probability: Float32Array;
  backend: string;
  /** browser only: CPU threads used (WASM) and time spent inside the network */
  threads?: number;
  ms?: number;
};

/**
 * Runs the network on a prepared (16, 200, 200) input. Returns sigmoid(logits) × validmask.
 * In a browser this happens in a Web Worker; concurrent calls are safe and run one after another.
 */
export async function runModel(
  input: Float32Array,
  validmask: ArrayLike<number>,
): Promise<ModelRun> {
  const { logits, ...info } =
    typeof window === "undefined" ? await runInNode(input) : await runInWorker(input);
  return { probability: probabilityFromLogits(logits, validmask), ...info };
}

/** Full model step: preprocessing → ONNX → probability, mask and scene score (marss2l post-processing). */
export async function infer(
  inputs: ModelInputs,
  opts: { threshold?: number; minPixels?: number } = {},
): Promise<InferenceResult> {
  const threshold = opts.threshold ?? DEFAULT_PROB_THRESHOLD;
  const minPixels = opts.minPixels ?? DEFAULT_MIN_PIXELS;
  const x = buildModelInput(inputs);
  const { probability, ...info } = await runModel(x, inputs.validmask);
  const mask = binaryConnectedPrediction(probability, TILE, TILE, threshold, minPixels);
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i];
  return {
    probability,
    mask,
    sceneScore: sceneScore(probability, TILE, TILE, minPixels),
    isPlume: n > minPixels,
    pixels: n,
    ...info,
  };
}
