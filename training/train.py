"""Train the dart-tip + board-point detector on the RTX 3060.

Run prepare_dataset.py first. Results land in train_data/runs/<name>/,
with the best weights at weights/best.pt.

Usage:
    python train.py [--epochs 100] [--imgsz 800] [--model yolo26n.pt] [--name darts]
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", type=Path, default=REPO / "train_data" / "dataset" / "darts.yaml")
    parser.add_argument("--model", default="yolo26n.pt", help="starting weights (downloaded on first use)")
    parser.add_argument("--epochs", type=int, default=100)
    parser.add_argument("--imgsz", type=int, default=800)
    parser.add_argument("--batch", type=float, default=-1, help="-1 picks the largest batch that fits the GPU")
    parser.add_argument("--name", default="darts")
    parser.add_argument("--device", default="0")
    args = parser.parse_args()

    if not args.data.exists():
        print(f"No dataset at {args.data}. Run prepare_dataset.py first.", file=sys.stderr)
        return 1

    import torch
    from ultralytics import YOLO

    if args.device != "cpu" and not torch.cuda.is_available():
        print("PyTorch can't see the GPU. Reinstall the CUDA build (see training/README.md).", file=sys.stderr)
        return 1

    model = YOLO(args.model)
    model.train(
        data=str(args.data),
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=int(args.batch) if args.batch >= 1 or args.batch == -1 else args.batch,
        device=args.device,
        project=str(REPO / "train_data" / "runs"),
        name=args.name,
        exist_ok=False,
        # NEVER mirror: a mirrored dartboard is not a dartboard. The four board
        # points are named by their numbers (5|20, 13|6, ...), and a flip would
        # put 5|20 where 20|1 should be, teaching the model wrong positions.
        fliplr=0.0,
        flipud=0.0,
        # Rotating is fine (the labels turn with the board) and covers a
        # slightly tilted phone. Perspective covers other camera angles.
        degrees=10.0,
        perspective=0.0005,
        # Mosaic stitches four photos into one; with a single board per photo
        # it teaches nothing useful and cuts board points in half.
        mosaic=0.0,
        # The tips are tiny; keep the photos at full scale more often.
        scale=0.3,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
