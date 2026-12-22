"""Shared helpers for the offline export / parity scripts (not part of the deployed app)."""

from __future__ import annotations

import os
from pathlib import Path

import numpy as np
import pandas as pd
from huggingface_hub import hf_hub_download

REPO_ID = "UNEP-IMEO/MARS-S2L"
MODEL_FOLDER = "trained_models/MARSS2L_20250326"
ROOT = Path(__file__).resolve().parents[2]
CACHE = Path(os.environ.get("MARSS2L_CACHE", ROOT / ".cache" / "marss2l"))

# MARS-S2L tile bands (from the dataset README and plume_detection_model.BANDS_S2L_MODEL_S2)
MODEL_BANDS = ["B02", "B03", "B04", "B08", "B11", "B12"]
TILE = 200  # px, 10 m, local UTM


def hf_file(path: str) -> Path:
    return Path(
        hf_hub_download(repo_id=REPO_ID, repo_type="dataset", filename=path, local_dir=CACHE)
    )


def weights_path() -> Path:
    return hf_file(f"{MODEL_FOLDER}/best_epoch")


def load_torch_model():
    """Load the MARS-S2L U-Net with STRICT key checking (marss2l itself uses strict=False)."""
    from marss2l.mars_sentinel2.plume_detection_model import MODELS, load_weights
    from marss2l.models import UnetOriginal

    cfg = MODELS["MARS-S2L"]
    in_ch = len(cfg["bands"]) * 2 + 2 + 1 + 1  # target+bg bands, wind u/v, cloud, mbmp = 16
    model = UnetOriginal(in_channels=in_ch, out_channels=1, div_factor=1)
    state = load_weights(str(weights_path()), "cpu")
    # The checkpoint carries an unused `out_mlp.*` head (config: classification_head=False).
    # marss2l loads with strict=False, which silently ignores it. We do the same, but assert
    # that this is the ONLY mismatch so nothing else gets dropped silently.
    res = model.load_state_dict(state, strict=False)
    assert not res.missing_keys, f"missing keys: {res.missing_keys}"
    assert all(k.startswith("out_mlp.") for k in res.unexpected_keys), res.unexpected_keys
    model.eval()
    return model, in_ch


def test_items(n: int, seed: int = 0, plumes_fraction: float = 0.5) -> pd.DataFrame:
    """Pick n S2 items from the test split (mix of plume / no-plume) and download them."""
    df = pd.read_csv(hf_file("test.csv"))
    df = df[df["satellite"].str.startswith("S2") & (df["split_name"] == "test_2023")]
    df = df[(df["width"] == TILE) & (df["height"] == TILE)]
    n_pos = int(n * plumes_fraction)
    pos = df[df["isplume"]].sample(n_pos, random_state=seed)
    neg = df[~df["isplume"]].sample(n - n_pos, random_state=seed)
    out = pd.concat([pos, neg]).reset_index(drop=True)
    for _, r in out.iterrows():
        hf_file(r["s2path"])
        hf_file(r["cloudmaskpath"])
    return out


def read_item(row) -> dict:
    """Read one dataset item: returns target (6,H,W), background (6,H,W) uint16 and validmask (H,W)."""
    import rasterio

    with rasterio.open(CACHE / row["s2path"]) as src:
        s2 = src.read()  # uint16, 12 bands: B02,B03,B04,B08,B11,B12, then the same with _bg
        descr = list(src.descriptions)
        transform, crs = src.transform, src.crs
    assert descr == MODEL_BANDS + [b + "_bg" for b in MODEL_BANDS], descr
    with rasterio.open(CACHE / row["cloudmaskpath"]) as src:
        cloud = src.read(1)
    return {
        "target": s2[:6],
        "background": s2[6:],
        "validmask": cloud == 0,  # CloudSEN12 class 0 = clear (background.CLEAR_CLASS)
        "wind": np.array([row["wind_u"], row["wind_v"]], dtype=np.float32),
        "transform": transform,
        "crs": crs,
    }


def marss2l_input_tensor(item: dict) -> np.ndarray:
    """Reference preprocessing: marss2l's own MARSS2LModel.tensor_to_predict (corregister off,
    because the dataset background is already on the target grid). Returns (16, H, W) float32."""
    from georeader.geotensor import GeoTensor
    from marss2l.mars_sentinel2.plume_detection_model import MARSS2LModel

    gt = lambda a: GeoTensor(a, transform=item["transform"], crs=item["crs"], fill_value_default=0)
    # Bypass __init__ (which loads weights); tensor_to_predict only needs these attributes.
    m = MARSS2LModel.__new__(MARSS2LModel)
    m.bands, m.multipass, m.wind, m.norm_wind = MODEL_BANDS, True, True, True
    m.cloud_mask, m.cat_mbmp, m.norm_data, m.corregister = True, True, False, False
    return m.tensor_to_predict(
        gt(item["target"]), gt(item["background"]), item["wind"], gt(item["validmask"])
    ).astype(np.float32)
