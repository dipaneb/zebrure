use std::f32::consts::TAU;

use ab_glyph::{Font, FontRef, OutlineCurve, Point};
use tiny_skia::{Color, FillRule, LineJoin, Paint, Path, PathBuilder, Pixmap, Stroke, Transform};

use crate::{Error, MAX_TEXT_CHARS};

const FONT: &[u8] = include_bytes!("../assets/AtkinsonHyperlegibleNext-Bold.ttf");

/// Présence du filigrane sur la page.
///
/// Le contour reste aussi sombre à tous les niveaux : c'est lui qui résiste à
/// un réglage de contraste. Seuls changent le remplissage, l'épaisseur du trait
/// et l'espace entre les lignes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Strength {
    Light,
    #[default]
    Medium,
    Strong,
}

struct Ink {
    /// Opacité du remplissage.
    fill: f32,
    /// Épaisseur du contour, en fraction de la taille du texte.
    edge: f32,
    /// Distance entre deux lignes, en fraction de la taille du texte.
    pitch: f32,
}

impl Strength {
    fn ink(self) -> Ink {
        let (fill, edge, pitch) = match self {
            Self::Light => (0.08, 0.030, 3.3),
            Self::Medium => (0.20, 0.034, 2.5),
            Self::Strong => (0.36, 0.045, 2.1),
        };
        Ink { fill, edge, pitch }
    }
}

/// Taille des lettres.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum TextSize {
    Small,
    #[default]
    Medium,
    Large,
}

impl TextSize {
    /// Taille du texte rapportée à celle de la page.
    fn ratio(self) -> f32 {
        match self {
            Self::Small => 1.0 / 42.0,
            Self::Medium => 1.0 / 31.0,
            Self::Large => 1.0 / 22.0,
        }
    }
}

/// Opacité du contour, comparable à celle d'un texte imprimé.
const EDGE_OPACITY: f32 = 0.86;

/// Texte répété en diagonale sur toute la page.
///
/// L'angle, l'espacement, l'ondulation et la teinte varient avec `seed`, d'une
/// ligne à l'autre et d'une page à l'autre. Un motif identique partout serait
/// facile à modéliser puis à soustraire automatiquement.
#[derive(Debug, Clone)]
pub struct Watermark {
    text: String,
    strength: Strength,
    size: TextSize,
    seed: u64,
}

impl Watermark {
    pub fn new(text: &str, strength: Strength, seed: u64) -> Result<Self, Error> {
        let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
        if text.is_empty() {
            return Err(Error::EmptyText);
        }
        if text.chars().count() > MAX_TEXT_CHARS {
            return Err(Error::TextTooLong);
        }
        let font = font();
        let mut missing = String::new();
        for c in text.chars() {
            if font.glyph_id(c).0 == 0 && !missing.contains(c) {
                missing.push(c);
            }
        }
        if !missing.is_empty() {
            return Err(Error::UnsupportedCharacters(missing));
        }
        Ok(Self {
            text,
            strength,
            size: TextSize::default(),
            seed,
        })
    }

    pub fn with_size(mut self, size: TextSize) -> Self {
        self.size = size;
        self
    }

