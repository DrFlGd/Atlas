//! "Download location photos": the pictures a pack lists to be fetched
//! later (a `remote` address in `pictures.json`, see the pack format), for
//! the photos on its locations and list entries and the pictures of its
//! guide pages. Only in a build with downloads, only when the person asks,
//! and done as map images are: the job takes its turn in the same line as
//! map image downloads, with the computer-wide lock, the same honest
//! User-Agent, the same rules for redirects, errors, refusals and web pages
//! (see `download.rs`), pause, resume and cancel, and the activity log. It
//! asks for one picture at a time, with the pause of the person's download
//! settings after each.
//!
//! A picture goes where the pack names its file, as a map image does: into
//! the pack folder the person keeps, or the overlay of a pack that comes
//! with the app, so the `atlas-pack` protocol serves it from the pack. Each
//! is made at most [`PHOTO_WIDTH`] pixels wide before it is written, kept
//! in the kind its file name says. A picture is never put in an exported
//! pack file unless the pack marks it as shareable (see `packfile`).
//!
//! A picture kept at full size names the address its page showed it at
//! (`shownAt`) and a copy for pages (`pageCopy`). Its full file is asked
//! for in place of that copy and kept up to [`FULL_WIDTH`] pixels wide; the
//! copy for pages is made here from the file kept, never with a request of
//! its own. When the full file is refused, not on the server, too large or
//! cannot be read, the copy the page showed is asked for once instead (see
//! `Task::fallback`), and for the rest of the app's run that picture's
//! full file is not asked for again.
//!
//! The job is kept in the download manager under its own key,
//! `<pack id>#photos` ([`photos_key`]), next to the pack's map image job
//! (and its job of offline site pictures, `<pack id>#offline`, see `offline.rs`).

use std::{
    io::Cursor,
    path::Path,
    sync::{Arc, OnceLock},
};

use image::{
    codecs::{jpeg::JpegEncoder, png::PngEncoder, webp::WebPEncoder},
    imageops::FilterType,
    DynamicImage, ImageEncoder, ImageFormat, ImageReader, Limits, Rgba, RgbaImage,
};
use resvg::{tiny_skia, usvg};
use serde_json::Value;

use super::*;
use crate::{
    library::MAX_PACK_FILE_BYTES,
    packfile::{card_copy_path, has_card_copy, is_picture_path},
    tiles::{
        download::{no_answer, status_of_reason, Task, Transform},
        downscale::{looks_like_gif, looks_like_svg},
    },
};

/// The key of a pack's photo job among the download jobs.
pub const PHOTOS_SUFFIX: &str = "#photos";

pub fn photos_key(pack_id: &str) -> String {
    format!("{pack_id}{PHOTOS_SUFFIX}")
}

/// The pack id of a job key: the key itself for a map image job.
pub fn pack_of_key(key: &str) -> &str {
    key.strip_suffix(PHOTOS_SUFFIX)
        .or_else(|| key.strip_suffix(super::offline::OFFLINE_SUFFIX))
        .unwrap_or(key)
}

/// The widest a downloaded photo is kept, in pixels.
pub const PHOTO_WIDTH: u32 = 1280;
/// The widest a picture kept at full size is kept, in pixels: wider than
/// any screen shows it, so the larger view of a picture shows it whole.
pub const FULL_WIDTH: u32 = 4096;
/// A copy for pages is made at most this many times the size pages show
/// the picture at, so it stays sharp on a fine screen.
const PAGE_COPY_SCALE: u32 = 2;
/// The largest answer taken as a picture.
const MAX_PHOTO_BYTES: usize = 24 << 20;
/// The most memory a picture may take to decode.
const MAX_DECODE_BYTES: u64 = 256 << 20;
/// The widest or tallest picture decoded.
const MAX_SIDE: u32 = 16_384;
const JPEG_QUALITY: u8 = 85;
/// The largest SVG drawing drawn.
const MAX_DRAWING_BYTES: usize = 4 << 20;
/// A drawing has no pixels of its own: it is drawn at this many times the
/// size it states, so that it stays sharp where a page shows it larger.
const DRAWING_SCALE: f32 = 4.0;
/// The longer side of a drawn drawing is never less and never more than
/// these, in pixels.
const DRAWING_MIN_SIDE: f32 = 64.0;
const DRAWING_MAX_SIDE: f32 = 1024.0;
/// The widest a picture of a type of location (the map's icon) is kept,
/// in pixels: more than any badge or list shows it at.
pub const TYPE_PICTURE_WIDTH: u32 = 256;
/// The line the photos of a job are counted under, and what its title and
/// the activity log call them: photos of the locations or list entries of
/// a map when the job has any, else the pictures of a wiki's or guide's
/// pages (or of a map's types), which are no photos of locations.
const PHOTOS_NAME: &str = "Location photos";
const PICTURES_NAME: &str = "Pictures";

/// What a job of these pictures is called (see [`PHOTOS_NAME`]).
fn photos_name(tasks: &[PhotoTask]) -> &'static str {
    if tasks.iter().any(|task| task.photo) {
        PHOTOS_NAME
    } else {
        PICTURES_NAME
    }
}
/// A photo's copy for cards is made for this many CSS pixels wide, so at
/// most [`PHOTO_WIDTH`] pixels: what cards showed before photos were kept
/// at full size.
pub const CARD_COPY_WIDTH: u32 = PHOTO_WIDTH / PAGE_COPY_SCALE;

/// What the web app needs to offer "Download location photos".
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhotoPlan {
    pub pack_id: String,
    /// Pictures the pack lists to be fetched later.
    pub total: u64,
    /// Of those, not on this device yet.
    pub remaining: u64,
    /// The servers they come from.
    pub hosts: Vec<String>,
    /// The current or last photo job of this pack in this session.
    pub job: Option<Snapshot>,
    /// The title of another job that downloads now; a new job waits for it.
    pub busy_with: Option<String>,
    /// Photos of locations and entries on this device that were kept at
    /// most [`PHOTO_WIDTH`] pixels wide and may be larger on the site: those
    /// "Download again at full size" asks for. None while the download
    /// settings say "Smaller".
    pub kept_smaller: u64,
    /// Of `total`, the pictures of the pack's types (the map's icons), and
    /// how many of those are not on this device yet: what "Get this map's
    /// icons" downloads.
    pub type_pictures: u64,
    pub type_pictures_remaining: u64,
}

/// Whether an address may be asked for a picture: https, or plain http to
/// this computer only (for tests and local servers).
fn usable_address(address: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(address) else {
        return false;
    };
    match url.scheme() {
        "https" => url.host_str().is_some(),
        "http" => matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")),
        _ => false,
    }
}

/// A picture's copy for pages (`pageCopy`): where it goes, relative to the
/// pack, and the largest size pages show the picture at, in CSS pixels.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PageCopy {
    pub path: PathBuf,
    pub width: u32,
    pub height: Option<u32>,
    /// A photo's copy for cards ([`card_copy_path`]), not one the pack names.
    pub for_cards: bool,
}

/// One picture a pack lists to be fetched later.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PhotoTask {
    pub url: String,
    /// Where its file goes, relative to the pack.
    pub path: PathBuf,
    /// The copy its page showed, asked for only when the full file at
    /// `url` is not kept: on the same host only.
    pub shown_at: Option<String>,
    /// The copy for pages made from the file kept: the picture's own
    /// `pageCopy`, or for a photo with none its copy for cards.
    pub page_copy: Option<PageCopy>,
    /// A photo of a location or a list entry: kept at the size the download
    /// settings say ([`PhotoSize`]).
    pub photo: bool,
    /// A picture of a type of location (the map's icon): kept small, at
    /// most [`TYPE_PICTURE_WIDTH`] pixels wide.
    pub of_type: bool,
    /// The part of the file at `url` that is the picture (an icon on a
    /// sheet of icons), when it is only a part.
    pub cut: Option<Cut>,
}

/// A part of a picture's file, in its pixels from the top left (a
/// picture's `cut`, see the pack format).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cut {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

impl Cut {
    /// A picture's `cut`, when it is one: whole numbers, its sides at least
    /// one pixel, all within [`MAX_SIDE`].
    fn of(picture: &Value) -> Option<Self> {
        let cut = picture.get("cut")?;
        let side = |name: &str, least: u64| {
            cut.get(name)
                .and_then(Value::as_u64)
                .filter(|value| (least..=u64::from(MAX_SIDE)).contains(value))
                .map(|value| value as u32)
        };
        Some(Self {
            x: side("x", 0)?,
            y: side("y", 0)?,
            width: side("width", 1)?,
            height: side("height", 1)?,
        })
    }
}

/// The part of a downloaded file a picture is: refused when the part is
/// not within the file. Kept as a PNG, which [`fit_picture`] then makes the
/// kind its file names.
pub fn cut_picture(bytes: &[u8], cut: Cut) -> Result<Vec<u8>, String> {
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|error| format!("it could not be read: {error}"))?;
    let mut limits = Limits::default();
    limits.max_alloc = Some(MAX_DECODE_BYTES);
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    reader.limits(limits);
    let image = reader
        .decode()
        .map_err(|error| format!("it could not be read: {error}"))?;
    let fits = u64::from(cut.x) + u64::from(cut.width) <= u64::from(image.width())
        && u64::from(cut.y) + u64::from(cut.height) <= u64::from(image.height());
    if !fits {
        return Err("the part of it the picture is lies outside it".to_owned());
    }
    encode(
        &image.crop_imm(cut.x, cut.y, cut.width, cut.height),
        ImageFormat::Png,
    )
}

impl PhotoTask {
    /// A picture with no copy to fall back on or to make.
    pub fn plain(url: &str, path: &str) -> Self {
        Self {
            url: url.to_owned(),
            path: PathBuf::from(path),
            shown_at: None,
            page_copy: None,
            photo: false,
            of_type: false,
            cut: None,
        }
    }
}

/// The ids of the pictures a pack's locations and list entries name as
/// their photos. A file that cannot be read names none.
fn photo_ids(root: &Path) -> HashSet<String> {
    let mut ids = HashSet::new();
    for name in ["locations.json", "checklistItems.json"] {
        let path = root.join(name);
        if fs::metadata(&path).map_or(true, |metadata| metadata.len() > MAX_PACK_FILE_BYTES as u64)
        {
            continue;
        }
        let Ok(text) = fs::read_to_string(&path) else {
            continue;
        };
        let Ok(Value::Array(entries)) = serde_json::from_str(text.trim_start_matches('\u{feff}'))
        else {
            continue;
        };
        for entry in &entries {
            let Some(Value::Array(photos)) = entry.get("photos") else {
                continue;
            };
            ids.extend(
                photos
                    .iter()
                    .filter_map(|photo| photo.get("picture").and_then(Value::as_str))
                    .map(str::to_owned),
            );
        }
    }
    ids
}

/// A size of a copy for pages, when it is one.
fn copy_side(value: Option<&Value>) -> Option<u32> {
    value
        .and_then(Value::as_u64)
        .filter(|side| (1..=10_000).contains(side))
        .map(|side| side as u32)
}

/// The copy for pages a picture names, when it can be made: a picture file
/// of its own and a size.
fn page_copy_of(picture: &Value, file: &str) -> Option<PageCopy> {
    let copy = picture.get("pageCopy")?;
    let name = copy.get("file").and_then(Value::as_str)?;
    if !is_picture_path(name) || name.eq_ignore_ascii_case(file) {
        return None;
    }
    Some(PageCopy {
        path: relative_path(name)?,
        width: copy_side(copy.get("width"))?,
        height: copy_side(copy.get("height")),
        for_cards: false,
    })
}

