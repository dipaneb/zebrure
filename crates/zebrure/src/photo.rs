use std::io::Cursor;

use fast_image_resize::images::{Image, ImageRef};
use fast_image_resize::{FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits, RgbaImage};
use tiny_skia::{IntSize, Pixmap};
use zune_heic::HeifDecoder;
use zune_heic::zune_core::bytestream::ZCursor;
use zune_heic::zune_core::colorspace::ColorSpace;
use zune_heic::zune_core::options::DecoderOptions;

use crate::metadata::{self, Trace};
use crate::{Error, MAX_IMAGE_PIXELS};

/// Grand côté conservé en mémoire : celui de la meilleure qualité d'export.
const KEPT_LONG_SIDE: u32 = 4200;

/// Décode une image, la redresse, la pose sur fond blanc et la réduit si elle
/// est plus grande que ce que l'export utilisera.
pub(crate) fn open(bytes: &[u8]) -> Result<(Pixmap, Vec<Trace>), Error> {
    let (image, traces) = if is_heic(bytes) {
        decode_heic(bytes)?
    } else {
        decode_common(bytes)?
    };
    let mut rgba = image.into_rgba8();
    flatten_on_white(&mut rgba);
    let size = IntSize::from_wh(rgba.width(), rgba.height()).ok_or(Error::PageSize)?;
    let pixels = Pixmap::from_vec(rgba.into_raw(), size).ok_or(Error::PageSize)?;
    let long = pixels.width().max(pixels.height());
    if long > KEPT_LONG_SIDE {
        Ok((resize(&pixels, KEPT_LONG_SIDE)?, traces))
    } else {
        Ok((pixels, traces))
    }
}

/// Met à l'échelle une image opaque pour que son grand côté fasse `long_side`.
pub(crate) fn resize(source: &Pixmap, long_side: u32) -> Result<Pixmap, Error> {
    let (w, h) = (source.width(), source.height());
    let ratio = f64::from(long_side) / f64::from(w.max(h));
    let scaled = |side: u32| ((f64::from(side) * ratio).round() as u32).max(1);
    let (width, height) = (scaled(w), scaled(h));
    let view = ImageRef::new(w, h, source.data(), PixelType::U8x4).map_err(|_| Error::PageSize)?;
    let mut target = Image::new(width, height, PixelType::U8x4);
    let filter = if ratio < 1.0 {
        FilterType::Hamming
    } else {
        FilterType::CatmullRom
    };
    let options = ResizeOptions::new()
        .resize_alg(ResizeAlg::Convolution(filter))
        .use_alpha(false);
    Resizer::new()
        .resize(&view, &mut target, &options)
        .map_err(|_| Error::PageSize)?;
    let size = IntSize::from_wh(width, height).ok_or(Error::PageSize)?;
    Pixmap::from_vec(target.into_vec(), size).ok_or(Error::PageSize)
}

fn check_pixels(width: u64, height: u64) -> Result<(), Error> {
    if width.saturating_mul(height) > MAX_IMAGE_PIXELS {
        Err(Error::ImageTooLarge)
    } else {
        Ok(())
    }
}

fn decode_common(bytes: &[u8]) -> Result<(DynamicImage, Vec<Trace>), Error> {
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| Error::Corrupted)?;
    let format = reader.format().ok_or(Error::UnsupportedFormat)?;
    if !matches!(
        format,
        ImageFormat::Jpeg
            | ImageFormat::Png
            | ImageFormat::WebP
            | ImageFormat::Gif
            | ImageFormat::Bmp
            | ImageFormat::Tiff
    ) {
        return Err(Error::UnsupportedFormat);
    }
    if format == ImageFormat::Tiff && tiff_pages(bytes) > 1 {
        return Err(Error::MultiPageTiff);
    }
    let mut limits = Limits::default();
    limits.max_alloc = Some(MAX_IMAGE_PIXELS * 8);
    reader.limits(limits);

    let mut decoder = reader.into_decoder().map_err(|_| Error::Corrupted)?;
    let (width, height) = decoder.dimensions();
    check_pixels(width.into(), height.into())?;
    let traces = match decoder.exif_metadata() {
        Ok(Some(raw)) => metadata::from_exif(raw),
        _ => metadata::from_container(bytes),
    };
    // Les photos de téléphone sont souvent stockées couchées, avec leur sens
    // de lecture dans les métadonnées EXIF.
    let orientation = decoder.orientation().map_err(|_| Error::Corrupted)?;
    let mut image = DynamicImage::from_decoder(decoder).map_err(|_| Error::Corrupted)?;
    image.apply_orientation(orientation);
    Ok((image, traces))
}

