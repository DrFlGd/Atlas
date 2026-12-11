//! Serves data packs to the webview through the `atlas-pack` URI scheme.
//!
//! The web app reads PMTiles archives with HTTP range requests. Tauri's
//! built-in protocol for the bundled frontend answers every request with the
//! whole file and a `200` status, which the PMTiles reader rejects, so packs
//! are served from folders on disk by this protocol instead, with single-range
//! support.
//!
//! A request for `<scheme URL>/<pack id>/<path>` is answered from the folder
//! registered for `<pack id>`. The URL looks different per platform:
//!
//! - Linux and macOS: `atlas-pack://localhost/<pack id>/<path>`
//! - Windows: `http://atlas-pack.localhost/<pack id>/<path>`
//!
//! Only registered folders are reachable, read-only, with no directory
//! listings and no hidden files.
//!
//! Packs are registered in one of two ways:
//!
//! - **Bundled** packs are read-only app resources. Each can have an overlay
//!   folder, `<overlay root>/<pack id>/`, for files the app adds (map images
//!   downloaded for it). A request is answered from the overlay when the file
//!   is there, and from the pack folder otherwise, with the same checks for
//!   both.
//! - **Folder** packs live in a folder the person keeps (the maps folder, or
//!   one they opened). They are served as they are, with no overlay; map
//!   images downloaded for them are written into the pack folder itself.
//! - **File** packs are pack files (`.atlaspack`) read where they lie (see
//!   `packfile::inplace`), never changed and with no overlay. Of a pack
//!   file, only what a pack folder holds is served: the pack's JSON files,
//!   status files, map images with their markers, and pictures; not its
//!   small pictures or the person's own things (`mine/`). Each request is
//!   read from the pack file as it is at that moment.
//!
//! The `import/` folder of a pack (page data kept for rebuilding an imported
//! pack) is never served.

use std::{
    collections::HashMap,
    fs::File,
    io::{self, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Arc, PoisonError, RwLock},
    time::UNIX_EPOCH,
};

use percent_encoding::percent_decode_str;
use tauri::http::{header, Method, Request, Response, StatusCode};

use crate::{packfile::inplace::PackFile, tiles::pyramid::is_safe_segment};

/// The URI scheme name registered with the webview.
pub const SCHEME: &str = "atlas-pack";

/// Pack ids name a registered folder in URLs, so they are kept URL-safe.
/// The rule is the pack file format's (see the `atlas-pack` crate), so an
/// id a pack file may carry is one the protocol serves.
pub fn is_valid_pack_id(id: &str) -> bool {
    atlas_pack::is_pack_id(id)
}

/// A pack's folder that is never served: page data kept with an imported pack.
pub const IMPORT_DIR: &str = "import";

/// How a registered pack folder is used.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PackKind {
    /// A read-only app resource, with an overlay for added files.
    Bundled,
    /// A folder the person keeps; downloads go into it.
    Folder,
    /// A pack file read where it lies; nothing is written into it or
    /// beside it.
    File,
}

#[derive(Clone, Debug)]
enum Source {
    Folder(PathBuf),
    File(Arc<PackFile>),
}

#[derive(Clone, Debug)]
struct Entry {
    source: Source,
    kind: PackKind,
}

/// What a request names: a file on disk, or an entry of a pack file.
enum Target {
    Disk(PathBuf),
    Entry(Arc<PackFile>, String),
}

/// The pack folders the protocol may serve, keyed by pack id.
///
/// Cloning is cheap and every clone sees the same registrations, so the
/// registry can live in Tauri's managed state and be handed to request
/// handlers on worker threads.
#[derive(Clone, Default)]
pub struct PackRegistry {
    roots: Arc<RwLock<HashMap<String, Entry>>>,
    overlay_root: Arc<RwLock<Option<PathBuf>>>,
    /// The one file the person picked to add as a guidebook, while it is
    /// read (see `guidebooks.rs`): served as `<scheme URL>/_picked/<token>/<name>`.
    picked: Arc<RwLock<Option<Picked>>>,
}

