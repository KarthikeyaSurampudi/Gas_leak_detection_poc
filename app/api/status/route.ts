import { connection } from "next/server";

import { handle, json } from "@/lib/server/http";
import { activeSource } from "@/lib/server/imagery";

const OPEN_DATA = {
  label: "Open Sentinel-2 archive",
  product: "L1C",
  cloudMask: "SCL",
  attribution: "Contains modified Copernicus Sentinel data",
};
const EARTH_ENGINE = {
  label: "Google Earth Engine",
  product: "L1C",
  cloudMask: "Cloud Score+",
  attribution: "Contains modified Copernicus Sentinel data",
};

/** Which imagery source live analysis uses. Names only: never any configuration values. */
export async function GET() {
  return handle(async () => {
    await connection(); // depends on the server's environment, so never prerender it
    const imagery = activeSource();
    return json(
      {
        imagery,
        ...(imagery === "earth-engine" ? EARTH_ENGINE : OPEN_DATA),
        mbmpMapLayer: imagery === "earth-engine",
      },
      0,
    );
  });
}
