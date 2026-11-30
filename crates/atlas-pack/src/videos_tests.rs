//! The list of a pack file's videos, read from files written in memory and
//! in a temporary folder. Every name here is made up.

use std::{
    fs,
    io::{Cursor, Write},
    path::PathBuf,
    sync::atomic::{AtomicUsize, Ordering},
};

use serde_json::{json, Value};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

use super::*;

/// A version 12 description, as a file with videos has.
fn header(version: u32) -> Value {
    json!({
        "format": "atlas-pack-file",
        "version": version,
        "packId": "crossing",
        "title": "Crossing",
        "packVersion": "1.0.0",
        "detail": "standard",
        "exportedAt": "2026-11-30T09:30:00Z",
        "exportedBy": {"name": "Atlas", "version": "0.39.0", "platform": "windows"},
        "pack": {"id": "crossing", "title": "Crossing", "packVersion": "1.0.0", "schemaVersion": 2},
        "source": {"kind": "web-pages"},
        "contents": {"maps": 0, "layers": 0, "locations": 0, "categories": 0, "regions": 0,
                     "checklists": 0, "guides": 2, "videos": 2, "videoFiles": 1},
        "guides": [{"title": "Crossing", "type": "video", "pages": 2}],
        "images": {"detail": "standard", "files": 0, "bytes": 0, "layers": []},
        "files": 3,
        "bytes": 300
    })
}

