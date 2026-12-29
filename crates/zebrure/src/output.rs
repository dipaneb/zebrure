use jpeg_encoder::{ColorType, Encoder};
use pdf_writer::{Content, Filter, Finish, Name, Pdf, Rect, Ref};
use tiny_skia::Pixmap;

use crate::Error;

/// Compromis entre finesse et poids du fichier produit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Quality {
    /// Pour les formulaires qui limitent la taille des pièces jointes.
    Compact,
    #[default]
    Standard,
    /// Pour l'impression ou les petits caractères.
    High,
}

impl Quality {
    pub(crate) fn dpi(self) -> f32 {
        match self {
            Self::Compact => 120.0,
            Self::Standard => 200.0,
            Self::High => 300.0,
        }
    }

    /// Bornes du grand côté d'une page, en pixels : assez pour qu'une petite
    /// carte reste nette, pas assez pour épuiser la mémoire du navigateur.
    pub(crate) fn long_side(self) -> (f32, f32) {
        match self {
            Self::Compact => (1100.0, 1800.0),
            Self::Standard => (1600.0, 3300.0),
            Self::High => (2400.0, 4200.0),
        }
    }

    fn jpeg(self) -> u8 {
        match self {
            Self::Compact => 68,
            Self::Standard => 85,
            Self::High => 92,
        }
    }
}

/// Une page aplatie : une image JPEG et sa taille d'impression.
pub struct Page {
    pub jpeg: Vec<u8>,
    pub width_px: u16,
    pub height_px: u16,
    pub width_pt: f32,
    pub height_pt: f32,
}

impl Page {
    pub(crate) fn encode(
        pixels: &Pixmap,
        width_pt: f32,
        height_pt: f32,
        quality: Quality,
    ) -> Result<Self, Error> {
        let width_px = u16::try_from(pixels.width()).map_err(|_| Error::PageSize)?;
        let height_px = u16::try_from(pixels.height()).map_err(|_| Error::PageSize)?;
        let mut jpeg = Vec::new();
        Encoder::new(&mut jpeg, quality.jpeg())
            .encode(pixels.data(), width_px, height_px, ColorType::Rgba)
            .map_err(|_| Error::PageSize)?;
        Ok(Self {
            jpeg,
            width_px,
            height_px,
            width_pt,
            height_pt,
        })
    }
}

const CATALOG: Ref = Ref::new(1);
const PAGE_TREE: Ref = Ref::new(2);
const FIRST_FREE: i32 = 3;

/// Assemble des [`Page`] en un PDF qui ne contient que des images : ni titre,
/// ni auteur, ni date, ni identifiant.
pub struct PdfBuilder {
    pdf: Pdf,
    pages: Vec<Ref>,
    next: i32,
}

impl Default for PdfBuilder {
    fn default() -> Self {
        Self::new()
    }
}

impl PdfBuilder {
    pub fn new() -> Self {
        Self {
            pdf: Pdf::new(),
            pages: Vec::new(),
            next: FIRST_FREE,
        }
    }

    pub fn push(&mut self, page: &Page) {
        let [page_id, image_id, content_id] = [0, 1, 2].map(|i| Ref::new(self.next + i));
        self.next += 3;
        self.pages.push(page_id);

        let image_name = Name(b"P");
        let mut dict = self.pdf.page(page_id);
        dict.media_box(Rect::new(0.0, 0.0, page.width_pt, page.height_pt));
        dict.parent(PAGE_TREE);
        dict.contents(content_id);
        dict.resources().x_objects().pair(image_name, image_id);
        dict.finish();

        let mut image = self.pdf.image_xobject(image_id, &page.jpeg);
        image.filter(Filter::DctDecode);
        image.width(page.width_px.into());
        image.height(page.height_px.into());
        image.color_space().device_rgb();
        image.bits_per_component(8);
        image.finish();

        let mut content = Content::new();
        content.transform([page.width_pt, 0.0, 0.0, page.height_pt, 0.0, 0.0]);
        content.x_object(image_name);
        self.pdf.stream(content_id, &content.finish());
    }

    pub fn finish(mut self) -> Result<Vec<u8>, Error> {
        if self.pages.is_empty() {
            return Err(Error::PageCount(0));
        }
        self.pdf.catalog(CATALOG).pages(PAGE_TREE);
        let count =
            i32::try_from(self.pages.len()).map_err(|_| Error::PageCount(self.pages.len()))?;
        self.pdf
            .pages(PAGE_TREE)
            .kids(self.pages.iter().copied())
            .count(count);
        Ok(self.pdf.finish())
    }
}
