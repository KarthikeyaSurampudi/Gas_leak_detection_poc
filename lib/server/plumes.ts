import { fetchCarbonMapperRows, fetchEmitRows, type PlumeRow } from "@/lib/explore/upstream";

/** Give up well before the browser user does; the Explore page works without an answer. */
const TIMEOUT_MS = 25_000;

/** Plumes published since `since`; a failing source is reported in `errors`, not thrown. */
export async function plumesSince(since: string): Promise<{ rows: PlumeRow[]; errors: string[] }> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const results = await Promise.allSettled([
    fetchCarbonMapperRows({ since, signal }),
    fetchEmitRows({ since, signal }),
  ]);
  const rows: PlumeRow[] = [];
  const errors: string[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") rows.push(...r.value);
    else {
      const name = i === 0 ? "Carbon Mapper" : "NASA EMIT";
      console.error(`plume refresh, ${name}:`, r.reason);
      errors.push(
        (r.reason as Error).name === "TimeoutError"
          ? `${name} did not answer in time`
          : `${name} could not be reached`,
      );
    }
  });
  return { rows, errors };
}
