"""Offline, one-time: export the MARS-S2L U-Net to ONNX.

Downloads ONLY the model folder files needed (weights + config) from the Hugging Face dataset
UNEP-IMEO/MARS-S2L, loads them into marss2l's UnetOriginal with strict key checking and writes
public/models/marss2l.onnx (opset 17, dynamic batch, fixed 200x200 spatial size).

Usage:  python scripts/python/export_onnx.py [--fp16]
"""

from __future__ import annotations

import argparse
import json

import numpy as np
import onnx
import torch

from common import MODEL_FOLDER, ROOT, TILE, hf_file, load_torch_model


class ProbWrapper(torch.nn.Module):
    """ONNX graph: input (N,16,200,200) float32 -> logits (N,200,200).

    We export logits (not sigmoid) so the browser can apply sigmoid itself and the parity
    test compares the raw network output; probability = sigmoid(logits) as in
    MARSS2LModel._probabilities.
    """

    def __init__(self, net: torch.nn.Module):
        super().__init__()
        self.net = net

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net({"y_context_ls0_0": x})


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "public" / "models" / "marss2l.onnx"))
    args = ap.parse_args()

    cfg_path = hf_file(f"{MODEL_FOLDER}/config_experiment.json")
    model, in_ch = load_torch_model()
    n_params = sum(p.numel() for p in model.parameters())
    print(f"Loaded UnetOriginal: in_channels={in_ch}, params={n_params:,}")

    wrapper = ProbWrapper(model).eval()
    dummy = torch.randn(1, in_ch, TILE, TILE)
    out_path = args.out
    import os

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    torch.onnx.export(
        wrapper,
        (dummy,),
        out_path,
        opset_version=17,
        input_names=["input"],
        output_names=["logits"],
        dynamic_axes={"input": {0: "batch"}, "logits": {0: "batch"}},
        dynamo=False,  # classic TorchScript exporter: stable for opset 17
    )
    m = onnx.load(out_path)
    onnx.checker.check_model(m)
    ops = sorted({n.op_type for n in m.graph.node})
    size_mb = os.path.getsize(out_path) / 1e6
    print(f"Wrote {out_path} ({size_mb:.1f} MB). Ops: {ops}")

    # Small sanity check against torch on random input
    import onnxruntime as ort

    sess = ort.InferenceSession(out_path, providers=["CPUExecutionProvider"])
    with torch.no_grad():
        ref = wrapper(dummy).numpy()
    got = sess.run(None, {"input": dummy.numpy()})[0]
    print("random-input max abs diff:", float(np.abs(ref - got).max()))

    meta = {
        "model": "MARS-S2L (MARSS2L_20250326)",
        "source": f"huggingface.co/datasets/UNEP-IMEO/MARS-S2L/{MODEL_FOLDER}",
        "licence": "CC BY-NC-SA 4.0",
        "input": {"name": "input", "shape": ["batch", in_ch, TILE, TILE], "dtype": "float32"},
        "output": {"name": "logits", "shape": ["batch", TILE, TILE], "activation": "sigmoid"},
        "threshold_prediction": 0.5,
        "threshold_pixels": 100,
        "opset": 17,
        "ops": ops,
        "config_experiment_keys": sorted(json.load(open(cfg_path)).keys())[:50],
    }
    with open(os.path.splitext(out_path)[0] + ".json", "w") as f:
        json.dump(meta, f, indent=2)


if __name__ == "__main__":
    main()
