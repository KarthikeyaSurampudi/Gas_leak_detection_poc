"""Offline: tabulate marss2l's MBMP-ratio -> ΔXCH4 retrieval so it can be used from TypeScript.

marss2l converts the MBMP ratio (ratio_IL, ~1 = no methane, <1 = methane) to ΔXCH4 [ppb] with
`TransmittanceCH4InterpolationFromDict().deltach4_from_ratio_transmittance(satellite, sza, vza, ratio)`
which chains several scipy cubic interpolators over a radiative-transfer LUT that depends on the
air-mass factor AMF = 1/cos(SZA) + 1/cos(VZA). Re-implementing scipy's cubic splines in TS is
error-prone, so we evaluate the exact marss2l function on a dense (AMF x ratio) grid and the app
does bilinear interpolation (lib/processing/retrievalLut.json). Max interpolation error is
measured and printed below and stored in the JSON.

Usage:  python scripts/python/export_retrieval_lut.py
"""

from __future__ import annotations

import json

import numpy as np
from marss2l.mars_sentinel2.transmittance_to_ch4 import (
    MAX_MBMP_VALUE,
    MIN_MBMP_VALUE,
    TransmittanceCH4InterpolationFromDict,
)

from common import ROOT

SATS = ["S2A", "S2B", "S2C"]
AMF_STEP = 0.05
# Non-uniform ratio grid: fine where real plumes live (0.85-1.08), coarse below (steep, extrapolated
# region; IME later clips ΔXCH4 to [-600, 100000] ppb anyway).
RATIO_FINE_FROM, RATIO_FINE_STEP, RATIO_COARSE_STEP = 0.85, 0.001, 0.005


def amf(sza: float, vza: float) -> float:
    return 1 / np.cos(np.radians(vza)) + 1 / np.cos(np.radians(sza))


def main() -> None:
    tr = TransmittanceCH4InterpolationFromDict()
    amf_min, amf_max = float(tr.amf_arr.min()), float(tr.amf_arr_max)
    amfs = np.round(np.arange(amf_min, amf_max + 1e-9, AMF_STEP), 6)
    if amfs[-1] < amf_max:
        amfs = np.append(amfs, amf_max)
    ratios = np.unique(np.round(np.concatenate([
        np.arange(MIN_MBMP_VALUE, RATIO_FINE_FROM, RATIO_COARSE_STEP),
        np.arange(RATIO_FINE_FROM, MAX_MBMP_VALUE + 1e-9, RATIO_FINE_STEP),
        [MAX_MBMP_VALUE]]), 6))

    def exact(sat: str, a: float, r: np.ndarray) -> np.ndarray:
        # deltach4_from_ratio_transmittance takes sza/vza; pass vza=0 and solve sza for target AMF.
        sza = float(np.degrees(np.arccos(1 / (a - 1))))
        return np.asarray(
            tr.deltach4_from_ratio_transmittance(satellite=sat, sza=sza, vza=0.0, ratio_il=r)
        )

    out = {
        "description": "ΔXCH4 [ppb] = f(AMF, MBMP ratio) tabulated from marss2l "
        "TransmittanceCH4InterpolationFromDict.deltach4_from_ratio_transmittance "
        "(clip_values_retrieval=True, allow_negative_ch4=True). Bilinear interpolation. "
        "Ratio is clipped to [ratio[0], ratio[-1]] and AMF to [amf[0], amf[-1]] before lookup. Values in ppb rounded to 0.1.",
        "source": "marss2l/mars_sentinel2/integrated_transmittances.json (LGPL-3.0 code, UNEP-IMEO)",
        "amf": amfs.tolist(),
        "ratio": ratios.tolist(),
        "table": {},
        "checks": [],
    }
    for sat in SATS:
        grid = np.stack([exact(sat, a, ratios) for a in amfs])  # (nAmf, nRatio)
        out["table"][sat] = np.round(grid, 1).tolist()

    # Measure bilinear interpolation error at random points and keep some as TS test vectors.
    rng = np.random.default_rng(0)
    worst = 0.0
    for sat in SATS:
        g = np.array(out["table"][sat])
        for _ in range(300):
            sza, vza = rng.uniform(10, 70), rng.uniform(0, 12)
            r = rng.uniform(0.85, 1.05)
            a = min(max(amf(sza, vza), amfs[0]), amfs[-1])
            ex = float(exact(sat, a, np.array([r]))[0])
            ia = np.clip(np.searchsorted(amfs, a) - 1, 0, len(amfs) - 2)
            ta = (a - amfs[ia]) / (amfs[ia + 1] - amfs[ia])
            ir = int(np.clip(np.searchsorted(ratios, r) - 1, 0, len(ratios) - 2))
            tr_ = (r - ratios[ir]) / (ratios[ir + 1] - ratios[ir])
            v = (1 - ta) * ((1 - tr_) * g[ia, ir] + tr_ * g[ia, ir + 1]) + ta * (
                (1 - tr_) * g[ia + 1, ir] + tr_ * g[ia + 1, ir + 1]
            )
            # Compare after the IME clip of marss2l (obtain_flux_rate clips to [-600, 100000] ppb)
            worst = max(worst, abs(np.clip(v, -600, 1e5) - np.clip(ex, -600, 1e5)))
            if len(out["checks"]) < 30:
                out["checks"].append({"sat": sat, "sza": sza, "vza": vza, "ratio": r, "ppb": ex})
    out["maxInterpErrorPpbAfterImeClip"] = worst
    path = ROOT / "lib" / "processing" / "retrievalLut.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, separators=(",", ":")))
    print(f"wrote {path} ({path.stat().st_size/1e3:.0f} kB); grid {len(amfs)}x{len(ratios)}; "
          f"max bilinear error {worst:.3f} ppb")
    print("example: S2A sza=30 vza=5 ratio=0.95 ->",
          float(exact("S2A", amf(30, 5), np.array([0.95]))[0]), "ppb")


if __name__ == "__main__":
    main()
