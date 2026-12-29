import { EngineError, type Bytes } from "./protocol";

export const MAX_FILE_BYTES = 100 * 1024 * 1024;

export async function readFile(file: File): Promise<Bytes> {
  if (file.size > MAX_FILE_BYTES) throw new EngineError("file-too-large");
  if (file.size === 0) throw new EngineError("empty-file");
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new EngineError("unreadable");
  }
}

/** Le moteur ne lit pas tous les formats : AVIF, par exemple, est confié au navigateur. */
export async function convertWithBrowser(file: File): Promise<Bytes> {
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    bitmap.close();
    const png = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    if (!png) throw new Error("conversion impossible");
    return new Uint8Array(await png.arrayBuffer());
  } catch {
    throw new EngineError("unsupported-format");
  }
}

export function formatSize(bytes: number): string {
  const [value, unit] = bytes < 1e6 ? [bytes / 1e3, "Ko"] : [bytes / 1e6, "Mo"];
  const digits = value < 10 && unit === "Mo" ? 1 : 0;
  return `${value.toLocaleString("fr-FR", { maximumFractionDigits: digits })}\u00a0${unit}`;
}
