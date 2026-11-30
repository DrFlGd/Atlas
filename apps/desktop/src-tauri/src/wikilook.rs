//! A wiki's own look (see `wikiLook.ts` in the schema package): the pack's
//! `look.json`, written by an import like the pack's other files, and the
//! pictures and font files it names, in the pack's `look/` folder, which the
//! `atlas-pack` protocol serves like the pack's pictures.
//!
//! The web app fetches each file the look names by its `remote` address
//! after the pack is saved, as it fetches pages (the site's rules file, its
//! robots.txt, the pause, from the wiki's own host or the hosts its importer
//! names only; see `lookFiles.ts`); this module makes the one request
//! ([`fetch`], as `pagefetch.rs` does: the app's own name, no cookies,
//! redirects on the same site only) and keeps what came only when it is
//! what its name says:
//!
//! - a picture (`look/<id>.png`): a PNG, JPEG, GIF or WebP picture, or an
//!   SVG drawing, which is drawn (nothing in it is run or loaded) and kept
//!   as PNG, at most [`PICTURE_SIDE`] pixels each way;
//! - a font (`look/<id>.woff2`, `.woff`, `.ttf` or `.otf`): a file that
//!   starts as such a font does, kept as it came.
//!
//! One file at most [`MAX_LOOK_FILE_BYTES`] as fetched, all of a look's at
//! most [`MAX_LOOK_BYTES`] (the web app says how much room is left). The
//! look and its files are the person's own: a pack file carries them only
//! when they tick "Include the wiki's own look" (see `packfile`).

use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};

use serde::Serialize;
use serde_json::Value;

/// The pack's file of its wiki's look.
pub const LOOK_FILE: &str = "look.json";
/// The folder of the pictures and fonts of the look.
pub const LOOK_DIR: &str = "look";
/// One file of a look at most, as fetched (`MAX_LOOK_PICTURE_BYTES` and
/// `MAX_LOOK_FONT_BYTES` in the schema).
pub const MAX_LOOK_FILE_BYTES: u64 = 2 << 20;
/// All of one look's files at most (`MAX_LOOK_BYTES` in the schema).
pub const MAX_LOOK_BYTES: u64 = 24 << 20;
/// The most files one look names (`MAX_LOOK_FILES` in the schema).
pub const MAX_LOOK_FILES: usize = 80;
/// The widest or tallest picture of a look is kept, in pixels.
pub const PICTURE_SIDE: u32 = 2048;
/// `look.json` is read only up to this size.
const MAX_LOOK_JSON_BYTES: u64 = 8 << 20;

/// The extensions of the files of a look: a picture, then the fonts.
const EXTENSIONS: &[&str] = &["png", "woff2", "woff", "ttf", "otf"];

/// Whether `name` is the name of a file of a look: `look/`, an id of
/// lowercase letters, digits and dashes, and one of [`EXTENSIONS`].
pub fn is_look_file_name(name: &str) -> bool {
    let Some(file) = name.strip_prefix("look/") else {
        return false;
    };
    let Some((id, ext)) = file.rsplit_once('.') else {
        return false;
    };
    (1..=64).contains(&id.len())
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        && !id.starts_with('-')
        && EXTENSIONS.contains(&ext)
}

/// The files a look's text names (`files[].file`) that are names of such
/// files; none when it is not a look.
pub fn named_look_files(text: &str) -> Option<HashSet<String>> {
    let look: Value = serde_json::from_str(text).ok()?;
    let files = look.as_object()?.get("files");
    Some(
        files
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|file| file.get("file").and_then(Value::as_str))
            .filter(|file| is_look_file_name(file))
            .take(MAX_LOOK_FILES)
            .map(str::to_owned)
            .collect(),
    )
}

/// The files the pack's look names, read from its `look.json`; none when
/// it has none.
pub fn look_files_of(root: &Path) -> Option<HashSet<String>> {
    let path = root.join(LOOK_FILE);
    let metadata = fs::symlink_metadata(&path).ok()?;
    if !metadata.is_file() || metadata.len() > MAX_LOOK_JSON_BYTES {
        return None;
    }
    named_look_files(&fs::read_to_string(&path).ok()?)
}

/// One file of the look here.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LookFileHere {
    pub file: String,
    pub bytes: u64,
}

/// What the pack holds of its look: whether it has one, and the files it
/// names that are here, with their bytes.
#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LookHere {
    pub look: bool,
    pub files: Vec<LookFileHere>,
    pub bytes: u64,
}

/// What "What this wiki holds" says of the look: its pictures and fonts
/// here, and their bytes.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LookFacts {
    pub pictures: u64,
    pub fonts: u64,
    pub bytes: u64,
}

/// The facts of the look of the pack in `root`; none when it has no look.
pub fn facts(root: &Path) -> Option<LookFacts> {
    let here = look_here(root);
    if !here.look {
        return None;
    }
    let pictures = here
        .files
        .iter()
        .filter(|file| file.file.ends_with(".png"))
        .count() as u64;
    Some(LookFacts {
        pictures,
        fonts: here.files.len() as u64 - pictures,
        bytes: here.bytes,
    })
}

