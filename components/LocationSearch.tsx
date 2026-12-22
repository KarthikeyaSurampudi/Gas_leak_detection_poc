"use client";

import { Loader2, MapPin, Search, X } from "lucide-react";
import { useId, useRef, useState } from "react";

import { parseCoordinates } from "@/lib/coordinates";
import type { Place } from "@/lib/types";

type State =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "results"; places: Place[] }
  | { kind: "error"; message: string };

/**
 * Search by place name or paste coordinates. Coordinates are parsed locally; names go to
 * /api/geocode (OpenStreetMap Nominatim) on submit only. Its usage policy forbids
 * search-as-you-type, so there is deliberately no autocomplete.
 */
export function LocationSearch({
  onPick,
}: {
  onPick: (site: { lat: number; lon: number; name?: string }) => void;
}) {
  const [q, setQ] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });
  const abortRef = useRef<AbortController | null>(null);
  const listId = useId();

  const reset = () => {
    abortRef.current?.abort();
    setState({ kind: "idle" });
  };

  const submit = async () => {
    const text = q.trim();
    if (!text) return;
    const coords = parseCoordinates(text);
    if (coords) {
      reset();
      onPick(coords);
      return;
    }
    if (text.length < 2) return;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setState({ kind: "loading" });
    try {
      const res = await fetch(`/api/geocode?${new URLSearchParams({ q: text })}`, {
        signal: ac.signal,
      });
      const body = (await res.json().catch(() => ({}))) as { places?: Place[]; error?: string };
      if (!res.ok) throw new Error(body.error ?? `search failed (${res.status})`);
      setState({ kind: "results", places: body.places ?? [] });
    } catch (e) {
      if (ac.signal.aborted) return;
      setState({ kind: "error", message: (e as Error).message });
    }
  };

  const pick = (p: Place) => {
    setState({ kind: "idle" });
    setQ(p.name);
    onPick({ lat: p.lat, lon: p.lon, name: p.name });
  };

  return (
    <div className="settings-group location-search">
      <label htmlFor={`${listId}-input`} className="field-label">
        Search location
      </label>
      <form
        className="search-field"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Search size={14} aria-hidden className="search-icon" />
        <input
          id={`${listId}-input`}
          type="search"
          placeholder="Place name or lat, lon"
          autoComplete="off"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") reset();
          }}
          aria-controls={state.kind === "results" ? listId : undefined}
        />
        {q && (
          <button
            type="button"
            className="search-clear"
            aria-label="Clear search"
            onClick={() => {
              setQ("");
              reset();
            }}
          >
            <X size={13} aria-hidden />
          </button>
        )}
        <button
          type="submit"
          className="button search-submit"
          disabled={state.kind === "loading" || !q.trim()}
        >
          {state.kind === "loading" ? <Loader2 size={14} aria-hidden className="spin" /> : "Search"}
        </button>
      </form>

      <div aria-live="polite">
        {state.kind === "error" && <p className="search-message error">{state.message}</p>}
        {state.kind === "results" && state.places.length === 0 && (
          <p className="search-message">No places found. Try a nearby town or region.</p>
        )}
      </div>

      {state.kind === "results" && state.places.length > 0 && (
        <div className="search-results">
          <ul id={listId} aria-label="Search results">
            {state.places.map((p, i) => (
              <li key={`${p.lat},${p.lon},${i}`}>
                <button type="button" title={p.displayName} onClick={() => pick(p)}>
                  <MapPin size={13} aria-hidden />
                  <span>
                    <strong>{p.name}</strong>
                    <small>{p.displayName}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="search-attribution">
            Search ©{" "}
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
              OpenStreetMap contributors
            </a>
          </p>
        </div>
      )}
      <p className="settings-note">
        Then click the map to place the analysis point on the exact facility.
      </p>
    </div>
  );
}