/// A file picked to add as a guidebook: served under a token of its own,
/// at one name, for as long as it is picked.
#[derive(Clone, Debug)]
struct Picked {
    token: String,
    name: String,
    path: PathBuf,
}

/// The first segment of the address of a picked file. Never a pack id,
/// which starts with a letter or a digit.
pub const PICKED_SEGMENT: &str = "_picked";

#[derive(Debug)]
pub enum RegisterError {
    InvalidId(String),
    NotADirectory(PathBuf, io::Error),
}

impl std::fmt::Display for RegisterError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidId(id) => write!(
                f,
                "invalid pack id {id:?}: use 1 to 64 lowercase letters, digits, '-' or '_'"
            ),
            Self::NotADirectory(path, error) => {
                write!(f, "pack folder {} is not usable: {error}", path.display())
            }
        }
    }
}

impl std::error::Error for RegisterError {}

impl PackRegistry {
    /// Makes the read-only folder `root` available as `<scheme URL>/<id>/`,
    /// with an overlay, replacing any folder registered under the same id.
    pub fn register(&self, id: &str, root: &Path) -> Result<(), RegisterError> {
        self.insert(id, root, PackKind::Bundled)
    }

    /// Makes a pack folder the person keeps available as `<scheme URL>/<id>/`,
    /// replacing any folder registered under the same id.
    pub fn register_folder(&self, id: &str, root: &Path) -> Result<(), RegisterError> {
        self.insert(id, root, PackKind::Folder)
    }

    fn insert(&self, id: &str, root: &Path, kind: PackKind) -> Result<(), RegisterError> {
        if !is_valid_pack_id(id) {
            return Err(RegisterError::InvalidId(id.to_owned()));
        }
        let canonical = root
            .canonicalize()
            .and_then(|path| {
                if path.is_dir() {
                    Ok(path)
                } else {
                    Err(io::Error::new(
                        io::ErrorKind::NotADirectory,
                        "not a directory",
                    ))
                }
            })
            .map_err(|error| RegisterError::NotADirectory(root.to_owned(), error))?;
        self.roots
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(
                id.to_owned(),
                Entry {
                    source: Source::Folder(canonical),
                    kind,
                },
            );
        Ok(())
    }

    /// Makes a pack file, read where it lies, available as
    /// `<scheme URL>/<id>/`, replacing anything registered under the same
    /// id. Only entries of a file whose description names `id` are served.
    pub fn register_file(&self, id: &str, pack: Arc<PackFile>) -> Result<(), RegisterError> {
        if !is_valid_pack_id(id) {
            return Err(RegisterError::InvalidId(id.to_owned()));
        }
        self.roots
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(
                id.to_owned(),
                Entry {
                    source: Source::File(pack),
                    kind: PackKind::File,
                },
            );
        Ok(())
    }

    /// Stops serving a pack.
    pub fn unregister(&self, id: &str) {
        self.roots
            .write()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(id);
    }

    /// The folder registered for a pack id; none for a pack file.
    pub fn root(&self, id: &str) -> Option<PathBuf> {
        self.entry(id).and_then(|entry| match entry.source {
            Source::Folder(root) => Some(root),
            Source::File(_) => None,
        })
    }

    /// The pack file registered for a pack id.
    pub fn pack_file(&self, id: &str) -> Option<Arc<PackFile>> {
        self.entry(id).and_then(|entry| match entry.source {
            Source::File(pack) => Some(pack),
            Source::Folder(_) => None,
        })
    }

    /// How a pack id is registered.
    pub fn kind(&self, id: &str) -> Option<PackKind> {
        self.entry(id).map(|entry| entry.kind)
    }

    /// Every registered pack id of a kind, sorted.
    pub fn ids(&self, kind: PackKind) -> Vec<String> {
        let mut ids: Vec<String> = self
            .roots
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .iter()
            .filter(|(_, entry)| entry.kind == kind)
            .map(|(id, _)| id.clone())
            .collect();
        ids.sort();
        ids
    }

    fn entry(&self, id: &str) -> Option<Entry> {
        self.roots
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .get(id)
            .cloned()
    }

