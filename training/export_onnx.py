"""Export weights to ONNX for onnxruntime-web, into public/models/.

    python export_onnx.py                              # untrained yolo26n, for the phone speed check
    python export_onnx.py --weights ../train_data/runs/darts/weights/best.pt --out darts.onnx

The input is fixed at --imgsz (no dynamic shapes: WebGPU is fastest with a
static graph), and YOLO26 is NMS-free, so the output is already the final
detections: [1, max_det, 6] = x1, y1, x2, y2, score, class, in input pixels
(max_det is 1000 at the time of writing; rows past the real detections score ~0).
"""

from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--weights", default="yolo26n.pt")
    parser.add_argument("--imgsz", type=int, default=800)
    parser.add_argument("--out", default="speedtest.onnx", help="file name inside public/models/")
    args = parser.parse_args()

    from ultralytics import YOLO

    # nms=False selects YOLO26's NMS-free head. Left at its default (None) the
    # export is the raw [1, 4+classes, anchors] grid, which would need NMS in JS.
    exported = Path(
        YOLO(args.weights).export(format="onnx", imgsz=args.imgsz, dynamic=False, simplify=True, nms=False)
    )
    target = REPO / "public" / "models" / args.out
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(exported, target)
    print(f"Wrote {target} ({target.stat().st_size / 1e6:.1f} MB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
