"use client";

import { useEffect, useState } from "react";

/**
 * Next.js keeps a page you leave mounted but hidden, and runs its effects again when you return.
 * react-map-gl then builds a new map without its controls and markers. Using this as the map's `key`
 * builds the whole map component afresh instead.
 */
export function useRemountKey(): number {
  const [key, setKey] = useState(0);
  useEffect(() => () => setKey((k) => k + 1), []);
  return key;
}
