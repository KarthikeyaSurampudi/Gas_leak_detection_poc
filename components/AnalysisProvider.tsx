"use client";

import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  loadDemoIndex,
  loadDemoRecord,
  loadDemoSite,
  type DemoSiteSummary,
} from "@/lib/client/demo";
import { cloudyRecord, fetchCatalog, listScenes, runLive, type LiveScene } from "@/lib/client/live";
import { computeDetection, DEFAULT_PARAMS, type DetectionParams } from "@/lib/processing/pipeline";
import type { SceneRecord } from "@/lib/processing/record";
import type { CatalogPlume, Detection } from "@/lib/types";

export type Layers = {
  rgb: boolean;
  mbmp: boolean;
  mask: boolean;
  catalog: boolean;
  wind: boolean;
  eeMbmp: boolean;
};
export type Status = {
  phase: "idle" | "loading" | "running" | "done" | "error";
  done: number;
  total: number;
  message?: string;
  errors: string[];
};
export type SiteSel = { lat: number; lon: number; name?: string };

type Ctx = {
  demoIndex: DemoSiteSummary[];
  activeDemo: string | null;
  site: SiteSel;
  setSite: (s: SiteSel) => void;
  from: string;
  to: string;
  setDates: (from: string, to: string) => void;
  maxCloud: number;
  setMaxCloud: (n: number) => void;
  params: DetectionParams;
  setParams: (p: Partial<DetectionParams>) => void;
  labParams: DetectionParams;
  setLabParams: (p: Partial<DetectionParams>) => void;
  applyLabToMonitor: () => void;
  records: SceneRecord[];
  detections: Detection[];
  catalog: CatalogPlume[];
  status: Status;
  selectedId: string | null;
  select: (id: string | null) => void;
  layers: Layers;
  setLayers: (l: Partial<Layers>) => void;
  intervention: string | null;
  setIntervention: (d: string | null) => void;
  loadDemo: (slug: string) => Promise<void>;
  queueMonitorDemo: (slug: string) => void;
  /** Point Monitor at a place and period once it opens (a plume picked in Explore); starts no run. */
  queueMonitorSite: (s: SiteSel, from: string, to: string) => void;
  runLiveAnalysis: () => Promise<void>;
  dismissErrors: () => void;
  cancel: () => void;
};

const AnalysisCtx = createContext<Ctx | null>(null);

export function useAnalysis(): Ctx {
  const c = useContext(AnalysisCtx);
  if (!c) throw new Error("useAnalysis outside AnalysisProvider");
  return c;
}

const DEFAULT_LAYERS: Layers = {
  rgb: true,
  mbmp: false,
  mask: true,
  catalog: true,
  wind: true,
  eeMbmp: false,
};
const byDate = (a: SceneRecord, b: SceneRecord) => a.meta.datetime.localeCompare(b.meta.datetime);