    /// Serves the file at `path` as `<scheme URL>/_picked/<token>/<name>`
    /// until another is picked or [`Self::forget_picked`]; the address.
    pub fn set_picked(&self, token: &str, name: &str, path: PathBuf) -> String {
        *self.picked.write().unwrap_or_else(PoisonError::into_inner) = Some(Picked {
            token: token.to_owned(),
            name: name.to_owned(),
            path,
        });
        format!("{}{token}/{name}", crate::library::pack_url(PICKED_SEGMENT))
    }

    /// The picked file served under `token`.
    pub fn picked(&self, token: &str) -> Option<PathBuf> {
        self.picked
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .as_ref()
            .filter(|picked| picked.token == token)
            .map(|picked| picked.path.clone())
    }

    /// Stops serving the picked file.
    pub fn forget_picked(&self) {
        *self.picked.write().unwrap_or_else(PoisonError::into_inner) = None;
    }

    /// Sets the folder that holds one overlay folder per pack id. It need
    /// not exist yet.
    pub fn set_overlay_root(&self, root: PathBuf) {
        *self
            .overlay_root
            .write()
            .unwrap_or_else(PoisonError::into_inner) = Some(root);
    }

    /// Where the overlay folder of a pack id is, whether or not the pack is
    /// registered or the folder exists; none before an overlay root is set.
    pub fn overlay_folder(&self, id: &str) -> Option<PathBuf> {
        self.overlay_root
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .as_ref()
            .map(|root| root.join(id))
    }

    /// The overlay folder of a registered bundled pack, if it exists.
    fn overlay(&self, id: &str) -> Option<PathBuf> {
        if self.kind(id) != Some(PackKind::Bundled) {
            return None;
        }
        self.overlay_root
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .as_ref()
            .and_then(|root| root.join(id).canonicalize().ok())
            .filter(|path| path.is_dir())
    }

    /// Answers one protocol request. Blocking: call it off the main thread.
    pub fn respond(&self, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
        let method = request.method();
        if method == Method::OPTIONS {
            return preflight();
        }
        if method != Method::GET && method != Method::HEAD {
            return Response::builder()
                .status(StatusCode::METHOD_NOT_ALLOWED)
                .header(header::ALLOW, "GET, HEAD, OPTIONS")
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(Vec::new())
                .expect("valid response");
        }

        let target = match self.resolve(request.uri().path()) {
            Ok(target) => target,
            Err(status) => return error(status),
        };
        let range = request
            .headers()
            .get(header::RANGE)
            .and_then(|value| value.to_str().ok());
        let head = method == Method::HEAD;
        let response = match target {
            Target::Disk(file) => read_file(&file, range, head),
            Target::Entry(pack, name) => read_entry(&pack, request_id(request), &name, range, head),
        };
        match response {
            Ok(response) => response,
            Err(err) if err.kind() == io::ErrorKind::NotFound => error(StatusCode::NOT_FOUND),
            Err(_) => error(StatusCode::INTERNAL_SERVER_ERROR),
        }
    }

    /// Maps a URL path to a file inside a registered pack's overlay folder
    /// or, failing that, its pack folder; or to an entry of a pack file.
    fn resolve(&self, url_path: &str) -> Result<Target, StatusCode> {
        let mut segments = url_path.strip_prefix('/').unwrap_or(url_path).split('/');
        let id = segments.next().unwrap_or_default();
        if id == PICKED_SEGMENT {
            let picked = self.picked.read().unwrap_or_else(PoisonError::into_inner);
            let picked = picked.as_ref().ok_or(StatusCode::NOT_FOUND)?;
            let rest: Vec<&str> = segments.collect();
            return if rest == [picked.token.as_str(), picked.name.as_str()] {
                Ok(Target::Disk(picked.path.clone()))
            } else {
                Err(StatusCode::NOT_FOUND)
            };
        }
        let source = self.entry(id).ok_or(StatusCode::NOT_FOUND)?.source;

        let mut relative = PathBuf::new();
        let mut name = String::new();
        for (index, segment) in segments.enumerate() {
            let segment = percent_decode_str(segment)
                .decode_utf8()
                .map_err(|_| StatusCode::BAD_REQUEST)?;
            // Rejects traversal, hidden files, empty segments and anything a
            // platform could read as a separator, drive or device prefix.
            if !is_safe_segment(&segment)
                || (index == 0 && segment.eq_ignore_ascii_case(IMPORT_DIR))
            {
                return Err(StatusCode::FORBIDDEN);
            }
            relative.push(segment.as_ref());
            if index > 0 {
                name.push('/');
            }
            name.push_str(&segment);
        }
        if relative.as_os_str().is_empty() {
            return Err(StatusCode::NOT_FOUND);
        }

        let root = match source {
            Source::Folder(root) => root,
            Source::File(pack) => return Ok(Target::Entry(pack, name)),
        };
        if let Some(overlay) = self.overlay(id) {
            match file_inside(&overlay, &relative) {
                Err(StatusCode::NOT_FOUND) => {}
                found => return found.map(Target::Disk),
            }
        }
        file_inside(&root, &relative).map(Target::Disk)
    }
}

