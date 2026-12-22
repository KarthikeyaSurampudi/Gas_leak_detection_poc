/** Messages between lib/model/client.ts (page) and lib/model/worker.ts (Web Worker). */
import type { Backend } from "./status";

export type ToWorker =
  | { type: "load"; backend: Backend; modelUrl: string; ortPath: string; cacheName: string }
  | { type: "run"; id: number; input: Float32Array };

export type FromWorker =
  | { type: "progress"; loaded: number; total: number; fromCache: boolean }
  | { type: "starting" }
  | { type: "ready"; backend: Backend; threads?: number }
  /** the session could not be created or failed its self-test */
  | { type: "load-error"; message: string }
  | { type: "result"; id: number; logits: Float32Array; ms: number }
  | { type: "run-error"; id: number; message: string };