/// What the pack in `root` holds of its look (see [`LookHere`]).
pub fn look_here(root: &Path) -> LookHere {
    let Some(named) = look_files_of(root) else {
        return LookHere::default();
    };
    let mut files: Vec<LookFileHere> = named
        .into_iter()
        .filter_map(|file| {
            let metadata = fs::symlink_metadata(root.join(&file)).ok()?;
            metadata.is_file().then_some(LookFileHere {
                file,
                bytes: metadata.len(),
            })
        })
        .collect();
    files.sort_by(|a, b| a.file.cmp(&b.file));
    let bytes = files.iter().map(|file| file.bytes).sum();
    LookHere {
        look: true,
        files,
        bytes,
    }
}

/// A file of a look a pack file carries: its name in the pack, where it is, and its bytes.
pub type LookEntry = (String, PathBuf, u64);

/// The look's files here that a pack file carries with it, with the bytes
/// of `look.json` counted: what "Include the wiki's own look" adds.
pub fn look_entries(root: &Path) -> Option<(u64, u64, Vec<LookEntry>)> {
    let path = root.join(LOOK_FILE);
    let metadata = fs::symlink_metadata(&path).ok()?;
    if !metadata.is_file() || metadata.len() > MAX_LOOK_JSON_BYTES {
        return None;
    }
    let here = look_here(root);
    let files: Vec<LookEntry> = here
        .files
        .iter()
        .filter(|file| file.bytes <= MAX_LOOK_FILE_BYTES)
        .map(|file| (file.file.clone(), root.join(&file.file), file.bytes))
        .collect();
    let count = files.len() as u64 + 1;
    let bytes = files.iter().map(|(_, _, bytes)| bytes).sum::<u64>() + metadata.len();
    Some((count, bytes, files))
}

/// After an import wrote the pack's files: a look the import did not write
/// any more is removed with its files, and files of the look its new
/// `look.json` does not name are removed too. Nothing else is touched.
pub fn tidy_after_import(root: &Path, wrote_look: bool) {
    if !wrote_look {
        let _ = fs::remove_file(root.join(LOOK_FILE));
    }
    let named = if wrote_look {
        look_files_of(root).unwrap_or_default()
    } else {
        HashSet::new()
    };
    let dir = root.join(LOOK_DIR);
    let Ok(entries) = fs::read_dir(&dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = format!("{LOOK_DIR}/{}", entry.file_name().to_string_lossy());
        let plain = entry.file_type().is_ok_and(|kind| kind.is_file());
        if plain && !named.contains(&name) {
            let _ = fs::remove_file(entry.path());
        }
    }
    if !wrote_look {
        let _ = fs::remove_dir(&dir);
    }
}

/// What a font's file starts with, by the extension its name has.
pub fn is_font_of(ext: &str, bytes: &[u8]) -> bool {
    let head = bytes.get(..4).unwrap_or_default();
    match ext {
        "woff2" => head == b"wOF2",
        "woff" => head == b"wOFF",
        "ttf" => head == [0, 1, 0, 0] || head == b"true",
        "otf" => head == b"OTTO",
        _ => false,
    }
}

/// Whether `bytes` are what a file of a look named `name` holds: a PNG
/// picture, or a font that starts as its extension says.
pub fn is_look_bytes(name: &str, bytes: &[u8]) -> bool {
    let ext = name
        .rsplit_once('.')
        .map(|(_, ext)| ext)
        .unwrap_or_default();
    if ext == "png" {
        bytes.starts_with(b"\x89PNG\r\n\x1a\n")
    } else {
        is_font_of(ext, bytes)
    }
}

/// The bytes kept for a file of a look named `name`, from what was fetched:
/// a picture drawn again as PNG, a font as it came; why not otherwise.
#[cfg(feature = "downloads")]
pub fn kept_bytes(name: &str, bytes: Vec<u8>) -> Result<Vec<u8>, String> {
    let ext = name
        .rsplit_once('.')
        .map(|(_, ext)| ext)
        .unwrap_or_default();
    if ext == "png" {
        // Any picture is drawn again (an SVG drawing drawn, nothing in it run), so only pixels stay.
        let fitted = crate::tiles::manager::photos::fit_picture(
            bytes,
            Path::new("look.png"),
            PICTURE_SIDE,
            Some(PICTURE_SIDE),
        )?;
        if !fitted.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Err("it is not a picture".to_owned());
        }
        return Ok(fitted);
    }
    if is_font_of(ext, &bytes) {
        Ok(bytes)
    } else {
        Err("it is not the font file its name says".to_owned())
    }
}

/// One answer for a file of a look, as the web app reads it.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LookFetched {
    pub url: String,
    pub final_url: String,
    pub status: u16,
    /// Lowercase, without parameters; empty when absent.
    pub content_type: String,
    /// The `Retry-After` header, when the site sent one.
    pub retry_after: Option<String>,
    /// The bytes kept, when the file was kept.
    pub kept: Option<u64>,
    /// The answer was larger than the room it had, so it was not kept.
    pub too_large: bool,
    /// Why a successful answer was not kept: it is not what its name says.
    pub problem: Option<String>,
}

