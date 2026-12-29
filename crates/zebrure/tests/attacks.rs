//! Attaques simples contre le filigrane, celles qu'un fraudeur fait en
//! quelques clics. Une IA de retouche reste hors de portée de ces garanties.

#![allow(clippy::unwrap_used)]

use image::{GrayImage, RgbImage};
use zebrure::{Source, Strength, Watermark};

const ALL: [Strength; 3] = [Strength::Light, Strength::Medium, Strength::Strong];
const SIDE: u32 = 1600;

fn render(index: usize, strength: Option<Strength>, seed: u64) -> RgbImage {
    let bytes = include_bytes!("fixtures/bulletin.pdf").to_vec();
    let mark =
        strength.map(|s| Watermark::new("Dossier de location, agence Test", s, seed).unwrap());
    let page = Source::open(bytes)
        .unwrap()
        .preview(index, SIDE, mark.as_ref())
        .unwrap()
        .0;
    image::load_from_memory(&page.jpeg).unwrap().to_rgb8()
}

fn gray(image: &RgbImage) -> GrayImage {
    image::imageops::grayscale(image)
}

/// Part des cases vides du document où `is_ink` voit encore le filigrane.
fn coverage(plain: &GrayImage, is_ink: impl Fn(u32, u32) -> bool) -> f32 {
    const CELL: u32 = 160;
    let (mut blank, mut marked) = (0, 0);
    for cy in 0..plain.height() / CELL {
        for cx in 0..plain.width() / CELL {
            let pixels = || {
                (0..CELL).flat_map(move |y| (0..CELL).map(move |x| (cx * CELL + x, cy * CELL + y)))
            };
            if pixels().all(|(x, y)| plain.get_pixel(x, y).0[0] > 200) {
                blank += 1;
                marked += u32::from(pixels().filter(|&(x, y)| is_ink(x, y)).count() > 40);
            }
        }
    }
    assert!(blank > 20, "{blank}");
    marked as f32 / blank as f32
}

/// Part du texte du document encore présente sous le seuil.
fn text_kept(plain: &GrayImage, marked: &GrayImage, threshold: u8) -> f32 {
    let (mut text, mut kept) = (0u32, 0u32);
    for (p, m) in plain.pixels().zip(marked.pixels()) {
        if p.0[0] < 100 {
            text += 1;
            kept += u32::from(m.0[0] < threshold);
        }
    }
    kept as f32 / text as f32
}

#[test]
fn le_contraste_ne_separe_pas_le_filigrane_du_texte() {
    let plain = gray(&render(0, None, 0));
    for strength in ALL {
        let marked = gray(&render(0, Some(strength), 5));
        let mut tried = 0;
        for threshold in (50..=230).step_by(10) {
            if text_kept(&plain, &marked, threshold) < 0.85 {
                continue;
            }
            tried += 1;
            let left = coverage(&plain, |x, y| marked.get_pixel(x, y).0[0] < threshold);
            assert!(left > 0.75, "{strength:?}, seuil {threshold} : {left}");
        }
        assert!(tried > 5);
    }
}

#[test]
fn aucune_couche_de_couleur_n_isole_le_filigrane() {
    let plain = gray(&render(0, None, 0));
    for strength in ALL {
        let marked = render(0, Some(strength), 5);
        for channel in 0..3 {
            let left = coverage(&plain, |x, y| marked.get_pixel(x, y).0[channel] < 130);
            assert!(left > 0.75, "{strength:?}, couche {channel} : {left}");
        }
    }
}

#[test]
fn deux_pages_ne_partagent_pas_de_motif_a_soustraire() {
    let plain = gray(&render(0, None, 0));
    for (a, b) in [
        // Deux pages d'un même envoi, puis deux envois du même document.
        (
            render(0, Some(Strength::Medium), 5),
            render(1, Some(Strength::Medium), 5),
        ),
        (
            render(0, Some(Strength::Medium), 5),
            render(0, Some(Strength::Medium), 6),
        ),
    ] {
        let (a, b) = (gray(&a), gray(&b));
        let (mut either, mut both) = (0u32, 0u32);
        for ((p, a), b) in plain.pixels().zip(a.pixels()).zip(b.pixels()) {
            if p.0[0] > 200 {
                let (a, b) = (a.0[0] < 130, b.0[0] < 130);
                either += u32::from(a || b);
                both += u32::from(a && b);
            }
        }
        let shared = both as f32 / either as f32;
        assert!(shared < 0.12, "{shared}");
    }
}

#[test]
fn le_document_reste_lisible() {
    let plain = gray(&render(0, None, 0));
    for (strength, limit) in ALL.into_iter().zip([0.05, 0.08, 0.13]) {
        let marked = gray(&render(0, Some(strength), 5));
        let dark = coverage_ratio(&plain, &marked);
        assert!(dark < limit, "{strength:?} : {dark}");
    }
}

/// Part du fond clair recouverte par un trait sombre.
fn coverage_ratio(plain: &GrayImage, marked: &GrayImage) -> f32 {
    let background = plain
        .pixels()
        .zip(marked.pixels())
        .filter(|(p, _)| p.0[0] > 200);
    let (total, dark) = background.fold((0u32, 0u32), |(t, d), (_, m)| {
        (t + 1, d + u32::from(m.0[0] < 130))
    });
    dark as f32 / total as f32
}
