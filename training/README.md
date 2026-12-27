# Auto-scoring model training

Trains the detector behind auto-scoring: one model that finds **dart tips** (class 0) and the **four board points** (classes 1–4: the outer double wire at 5|20, 13|6, 17|3, 8|11). Training runs on the Windows PC with the RTX 3060.

Photos and labels live in `train_data/` at the repo root, which git ignores: they never leave this PC.

## One-time setup

From the repo root, in PowerShell:

```powershell
py -3.12 -m venv training\.venv
training\.venv\Scripts\python.exe -m pip install --upgrade pip
# The CUDA build first: plain pip on Windows installs a PyTorch that can't use the GPU
training\.venv\Scripts\python.exe -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu128
training\.venv\Scripts\python.exe -m pip install -U ultralytics onnx onnxslim onnxruntime
training\.venv\Scripts\python.exe -c "import torch; print(torch.cuda.is_available())"   # must print True
```

## Every training round

1. **Label** photos on the auto-score page (`#/autoscore`, Chrome or Edge on `localhost`), saving into `train_data/`. That creates `train_data/labelled/images` and `train_data/labelled/labels`.
2. **Check and split:**
   ```powershell
   cd training
   .venv\Scripts\python.exe prepare_dataset.py
   ```
   Every label file is checked (exactly one of each board point, at most 3 tips, square image). Bad ones are listed and left out. Photos are split by session (same date and hour) so near-identical shots don't land on both sides; about 15 % of sessions become the validation set.
3. **Train:**
   ```powershell
   .venv\Scripts\python.exe train.py --name round1
   ```
   Results go to `train_data/runs/round1/`. `weights/best.pt` is the model; `results.png` shows how training went.
4. **Export** for the app:
   ```powershell
   .venv\Scripts\python.exe export_onnx.py --weights ..\train_data\runs\round1\weights\best.pt --out darts.onnx
   ```

## Why the training settings look like that

- **No flipping.** A mirrored dartboard is not a dartboard. The board points are named by their numbers, so a flip would teach the model that 5|20 sits where 20|1 is.
- **No mosaic.** Mosaic stitches four photos into one. With one board per photo that only cuts board points in half.
- **Small rotations and perspective** stand in for a phone that is tilted or placed somewhere else.
- **`batch=-1`** lets Ultralytics pick the largest batch that fits in the card's 12 GB.

## Licence

Ultralytics (YOLO) is AGPL-3.0. That is fine while this app stays open source. A closed or commercial version would need a different model or an Ultralytics licence, decided before training rather than after.
