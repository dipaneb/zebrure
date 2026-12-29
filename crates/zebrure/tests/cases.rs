//! Les fichiers que les gens déposent vraiment (voir `fixtures/generate_cases.py`).

#![allow(clippy::unwrap_used, clippy::panic)]

use std::path::Path;

use image::RgbImage;
use zebrure::{
    Error, Notice, Page, PdfBuilder, Quality, Source, Strength, TextSize, Trace, Watermark,
};

fn case(name: &str) -> Vec<u8> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/cas")
        .join(name);
    std::fs::read(&path).unwrap_or_else(|e| panic!("{} : {e}", path.display()))
}

fn open(name: &str) -> Source {
    Source::open(case(name)).unwrap_or_else(|e| panic!("{name} : {e}"))
}

fn pixels(page: &Page) -> RgbImage {
    image::load_from_memory(&page.jpeg).unwrap().to_rgb8()
}

fn plain(name: &str, index: usize) -> RgbImage {
    pixels(&open(name).preview(index, 900, None).unwrap().0)
}

fn notices(name: &str) -> Vec<Notice> {
    open(name).preview(0, 900, None).unwrap().1
}

/// Retrouve les repères de couleur aux quatre coins : page entière, bon sens.
#[track_caller]
fn assert_upright(name: &str, image: &RgbImage) {
    let (w, h) = image.dimensions();
    let inset = w.min(h) / 14;
    for (label, x, y, expected) in [
        ("haut gauche", inset, inset, [224, 0, 0]),
        ("haut droite", w - inset, inset, [0, 160, 0]),
        ("bas gauche", inset, h - inset, [0, 0, 224]),
        ("bas droite", w - inset, h - inset, [240, 208, 0]),
    ] {
        let found = image.get_pixel(x, y).0;
        // Large tolérance : le CMJN et les compressions déplacent les teintes.
        let close = found.iter().zip(expected).all(|(a, b)| a.abs_diff(b) < 95);
        assert!(close, "{name}, {label} : {found:?} au lieu de {expected:?}");
    }
}

#[test]
fn images_entieres_et_a_l_endroit() {
    for name in [
        "telephone.jpg",
        "iphone.heic",
        "cmjn.jpg",
        "progressif.jpg",
        "palette.png",
        "capture.gif",
        "capture.bmp",
        "scan.tiff",
        "minuscule.png",
    ] {
        let image = plain(name, 0);
        assert!(image.width() > image.height(), "{name}");
        assert_upright(name, &image);
    }
}

#[test]
fn les_huit_orientations_exif() {
    for value in 1..=8 {
        let name = format!("orientation-{value}.jpg");
        let image = plain(&name, 0);
        assert!(image.width() > image.height(), "{name}");
        assert_upright(&name, &image);
    }
}

#[test]
fn images_sans_couleur() {
    for name in ["gris.heic", "gris.jpg", "16-bits.png", "noir-et-blanc.png"] {
        let image = plain(name, 0);
        let (w, h) = image.dimensions();
        // Le coin rouge est sombre, le fond entre les repères est clair.
        assert!(image.get_pixel(w / 20, h / 20).0[0] < 100, "{name}");
        assert!(image.get_pixel(w / 2, h / 20).0[0] > 200, "{name}");
    }
}

#[test]
fn pdf_entiers_et_a_l_endroit() {
    for name in [
        "page-geante.pdf",
        "recadre.pdf",
        "scan-jpeg.pdf",
        "scan-cmjn.pdf",
        "scan-jpeg2000.pdf",
        "formulaire.pdf",
        "calque-masque.pdf",
        "index-casse.pdf",
        "tronque.pdf",
        "octets-avant.pdf",
    ] {
        assert_upright(name, &plain(name, 0));
        assert_eq!(notices(name), [], "{name}");
    }
}

#[test]
fn fax_noir_et_blanc() {
    let image = plain("scan-fax-g4.pdf", 0);
    let (w, h) = image.dimensions();
    assert!(image.get_pixel(w / 20, h / 20).0[0] < 60);
    assert!(image.get_pixel(w / 2, h / 20).0[0] > 200);
}

#[test]
fn chaque_page_garde_son_format() {
    let source = open("formats-melanges.pdf");
    let mark = Watermark::new("Dossier", Strength::Medium, 1).unwrap();
    let mut pdf = PdfBuilder::new();
    for index in 0..source.page_count() {
        pdf.push(&source.stamp(index, &mark, Quality::Compact).unwrap());
    }
    let mut result = Source::open(pdf.finish().unwrap()).unwrap();
    let expected = [
        (595., 842.),
        (842., 595.),
        (842., 1191.),
        (243., 153.),
        (612., 792.),
    ];
    assert_eq!(result.page_count(), expected.len());
    for (index, (w, h)) in expected.into_iter().enumerate() {
        let (page, _) = result.preview(index, 400, None).unwrap();
        assert!(
            (page.width_pt - w).abs() < 1.0 && (page.height_pt - h).abs() < 1.0,
            "{index}"
        );
    }
}

