//! Moteur de filigrane de Zébrure.
//!
//! Chaque page est convertie en image, le filigrane est fondu dans les pixels,
//! puis un PDF neuf est écrit. Rien du fichier d'origine n'est recopié : ni
//! calques, ni texte caché, ni métadonnées. Le filigrane n'est donc pas un
//! objet qu'un éditeur de PDF pourrait supprimer.

mod error;
mod metadata;
mod output;
mod photo;
mod source;
mod watermark;

pub use error::Error;
pub use metadata::Trace;
pub use output::{Page, PdfBuilder, Quality};
pub use source::{Notice, Source};
pub use watermark::{Strength, TextSize, Watermark};

/// Nombre maximal de pages acceptées dans un document.
pub const MAX_PAGES: usize = 200;
/// Nombre maximal de pixels d'une image source.
pub const MAX_IMAGE_PIXELS: u64 = 100_000_000;
/// Longueur maximale du texte du filigrane.
pub const MAX_TEXT_CHARS: usize = 120;
