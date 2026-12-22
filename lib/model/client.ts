/**
 * Page side of the model worker: starts it on demand, queues runs, reports progress to status.ts, and
 * falls back from WebGPU to WASM when the GPU is missing, slow to start, wrong, or fails during a run.
 */
import type { FromWorker, ToWorker } from "./protocol";
import { setModelStatus, type Backend } from "./status";

export const MODEL_URL = "/models/marss2l.onnx";
export const MODEL_VERSION = "MARSS2L_20250326-onnx17";

export type WorkerRun = {
  logits: Float32Array;
  backend: Backend;
  threads?: number;
  /** time inside the network only (no queueing, no loading) */
  ms: number;
};

type Job = {
  id: number;
  input: Float32Array;
  resolve: (r: WorkerRun) => void;
  reject: (e: Error) => void;
};

/** A GPU that needs longer than this to compile the model and run once, or for one run, is stuck. */
const GPU_START_TIMEOUT_MS = 30_000;
const GPU_RUN_TIMEOUT_MS = 20_000;
const GPU_FAILED_KEY = "methane-gpu-failed";
/** Set localStorage["methane-backend"] to "wasm" or "webgpu" to force a backend. */
const FORCE_KEY = "methane-backend";

let worker: Worker | null = null;
let backend: Backend | null = null;
let threads: number | undefined;
let isReady = false;
let starting: Promise<void> | null = null;
let startedAt = 0;
let nextId = 1;
let watchdog: ReturnType<typeof setTimeout> | undefined;
const jobs = new Map<number, Job>();
let waiters: { resolve: () => void; reject: (e: Error) => void }[] = [];

/** Downloads and starts the model without running it. Safe to call repeatedly (e.g. on hover). */
export function preloadModel(): Promise<void> {
  if (isReady) return Promise.resolve();
  return new Promise((resolve, reject) => {
    waiters.push({ resolve, reject });
    void ensureWorker();
  });
}

export function runInWorker(input: Float32Array): Promise<WorkerRun> {
  return new Promise((resolve, reject) => {
    const job: Job = { id: nextId++, input, resolve, reject };
    jobs.set(job.id, job);
    setModelStatus({ pending: jobs.size });
    if (worker) send({ type: "run", id: job.id, input });
    else void ensureWorker(); // start() sends every queued job
    if (isReady) armRunWatchdog();
  });
}

function send(m: ToWorker) {
  worker!.postMessage(m);
}

function ensureWorker(): Promise<void> {
  if (worker) return Promise.resolve();
  starting ??= (async () => {
    startedAt = performance.now();
    setModelStatus({ phase: "downloading", loaded: 0, total: 0, error: undefined });
    start(await chooseBackend());
  })().finally(() => (starting = null));
  return starting;
}

function storage(kind: "localStorage" | "sessionStorage") {
  try {
    return window[kind];
  } catch {
    return undefined; // blocked by privacy settings
  }
}

async function chooseBackend(): Promise<Backend> {
  const forced = storage("localStorage")?.getItem(FORCE_KEY);
  if (forced === "wasm" || forced === "webgpu") return forced;
  if (storage("sessionStorage")?.getItem(GPU_FAILED_KEY)) return "wasm";
  type Gpu = {
    requestAdapter(): Promise<{
      info?: { isFallbackAdapter?: boolean };
      isFallbackAdapter?: boolean;
    } | null>;
  };
  const gpu = (navigator as Navigator & { gpu?: Gpu }).gpu;
  if (!gpu) return "wasm";
  try {
    const adapter = await Promise.race([
      gpu.requestAdapter(),
      new Promise<null>((r) => setTimeout(() => r(null), 3000)),
    ]);
    // A "fallback adapter" is a GPU emulated on the CPU: slower than WASM.
    const emulated = adapter?.info?.isFallbackAdapter ?? adapter?.isFallbackAdapter;
    return adapter && !emulated ? "webgpu" : "wasm";
  } catch {
    return "wasm";
  }
}

function start(b: Backend) {
  backend = b;
  isReady = false;
  let w: Worker;
  try {
    w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "marss2l" });
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
  worker = w;
  // Ignore anything a replaced worker still had in flight.
  w.onmessage = (e: MessageEvent<FromWorker>) => worker === w && onMessage(e.data);
  w.onerror = (e) => {
    if (worker === w) broken(e.message || "The model worker stopped unexpectedly");
  };
  send({
    type: "load",
    backend: b,
    modelUrl: new URL(MODEL_URL, location.origin).href,
    ortPath: new URL("/ort/", location.origin).href,
    cacheName: `methane-model:${MODEL_VERSION}`,
  });
  for (const j of jobs.values()) send({ type: "run", id: j.id, input: j.input });
}

function onMessage(m: FromWorker) {
  switch (m.type) {
    case "progress":
      setModelStatus({
        phase: "downloading",
        loaded: m.loaded,
        total: m.total,
        fromCache: m.fromCache,
      });
      break;
    case "starting":
      setModelStatus({ phase: "starting" });
      if (backend === "webgpu") arm(GPU_START_TIMEOUT_MS, "GPU took too long to start");
      break;
    case "ready":
      clearTimeout(watchdog);
      isReady = true;
      threads = m.threads;
      setModelStatus({
        phase: "ready",
        backend: m.backend,
        threads: m.threads,
        loadMs: performance.now() - startedAt,
      });
      waiters.forEach((x) => x.resolve());
      waiters = [];
      armRunWatchdog();
      break;
    case "load-error":
      broken(m.message);
      break;
    case "result": {
      const job = take(m.id);
      armRunWatchdog();
      job?.resolve({ logits: m.logits, ms: m.ms, backend: backend!, threads });
      break;
    }
    case "run-error":
      // The session may be unusable after a failed run (lost device, aborted WASM): replace it.
      broken(m.message);
      break;
  }
}

function take(id: number): Job | undefined {
  const job = jobs.get(id);
  jobs.delete(id);
  setModelStatus({ pending: jobs.size });
  return job;
}

function arm(ms: number, reason: string) {
  clearTimeout(watchdog);
  watchdog = setTimeout(() => broken(reason), ms);
}

/** Runs are sequential, so the limit restarts with every finished run. */
function armRunWatchdog() {
  clearTimeout(watchdog);
  if (backend === "webgpu" && jobs.size) arm(GPU_RUN_TIMEOUT_MS, "GPU stopped responding");
}

/** GPU trouble: start over on the CPU with the unfinished jobs. CPU trouble: report it. */
function broken(reason: string) {
  stop();
  if (backend === "webgpu") {
    storage("sessionStorage")?.setItem(GPU_FAILED_KEY, "1");
    setModelStatus({ phase: "starting", fallbackReason: reason });
    start("wasm");
  } else fail(reason);
}

function stop() {
  clearTimeout(watchdog);
  worker?.terminate();
  worker = null;
  isReady = false;
}

/** Rejects everything pending; the next request starts a fresh worker. */
function fail(reason: string) {
  stop();
  const failed = [...jobs.values()];
  const waiting = waiters;
  jobs.clear();
  waiters = [];
  setModelStatus({ phase: "error", error: reason, pending: 0 });
  const err = new Error(`Model could not run: ${reason}`);
  failed.forEach((j) => j.reject(err));
  waiting.forEach((w) => w.reject(err));
}
