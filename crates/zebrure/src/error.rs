use std::fmt;

/// Tout ce qui peut empêcher de produire un document filigrané.
///
/// [`Error::code`] est l'identifiant stable utilisé par l'interface pour
/// choisir le message affiché.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    /// Ni un PDF, ni une image prise en charge.
    UnsupportedFormat,
    /// Le fichier est reconnu mais illisible.
    Corrupted,
    /// Le PDF demande un mot de passe à l'ouverture.
    PasswordProtected,
    /// Le document dépasse [`crate::MAX_PAGES`] pages ou n'en a aucune.
    PageCount(usize),
    /// Une page a des dimensions inexploitables.
    PageSize,
    /// L'image dépasse [`crate::MAX_IMAGE_PIXELS`].
    ImageTooLarge,
    /// Un TIFF de plusieurs pages : n'en garder qu'une serait une perte muette.
    MultiPageTiff,
    /// Le texte du filigrane est vide.
    EmptyText,
    /// Le texte dépasse [`crate::MAX_TEXT_CHARS`] caractères.
    TextTooLong,
    /// La police ne sait pas dessiner ces caractères.
    UnsupportedCharacters(String),
}

impl Error {
    pub fn code(&self) -> &'static str {
        match self {
            Self::UnsupportedFormat => "unsupported-format",
            Self::Corrupted => "corrupted",
            Self::PasswordProtected => "password-protected",
            Self::PageCount(_) => "page-count",
            Self::PageSize => "page-size",
            Self::ImageTooLarge => "image-too-large",
            Self::MultiPageTiff => "multi-page-tiff",
            Self::EmptyText => "empty-text",
            Self::TextTooLong => "text-too-long",
            Self::UnsupportedCharacters(_) => "unsupported-characters",
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::PageCount(n) => write!(f, "{}: {n}", self.code()),
            Self::UnsupportedCharacters(chars) => write!(f, "{}: {chars}", self.code()),
            _ => f.write_str(self.code()),
        }
    }
}

impl std::error::Error for Error {}
