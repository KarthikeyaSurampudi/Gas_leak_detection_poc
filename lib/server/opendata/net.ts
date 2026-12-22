/**
 * Polite HTTP for the public archives: bounded concurrency per host, timeouts, and a few retries on
 * network errors / 429 / 5xx. No credentials and no personal details are ever sent.
 */
const USER_AGENT = "methane-plume-poc/0.1 (research demo)";
const MAX_PER_HOST = 24;
const ATTEMPTS = 4;

export class UpstreamError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** Runs at most `max` tasks at once, the rest wait in order. */
export function limiter(max: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= max) await new Promise<void>((r) => queue.push(r));
    else active++;
    try {
      return await fn();
    } finally {
      const next = queue.shift();
      // the slot passes straight to the next waiter, so `active` only drops when nobody waits
      if (next) next();
      else active--;
    }
  };
}

export const isRetryable = (status: number) => status === 429 || status >= 500;

/** Backoff in ms: Retry-After (seconds, capped at 10 s) when given, else 300 ms · 2^attempt + jitter. */
export function backoffMs(attempt: number, retryAfter: string | null, rand = Math.random()) {
  const s = retryAfter === null ? NaN : Number(retryAfter);
  if (Number.isFinite(s) && s >= 0) return Math.min(s, 10) * 1000;
  return 300 * 2 ** attempt + rand * 200;
}

const hosts = new Map<string, ReturnType<typeof limiter>>();

export type FetchOpts = { timeoutMs?: number; headers?: Record<string, string>; body?: string };

/** Fetches a whole body. The slot and the timeout cover the download, not just the headers. */
export async function fetchBytes(
  url: string,
  opts: FetchOpts = {},
): Promise<{ bytes: Uint8Array; headers: Headers; status: number }> {
  const host = new URL(url).host;
  let limit = hosts.get(host);
  if (!limit) hosts.set(host, (limit = limiter(MAX_PER_HOST)));
  let last = new UpstreamError(`${host}: no response`);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    let retryAfter: string | null = null;
    try {
      return await limit(async () => {
        const res = await fetch(url, {
          method: opts.body === undefined ? "GET" : "POST",
          body: opts.body,
          headers: { "User-Agent": USER_AGENT, ...opts.headers },
          signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
          cache: "no-store",
        });
        if (!res.ok) {
          retryAfter = res.headers.get("retry-after");
          await res.body?.cancel();
          throw new UpstreamError(`${host} answered ${res.status}`, res.status);
        }
        return {
          bytes: new Uint8Array(await res.arrayBuffer()),
          headers: res.headers,
          status: res.status,
        };
      });
    } catch (e) {
      if (e instanceof UpstreamError) {
        last = e;
        if (!isRetryable(e.status ?? 500)) throw e;
      } else {
        const name = (e as Error).name;
        last = new UpstreamError(
          name === "TimeoutError" ? `${host} timed out` : `${host} could not be reached`,
        );
      }
      if (attempt < ATTEMPTS - 1)
        await new Promise((r) => setTimeout(r, backoffMs(attempt, retryAfter)));
    }
  }
  throw last;
}

export async function fetchJson<T>(url: string, opts: FetchOpts = {}): Promise<T> {
  const { bytes } = await fetchBytes(url, {
    ...opts,
    headers: {
      Accept: "application/json",
      ...(opts.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...opts.headers,
    },
  });
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

/** Bytes [start, end) of a remote file, plus its total size when the server reports it. */
export async function fetchRange(
  url: string,
  start: number,
  end: number,
): Promise<{ bytes: Uint8Array; size?: number }> {
  const r = await fetchBytes(url, { headers: { Range: `bytes=${start}-${end - 1}` } });
  if (r.status !== 206) throw new UpstreamError(`${new URL(url).host} ignored a range request`);
  const total = Number(r.headers.get("content-range")?.split("/")[1]);
  return { bytes: r.bytes, size: Number.isFinite(total) ? total : undefined };
}