/// A pack file in memory: the description first, then the entries, JSON
/// deflated and the rest stored, as the app writes them.
fn pack(header: &Value, entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    zip.start_file(HEADER_FILE, deflated).unwrap();
    zip.write_all(header.to_string().as_bytes()).unwrap();
    for (name, bytes) in entries {
        let options = if name.ends_with(".json") {
            deflated
        } else {
            stored
        };
        zip.start_file(*name, options).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

fn read(bytes: Vec<u8>) -> Result<Vec<VideoFacts>, Refusal> {
    read_videos_from(Cursor::new(bytes))
}

/// A video whose file was left out of the file, and one kept with its
/// chapters and subtitles.
fn listed() -> Value {
    json!([
        {
            "id": "crossing:video:abc_2",
            "title": "The far bank",
            "duration": 312.5,
            "poster": "crossing:picture:abc_2-poster",
            "notKept": "leftOut",
            "source": {"url": "https://clips.example.org/watch/abc_2", "site": "Clips",
                       "credit": "Made-up Maker", "readAt": "2026-11-30T00:00:00Z"}
        },
        {
            "id": "crossing:video:abc_1",
            "title": "The crossing",
            "file": "videos/abc_1.mp4",
            "bytes": 11,
            "duration": 754,
            "width": 1280,
            "height": 720,
            "chapters": [
                {"title": "Start", "start": 0, "end": 95},
                {"title": "The bridge", "start": 95}
            ],
            "subtitles": [{"file": "videos/abc_1.en.vtt", "language": "en", "label": "English"}],
            "source": {"url": "https://clips.example.org/watch/abc_1", "site": "Clips",
                       "credit": "Made-up Maker", "publishedOn": "2026-11-01",
                       "readAt": "2026-11-30T00:00:00Z", "license": "made-up"},
            "laterField": {"any": "thing"}
        }
    ])
}

#[test]
fn a_file_without_videos_lists_none() {
    // No videos.json at all.
    let mut header = header(VERSION_WITH_ROUTES);
    header["contents"] = json!({"maps": 0, "layers": 0, "locations": 0, "categories": 0,
                                "regions": 0, "checklists": 0, "guides": 0});
    let parsed = parse_header(&header.to_string()).unwrap();
    assert_eq!(
        (parsed.contents.videos, parsed.contents.video_files),
        (0, 0)
    );
    assert_eq!(read(pack(&header, &[])).unwrap(), []);
    // A file made before videos is not asked for them, even with a list.
    let list = listed().to_string();
    assert_eq!(
        read(pack(&header, &[(VIDEOS_FILE, list.as_bytes())])).unwrap(),
        []
    );
    // Written again, the counts are absent.
    let written = serde_json::to_value(parsed.contents).unwrap();
    assert!(written.get("videos").is_none() && written.get("videoFiles").is_none());
}

#[test]
fn lists_a_left_out_video_and_a_kept_one() {
    let header = header(VERSION_WITH_VIDEOS);
    let parsed = parse_header(&header.to_string()).unwrap();
    assert_eq!(
        (parsed.contents.videos, parsed.contents.video_files),
        (2, 1)
    );
    let written = serde_json::to_value(parsed.contents).unwrap();
    assert_eq!(
        (written["videos"].clone(), written["videoFiles"].clone()),
        (json!(2), json!(1))
    );

    let list = listed().to_string();
    let videos = read(pack(
        &header,
        &[
            (VIDEOS_FILE, list.as_bytes()),
            ("videos/abc_1.mp4", b"not a video"),
            ("videos/abc_1.en.vtt", b"WEBVTT\n"),
        ],
    ))
    .unwrap();
    assert_eq!(
        videos,
        [
            VideoFacts {
                id: "crossing:video:abc_2".into(),
                title: "The far bank".into(),
                duration: Some(312.5),
                file: None,
                bytes: None,
                not_kept: Some("leftOut".into()),
                chapters: Vec::new(),
                subtitles: Vec::new(),
                source: Some(VideoSourceFacts {
                    url: "https://clips.example.org/watch/abc_2".into(),
                    site: "Clips".into(),
                    credit: Some("Made-up Maker".into()),
                    published_on: None,
                    read_at: Some("2026-11-30T00:00:00Z".into()),
                }),
            },
            VideoFacts {
                id: "crossing:video:abc_1".into(),
                title: "The crossing".into(),
                duration: Some(754.0),
                file: Some("videos/abc_1.mp4".into()),
                bytes: Some(11),
                not_kept: None,
                chapters: vec![
                    ChapterFacts {
                        title: "Start".into(),
                        start: 0.0,
                        end: Some(95.0),
                    },
                    ChapterFacts {
                        title: "The bridge".into(),
                        start: 95.0,
                        end: None,
                    },
                ],
                subtitles: vec![SubtitleFacts {
                    file: "videos/abc_1.en.vtt".into(),
                    language: "en".into(),
                }],
                source: Some(VideoSourceFacts {
                    url: "https://clips.example.org/watch/abc_1".into(),
                    site: "Clips".into(),
                    credit: Some("Made-up Maker".into()),
                    published_on: Some("2026-11-01".into()),
                    read_at: Some("2026-11-30T00:00:00Z".into()),
                }),
            },
        ]
    );
    assert!(!videos[0].kept());
    assert!(videos[1].kept());
    // Written as JSON, the fields have the documented names.
    let written = serde_json::to_value(&videos).unwrap();
    assert_eq!(written[0]["notKept"], "leftOut");
    assert_eq!(written[1]["source"]["publishedOn"], "2026-11-01");
    assert_eq!(written[1]["source"]["readAt"], "2026-11-30T00:00:00Z");
    assert!(written[0].get("file").is_none());
}

#[test]
fn leaves_out_an_entry_that_is_no_video_and_fields_that_cannot_be() {
    let list = json!([
        "crossing:video:abc_1",
        {"title": "No id"},
        {"id": "crossing:video:no-title"},
        {"id": 3, "title": "A number for an id"},
        {
            "id": "crossing:video:odd",
            "title": "Odd fields",
            "file": "../outside.mp4",
            "bytes": 5,
            "duration": "long",
            "chapters": [{"title": "No start"}, {"title": "Start", "start": 0}, 7],
            "subtitles": [{"file": "videos/odd.en.vtt", "language": "en"}],
            "source": {"site": "Clips"}
        }
    ])
    .to_string();
    let videos = read(pack(
        &header(VERSION_WITH_VIDEOS),
        &[(VIDEOS_FILE, list.as_bytes())],
    ))
    .unwrap();
    assert_eq!(
        videos,
        [VideoFacts {
            id: "crossing:video:odd".into(),
            title: "Odd fields".into(),
            chapters: vec![ChapterFacts {
                title: "Start".into(),
                start: 0.0,
                end: None,
            }],
            ..VideoFacts::default()
        }]
    );
    // A list that is not a list is damaged.
    let error = read(pack(
        &header(VERSION_WITH_VIDEOS),
        &[(VIDEOS_FILE, b"{\"videos\": []}")],
    ))
    .unwrap_err();
    assert_eq!(error.kind(), RefusalKind::Damaged);
}

#[test]
fn refuses_a_list_of_videos_too_large_to_read() {
    let mut list = b"[".to_vec();
    list.resize(MAX_VIDEOS_BYTES as usize + 2, b' ');
    list.push(b']');
    let error = read(pack(&header(VERSION_WITH_VIDEOS), &[(VIDEOS_FILE, &list)])).unwrap_err();
    assert_eq!(error.kind(), RefusalKind::Damaged);
    assert_eq!(
        error.to_string(),
        "This pack file's list of videos is too large to read."
    );
}

#[test]
fn refuses_a_newer_format_and_what_is_no_pack_file() {
    let list = listed().to_string();
    let error = read(pack(
        &header(VERSION + 1),
        &[(VIDEOS_FILE, list.as_bytes())],
    ))
    .unwrap_err();
    assert_eq!(error.kind(), RefusalKind::NewerFormat);
    let error = read(b"not a zip".to_vec()).unwrap_err();
    assert_eq!(error.kind(), RefusalKind::NotAPackFile);
}

#[test]
fn reads_a_file_on_disk() {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let dir: PathBuf = std::env::temp_dir().join(format!(
        "atlas-pack-videos-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    let file = dir.join("Crossing.atlaspack");
    let list = listed().to_string();
    fs::write(
        &file,
        pack(
            &header(VERSION_WITH_VIDEOS),
            &[(VIDEOS_FILE, list.as_bytes())],
        ),
    )
    .unwrap();
    let videos = read_videos(&file);
    let missing = read_videos(&dir.join("Gone.atlaspack"));
    let _ = fs::remove_dir_all(&dir);
    assert_eq!(videos.unwrap().len(), 2);
    assert_eq!(missing.unwrap_err().kind(), RefusalKind::CannotOpen);
}
