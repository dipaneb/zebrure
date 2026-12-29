use std::io::Cursor;

use exif::{In, Reader, Tag, Value};
use hayro::hayro_syntax::Pdf;

/// Renseignement caché dans le fichier d'origine, absent du fichier produit.
///
/// Seule la nature de l'information est signalée, jamais son contenu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Trace {
    Location,
    Device,
    Author,
    Title,
    Date,
    Software,
}

impl Trace {
    pub fn code(self) -> &'static str {
        match self {
            Self::Location => "location",
            Self::Device => "device",
            Self::Author => "author",
            Self::Title => "title",
            Self::Date => "date",
            Self::Software => "software",
        }
    }
}

pub(crate) fn from_pdf(pdf: &Pdf) -> Vec<Trace> {
    let info = pdf.metadata();
    let filled = |field: &Option<Box<[u8]>>| field.as_ref().is_some_and(|v| !v.is_empty());
    let found = [
        (Trace::Author, filled(&info.author)),
        (
            Trace::Title,
            filled(&info.title) || filled(&info.subject) || filled(&info.keywords),
        ),
        (
            Trace::Date,
            info.creation_date.is_some() || info.modification_date.is_some(),
        ),
        (
            Trace::Software,
            filled(&info.creator) || filled(&info.producer),
        ),
    ];
    collect(&found)
}

/// Lit un bloc EXIF brut. Un bloc illisible n'est pas une erreur : il ne sera
/// de toute façon pas recopié.
pub(crate) fn from_exif(raw: Vec<u8>) -> Vec<Trace> {
    // Certains conteneurs gardent l'en-tête « Exif\0\0 » devant le bloc TIFF.
    let raw = match raw.strip_prefix(b"Exif\0\0") {
        Some(tiff) => tiff.to_vec(),
        None => raw,
    };
    let Ok(exif) = Reader::new()
        .continue_on_error(true)
        .read_raw(raw)
        .or_else(|error| error.distill_partial_result(|_| ()))
    else {
        return Vec::new();
    };
    let has = |tags: &[Tag]| {
        tags.iter().any(|tag| {
            exif.get_field(*tag, In::PRIMARY)
                .is_some_and(|field| match &field.value {
                    Value::Ascii(parts) => parts.iter().any(|p| !p.is_empty()),
                    _ => true,
                })
        })
    };
    collect(&[
        (Trace::Location, has(&[Tag::GPSLatitude, Tag::GPSLongitude])),
        (Trace::Device, has(&[Tag::Make, Tag::Model])),
        (Trace::Author, has(&[Tag::Artist, Tag::Copyright])),
        (Trace::Title, has(&[Tag::ImageDescription])),
        (
            Trace::Date,
            has(&[Tag::DateTimeOriginal, Tag::DateTime, Tag::DateTimeDigitized]),
        ),
        (Trace::Software, has(&[Tag::Software])),
    ])
}

fn collect(found: &[(Trace, bool)]) -> Vec<Trace> {
    found
        .iter()
        .filter(|(_, yes)| *yes)
        .map(|(t, _)| *t)
        .collect()
}

/// Lit une image déjà entièrement en mémoire, pour les formats dont le
/// décodeur ne rend pas le bloc EXIF.
pub(crate) fn from_container(bytes: &[u8]) -> Vec<Trace> {
    Reader::new()
        .read_from_container(&mut Cursor::new(bytes))
        .map(|exif| from_exif(exif.buf().to_vec()))
        .unwrap_or_default()
}
