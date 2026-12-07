//! Builds the pyramid levels below the lowest downloaded one by combining
//! 2 x 2 tiles of the level above and shrinking them to one tile.

use std::{collections::HashMap, fs, io::Cursor, path::Path};

use image::{
    codecs::{jpeg::JpegEncoder, png::PngEncoder, webp::WebPEncoder},
    imageops::{self, FilterType},
    DynamicImage, ImageEncoder, Rgba, RgbaImage,
};

use super::{
    pyramid::{read_pack_plan, LayerPlan, TileFormat},
    status::read_levels,
    store::TileStore,
};

/// Fill for parts of a built tile whose source tiles do not exist: a neutral
/// dark grey that reads as "no map here" on both themes.
pub const BACKGROUND: Rgba<u8> = Rgba([38, 40, 44, 255]);

const JPEG_QUALITY: u8 = 85;

/// Draws one tile from the four tiles of the level above it, in the order
/// top-left, top-right, bottom-left, bottom-right; `None` where a tile does
/// not exist. Returns the encoded tile.
pub fn downscale(
    children: &[Option<Vec<u8>>; 4],
    tile_size: u32,
    format: TileFormat,
) -> Result<Vec<u8>, String> {
    let mut canvas = RgbaImage::from_pixel(tile_size * 2, tile_size * 2, BACKGROUND);
    for (index, child) in children.iter().enumerate() {
        let Some(bytes) = child else { continue };
        let mut image = image::load_from_memory(bytes)
            .map_err(|error| format!("could not read a tile: {error}"))?
            .to_rgba8();
        if image.width() != tile_size || image.height() != tile_size {
            image = imageops::resize(&image, tile_size, tile_size, FilterType::Triangle);
        }
        let (column, row) = (index as u32 % 2, index as u32 / 2);
        imageops::overlay(
            &mut canvas,
            &image,
            i64::from(column * tile_size),
            i64::from(row * tile_size),
        );
    }
    let small = imageops::resize(&canvas, tile_size, tile_size, FilterType::Lanczos3);
    encode(&DynamicImage::ImageRgba8(small), format)
}

fn encode(image: &DynamicImage, format: TileFormat) -> Result<Vec<u8>, String> {
    let rgb = image.to_rgb8();
    let mut out = Cursor::new(Vec::new());
    let (width, height) = rgb.dimensions();
    let result = match format {
        TileFormat::Jpeg => JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY).write_image(
            rgb.as_raw(),
            width,
            height,
            image::ExtendedColorType::Rgb8,
        ),
        TileFormat::Png => PngEncoder::new(&mut out).write_image(
            rgb.as_raw(),
            width,
            height,
            image::ExtendedColorType::Rgb8,
        ),
        // The image crate writes lossless WebP only.
        TileFormat::Webp => WebPEncoder::new_lossless(&mut out).write_image(
            rgb.as_raw(),
            width,
            height,
            image::ExtendedColorType::Rgb8,
        ),
    };
    result.map_err(|error| format!("could not encode a tile: {error}"))?;
    Ok(out.into_inner())
}

/// Builds every level of `layer` below its lowest remote level, highest
/// first, writing the tiles into the overlay. Missing source tiles are drawn
/// as background; a tile with no source tiles at all is not written.
/// `keep_going` is asked between tiles; when it returns false the build stops
/// early and returns `Ok(false)`.
pub fn build_lower_levels(
    layer: &LayerPlan,
    store: &TileStore,
    mut keep_going: impl FnMut() -> bool,
) -> Result<bool, String> {
    let format = layer.format();
    for z in layer.built_levels() {
        for tile in layer.tiles_of(z) {
            if !keep_going() {
                return Ok(false);
            }
            let children = [(0, 0), (1, 0), (0, 1), (1, 1)].map(|(dx, dy)| {
                store.read(&layer.tile_path(z + 1, tile.x * 2 + dx, tile.y * 2 + dy))
            });
            if children.iter().all(Option::is_none) {
                continue;
            }
            let bytes = downscale(&children, layer.tile_size, format)?;
            store
                .write(&layer.tile_path(z, tile.x, tile.y), &bytes)
                .map_err(|error| format!("could not save a map image: {error}"))?;
        }
    }
    Ok(true)
}