/// The pictures a pack lists to be fetched later: each address and where
/// its file goes, relative to the pack, with the copy its page showed and
/// its copy for pages where it names them, and whether it is a photo of a
/// location or an entry (with its copy for cards when it names no copy for
/// pages). Pictures with an address Atlas does not ask, or a file name no
/// picture has, are left out; so is a copy shown on another host than the
/// full file's.
pub fn photo_tasks(root: &Path) -> Result<Vec<PhotoTask>, String> {
    let path = root.join(crate::packfile::PICTURES_FILE);
    let metadata = match fs::metadata(&path) {
        Ok(metadata) => metadata,
        Err(_) => return Ok(Vec::new()),
    };
    if metadata.len() > MAX_PACK_FILE_BYTES as u64 {
        return Err("The pack's list of pictures is too large.".to_owned());
    }
    let text = fs::read_to_string(&path)
        .map_err(|error| format!("Could not read the pack's pictures: {error}"))?;
    let Ok(Value::Array(pictures)) = serde_json::from_str(text.trim_start_matches('\u{feff}'))
    else {
        return Err("The pack's list of pictures cannot be read.".to_owned());
    };
    let photos = photo_ids(root);
    let types = crate::packfile::type_picture_ids(root);
    let files: HashSet<String> = pictures
        .iter()
        .filter_map(|picture| picture.get("file").and_then(Value::as_str))
        .map(str::to_ascii_lowercase)
        .collect();
    let mut tasks = Vec::new();
    for picture in &pictures {
        let (Some(remote), Some(file)) = (
            picture.get("remote").and_then(Value::as_str),
            picture.get("file").and_then(Value::as_str),
        ) else {
            continue;
        };
        if !usable_address(remote) || !is_picture_path(file) {
            continue;
        }
        let Some(relative) = relative_path(file) else {
            continue;
        };
        if tasks.iter().any(|task: &PhotoTask| task.path == relative) {
            continue;
        }
        let shown_at = picture
            .get("shownAt")
            .and_then(Value::as_str)
            .filter(|shown| {
                usable_address(shown) && *shown != remote && host_text(shown) == host_text(remote)
            })
            .map(str::to_owned);
        let photo = picture
            .get("id")
            .and_then(Value::as_str)
            .is_some_and(|id| photos.contains(id));
        // A photo's copy for cards, unless another picture has that file.
        let card_copy = (photo && has_card_copy(picture))
            .then(|| card_copy_path(file))
            .flatten()
            .filter(|copy| !files.contains(&copy.to_ascii_lowercase()))
            .and_then(|copy| relative_path(&copy))
            .map(|path| PageCopy {
                path,
                width: CARD_COPY_WIDTH,
                height: None,
                for_cards: true,
            });
        let of_type = picture
            .get("id")
            .and_then(Value::as_str)
            .is_some_and(|id| types.contains(id));
        tasks.push(PhotoTask {
            url: remote.to_owned(),
            path: relative,
            page_copy: page_copy_of(picture, file).or(card_copy),
            shown_at,
            photo,
            of_type,
            cut: Cut::of(picture),
        });
    }
    Ok(tasks)
}

/// The computer's fonts, for the text of a drawing: read once, the first
/// time a drawing with text is drawn.
fn fonts() -> Arc<usvg::fontdb::Database> {
    static FONTS: OnceLock<Arc<usvg::fontdb::Database>> = OnceLock::new();
    Arc::clone(FONTS.get_or_init(|| {
        let mut fonts = usvg::fontdb::Database::new();
        fonts.load_system_fonts();
        Arc::new(fonts)
    }))
}

/// An SVG drawing drawn as a picture: [`DRAWING_SCALE`] times the size it
/// states, its longer side between [`DRAWING_MIN_SIDE`] and
/// [`DRAWING_MAX_SIDE`] pixels, its shape kept. Nothing outside the drawing
/// is read: a file or address it names for a picture inside it is left
/// out, and nothing in it is run.
pub fn draw_svg(bytes: &[u8]) -> Result<DynamicImage, String> {
    if bytes.len() > MAX_DRAWING_BYTES {
        return Err("it is too large a drawing".to_owned());
    }
    let mut options = usvg::Options {
        resources_dir: None,
        image_href_resolver: usvg::ImageHrefResolver {
            resolve_data: usvg::ImageHrefResolver::default_data_resolver(),
            resolve_string: Box::new(|_, _| None),
        },
        ..usvg::Options::default()
    };
    if bytes.windows(5).any(|part| part == b"<text") {
        options.fontdb = fonts();
    }
    let tree = usvg::Tree::from_data(bytes, &options)
        .map_err(|error| format!("it could not be read as a drawing: {error}"))?;
    let size = tree.size();
    let longer = size.width().max(size.height());
    let scale = (longer * DRAWING_SCALE).clamp(DRAWING_MIN_SIDE, DRAWING_MAX_SIDE) / longer;
    let side = |length: f32| ((length * scale).ceil() as u32).clamp(1, DRAWING_MAX_SIDE as u32);
    let (width, height) = (side(size.width()), side(size.height()));
    let mut pixmap =
        tiny_skia::Pixmap::new(width, height).ok_or_else(|| "it could not be drawn".to_owned())?;
    resvg::render(
        &tree,
        tiny_skia::Transform::from_scale(scale, scale),
        &mut pixmap.as_mut(),
    );
    let mut image = RgbaImage::new(width, height);
    for (to, from) in image.pixels_mut().zip(pixmap.pixels()) {
        let colour = from.demultiply();
        *to = Rgba([colour.red(), colour.green(), colour.blue(), colour.alpha()]);
    }
    Ok(DynamicImage::ImageRgba8(image))
}

/// A picture with see-through parts laid on white, for a kind of file that
/// has none (JPEG).
fn on_white(image: &DynamicImage) -> DynamicImage {
    let mut image = image.to_rgba8();
    for pixel in image.pixels_mut() {
        let alpha = u32::from(pixel.0[3]);
        for channel in &mut pixel.0[..3] {
            *channel = ((u32::from(*channel) * alpha + 255 * (255 - alpha) + 127) / 255) as u8;
        }
        pixel.0[3] = 255;
    }
    DynamicImage::ImageRgba8(image)
}

/// How many pictures (frames) a GIF holds, counting no further than two:
/// 2 for one that moves. None for bytes that are no GIF, or that end
/// before its first picture. Only the GIF's blocks are walked; nothing is
/// decoded.
pub fn gif_frames(bytes: &[u8]) -> Option<usize> {
    if !looks_like_gif(bytes) || bytes.len() < 13 {
        return None;
    }
    // A table of colours of 3 × 2^(n + 1) bytes, when the flags say so.
    let table = |flags: u8| {
        if flags & 0x80 == 0 {
            0
        } else {
            3usize << ((flags & 0x07) + 1)
        }
    };
    // Blocks of data, each its length first, until one of length 0.
    let skip_blocks = |mut at: usize| -> Option<usize> {
        loop {
            let length = usize::from(*bytes.get(at)?);
            at += 1;
            if length == 0 {
                return Some(at);
            }
            at += length;
        }
    };
    let mut at = 13 + table(bytes[10]);
    let mut frames = 0;
    while frames < 2 {
        match bytes.get(at) {
            // An extension: its label, then its blocks.
            Some(0x21) => at = skip_blocks(at + 2)?,
            // A picture: where it goes (9 bytes), its own colours, the size
            // of its codes, then its blocks.
            Some(0x2c) => {
                let flags = *bytes.get(at + 9)?;
                at = skip_blocks(at + 10 + table(flags) + 1)?;
                frames += 1;
            }
            // The end, or bytes that are no block.
            _ => break,
        }
    }
    (frames > 0).then_some(frames)
}

/// Whether bytes are a GIF that moves (more than one picture) and that is
/// kept as it came: no larger than the largest answer taken as a picture.
pub fn is_moving_gif(bytes: &[u8]) -> bool {
    bytes.len() <= MAX_PHOTO_BYTES && gif_frames(bytes).is_some_and(|frames| frames > 1)
}

/// A downloaded picture made ready to keep: at most [`PHOTO_WIDTH`] pixels
/// wide, its shape kept, never made larger, in the type its file name says
/// (JPEG, PNG, lossless WebP or GIF). One that is narrow enough and already
/// of that type is kept as it came. An SVG drawing is drawn as a picture of
/// that type ([`draw_svg`]), on white where the type has no see-through
/// parts. A GIF that moves, for a file named `.gif`, is kept as it came,
/// however wide ([`is_moving_gif`]); for a file of another type, and when it
/// is larger than [`MAX_PHOTO_BYTES`], it is kept as its first picture.
pub fn shrink_photo(bytes: Vec<u8>, file: &Path) -> Result<Vec<u8>, String> {
    fit_picture(bytes, file, PHOTO_WIDTH, None)
}

/// [`shrink_photo`] to at most `max_width` pixels wide and, when given,
/// `max_height` tall, its shape kept, never made larger.
pub fn fit_picture(
    bytes: Vec<u8>,
    file: &Path,
    max_width: u32,
    max_height: Option<u32>,
) -> Result<Vec<u8>, String> {
    let max_width = max_width.max(1);
    let max_height = max_height.unwrap_or(u32::MAX).max(1);
    let wanted = match file
        .extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("jpg" | "jpeg") => ImageFormat::Jpeg,
        Some("png") => ImageFormat::Png,
        Some("webp") => ImageFormat::WebP,
        Some("gif") => ImageFormat::Gif,
        _ => return Err("its file is not a JPEG, PNG, WebP or GIF picture".to_owned()),
    };
    // A picture that moves stays the file it is: not drawn again, not shrunk.
    if wanted == ImageFormat::Gif && is_moving_gif(&bytes) {
        return Ok(bytes);
    }
    if looks_like_svg(&bytes) {
        let drawn = draw_svg(&bytes)?;
        return if wanted == ImageFormat::Jpeg {
            encode(&on_white(&drawn), wanted)
        } else {
            encode(&drawn, wanted)
        };
    }
    let mut reader = ImageReader::new(Cursor::new(&bytes))
        .with_guessed_format()
        .map_err(|error| format!("it could not be read: {error}"))?;
    let format = reader.format();
    let mut limits = Limits::default();
    limits.max_alloc = Some(MAX_DECODE_BYTES);
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    reader.limits(limits);
    let (width, height) = reader
        .into_dimensions()
        .map_err(|error| format!("it could not be read: {error}"))?;
    // One that moves gets here only when too large to keep moving: its first picture.
    let moving = format == Some(ImageFormat::Gif) && gif_frames(&bytes).is_some_and(|n| n > 1);
    if width <= max_width && height <= max_height && format == Some(wanted) && !moving {
        return Ok(bytes);
    }
    let mut reader = ImageReader::new(Cursor::new(&bytes))
        .with_guessed_format()
        .map_err(|error| format!("it could not be read: {error}"))?;
    let mut limits = Limits::default();
    limits.max_alloc = Some(MAX_DECODE_BYTES);
    limits.max_image_width = Some(MAX_SIDE);
    limits.max_image_height = Some(MAX_SIDE);
    reader.limits(limits);
    let mut image = reader
        .decode()
        .map_err(|error| format!("it could not be read: {error}"))?;
    drop(bytes);
    if image.width() > max_width || image.height() > max_height {
        let (width, height) = fitted(image.width(), image.height(), max_width, max_height);
        image = image.resize_exact(width, height, FilterType::Triangle);
    }
    encode(&image, wanted)
}

/// A size `width` x `height` made to fit `max_width` x `max_height`, its
/// shape kept; at least one pixel each way.
pub fn fitted(width: u32, height: u32, max_width: u32, max_height: u32) -> (u32, u32) {
    let (width, height) = (u64::from(width.max(1)), u64::from(height.max(1)));
    let (max_width, max_height) = (u64::from(max_width.max(1)), u64::from(max_height.max(1)));
    if width <= max_width && height <= max_height {
        return (width as u32, height as u32);
    }
    // The side that has to shrink most sets the scale.
    if width * max_height >= height * max_width {
        (
            max_width as u32,
            (height * max_width).div_ceil(width).max(1) as u32,
        )
    } else {
        (
            (width * max_height).div_ceil(height).max(1) as u32,
            max_height as u32,
        )
    }
}

/// The widest a downloaded picture is kept, in pixels: [`FULL_WIDTH`] for
/// one kept at full size and for a photo of a location or an entry while
/// the download settings say "Full size", else [`PHOTO_WIDTH`].
fn kept_width(task: &PhotoTask, photo_size: PhotoSize) -> u32 {
    if task.of_type {
        TYPE_PICTURE_WIDTH
    } else if task.shown_at.is_some() || (task.photo && photo_size == PhotoSize::Full) {
        FULL_WIDTH
    } else {
        PHOTO_WIDTH
    }
}

