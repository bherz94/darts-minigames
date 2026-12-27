"""Check the labelled photos and split them into a YOLO dataset.

Reads what the auto-score page saved:
    <labelled>/images/<stem>.jpg   centre-square crop
    <labelled>/labels/<stem>.txt   YOLO labels: class cx cy w h

Writes:
    <out>/images/{train,val}/<stem>.jpg
    <out>/labels/{train,val}/<stem>.txt
    <out>/darts.yaml

The split is by session, not by photo: photos taken within the same hour
(read from the file name the phone gave them) go to the same side, because
two shots of the same setup a minute apart are near-duplicates and would make
the validation score look better than the model is. It is also stable: adding
photos later never moves an existing session to the other side.

Usage:
    python prepare_dataset.py [--labelled DIR] [--out DIR] [--val 0.15]
"""

from __future__ import annotations

import argparse
import hashlib
import re
import shutil
import sys
from collections import Counter
from pathlib import Path

from PIL import Image

REPO = Path(__file__).resolve().parent.parent
CLASS_NAMES = ["tip", "board_5_20", "board_13_6", "board_17_3", "board_8_11"]
BOARD_CLASSES = {1, 2, 3, 4}
MAX_TIPS = 3

# photo_2026-12-27_07-46-22, PXL_20261227_074622123, IMG_20261227_074622, ...
SESSION_PATTERNS = [
    re.compile(r"(\d{4})-?(\d{2})-?(\d{2})[_-](\d{2})"),
]


def session_of(stem: str) -> str:
    """The date and hour a photo was taken, or the stem itself if unknown."""
    for pattern in SESSION_PATTERNS:
        m = pattern.search(stem)
        if m:
            return "".join(m.groups())
    return stem


def is_val(session: str, val_fraction: float) -> bool:
    h = int(hashlib.sha1(session.encode()).hexdigest()[:8], 16)
    return (h % 10_000) / 10_000 < val_fraction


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
    parser.add_argument("--val", type=float, default=0.15, help="share of sessions used for validation")
    args = parser.parse_args()

    images_dir = args.labelled / "images"
    labels_dir = args.labelled / "labels"
    if not labels_dir.is_dir():
        print(f"No labels folder at {labels_dir}", file=sys.stderr)
        return 1

    good: list[tuple[Path, Path, str]] = []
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
        good.append((image, label, session_of(label.stem)))

    if not good:
        print("Nothing usable to split.", file=sys.stderr)
        return 1

    # Start from empty split folders so deleted or re-labelled photos don't linger.
    for sub in ("images", "labels"):
        if (args.out / sub).exists():
            shutil.rmtree(args.out / sub)
        for split in ("train", "val"):
            (args.out / sub / split).mkdir(parents=True)

    sessions = {s for _, _, s in good}
    val_sessions = {s for s in sessions if is_val(s, args.val)}
    # With very few sessions the hash can put everything on one side; force one each way.
    if len(sessions) >= 2 and not val_sessions:
        val_sessions = {sorted(sessions)[0]}
    if len(sessions) >= 2 and val_sessions == sessions:
        val_sessions.discard(sorted(sessions)[0])

    split_counts: Counter[str] = Counter()
    tip_counts: Counter[str] = Counter()
    for image, label, session in good:
        split = "val" if session in val_sessions else "train"
        shutil.copy2(image, args.out / "images" / split / image.name)
        shutil.copy2(label, args.out / "labels" / split / label.name)
        split_counts[split] += 1
        tip_counts[split] += sum(1 for line in label.read_text().splitlines() if line.startswith("0 "))

    yaml = args.out / "darts.yaml"
    names = "\n".join(f"  {i}: {n}" for i, n in enumerate(CLASS_NAMES))
    yaml.write_text(f"path: {args.out.resolve().as_posix()}\ntrain: images/train\nval: images/val\nnames:\n{names}\n")

    print(
        f"{len(good)} photos in {len(sessions)} sessions"
        f" -> train {split_counts['train']} ({tip_counts['train']} tips),"
        f" val {split_counts['val']} ({tip_counts['val']} tips); {bad} skipped"
    )
    if split_counts["val"] == 0:
        print("Warning: no validation photos yet (needs photos from at least 2 sessions).")
    print(f"Wrote {yaml}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
