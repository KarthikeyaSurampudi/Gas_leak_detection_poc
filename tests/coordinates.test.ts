import { describe, expect, it } from "vitest";

import { parseCoordinates } from "@/lib/coordinates";

describe("parseCoordinates", () => {
  it.each([
    ["31.7779, 5.9951", 31.7779, 5.9951],
    ["31.7779 5.9951", 31.7779, 5.9951],
    ["-33.9;18.4", -33.9, 18.4],
    ["31.7779N 5.9951E", 31.7779, 5.9951],
    ["5.9951E, 31.7779N", 31.7779, 5.9951],
    ["33.9S 18.4W", -33.9, -18.4],
    [`31°46'40.4"N 5°59'42.2"E`, 31 + 46 / 60 + 40.4 / 3600, 5 + 59 / 60 + 42.2 / 3600],
  ])("parses %s", (text, lat, lon) => {
    const r = parseCoordinates(text);
    expect(r).not.toBeNull();
    expect(r!.lat).toBeCloseTo(lat, 6);
    expect(r!.lon).toBeCloseTo(lon, 6);
  });

  it.each([
    "Hassi Messaoud",
    "Permian Basin, Texas",
    "95, 10",
    "10, 190",
    "1 2 3",
    "12",
    "",
    "31N 5N",
  ])("rejects %s", (text) => expect(parseCoordinates(text)).toBeNull());
});