/// The pack id a request names: the first segment of its path.
fn request_id(request: &Request<Vec<u8>>) -> &str {
    let path = request.uri().path();
    path.strip_prefix('/')
        .unwrap_or(path)
        .split('/')
        .next()
        .unwrap_or_default()
}

/// `root/relative` if it is a file inside `root` (a canonical path), after
/// following symbolic links.
fn file_inside(root: &Path, relative: &Path) -> Result<PathBuf, StatusCode> {
    let canonical = root
        .join(relative)
        .canonicalize()
        .map_err(|_| StatusCode::NOT_FOUND)?;
    // Symbolic links must not lead outside the folder.
    if !canonical.starts_with(root) {
        return Err(StatusCode::FORBIDDEN);
    }
    if !canonical.is_file() {
        return Err(StatusCode::NOT_FOUND);
    }
    Ok(canonical)
}

/// The most bytes one answer to a range open at its end (`bytes=N-`)
/// holds: a video player asks for the rest of a file of gigabytes that
/// way, and reads on with the next range from where the answer ended, as
/// HTTP allows. Ranges with an end are answered as asked.
const MAX_OPEN_RANGE: u64 = 8 << 20;

/// The byte range a request asks for, as inclusive offsets.
#[derive(Debug, PartialEq, Eq)]
enum ByteRange {
    Whole,
    Part { start: u64, end: u64 },
    Unsatisfiable,
}

/// Parses a `Range` header for a file of `len` bytes.
///
/// Only a single `bytes` range is honoured, which is all the PMTiles reader
/// sends. Anything else is ignored and the whole file is returned, as HTTP
/// allows.
fn parse_range(header: Option<&str>, len: u64) -> ByteRange {
    let Some(spec) = header.and_then(|value| value.trim().strip_prefix("bytes=")) else {
        return ByteRange::Whole;
    };
    let Some((from, to)) = spec.trim().split_once('-') else {
        return ByteRange::Whole;
    };
    let (from, to) = (from.trim(), to.trim());

    if from.is_empty() {
        // Suffix range: the last `to` bytes.
        return match to.parse::<u64>() {
            Ok(0) => ByteRange::Unsatisfiable,
            Ok(_) if len == 0 => ByteRange::Unsatisfiable,
            Ok(suffix) => ByteRange::Part {
                start: len.saturating_sub(suffix),
                end: len - 1,
            },
            Err(_) => ByteRange::Whole,
        };
    }

    let Ok(start) = from.parse::<u64>() else {
        return ByteRange::Whole;
    };
    let end = if to.is_empty() {
        start.saturating_add(MAX_OPEN_RANGE - 1)
    } else {
        match to.parse::<u64>() {
            Ok(end) if end >= start => end,
            _ => return ByteRange::Whole,
        }
    };
    if start >= len {
        return ByteRange::Unsatisfiable;
    }
    ByteRange::Part {
        start,
        end: end.min(len - 1),
    }
}

