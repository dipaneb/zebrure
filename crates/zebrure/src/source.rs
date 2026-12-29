use std::io::Cursor;
use std::sync::Arc;

use hayro::hayro_interpret::InterpreterSettings;
use hayro::hayro_syntax::{DecryptionError, LoadPdfError, Pdf};
use hayro::vello_cpu::color::palette::css::WHITE;
use hayro::{PixmapSettings, RenderCache, RenderSettings};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits, imageops::FilterType};
use tiny_skia::{IntSize, Pixmap};

use crate::{Error, MAX_IMAGE_PIXELS, MAX_PAGES, Page, Watermark};

const TARGET_DPI: f32 = 200.0;
const POINTS_PER_INCH: f32 = 72.0;
/// Grand côté d'une page A4, utilisé comme format de sortie des images.
const A4_LONG_SIDE_PT: f32 = 842.0;
/// Bornes du grand côté d'une page exportée, en pixels : assez pour qu'une
/// petite carte reste nette, pas assez pour épuiser la mémoire du navigateur.
const MIN_LONG_SIDE_PX: f32 = 1600.0;
const MAX_LONG_SIDE_PX: f32 = 3300.0;
/// En dessous, la page est trop étroite pour porter un filigrane.
const MIN_SHORT_SIDE_PX: f32 = 32.0;

/// Un document ouvert, prêt à être rendu page par page.
pub struct Source {
    kind: Kind,
    /// Dernière page rendue sans filigrane. Évite de tout recalculer quand
    /// seul le texte change dans l'aperçu.
    cache: Option<CachedPage>,
}

enum Kind {
    Pdf(Pdf),
    Image(Pixmap),
}

struct CachedPage {
    index: usize,
    long_side: u32,
    pixels: Pixmap,
}

impl Source {
    /// Ouvre un PDF, un JPEG, un PNG ou un WebP. Le format est déduit du
    /// contenu, jamais de l'extension.
    pub fn open(bytes: Vec<u8>) -> Result<Self, Error> {
        // La norme tolère quelques octets avant l'en-tête.
        let head = &bytes[..bytes.len().min(1024)];
        let kind = if head.windows(5).any(|w| w == b"%PDF-") {
            Kind::Pdf(open_pdf(bytes)?)
        } else {
            Kind::Image(open_image(&bytes)?)
        };
        Ok(Self { kind, cache: None })
    }

    pub fn page_count(&self) -> usize {
        match &self.kind {
            Kind::Pdf(pdf) => pdf.pages().len(),
            Kind::Image(_) => 1,
        }
    }

    /// Page à la résolution d'export, filigrane incrusté.
    pub fn stamp(&mut self, index: usize, watermark: &Watermark) -> Result<Page, Error> {
        let (width, height) = self.page_size(index)?;
        let long = width.max(height);
        let target =
            (long * TARGET_DPI / POINTS_PER_INCH).clamp(MIN_LONG_SIDE_PX, MAX_LONG_SIDE_PX);
        self.render(index, target as u32, Some(watermark))
    }

    /// Page réduite à `long_side` pixels, avec ou sans filigrane.
    pub fn preview(
        &mut self,
        index: usize,
        long_side: u32,
        watermark: Option<&Watermark>,
    ) -> Result<Page, Error> {
        self.render(
            index,
            long_side.clamp(200, MAX_LONG_SIDE_PX as u32),
            watermark,
        )
    }

    fn render(
        &mut self,
        index: usize,
        long_side: u32,
        watermark: Option<&Watermark>,
    ) -> Result<Page, Error> {
        let (width_pt, height_pt) = self.page_size(index)?;
        let mut pixels = match &self.cache {
            Some(c) if c.index == index && c.long_side == long_side => c.pixels.clone(),
            _ => {
                let pixels = self.rasterize(index, long_side)?;
                self.cache = Some(CachedPage {
                    index,
                    long_side,
                    pixels: pixels.clone(),
                });
                pixels
            }
        };
        if let Some(watermark) = watermark {
            watermark.burn(&mut pixels, index as u64);
        }
        Page::encode(&pixels, width_pt, height_pt)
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
        let usable = short.is_finite()
            && long.is_finite()
            && short > 0.0
            && short / long * MIN_LONG_SIDE_PX >= MIN_SHORT_SIDE_PX;
        if usable {
            Ok((width, height))
        } else {
            Err(Error::PageSize)
        }
    }