#[test]
fn les_champs_de_formulaire_sont_visibles_ou_signales() {
    let dark = |name| {
        let image = plain(name, 0);
        let (w, h) = image.dimensions();
        // Zone du champ : x 150 à 450, y 500 à 560 sur une page A4.
        let (x0, x1) = (w * 150 / 595, w * 450 / 595);
        let (y0, y1) = (h * (842 - 560) / 842, h * (842 - 500) / 842);
        (y0..y1)
            .flat_map(|y| (x0..x1).map(move |x| (x, y)))
            .filter(|&(x, y)| image.get_pixel(x, y).0[1] < 90)
            .count()
    };
    assert!(dark("formulaire.pdf") > 300);
    assert!(dark("formulaire-sans-apparence.pdf") < 20);
    assert_eq!(notices("formulaire-sans-apparence.pdf"), [Notice::Form]);
}

#[test]
fn une_image_illisible_est_signalee() {
    assert_eq!(notices("image-abimee.pdf"), [Notice::Image]);
}

#[test]
fn les_metadonnees_sont_reconnues_puis_perdues() {
    for name in ["telephone.jpg", "iphone.heic"] {
        let source = open(name);
        assert_eq!(
            source.traces(),
            [
                Trace::Location,
                Trace::Device,
                Trace::Author,
                Trace::Date,
                Trace::Software
            ],
            "{name}"
        );
        let mark = Watermark::new("Dossier", Strength::Medium, 1).unwrap();
        let page = source.stamp(0, &mark, Quality::Standard).unwrap();
        for secret in ["Exif", "MarqueTest", "AUTEUR-SECRET", "LogicielTest"] {
            let found = page
                .jpeg
                .windows(secret.len())
                .any(|w| w == secret.as_bytes());
            assert!(!found, "{name} : {secret}");
        }
    }
    assert_eq!(open("capture.bmp").traces(), []);
}

#[test]
fn les_refus_sont_precis() {
    for (name, error) in [
        ("201-pages.pdf", Error::PageCount(201)),
        ("scan-2-pages.tiff", Error::MultiPageTiff),
        ("photo.avif", Error::UnsupportedFormat),
    ] {
        assert_eq!(Source::open(case(name)).err(), Some(error), "{name}");
    }
    assert_eq!(
        open("bandeau.png").preview(0, 900, None).err(),
        Some(Error::PageSize)
    );
}

#[test]
fn la_qualite_change_le_poids_pas_le_format() {
    let source = open("scan-jpeg.pdf");
    let mark = Watermark::new("Dossier de location", Strength::Medium, 1).unwrap();
    let [light, standard, high] = [Quality::Compact, Quality::Standard, Quality::High]
        .map(|q| source.stamp(0, &mark, q).unwrap());
    assert!(light.jpeg.len() * 2 < standard.jpeg.len());
    assert!(standard.jpeg.len() < high.jpeg.len());
    assert!(light.width_px < standard.width_px && standard.width_px < high.width_px);
    assert_eq!(light.width_pt, high.width_pt);
}

#[test]
fn la_taille_du_texte_change_le_motif() {
    let mut source = open("scan-jpeg.pdf");
    let mut ink = |size| {
        let mark = Watermark::new("Dossier", Strength::Medium, 1)
            .unwrap()
            .with_size(size);
        source.preview(0, 900, Some(&mark)).unwrap().0.jpeg
    };
    let [small, medium, large] = [TextSize::Small, TextSize::Medium, TextSize::Large].map(&mut ink);
    assert!(small != medium && medium != large);
}

/// L'aperçu montre le motif exact de l'export, à la résolution près.
#[test]
fn l_apercu_est_fidele_a_l_export() {
    let mut source = open("scan-jpeg.pdf");
    let mark = |seed| Watermark::new("Dossier de location", Strength::Strong, seed).unwrap();
    let preview = pixels(&source.preview(0, 800, Some(&mark(9))).unwrap().0);
    let distance = |seed| {
        let export = pixels(&source.stamp(0, &mark(seed), Quality::Standard).unwrap());
        let filter = image::imageops::FilterType::Triangle;
        let export = image::imageops::resize(&export, preview.width(), preview.height(), filter);
        let pairs = preview.as_raw().iter().zip(export.as_raw());
        pairs.map(|(a, b)| u64::from(a.abs_diff(*b))).sum::<u64>()
    };
    let (same, other) = (distance(9), distance(10));
    assert!(same * 3 < other, "{same} contre {other}");
}