export function AnalysisProvider({ children }: { children: React.ReactNode }) {
  const [demoIndex, setDemoIndex] = useState<DemoSiteSummary[]>([]);
  const [activeDemo, setActiveDemo] = useState<string | null>(null);
  const [site, setSiteState] = useState<SiteSel>({ lat: 15.5637, lon: 45.798524 });
  const [from, setFrom] = useState("2024-01-01");
  const [to, setTo] = useState("2024-12-31");
  const [maxCloud, setMaxCloud] = useState(30);
  const [params, setParamsState] = useState<DetectionParams>(DEFAULT_PARAMS);
  const [labParams, setLabParamsState] = useState<DetectionParams>(DEFAULT_PARAMS);
  const [records, setRecords] = useState<SceneRecord[]>([]);
  const [catalog, setCatalog] = useState<CatalogPlume[]>([]);
  const [status, setStatus] = useState<Status>({ phase: "idle", done: 0, total: 0, errors: [] });
  const [selectedId, select] = useState<string | null>(null);
  const [layers, setLayersState] = useState<Layers>(DEFAULT_LAYERS);
  const [intervention, setIntervention] = useState<string | null>(null);
  const pathname = usePathname();
  const abortRef = useRef<AbortController | null>(null);
  const initialised = useRef(false);
  const monitorDemo = useRef<string | null>(null);
  const monitorSite = useRef<{ site: SiteSel; from: string; to: string } | null>(null);

  const setParams = useCallback(
    (p: Partial<DetectionParams>) => setParamsState((o) => ({ ...o, ...p })),
    [],
  );
  const setLabParams = useCallback(
    (p: Partial<DetectionParams>) => setLabParamsState((o) => ({ ...o, ...p })),
    [],
  );
  const setLayers = useCallback(
    (l: Partial<Layers>) => setLayersState((o) => ({ ...o, ...l })),
    [],
  );
  const applyLabToMonitor = useCallback(() => setParamsState(labParams), [labParams]);
  const setSite = useCallback(
    (s: SiteSel) => {
      setSiteState(s);
      setActiveDemo(null);
      if (s.lat === site.lat && s.lon === site.lon) return;
      // results belong to the previous place: never show them under the new one
      abortRef.current?.abort();
      setRecords([]);
      setCatalog([]);
      select(null);
      setStatus({ phase: "idle", done: 0, total: 0, errors: [] });
    },
    [site.lat, site.lon],
  );
  const setDates = useCallback((f: string, t: string) => {
    setFrom(f);
    setTo(t);
  }, []);

  const openSite = useCallback(
    (s: SiteSel, f: string, t: string) => {
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      setSiteState(s);
      setActiveDemo(null);
      setDates(f, t);
      setRecords([]);
      setCatalog([]);
      select(null);
      setIntervention(null);
      setStatus({ phase: "idle", done: 0, total: 0, errors: [] });
      // Published plumes show on the map and timeline before any run; a run reports catalogue errors.
      fetchCatalog(s, f, t, ac.signal)
        .then((c) => !ac.signal.aborted && setCatalog(c.plumes))
        .catch(() => undefined);
    },
    [setDates],
  );

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    setStatus((s) => ({ ...s, phase: "done", message: "cancelled" }));
  }, []);

  const dismissErrors = useCallback(
    () => setStatus((s) => ({ ...s, phase: s.phase === "error" ? "idle" : s.phase, errors: [] })),
    [],
  );

  const loadDemo = useCallback(async (slug: string) => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setStatus({ phase: "loading", done: 0, total: 0, errors: [], message: "loading demo site" });
    setRecords([]);
    select(null);
    try {
      const s = await loadDemoSite(slug);
      if (ac.signal.aborted) return;
      setActiveDemo(slug);
      setSiteState({ lat: s.lat, lon: s.lon, name: s.title });
      setFrom(s.from);
      setTo(s.to);
      setCatalog(s.catalog);
      setStatus({ phase: "running", done: 0, total: s.scenes.length, errors: [] });
      const out: SceneRecord[] = [];
      let i = 0;
      await Promise.all(
        Array.from({ length: 6 }, async () => {
          while (i < s.scenes.length && !ac.signal.aborted) {
            const meta = s.scenes[i++];
            out.push(await loadDemoRecord(slug, meta));
            setStatus((st) => ({ ...st, done: st.done + 1 }));
          }
        }),
      );
      if (ac.signal.aborted) return;
      setRecords(out.sort(byDate));
      setStatus((st) => ({ ...st, phase: "done" }));
    } catch (e) {
      setStatus({ phase: "error", done: 0, total: 0, errors: [(e as Error).message] });
    }
  }, []);

  const runLiveAnalysis = useCallback(async () => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setActiveDemo(null);
    setRecords([]);
    setCatalog([]);
    select(null);
    setStatus({
      phase: "loading",
      done: 0,
      total: 0,
      errors: [],
      message: "listing Sentinel-2 scenes",
    });
    const s = { lat: site.lat, lon: site.lon };
    fetchCatalog(s, from, to, ac.signal)
      .then((c) => {
        setCatalog(c.plumes);
        if (c.errors.length) setStatus((st) => ({ ...st, errors: [...st.errors, ...c.errors] }));
      })
      .catch((e) =>
        setStatus((st) => ({
          ...st,
          errors: [...st.errors, `catalogue: ${(e as Error).message}`],
        })),
      );
    try {
      const { scenes } = await listScenes(s, from, to, ac.signal);
      const clear = scenes.filter((x) => x.cloudPct <= maxCloud);
      const cloudy = scenes.filter((x) => x.cloudPct > maxCloud).map((x) => cloudyRecord(x, s));
      setRecords(cloudy.sort(byDate));
      setStatus((st) => ({
        ...st,
        phase: "running",
        done: 0,
        total: clear.length,
        message: undefined,
      }));
      await runLive(
        clear,
        scenes as LiveScene[],
        s,
        (rec) => {
          setRecords((rs) =>
            [...rs.filter((r) => r.meta.sceneId !== rec.meta.sceneId), rec].sort(byDate),
          );
          setStatus((st) => ({ ...st, done: st.done + 1 }));
        },
        (sc, err) =>
          setStatus((st) => ({
            ...st,
            done: st.done + 1,
            errors: [...st.errors, `${sc.datetime.slice(0, 10)}: ${err.message}`],
          })),
        { concurrency: 3, signal: ac.signal },
      );
      if (!ac.signal.aborted) setStatus((st) => ({ ...st, phase: "done" }));
    } catch (e) {
      if (!ac.signal.aborted)
        setStatus((st) => ({
          ...st,
          phase: "error",
          errors: [...st.errors, (e as Error).message],
        }));
    }
  }, [site.lat, site.lon, from, to, maxCloud]);

  // Deferred so sliders/toggles stay responsive while all scenes are re-evaluated.
  const deferredParams = useDeferredValue(params);
  const detections = useMemo(
    () => records.map((r) => computeDetection(r, deferredParams).detection),
    [records, deferredParams],
  );

  // ---- initial load from URL (shareable state, T1-8) or first demo site
  useEffect(() => {
    if (initialised.current) return;
    initialised.current = true;
    const u = new URLSearchParams(window.location.search);
    const num = (k: string) => (u.get(k) !== null ? Number(u.get(k)) : undefined);
    const p: Partial<DetectionParams> = {};
    if (u.get("det") === "mbmp" || u.get("det") === "model")
      p.detector = u.get("det") as DetectionParams["detector"];
    for (const [k, key] of [
      ["pt", "probThreshold"],
      ["mt", "mbmpThreshold"],
      ["ma", "minAreaPx"],
      ["sr", "sourceRadiusM"],
      ["wt", "windToleranceDeg"],
    ] as const) {
      const v = num(k);
      if (v !== undefined && Number.isFinite(v)) p[key] = v;
    }
    if (u.get("uw") === "1") p.rejectUpwind = true;
    setParamsState((o) => ({ ...o, ...p }));
    if (u.get("layers")) {
      const on = new Set(u.get("layers")!.split(","));
      setLayersState(
        Object.fromEntries(Object.keys(DEFAULT_LAYERS).map((k) => [k, on.has(k)])) as Layers,
      );
    }
    if (u.get("int")) setIntervention(u.get("int"));
    const sel = u.get("sel");
    loadDemoIndex().then((idx) => {
      setDemoIndex(idx);
      const demo = u.get("demo");
      if (demo && idx.some((d) => d.slug === demo)) loadDemo(demo).then(() => sel && select(sel));
      else if (num("lat") !== undefined && num("lon") !== undefined) {
        setSiteState({ lat: num("lat")!, lon: num("lon")! });
        if (u.get("from") && u.get("to")) setDates(u.get("from")!, u.get("to")!);
      } else if (idx.length) loadDemo(idx[0].slug);
    });
  }, [loadDemo, setDates]);

  // Wait until Monitor is active before loading its demo or site and updating the share URL
  // (a URL update during the navigation would cancel it).
  useEffect(() => {
    if (pathname !== "/") return;
    if (monitorSite.current) {
      const { site: s, from: f, to: t } = monitorSite.current;
      monitorSite.current = null;
      openSite(s, f, t);
      return;
    }
    if (!monitorDemo.current) return;
    const slug = monitorDemo.current;
    monitorDemo.current = null;
    void loadDemo(slug);
  }, [pathname, loadDemo, openSite]);

  // ---- keep the URL in sync
  useEffect(() => {
    if (!initialised.current) return;
    const u = new URLSearchParams();
    if (activeDemo) u.set("demo", activeDemo);
    else {
      u.set("lat", site.lat.toFixed(5));
      u.set("lon", site.lon.toFixed(5));
      u.set("from", from);
      u.set("to", to);
    }
    u.set("det", params.detector);
    u.set("pt", String(params.probThreshold));
    u.set("mt", String(params.mbmpThreshold));
    u.set("ma", String(params.minAreaPx));
    u.set("sr", String(params.sourceRadiusM));
    u.set("wt", String(params.windToleranceDeg));
    if (params.rejectUpwind) u.set("uw", "1");
    u.set(
      "layers",
      Object.entries(layers)
        .filter(([, v]) => v)
        .map(([k]) => k)
        .join(","),
    );
    if (selectedId) u.set("sel", selectedId);
    if (intervention) u.set("int", intervention);
    window.history.replaceState(null, "", `${window.location.pathname}?${u}`);
  }, [pathname, activeDemo, site, from, to, params, layers, selectedId, intervention]);

  const value: Ctx = {
    demoIndex,
    activeDemo,
    site,
    setSite,
    from,
    to,
    setDates,
    maxCloud,
    setMaxCloud,
    params,
    setParams,
    labParams,
    setLabParams,
    applyLabToMonitor,
    records,
    detections,
    catalog,
    status,
    selectedId,
    select,
    layers,
    setLayers,
    intervention,
    setIntervention,
    loadDemo,
    queueMonitorDemo: (slug) => {
      monitorDemo.current = slug;
    },
    queueMonitorSite: (s, f, t) => {
      monitorSite.current = { site: s, from: f, to: t };
    },
    runLiveAnalysis,
    dismissErrors,
    cancel,
  };
  return <AnalysisCtx.Provider value={value}>{children}</AnalysisCtx.Provider>;
}
