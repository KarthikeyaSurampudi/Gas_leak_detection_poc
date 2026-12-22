/**
 * Parse a typed coordinate pair so that pasting coordinates never needs a geocoding request.
 * Accepts (latitude first unless hemisphere letters say otherwise):
 *   "31.7779, 5.9951"   "31.7779 5.9951"   "31.7779N 5.9951E"   "5.9951E, 31.7779N"
 *   "31°46'40.4\"N 5°59'42.2\"E"   "-33.9, 18.4"
 * Returns null if the text is not a coordinate pair (e.g. a place name).
 */
export function parseCoordinates(text: string): { lat: number; lon: number } | null {
  const s = text.trim().replace(/[′’']/g, "'").replace(/[″”"]/g, '"').replace(/[,;]/g, " ");
  const part =
    /([+-]?\d+(?:\.\d+)?)\s*(?:°|º|d|\s)?\s*(?:(\d+(?:\.\d+)?)\s*')?\s*(?:(\d+(?:\.\d+)?)\s*")?\s*([NSEWnsew])?/y;
  const parts: { value: number; hemi?: string }[] = [];
  let i = 0;
  while (i < s.length) {
    while (s[i] === " ") i++;
    if (i >= s.length) break;
    part.lastIndex = i;
    const m = part.exec(s);
    if (!m || m[0].trim() === "") return null;
    const deg = Number(m[1]);
    const min = m[2] ? Number(m[2]) : 0;
    const sec = m[3] ? Number(m[3]) : 0;
    if (min >= 60 || sec >= 60) return null;
    const sign = deg < 0 || m[1].startsWith("-") ? -1 : 1;
    let value = sign * (Math.abs(deg) + min / 60 + sec / 3600);
    const hemi = m[4]?.toUpperCase();
    if (hemi === "S" || hemi === "W") value = -Math.abs(value);
    parts.push({ value, hemi });
    i = part.lastIndex;
    if (parts.length > 2) return null;
  }
  if (parts.length !== 2) return null;
  let [a, b] = parts;
  const isLon = (p: { hemi?: string }) => p.hemi === "E" || p.hemi === "W";
  const isLat = (p: { hemi?: string }) => p.hemi === "N" || p.hemi === "S";
  if (isLon(a) || isLat(b)) [a, b] = [b, a];
  if ((a.hemi && !isLat(a)) || (b.hemi && !isLon(b))) return null;
  const lat = a.value;
  const lon = b.value;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}