    /// Fond le filigrane dans les pixels de la page.
    pub(crate) fn burn(&self, page: &mut Pixmap, page_index: u64) {
        let font = font();
        let mut rng = Rng(self.seed ^ page_index.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let (width, height) = (page.width() as f32, page.height() as f32);
        let size = (width * height).sqrt() * self.size.ratio();
        let line = Line::layout(&font, &self.text, size);

        let angle = -(height.atan2(width).to_degrees().clamp(28.0, 42.0) + rng.range(-3.0, 3.0));
        let to_page = Transform::from_translate(width / 2.0, height / 2.0)
            .pre_concat(Transform::from_rotate(angle));
        let reach = width.hypot(height) / 2.0 + size;
        let gap = size * 1.6;

        let mut v = -reach + rng.range(0.0, size);
        while v < reach {
            let wave = Wave {
                amplitude: size * rng.range(0.10, 0.28),
                frequency: TAU / (size * rng.range(9.0, 15.0)),
                phase: rng.range(0.0, TAU),
            };
            let mut row = PathBuilder::new();
            let mut u = -reach - rng.range(0.0, line.width + gap);
            while u < reach {
                line.trace(&mut row, u, v, &wave, |x, y| {
                    let mut p = tiny_skia::Point::from_xy(x, y);
                    to_page.map_point(&mut p);
                    let margin = size * 2.0;
                    p.x > -margin && p.x < width + margin && p.y > -margin && p.y < height + margin
                });
                u += line.width + gap;
            }
            if let Some(path) = row.finish() {
                self.ink(page, &path, size, to_page, &mut rng);
            }
            v += size * self.strength.ink().pitch * rng.range(0.92, 1.08);
        }
    }

    /// Un liseré clair sous une encre sombre : la ligne reste lisible sur une
    /// zone blanche comme sur une photo foncée.
    fn ink(&self, page: &mut Pixmap, path: &Path, size: f32, transform: Transform, rng: &mut Rng) {
        let ink = self.strength.ink();
        let opacity = ink.fill * rng.range(0.88, 1.12);
        let mut paint = Paint {
            anti_alias: true,
            ..Paint::default()
        };
        let stroke = Stroke {
            width: size * 0.09,
            line_join: LineJoin::Round,
            ..Stroke::default()
        };
        paint.set_color(rgba([1.0, 1.0, 1.0], 0.35));
        page.stroke_path(path, &paint, &stroke, transform, None);

        // Gris presque neutre : une couleur franche s'isolerait d'un simple
        // filtre sur un document en noir et blanc.
        let grey = rng.range(0.10, 0.26);
        let tint = [0, 1, 2].map(|_| grey + rng.range(-0.05, 0.05));
        paint.set_color(rgba(tint, opacity));
        page.fill_path(path, &paint, FillRule::Winding, transform, None);

        // Un filigrane seulement pâle s'efface d'un réglage de contraste, qui
        // blanchit tout ce qui est plus clair que le texte. Ce contour fin est
        // aussi sombre qu'un texte imprimé : le même réglage le conserve.
        let edge = Stroke {
            // Jamais sous 1,2 pixel à l'export ; plus fin seulement en vignette.
            width: (size * ink.edge).max((size * 0.05).min(1.2)),
            line_join: LineJoin::Round,
            ..Stroke::default()
        };
        let dark = rng.range(0.02, 0.14);
        let tint = [0, 1, 2].map(|_| dark + rng.range(-0.02, 0.06));
        let opacity = EDGE_OPACITY * rng.range(0.96, 1.04);
        paint.set_color(rgba(tint, opacity));
        page.stroke_path(path, &paint, &edge, transform, None);
    }
}

fn rgba([r, g, b]: [f32; 3], a: f32) -> Color {
    let unit = |c: f32| c.clamp(0.0, 1.0);
    Color::from_rgba(unit(r), unit(g), unit(b), unit(a)).unwrap_or(Color::BLACK)
}

fn font() -> FontRef<'static> {
    // La police est embarquée dans le binaire et couverte par les tests.
    #[allow(clippy::expect_used)]
    FontRef::try_from_slice(FONT).expect("police embarquée valide")
}

struct Wave {
    amplitude: f32,
    frequency: f32,
    phase: f32,
}

impl Wave {
    fn offset(&self, u: f32) -> f32 {
        self.amplitude * (u * self.frequency + self.phase).sin()
    }

    fn slope(&self, u: f32) -> f32 {
        self.amplitude * self.frequency * (u * self.frequency + self.phase).cos()
    }
}

/// Le texte mis en forme une fois, à la taille voulue.
struct Line {
    glyphs: Vec<(f32, Vec<OutlineCurve>)>,
    width: f32,
    /// Pixels par unité de police.
    scale: f32,
}

impl Line {
    fn layout(font: &FontRef<'_>, text: &str, size: f32) -> Self {
        let scale = size / font.units_per_em().unwrap_or(1000.0);
        let mut glyphs = Vec::new();
        let mut x = 0.0;
        let mut previous = None;
        for c in text.chars() {
            let id = font.glyph_id(c);
            if let Some(previous) = previous {
                x += font.kern_unscaled(previous, id) * scale;
            }
            if let Some(outline) = font.outline(id) {
                glyphs.push((x, outline.curves));
            }
            x += font.h_advance_unscaled(id) * scale;
            previous = Some(id);
        }
        Self {
            glyphs,
            width: x,
            scale,
        }
    }

    /// Ajoute la ligne au tracé, chaque lettre suivant l'ondulation.
    fn trace(
        &self,
        path: &mut PathBuilder,
        u: f32,
        v: f32,
        wave: &Wave,
        visible: impl Fn(f32, f32) -> bool,
    ) {
        for (offset, curves) in &self.glyphs {
            let (x, y) = (u + offset, v + wave.offset(u + offset));
            if !visible(x, y) {
                continue;
            }
            let (sin, cos) = wave.slope(x).atan().sin_cos();
            // Les polices ont l'axe vertical vers le haut, l'image vers le bas.
            let place = |p: Point| {
                let (px, py) = (p.x * self.scale, -p.y * self.scale);
                (x + px * cos - py * sin, y + px * sin + py * cos)
            };
            trace_glyph(path, curves, place);
        }
    }
}

