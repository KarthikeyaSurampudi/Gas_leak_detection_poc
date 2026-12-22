/**
 * Wind conventions. `direction` is meteorological: degrees clockwise from north the wind blows FROM.
 * u = eastward, v = northward component (m/s). Downwind bearing = direction + 180°.
 */
export function uvFromSpeedDir(speed: number, directionDeg: number): { u: number; v: number } {
  const r = (directionDeg * Math.PI) / 180;
  return { u: -speed * Math.sin(r), v: -speed * Math.cos(r) };
}

export function speedDirFromUv(u: number, v: number): { speed: number; direction: number } {
  const speed = Math.hypot(u, v);
  const direction = ((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360;
  return { speed, direction };
}

/** Bearing (deg clockwise from north) the plume should extend towards. */
export const downwindBearing = (directionDeg: number) => (directionDeg + 180) % 360;
