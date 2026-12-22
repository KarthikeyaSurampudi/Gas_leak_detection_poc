/**
 * Live state of the in-browser model, shared by any UI that wants to show it (no ONNX imports here).
 * `useModelStatus()` in React, or `getModelStatus()` / `subscribeModelStatus()` elsewhere.
 */
import { useSyncExternalStore } from "react";

export type Backend = "webgpu" | "wasm";

export type ModelStatus = {
  /** idle → downloading → starting (compile + self-test) → ready; error can be retried */
  phase: "idle" | "downloading" | "starting" | "ready" | "error";
  /** model bytes received / expected */
  loaded: number;
  total: number;
  /** the model came from this browser's storage, not the network */
  fromCache: boolean;
  backend?: Backend;
  /** CPU threads (WASM only) */
  threads?: number;
  /** time from the first request until the model was ready */
  loadMs?: number;
  /** inferences waiting or running */
  pending: number;
  /** why the GPU is not used, when it was tried and rejected */
  fallbackReason?: string;
  error?: string;
};

const IDLE: ModelStatus = {
  phase: "idle",
  loaded: 0,
  total: 0,
  fromCache: false,
  pending: 0,
};

let status = IDLE;
const listeners = new Set<() => void>();

export const getModelStatus = () => status;

export function subscribeModelStatus(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function setModelStatus(patch: Partial<ModelStatus>) {
  status = { ...status, ...patch };
  listeners.forEach((fn) => fn());
}

export function useModelStatus(): ModelStatus {
  return useSyncExternalStore(subscribeModelStatus, getModelStatus, () => IDLE);
}

/** "graphics card (WebGPU)" / "processor (WebAssembly, 4 threads)" */
export function backendLabel(backend: string, threads?: number): string {
  if (backend === "webgpu") return "GPU (WebGPU)";
  return `CPU (WebAssembly, ${threads ?? 1} thread${threads === 1 || !threads ? "" : "s"})`;
}
