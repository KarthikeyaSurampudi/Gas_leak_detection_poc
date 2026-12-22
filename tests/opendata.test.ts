import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { fromArrayBuffer } from "geotiff";
import { afterEach, describe, expect, it, vi } from "vitest";

import { combine, PHASES, runPhases, shiftChannels } from "@/lib/client/phases";
import { gridForSite } from "@/lib/geo";
import { eeConfigured } from "@/lib/server/ee-config";
import { encodeTile, toL2A } from "@/lib/server/opendata";
import { cachedJson } from "@/lib/server/opendata/cache";
import {
  locateTile,
  parseHeader,
  scanSot,
  singleTileCodestream,
  type Jp2Header,
} from "@/lib/server/opendata/jp2";
import { backoffMs, fetchBytes, isRetryable, limiter } from "@/lib/server/opendata/net";
import {
  isClearScl,
  newest,
  overpassKey,
  parseAngles,
  parseGml,
  parseProduct,
  pixelMap,
  radiometricOffset,
  rankTiles,
  sampleBilinear,
  sampleNearest,
  tileFit,
  windowOf,
} from "@/lib/server/opendata/products";

const L1C = "S2B_MSIL1C_20240701T100559_N0510_R022_T31SGR_20240701T121156";

describe("product names", () => {
  it("parses L1C and L2A names of one overpass to the same key", () => {
    const a = parseProduct(L1C)!;
    const b = parseProduct("S2B_MSIL2A_20240701T100559_N0510_R022_T31SGR_20240701T141156.SAFE")!;
    expect(a).toMatchObject({ spacecraft: "S2B", baseline: 510, orbit: 22, tile: "31SGR" });
    expect(overpassKey(a)).toBe(overpassKey(b));
    expect(parseProduct("S2A_OPER_PRD_MSIL1C_old_format")).toBeUndefined();
  });

  it("prefers the newest baseline, then the newest run", () => {
    const p = (baseline: number, generated: string) => ({ baseline, generated });
    expect(newest(p(301, "2"), p(500, "1")).baseline).toBe(500);
    expect(newest(p(500, "2"), p(500, "1")).generated).toBe("2");
  });

  it("applies the L1C offset only from baseline 04.00", () => {
    expect(radiometricOffset(301)).toBe(0);
    expect(radiometricOffset(400)).toBe(-1000);
    expect(radiometricOffset(510)).toBe(-1000);
  });
});

describe("tile choice", () => {
  const grid = gridForSite(5.995059, 31.777889); // EPSG:32631, x ≈ 782580, y ≈ 3520730
  const gr = { tile: "31SGR", epsg: 32631, x: 699960, y: 3600000 };
  const ka = { tile: "32SKA", epsg: 32632, x: 199980, y: 3600000 };
  it("prefers the tile in the site's own UTM zone", () => {
    expect(rankTiles(grid, [ka, gr])[0].tile).toBe("31SGR");
  });
  it("prefers a tile holding the whole window over one in the same zone that does not", () => {
    const cut = { ...gr, tile: "cut", x: 699960 + 83_000 };
    expect(tileFit(grid, cut).margin).toBeLessThan(0);
    expect(tileFit(grid, ka).margin).toBeGreaterThan(0);
    expect(rankTiles(grid, [cut, ka])[0].tile).toBe("32SKA");
  });
});