fn read_file(path: &Path, range: Option<&str>, head: bool) -> io::Result<Response<Vec<u8>>> {
    let mut file = File::open(path)?;
    let metadata = file.metadata()?;
    let len = metadata.len();
    // Lets the PMTiles reader notice when an archive changes on disk while open.
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |duration| duration.as_nanos());
    let etag = format!("\"{len:x}-{modified:x}\"");
    ranged(
        content_type(path),
        len,
        etag,
        range,
        head,
        |start, count| {
            let mut body = Vec::with_capacity(usize::try_from(count).unwrap_or(0));
            file.seek(SeekFrom::Start(start))?;
            file.take(count).read_to_end(&mut body)?;
            Ok(body)
        },
    )
}

/// Answers a request for an entry of a pack file, from the file as it is
/// now. An entry the file does not serve, and a file that now holds
/// another pack, are not found; a file that cannot be used is an error.
fn read_entry(
    pack: &PackFile,
    id: &str,
    name: &str,
    range: Option<&str>,
    head: bool,
) -> io::Result<Response<Vec<u8>>> {
    let opened = pack.open()?;
    if opened.header().pack_id != id {
        return Err(io::ErrorKind::NotFound.into());
    }
    let len = opened.size(name).ok_or(io::ErrorKind::NotFound)?;
    let etag = opened.etag(name);
    ranged(
        content_type(Path::new(name)),
        len,
        etag,
        range,
        head,
        |start, count| opened.read(name, start, count),
    )
}

/// A response with the bytes of a file of `len` bytes, or of the one range
/// a request asks for; `read` gives `count` bytes from `start`.
fn ranged(
    content_type: &str,
    len: u64,
    etag: String,
    range: Option<&str>,
    head: bool,
    read: impl FnOnce(u64, u64) -> io::Result<Vec<u8>>,
) -> io::Result<Response<Vec<u8>>> {
    let builder = Response::builder()
        .header(header::CONTENT_TYPE, content_type)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::ETAG, etag)
        .header(header::CACHE_CONTROL, "no-cache")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            "Accept-Ranges, Content-Length, Content-Range, ETag",
        );

    let (builder, start, count) = match parse_range(range, len) {
        ByteRange::Whole => (builder.status(StatusCode::OK), 0, len),
        ByteRange::Part { start, end } => (
            builder
                .status(StatusCode::PARTIAL_CONTENT)
                .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{len}")),
            start,
            end - start + 1,
        ),
        ByteRange::Unsatisfiable => {
            return Ok(builder
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{len}"))
                .header(header::CONTENT_LENGTH, 0)
                .body(Vec::new())
                .expect("valid response"));
        }
    };

    let body = if head {
        Vec::new()
    } else {
        read(start, count)?
    };
    Ok(builder
        .header(header::CONTENT_LENGTH, count)
        .body(body)
        .expect("valid response"))
}

fn content_type(path: &Path) -> &'static str {
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .map(str::to_ascii_lowercase);
    match extension.as_deref() {
        Some("json") => "application/json; charset=utf-8",
        Some("pmtiles") => "application/vnd.pmtiles",
        Some("webp") => "image/webp",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        // A picture of a page kept as it moves (see `tiles::manager::photos`).
        Some("gif") => "image/gif",
        Some("avif") => "image/avif",
        Some("svg") => "image/svg+xml",
        Some("md") => "text/markdown; charset=utf-8",
        // The models of a 3D map (see `packfile::scene`).
        Some("glb") => "model/gltf-binary",
        Some("ktx2") => "image/ktx2",
        // The videos of a video guide and their subtitles (see `videos.json`).
        Some("mp4") => "video/mp4",
        Some("vtt") => "text/vtt; charset=utf-8",
        // Media other than videos, their transcripts (see `media.json`).
        Some("m4a") => "audio/mp4",
        Some("mp3") => "audio/mpeg",
        Some("ogg" | "opus") => "audio/ogg",
        Some("flac") => "audio/flac",
        Some("wav") => "audio/wav",
        Some("txt") => "text/plain; charset=utf-8",
        // The fonts of a wiki's own look (see `wikilook.rs`).
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("otf") => "font/otf",
        _ => "application/octet-stream",
    }
}

/// Cross-origin preflight: the app page and the pack scheme are different
/// origins, and `Range` is only exempt from preflight in some engines.
fn preflight() -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::NO_CONTENT)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
        .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range")
        .header(header::ACCESS_CONTROL_MAX_AGE, "600")
        .body(Vec::new())
        .expect("valid response")
}

