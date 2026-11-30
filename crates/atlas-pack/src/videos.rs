//! The videos of a pack file (`videos.json`, from version 12): what each
//! one is, whether its file is inside the file, its chapters and its
//! subtitles, read without unpacking the file.

use std::{
    io::{Read, Seek, SeekFrom},
    path::Path,
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use zip::{result::ZipError, CompressionMethod, ZipArchive};

use crate::{
    is_video_file_name, read::open, read_header_from, Refusal, VERSION_WITH_VIDEOS, VIDEOS_FILE,
};

/// A `videos.json` larger than this is not read.
pub const MAX_VIDEOS_BYTES: u64 = 16 << 20;

/// One video of a pack file, as its `videos.json` lists it. Only what
/// another app needs to show it is read; other fields are left out.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VideoFacts {
    /// Its id (`<pack>:video:<name>`), which a page names it by.
    pub id: String,
    pub title: String,
    /// How long it is, in seconds, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
    /// The entry of its file (`videos/<name>.mp4`) when the file is inside
    /// the pack file; absent when it is not (see `not_kept`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    /// The size of its file in bytes, when the file is inside.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bytes: Option<u64>,
    /// Why its file is not inside, in one word: `leftOut` (the file was
    /// written without "Include videos"), `tooLarge`, `refused`, `failed`,
    /// `notPlayable` or `notAsked`, or a word from a newer file. Such a
    /// video opens on the web, at `source.url`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub not_kept: Option<String>,
    /// Its chapters, in order of their start.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub chapters: Vec<ChapterFacts>,
    /// Its subtitles inside the file (only with its file).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub subtitles: Vec<SubtitleFacts>,
    /// Where it was read: its own page on the web, and its site.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<VideoSourceFacts>,
}

impl VideoFacts {
    /// Whether its file is inside the pack file, so it plays without the
    /// internet.
    pub fn kept(&self) -> bool {
        self.file.is_some()
    }
}

/// A chapter of a video.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChapterFacts {
    pub title: String,
    /// Where it starts, in seconds.
    pub start: f64,
    /// Where it ends, in seconds, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end: Option<f64>,
}

/// A subtitle file of a video: its entry (`videos/<name>.<language>.vtt`)
/// and its language (`en`, `pt-BR`).
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleFacts {
    pub file: String,
    pub language: String,
}

/// Where a video was read.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VideoSourceFacts {
    /// The video's own page, which opens it on the web.
    pub url: String,
    /// The site's name.
    pub site: String,
    /// Who made it, as the site names them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credit: Option<String>,
    /// The day the site says it was published.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub published_on: Option<String>,
    /// When it was read: a date or a time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub read_at: Option<String>,
}

/// Lists a pack file's videos, from its `videos.json`, without unpacking
/// the file: the description is read and checked first, as
/// [`read_header`](crate::read_header) does, so a file in a newer format
/// is refused the same way. A file without videos (no `videos.json`, or
/// one made before version 12) gives an empty list. A `videos.json` larger
/// than [`MAX_VIDEOS_BYTES`], or that is not a list, is refused as
/// damaged; an entry of it that is not a video (no text `id` or `title`)
/// is left out.
pub fn read_videos(file: &Path) -> Result<Vec<VideoFacts>, Refusal> {
    read_videos_from(open(file)?)
}

/// [`read_videos`] from a file that can seek, such as one opened whole.
pub fn read_videos_from(mut file: impl Read + Seek) -> Result<Vec<VideoFacts>, Refusal> {
    let header = read_header_from(&mut file)?;
    if header.version < VERSION_WITH_VIDEOS {
        return Ok(Vec::new());
    }
    let damaged = || Refusal::damaged("This pack file is damaged: its videos cannot be read.");
    file.seek(SeekFrom::Start(0)).map_err(|_| damaged())?;
    let mut archive = ZipArchive::new(file).map_err(|_| damaged())?;
    let mut entry = match archive.by_name(VIDEOS_FILE) {
        Ok(entry) => entry,
        Err(ZipError::FileNotFound) => return Ok(Vec::new()),
        Err(_) => return Err(damaged()),
    };
    if entry.is_dir()
        || entry.is_symlink()
        || !matches!(
            entry.compression(),
            CompressionMethod::Stored | CompressionMethod::Deflated
        )
    {
        return Err(damaged());
    }
    if entry.size() > MAX_VIDEOS_BYTES {
        return Err(Refusal::damaged(
            "This pack file's list of videos is too large to read.",
        ));
    }
    let mut bytes = Vec::with_capacity(usize::try_from(entry.size()).unwrap_or(0));
    (&mut entry)
        .take(MAX_VIDEOS_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| damaged())?;
    if bytes.len() as u64 > MAX_VIDEOS_BYTES {
        return Err(Refusal::damaged(
            "This pack file's list of videos is too large to read.",
        ));
    }
    let text = std::str::from_utf8(&bytes).map_err(|_| damaged())?;
    let Ok(Value::Array(list)) = serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}'))
    else {
        return Err(damaged());
    };
    Ok(list.iter().filter_map(video_of).collect())
}

/// A text field, when it is a text.
fn text(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_owned)
}

/// A number of seconds, when it is one that can be.
fn seconds(value: &Value, key: &str) -> Option<f64> {
    value
        .get(key)
        .and_then(Value::as_f64)
        .filter(|seconds| seconds.is_finite() && *seconds >= 0.0)
}

/// A list field's entries, none when it is not a list.
fn entries<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value
        .get(key)
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

/// One entry of `videos.json`, read tolerantly: a field of the wrong kind
/// is left out, and an entry without a text `id` and `title` is no video.
fn video_of(value: &Value) -> Option<VideoFacts> {
    let file =
        text(value, "file").filter(|file| is_video_file_name(file) && file.ends_with(".mp4"));
    Some(VideoFacts {
        id: text(value, "id")?,
        title: text(value, "title")?,
        duration: seconds(value, "duration"),
        bytes: file
            .as_ref()
            .and_then(|_| value.get("bytes").and_then(Value::as_u64)),
        not_kept: text(value, "notKept"),
        chapters: entries(value, "chapters")
            .iter()
            .filter_map(|chapter| {
                Some(ChapterFacts {
                    title: text(chapter, "title")?,
                    start: seconds(chapter, "start")?,
                    end: seconds(chapter, "end"),
                })
            })
            .collect(),
        subtitles: if file.is_some() {
            entries(value, "subtitles")
                .iter()
                .filter_map(|subtitle| {
                    Some(SubtitleFacts {
                        file: text(subtitle, "file")
                            .filter(|file| is_video_file_name(file) && file.ends_with(".vtt"))?,
                        language: text(subtitle, "language")?,
                    })
                })
                .collect()
        } else {
            Vec::new()
        },
        source: value.get("source").and_then(|source| {
            Some(VideoSourceFacts {
                url: text(source, "url")?,
                site: text(source, "site")?,
                credit: text(source, "credit"),
                published_on: text(source, "publishedOn"),
                read_at: text(source, "readAt"),
            })
        }),
        file,
    })
}