/// What a photo job does with each picture it downloads: the file kept at
/// most as wide as [`kept_width`] says; and for a picture with a copy for
/// pages (or a photo's copy for cards), that copy, made from the file kept
/// at most [`PAGE_COPY_SCALE`] times the size pages show it at and written
/// beside it. A copy that cannot be made is left out: pages then show the
/// file. A photo's copy for cards is made only when the file kept is wider
/// than the copy would be; a copy left from an earlier download is removed
/// otherwise, so cards show the file.
fn photo_transform(tasks: &[PhotoTask], store: TileStore, photo_size: PhotoSize) -> Transform {
    let extras: HashMap<PathBuf, (u32, Option<PageCopy>, bool)> = tasks
        .iter()
        .map(|task| {
            let card = task.page_copy.as_ref().is_some_and(|copy| copy.for_cards);
            (
                task.path.clone(),
                (kept_width(task, photo_size), task.page_copy.clone(), card),
            )
        })
        .collect();
    // The parts of one sheet: all cut from the file the first time it
    // comes, so the sheet is asked for once (the others are then here).
    let mut sheets: HashMap<String, Vec<(PathBuf, Cut, u32)>> = HashMap::new();
    for task in tasks {
        if let Some(cut) = task.cut {
            sheets.entry(task.url.clone()).or_default().push((
                task.path.clone(),
                cut,
                kept_width(task, photo_size),
            ));
        }
    }
    Arc::new(move |task: &Task, bytes: Vec<u8>| {
        let (width, copy, card) =
            extras
                .get(&task.path)
                .cloned()
                .unwrap_or((PHOTO_WIDTH, None, false));
        let bytes = match sheets.get(&task.url) {
            Some(parts) => {
                for (path, cut, width) in parts.iter().filter(|(path, ..)| *path != task.path) {
                    if store.is_done(path) {
                        continue;
                    }
                    if let Ok(part) = cut_picture(&bytes, *cut)
                        .and_then(|part| fit_picture(part, path, *width, None))
                    {
                        let _ = store.write(path, &part);
                    }
                }
                match parts.iter().find(|(path, ..)| *path == task.path) {
                    Some((_, cut, _)) => cut_picture(&bytes, *cut)?,
                    None => bytes,
                }
            }
            None => bytes,
        };
        let kept = fit_picture(bytes, &task.path, width, None)?;
        // A GIF kept as it moves has no copy: pages show it at their size.
        let moving = is_moving_gif(&kept);
        if let Some(copy) = copy.filter(|copy| {
            !moving
                && (!card || picture_width(&kept).is_some_and(|w| w > copy.width * PAGE_COPY_SCALE))
        }) {
            let made = fit_picture(
                kept.clone(),
                &copy.path,
                copy.width.saturating_mul(PAGE_COPY_SCALE),
                copy.height
                    .map(|height| height.saturating_mul(PAGE_COPY_SCALE)),
            );
            if let Ok(made) = made {
                let _ = store.write(&copy.path, &made);
            }
        } else if card {
            if let Some((_, Some(copy), _)) = extras.get(&task.path) {
                let _ = fs::remove_file(store.overlay.join(&copy.path));
            }
        }
        Ok(kept)
    })
}

/// The width of a picture, from its first bytes.
fn picture_width(bytes: &[u8]) -> Option<u32> {
    ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .ok()?
        .into_dimensions()
        .ok()
        .map(|(width, _)| width)
}

/// Whether a photo on this device was kept at most [`PHOTO_WIDTH`] pixels
/// wide and may be larger on the site: exactly that wide, as a wider photo
/// was made; one narrower was kept at its own size. One the site does not
/// have is not.
fn kept_smaller(store: &TileStore, task: &PhotoTask) -> bool {
    if !task.photo || task.shown_at.is_some() || store.is_missing(&task.path) {
        return false;
    }
    let file = store.overlay.join(&task.path);
    let file = if file.is_file() {
        file
    } else {
        match &store.bundled {
            Some(root) if root.join(&task.path).is_file() => root.join(&task.path),
            _ => return false,
        }
    };
    image::image_dimensions(&file).is_ok_and(|(width, _)| width == PHOTO_WIDTH)
}

fn encode(image: &DynamicImage, format: ImageFormat) -> Result<Vec<u8>, String> {
    let mut out = Cursor::new(Vec::new());
    let result = match format {
        ImageFormat::Jpeg => {
            let rgb = image.to_rgb8();
            JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY).write_image(
                rgb.as_raw(),
                rgb.width(),
                rgb.height(),
                image::ExtendedColorType::Rgb8,
            )
        }
        ImageFormat::Png => {
            let rgba = image.to_rgba8();
            PngEncoder::new(&mut out).write_image(
                rgba.as_raw(),
                rgba.width(),
                rgba.height(),
                image::ExtendedColorType::Rgba8,
            )
        }
        // A GIF that does not move, made smaller: its colours chosen again.
        ImageFormat::Gif => image.to_rgba8().write_to(&mut out, ImageFormat::Gif),
        _ => {
            let rgba = image.to_rgba8();
            WebPEncoder::new_lossless(&mut out).write_image(
                rgba.as_raw(),
                rgba.width(),
                rgba.height(),
                image::ExtendedColorType::Rgba8,
            )
        }
    };
    result.map_err(|error| format!("it could not be made smaller: {error}"))?;
    Ok(out.into_inner())
}

/// A picture that could not be kept, for the job's list.
pub(super) fn failed_picture(task: &Task, reason: &str) -> FailedImage {
    FailedImage {
        url: task.url.clone(),
        reason: reason
            .trim()
            .trim_end_matches('.')
            .chars()
            .take(300)
            .collect(),
        status: status_of_reason(reason),
        no_answer: no_answer(reason),
    }
}

/// The log line of a picture that could not be kept: its address, the
/// answer code when there was one, and why.
pub(super) fn failure_line(failure: &FailedImage) -> String {
    format!(
        "Picture not kept: {} | {} | {} | the download goes on with the next picture",
        failure.url,
        match failure.status {
            Some(status) => format!("answer code {status}"),
            None if failure.no_answer => "no answer".to_owned(),
            None => "answered, no error code".to_owned(),
        },
        failure.reason
    )
}

/// The host of an address with its port when it names one, such as `img.example.org`.
fn site_text(address: &str) -> String {
    reqwest::Url::parse(address)
        .ok()
        .and_then(|url| {
            url.host_str().map(|host| match url.port() {
                Some(port) => format!("{host}:{port}"),
                None => host.to_owned(),
            })
        })
        .unwrap_or_default()
}

fn host_text(address: &str) -> String {
    reqwest::Url::parse(address)
        .ok()
        .and_then(|url| url.host_str().map(str::to_owned))
        .unwrap_or_default()
}

impl DownloadManager {
    /// How many pictures a pack lists to be fetched later, how many are not
    /// here yet, and its photo job. Blocking: it looks at every file.
    pub fn photos_plan(&self, pack_id: &str) -> Result<PhotoPlan, String> {
        let store = self.store(pack_id)?;
        let root = store.bundled.clone().expect("set by store()");
        let tasks = photo_tasks(&root)?;
        let remaining = tasks
            .iter()
            .filter(|task| !store.is_done(&task.path))
            .count() as u64;
        let mut hosts: Vec<String> = tasks.iter().map(|task| host_text(&task.url)).collect();
        hosts.sort();
        hosts.dedup();
        let key = photos_key(pack_id);
        let schedule = lock(&self.schedule);
        let job = schedule
            .jobs
            .get(&key)
            .map(|job| Self::snapshot_in(&schedule, job));
        let busy_with = schedule
            .holders
            .iter()
            .find(|id| **id != key)
            .and_then(|id| schedule.jobs.get(id))
            .map(|job| job.title.clone());
        drop(schedule);
        let kept_smaller = if *lock(&self.photo_size) == PhotoSize::Full {
            tasks
                .iter()
                .filter(|task| kept_smaller(&store, task))
                .count() as u64
        } else {
            0
        };
        let type_pictures = tasks.iter().filter(|task| task.of_type).count() as u64;
        let type_pictures_remaining = tasks
            .iter()
            .filter(|task| task.of_type && !store.is_done(&task.path))
            .count() as u64;
        Ok(PhotoPlan {
            pack_id: pack_id.to_owned(),
            total: tasks.len() as u64,
            remaining,
            hosts,
            job,
            busy_with,
            kept_smaller,
            type_pictures,
            type_pictures_remaining,
        })
    }

    /// The current or last photo job of a pack.
    pub fn photos_snapshot(&self, pack_id: &str) -> Option<Snapshot> {
        self.snapshot(&photos_key(pack_id))
    }

    /// Starts downloading the pictures a pack lists to be fetched later
    /// that are not here yet. When another job is downloading, it queues
    /// behind it.
    pub fn start_photos(self: &Arc<Self>, pack_id: &str) -> Result<Snapshot, String> {
        self.start_photos_with(pack_id, false, false)
    }

    /// "Get this map's icons": [`Self::start_photos`] for the pictures of
    /// the pack's types only, as the same job (one picture at a time, the
    /// same pace, rules and log).
    pub fn start_type_pictures(self: &Arc<Self>, pack_id: &str) -> Result<Snapshot, String> {
        self.start_photos_with(pack_id, false, true)
    }

    /// "Download again at full size": [`Self::start_photos`], and the photos
    /// of locations and entries kept smaller before ([`PhotoPlan::kept_smaller`])
    /// asked for once more each, their files replaced by what comes. Only
    /// while the download settings keep photos at full size.
    pub fn start_photos_again(self: &Arc<Self>, pack_id: &str) -> Result<Snapshot, String> {
        if *lock(&self.photo_size) != PhotoSize::Full {
            return Err(
                "The download settings keep location photos smaller. Choose Full size there first."
                    .to_owned(),
            );
        }
        self.start_photos_with(pack_id, true, false)
    }

    /// "Try these again": [`Self::start_photos`] for the pictures at these
    /// addresses only (a picture's address, or the copy its page showed),
    /// as the same job.
    pub fn start_photos_only(
        self: &Arc<Self>,
        pack_id: &str,
        addresses: &[String],
    ) -> Result<Snapshot, String> {
        let only: HashSet<String> = addresses.iter().cloned().collect();
        self.start_photos_with_only(pack_id, false, false, Some(&only))
    }

    fn start_photos_with(
        self: &Arc<Self>,
        pack_id: &str,
        again: bool,
        types_only: bool,
    ) -> Result<Snapshot, String> {
        self.start_photos_with_only(pack_id, again, types_only, None)
    }