fn error(status: StatusCode) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(
            status
                .canonical_reason()
                .unwrap_or("Error")
                .as_bytes()
                .to_vec(),
        )
        .expect("valid response")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    /// A pack folder under the system temp directory, removed on drop.
    struct TempPack(PathBuf);

    impl TempPack {
        fn new(name: &str) -> Self {
            let dir =
                std::env::temp_dir().join(format!("atlas-pack-test-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(dir.join("tiles")).unwrap();
            fs::write(dir.join("manifest.json"), br#"{"title":"Test"}"#).unwrap();
            fs::write(
                dir.join("tiles/base.pmtiles"),
                (0u8..=99).collect::<Vec<_>>(),
            )
            .unwrap();
            fs::write(dir.join(".hidden"), b"secret").unwrap();
            Self(dir)
        }
    }

    impl Drop for TempPack {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn registry(pack: &TempPack) -> PackRegistry {
        let registry = PackRegistry::default();
        registry.register("test", &pack.0).unwrap();
        registry
    }

    fn get(registry: &PackRegistry, uri: &str, range: Option<&str>) -> Response<Vec<u8>> {
        let mut request = Request::builder().uri(uri);
        if let Some(range) = range {
            request = request.header(header::RANGE, range);
        }
        registry.respond(&request.body(Vec::new()).unwrap())
    }

    fn header_value(response: &Response<Vec<u8>>, name: header::HeaderName) -> &str {
        response.headers().get(name).unwrap().to_str().unwrap()
    }

    #[test]
    fn parses_ranges() {
        assert_eq!(parse_range(None, 100), ByteRange::Whole);
        assert_eq!(
            parse_range(Some("bytes=0-9"), 100),
            ByteRange::Part { start: 0, end: 9 }
        );
        assert_eq!(
            parse_range(Some("bytes=90-"), 100),
            ByteRange::Part { start: 90, end: 99 }
        );
        assert_eq!(
            parse_range(Some("bytes=50-500"), 100),
            ByteRange::Part { start: 50, end: 99 }
        );
        assert_eq!(
            parse_range(Some("bytes=-10"), 100),
            ByteRange::Part { start: 90, end: 99 }
        );
        assert_eq!(
            parse_range(Some("bytes=-500"), 100),
            ByteRange::Part { start: 0, end: 99 }
        );
        assert_eq!(
            parse_range(Some("bytes=100-"), 100),
            ByteRange::Unsatisfiable
        );
        assert_eq!(parse_range(Some("bytes=-0"), 100), ByteRange::Unsatisfiable);
        assert_eq!(parse_range(Some("bytes=0-0"), 0), ByteRange::Unsatisfiable);
        // Multiple, reversed or malformed ranges fall back to the whole file.
        assert_eq!(parse_range(Some("bytes=0-1,5-6"), 100), ByteRange::Whole);
        assert_eq!(parse_range(Some("bytes=9-0"), 100), ByteRange::Whole);
        assert_eq!(parse_range(Some("items=0-9"), 100), ByteRange::Whole);
        // A range open at its end, as a video player asks for the rest of
        // a long video, is answered in parts.
        let gigabytes = 3 << 30;
        assert_eq!(
            parse_range(Some("bytes=0-"), gigabytes),
            ByteRange::Part {
                start: 0,
                end: MAX_OPEN_RANGE - 1
            }
        );
        assert_eq!(
            parse_range(Some("bytes=1000-"), gigabytes),
            ByteRange::Part {
                start: 1000,
                end: 1000 + MAX_OPEN_RANGE - 1
            }
        );
        assert_eq!(
            parse_range(Some("bytes=0-"), 100),
            ByteRange::Part { start: 0, end: 99 }
        );
        assert_eq!(content_type(Path::new("videos/a.mp4")), "video/mp4");
        assert_eq!(
            content_type(Path::new("videos/a.en.vtt")),
            "text/vtt; charset=utf-8"
        );
    }

    #[test]
    fn serves_whole_files() {
        let pack = TempPack::new("whole");
        let response = get(
            &registry(&pack),
            "atlas-pack://localhost/test/manifest.json",
            None,
        );
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.body(), br#"{"title":"Test"}"#);
        assert_eq!(
            header_value(&response, header::CONTENT_TYPE),
            "application/json; charset=utf-8"
        );
        assert_eq!(header_value(&response, header::CONTENT_LENGTH), "16");
    }

    #[test]
    fn serves_byte_ranges() {
        let pack = TempPack::new("range");
        let registry = registry(&pack);
        // The Windows form of the URL reaches the same file.
        for uri in [
            "atlas-pack://localhost/test/tiles/base.pmtiles",
            "http://atlas-pack.localhost/test/tiles/base.pmtiles",
        ] {
            let response = get(&registry, uri, Some("bytes=10-19"));
            assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
            assert_eq!(response.body(), &(10u8..=19).collect::<Vec<_>>());
            assert_eq!(
                header_value(&response, header::CONTENT_RANGE),
                "bytes 10-19/100"
            );
            assert_eq!(header_value(&response, header::CONTENT_LENGTH), "10");
            assert_eq!(header_value(&response, header::ACCEPT_RANGES), "bytes");
        }

        let response = get(
            &registry,
            "atlas-pack://localhost/test/tiles/base.pmtiles",
            Some("bytes=200-"),
        );
        assert_eq!(response.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(
            header_value(&response, header::CONTENT_RANGE),
            "bytes */100"
        );
    }

    #[test]
    fn answers_head_and_preflight() {
        let pack = TempPack::new("head");
        let registry = registry(&pack);
        let head = Request::builder()
            .method(Method::HEAD)
            .uri("atlas-pack://localhost/test/tiles/base.pmtiles")
            .body(Vec::new())
            .unwrap();
        let response = registry.respond(&head);
        assert_eq!(response.status(), StatusCode::OK);
        assert!(response.body().is_empty());
        assert_eq!(header_value(&response, header::CONTENT_LENGTH), "100");

        let options = Request::builder()
            .method(Method::OPTIONS)
            .uri("atlas-pack://localhost/test/tiles/base.pmtiles")
            .body(Vec::new())
            .unwrap();
        let response = registry.respond(&options);
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        assert_eq!(
            header_value(&response, header::ACCESS_CONTROL_ALLOW_HEADERS),
            "Range"
        );

        let post = Request::builder()
            .method(Method::POST)
            .uri("atlas-pack://localhost/test/manifest.json")
            .body(Vec::new())
            .unwrap();
        assert_eq!(
            registry.respond(&post).status(),
            StatusCode::METHOD_NOT_ALLOWED
        );
    }

    #[test]
    fn refuses_paths_outside_the_pack() {
        let pack = TempPack::new("escape");
        let registry = registry(&pack);
        let status = |uri: &str| get(&registry, uri, None).status();

        assert_eq!(
            status("atlas-pack://localhost/other/manifest.json"),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            status("atlas-pack://localhost/test/missing.json"),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            status("atlas-pack://localhost/test/"),
            StatusCode::FORBIDDEN
        );
        assert_eq!(status("atlas-pack://localhost/test"), StatusCode::NOT_FOUND);
        assert_eq!(
            status("atlas-pack://localhost/test/tiles"),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            status("atlas-pack://localhost/test/.hidden"),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            status("atlas-pack://localhost/test/%2e%2e/x"),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            status("atlas-pack://localhost/test/tiles/%2E%2E/manifest.json"),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            status("atlas-pack://localhost/test/..%5Cx"),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            status("atlas-pack://localhost/test/C%3A%5Cx"),
            StatusCode::FORBIDDEN
        );
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinks_that_leave_the_pack() {
        let pack = TempPack::new("symlink");
        let outside = TempPack::new("symlink-outside");
        std::os::unix::fs::symlink(outside.0.join("manifest.json"), pack.0.join("link.json"))
            .unwrap();
        let response = get(
            &registry(&pack),
            "atlas-pack://localhost/test/link.json",
            None,
        );
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }

    #[test]
    fn serves_the_overlay_first() {
        let pack = TempPack::new("overlay-pack");
        let data = TempPack::new("overlay-data");
        let overlay = data.0.join("packs").join("test");
        fs::create_dir_all(overlay.join("tiles/a/0/0")).unwrap();
        fs::write(overlay.join("tiles/a/0/0/0.jpg"), b"downloaded").unwrap();
        fs::create_dir_all(overlay.join("pictures")).unwrap();
        fs::write(overlay.join("pictures/moving.gif"), b"GIF89a").unwrap();
        fs::write(overlay.join("manifest.json"), br#"{"title":"Overlay"}"#).unwrap();
        fs::write(overlay.join(".hidden"), b"secret").unwrap();
        let registry = registry(&pack);
        registry.set_overlay_root(data.0.join("packs"));

        for uri in [
            "atlas-pack://localhost/test/tiles/a/0/0/0.jpg",
            "http://atlas-pack.localhost/test/tiles/a/0/0/0.jpg",
        ] {
            let response = get(&registry, uri, Some("bytes=2-5"));
            assert_eq!(response.status(), StatusCode::PARTIAL_CONTENT);
            assert_eq!(response.body(), b"wnlo");
            assert_eq!(header_value(&response, header::CONTENT_TYPE), "image/jpeg");
            assert_eq!(
                header_value(&response, header::CONTENT_RANGE),
                "bytes 2-5/10"
            );
        }
        // A picture that moves is served as what it is.
        let gif = get(
            &registry,
            "atlas-pack://localhost/test/pictures/moving.gif",
            None,
        );
        assert_eq!(gif.status(), StatusCode::OK);
        assert_eq!(header_value(&gif, header::CONTENT_TYPE), "image/gif");
        // The overlay wins over the pack folder; other files come from the pack.
        let status = |uri: &str| get(&registry, uri, None);
        assert_eq!(
            status("atlas-pack://localhost/test/manifest.json").body(),
            br#"{"title":"Overlay"}"#
        );
        assert_eq!(
            status("atlas-pack://localhost/test/tiles/base.pmtiles").status(),
            StatusCode::OK
        );
        // The same path rules apply to the overlay.
        assert_eq!(
            status("atlas-pack://localhost/test/.hidden").status(),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            status("atlas-pack://localhost/test/tiles/%2e%2e/%2e%2e/x").status(),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            status("atlas-pack://localhost/test/tiles/a/9/9/9.jpg").status(),
            StatusCode::NOT_FOUND
        );
        // An overlay without a registered pack is not served.
        fs::create_dir_all(data.0.join("packs/other")).unwrap();
        fs::write(data.0.join("packs/other/manifest.json"), b"{}").unwrap();
        assert_eq!(
            status("atlas-pack://localhost/other/manifest.json").status(),
            StatusCode::NOT_FOUND
        );
    }

    #[cfg(unix)]
    #[test]
    fn refuses_overlay_symlinks_that_leave_it() {
        let pack = TempPack::new("overlay-link-pack");
        let data = TempPack::new("overlay-link-data");
        let outside = TempPack::new("overlay-link-outside");
        fs::create_dir_all(data.0.join("packs/test")).unwrap();
        std::os::unix::fs::symlink(
            outside.0.join("manifest.json"),
            data.0.join("packs/test/manifest.json"),
        )
        .unwrap();
        let registry = registry(&pack);
        registry.set_overlay_root(data.0.join("packs"));
        let response = get(&registry, "atlas-pack://localhost/test/manifest.json", None);
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
    }

    #[test]
    fn validates_registrations() {
        let pack = TempPack::new("register");
        let registry = PackRegistry::default();
        assert!(registry.register("demo", &pack.0).is_ok());
        assert!(registry.register("my-pack_2", &pack.0).is_ok());
        assert!(matches!(
            registry.register("Bad Id", &pack.0),
            Err(RegisterError::InvalidId(_))
        ));
        assert!(matches!(
            registry.register("x", &pack.0.join("manifest.json")),
            Err(RegisterError::NotADirectory(..))
        ));
        assert!(matches!(
            registry.register("x", &pack.0.join("missing")),
            Err(RegisterError::NotADirectory(..))
        ));
    }
}
