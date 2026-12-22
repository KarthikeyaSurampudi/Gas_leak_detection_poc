/**
 * Web Worker that owns the ONNX session, so neither the download, the compilation nor the inference
 * blocks the page. One backend per worker: when the GPU misbehaves, client.ts terminates this worker
 * and starts another one on the CPU (the only way out of a hung or lost device).
 */
import type * as OrtTypes from "onnxruntime-web";

import { decodeRasters } from "@/lib/processing/record";
import {
  compareWithStored,
  decodeInputs,
  GPU_TOLERANCE,
  SELF_TEST,
  SELF_TEST_SCENE,
} from "./inputs";
import { probabilityFromLogits } from "./postprocess";
import { buildModelInput, IN_CHANNELS, TILE } from "./preprocess";
import type { FromWorker, ToWorker } from "./protocol";

type Ort = typeof OrtTypes;
type Session = { ort: Ort; session: OrtTypes.InferenceSession };

const post = (m: FromWorker, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(m, transfer);
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

let ready: Promise<Session> | null = null;
// onnxruntime-web rejects overlapping run() calls ("Session already started", "Session mismatch"), so
// every run is chained on the previous one.
let queue: Promise<unknown> = Promise.resolve();

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === "load") {
    ready = load(msg);
    ready.catch((err) => post({ type: "load-error", message: message(err) }));
    return;
  }
  queue = queue.then(async () => {
    try {
      if (!ready) throw new Error("The model is not loaded");
      const session = await ready;
      const t0 = performance.now(); // after loading: this is the time of the network alone
      const logits = await run(session, msg.input);
      post({ type: "result", id: msg.id, logits, ms: performance.now() - t0 }, [logits.buffer]);
    } catch (err) {
      post({ type: "run-error", id: msg.id, message: message(err) });
    }
  });
};

async function load(msg: Extract<ToWorker, { type: "load" }>): Promise<Session> {
  // Start the runtime import while the model downloads.
  const ortPromise: Promise<Ort> =
    msg.backend === "webgpu" ? import("onnxruntime-web/webgpu") : import("onnxruntime-web/wasm");
  ortPromise.catch(() => {}); // reported by the await below
  const model = await fetchModel(msg.modelUrl, msg.cacheName);
  post({ type: "starting" });
  const ort = await ortPromise;
  ort.env.wasm.wasmPaths = msg.ortPath;
  // Threads need SharedArrayBuffer, i.e. a cross-origin isolated page (see next.config.ts).
  const threads = self.crossOriginIsolated
    ? Math.min(8, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2)))
    : 1;
  ort.env.wasm.numThreads = threads;

  let session: OrtTypes.InferenceSession;
  try {
    session = await ort.InferenceSession.create(model, {
      executionProviders: [msg.backend],
      graphOptimizationLevel: "all",
      logSeverityLevel: 3, // errors only; WebGPU otherwise logs harmless warnings as console errors
    });
  } catch (err) {
    // In case the stored copy is what is broken, download it again next time.
    await modelCache(msg.cacheName).then((c) => c?.delete(msg.modelUrl));
    throw err;
  }
  const s = { ort, session };
  if (msg.backend === "webgpu") await selfTest(s);
  post({
    type: "ready",
    backend: msg.backend,
    threads: msg.backend === "wasm" ? threads : undefined,
  });
  return s;
}

async function run(
  { ort, session }: Session,
  input: Float32Array,
): Promise<Float32Array<ArrayBuffer>> {
  const tensor = new ort.Tensor("float32", input, [1, IN_CHANNELS, TILE, TILE]);
  const out = await session.run({ input: tensor });
  const logits = Float32Array.from((await out.logits.getData()) as Float32Array);
  tensor.dispose();
  out.logits.dispose();
  if (logits.length !== TILE * TILE) throw new Error("Unexpected model output size");
  if (!logits.every(Number.isFinite)) throw new Error("The model returned invalid numbers");
  return logits;
}

/** Some GPUs create a session happily and then compute nonsense; compare with a known result. */
async function selfTest(s: Session) {
  const [a, b] = await Promise.all(
    ["inputs", "scenes"].map(async (kind) => {
      const res = await fetch(`${SELF_TEST}/${kind}/${SELF_TEST_SCENE}.bin`);
      if (!res.ok) throw new Error(`GPU self-test data: ${res.status}`);
      return gunzip(await res.arrayBuffer());
    }),
  );
  const inputs = decodeInputs(a);
  const logits = await run(s, buildModelInput(inputs));
  const { maxDiff } = compareWithStored(
    probabilityFromLogits(logits, inputs.validmask),
    decodeRasters(b).rasters.prob,
  );
  if (!(maxDiff <= GPU_TOLERANCE)) {
    throw new Error(`GPU self-test failed (off by ${maxDiff.toFixed(3)})`);
  }
}

async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const b = new Uint8Array(buf, 0, 2);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  return new Response(
    new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip")),
  ).arrayBuffer();
}

/** Cache Storage only exists on https:// and localhost; elsewhere the HTTP cache has to do. */
async function modelCache(name: string): Promise<Cache | undefined> {
  try {
    return await caches.open(name);
  } catch {
    return undefined;
  }
}

async function fetchModel(url: string, cacheName: string): Promise<Uint8Array> {
  const cache = await modelCache(cacheName);
  const stored = await cache?.match(url).catch(() => undefined);
  if (stored) {
    const bytes = new Uint8Array(await stored.arrayBuffer());
    post({ type: "progress", loaded: bytes.length, total: bytes.length, fromCache: true });
    return bytes;
  }

  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Model download failed (${res.status})`);
  const total = Number(res.headers.get("Content-Length")) || 0;
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  let last = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    if (performance.now() - last > 80) {
      last = performance.now();
      post({ type: "progress", loaded, total, fromCache: false });
    }
  }
  post({ type: "progress", loaded, total: loaded, fromCache: false });
  const bytes = new Uint8Array(loaded);
  let o = 0;
  for (const c of chunks) {
    bytes.set(c, o);
    o += c.length;
  }
  if (cache) {
    // Not awaited: storing 54 MB must not delay the first run, and a full disk is not an error.
    cache.put(url, new Response(bytes)).catch(() => {});
    void removeOldModels(cacheName);
  }
  return bytes;
}

async function removeOldModels(current: string) {
  const prefix = current.slice(0, current.indexOf(":") + 1);
  for (const name of await caches.keys().catch(() => [])) {
    if (name.startsWith(prefix) && name !== current) await caches.delete(name).catch(() => false);
  }
}