    fn start_photos_with_only(
        self: &Arc<Self>,
        pack_id: &str,
        again: bool,
        types_only: bool,
        only: Option<&HashSet<String>>,
    ) -> Result<Snapshot, String> {
        let store = self.store(pack_id)?;
        let root = store.bundled.clone().expect("set by store()");
        let mut all = photo_tasks(&root)?;
        if let Some(only) = only {
            all.retain(|task| {
                only.contains(&task.url)
                    || task
                        .shown_at
                        .as_ref()
                        .is_some_and(|shown| only.contains(shown))
            });
            if all.is_empty() {
                return Err("None of those pictures is listed by this pack now.".to_owned());
            }
        }
        if types_only {
            all.retain(|task| task.of_type);
            if all.is_empty() {
                return Err("This map has no icons of its own to download.".to_owned());
            }
        }
        if all.is_empty() {
            return Err("This pack lists no photos to download.".to_owned());
        }
        // Which to ask for again: looked at before the job is listed.
        let replace: HashSet<PathBuf> = if again {
            all.iter()
                .filter(|task| kept_smaller(&store, task))
                .map(|task| task.path.clone())
                .collect()
        } else {
            HashSet::new()
        };
        let photo_size = *lock(&self.photo_size);
        let name = photos_name(&all);
        let client =
            http_client().map_err(|error| format!("Could not start downloading: {error}"))?;
        let folder = self.pack_folder(pack_id);
        let title = read_head(&root).map_or_else(|_| pack_id.to_owned(), |head| head.title);
        let key = photos_key(pack_id);
        let mut schedule = lock(&self.schedule);
        if let Some(job) = schedule.jobs.get(&key).filter(|job| !job.finished) {
            return Err(if job.paused {
                "This download is paused. Resume it instead.".to_owned()
            } else {
                "The photos of this pack are already downloading or waiting their turn.".to_owned()
            });
        }
        let pack_lock = match &folder {
            Some(folder) => Some(PackLock::acquire(folder)?),
            None => None,
        };
        let total = all.len() as u64;
        let status_revision = schedule
            .jobs
            .get(&key)
            .map_or(0, |job| lock(&job.progress).snapshot.status_revision);
        let now = Instant::now();
        let mut picture_hosts: Vec<String> = all.iter().map(|task| host_text(&task.url)).collect();
        picture_hosts.sort();
        picture_hosts.dedup();
        // One picture at a time, with the person's pause after each, unless
        // the rules files of the pictures' sites set the pace of their pictures.
        let (own_pace, from_file) = self.photo_pace_of(&picture_hosts);
        // Which jobs of photos may download side by side: those whose pictures share no host
        // (with its port, so that two servers of one computer count as two).
        let mut sites: Vec<String> = all.iter().map(|task| site_text(&task.url)).collect();
        sites.sort();
        sites.dedup();
        let progress = Arc::new(Mutex::new(Progress {
            snapshot: Snapshot {
                pack_id: pack_id.to_owned(),
                title: title.clone(),
                detail: Detail::Full,
                state: JobState::Queued,
                reason: None,
                stop_detail: None,
                queue_position: None,
                waiting_for: None,
                maps: vec![MapProgress {
                    map_id: "photos".to_owned(),
                    name: name.to_owned(),
                    done: 0,
                    total,
                }],
                done: 0,
                total,
                saved: 0,
                missing: 0,
                not_asked: 0,
                failed: 0,
                bytes: 0,
                tiles_per_second: 0.0,
                bytes_per_second: 0.0,
                seconds_left: Some(estimate_seconds(&own_pace, total, total * 200_000)),
                status_revision,
                finished_at: None,
                failures: Vec::new(),
            },
            layer_maps: vec![0],
            recent: VecDeque::new(),
            started: now,
            created: now,
            logged_at: now,
            logged_done: 0,
            denied: 0,
        }));
        let photo_pace: SharedPace = Arc::new(Mutex::new(own_pace));
        // A picture that cannot be kept is skipped: only pictures that get
        // no answer at all, ten in a row, stop the job (a lost connection).
        let settings = Settings {
            concurrency: own_pace.concurrency,
            max_tile_bytes: MAX_PHOTO_BYTES,
            stop_only_without_answer: true,
            ..self.settings.clone()
        };
        let transform = photo_transform(&all, store.clone(), photo_size);
        let (control, receiver) = watch::channel(Control::Pause);
        let downloader = Arc::new(
            Downloader::new(client, settings, store, receiver)
                .with_pace(photo_pace)
                .with_log(self.log.clone())
                .with_transform(transform),
        );
        schedule.jobs.insert(
            key.clone(),
            Job {
                pack_id: key.clone(),
                title: format!("{name} of {title}"),
                control,
                progress: Arc::clone(&progress),
                downloader: Arc::clone(&downloader),
                finished: false,
                paused: false,
                lock: pack_lock,
                photos: true,
                hosts: sites,
            },
        );
        schedule.queue.push_back(key.clone());
        drop(schedule);

        let this = Arc::clone(self);
        let label: Arc<str> = Arc::from(name);
        let hosts = picture_hosts;
        // A full file not kept earlier in this run of the app: only the
        // copy its page showed is asked for.
        let not_kept = lock(&self.full_not_kept).clone();
        let tasks: Vec<Task> = all
            .into_iter()
            .map(|task| {
                let (url, fallback) = match task.shown_at {
                    Some(shown) if not_kept.contains(&task.url) => (shown, None),
                    shown => (task.url, shown),
                };
                Task {
                    label: Some(Arc::clone(&label)),
                    fallback,
                    replace: replace.contains(&task.path),
                    ..Task::new(0, url, task.path)
                }
            })
            .collect();
        let job_key = key.clone();
        let job_title = title.clone();
        let again_count = replace.len();
        tokio::spawn(async move {
            let title = job_title;
            let present = {
                let (store, paths) = (
                    downloader.store().clone(),
                    tasks
                        .iter()
                        .filter(|task| !task.replace)
                        .map(|task| task.path.clone())
                        .collect::<Vec<_>>(),
                );
                tokio::task::spawn_blocking(move || {
                    paths.iter().filter(|path| store.is_done(path)).count() as u64
                })
                .await
                .unwrap_or(0)
            };
            this.log.info(
                Area::Download,
                format!(
                    "Download started: {name} of {title} ({}), {total} pictures listed, {present} already there, {} to fetch{}, {}{} | from {} | settings: {}",
                    pack_of_key(&job_key),
                    total.saturating_sub(present),
                    if again_count > 0 {
                        format!(" ({again_count} of them kept smaller before, asked for again at full size)")
                    } else {
                        String::new()
                    },
                    match (own_pace.concurrency, from_file) {
                        (1, None) => "one at a time".to_owned(),
                        (1, Some(_)) => "one at a time, at the pace of the site's rules file".to_owned(),
                        (n, _) => format!("{n} at a time, at the pace of the site's rules file"),
                    },
                    // The size setting counts for photos of locations only.
                    if name == PHOTOS_NAME {
                        match photo_size {
                            PhotoSize::Full => ", location photos kept at full size",
                            PhotoSize::Smaller => ", location photos kept smaller",
                        }
                    } else {
                        ""
                    },
                    hosts.join(", "),
                    own_pace.describe(),
                ),
            );
            let on_outcome: OnOutcome = {
                let progress = Arc::clone(&progress);
                let log = this.log.clone();
                Arc::new(move |task: &Task, outcome: &Outcome| {
                    let line = {
                        let mut progress = lock(&progress);
                        progress.record(task, outcome);
                        if matches!(outcome, Outcome::Saved(_)) {
                            progress.snapshot.status_revision += 1;
                        }
                        if let Outcome::Failed(reason) = outcome {
                            let failure = failed_picture(task, reason);
                            log.warn(Area::Download, failure_line(&failure));
                            let failures = &mut progress.snapshot.failures;
                            if failures.len() < MAX_LISTED_FAILURES {
                                failures.push(failure);
                            }
                        }
                        progress.progress_line()
                    };
                    if let Some(line) = line {
                        log.info(Area::Download, line);
                    }
                })
            };
            let mut result = downloader.run(Arc::new(tasks), on_outcome).await;
            if result.is_ok() {
                result = downloader.commit_pending();
            }
            lock(&this.full_not_kept).extend(downloader.fell_back());
            this.finish(&job_key, Detail::Full, result);
        });
        self.dispatch();
        let snapshot = self.snapshot(&key).expect("just added");
        if snapshot.state == JobState::Queued {
            self.log.info(
                Area::Download,
                format!(
                    "Download of the photos of {title} ({pack_id}) is queued, number {} in line",
                    snapshot.queue_position.unwrap_or(0),
                ),
            );
        }
        Ok(snapshot)
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use image::{Rgb, RgbImage};

    use super::*;
    use crate::tiles::{
        download::{
            tests::{ensure_crypto, MockServer, Reply},
            Settings,
        },
        store::tests::TempDir,
    };

    fn picture(width: u32, height: u32, format: ImageFormat) -> Vec<u8> {
        let image =
            DynamicImage::ImageRgb8(RgbImage::from_pixel(width, height, Rgb([90, 140, 60])));
        encode(&image, format).unwrap()
    }

    fn gif_picture(width: u32, height: u32) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        DynamicImage::new_rgb8(width, height)
            .write_to(&mut out, ImageFormat::Gif)
            .unwrap();
        out.into_inner()
    }

    fn size_of(bytes: &[u8]) -> (u32, u32) {
        ImageReader::new(Cursor::new(bytes))
            .with_guessed_format()
            .unwrap()
            .into_dimensions()
            .unwrap()
    }

    #[test]
    fn makes_a_wide_photo_smaller_and_keeps_a_narrow_one() {
        let wide = picture(2560, 1440, ImageFormat::Png);
        let small = shrink_photo(wide, Path::new("pictures/a.jpg")).unwrap();
        assert!(small.starts_with(&[0xff, 0xd8, 0xff]));
        assert_eq!(size_of(&small), (1280, 720));
        let narrow = picture(640, 400, ImageFormat::Jpeg);
        assert_eq!(
            shrink_photo(narrow.clone(), Path::new("pictures/b.jpg")).unwrap(),
            narrow
        );
        // Kept in the kind its file name says, never made larger.
        let png = shrink_photo(narrow, Path::new("pictures/b.png")).unwrap();
        assert!(png.starts_with(&[0x89, b'P', b'N', b'G']));
        assert_eq!(size_of(&png), (640, 400));
        let webp =
            shrink_photo(picture(1500, 300, ImageFormat::Png), Path::new("p/c.webp")).unwrap();
        assert_eq!(&webp[8..12], b"WEBP");
        assert_eq!(size_of(&webp), (1280, 256));
        assert!(shrink_photo(b"not a picture".to_vec(), Path::new("p/d.jpg")).is_err());
        assert!(shrink_photo(picture(10, 10, ImageFormat::Png), Path::new("p/e.bmp")).is_err());
    }