describe("resampling", () => {
  const grid = {
    crs: "EPSG:32631",
    transform: [10, 0, 500_000, 0, -10, 4_000_000] as [
      number,
      number,
      number,
      number,
      number,
      number,
    ],
    width: 4,
    height: 4,
  };
  /** source raster whose value is a linear function of the map position */
  const source = (epsg: number, x: number, y: number, res: number) => {
    const map = pixelMap(grid, { epsg, x, y, res });
    const w = windowOf(map);
    const data = new Float64Array(w.width * w.height);
    for (let r = 0; r < w.height; r++)
      for (let c = 0; c < w.width; c++)
        data[r * w.width + c] = 5000 + (w.x0 + c + 0.5) * res - 3 * (w.y0 + r + 0.5) * res;
    return { map, w: { ...w, data } };
  };

  it("copies pixels exactly on a coincident 10 m grid and applies the offset", () => {
    const { map, w } = source(32631, 499_900, 4_000_100, 10);
    const out = sampleBilinear(map, w, -1000);
    expect(out[0]).toBe(4000 + 105 - 3 * 105);
    expect(out[5]).toBe(4000 + 115 - 3 * 115);
  });

  it("interpolates 20 m bands bilinearly (exact for a linear field)", () => {
    const { map, w } = source(32631, 499_900, 4_000_100, 20);
    const out = sampleBilinear(map, w);
    for (let r = 0; r < 4; r++)
      for (let c = 0; c < 4; c++)
        expect(out[r * 4 + c]).toBeCloseTo(5000 + 105 + 10 * c - 3 * (105 + 10 * r), 3);
  });

  it("keeps no-data pixels at 0 instead of blending or offsetting them", () => {
    const { map, w } = source(32631, 499_900, 4_000_100, 20);
    w.data.fill(0);
    expect([...sampleBilinear(map, w, -1000)]).toEqual(Array(16).fill(0));
  });

  it("reprojects from a neighbouring UTM zone", () => {
    const g = gridForSite(5.995059, 31.777889);
    const m = pixelMap(g, { epsg: 32632, x: 199_980, y: 3_600_000, res: 10 });
    const w = windowOf(m);
    // ~2 km window, slightly rotated
    expect(w.width).toBeGreaterThan(200);
    expect(w.width).toBeLessThan(225);
    const scl = sampleNearest(m, { ...w, data: new Uint8Array(w.width * w.height).fill(5) });
    expect(scl.every((v) => v === 5)).toBe(true);
  });

  it("treats cloud, shadow, snow, saturation and no data as not clear", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].filter(isClearScl)).toEqual([2, 4, 5, 6, 7]);
  });
});

describe("product metadata", () => {
  it("reads sun and B12 view angles", () => {
    const xml = `<Mean_Sun_Angle>
      <ZENITH_ANGLE unit="deg">19.6258</ZENITH_ANGLE></Mean_Sun_Angle>
      <Mean_Viewing_Incidence_Angle bandId="11"><ZENITH_ANGLE unit="deg">1</ZENITH_ANGLE>
      <Mean_Viewing_Incidence_Angle bandId="12">
      <ZENITH_ANGLE unit="deg">9.98</ZENITH_ANGLE>`;
    expect(parseAngles(xml)).toEqual({ sza: 19.6258, vza: 9.98 });
    expect(parseAngles("<x/>")).toEqual({ sza: undefined, vza: undefined });
  });

  it("turns the GML pixel centre into the tile corner", () => {
    const gml = `srsName="urn:ogc:def:crs:EPSG::32631"><gml:pos>699970 3599990</gml:pos>`;
    expect(parseGml(gml, 20)).toEqual({ epsg: 32631, x: 699960, y: 3600000 });
  });

  it("reads a STAC item and skips unusable ones", () => {
    const item = {
      properties: {
        datetime: "2024-07-01T10:22:11.061000Z",
        "proj:epsg": 32631,
        "view:sun_elevation": 70,
        "s2:product_uri": L1C.replace("L1C", "L2A") + ".SAFE",
      },
      assets: {
        scl: { href: "https://x/SCL.tif", "proj:transform": [20, 0, 699960, 0, -20, 3600000] },
      },
    };
    expect(toL2A(item)).toMatchObject({ sza: 20, tile: "31SGR", scl: { x: 699960, y: 3600000 } });
    expect(toL2A({ ...item, assets: {} })).toBeUndefined();
  });
});

