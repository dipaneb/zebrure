//! Fichiers abîmés au hasard : le moteur doit rendre une page ou une erreur,
//! jamais planter ni s'éterniser. `FUZZ_SECONDS=60 cargo test --test fuzz` insiste.

#![allow(clippy::unwrap_used)]

use std::panic::catch_unwind;
use std::path::Path;
use std::time::{Duration, Instant};

use zebrure::{Source, Strength, Watermark};

#[test]
fn les_fichiers_abimes_ne_font_pas_planter_le_moteur() {
    let seconds = std::env::var("FUZZ_SECONDS").map_or(5, |s| s.parse().unwrap());
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/cas");
    let mut files: Vec<_> = std::fs::read_dir(folder)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .collect();
    files.sort();
    let samples: Vec<_> = files.iter().map(|p| std::fs::read(p).unwrap()).collect();

    let mut state = 0x2545_F491_4F6C_DD1D_u64;
    let mut random = |limit: usize| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state % limit as u64) as usize
    };
    let start = Instant::now();
    let mut round = 0;
    while start.elapsed() < Duration::from_secs(seconds) {
        let pick = round % samples.len();
        let mut bytes = samples[pick].clone();
        for _ in 0..=random(10) {
            let at = random(bytes.len());
            bytes[at] = random(256) as u8;
        }
        if random(6) == 0 {
            bytes.truncate(random(bytes.len()));
        }
        let began = Instant::now();
        let outcome = catch_unwind(|| {
            let mark = Watermark::new("Dossier", Strength::Medium, 1).unwrap();
            // Une erreur est une réponse acceptable.
            let _ =
                Source::open(bytes).and_then(|mut s| s.preview(0, 300, Some(&mark)).map(|_| ()));
        });
        let name = files[pick].display();
        assert!(outcome.is_ok(), "plantage au tour {round} avec {name}");
        let elapsed = began.elapsed();
        assert!(
            elapsed < Duration::from_secs(10),
            "{elapsed:?} au tour {round} avec {name}"
        );
        round += 1;
    }
    assert!(round > 50, "{round}");
}
