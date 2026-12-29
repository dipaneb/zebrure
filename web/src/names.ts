/** Noms des fichiers produits. */

export const DEFAULT_PATTERN = "{nom}-filigrane";
const MAX_LENGTH = 120;

export interface NameParts {
  /** Nom du fichier d'origine, extension comprise. */
  original: string;
  /** Rang dans la liste, à partir de 1. */
  position: number;
  total: number;
  date: Date;
}

export function stem(name: string): string {
  return name.replace(/(?<=.)\.[^.]{1,5}$/, "");
}

/** Remplace {nom}, {n} et {date}. {n} est complété de zéros pour que le tri alphabétique garde l'ordre. */
export function applyPattern(pattern: string, { original, position, total, date }: NameParts): string {
  const width = Math.max(2, String(total).length);
  const values: Record<string, string> = {
    nom: stem(original),
    n: String(position).padStart(width, "0"),
    date: [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-"),
  };
  return pattern.replace(/\{(nom|n|date)\}/g, (_, token: string) => values[token] ?? "");
}

const pad = (value: number) => String(value).padStart(2, "0");

/** Retire ce que Windows, macOS ou un formulaire en ligne refuseraient. */
export function cleanName(name: string): string {
  const cleaned = name
    .normalize("NFC")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "")
    .slice(0, MAX_LENGTH)
    .trimEnd();
  if (!cleaned) return "document";
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cleaned) ? `${cleaned}-` : cleaned;
}

/** Donne à chaque fichier un nom unique, sans tenir compte des majuscules. */
export function uniqueNames(names: string[]): string[] {
  const taken = new Set<string>();
  return names.map((name) => {
    const base = cleanName(name);
    let candidate = base;
    for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${base}-${n}`;
    taken.add(candidate.toLowerCase());
    return candidate;
  });
}
