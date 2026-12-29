//! cargo run --release --example stamp -- entrée.pdf sortie.pdf "Texte"
use zebrure::{PdfBuilder, Quality, Source, Strength, Watermark};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [input, output, text] = args.as_slice() else {
        return Err("usage : stamp <entrée> <sortie.pdf> <texte>".into());
    };
    let watermark = Watermark::new(text, Strength::Medium, 1)?;
    let source = Source::open(std::fs::read(input)?)?;
    let mut pdf = PdfBuilder::new();
    for index in 0..source.page_count() {
        pdf.push(&source.stamp(index, &watermark, Quality::Standard)?);
    }
    std::fs::write(output, pdf.finish()?)?;
    Ok(())
}
