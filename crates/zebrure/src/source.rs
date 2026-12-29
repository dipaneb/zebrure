use std::sync::Arc;
use std::sync::atomic::{AtomicU8, Ordering};

use hayro::hayro_interpret::{InterpreterSettings, InterpreterWarning};
use hayro::hayro_syntax::object::{Array, Dict, Object};
use hayro::hayro_syntax::page::Page as PdfPage;
use hayro::hayro_syntax::{DecryptionError, LoadPdfError, Pdf};
use hayro::vello_cpu::color::palette::css::WHITE;
use hayro::{PixmapSettings, RenderCache, RenderSettings};
use tiny_skia::{IntSize, Pixmap};

use crate::{Error, MAX_PAGES, Page, Quality, Trace, Watermark, metadata, photo};

const POINTS_PER_INCH: f32 = 72.0;
/// Grand côté d'une page A4, utilisé comme format de sortie des images.
const A4_LONG_SIDE_PT: f32 = 842.0;
/// En dessous, la page est trop étroite pour porter un filigrane.
const MIN_ASPECT: f32 = 1.0 / 50.0;
/// Pixels gardés pour les aperçus : quelques grandes pages et leurs vignettes.
const CACHED_PIXELS: usize = 6_000_000;

/// Un document ouvert, prêt à être rendu page par page.
pub struct Source {
    kind: Kind,
    traces: Vec<Trace>,
    /// Pages d'aperçu sans filigrane, de la plus ancienne à la plus récente.
    /// Évite de tout recalculer quand seul le texte change.
    cache: Vec<CachedPage>,
}

enum Kind {
    Pdf(Pdf),
    Image(Pixmap),
}

struct CachedPage {
    index: usize,
    long_side: u32,
    pixels: Pixmap,
    notices: u8,
}

/// Élément du document que le moteur n'a pas su reproduire à coup sûr.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Notice {
    /// Une police absente du fichier a été remplacée ou ignorée.
    Font,
    /// Une image de la page est illisible.
    Image,
    /// Un champ rempli ou une annotation n'a pas d'apparence enregistrée.
    Form,
}

impl Notice {
    const ALL: [Self; 3] = [Self::Font, Self::Image, Self::Form];

    pub fn code(self) -> &'static str {
        match self {
            Self::Font => "font",
            Self::Image => "image",
            Self::Form => "form",
        }
    }

    fn bit(self) -> u8 {
        match self {
            Self::Font => 1,
            Self::Image => 2,
            Self::Form => 4,
        }
    }
}

impl Source {
    /// Ouvre un PDF ou une image. Le format est déduit du contenu, jamais de
    /// l'extension.
    pub fn open(bytes: Vec<u8>) -> Result<Self, Error> {
        // La norme tolère quelques octets avant l'en-tête.
        let head = &bytes[..bytes.len().min(1024)];
        let (kind, traces) = if head.windows(5).any(|w| w == b"%PDF-") {
            let pdf = open_pdf(bytes)?;
            let traces = metadata::from_pdf(&pdf);
            (Kind::Pdf(pdf), traces)
        } else {
            let (pixels, traces) = photo::open(&bytes)?;
            (Kind::Image(pixels), traces)
        };
        Ok(Self {
            kind,
            traces,
            cache: Vec::new(),
        })
    }

    pub fn page_count(&self) -> usize {
        match &self.kind {
            Kind::Pdf(pdf) => pdf.pages().len(),
            Kind::Image(_) => 1,
        }
    }

    /// Métadonnées trouvées dans le fichier d'origine.
    pub fn traces(&self) -> &[Trace] {
        &self.traces
    }

    /// Page à la résolution d'export, filigrane incrusté.
    pub fn stamp(
        &self,
        index: usize,
        watermark: &Watermark,
        quality: Quality,
    ) -> Result<Page, Error> {
        let (width, height) = self.page_size(index)?;
        let (min, max) = quality.long_side();
        let target = (width.max(height) * quality.dpi() / POINTS_PER_INCH).clamp(min, max);
        let (mut pixels, _) = self.rasterize(index, target as u32)?;
        watermark.burn(&mut pixels, index as u64);
        Page::encode(&pixels, width, height, quality)
    }

    /// Page réduite à `long_side` pixels, avec ou sans filigrane, et ce que le
    /// moteur n'a pas su y reproduire.
    pub fn preview(
        &mut self,
        index: usize,
        long_side: u32,
        watermark: Option<&Watermark>,
    ) -> Result<(Page, Vec<Notice>), Error> {
        let (width, height) = self.page_size(index)?;
        let long_side = long_side.clamp(64, 4200);
        let cached = self.cached(index, long_side)?;
        let notices = Notice::ALL
            .into_iter()
            .filter(|n| cached.notices & n.bit() != 0)
            .collect();
        let page = match watermark {
            None => Page::encode(&cached.pixels, width, height, Quality::Standard)?,
            Some(watermark) => {
                let mut pixels = cached.pixels.clone();
                watermark.burn(&mut pixels, index as u64);
                Page::encode(&pixels, width, height, Quality::Standard)?
            }
        };
        Ok((page, notices))
    }

