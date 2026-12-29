import { EngineError } from "./engine";

export const MAX_FILE_BYTES = 100 * 1024 * 1024;

/** Lit un fichier ; les photos HEIC sont converties par le navigateur s'il sait le faire. */
export async function readFile(file: File): Promise<Uint8Array<ArrayBuffer>> {
  if (file.size > MAX_FILE_BYTES) throw new EngineError("file-too-large");
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    throw new EngineError("unreadable");
  }
  return isHeic(bytes) ? convertHeic(file) : bytes;
}

function isHeic(bytes: Uint8Array): boolean {
  const ascii = String.fromCharCode(...bytes.subarray(4, 12));
  return /^ftyp(hei[cxms]|hev[cxms]|mif1|msf1)$/.test(ascii);
}

async function convertHeic(file: File): Promise<Uint8Array<ArrayBuffer>> {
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
    throw new EngineError("heic");
  }
}

/** « CNI recto.jpg » devient « CNI recto - filigrane.pdf », sans doublon. */
export function outputName(name: string, taken: Set<string>): string {
  const stem = name.replace(/\.[^.]+$/, "") || "document";
  let candidate = `${stem} - filigrane.pdf`;
  for (let n = 2; taken.has(candidate); n++) candidate = `${stem} - filigrane (${n}).pdf`;
  taken.add(candidate);
  return candidate;
}

export function formatSize(bytes: number): string {
  const [value, unit] = bytes < 1e6 ? [bytes / 1e3, "Ko"] : [bytes / 1e6, "Mo"];
  return `${value.toLocaleString("fr-FR", { maximumFractionDigits: value < 10 ? 1 : 0 })} ${unit}`;
}