    fn rasterize(&self, index: usize, long_side: u32) -> Result<Pixmap, Error> {
        match &self.kind {
            Kind::Pdf(pdf) => {
                let page = pdf.pages().get(index).ok_or(Error::PageCount(index))?;
                let (width, height) = page.render_dimensions();
                let scale = long_side as f32 / width.max(height);
                let rendered = hayro::render(
                    page,
                    &RenderCache::new(),
                    &InterpreterSettings::default(),
                    &RenderSettings::default(),
                    &PixmapSettings {
                        x_scale: scale,
                        y_scale: scale,
                        bg_color: WHITE,
                    },
                );
                // Le fond est opaque : alpha prémultiplié ou non, les octets
                // sont les mêmes.
                let size = IntSize::from_wh(rendered.width().into(), rendered.height().into())
                    .ok_or(Error::PageSize)?;
                Pixmap::from_vec(rendered.data_as_u8_slice().to_vec(), size).ok_or(Error::PageSize)
            }
            Kind::Image(image) => {
                let ratio = long_side as f32 / image.width().max(image.height()) as f32;
                let width = ((image.width() as f32 * ratio) as u32).max(1);
                let height = ((image.height() as f32 * ratio) as u32).max(1);
                let buffer = image::RgbaImage::from_raw(
                    image.width(),
                    image.height(),
                    image.data().to_vec(),
                )
                .ok_or(Error::Corrupted)?;
                let resized = image::imageops::resize(&buffer, width, height, FilterType::Triangle);
                let size = IntSize::from_wh(width, height).ok_or(Error::PageSize)?;
                Pixmap::from_vec(resized.into_raw(), size).ok_or(Error::PageSize)
            }
        }
    }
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

fn open_image(bytes: &[u8]) -> Result<Pixmap, Error> {
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| Error::Corrupted)?;
    if !matches!(
        reader.format(),
        Some(ImageFormat::Jpeg | ImageFormat::Png | ImageFormat::WebP)
    ) {
        return Err(Error::UnsupportedFormat);
    }
    let mut limits = Limits::default();
    limits.max_alloc = Some(MAX_IMAGE_PIXELS * 8);
    reader.limits(limits);

    let mut decoder = reader.into_decoder().map_err(|_| Error::Corrupted)?;
    let (width, height) = decoder.dimensions();
    if u64::from(width) * u64::from(height) > MAX_IMAGE_PIXELS {
        return Err(Error::ImageTooLarge);
    }
    // Les photos de téléphone sont souvent stockées couchées, avec leur sens
    // de lecture dans les métadonnées EXIF.
    let orientation = decoder.orientation().map_err(|_| Error::Corrupted)?;
    let mut image = DynamicImage::from_decoder(decoder).map_err(|_| Error::Corrupted)?;
    image.apply_orientation(orientation);

    let limit = MAX_LONG_SIDE_PX as u32;
    if image.width().max(image.height()) > limit {
        image = image.resize(limit, limit, FilterType::Triangle);
    }

    let mut rgba = image.into_rgba8();
    for pixel in rgba.pixels_mut() {
        let [r, g, b, a] = pixel.0;
        if a < 255 {
            let on_white =
                |c: u8| ((u16::from(c) * u16::from(a) + 255 * u16::from(255 - a)) / 255) as u8;
            pixel.0 = [on_white(r), on_white(g), on_white(b), 255];
        }
    }
    let size = IntSize::from_wh(rgba.width(), rgba.height()).ok_or(Error::PageSize)?;
    Pixmap::from_vec(rgba.into_raw(), size).ok_or(Error::PageSize)
}
