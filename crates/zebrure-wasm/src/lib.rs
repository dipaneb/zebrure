//! Pont entre le moteur et le navigateur. Les erreurs traversent la frontière
//! sous la forme `code` ou `code: détail`, voir [`zebrure::Error`].

use wasm_bindgen::prelude::*;
use zebrure::{Error, PdfBuilder, Source, Strength, Watermark};

fn js_error(error: Error) -> JsError {
    JsError::new(&error.to_string())
}

#[wasm_bindgen]
pub struct Mark(Watermark);

#[wasm_bindgen]
impl Mark {
    /// `strength` : 0 discret, 1 normal, 2 fort.
    #[wasm_bindgen(constructor)]
    pub fn new(text: &str, strength: u8, seed: u64) -> Result<Mark, JsError> {
        let strength = match strength {
            0 => Strength::Light,
            1 => Strength::Medium,
            _ => Strength::Strong,
        };
        Watermark::new(text, strength, seed)
            .map(Mark)
            .map_err(js_error)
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

    /// Aperçu JPEG d'une page.
    pub fn preview(
        &mut self,
        index: usize,
        long_side: u32,
        mark: Option<Mark>,
    ) -> Result<Vec<u8>, JsError> {
        self.0
            .preview(index, long_side, mark.as_ref().map(|m| &m.0))
            .map(|page| page.jpeg)
            .map_err(js_error)
    }
}

#[wasm_bindgen]
#[derive(Default)]
pub struct Export(PdfBuilder);

#[wasm_bindgen]
impl Export {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn add(
        &mut self,
        document: &mut Document,
        index: usize,
        mark: &Mark,
    ) -> Result<(), JsError> {
        let page = document.0.stamp(index, &mark.0).map_err(js_error)?;
        self.0.push(&page);
        Ok(())
    }

    pub fn finish(self) -> Result<Vec<u8>, JsError> {
        self.0.finish().map_err(js_error)
    }
}