/// Fetches the file of a look named `name` at `address` as the app, and
/// keeps it in the pack in `root` when it is what its name says (see the
/// top), within `most` bytes. Any answer is handed back with its status.
#[cfg(feature = "downloads")]
pub async fn fetch(
    address: &str,
    root: &Path,
    name: &str,
    most: u64,
) -> Result<LookFetched, String> {
    use std::time::Duration;

    if !is_look_file_name(name) {
        return Err("That is not a file of a wiki's look.".to_owned());
    }
    let most = most.min(MAX_LOOK_FILE_BYTES);
    let accept = if name.ends_with(".png") {
        "image/png, image/svg+xml, image/webp, image/*;q=0.8"
    } else {
        "font/woff2, font/woff, font/ttf, font/otf, application/font-woff;q=0.9, */*;q=0.5"
    };
    let (url, mut response) =
        crate::pagefetch::request(address, accept, Duration::from_secs(60)).await?;
    let head = crate::pagefetch::Head::of(&response);
    let mut answer = LookFetched {
        url: url.to_string(),
        final_url: head.final_url,
        status: head.status,
        content_type: head.content_type,
        retry_after: head.retry_after,
        kept: None,
        too_large: false,
        problem: None,
    };
    if !(200..300).contains(&answer.status) {
        return Ok(answer);
    }
    if response.content_length().unwrap_or(0) > most {
        answer.too_large = true;
        return Ok(answer);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "The answer was cut off.".to_owned())?
    {
        if body.len() as u64 + chunk.len() as u64 > most {
            answer.too_large = true;
            return Ok(answer);
        }
        body.extend_from_slice(&chunk);
    }
    let name_owned = name.to_owned();
    let kept = tauri::async_runtime::spawn_blocking(move || kept_bytes(&name_owned, body))
        .await
        .map_err(|error| error.to_string())?;
    match kept {
        Ok(bytes) => {
            let path = root.join(name);
            fs::create_dir_all(root.join(LOOK_DIR))
                .and_then(|()| crate::manifest::write_atomic(&path, &bytes))
                .map_err(|error| format!("Could not keep a file of the wiki's look: {error}"))?;
            answer.kept = Some(bytes.len() as u64);
        }
        Err(problem) => answer.problem = Some(problem),
    }
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_its_files_only() {
        assert!(is_look_file_name("look/p-abc.png"));
        assert!(is_look_file_name("look/f-1.woff2"));
        assert!(!is_look_file_name("look/../x.png"));
        assert!(!is_look_file_name("look/P.png"));
        assert!(!is_look_file_name("look/a.svg"));
        assert!(!is_look_file_name("pictures/a.png"));
        assert!(!is_look_file_name("look/sub/a.png"));
        let named = named_look_files(
            r#"{"version":1,"parts":{},"files":[{"file":"look/a.png"},{"file":"x/b.png"}]}"#,
        )
        .unwrap();
        assert_eq!(named, HashSet::from(["look/a.png".to_owned()]));
        assert!(named_look_files("[]").is_none());
    }

    #[cfg(feature = "downloads")]
    #[test]
    fn keeps_fonts_by_what_they_start_with() {
        assert!(kept_bytes("look/f.woff2", b"wOF2rest".to_vec()).is_ok());
        assert!(kept_bytes("look/f.woff", b"wOF2rest".to_vec()).is_err());
        assert!(kept_bytes("look/f.ttf", vec![0, 1, 0, 0, 9]).is_ok());
        assert!(kept_bytes("look/f.otf", b"<html>".to_vec()).is_err());
    }

    #[cfg(feature = "downloads")]
    #[test]
    fn draws_a_drawing_as_a_png() {
        let svg = br#"<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>"#;
        let kept = kept_bytes("look/p.png", svg.to_vec()).unwrap();
        assert!(kept.starts_with(b"\x89PNG"));
        assert!(kept_bytes("look/p.png", b"<html></html>".to_vec()).is_err());
    }

    #[test]
    fn counts_what_is_here() {
        let root = std::env::temp_dir().join(format!("atlas-look-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join(LOOK_DIR)).unwrap();
        fs::write(
            root.join(LOOK_FILE),
            r#"{"version":1,"parts":{},"files":[{"file":"look/a.png"},{"file":"look/b.png"}]}"#,
        )
        .unwrap();
        fs::write(root.join("look/a.png"), b"1234").unwrap();
        fs::write(root.join("look/stray.png"), b"12").unwrap();
        let here = look_here(&root);
        assert!(here.look);
        assert_eq!(here.bytes, 4);
        assert_eq!(here.files.len(), 1);
        let (count, _, files) = look_entries(&root).unwrap();
        assert_eq!(count, 2);
        assert_eq!(files.len(), 1);
        let _ = fs::remove_dir_all(&root);
    }
}
