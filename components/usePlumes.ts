"use client";

import { useCallback, useEffect, useState } from "react";

import { mergeRows, parseSnapshot, type PlumeTable } from "@/lib/explore/plumes";
import type { PlumeRow } from "@/lib/explore/upstream";

export type Refresh =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "done"; added: number; errors: string[] }
  | { kind: "error" };

/** The bundled plume snapshot, plus (on request) the plumes published since it was made. */
export function usePlumes() {
  const [table, setTable] = useState<PlumeTable | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshState, setRefresh] = useState<Refresh>({ kind: "idle" });

  const load = useCallback(async () => {
    try {
      const res = await fetch("/explore/plumes.json");
      if (!res.ok) throw new Error(`the server answered ${res.status}`);
      setTable(parseSnapshot(await res.json()));
      setError(null);
    } catch (e) {
      console.warn("plume snapshot:", e);
      setError("The plume catalogue could not be loaded.");
    }
  }, []);
  useEffect(() => {
    void (async () => load())();
  }, [load]);

  const refresh = useCallback(async () => {
    if (!table) return;
    setRefresh({ kind: "loading" });
    try {
      const res = await fetch(`/api/plumes?${new URLSearchParams({ since: table.retrieved })}`);
      if (!res.ok) throw new Error(`${res.status}`);
      const { rows, errors } = (await res.json()) as { rows: PlumeRow[]; errors: string[] };
      const merged = mergeRows(table, rows);
      setTable(merged.table);
      setRefresh({ kind: "done", added: merged.added, errors });
    } catch {
      setRefresh({ kind: "error" });
    }
  }, [table]);

  return { table, error, load, refresh, refreshState };
}