    #[test]
    fn lists_only_pictures_it_may_ask_for() {
        let dir = TempDir::new("photo-tasks");
        fs::write(
            dir.0.join("pictures.json"),
            r#"[
              {"id":"t:picture:a","file":"pictures/a.jpg","shareable":false,"remote":"https://pictures.example.com/a.png"},
              {"id":"t:picture:b","file":"pictures/b.jpg","shareable":true},
              {"id":"t:picture:c","file":"pictures/c.jpg","remote":"http://pictures.example.com/c.png"},
              {"id":"t:picture:d","file":"../d.jpg","remote":"https://pictures.example.com/d.png"},
              {"id":"t:picture:e","file":"pictures/e.png","remote":"http://127.0.0.1:9/e.png"},
              {"id":"t:picture:f","file":"pictures/f.png","remote":"ftp://pictures.example.com/f.png"}
            ]"#,
        )
        .unwrap();
        let tasks = photo_tasks(&dir.0).unwrap();
        assert_eq!(
            tasks,
            vec![
                PhotoTask::plain("https://pictures.example.com/a.png", "pictures/a.jpg"),
                PhotoTask::plain("http://127.0.0.1:9/e.png", "pictures/e.png"),
            ]
        );
        assert!(photo_tasks(&dir.0.join("none")).unwrap().is_empty());
    }

    #[test]
    fn reads_the_copy_shown_and_the_copy_for_pages_of_a_picture_kept_at_full_size() {
        let dir = TempDir::new("photo-full-tasks");
        fs::write(
            dir.0.join("pictures.json"),
            r#"[
              {"id":"t:picture:a","file":"pictures/a.png","shareable":false,"remote":"https://wiki.example.org/files/A.png?1",
               "shownAt":"https://wiki.example.org/files/small/40/A.png?1","pageCopy":{"file":"pictures/a.page.png","width":40,"height":30}},
              {"id":"t:picture:b","file":"pictures/b.png","shareable":false,"remote":"https://wiki.example.org/files/B.png",
               "shownAt":"https://elsewhere.example.com/B.png","pageCopy":{"file":"pictures/b.png","width":40}},
              {"id":"t:picture:c","file":"pictures/c.png","shareable":false,"remote":"https://wiki.example.org/files/C.png",
               "shownAt":"ftp://wiki.example.org/C.png","pageCopy":{"file":"../c.page.png","width":0}}
            ]"#,
        )
        .unwrap();
        let tasks = photo_tasks(&dir.0).unwrap();
        assert_eq!(
            tasks[0],
            PhotoTask {
                url: "https://wiki.example.org/files/A.png?1".to_owned(),
                path: PathBuf::from("pictures/a.png"),
                shown_at: Some("https://wiki.example.org/files/small/40/A.png?1".to_owned()),
                page_copy: Some(PageCopy {
                    path: PathBuf::from("pictures/a.page.png"),
                    width: 40,
                    height: Some(30),
                    for_cards: false,
                }),
                photo: false,
                of_type: false,
                cut: None,
            }
        );
        // A copy shown on another host is never asked for; a copy for pages
        // that is the file itself, outside the folder or of no size is not made.
        assert_eq!(
            tasks[1],
            PhotoTask::plain("https://wiki.example.org/files/B.png", "pictures/b.png")
        );
        assert_eq!(
            tasks[2],
            PhotoTask::plain("https://wiki.example.org/files/C.png", "pictures/c.png")
        );
    }

    #[test]
    fn fits_a_size_into_a_box_keeping_its_shape() {
        assert_eq!(fitted(2000, 1000, 1280, u32::MAX), (1280, 640));
        assert_eq!(fitted(400, 300, 80, 60), (80, 60));
        assert_eq!(fitted(300, 400, 80, 60), (45, 60));
        assert_eq!(fitted(50, 40, 80, 60), (50, 40));
        assert_eq!(fitted(10_000, 1, 100, 100), (100, 1));
        assert_eq!(fitted(0, 0, 0, 0), (1, 1));
    }

    fn pack(dir: &Path, server: &MockServer) {
        fs::create_dir_all(dir).unwrap();
        fs::write(
            dir.join("manifest.json"),
            r#"{"schemaVersion":2,"gameId":"t","title":"Test Isle","packVersion":"1.0.0"}"#,
        )
        .unwrap();
        fs::write(
            dir.join("pictures.json"),
            format!(
                r#"[{{"id":"t:picture:a","file":"pictures/a.jpg","shareable":false,"remote":"{}"}},
                    {{"id":"t:picture:b","file":"pictures/b.jpg","shareable":false,"remote":"{}"}},
                    {{"id":"t:picture:c","file":"pictures/c.png","shareable":false,"remote":"{}"}}]"#,
                server.url("/media/a.png"),
                server.url("/media/b.png"),
                server.url("/media/c.png"),
            ),
        )
        .unwrap();
    }

    fn manager(dir: &TempDir, pack_dir: &Path) -> Arc<DownloadManager> {
        let registry = PackRegistry::default();
        registry.register_folder("t", pack_dir).unwrap();
        Arc::new(
            DownloadManager::with_settings(
                dir.0.join("data"),
                registry,
                Settings {
                    delay: Duration::from_millis(1),
                    backoff: Duration::from_millis(1),
                    ..Settings::default()
                },
            )
            .with_log(ActivityLog::new(dir.0.join("logs"), "Atlas", "0.4.4")),
        )
    }

    /// Waits for the photo job to end. The budget is generous (30 s): the
    /// job decodes and shrinks pictures in an unoptimised test build while
    /// the whole suite runs in parallel, which took over 4 s on a CI runner
    /// once the suite grew; a job that ends returns at once.
    async fn wait_done(manager: &DownloadManager, pack_id: &str) -> Snapshot {
        for _ in 0..3_000 {
            let snapshot = manager.photos_snapshot(pack_id).unwrap();
            if !matches!(
                snapshot.state,
                JobState::Queued | JobState::Waiting | JobState::Running
            ) {
                return snapshot;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("the photo job did not end");
    }

    #[tokio::test]
    async fn downloads_listed_pictures_one_at_a_time_and_makes_them_smaller() {
        ensure_crypto();
        let wide = picture(2000, 1000, ImageFormat::Png);
        let server = MockServer::start(Arc::new(move |path: &str, _| match path {
            "/media/a.png" | "/media/c.png" => Reply::image(wide.clone()),
            _ => Reply::status(404),
        }))
        .await;
        let dir = TempDir::new("photo-job");
        let pack_dir = dir.0.join("pack");
        pack(&pack_dir, &server);
        let manager = manager(&dir, &pack_dir);
        let plan = manager.photos_plan("t").unwrap();
        assert_eq!((plan.total, plan.remaining), (3, 3));
        manager.start_photos("t").unwrap();
        assert!(manager.is_active("t"));
        assert_eq!(manager.active_packs(), vec!["t".to_owned()]);
        let done = wait_done(&manager, "t").await;
        assert_eq!(done.state, JobState::Done, "{:?}", done.reason);
        assert_eq!((done.saved, done.missing), (2, 1));
        let a = fs::read(pack_dir.join("pictures/a.jpg")).unwrap();
        assert!(a.starts_with(&[0xff, 0xd8, 0xff]));
        assert_eq!(size_of(&a), (1280, 640));
        assert_eq!(
            size_of(&fs::read(pack_dir.join("pictures/c.png")).unwrap()),
            (1280, 640)
        );
        // One request at a time, every one with the app's own name only.
        assert!(
            server
                .in_flight_max
                .load(std::sync::atomic::Ordering::SeqCst)
                <= 1
        );
        let seen = server.seen();
        assert_eq!(seen.len(), 3);
        for request in &seen {
            assert_eq!(
                request.headers.get("user-agent").map(String::as_str),
                Some(crate::tiles::download::USER_AGENT)
            );
        }
        // Nothing left to fetch: the one not on the server is remembered.
        assert_eq!(manager.photos_plan("t").unwrap().remaining, 0);
        // No job record is left for a photo job.
        assert!(!pack_dir.join(META_DIR).join(JOB_FILE).exists());
    }

    /// A made-up sheet of icons: its left half red, its right half blue.
    fn sheet(width: u32, height: u32) -> Vec<u8> {
        let image = RgbImage::from_fn(width, height, |x, _| {
            if x < width / 2 {
                Rgb([200, 30, 30])
            } else {
                Rgb([30, 30, 200])
            }
        });
        encode(&DynamicImage::ImageRgb8(image), ImageFormat::Png).unwrap()
    }

    fn colour_at(bytes: &[u8], x: u32, y: u32) -> [u8; 3] {
        image::load_from_memory(bytes)
            .unwrap()
            .to_rgb8()
            .get_pixel(x, y)
            .0
    }

    #[test]
    fn cuts_a_part_of_a_picture_and_refuses_one_outside_it() {
        let bytes = sheet(40, 20);
        let cut = |x, y, width, height| Cut {
            x,
            y,
            width,
            height,
        };
        let right = cut_picture(&bytes, cut(20, 0, 20, 20)).unwrap();
        assert!(right.starts_with(b"\x89PNG"));
        assert_eq!(size_of(&right), (20, 20));
        assert_eq!(colour_at(&right, 0, 0), [30, 30, 200]);
        let left = cut_picture(&bytes, cut(0, 5, 10, 10)).unwrap();
        assert_eq!(size_of(&left), (10, 10));
        assert_eq!(colour_at(&left, 9, 9), [200, 30, 30]);
        assert!(cut_picture(&bytes, cut(30, 0, 20, 20)).is_err());
        assert!(cut_picture(&bytes, cut(0, 0, 40, 21)).is_err());
        assert!(cut_picture(b"not a picture", cut(0, 0, 1, 1)).is_err());
        // A picture's cut: whole numbers, sides of a pixel at least.
        assert_eq!(
            Cut::of(&serde_json::json!({"cut": {"x": 1, "y": 2, "width": 3, "height": 4}})),
            Some(cut(1, 2, 3, 4))
        );
        for wrong in [
            serde_json::json!({"cut": {"x": 1, "y": 2, "width": 0, "height": 4}}),
            serde_json::json!({"cut": {"x": -1, "y": 2, "width": 3, "height": 4}}),
            serde_json::json!({"cut": {"x": 1.5, "y": 2, "width": 3, "height": 4}}),
            serde_json::json!({"file": "pictures/a.png"}),
        ] {
            assert_eq!(Cut::of(&wrong), None, "{wrong}");
        }
    }

    /// A pack whose two types are drawn with icons on one made-up sheet, and
    /// with one photo of its own.
    fn icon_pack(dir: &Path, server: &MockServer) {
        fs::create_dir_all(dir).unwrap();
        fs::write(
            dir.join("manifest.json"),
            r#"{"schemaVersion":2,"gameId":"t","title":"Test Isle","packVersion":"1.0.0"}"#,
        )
        .unwrap();
        fs::write(
            dir.join("categories.json"),
            r#"[{"id":"t:cat:red","name":"Red","icon":"star","picture":"t:picture:t-red"},
                {"id":"t:cat:blue","name":"Blue","icon":"star","picture":"t:picture:t-blue"}]"#,
        )
        .unwrap();
        let sheet = server.url("/media/sheet.png");
        fs::write(
            dir.join("pictures.json"),
            format!(
                r#"[{{"id":"t:picture:t-red","file":"pictures/t-red.png","shareable":false,"remote":"{sheet}","cut":{{"x":0,"y":0,"width":20,"height":20}}}},
                    {{"id":"t:picture:t-blue","file":"pictures/t-blue.png","shareable":false,"remote":"{sheet}","cut":{{"x":20,"y":0,"width":20,"height":20}}}},
                    {{"id":"t:picture:a","file":"pictures/a.jpg","shareable":false,"remote":"{}"}}]"#,
                server.url("/media/a.png"),
            ),
        )
        .unwrap();
    }

    #[tokio::test]
    async fn gets_the_maps_icons_alone_asking_for_a_sheet_once() {
        ensure_crypto();
        let made_up = sheet(40, 20);
        let photo = picture(30, 20, ImageFormat::Png);
        let server = MockServer::start(Arc::new(move |path: &str, _| match path {
            "/media/sheet.png" => Reply::image(made_up.clone()),
            "/media/a.png" => Reply::image(photo.clone()),
            _ => Reply::status(404),
        }))
        .await;
        let dir = TempDir::new("photo-icons");
        let pack_dir = dir.0.join("pack");
        icon_pack(&pack_dir, &server);
        let tasks = photo_tasks(&pack_dir).unwrap();
        assert_eq!(
            tasks.iter().map(|task| task.of_type).collect::<Vec<_>>(),
            [true, true, false]
        );
        assert_eq!(kept_width(&tasks[0], PhotoSize::Full), TYPE_PICTURE_WIDTH);
        let manager = manager(&dir, &pack_dir);
        let plan = manager.photos_plan("t").unwrap();
        assert_eq!((plan.type_pictures, plan.type_pictures_remaining), (2, 2));

        manager.start_type_pictures("t").unwrap();
        let done = wait_done(&manager, "t").await;
        assert_eq!(done.state, JobState::Done, "{:?}", done.reason);
        let red = fs::read(pack_dir.join("pictures/t-red.png")).unwrap();
        let blue = fs::read(pack_dir.join("pictures/t-blue.png")).unwrap();
        assert_eq!((size_of(&red), size_of(&blue)), ((20, 20), (20, 20)));
        assert_eq!(colour_at(&red, 10, 10), [200, 30, 30]);
        assert_eq!(colour_at(&blue, 10, 10), [30, 30, 200]);
        // The sheet was asked for once; the photo not at all.
        let seen: Vec<String> = server.seen().iter().map(|r| r.path.clone()).collect();
        assert_eq!(seen, ["/media/sheet.png"]);
        assert!(!pack_dir.join("pictures/a.jpg").exists());
        let plan = manager.photos_plan("t").unwrap();
        assert_eq!((plan.type_pictures_remaining, plan.remaining), (0, 1));
    }

    const DRAWING: &str = r##"<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10" viewBox="0 0 20 10">
  <rect width="10" height="10" fill="#ff0000"/>
  <image href="https://pictures.example.com/inside.png" width="5" height="5"/>
  <image href="/etc/hostname" width="5" height="5"/>
