/**
 * Earth Engine access (server only). Initialised once per server instance from
 * EE_SERVICE_ACCOUNT_JSON / EE_PROJECT. Pixels are fetched with the REST endpoint
 * `projects/{project}/image:computePixels` because the JS client does not wrap it.
 */
import "server-only";

import ee from "@google/earthengine";

import type { Grid } from "@/lib/geo";

import { readEeConfig } from "./ee-config";

let ready: Promise<void> | null = null;

const project = () => readEeConfig().project;

export function initEE(): Promise<void> {
  if (!ready) {
    ready = new Promise<void>((resolve, reject) => {
      const { key } = readEeConfig(); // a throw here rejects the promise
      ee.data.authenticateViaPrivateKey(
        key,
        () =>
          ee.initialize(
            null,
            null,
            () => resolve(),
            (e: unknown) => reject(e),
            null,
            project(),
          ),
        (e: unknown) => reject(e),
      );
    });
    ready.catch(() => (ready = null));
  }
  return ready;
}

export { ee };

/** Promise wrapper around ComputedObject.evaluate */
export function evaluate<T>(obj: {
  evaluate: (cb: (v: T, err?: string) => void) => void;
}): Promise<T> {
  return new Promise((resolve, reject) =>
    obj.evaluate((v, err) => (err ? reject(new Error(err)) : resolve(v))),
  );
}

/** GeoTIFF bytes of `image` on exactly `grid` (affine + CRS), via the computePixels REST API. */
export async function computePixelsGeoTiff(
  image: unknown,
  grid: Grid,
  bandIds: string[],
): Promise<ArrayBuffer> {
  await initEE();
  const [a, b, c, d, e, f] = grid.transform;
  const body = {
    expression: JSON.parse(ee.Serializer.toCloudApiJSON(image)),
    fileFormat: "GEO_TIFF",
    bandIds,
    grid: {
      dimensions: { width: grid.width, height: grid.height },
      affineTransform: { scaleX: a, shearX: b, translateX: c, shearY: d, scaleY: e, translateY: f },
      crsCode: grid.crs,
    },
  };
  const res = await fetch(
    `https://earthengine.googleapis.com/v1/projects/${project()}/image:computePixels`,
    {
      method: "POST",
      headers: { Authorization: ee.data.getAuthToken(), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) throw new Error(`computePixels ${res.status}: ${(await res.text()).slice(0, 500)}`);
  return res.arrayBuffer();
}

/** XYZ tile URL template for a visualised image. */
export async function mapTileUrl(
  image: { getMapId: (p: object, cb: (m: { urlFormat: string }, err?: string) => void) => void },
  vis: object,
): Promise<string> {
  await initEE();
  return new Promise((resolve, reject) =>
    image.getMapId(vis, (m, err) => (err ? reject(new Error(err)) : resolve(m.urlFormat))),
  );
}