fn trace_glyph(
    path: &mut PathBuilder,
    curves: &[OutlineCurve],
    place: impl Fn(Point) -> (f32, f32),
) {
    let mut pen: Option<Point> = None;
    for curve in curves {
        let (start, end) = match *curve {
            OutlineCurve::Line(a, b) => (a, b),
            OutlineCurve::Quad(a, _, b) => (a, b),
            OutlineCurve::Cubic(a, _, _, b) => (a, b),
        };
        if pen != Some(start) {
            if pen.is_some() {
                path.close();
            }
            let (x, y) = place(start);
            path.move_to(x, y);
        }
        let (x, y) = place(end);
        match *curve {
            OutlineCurve::Line(..) => path.line_to(x, y),
            OutlineCurve::Quad(_, c, _) => {
                let (cx, cy) = place(c);
                path.quad_to(cx, cy, x, y);
            }
            OutlineCurve::Cubic(_, c1, c2, _) => {
                let ((ax, ay), (bx, by)) = (place(c1), place(c2));
                path.cubic_to(ax, ay, bx, by, x, y);
            }
        }
        pen = Some(end);
    }
    if pen.is_some() {
        path.close();
    }
}

/// SplitMix64. Sert à varier le motif, pas à garder un secret.
struct Rng(u64);

impl Rng {
    fn range(&mut self, low: f32, high: f32) -> f32 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^= z >> 31;
        low + (high - low) * ((z >> 40) as f32 / (1u64 << 24) as f32)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalise_les_espaces() {
        let w = Watermark::new("  Dossier \n de\tlocation ", Strength::Medium, 0).unwrap();
        assert_eq!(w.text, "Dossier de location");
    }

    #[test]
    fn refuse_les_textes_inutilisables() {
        let new = |t: &str| Watermark::new(t, Strength::Medium, 0).map(|_| ());
        assert_eq!(new(" \n "), Err(Error::EmptyText));
        assert_eq!(
            new(&"a".repeat(MAX_TEXT_CHARS + 1)),
            Err(Error::TextTooLong)
        );
        assert_eq!(
            new("Bail 日本日"),
            Err(Error::UnsupportedCharacters("日本".into()))
        );
    }

    #[test]
    fn accepte_le_francais() {
        let text = "Réservé à l’agence « Œuvre & Cie » – n° 12, 1 200 € – ÀÂÇÉÈÊËÎÏÔÙÛÜŸæœ";
        assert!(Watermark::new(text, Strength::Medium, 0).is_ok());
    }

    #[test]
    fn couvre_toute_la_page() {
        for (w, h) in [(1654, 2339), (2339, 1654), (1600, 400), (1000, 1000)] {
            let mut page = Pixmap::new(w, h).unwrap();
            page.fill(Color::WHITE);
            Watermark::new("Dossier de location", Strength::Medium, 7)
                .unwrap()
                .burn(&mut page, 0);
            // Une grille grossière : chaque case doit porter de l'encre.
            let cell = (f64::from(w * h).sqrt() / 7.0) as u32;
            for cy in 0..h / cell {
                for cx in 0..w / cell {
                    let marked = (0..cell).any(|y| {
                        (0..cell)
                            .any(|x| page.pixel(cx * cell + x, cy * cell + y).unwrap().red() < 220)
                    });
                    assert!(marked, "case vide en {cx},{cy} sur {w}x{h}");
                }
            }
        }
    }

    #[test]
    fn marque_aussi_les_zones_noires() {
        let mut page = Pixmap::new(1000, 1400).unwrap();
        page.fill(Color::BLACK);
        Watermark::new("Dossier", Strength::Light, 7)
            .unwrap()
            .burn(&mut page, 0);
        let lit = page.pixels().iter().filter(|p| p.red() > 25).count();
        assert!(lit > 10_000, "{lit}");
    }

    #[test]
    fn varie_selon_la_graine_et_la_page() {
        let burn = |seed, index| {
            let mut page = Pixmap::new(400, 560).unwrap();
            page.fill(Color::WHITE);
            Watermark::new("Dossier", Strength::Medium, seed)
                .unwrap()
                .burn(&mut page, index);
            page.data().to_vec()
        };
        assert_eq!(burn(1, 0), burn(1, 0));
        assert_ne!(burn(1, 0), burn(2, 0));
        assert_ne!(burn(1, 0), burn(1, 1));
    }
}
