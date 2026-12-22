/**
 * Writes public/explore/plumes.json, the base layer of the Explore page, from the public Carbon
 * Mapper and NASA EMIT catalogues. No credentials needed. Usage: pnpm fetch-plumes
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { encodeSnapshot, parseSnapshot } from "@/lib/explore/plumes";
import { fetchCarbonMapperRows, fetchEmitRows } from "@/lib/explore/upstream";

async function main() {
  const retrieved = new Date().toISOString();
  // one after the other: both services ask bulk users to go easy on them
  const carbonMapper = await fetchCarbonMapperRows();
  const emit = await fetchEmitRows();
  if (carbonMapper.length < 10_000 || emit.length < 1_000)
    throw new Error(
      `suspiciously few plumes (Carbon Mapper ${carbonMapper.length}, EMIT ${emit.length}); snapshot not written`,
    );
  const snapshot = encodeSnapshot([...carbonMapper, ...emit], retrieved);
  parseSnapshot(snapshot);
  const file = path.resolve(__dirname, "../public/explore/plumes.json");
  mkdirSync(path.dirname(file), { recursive: true });
  const text = JSON.stringify(snapshot);
  writeFileSync(file, text);
  console.log(
    `${snapshot.counts.carbonMapper} Carbon Mapper + ${snapshot.counts.emit} EMIT plumes, ` +
      `${snapshot.rate.filter((r) => r < 0).length} without a rate, ${(text.length / 1e6).toFixed(2)} MB → ${file}`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
