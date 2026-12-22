"""Offline parity test: PyTorch (marss2l) vs ONNX Runtime on real MARS-S2L test tiles.

- Preprocessing uses marss2l's own MARSS2LModel.tensor_to_predict (the reference).
- Asserts max |p_torch - p_onnx| < 1e-4 on per-pixel probabilities for >= 20 tiles.
- Writes 3 JSON fixtures to tests/fixtures/ for the TypeScript parity test (raw inputs +
  expected MBMP channel + expected probabilities), arrays as base64 little-endian binaries.

Usage:  python scripts/python/parity_test.py [--n 24]
"""

from __future__ import annotations

import argparse
import base64
import json

import numpy as np
import onnxruntime as ort
import torch

from common import ROOT, load_torch_model, marss2l_input_tensor, read_item, test_items

TOL = 1e-4


def b64(a: np.ndarray) -> str:
    return base64.b64encode(np.ascontiguousarray(a).astype(a.dtype.newbyteorder("<")).tobytes()).decode()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=24)
    ap.add_argument("--onnx", default=str(ROOT / "public" / "models" / "marss2l.onnx"))
    args = ap.parse_args()

    model, _ = load_torch_model()
    sess = ort.InferenceSession(args.onnx, providers=["CPUExecutionProvider"])
    items = test_items(args.n)

    worst_p, worst_logit, rows = 0.0, 0.0, []
    for i, row in items.iterrows():
        item = read_item(row)
        x = marss2l_input_tensor(item)[None]  # (1,16,200,200)
        with torch.no_grad():
            logit_t = model({"y_context_ls0_0": torch.from_numpy(x)}).numpy()[0]
        logit_o = sess.run(None, {"input": x})[0][0]
        # marss2l: probs = sigmoid(logits) * validmask
        vm = item["validmask"].astype(np.float32)
        p_t = 1 / (1 + np.exp(-logit_t)) * vm
        p_o = 1 / (1 + np.exp(-logit_o)) * vm
        dp = float(np.abs(p_t - p_o).max())
        dl = float(np.abs(logit_t - logit_o).max())
        worst_p, worst_logit = max(worst_p, dp), max(worst_logit, dl)
        npos = int((p_t > 0.5).sum())
        rows.append((row["location_name"], bool(row["isplume"]), npos, dp, dl, x, p_t, item, row))
        print(f"[{i:02d}] {row['location_name']:>12} plume={row['isplume']!s:5} "
              f"px>0.5={npos:5d}  max|dp|={dp:.2e}  max|dlogit|={dl:.2e}")

    print(f"\nWORST over {len(rows)} tiles: prob {worst_p:.2e}, logits {worst_logit:.2e} (tol {TOL})")
    assert worst_p < TOL, f"Parity FAILED: {worst_p} >= {TOL}"
    print("PARITY OK")

    # Fixtures: 2 tiles with confident plumes + 1 negative
    pos = sorted([r for r in rows if r[1]], key=lambda r: -r[2])[:2]
    neg = [r for r in rows if not r[1]][:1]
    out_dir = ROOT / "tests" / "fixtures"
    out_dir.mkdir(parents=True, exist_ok=True)
    for k, (loc, isplume, npos, _, _, x, p_t, item, row) in enumerate(pos + neg):
        fx = {
            "description": f"MARS-S2L test tile {row['id_loc_image']} ({loc}), isplume={isplume}",
            "shape": [200, 200],
            "bands": ["B02", "B03", "B04", "B08", "B11", "B12"],
            "target_u16_b64": b64(item["target"].astype(np.uint16)),
            "background_u16_b64": b64(item["background"].astype(np.uint16)),
            "validmask_u8_b64": b64(item["validmask"].astype(np.uint8)),
            "wind_uv": [float(v) for v in item["wind"]],
            "expected_mbmp_f32_b64": b64(x[0, 0].astype(np.float32)),
            "expected_input_channel_means": [float(c.mean()) for c in x[0]],
            "expected_prob_f32_b64": b64(p_t.astype(np.float32)),
            "expected_pixels_above_05": npos,
            "tolerance": TOL,
        }
        path = out_dir / f"parity_{k}.json"
        path.write_text(json.dumps(fx))
        print("wrote", path)


if __name__ == "__main__":
    main()