    fn cached(&mut self, index: usize, long_side: u32) -> Result<&CachedPage, Error> {
        let hit = self
            .cache
            .iter()
            .position(|c| c.index == index && c.long_side == long_side);
        let page = match hit {
            Some(position) => self.cache.remove(position),
            None => {
                let (pixels, notices) = self.rasterize(index, long_side)?;
                CachedPage {
                    index,
                    long_side,
                    pixels,
                    notices,
                }
            }
        };
        let weight = |c: &CachedPage| c.pixels.pixels().len();
        let mut total = weight(&page) + self.cache.iter().map(weight).sum::<usize>();
        while total > CACHED_PIXELS && !self.cache.is_empty() {
            total -= weight(&self.cache.remove(0));
        }
        self.cache.push(page);
        self.cache.last().ok_or(Error::PageSize)
    }

    /// Dimensions de la page en points, rotation comprise.
    fn page_size(&self, index: usize) -> Result<(f32, f32), Error> {
        let (width, height) = match &self.kind {
            Kind::Pdf(pdf) => pdf
                .pages()
                .get(index)
                .ok_or(Error::PageCount(index))?
                .render_dimensions(),
            Kind::Image(_) if index > 0 => return Err(Error::PageCount(index)),
            Kind::Image(image) => {
                let (w, h) = (image.width() as f32, image.height() as f32);
                let scale = A4_LONG_SIDE_PT / w.max(h);
                (w * scale, h * scale)
            }
        };
        let (short, long) = (width.min(height), width.max(height));
        if short.is_finite() && long.is_finite() && short > 0.0 && short / long >= MIN_ASPECT {
            Ok((width, height))
        } else {
            Err(Error::PageSize)
        }
    }

    fn rasterize(&self, index: usize, long_side: u32) -> Result<(Pixmap, u8), Error> {
        match &self.kind {
            Kind::Pdf(pdf) => {
                let page = pdf.pages().get(index).ok_or(Error::PageCount(index))?;
                rasterize_pdf(page, long_side)
            }
            Kind::Image(image) => Ok((photo::resize(image, long_side)?, 0)),
        }
    }
}

fn rasterize_pdf(page: &PdfPage<'_>, long_side: u32) -> Result<(Pixmap, u8), Error> {
    let (width, height) = page.render_dimensions();
    let scale = long_side as f32 / width.max(height);
    let notices = Arc::new(AtomicU8::new(if has_unrendered_field(page) {
        Notice::Form.bit()
    } else {
        0
    }));
    let sink = Arc::clone(&notices);
    let settings = InterpreterSettings {
        warning_sink: Arc::new(move |warning| {
            let notice = match warning {
                InterpreterWarning::ImageDecodeFailure => Notice::Image,
                InterpreterWarning::UnresolvedAnnotationAppearance => Notice::Form,
                _ => Notice::Font,
            };
            sink.fetch_or(notice.bit(), Ordering::Relaxed);
        }),
        ..InterpreterSettings::default()
    };
    let rendered = hayro::render(
        page,
        &RenderCache::new(),
        &settings,
        &RenderSettings::default(),
        &PixmapSettings {
            x_scale: scale,
            y_scale: scale,
            bg_color: WHITE,
        },
    );
    // Le fond est opaque : alpha prémultiplié ou non, les octets sont les mêmes.
    let size = IntSize::from_wh(rendered.width().into(), rendered.height().into())
        .ok_or(Error::PageSize)?;
    let pixels =
        Pixmap::from_vec(rendered.data_as_u8_slice().to_vec(), size).ok_or(Error::PageSize)?;
    Ok((pixels, notices.load(Ordering::Relaxed)))
}

/// Certains logiciels enregistrent la valeur d'un champ de formulaire sans son
/// dessin, en comptant sur le lecteur pour le produire. Le champ paraîtrait
/// vide : mieux vaut prévenir que rendre un document incomplet sans rien dire.
fn has_unrendered_field(page: &PdfPage<'_>) -> bool {
    let Some(annotations) = page.raw().get::<Array<'_>>(b"Annots") else {
        return false;
    };
    annotations.filter_iter::<Dict<'_>>().any(|field| {
        let filled = |dict: &Dict<'_>| match dict.get::<Object<'_>>(b"V") {
            Some(Object::String(text)) => !text.as_bytes().is_empty(),
            Some(Object::Name(_) | Object::Stream(_)) => true,
            _ => false,
        };
        let parent = field.get::<Dict<'_>>(b"Parent");
        !field.contains_key(b"AP") && (filled(&field) || parent.is_some_and(|p| filled(&p)))
    })
}

fn open_pdf(bytes: Vec<u8>) -> Result<Pdf, Error> {
    let pdf = Pdf::new(Arc::new(bytes)).map_err(|e| match e {
        LoadPdfError::Decryption(DecryptionError::PasswordProtected) => Error::PasswordProtected,
        LoadPdfError::Decryption(_) | LoadPdfError::Invalid => Error::Corrupted,
    })?;
    match pdf.pages().len() {
        1..=MAX_PAGES => Ok(pdf),
        n => Err(Error::PageCount(n)),
    }
}
