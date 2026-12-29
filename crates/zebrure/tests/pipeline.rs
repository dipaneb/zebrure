//! Du fichier source au PDF final, sur des documents fictifs
//! (voir `fixtures/generate.py`).
#![allow(clippy::unwrap_used)]

use image::{GenericImageView, Rgba};
use zebrure::{Error, Page, PdfBuilder, Quality, Source, Strength, Watermark};

macro_rules! fixture {
    ($name:literal) => {
        include_bytes!(concat!("fixtures/", $name)).to_vec()
    };
}

fn mark() -> Watermark {
    Watermark::new("Dossier de location – Agence Test", Strength::Medium, 42).unwrap()
}

fn export(bytes: Vec<u8>) -> Vec<u8> {
    let source = Source::open(bytes).unwrap();
    let mut pdf = PdfBuilder::new();
    for index in 0..source.page_count() {
        pdf.push(&source.stamp(index, &mark(), Quality::Standard).unwrap());
    }
    pdf.finish().unwrap()
}

fn contains(haystack: &[u8], needle: &str) -> bool {
    haystack
        .windows(needle.len())
        .any(|w| w == needle.as_bytes())
}

fn pixel(page: &Page, x: f32, y: f32) -> Rgba<u8> {
    let image = image::load_from_memory(&page.jpeg).unwrap();
    let (w, h) = image.dimensions();
    image.get_pixel((x * w as f32) as u32, (y * h as f32) as u32)
}

fn error(bytes: Vec<u8>) -> Error {
    Source::open(bytes).err().unwrap()
}

#[test]
fn pdf_aplati_page_a_page() {
    let result = export(fixture!("bulletin.pdf"));
    let mut reopened = Source::open(result.clone()).unwrap();
    assert_eq!(reopened.page_count(), 2);
    let page = reopened.preview(1, 800, None).unwrap().0;
    assert!((page.width_pt - 595.3).abs() < 1.0 && (page.height_pt - 841.9).abs() < 1.0);
    // Une image par page et aucune police : le texte n'existe plus que
    // sous forme de pixels.
    assert!(contains(&result, "/DCTDecode"));
    assert!(!contains(&result, "/Font"));
}

#[test]
fn aucune_metadonnee_ne_survit() {
    let source = fixture!("bulletin.pdf");
    assert!(contains(&source, "TITRE-SECRET"));
    let result = export(source);
    for trace in [
        "TITRE-SECRET",
        "AUTEUR-SECRET",
        "/Info",
        "/Author",
        "/CreationDate",
    ] {
        assert!(!contains(&result, trace), "{trace}");
    }

    let photo = fixture!("photo-couchee.jpg");
    assert!(contains(&photo, "DESCRIPTION-SECRETE"));
    let result = export(photo);
    assert!(!contains(&result, "DESCRIPTION-SECRETE"));
    assert!(!contains(&result, "Exif"));
}

#[test]
fn le_filigrane_est_dans_les_pixels() {
    let mut source = Source::open(fixture!("bulletin.pdf")).unwrap();
    let plain = source.preview(0, 1000, None).unwrap().0;
    let marked = source.preview(0, 1000, Some(&mark())).unwrap().0;
    let (a, b) = (
        image::load_from_memory(&plain.jpeg).unwrap().to_luma8(),
        image::load_from_memory(&marked.jpeg).unwrap().to_luma8(),
    );
    let changed = a
        .pixels()
        .zip(b.pixels())
        .filter(|(a, b)| a.0[0].abs_diff(b.0[0]) > 30)
        .count();
    let share = changed as f32 / (a.width() * a.height()) as f32;
    assert!((0.04..0.35).contains(&share), "{share}");
}

#[test]
fn respecte_la_rotation_des_pdf() {
    let source = Source::open(fixture!("tourne.pdf")).unwrap();
    let page = source.stamp(0, &mark(), Quality::Standard).unwrap();
    assert!(page.width_pt > page.height_pt);
    assert!(page.width_px > page.height_px);
}

#[test]
fn redresse_les_photos() {
    let mut source = Source::open(fixture!("photo-couchee.jpg")).unwrap();
    let page = source.preview(0, 900, None).unwrap().0;
    assert!(page.height_px > page.width_px);
    // Le repère rouge, en haut à gauche du fichier, passe en haut à droite.
    let Rgba([r, g, _, _]) = pixel(&page, 0.97, 0.02);
    assert!(r > 200 && g < 60, "{r} {g}");
}

#[test]
fn la_transparence_devient_blanche() {
    let mut source = Source::open(fixture!("transparent.png")).unwrap();
    let page = source.preview(0, 900, None).unwrap().0;
    let Rgba([r, g, b, _]) = pixel(&page, 0.95, 0.92);
    assert!(r > 245 && g > 245 && b > 245, "{r} {g} {b}");
}

#[test]
fn accepte_webp_et_pdf_a_droits_restreints() {
    assert!(!export(fixture!("carte.webp")).is_empty());
    assert_eq!(
        Source::open(fixture!("restreint.pdf"))
            .unwrap()
            .page_count(),
        2
    );
}

#[test]
fn explique_les_refus() {
    assert_eq!(error(fixture!("protege.pdf")), Error::PasswordProtected);
    assert_eq!(error(b"bonjour".to_vec()), Error::UnsupportedFormat);
    assert_eq!(error(Vec::new()), Error::UnsupportedFormat);
    assert_eq!(
        error(b"%PDF-1.7 rien de valable".to_vec()),
        Error::Corrupted
    );
    let mut cut = fixture!("photo-couchee.jpg");
    cut.truncate(200);
    assert_eq!(error(cut), Error::Corrupted);
}

#[test]
fn refuse_une_image_demesuree_sans_la_decoder() {
    // PNG 60 000 x 60 000 : l'en-tête suffit à le refuser.
    let mut png = fixture!("transparent.png");
    png[16..20].copy_from_slice(&60_000u32.to_be_bytes());
    png[20..24].copy_from_slice(&60_000u32.to_be_bytes());
    let crc = crc32(&png[12..29]);
    png[29..33].copy_from_slice(&crc.to_be_bytes());
    assert_eq!(error(png), Error::ImageTooLarge);
}

#[test]
fn page_inexistante_et_export_vide() {
    let source = Source::open(fixture!("carte.webp")).unwrap();
    assert_eq!(
        source.stamp(1, &mark(), Quality::Standard).err(),
        Some(Error::PageCount(1))
    );
    assert_eq!(PdfBuilder::new().finish().err(), Some(Error::PageCount(0)));
}

fn crc32(bytes: &[u8]) -> u32 {
    !bytes.iter().fold(!0, |crc, byte| {
        (0..8).fold(crc ^ u32::from(*byte), |c, _| {
            (c >> 1) ^ (0xEDB8_8320 & (c & 1).wrapping_neg())
        })
    })
}
