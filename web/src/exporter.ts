import { zipSync, type Zippable } from "fflate";
import { Priority, type Pool } from "./pool";
import type { Bytes, Level, MarkOptions, Sheet } from "./protocol";

export type Format = "pdf" | "jpg";

export interface Output {
  /** Nom sans extension. */
  name: string;
  documents: { key: number; pages: number }[];
}

export interface Produced {
  name: string;
  bytes: Bytes;
  type: string;
}

export type Outcome = { ok: true; files: Produced[] } | { ok: false; error: unknown };

/**
 * Produit tous les fichiers en parallèle. Les résultats sont rendus dans
 * l'ordre demandé, quel que soit celui dans lequel les pages se terminent.
 */
export function exportAll(
  pool: Pool,
  outputs: Output[],
  settings: { mark: MarkOptions; quality: Level; format: Format; signal: AbortSignal },
  onPage: () => void,
): Promise<Outcome[]> {
  const { mark, quality, format, signal } = settings;
  return Promise.all(
    outputs.map(async ({ name, documents }): Promise<Outcome> => {
      // Si une page échoue, inutile de calculer les autres du même fichier.
      const local = new AbortController();
      const either = AbortSignal.any([signal, local.signal]);
      try {
        const sheets = await Promise.all(
          documents.flatMap(({ key, pages }) =>
            Array.from({ length: pages }, async (_, page) => {
              const options = { priority: Priority.Export, signal: either };
              const sheet = await pool.stamp(key, page, mark, quality, options);
              onPage();
              return sheet;
            }),
          ),
        );
        if (format === "jpg") return { ok: true, files: toImages(name, sheets) };
        const bytes = await pool.bind(sheets, signal);
        return { ok: true, files: [{ name: `${name}.pdf`, bytes, type: "application/pdf" }] };
      } catch (error) {
        local.abort();
        return { ok: false, error };
      }
    }),
  );
}

function toImages(name: string, sheets: Sheet[]): Produced[] {
  const width = String(sheets.length).length;
  return sheets.map(({ jpeg }, index) => {
    const suffix = sheets.length > 1 ? `-page-${String(index + 1).padStart(width, "0")}` : "";
    return { name: `${name}${suffix}.jpg`, bytes: jpeg, type: "image/jpeg" };
  });
}

/** Archive sans compression : le contenu est déjà compressé. L'ordre est conservé. */
export function archive(files: Produced[]): Bytes {
  const entries: Zippable = {};
  for (const { name, bytes } of files) entries[name] = [bytes, { level: 0 }];
  return zipSync(entries) as Bytes;
}