// ------------------------------------------------------------------ JPEG 2000
/** A fake file with the real marker layout: main header, then one tile-part per tile. */
function fakeJp2(sizes: number[], cols: number, tlm: boolean) {
  const rows = sizes.length / cols;
  const b: number[] = [0, 0, 0, 12]; // something before the codestream, as in a JP2 file
  const u16 = (v: number) => b.push(v >> 8, v & 255);
  const u32 = (v: number) => b.push((v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255);
  u16(0xff4f);
  u16(0xff51);
  u16(41);
  u16(0);
  for (const v of [cols * 100 - 30, rows * 100 - 30, 0, 0, 100, 100, 0, 0]) u32(v);
  u16(1);
  b.push(14, 1, 1);
  u16(0xff52);
  u16(4);
  u16(7);
  if (tlm) {
    u16(0xff55);
    u16(4 + 4 * sizes.length);
    b.push(0, 0x40); // no tile index, 32-bit lengths
    sizes.forEach(u32);
  }
  const start = b.length;
  sizes.forEach((n, i) => {
    u16(0xff90);
    u16(10);
    u16(i);
    u32(n);
    b.push(0, 1);
    for (let k = 12; k < n; k++) b.push(i & 127);
  });
  return { bytes: Uint8Array.from(b), start };
}

describe("JPEG 2000 tiles", () => {
  // mostly tiny "no data" tiles with some large ones, like a scene cut by the swath edge
  const sizes = Array.from({ length: 121 }, (_, i) =>
    i % 11 < 5 ? 14 : i % 7 === 0 ? 90_000 : 9_000,
  );

  it("parses the main header, with and without tile lengths", () => {
    const { bytes, start } = fakeJp2(sizes, 11, true);
    const h = parseHeader(bytes.subarray(0, 4096));
    expect(h).toMatchObject({ cols: 11, rows: 11, tileW: 100, width: 1070, dataStart: start });
    expect(h.lengths).toEqual(sizes);
    expect(parseHeader(fakeJp2(sizes, 11, false).bytes).lengths).toBeUndefined();
    expect(() => parseHeader(bytes.subarray(0, 60))).toThrow(/longer than expected/);
    expect(() => parseHeader(new Uint8Array(100))).toThrow(/not a JPEG 2000/);
  });

  it("finds every tile without an index, in few reads", async () => {
    const { bytes, start } = fakeJp2(sizes, 11, false);
    const h = parseHeader(bytes);
    let offset = start;
    let most = 0;
    for (let i = 0; i < sizes.length; i++) {
      let reads = 0;
      const part = await locateTile(h, bytes.length, i, async (a, b) => {
        reads++;
        return bytes.subarray(a, b);
      });
      expect(part).toEqual({ index: i, offset, length: sizes[i] });
      offset += sizes[i];
      most = Math.max(most, reads);
    }
    expect(most).toBeLessThanOrEqual(8);
  });

  it("gives up on a file with a missing tile", async () => {
    const h = { cols: 2, rows: 1, dataStart: 0 } as Jp2Header;
    await expect(locateTile(h, 1000, 1, async (a, b) => new Uint8Array(b - a))).rejects.toThrow(
      /not found/,
    );
  });

  it("re-wraps a tile at its original position", () => {
    const { bytes, start } = fakeJp2(sizes, 11, false);
    const h = parseHeader(bytes);
    const offset = start + sizes.slice(0, 12).reduce((a, b) => a + b, 0);
    const part = { index: 12, offset, length: sizes[12] };
    const out = singleTileCodestream(h, part, bytes.slice(offset, offset + sizes[12]));
    const again = new DataView(out.buffer);
    expect([8, 12, 16, 20].map((o) => again.getUint32(o))).toEqual([200, 200, 100, 100]);
    const at = out.length - 2 - sizes[12];
    expect(scanSot(out, 0, 121)).toEqual([{ index: 0, offset: at, length: sizes[12] }]);
  });
});

describe("tile encoding", () => {
  it("round-trips through the GeoTIFF the browser reads", async () => {
    const grid = gridForSite(45.798524, 15.5637);
    const bands = Array.from({ length: 7 }, (_, b) =>
      Float32Array.from({ length: 40_000 }, (_, i) => b * 1000 + (i % 977) + 0.5),
    );
    const tif = await fromArrayBuffer(new Uint8Array(encodeTile(bands, grid)).buffer);
    const img = await tif.getImage();
    const back = (await img.readRasters()) as unknown as Float32Array[];
    expect(back.length).toBe(7);
    for (let b = 0; b < 7; b++) expect(back[b]).toEqual(bands[b]);
    expect(img.getOrigin().slice(0, 2)).toEqual([grid.transform[2], grid.transform[5]]);
  });
});

describe("grid phases", () => {
  const size = 200;
  const ramp = Float32Array.from({ length: 2 * size * size }, (_, i) => i);

  it("shifts every channel and repeats the far edge", () => {
    const s = shiftChannels(ramp, 1, 1, 2);
    expect(s[0]).toBe(size + 1);
    expect(s[size * size]).toBe(size * size + size + 1);
    expect(s[size * size - 1]).toBe(size * size - 1);
  });

  it("returns each result on the original grid", async () => {
    const one = ramp.slice(0, size * size);
    const input = new Float32Array(16 * size * size);
    input.set(one);
    const seen: number[] = [];
    const out = await runPhases(input, async (x) => {
      seen.push(x[0]);
      return x.slice(0, size * size);
    });
    expect(seen).toEqual(PHASES.map(([dx, dy]) => dx + dy * size));
    const i = 57 * size + 91; // any interior pixel
    for (const p of out) expect(p[i]).toBe(one[i]);
  });

  it("combines by mean or max, and only where the pixel is valid", () => {
    const ps = [Float32Array.of(0.2, 1, 1), Float32Array.of(0.6, 0, 1)];
    const valid = Uint8Array.of(1, 1, 0);
    expect([...combine(ps, "mean", valid)].map((v) => +v.toFixed(3))).toEqual([0.4, 0.5, 0]);
    expect([...combine(ps, "max", valid)].map((v) => +v.toFixed(3))).toEqual([0.6, 1, 0]);
  });
});

describe("network and cache", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("limits concurrency", async () => {
    const run = limiter(3);
    let now = 0;
    let most = 0;
    await Promise.all(
      Array.from({ length: 20 }, () =>
        run(async () => {
          most = Math.max(most, ++now);
          await new Promise((r) => setTimeout(r, 2));
          now--;
        }),
      ),
    );
    expect(most).toBe(3);
  });

  it("backs off and honours Retry-After", () => {
    expect([429, 500, 503, 404, 403].map(isRetryable)).toEqual([true, true, true, false, false]);
    expect(backoffMs(2, null, 0)).toBe(1200);
    expect(backoffMs(0, "2")).toBe(2000);
    expect(backoffMs(0, "900")).toBe(10_000);
  });

  it("retries a 503 but not a 404", async () => {
    const answers = [503, 200];
    const fetch = vi.fn(async () => new Response("ok", { status: answers.shift() }));
    vi.stubGlobal("fetch", fetch);
    expect((await fetchBytes("https://a.test/x")).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(2);
    fetch.mockImplementation(async () => new Response("", { status: 404 }));
    await expect(fetchBytes("https://b.test/x")).rejects.toThrow("b.test answered 404");
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("caches on disk, shares concurrent work and falls back to an old entry", async () => {
    vi.stubEnv("LIVE_CACHE_DIR", mkdtempSync(path.join(tmpdir(), "live-cache-")));
    const compute = vi.fn(async () => ({ n: 1 }));
    await Promise.all([cachedJson("k", compute), cachedJson("k", compute)]);
    expect(await cachedJson("k", compute)).toEqual({ n: 1 });
    expect(compute).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 15));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const down = async () => Promise.reject(new Error("offline"));
    expect(await cachedJson("k", down, { maxAgeMs: 1 })).toEqual({ n: 1 });
    expect(warn).toHaveBeenCalled();
    await expect(cachedJson("other", down)).rejects.toThrow("offline");
  });

  it("uses Earth Engine only with a usable key and a project", () => {
    for (const v of ["", "not json", '{"client_email":"a@b","private_key":"..."}']) {
      vi.stubEnv("EE_SERVICE_ACCOUNT_JSON", v);
      vi.stubEnv("EE_PROJECT", "p");
      expect(eeConfigured()).toBe(false);
    }
  });
});