/// Where each layer of the pack in `pack_root` keeps its tiles: the `url`
/// template of its `layers.json` entry, by layer id. Empty when the pack has
/// no readable `layers.json`.
pub fn tile_addresses(pack_root: &Path) -> HashMap<String, String> {
    let Some(layers) = fs::read_to_string(pack_root.join("layers.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<serde_json::Value>>(&text).ok())
    else {
        return HashMap::new();
    };
    layers
        .iter()
        .filter_map(|layer| {
            let id = layer.get("id")?.as_str()?;
            let url = layer.get("tiles")?.get("url")?.as_str()?;
            Some((id.to_owned(), url.to_owned()))
        })
        .collect()
}

/// Builds the shrunk levels again for the layers of the pack folder
/// `pack_root` whose tile address template is no longer the one in `before`
/// (see [`tile_addresses`]), for example after an importer corrected the
/// order of `{x}` and `{y}`. The downloaded images of such a layer are read
/// at their new addresses, so the levels made from them earlier show the old
/// arrangement. Layers without recorded shrunk levels are left alone.
/// Returns the ids of the layers that were built again.
pub fn rebuild_moved_layers(
    pack_root: &Path,
    before: &HashMap<String, String>,
) -> Result<Vec<String>, String> {
    if before.is_empty() {
        return Ok(Vec::new());
    }
    let Ok(plan) = read_pack_plan(pack_root) else {
        return Ok(Vec::new());
    };
    let store = TileStore::new(pack_root.to_owned(), Some(pack_root.to_owned()));
    let mut rebuilt = Vec::new();
    for layer in &plan.layers {
        if before
            .get(&layer.layer_id)
            .is_none_or(|url| *url == layer.url)
        {
            continue;
        }
        let recorded = read_levels(&store.overlay, layer);
        if !layer.built_levels().any(|z| recorded.contains(&z)) {
            continue;
        }
        build_lower_levels(layer, &store, || true)?;
        rebuilt.push(layer.layer_id.clone());
    }
    Ok(rebuilt)
}

/// Whether bytes start like a JPEG, PNG or WebP image.
pub fn looks_like_image(data: &[u8]) -> bool {
    data.starts_with(&[0xff, 0xd8, 0xff])
        || data.starts_with(&[0x89, b'P', b'N', b'G'])
        || (data.len() >= 12 && data.starts_with(b"RIFF") && &data[8..12] == b"WEBP")
}

/// Whether bytes start like a GIF picture.
pub fn looks_like_gif(data: &[u8]) -> bool {
    data.starts_with(b"GIF87a") || data.starts_with(b"GIF89a")
}

/// The most a compressed drawing is opened to.
pub const MAX_OPENED_DRAWING_BYTES: usize = 4 << 20;

/// A drawing compressed with gzip (as an `.svgz` file is, or as a server
/// may send an `.svg` file), opened: None for bytes that are not gzip, that
/// open to more than [`MAX_OPENED_DRAWING_BYTES`], or that are not an SVG
/// drawing once opened.
pub fn opened_drawing(data: &[u8]) -> Option<Vec<u8>> {
    use std::io::Read;
    if !data.starts_with(&[0x1f, 0x8b]) {
        return None;
    }
    let mut opened = Vec::new();
    flate2::read::GzDecoder::new(data)
        .take(MAX_OPENED_DRAWING_BYTES as u64 + 1)
        .read_to_end(&mut opened)
        .ok()?;
    (opened.len() <= MAX_OPENED_DRAWING_BYTES && looks_like_svg(&opened)).then_some(opened)
}

/// Whether bytes are an SVG drawing: XML whose outermost element is `svg`,
/// after the XML line, comments and a document type of `svg`. A web page
/// that holds a drawing is not one.
pub fn looks_like_svg(data: &[u8]) -> bool {
    let head = String::from_utf8_lossy(&data[..data.len().min(8192)]);
    let mut rest = head.trim_start_matches('\u{feff}').trim_start();
    loop {
        let (after, end) = if let Some(after) = rest.strip_prefix("<?") {
            (after, "?>")
        } else if let Some(after) = rest.strip_prefix("<!--") {
            (after, "-->")
        } else if rest
            .get(..9)
            .is_some_and(|start| start.eq_ignore_ascii_case("<!doctype"))
        {
            let after = rest[9..].trim_start();
            if !after.starts_with("svg") {
                return false;
            }
            // A document type may hold declarations of its own in brackets.
            let close = after.find('>').unwrap_or(after.len());
            (
                after,
                if after[..close].contains('[') {
                    "]>"
                } else {
                    ">"
                },
            )
        } else {
            break;
        };
        match after.find(end) {
            Some(at) => rest = after[at + end.len()..].trim_start(),
            None => return false,
        }
    }
    rest.strip_prefix("<svg").is_some_and(|after| {
        after.starts_with(|c: char| c.is_ascii_whitespace() || c == '>' || c == '/')
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage};

    fn tile(color: [u8; 3], size: u32, format: TileFormat) -> Vec<u8> {
        let image = RgbImage::from_pixel(size, size, Rgb(color));
        encode(&DynamicImage::ImageRgb8(image), format).unwrap()
    }

    #[test]
    fn tells_a_drawing_from_a_web_page() {
        for drawing in [
            "<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
            "<svg>",
            "\u{feff}<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!-- Made by hand -->\n<svg width=\"4\">",
            "<?xml version=\"1.0\"?>\n<!DOCTYPE svg PUBLIC \"-//W3C//DTD SVG 1.1//EN\" \"x.dtd\">\n<svg\n viewBox=\"0 0 1 1\">",
            "<!DOCTYPE svg [ <!ENTITY a \"b\"> ]>\n<svg version=\"1.1\">",
        ] {
            assert!(looks_like_svg(drawing.as_bytes()), "{drawing}");
        }
        for other in [
            "",
            "<",
            "<svgs>",
            "<!DOCTYPE html><html><body><svg></svg></body></html>",
            "<html><svg/></html>",
            "<?xml version=\"1.0\"?><Error><Code>AccessDenied</Code></Error>",
            "<?xml version=\"1.0\"",
            "<!-- <svg> ",
            "plain text <svg>",
        ] {
            assert!(!looks_like_svg(other.as_bytes()), "{other}");
        }
        assert!(!looks_like_svg(&[0x89, b'P', b'N', b'G']));
    }

    #[test]
    fn opens_a_compressed_drawing_only() {
        use std::io::Write;
        let gzip = |bytes: &[u8]| {
            let mut encoder =
                flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
            encoder.write_all(bytes).unwrap();
            encoder.finish().unwrap()
        };
        let drawing = b"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"4\" height=\"4\"/>";
        assert_eq!(
            opened_drawing(&gzip(drawing)).as_deref(),
            Some(&drawing[..])
        );
        // A compressed web page, plain bytes, and a drawing that opens too large are not.
        assert_eq!(opened_drawing(&gzip(b"<html><svg/></html>")), None);
        assert_eq!(opened_drawing(drawing), None);
        let mut huge = b"<svg>".to_vec();
        huge.resize(MAX_OPENED_DRAWING_BYTES + 10, b' ');
        assert_eq!(opened_drawing(&gzip(&huge)), None);
    }

    fn pixel(bytes: &[u8], x: u32, y: u32) -> [u8; 3] {
        image::load_from_memory(bytes)
            .unwrap()
            .to_rgb8()
            .get_pixel(x, y)
            .0
    }

    fn close(a: [u8; 3], b: [u8; 3]) -> bool {
        a.iter().zip(b).all(|(a, b)| a.abs_diff(b) <= 6)
    }

    #[test]
    fn combines_four_tiles_into_one() {
        for format in [TileFormat::Jpeg, TileFormat::Png, TileFormat::Webp] {
            let children = [
                Some(tile([255, 0, 0], 64, format)),
                Some(tile([0, 255, 0], 64, format)),
                Some(tile([0, 0, 255], 64, format)),
                None,
            ];
            let out = downscale(&children, 64, format).unwrap();
            assert!(looks_like_image(&out), "{format:?}");
            let decoded = image::load_from_memory(&out).unwrap();
            assert_eq!((decoded.width(), decoded.height()), (64, 64));
            // Each quadrant is the shrunk child; the missing one is background.
            assert!(close(pixel(&out, 8, 8), [255, 0, 0]), "{format:?}");
            assert!(close(pixel(&out, 56, 8), [0, 255, 0]), "{format:?}");
            assert!(close(pixel(&out, 8, 56), [0, 0, 255]), "{format:?}");
            let [r, g, b, _] = BACKGROUND.0;
            assert!(close(pixel(&out, 56, 56), [r, g, b]), "{format:?}");
        }
    }

    #[test]
    fn resizes_children_of_another_size() {
        let children = [
            Some(tile([200, 200, 0], 128, TileFormat::Png)),
            None,
            None,
            None,
        ];
        let out = downscale(&children, 64, TileFormat::Png).unwrap();
        assert!(close(pixel(&out, 10, 10), [200, 200, 0]));
    }

    #[test]
    fn rejects_broken_children() {
        let children = [Some(b"not an image".to_vec()), None, None, None];
        assert!(downscale(&children, 64, TileFormat::Jpeg).is_err());
    }

    #[test]
    fn recognises_images() {
        assert!(looks_like_image(&tile([1, 2, 3], 8, TileFormat::Jpeg)));
        assert!(looks_like_image(&tile([1, 2, 3], 8, TileFormat::Png)));
        assert!(looks_like_image(&tile([1, 2, 3], 8, TileFormat::Webp)));
        assert!(!looks_like_image(b"<!doctype html>"));
        assert!(!looks_like_image(b""));
    }
}