</svg>"##;

    /// A GIF of `frames` pictures, `width` × `height`, each another colour.
    fn moving_gif(width: u32, height: u32, frames: u8) -> Vec<u8> {
        use image::{codecs::gif::GifEncoder, Delay, Frame};
        let mut out = Vec::new();
        {
            let mut encoder = GifEncoder::new(&mut out);
            for n in 0..frames {
                let picture = RgbaImage::from_pixel(width, height, Rgba([n * 60, 90, 200, 255]));
                encoder
                    .encode_frame(Frame::from_parts(
                        picture,
                        0,
                        0,
                        Delay::from_numer_denom_ms(100, 1),
                    ))
                    .unwrap();
            }
        }
        out
    }

    #[test]
    fn counts_the_pictures_of_a_gif() {
        assert_eq!(gif_frames(&gif_picture(30, 20)), Some(1));
        assert_eq!(gif_frames(&moving_gif(30, 20, 1)), Some(1));
        assert_eq!(gif_frames(&moving_gif(30, 20, 3)), Some(2));
        assert_eq!(gif_frames(&picture(30, 20, ImageFormat::Png)), None);
        assert_eq!(gif_frames(b"GIF89a"), None);
        let moving = moving_gif(30, 20, 3);
        assert_eq!(gif_frames(&moving[..40]), None);
        assert!(is_moving_gif(&moving));
        assert!(!is_moving_gif(&gif_picture(30, 20)));
    }

    #[test]
    fn keeps_a_gif_that_moves_as_it_came() {
        // However wide, as a GIF it stays the file it is.
        let moving = moving_gif(PHOTO_WIDTH + 20, 10, 3);
        let kept = shrink_photo(moving.clone(), Path::new("pictures/m.gif")).unwrap();
        assert_eq!(kept, moving);
        // For a file named as another type, its first picture, as before.
        let png = shrink_photo(moving.clone(), Path::new("pictures/m.png")).unwrap();
        assert!(png.starts_with(&[0x89, b'P', b'N', b'G']));
        assert_eq!(size_of(&png), (PHOTO_WIDTH, 10));
        // A GIF that does not move: as it came when narrow enough, else a
        // narrower GIF.
        let still = gif_picture(30, 20);
        assert_eq!(
            shrink_photo(still.clone(), Path::new("pictures/s.gif")).unwrap(),
            still
        );
        let wide = shrink_photo(gif_picture(2560, 20), Path::new("pictures/w.gif")).unwrap();
        assert!(looks_like_gif(&wide));
        assert_eq!(size_of(&wide), (PHOTO_WIDTH, 10));
        assert_eq!(gif_frames(&wide), Some(1));
        // One larger than the largest answer kept: its first picture only.
        let mut huge = moving_gif(40, 20, 2);
        huge.resize(MAX_PHOTO_BYTES + 1, 0);
        assert!(!is_moving_gif(&huge));
        let first = shrink_photo(huge, Path::new("pictures/h.gif")).unwrap();
        assert_eq!(gif_frames(&first), Some(1));
        assert_eq!(size_of(&first), (40, 20));
    }

    #[tokio::test]
    async fn keeps_a_moving_gif_of_a_page_with_no_copy_for_pages() {
        ensure_crypto();
        let moving = moving_gif(300, 200, 4);
        let still = gif_picture(300, 200);
        let (moving_body, still_body) = (moving.clone(), still.clone());
        let server = MockServer::start(Arc::new(move |path: &str, _| {
            let body = if path.starts_with("/files/Moving.gif") {
                moving_body.clone()
            } else {
                still_body.clone()
            };
            Reply {
                headers: vec![("Content-Type", "image/gif".to_owned())],
                body,
                ..Reply::status(200)
            }
        }))
        .await;
        let dir = TempDir::new("photo-moving-gif");
        let pack_dir = dir.0.join("pack");
        fs::create_dir_all(&pack_dir).unwrap();
        fs::write(
            pack_dir.join("manifest.json"),
            r#"{"schemaVersion":2,"gameId":"t","title":"Test Isle","packVersion":"1.0.0"}"#,
        )
        .unwrap();
        fs::write(
            pack_dir.join("pictures.json"),
            format!(
                r#"[{{"id":"t:picture:m","file":"pictures/m.gif","shareable":false,"remote":"{}",
                     "shownAt":"{}","pageCopy":{{"file":"pictures/m.page.gif","width":100}}}},
                    {{"id":"t:picture:s","file":"pictures/s.gif","shareable":false,"remote":"{}",
                     "shownAt":"{}","pageCopy":{{"file":"pictures/s.page.gif","width":50}}}}]"#,
                server.url("/files/Moving.gif"),
                server.url("/files/small/100/Moving.gif"),
                server.url("/files/Still.gif"),
                server.url("/files/small/50/Still.gif"),
            ),
        )
        .unwrap();
        let manager = manager(&dir, &pack_dir);
        manager.start_photos("t").unwrap();
        let done = wait_done(&manager, "t").await;
        assert_eq!(done.state, JobState::Done, "{:?}", done.reason);
        // The one that moves, as it came, and no still copy for pages.
        assert_eq!(fs::read(pack_dir.join("pictures/m.gif")).unwrap(), moving);
        assert!(!pack_dir.join("pictures/m.page.gif").exists());
        // The one that does not move, with its copy for pages, a GIF too.
        assert_eq!(fs::read(pack_dir.join("pictures/s.gif")).unwrap(), still);
        let copy = fs::read(pack_dir.join("pictures/s.page.gif")).unwrap();
        assert!(looks_like_gif(&copy));
        assert_eq!(size_of(&copy), (100, 67));
        // One request a picture.
        assert_eq!(server.seen().len(), 2);
    }

    #[test]
    fn draws_a_drawing_as_a_picture() {
        // Four times its stated size; the left half red, the right see-through.
        let drawn = draw_svg(DRAWING.as_bytes()).unwrap().to_rgba8();
        assert_eq!((drawn.width(), drawn.height()), (80, 40));
        assert_eq!(drawn.get_pixel(10, 20).0, [255, 0, 0, 255]);
        assert_eq!(drawn.get_pixel(70, 20).0[3], 0);
        // A small one is drawn large enough, a large one no larger than the limit.
        let small = r#"<svg xmlns="http://www.w3.org/2000/svg" width="4" height="2"/>"#;
        let drawn = draw_svg(small.as_bytes()).unwrap();
        assert_eq!((drawn.width(), drawn.height()), (64, 32));
        let large = r#"<svg xmlns="http://www.w3.org/2000/svg" width="3000" height="60000"/>"#;
        let drawn = draw_svg(large.as_bytes()).unwrap();
        assert_eq!((drawn.width(), drawn.height()), (52, 1024));
        // One with text is drawn too, with whatever fonts the computer has.
        let text = r#"<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><text x="2" y="15">Ab</text></svg>"#;
        assert_eq!(draw_svg(text.as_bytes()).unwrap().width(), 160);
        // Not a drawing, and one too large to draw.
        assert!(draw_svg(b"<svg").is_err());
        let mut huge = small.as_bytes().to_vec();
        huge.resize(MAX_DRAWING_BYTES + 1, b' ');
        assert!(draw_svg(&huge).is_err());

        // A GIF picture is kept as its first frame, in the kind its file says.
        let gif = gif_picture(30, 20);
        assert!(crate::tiles::downscale::looks_like_gif(&gif));
        let kept = shrink_photo(gif, Path::new("pictures/g.png")).unwrap();
        assert!(kept.starts_with(&[0x89, b'P', b'N', b'G']));
        assert_eq!(size_of(&kept), (30, 20));

        // Kept in the kind its file says: see-through as PNG, on white as JPEG.
        let png = shrink_photo(DRAWING.as_bytes().to_vec(), Path::new("pictures/a.png")).unwrap();
        assert!(png.starts_with(&[0x89, b'P', b'N', b'G']));
        assert_eq!(size_of(&png), (80, 40));
        let jpeg = shrink_photo(DRAWING.as_bytes().to_vec(), Path::new("pictures/a.jpg")).unwrap();
        assert!(jpeg.starts_with(&[0xff, 0xd8, 0xff]));
        let pixels = image::load_from_memory(&jpeg).unwrap().to_rgb8();
        let right = pixels.get_pixel(70, 20).0;
        assert!(right.iter().all(|channel| *channel > 240), "{right:?}");
        let left = pixels.get_pixel(10, 20).0;
        assert!(left[0] > 200 && left[1] < 60 && left[2] < 60, "{left:?}");
    }

    #[tokio::test]
    async fn keeps_a_drawing_among_the_pictures_and_goes_on() {
        ensure_crypto();
        let png = picture(20, 20, ImageFormat::Png);
        let gif = gif_picture(30, 20);
        let server = MockServer::start(Arc::new(move |path: &str, _| match path {
            "/media/a.png" => Reply {
                headers: vec![("Content-Type", "image/svg+xml".to_owned())],
                body: DRAWING.as_bytes().to_vec(),
                ..Reply::status(200)
            },
            // A drawing that cannot be read counts as failed, no more.
            "/media/b.png" => Reply {
                headers: vec![("Content-Type", "image/svg+xml".to_owned())],
                body: b"<svg xmlns=\"http://www.w3.org/2000/svg\"><g></svg>".to_vec(),
                ..Reply::status(200)
            },
            "/media/c.png" => Reply {
                headers: vec![("Content-Type", "image/gif".to_owned())],
                body: gif.clone(),
                ..Reply::status(200)
            },
            _ => Reply::image(png.clone()),
        }))
        .await;
        let dir = TempDir::new("photo-drawing");
        let pack_dir = dir.0.join("pack");
        pack(&pack_dir, &server);
        let manager = manager(&dir, &pack_dir);
        manager.start_photos("t").unwrap();
        let done = wait_done(&manager, "t").await;
        assert_eq!(done.state, JobState::Done, "{:?}", done.reason);
        assert_eq!((done.saved, done.failed), (2, 1));
        let a = fs::read(pack_dir.join("pictures/a.jpg")).unwrap();
        assert!(a.starts_with(&[0xff, 0xd8, 0xff]));
        assert_eq!(size_of(&a), (80, 40));
        assert!(!pack_dir.join("pictures/b.jpg").exists());
        // The GIF picture is kept as a PNG, as its file says.
        let c = fs::read(pack_dir.join("pictures/c.png")).unwrap();
        assert!(c.starts_with(&[0x89, b'P', b'N', b'G']));
        assert_eq!(size_of(&c), (30, 20));
        // Nothing the drawing names was asked for.
        assert_eq!(server.seen().len(), 3);
    }

    /// Bytes as base64, for a picture held inside a drawing.
    fn base64(bytes: &[u8]) -> String {
        const LETTERS: &[u8; 64] =
            b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::new();
        for chunk in bytes.chunks(3) {
            let n = chunk
                .iter()
                .enumerate()
                .fold(0u32, |n, (i, byte)| n | (u32::from(*byte) << (16 - 8 * i)));
            for i in 0..4 {
                if i <= chunk.len() {
                    out.push(char::from(LETTERS[((n >> (18 - 6 * i)) & 63) as usize]));
                } else {
                    out.push('=');
                }
            }
        }
        out
    }

    #[test]
    fn draws_a_picture_held_inside_a_drawing_and_opens_a_compressed_one() {
        use std::io::Write;
        // A drawing made of one picture inside it, as drawings exported
        // from a game's files often are: drawn, not left empty.
        let inside = picture(8, 8, ImageFormat::Png);
        let drawing = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="8" height="8"><image width="8" height="8" xlink:href="data:image/png;base64,{}"/></svg>"#,
            base64(&inside)
        );
        let drawn = draw_svg(drawing.as_bytes()).unwrap().to_rgba8();
        assert_eq!(drawn.get_pixel(32, 32).0, [90, 140, 60, 255]);
        // A drawing sent compressed is opened, then drawn.
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(DRAWING.as_bytes()).unwrap();
        let compressed = encoder.finish().unwrap();
        let opened = crate::tiles::downscale::opened_drawing(&compressed).unwrap();
        let png = shrink_photo(opened, Path::new("pictures/a.png")).unwrap();
        assert_eq!(size_of(&png), (80, 40));
    }

    /// A pack listing `count` pictures, `p0.svg` to `p<count - 1>.svg`, on `server`.
    fn many_pack(dir: &Path, server: &MockServer, count: usize) {
        fs::create_dir_all(dir).unwrap();
        fs::write(
            dir.join("manifest.json"),
            r#"{"schemaVersion":2,"gameId":"t","title":"Test Isle","packVersion":"1.0.0"}"#,
        )
        .unwrap();
        let pictures: Vec<String> = (0..count)
            .map(|n| {
                format!(
                    r#"{{"id":"t:picture:p{n}","file":"pictures/p{n}.png","shareable":false,"remote":"{}"}}"#,
                    server.url(&format!("/images/p{n}.svg?1"))
                )
            })
            .collect();
        fs::write(
            dir.join("pictures.json"),
            format!("[{}]", pictures.join(",")),
        )
        .unwrap();
    }

    #[tokio::test]
    async fn skips_pictures_it_cannot_keep_lists_them_and_tries_those_again() {
        ensure_crypto();
        let png = picture(20, 20, ImageFormat::Png);
        let server = MockServer::start(Arc::new(move |path: &str, _| {
            let n: usize = path
                .trim_start_matches("/images/p")
                .split('.')
                .next()
                .and_then(|n| n.parse().ok())
                .unwrap_or(99);
            match n {
                // Twelve in a row that the site answers but that cannot be kept.
                0..=3 => Reply::status(406),
                4..=7 => Reply {
                    headers: vec![("Content-Type", "text/plain".to_owned())],
                    body: b"no picture here".to_vec(),
                    ..Reply::status(200)
                },
                8..=11 => Reply {
                    headers: vec![("Content-Type", "image/svg+xml".to_owned())],
                    body: b"<svg xmlns=\"http://www.w3.org/2000/svg\"><g></svg>".to_vec(),
                    ..Reply::status(200)
                },
                12 => Reply {
                    headers: vec![("Content-Type", "image/svg+xml".to_owned())],
                    body: DRAWING.as_bytes().to_vec(),
                    ..Reply::status(200)
                },
                _ => Reply::image(png.clone()),
            }
        }))
        .await;
        let dir = TempDir::new("photo-skips");
        let pack_dir = dir.0.join("pack");
        many_pack(&pack_dir, &server, 14);
        let manager = manager(&dir, &pack_dir);
        manager.start_photos("t").unwrap();
        let done = wait_done(&manager, "t").await;
        // Not stopped after ten in a row: each is skipped and listed.
        assert_eq!(done.state, JobState::Done, "{:?}", done.reason);
        assert_eq!((done.saved, done.failed, done.done), (2, 12, 14));
        assert_eq!(done.failures.len(), 12);
        let first = &done.failures[0];
        assert_eq!(first.url, server.url("/images/p0.svg?1"));
        assert_eq!(first.status, Some(406));
        assert!(first.reason.contains("HTTP 406"), "{}", first.reason);
        assert!(!first.no_answer);
        assert_eq!(done.failures[4].status, None);
        assert!(
            done.failures[4].reason.contains("not an image"),
            "{}",
            done.failures[4].reason
        );
        assert!(
            done.failures[8].reason.contains("drawing"),
            "{}",
            done.failures[8].reason
        );
        assert!(done
            .reason
            .as_deref()
            .unwrap()
            .contains("12 pictures could not be kept"));
        assert!(pack_dir.join("pictures/p12.png").exists());
        // Each is in the activity log with its address and its answer code.
        let log = fs::read_dir(dir.0.join("logs"))
            .unwrap()
            .map(|entry| fs::read_to_string(entry.unwrap().path()).unwrap_or_default())
            .collect::<String>();
        assert!(
            log.contains(&format!(
                "Picture not kept: {} | answer code 406 | HTTP 406",
                server.url("/images/p0.svg?1")
            )),
            "{log}"
        );
        // "Try these again": only those asked for.
        let asked = server.seen().len();
        manager
            .start_photos_only(
                "t",
                &[
                    server.url("/images/p0.svg?1"),
                    server.url("/images/p5.svg?1"),
                ],
            )
            .unwrap();
        let again = wait_done(&manager, "t").await;
        assert_eq!((again.total, again.failed), (2, 2));
        assert_eq!(server.seen().len(), asked + 2);
        assert!(manager
            .start_photos_only("t", &["https://elsewhere.example.com/x.svg".to_owned()])
            .is_err());
    }

    #[tokio::test]
    async fn stops_after_ten_pictures_in_a_row_get_no_answer() {
        ensure_crypto();
        let server = MockServer::start(Arc::new(|_: &str, _| Reply {
            hang_up: true,
            ..Reply::status(200)
        }))
        .await;
        let dir = TempDir::new("photo-no-answer");
        let pack_dir = dir.0.join("pack");
        many_pack(&pack_dir, &server, 14);
        let manager = manager(&dir, &pack_dir);
        manager.start_photos("t").unwrap();
        let done = wait_done(&manager, "t").await;
        assert_eq!(done.state, JobState::Stopped);
        assert_eq!(done.failed, 10);
        assert!(done
            .failures
            .iter()
            .all(|failure| failure.no_answer && failure.status.is_none()));
        assert!(
            done.reason
                .as_deref()
                .unwrap()
                .starts_with("10 pictures in a row got no answer"),
            "{:?}",
            done.reason
        );
    }

    /// A pack with one picture kept at full size, `remote` and `shown` on `server`.
    fn full_pack(dir: &Path, server: &MockServer, copy_height: Option<u32>) {
        fs::create_dir_all(dir).unwrap();
        fs::write(
            dir.join("manifest.json"),
            r#"{"schemaVersion":2,"gameId":"t","title":"Test Isle","packVersion":"1.0.0"}"#,
        )
        .unwrap();
        let height = copy_height.map_or(String::new(), |h| format!(r#","height":{h}"#));
        fs::write(
            dir.join("pictures.json"),
            format!(
                r#"[{{"id":"t:picture:m","file":"pictures/m.png","shareable":false,"remote":"{}",
                     "shownAt":"{}","pageCopy":{{"file":"pictures/m.page.png","width":40{height}}}}}]"#,
                server.url("/files/Map.png?7"),
                server.url("/files/small/40/Map.png?7"),
            ),
        )
        .unwrap();
    }

    #[tokio::test]
    async fn keeps_the_full_file_with_one_request_and_makes_the_copy_for_pages() {
        ensure_crypto();
        let large = picture(2000, 1500, ImageFormat::Png);
        let server = MockServer::start(Arc::new(move |path: &str, _| match path {
            "/files/Map.png?7" | "/files/Map.png" => Reply::image(large.clone()),
            _ => Reply::status(500),
        }))
        .await;
        let dir = TempDir::new("photo-full");
        let pack_dir = dir.0.join("pack");
        full_pack(&pack_dir, &server, Some(30));
        let manager = manager(&dir, &pack_dir);
        manager.start_photos("t").unwrap();
        let done = wait_done(&manager, "t").await;
        assert_eq!(done.state, JobState::Done, "{:?}", done.reason);
        assert_eq!(done.saved, 1);
        // The full file, wider than a photo is kept, and a copy for pages
        // twice the size the page shows it at, from the same answer.
        assert_eq!(
            size_of(&fs::read(pack_dir.join("pictures/m.png")).unwrap()),
            (2000, 1500)
        );
        assert_eq!(
            size_of(&fs::read(pack_dir.join("pictures/m.page.png")).unwrap()),
            (80, 60)
        );
        assert_eq!(server.seen().len(), 1);
        assert_eq!(manager.photos_plan("t").unwrap().remaining, 0);
    }

    #[test]
    fn keeps_a_full_file_wider_than_the_limit_at_the_limit() {
        let wide = picture(FULL_WIDTH + 904, 500, ImageFormat::Png);
        let task = PhotoTask {
            shown_at: Some("https://wiki.example.org/s.png".to_owned()),
            page_copy: None,
            ..PhotoTask::plain("https://wiki.example.org/f.png", "pictures/f.png")
        };
        let dir = TempDir::new("photo-full-wide");
        let transform = photo_transform(
            std::slice::from_ref(&task),
            TileStore::new(dir.0.clone(), None),
            PhotoSize::Smaller,
        );
        let kept = transform(
            &Task::new(0, task.url.clone(), task.path.clone()),
            wide.clone(),
        )
        .unwrap();
        assert_eq!(size_of(&kept).0, FULL_WIDTH);
        // A picture not kept at full size is a photo, as before.
        let plain = photo_transform(&[], TileStore::new(dir.0.clone(), None), PhotoSize::Full);
        let kept = plain(&Task::new(0, task.url, task.path), wide).unwrap();
        assert_eq!(size_of(&kept).0, PHOTO_WIDTH);
    }

    /// A pack whose two locations name pictures `a` and `b` as photos (and
    /// an entry names `b` again); picture `c` is only a picture of a page.
    fn photo_pack(dir: &Path, server: &MockServer) {
        pack(dir, server);
        fs::write(
            dir.join("locations.json"),
            r#"[{"id":"t:loc:1","photos":[{"picture":"t:picture:a"}]},
                {"id":"t:loc:2","photos":[{"picture":"t:picture:b","spoiler":true}]},
                {"id":"t:loc:3"}]"#,
        )
        .unwrap();
        fs::write(
            dir.join("checklistItems.json"),
            r#"[{"id":"t:item:1","photos":[{"picture":"t:picture:b"}]}]"#,
        )
        .unwrap();
    }

    #[test]
    fn a_photo_of_a_location_gets_a_copy_for_cards() {
        let dir = TempDir::new("photo-card-tasks");
        fs::write(
            dir.0.join("locations.json"),
            r#"[{"id":"t:loc:1","photos":[{"picture":"t:picture:a"},{"picture":"t:picture:b"},{"picture":"t:picture:c"},{"picture":"t:picture:d"}]}]"#,
        )
        .unwrap();
        fs::write(
            dir.0.join("pictures.json"),
            r#"[
              {"id":"t:picture:a","file":"pictures/a.jpg","shareable":false,"remote":"https://pictures.example.com/a.jpg"},
              {"id":"t:picture:b","file":"pictures/b.png","shareable":false,"remote":"https://pictures.example.com/b.png",
               "pageCopy":{"file":"pictures/b.small.png","width":100}},
              {"id":"t:picture:c","file":"pictures/c.jpg","shareable":false,"remote":"https://pictures.example.com/c.jpg"},
              {"id":"t:picture:x","file":"pictures/c.page.jpg","shareable":false,"remote":"https://pictures.example.com/x.jpg"},
              {"id":"t:picture:e","file":"pictures/e.jpg","shareable":false,"remote":"https://pictures.example.com/e.jpg"}
            ]"#,
        )
        .unwrap();
        let tasks = photo_tasks(&dir.0).unwrap();
        // A photo: its copy for cards, at most 1,280 pixels wide.
        assert_eq!(
            tasks[0],
            PhotoTask {
                page_copy: Some(PageCopy {
                    path: PathBuf::from("pictures/a.page.jpg"),
                    width: CARD_COPY_WIDTH,
                    height: None,
                    for_cards: true,
                }),
                photo: true,
                ..PhotoTask::plain("https://pictures.example.com/a.jpg", "pictures/a.jpg")
            }
        );
        assert_eq!(CARD_COPY_WIDTH * PAGE_COPY_SCALE, PHOTO_WIDTH);
        // One that names its own copy keeps it.
        assert!(tasks[1].photo);
        assert_eq!(
            tasks[1]
                .page_copy
                .as_ref()
                .map(|copy| (copy.for_cards, copy.width)),
            Some((false, 100))
        );
        // No copy under the name of another picture's file.
        assert!(tasks[2].photo && tasks[2].page_copy.is_none());
        // A picture no location names is no photo, and gets no copy.
        assert!(!tasks[3].photo && tasks[3].page_copy.is_none());
        assert!(!tasks[4].photo && tasks[4].page_copy.is_none());
        assert_eq!(
            card_copy_path("pictures/m1.jpg").as_deref(),
            Some("pictures/m1.page.jpg")
        );
    }

    #[tokio::test]
    async fn keeps_location_photos_at_full_size_with_a_copy_for_cards() {
        ensure_crypto();
        let wide = picture(1600, 800, ImageFormat::Png);
        let narrow = picture(1000, 500, ImageFormat::Png);
        let server = MockServer::start(Arc::new(move |path: &str, _| match path {
            "/media/b.png" => Reply::image(narrow.clone()),
            _ => Reply::image(wide.clone()),
        }))
        .await;
        let dir = TempDir::new("photo-full-size");
        let pack_dir = dir.0.join("pack");
        photo_pack(&pack_dir, &server);
        let manager = manager(&dir, &pack_dir);
        manager.start_photos("t").unwrap();
        let done = wait_done(&manager, "t").await;
        assert_eq!(done.state, JobState::Done, "{:?}", done.reason);
        let read = |name: &str| size_of(&fs::read(pack_dir.join(name)).unwrap());
        // The photos at full size, up to the limit, each with its copy for
        // cards; the picture of a page as before, with none.
        assert_eq!(read("pictures/a.jpg"), (1600, 800));
        assert_eq!(read("pictures/a.page.jpg"), (1280, 640));
        assert_eq!(read("pictures/c.png"), (1280, 640));
        // One no wider than the copy would be needs none: cards show it.
        assert_eq!(read("pictures/b.jpg"), (1000, 500));
        assert!(!pack_dir.join("pictures/b.page.jpg").exists());
        assert!(!pack_dir.join("pictures/c.page.png").exists());
        // One request a picture, the copies made here.
        assert_eq!(server.seen().len(), 3);
        // Nothing to download again.
        assert_eq!(manager.photos_plan("t").unwrap().kept_smaller, 0);
    }

    #[tokio::test]
    async fn keeps_location_photos_smaller_when_the_settings_say_so() {
        ensure_crypto();
        let wide = picture(1600, 800, ImageFormat::Png);
        let server =
            MockServer::start(Arc::new(move |_: &str, _| Reply::image(wide.clone()))).await;
        let dir = TempDir::new("photo-smaller");
        let pack_dir = dir.0.join("pack");
        photo_pack(&pack_dir, &server);
        let manager = manager(&dir, &pack_dir);
        manager.set_download_settings(&DownloadSettings {
            pause_ms: 100,
            photos: PhotoSize::Smaller,
            ..DownloadSettings::default()
        });
        manager.start_photos("t").unwrap();
        let done = wait_done(&manager, "t").await;
        assert_eq!(done.state, JobState::Done, "{:?}", done.reason);
        assert_eq!(
            size_of(&fs::read(pack_dir.join("pictures/a.jpg")).unwrap()),
            (1280, 640)
        );
        assert!(!pack_dir.join("pictures/a.page.jpg").exists());
        assert_eq!(server.seen().len(), 3);
        // While the settings keep photos smaller, none is offered again.
        assert_eq!(manager.photos_plan("t").unwrap().kept_smaller, 0);
        assert!(manager.start_photos_again("t").is_err());
    }

    #[tokio::test]
    async fn downloads_the_photos_kept_smaller_again_at_full_size_when_asked() {
        ensure_crypto();
        let wide = picture(1600, 800, ImageFormat::Png);
        let server =
            MockServer::start(Arc::new(move |_: &str, _| Reply::image(wide.clone()))).await;
        let dir = TempDir::new("photo-again");
        let pack_dir = dir.0.join("pack");
        photo_pack(&pack_dir, &server);
        // Downloaded before: `a` made 1,280 wide, `b` narrower (its own
        // size), `c` (no photo) 1,280 wide.
        fs::create_dir_all(pack_dir.join("pictures")).unwrap();
        fs::write(
            pack_dir.join("pictures/a.jpg"),
            picture(1280, 640, ImageFormat::Jpeg),
        )
        .unwrap();
        fs::write(
            pack_dir.join("pictures/b.jpg"),
            picture(900, 600, ImageFormat::Jpeg),
        )
        .unwrap();
        fs::write(
            pack_dir.join("pictures/c.png"),
            picture(1280, 640, ImageFormat::Png),
        )
        .unwrap();
        let manager = manager(&dir, &pack_dir);
        let plan = manager.photos_plan("t").unwrap();
        assert_eq!((plan.remaining, plan.kept_smaller), (0, 1));
        // Started as usual, nothing is asked for: they stay as they are.
        manager.start_photos("t").unwrap();
        assert_eq!(wait_done(&manager, "t").await.state, JobState::Done);
        assert!(server.seen().is_empty());
        // Again at full size: only `a`, once.
        manager.start_photos_again("t").unwrap();
        let done = wait_done(&manager, "t").await;
        assert_eq!(done.state, JobState::Done, "{:?}", done.reason);
        let seen = server.seen();
        assert_eq!(seen.len(), 1);
        assert!(seen[0].path.starts_with("/media/a.png"), "{}", seen[0].path);
        assert_eq!(
            size_of(&fs::read(pack_dir.join("pictures/a.jpg")).unwrap()),
            (1600, 800)
        );
        assert_eq!(
            size_of(&fs::read(pack_dir.join("pictures/a.page.jpg")).unwrap()),
            (1280, 640)
        );
        assert_eq!(
            size_of(&fs::read(pack_dir.join("pictures/b.jpg")).unwrap()),
            (900, 600)
        );
        assert_eq!(manager.photos_plan("t").unwrap().kept_smaller, 0);
    }

    #[tokio::test]
    async fn falls_back_once_to_the_copy_shown_and_not_again_in_this_run() {
        ensure_crypto();
        let small = picture(40, 30, ImageFormat::Png);
        let not_a_picture = || Reply {
            headers: vec![("Content-Type", "application/octet-stream".to_owned())],
            body: b"not a picture at all".to_vec(),
            ..Reply::status(200)
        };
        let too_large = || Reply::image(vec![0u8; MAX_PHOTO_BYTES + 1]);
        type Answer = fn() -> Reply;
        let cases: [(&str, Answer); 4] = [
            ("missing", || Reply::status(404)),
            ("refused", || Reply::status(403)),
            ("not a picture", not_a_picture),
            ("too large", too_large),
        ];
        for (case, full) in cases {
            let small = small.clone();
            let server = MockServer::start(Arc::new(move |path: &str, _| match path {
                "/files/small/40/Map.png?7" => Reply::image(small.clone()),
                _ => full(),
            }))
            .await;
            let dir = TempDir::new("photo-fallback");
            let pack_dir = dir.0.join("pack");
            full_pack(&pack_dir, &server, None);
            let manager = manager(&dir, &pack_dir);
            manager.start_photos("t").unwrap();
            let done = wait_done(&manager, "t").await;
            assert_eq!(done.state, JobState::Done, "{case}: {:?}", done.reason);
            assert_eq!(done.saved, 1, "{case}");
            assert_eq!(
                size_of(&fs::read(pack_dir.join("pictures/m.png")).unwrap()),
                (40, 30),
                "{case}"
            );
            // Its copy for pages too, so pages never miss it.
            assert!(pack_dir.join("pictures/m.page.png").exists(), "{case}");
            let asked: Vec<String> = server.seen().into_iter().map(|seen| seen.path).collect();
            assert_eq!(
                asked,
                vec![
                    "/files/Map.png?7".to_owned(),
                    "/files/small/40/Map.png?7".to_owned()
                ],
                "{case}"
            );
            assert!(!pack_dir.join("pictures/m.png.404").exists(), "{case}");
            // Asked again in this run (its file deleted): the copy shown only.
            fs::remove_file(pack_dir.join("pictures/m.png")).unwrap();
            manager.start_photos("t").unwrap();
            assert_eq!(wait_done(&manager, "t").await.state, JobState::Done);
            assert_eq!(server.seen().len(), 3, "{case}");
            assert_eq!(server.seen()[2].path, "/files/small/40/Map.png?7", "{case}");
        }
    }

    #[tokio::test]
    async fn stops_when_the_copy_shown_is_refused_too_and_records_a_missing_one() {
        ensure_crypto();
        let server = MockServer::start(Arc::new(|_: &str, _| Reply::status(403))).await;
        let dir = TempDir::new("photo-fallback-refused");
        let pack_dir = dir.0.join("pack");
        full_pack(&pack_dir, &server, None);
        let first = manager(&dir, &pack_dir);
        first.start_photos("t").unwrap();
        let stopped = wait_done(&first, "t").await;
        assert_eq!(stopped.state, JobState::Stopped);
        assert!(stopped.reason.unwrap().contains("refused"));
        // The full file, then the copy shown once: no third request.
        assert_eq!(server.seen().len(), 2);

        let server = MockServer::start(Arc::new(|_: &str, _| Reply::status(404))).await;
        let dir = TempDir::new("photo-fallback-missing");
        let pack_dir = dir.0.join("pack");
        full_pack(&pack_dir, &server, None);
        let second = manager(&dir, &pack_dir);
        second.start_photos("t").unwrap();
        let done = wait_done(&second, "t").await;
        assert_eq!((done.state, done.missing), (JobState::Done, 1));
        assert_eq!(server.seen().len(), 2);
        // Recorded as not on the server: not asked again.
        assert_eq!(second.photos_plan("t").unwrap().remaining, 0);
    }

    #[tokio::test]
    async fn stops_on_a_refusal() {
        ensure_crypto();
        let server = MockServer::start(Arc::new(|_: &str, _| Reply::status(403))).await;
        let dir = TempDir::new("photo-refused");
        let pack_dir = dir.0.join("pack");
        pack(&pack_dir, &server);
        let manager = manager(&dir, &pack_dir);
        manager.start_photos("t").unwrap();
        let stopped = wait_done(&manager, "t").await;
        assert_eq!(stopped.state, JobState::Stopped);
        assert!(stopped.reason.unwrap().contains("refused"));
        assert_eq!(server.seen().len(), 1);
        assert!(!pack_dir.join("pictures").exists());
    }

    #[tokio::test]
    async fn can_be_paused_and_cancelled() {
        ensure_crypto();
        let png = picture(20, 20, ImageFormat::Png);
        let server = MockServer::start(Arc::new(move |_: &str, _| {
            Reply::image(png.clone()).delayed(Duration::from_millis(60))
        }))
        .await;
        let dir = TempDir::new("photo-pause");
        let pack_dir = dir.0.join("pack");
        pack(&pack_dir, &server);
        let manager = manager(&dir, &pack_dir);
        manager.start_photos("t").unwrap();
        let key = photos_key("t");
        let paused = manager.pause(&key).unwrap();
        assert_eq!(paused.state, JobState::Paused);
        assert_eq!(paused.pack_id, "t");
        assert!(manager.start_photos("t").is_err());
        manager.resume(&key).unwrap();
        assert!(manager.stop_and_wait("t", Duration::from_secs(5)).await);
        assert!(!manager.is_active("t"));
        manager.forget("t");
        assert!(manager.photos_snapshot("t").is_none());
    }

    #[tokio::test]
    async fn stops_for_a_write_of_the_pack_and_starts_again() {
        ensure_crypto();
        let png = picture(20, 20, ImageFormat::Png);
        let server = MockServer::start(Arc::new(move |_: &str, _| {
            Reply::image(png.clone()).delayed(Duration::from_millis(60))
        }))
        .await;
        let dir = TempDir::new("photo-write");
        let pack_dir = dir.0.join("pack");
        pack(&pack_dir, &server);
        let manager = manager(&dir, &pack_dir);
        // None under way: nothing to stop, nothing to start again.
        assert_eq!(
            manager
                .stop_photos_and_wait("t", Duration::from_secs(5))
                .await,
            Some(false)
        );
        manager.start_photos("t").unwrap();
        // The photos do not count as a download of map images.
        assert!(manager.is_active("t"));
        assert!(!manager.images_active("t"));
        assert_eq!(
            manager
                .stop_photos_and_wait("t", Duration::from_secs(5))
                .await,
            Some(true)
        );
        assert!(!manager.is_active("t"));
        // The pack's files can be written now; the download then carries on.
        manager.start_photos("t").unwrap();
        assert_eq!(wait_done(&manager, "t").await.state, JobState::Done);
        assert!(pack_dir.join("pictures/a.jpg").exists());
        // One the person paused is stopped too, but not started again.
        fs::remove_file(pack_dir.join("pictures/a.jpg")).unwrap();
        manager.start_photos("t").unwrap();
        manager.pause(&photos_key("t")).unwrap();
        assert_eq!(
            manager
                .stop_photos_and_wait("t", Duration::from_secs(5))
                .await,
            Some(false)
        );
        assert!(!manager.is_active("t"));
    }

    /// A pack of `count` pictures on `server`, with the id `id`.
    fn pack_of(dir: &Path, id: &str, server: &MockServer, count: usize) {
        fs::create_dir_all(dir).unwrap();
        fs::write(
            dir.join("manifest.json"),
            format!(
                r#"{{"schemaVersion":2,"gameId":"{id}","title":"Isle {id}","packVersion":"1.0.0"}}"#
            ),
        )
        .unwrap();
        let pictures: Vec<String> = (0..count)
            .map(|n| {
                format!(
                    r#"{{"id":"{id}:picture:p{n}","file":"pictures/p{n}.png","shareable":false,"remote":"{}"}}"#,
                    server.url(&format!("/media/p{n}.png"))
                )
            })
            .collect();
        fs::write(
            dir.join("pictures.json"),
            format!("[{}]", pictures.join(",")),
        )
        .unwrap();
    }

    /// A server whose every picture comes after `delay`.
    async fn slow_server(delay: Duration) -> MockServer {
        let small = picture(20, 10, ImageFormat::Png);
        MockServer::start(Arc::new(move |_: &str, _| Reply {
            delay,
            ..Reply::image(small.clone())
        }))
        .await
    }

    #[tokio::test]
    async fn downloads_pictures_at_the_pace_the_sites_rules_file_sets() {
        ensure_crypto();
        let server = slow_server(Duration::from_millis(80)).await;
        let dir = TempDir::new("photo-pace");
        let pack_dir = dir.0.join("pack");
        pack_of(&pack_dir, "t", &server, 6);
        let manager = manager(&dir, &pack_dir);
        manager.set_picture_paces(HashMap::from([(
            "127.0.0.1".to_owned(),
            PicturePace {
                pause_ms: Some(0),
                concurrency: Some(3),
            },
        )]));
        manager.start_photos("t").unwrap();
        let done = wait_done(&manager, "t").await;
        assert_eq!(
            (done.state, done.saved),
            (JobState::Done, 6),
            "{:?}",
            done.reason
        );
        let most = server
            .in_flight_max
            .load(std::sync::atomic::Ordering::SeqCst);
        assert!((2..=3).contains(&most), "{most} at once");
        // Without a pace of its pack: one at a time, as the settings say.
        manager.set_picture_paces(HashMap::new());
        let hosts = ["127.0.0.1".to_owned()];
        assert_eq!(manager.photo_pace_of(&hosts).0.concurrency, 1);
        assert!(manager.photo_pace_of(&hosts).1.is_none());
        // A host counts for the hosts under it; pictures of several hosts go at the slowest pace.
        manager.set_picture_paces(HashMap::from([
            (
                "img.example.org".to_owned(),
                PicturePace {
                    pause_ms: Some(200),
                    concurrency: Some(4),
                },
            ),
            (
                "www.Example.net".to_owned(),
                PicturePace {
                    pause_ms: Some(900),
                    concurrency: Some(2),
                },
            ),
        ]));
        let (pace, set) = manager.photo_pace_of(&["cdn.img.example.org".to_owned()]);
        assert_eq!(
            (pace.concurrency, pace.delay),
            (4, Duration::from_millis(200))
        );
        assert!(set.is_some());
        let (pace, _) =
            manager.photo_pace_of(&["img.example.org".to_owned(), "example.net".to_owned()]);
        assert_eq!(
            (pace.concurrency, pace.delay),
            (2, Duration::from_millis(900))
        );
        // A host no file names: one at a time, at least the settings' pause.
        let (pace, _) =
            manager.photo_pace_of(&["img.example.org".to_owned(), "other.example".to_owned()]);
        assert_eq!(pace.concurrency, 1);
        assert!(pace.delay >= Duration::from_millis(200));
    }

    #[tokio::test]
    async fn downloads_the_pictures_of_two_sites_side_by_side_and_of_one_site_in_turn() {
        ensure_crypto();
        let one = slow_server(Duration::from_millis(60)).await;
        let other = slow_server(Duration::from_millis(60)).await;
        let dir = TempDir::new("photo-side");
        let (t, u, v) = (dir.0.join("t"), dir.0.join("u"), dir.0.join("v"));
        pack_of(&t, "t", &one, 4);
        pack_of(&u, "u", &other, 4);
        // A third pack whose pictures come from the first one's server.
        pack_of(&v, "v", &one, 2);
        let manager = manager(&dir, &t);
        manager.registry.register_folder("u", &u).unwrap();
        manager.registry.register_folder("v", &v).unwrap();
        manager.start_photos("t").unwrap();
        manager.start_photos("u").unwrap();
        manager.start_photos("v").unwrap();
        let mut together = false;
        let mut v_waited = false;
        for _ in 0..200 {
            let state = |pack: &str| manager.photos_snapshot(pack).unwrap().state;
            if state("t") == JobState::Running && state("u") == JobState::Running {
                together = true;
                v_waited |= state("v") == JobState::Queued;
            }
            if state("t") == JobState::Done && state("u") == JobState::Done {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        assert!(
            together,
            "the two sites' pictures did not download side by side"
        );
        assert!(
            v_waited,
            "the pictures of the same host did not wait their turn"
        );
        for pack in ["t", "u", "v"] {
            assert_eq!(wait_done(&manager, pack).await.state, JobState::Done);
        }
        // One request at a time on each server: each job at its own pace.
        assert_eq!(
            one.in_flight_max.load(std::sync::atomic::Ordering::SeqCst),
            1
        );
        assert_eq!(
            other
                .in_flight_max
                .load(std::sync::atomic::Ordering::SeqCst),
            1
        );
    }
}
