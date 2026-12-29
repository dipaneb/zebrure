import { EngineError } from "./engine";

const MESSAGES: Record<string, string> = {
  "unsupported-format": "Format non pris en charge. Choisissez un PDF ou une image JPG, PNG ou WebP.",
  corrupted: "Ce fichier est illisible ou abîmé. Réenregistrez-le, puis réessayez.",
  unreadable: "Votre navigateur n'a pas pu lire ce fichier. Choisissez-le à nouveau.",
  "password-protected": "Ce PDF est protégé par un mot de passe. Enregistrez-en une copie sans mot de passe.",
  "page-count": "Ce PDF est vide ou dépasse 200 pages. Découpez-le en plusieurs fichiers.",
  "page-size": "Une page de ce document a des dimensions inutilisables.",
  "image-too-large": "Cette image dépasse 100 mégapixels. Réduisez-la, puis réessayez.",
  "file-too-large": "Ce fichier dépasse 100 Mo. Réduisez-le, puis réessayez.",
  heic: "Votre navigateur ne sait pas lire les photos HEIC. Utilisez Safari ou exportez la photo en JPG.",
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
