/** Exemples de textes. La partie entre parenthèses est à remplacer. */
export const TEMPLATES = [
  { label: "Location", purpose: "Dossier de location", recipient: "(agence ou propriétaire)" },
  { label: "Banque", purpose: "Ouverture de compte", recipient: "(nom de la banque)" },
  { label: "Emploi", purpose: "Dossier d'embauche", recipient: "(nom de l'entreprise)" },
  { label: "Administration", purpose: "Démarche administrative", recipient: "(nom de l'organisme)" },
  { label: "Vente", purpose: "Vente entre particuliers", recipient: "(nom de l'acheteur)" },
] as const;

export type Template = (typeof TEMPLATES)[number];

export const formatDate = (date: Date) => date.toLocaleDateString("fr-FR");

export function fillTemplate({ purpose, recipient }: Template, date: Date) {
  const text = `${purpose}, ${recipient}, ${formatDate(date)}`;
  const start = purpose.length + 2;
  return { text, start, end: start + recipient.length };
}

/** Renvoie la partie d'un exemple que l'utilisateur a oublié de remplacer. */
export function leftover(text: string): string | null {
  return TEMPLATES.find(({ recipient }) => text.includes(recipient))?.recipient ?? null;
}