/// Les conteneurs HEIF s'annoncent par leur « marque », après la taille du
/// premier bloc. AVIF utilise le même conteneur mais un autre codec.
fn is_heic(bytes: &[u8]) -> bool {
    let size = bytes
        .first_chunk::<4>()
        .map_or(0, |b| u32::from_be_bytes(*b) as usize);
    if bytes.get(4..8) != Some(b"ftyp") {
        return false;
    }
    let header = &bytes[8..size.clamp(12, 256).min(bytes.len()).max(8)];
    const HEVC: [&[u8; 4]; 6] = [b"heic", b"heix", b"heim", b"heis", b"hevc", b"hevx"];
    let (brands, _) = header.as_chunks::<4>();
    brands.iter().any(|brand| HEVC.contains(&brand))
}

fn decode_heic(bytes: &[u8]) -> Result<(DynamicImage, Vec<Trace>), Error> {
    let options = DecoderOptions::default()
        .set_num_threads(1)
        .set_max_width(30_000)
        .set_max_height(30_000);
    let mut decoder = HeifDecoder::new_with_options(ZCursor::new(bytes), options);
    decoder.decode_headers().map_err(|_| Error::Corrupted)?;
    let size = |d: &HeifDecoder<ZCursor<&[u8]>>| d.width().zip(d.height()).ok_or(Error::Corrupted);
    let (width, height) = size(&decoder)?;
    check_pixels(width as u64, height as u64)?;
    let pixels = decoder.decode().map_err(|_| Error::Corrupted)?;
    // Rotations et recadrages du conteneur sont déjà appliqués ; l'orientation
    // EXIF ne doit pas l'être une seconde fois.
    let (width, height) = size(&decoder)?;
    let (width, height) = (
        u32::try_from(width).map_err(|_| Error::ImageTooLarge)?,
        u32::try_from(height).map_err(|_| Error::ImageTooLarge)?,
    );
    let traces = decoder
        .exif_data()
        .cloned()
        .map(metadata::from_exif)
        .unwrap_or_default();
    let image = match decoder.colorspace() {
        Some(ColorSpace::RGB) => {
            image::RgbImage::from_raw(width, height, pixels).map(DynamicImage::from)
        }
        Some(ColorSpace::RGBA) => {
            RgbaImage::from_raw(width, height, pixels).map(DynamicImage::from)
        }
        Some(ColorSpace::Luma) => {
            image::GrayImage::from_raw(width, height, pixels).map(DynamicImage::from)
        }
        Some(ColorSpace::LumaA) => {
            image::GrayAlphaImage::from_raw(width, height, pixels).map(DynamicImage::from)
        }
        _ => None,
    };
    Ok((image.ok_or(Error::Corrupted)?, traces))
}

/// Compte les pages d'un TIFF en suivant la chaîne de ses répertoires.
fn tiff_pages(bytes: &[u8]) -> usize {
    let little = bytes.starts_with(b"II");
    let read16 = |at: usize| {
        let b = *bytes.get(at..)?.first_chunk::<2>()?;
        Some(if little {
            u16::from_le_bytes(b)
        } else {
            u16::from_be_bytes(b)
        })
    };
    let read32 = |at: usize| {
        let b = *bytes.get(at..)?.first_chunk::<4>()?;
        Some(if little {
            u32::from_le_bytes(b)
        } else {
            u32::from_be_bytes(b)
        } as usize)
    };
    let mut pages = 0;
    let mut next = read32(4);
    // Deux suffisent pour conclure, et une boucle dans la chaîne ne bloque pas.
    while let Some(at) = next.filter(|&at| at != 0 && pages < 2) {
        pages += 1;
        next = read16(at).and_then(|entries| read32(at + 2 + usize::from(entries) * 12));
    }
    pages
}

fn flatten_on_white(image: &mut RgbaImage) {
    for pixel in image.pixels_mut() {
        let [r, g, b, a] = pixel.0;
        if a < 255 {
            let on_white =
                |c: u8| ((u16::from(c) * u16::from(a) + 255 * u16::from(255 - a)) / 255) as u8;
            pixel.0 = [on_white(r), on_white(g), on_white(b), 255];
        }
    }
}
