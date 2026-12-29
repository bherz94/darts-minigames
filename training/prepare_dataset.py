"""Check the labelled photos and split them into a YOLO dataset.

Reads what the auto-score page saved:
    <labelled>/images/<stem>.jpg   centre-square crop
    <labelled>/labels/<stem>.txt   YOLO labels: class cx cy w h

Writes:
    <out>/images/{train,val}/<stem>.jpg
    <out>/labels/{train,val}/<stem>.txt
    <out>/darts.yaml

The split is by block, not by photo: photos are sorted by the time in their
file name and cut into blocks of consecutive shots (a new block after a pause
of more than BLOCK_GAP_S, or every BLOCK_SIZE photos). Each block goes to one
side, because the photos of one visit are near-duplicates (one more dart each)
and would make the validation score look better than the model is. Every
VAL_EVERY-th block goes to validation, so it samples every camera position and
dart set. Blocks are counted from the oldest photo, so adding newer photos
later never moves an existing photo to the other side.

Usage:
    python prepare_dataset.py [--labelled DIR] [--out DIR] [--val 0.15]
"""

from __future__ import annotations

import argparse
import re
import shutil
import sys
from collections import Counter
from datetime import datetime
from pathlib import Path

from PIL import Image

REPO = Path(__file__).resolve().parent.parent
CLASS_NAMES = ["tip", "board_5_20", "board_13_6", "board_17_3", "board_8_11"]
BOARD_CLASSES = {1, 2, 3, 4}
MAX_TIPS = 3

BLOCK_SIZE = 12  # about four visits of three darts
BLOCK_GAP_S = 120

# capture_2026-12-27_14-20-09-123, photo_2026-12-27_07-46-22, PXL_20261227_074622123, ...
TIME_PATTERN = re.compile(r"(\d{4})-?(\d{2})-?(\d{2})[_-](\d{2})-?(\d{2})-?(\d{2})")


def taken_at(stem: str) -> datetime | None:
    m = TIME_PATTERN.search(stem)
    if not m:
        return None
    try:
        return datetime(*(int(g) for g in m.groups()))
    except ValueError:
        return None


def assign_blocks(stems: list[str]) -> dict[str, int]:
    """Block number per stem: consecutive shots, split at pauses and every BLOCK_SIZE photos."""
    timed = sorted(stems, key=lambda s: (taken_at(s) or datetime.max, s))
    blocks: dict[str, int] = {}
    block, size, last = 0, 0, None
    for stem in timed:
        t = taken_at(stem)
        gap = t is None or last is None or (t - last).total_seconds() > BLOCK_GAP_S
        if blocks and (gap or size >= BLOCK_SIZE):
            block, size = block + 1, 0
        blocks[stem] = block
        size += 1
        last = t
    return blocks


def check_label(path: Path) -> list[str]:
    """Returns the problems with one label file (empty if it is fine)."""
    problems: list[str] = []
    counts: Counter[int] = Counter()
    for n, line in enumerate(path.read_text().splitlines(), 1):
        if not line.strip():
            continue
        parts = line.split()
        if len(parts) != 5:
            problems.append(f"line {n}: expected 5 values, got {len(parts)}")
            continue
        try:
            cls = int(parts[0])
            cx, cy, w, h = (float(v) for v in parts[1:])
        except ValueError:
            problems.append(f"line {n}: not numbers")
            continue
        if cls not in range(len(CLASS_NAMES)):
            problems.append(f"line {n}: unknown class {cls}")
        if not (0 <= cx <= 1 and 0 <= cy <= 1 and 0 < w <= 1 and 0 < h <= 1):
            problems.append(f"line {n}: coordinates outside 0..1")
        counts[cls] += 1
    for cls in BOARD_CLASSES:
        if counts[cls] != 1:
            problems.append(f"{CLASS_NAMES[cls]} appears {counts[cls]} times, expected once")
    if counts[0] > MAX_TIPS:
        problems.append(f"{counts[0]} tips, at most {MAX_TIPS}")
    return problems


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--labelled", type=Path, default=REPO / "train_data" / "labelled")
    parser.add_argument("--out", type=Path, default=REPO / "train_data" / "dataset")
    parser.add_argument("--val", type=float, default=0.15, help="share of blocks used for validation")
    args = parser.parse_args()

    images_dir = args.labelled / "images"
    labels_dir = args.labelled / "labels"
    if not labels_dir.is_dir():
        print(f"No labels folder at {labels_dir}", file=sys.stderr)
        return 1

    good: list[tuple[Path, Path]] = []
    bad = 0
    for label in sorted(labels_dir.glob("*.txt")):
        image = images_dir / f"{label.stem}.jpg"
        problems = check_label(label)
        if not image.exists():
            problems.append("image missing")
        else:
            with Image.open(image) as im:
                if im.width != im.height:
                    problems.append(f"image is {im.width}x{im.height}, expected square")
        if problems:
            bad += 1
            print(f"SKIP {label.stem}: " + "; ".join(problems))
            continue
        good.append((image, label))

    if not good:
        print("Nothing usable to split.", file=sys.stderr)
        return 1

    # Start from empty split folders so deleted or re-labelled photos don't linger.
    for sub in ("images", "labels"):
        if (args.out / sub).exists():
            shutil.rmtree(args.out / sub)
        for split in ("train", "val"):
            (args.out / sub / split).mkdir(parents=True)

    blocks = assign_blocks([label.stem for _, label in good])
    n_blocks = len(set(blocks.values()))
    val_every = max(2, round(1 / args.val))
    # Offset 3 so the oldest block (often a one-off test shot) stays in training.
    val_blocks = {b for b in range(n_blocks) if b % val_every == 3 % val_every}

    split_counts: Counter[str] = Counter()
    tip_counts: Counter[str] = Counter()
    for image, label in good:
        split = "val" if blocks[label.stem] in val_blocks else "train"
        shutil.copy2(image, args.out / "images" / split / image.name)
        shutil.copy2(label, args.out / "labels" / split / label.name)
        split_counts[split] += 1
        tip_counts[split] += sum(1 for line in label.read_text().splitlines() if line.startswith("0 "))

    yaml = args.out / "darts.yaml"
    names = "\n".join(f"  {i}: {n}" for i, n in enumerate(CLASS_NAMES))
    yaml.write_text(f"path: {args.out.resolve().as_posix()}\ntrain: images/train\nval: images/val\nnames:\n{names}\n")

    print(
        f"{len(good)} photos in {n_blocks} blocks"
        f" -> train {split_counts['train']} ({tip_counts['train']} tips),"
        f" val {split_counts['val']} ({tip_counts['val']} tips); {bad} skipped"
    )
    if split_counts["val"] == 0:
        print("Warning: no validation photos yet (needs at least 4 blocks of photos).")
    print(f"Wrote {yaml}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
