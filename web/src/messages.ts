import { EngineError } from "./protocol";

const MESSAGES: Record<string, string> = {
  "unsupported-format": "Format non pris en charge. Choisissez un PDF ou une image (JPG, PNG, HEIC, WebP, TIFF…).",
  corrupted: "Ce fichier est illisible ou abîmé. Réenregistrez-le, puis réessayez.",
  unreadable: "Votre navigateur n'a pas pu lire ce fichier. Choisissez-le à nouveau.",
  "empty-file": "Ce fichier est vide. S'il est stocké en ligne, téléchargez-le d'abord sur l'appareil.",
  "password-protected": "Ce PDF est protégé par un mot de passe. Enregistrez-en une copie sans mot de passe.",
  "page-count": "Ce PDF est vide ou dépasse 200 pages. Découpez-le en plusieurs fichiers.",
  "page-size": "Une page de ce document a des dimensions inutilisables.",
  "image-too-large": "Cette image dépasse 100 mégapixels. Réduisez-la, puis réessayez.",
  "multi-page-tiff": "Ce TIFF contient plusieurs pages. Enregistrez-le en PDF pour toutes les garder.",
  "file-too-large": "Ce fichier dépasse 100 Mo. Réduisez-le, puis réessayez.",
  "text-too-long": "Le texte est limité à 120 caractères.",
  crashed: "Ce fichier a fait échouer le traitement. Essayez de le réenregistrer en PDF ou en JPG.",
  timeout: "Ce fichier met trop de temps à être traité. Essayez une version plus légère.",
  "engine-unavailable": "Le moteur n'a pas pu démarrer. Rechargez la page ou mettez votre navigateur à jour.",
};

export function explain(error: unknown): string {
  if (error instanceof EngineError) {
    if (error.code === "unsupported-characters") {
      return `Ces caractères ne peuvent pas être dessinés : ${error.detail}. Retirez-les du texte.`;
    }
    const message = MESSAGES[error.code];
    if (message) return message;
  }
  return "Une erreur inattendue s'est produite. Rechargez la page, puis réessayez.";
}

export function isTextError(error: unknown): boolean {
  return (
    error instanceof EngineError &&
    ["unsupported-characters", "text-too-long", "empty-text"].includes(error.code)
  );
}

const TRACES: Record<string, string> = {
  location: "position GPS",
  device: "modèle de l'appareil",
  author: "auteur",
  title: "titre et description",
  date: "dates",
  software: "logiciel utilisé",
};

/** « Sera retiré : position GPS, dates. ». Vide si le fichier ne cachait rien. */
export function describeTraces(traces: string[]): string {
  const names = traces.map((code) => TRACES[code]).filter((name) => name !== undefined);
  return names.length ? `Sera retiré : ${names.join(", ")}.` : "";
}

const NOTICES: Record<string, string> = {
  form: "Un champ rempli n'est pas visible sur cette page. Imprimez d'abord le document en PDF, puis redéposez-le.",
  image: "Une image de cette page est illisible dans le fichier d'origine.",
  font: "Une police manque dans ce fichier. Vérifiez que le texte de cette page est complet.",
};

export function describeNotices(notices: string[]): string {
  return notices.map((code) => NOTICES[code] ?? "").join(" ").trim();
}
