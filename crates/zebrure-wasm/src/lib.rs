//! Pont entre le moteur et le navigateur. Les erreurs traversent la frontière
//! sous la forme `code` ou `code: détail`, voir [`zebrure::Error`].

use wasm_bindgen::prelude::*;
use zebrure::{Error, Page, PdfBuilder, Quality, Source, Strength, TextSize, Watermark};

fn js_error(error: Error) -> JsError {
    JsError::new(&error.to_string())
}

#[wasm_bindgen]
pub struct Mark(Watermark);

#[wasm_bindgen]
impl Mark {
    /// `strength` : 0 discret, 1 normal, 2 fort. `size` : 0 petit, 1 moyen, 2 grand.
    #[wasm_bindgen(constructor)]
    pub fn new(text: &str, strength: u8, size: u8, seed: u64) -> Result<Mark, JsError> {
        let strength = match strength {
            0 => Strength::Light,
            1 => Strength::Medium,
            _ => Strength::Strong,
        };
        let size = match size {
            0 => TextSize::Small,
            1 => TextSize::Medium,
            _ => TextSize::Large,
        };
        Watermark::new(text, strength, seed)
            .map(|w| Mark(w.with_size(size)))
            .map_err(js_error)
    }
}

/// Page aplatie. Voyage d'un worker à l'autre sous forme de champs simples.
#[wasm_bindgen]
pub struct Sheet {
    page: Page,
    notices: Vec<String>,
}

#[wasm_bindgen]
impl Sheet {
    #[wasm_bindgen(getter)]
    pub fn jpeg(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.page.jpeg)
    }
    #[wasm_bindgen(getter, js_name = widthPx)]
    pub fn width_px(&self) -> u16 {
        self.page.width_px
    }
    #[wasm_bindgen(getter, js_name = heightPx)]
    pub fn height_px(&self) -> u16 {
        self.page.height_px
    }
    #[wasm_bindgen(getter, js_name = widthPt)]
    pub fn width_pt(&self) -> f32 {
        self.page.width_pt
    }
    #[wasm_bindgen(getter, js_name = heightPt)]
    pub fn height_pt(&self) -> f32 {
        self.page.height_pt
    }
    #[wasm_bindgen(getter)]
    pub fn notices(&self) -> Vec<String> {
        self.notices.clone()
    }
}

#[wasm_bindgen]
pub struct Document(Source);

#[wasm_bindgen]
impl Document {
    #[wasm_bindgen(constructor)]
    pub fn new(bytes: Vec<u8>) -> Result<Document, JsError> {
        Source::open(bytes).map(Document).map_err(js_error)
    }

    #[wasm_bindgen(getter, js_name = pageCount)]
    pub fn page_count(&self) -> usize {
        self.0.page_count()
    }

    #[wasm_bindgen(getter)]
    pub fn traces(&self) -> Vec<String> {
        self.0.traces().iter().map(|t| t.code().into()).collect()
    }

    /// Aperçu d'une page.
    pub fn preview(
        &mut self,
        index: usize,
        long_side: u32,
        mark: Option<Mark>,
    ) -> Result<Sheet, JsError> {
        let (page, notices) = self
            .0
            .preview(index, long_side, mark.as_ref().map(|m| &m.0))
            .map_err(js_error)?;
        let notices = notices.iter().map(|n| n.code().into()).collect();
        Ok(Sheet { page, notices })
    }

    /// Page définitive. `quality` : 0 légère, 1 standard, 2 haute.
    pub fn stamp(&self, index: usize, mark: &Mark, quality: u8) -> Result<Sheet, JsError> {
        let quality = match quality {
            0 => Quality::Compact,
            1 => Quality::Standard,
            _ => Quality::High,
        };
        let page = self.0.stamp(index, &mark.0, quality).map_err(js_error)?;
        Ok(Sheet {
            page,
            notices: Vec::new(),
        })
    }
}

/// Assemble des pages dans l'ordre où elles sont ajoutées.
#[wasm_bindgen]
#[derive(Default)]
pub struct Binder(PdfBuilder);

#[wasm_bindgen]
impl Binder {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn add(
        &mut self,
        jpeg: Vec<u8>,
        width_px: u16,
        height_px: u16,
        width_pt: f32,
        height_pt: f32,
    ) {
        self.0.push(&Page {
            jpeg,
            width_px,
            height_px,
            width_pt,
            height_pt,
        });
    }

    pub fn finish(self) -> Result<Vec<u8>, JsError> {
        self.0.finish().map_err(js_error)
    }
}
