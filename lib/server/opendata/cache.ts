/**
 * Small disk cache for results of the open-data source, so a location that was analysed once loads
 * quickly again (also after a server restart). Satellite scenes never change once published.
 * Directory: LIVE_CACHE_DIR, default <project>/.cache/live. Safe to delete at any time.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";

const zip = promisify(gzip);
const unzip = promisify(gunzip);
const dir = () =>
  process.env.LIVE_CACHE_DIR ||
  path.join(/* turbopackIgnore: true */ process.cwd(), ".cache", "live");

const inflight = new Map<string, Promise<Uint8Array>>();

export type CacheOpts = {
  /** Entries older than this are fetched again; the old one is still used if that fails. */
  maxAgeMs?: number;
};

/** Returns the cached bytes for `key`, or computes and stores them. Concurrent calls share one run. */
export function cachedBytes(
  key: string,
  compute: () => Promise<Uint8Array>,
  opts: CacheOpts = {},
): Promise<Uint8Array> {
  const running = inflight.get(key);
  if (running) return running;
  const p = run(key, compute, opts).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function run(key: string, compute: () => Promise<Uint8Array>, opts: CacheOpts) {
  const name = createHash("sha256").update(key).digest("hex").slice(0, 40);
  const file = path.join(dir(), name.slice(0, 2), `${name}.gz`);
  let old: Uint8Array | undefined;
  let fresh = false;
  try {
    old = await unzip(await readFile(file));
    fresh = !opts.maxAgeMs || Date.now() - (await stat(file)).mtimeMs < opts.maxAgeMs;
  } catch {
    old = undefined; // missing or damaged: compute it
  }
  if (old && fresh) return old;
  let bytes: Uint8Array;
  try {
    bytes = await compute();
  } catch (e) {
    if (!old) throw e;
    console.warn(`open data: using an older cached result (${(e as Error).message})`);
    return old;
  }
  try {
    await mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`;
    await writeFile(tmp, await zip(bytes));
    await rename(tmp, file); // atomic, so readers never see half a file
  } catch (e) {
    console.warn("open data: could not write the cache", (e as Error).message);
  }
  return bytes;
}

export async function cachedJson<T>(
  key: string,
  compute: () => Promise<T>,
  opts: CacheOpts = {},
): Promise<T> {
  const bytes = await cachedBytes(
    key,
    async () => new TextEncoder().encode(JSON.stringify(await compute())),
    opts,
  );
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}
