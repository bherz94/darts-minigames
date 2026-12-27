// Writes labelled training samples straight into a folder on disk, via the
// File System Access API. Desktop Chrome/Edge only — phones cannot write to a
// folder, so the labelling tools are hidden there (`supportsDatasetFolder`).
//
// Layout inside the chosen folder:
//   labelled/images/<stem>.jpg   centre-square crop, CROP_OUTPUT_SIZE px
//   labelled/labels/<stem>.txt   YOLO labels (see labels.ts)
// The train/val/test split happens later, by session, outside the app.

import { CROP_OUTPUT_SIZE, type Crop } from "./labels";

declare global {
  interface Window {
    showDirectoryPicker?: (options?: { id?: string; mode?: "read" | "readwrite" }) => Promise<FileSystemDirectoryHandle>;
  }
}

export type DatasetFolder = {
  name: string;
  images: FileSystemDirectoryHandle;
  labels: FileSystemDirectoryHandle;
};

export function supportsDatasetFolder(): boolean {
  return typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";
}

/** Asks for the dataset folder; null if the user cancels. */
export async function pickDatasetFolder(): Promise<DatasetFolder | null> {
  if (!window.showDirectoryPicker) return null;
  try {
    const root = await window.showDirectoryPicker({ id: "darts-dataset", mode: "readwrite" });
    const labelled = await root.getDirectoryHandle("labelled", { create: true });
    return {
      name: root.name,
      images: await labelled.getDirectoryHandle("images", { create: true }),
      labels: await labelled.getDirectoryHandle("labels", { create: true }),
    };
  } catch {
    return null;
  }
}

/** Whether this photo already has a label file — used to skip done photos. */
export async function hasLabel(folder: DatasetFolder, stem: string): Promise<boolean> {
  try {
    await folder.labels.getFileHandle(`${stem}.txt`);
    return true;
  } catch {
    return false;
  }
}

/** The saved label file of this photo, or null if it has none yet. */
export async function readLabels(folder: DatasetFolder, stem: string): Promise<string | null> {
  try {
    const handle = await folder.labels.getFileHandle(`${stem}.txt`);
    return await (await handle.getFile()).text();
  } catch {
    return null;
  }
}

async function writeFile(dir: FileSystemDirectoryHandle, name: string, data: Blob | string) {
  const handle = await dir.getFileHandle(name, { create: true });
  const stream = await handle.createWritable();
  await stream.write(data);
  await stream.close();
}

/** Saves one sample: the image first, so a label file never exists without its image. */
export async function saveSample(folder: DatasetFolder, stem: string, image: Blob, labels: string) {
  await writeFile(folder.images, `${stem}.jpg`, image);
  await writeFile(folder.labels, `${stem}.txt`, labels);
}

/** Renders the crop of `img` at CROP_OUTPUT_SIZE × CROP_OUTPUT_SIZE as a JPEG. */
export function renderCrop(img: HTMLImageElement, crop: Crop): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = CROP_OUTPUT_SIZE;
  canvas.height = CROP_OUTPUT_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.reject(new Error("No 2D canvas"));
  // Set after sizing: a resize resets the context state.
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, crop.x, crop.y, crop.size, crop.size, 0, 0, CROP_OUTPUT_SIZE, CROP_OUTPUT_SIZE);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Encoding failed"))), "image/jpeg", 0.92),
  );
}
