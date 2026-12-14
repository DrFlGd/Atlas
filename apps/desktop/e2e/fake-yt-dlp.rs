//! A stand-in for yt-dlp in the desktop window tests (`e2e/importer.js`):
//! it never makes a request. The same answers as the shell's own stand-in
//! (`src-tauri/src/videos/fake_yt_dlp.py`), as a program of its own, so the
//! app can run it on Windows too, where a script is not a program. The test
//! builds it with `rustc` (no crates) and puts it where the app keeps its
//! video tools.
//!
//! It answers what the app asks yt-dlp, from made-up videos of a made-up
//! site (clips.example.org), in yt-dlp's own shapes:
//!
//! - `--version`: a made-up version.
//! - `--dump-single-json <address>`: the video in full.
//! - `<address>` with `-P <folder>`: writes `video.mp4` (a few made-up
//!   bytes), `video.info.json`, `video.jpg` with `--write-thumbnail`, and
//!   `video.en.vtt` with `--write-subs`, with progress lines in the
//!   `--progress-template` shape.
//!
//! The video `members` is for members only: it says so and keeps nothing.

use std::{env, fs, io::Write, path::PathBuf, process::exit};

fn video_bytes() -> Vec<u8> {
    let mut bytes = b"\x00\x00\x00\x18ftypmp42".to_vec();
    for _ in 0..50 {
        bytes.extend_from_slice(b"made-up video bytes ");
    }
    bytes
}

/// A JSON string.
fn quoted(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// What yt-dlp says of one video, in full.
fn info(id: &str, address: &str) -> String {
    let title = match id {
        "crossing" => "Crossing the Thornwood".to_owned(),
        "ford" => "The ford at night".to_owned(),
        other => format!("Made-up clip {other}"),
    };
    format!(
        concat!(
            "{{\"_type\":\"video\",\"id\":{id},\"title\":{title},\"duration\":754,",
            "\"webpage_url\":{url},\"uploader\":\"Made-up Maker\",",
            "\"uploader_url\":\"https://clips.example.org/maker\",\"upload_date\":\"20261101\",",
            "\"description\":\"A made-up clip.\",",
            "\"chapters\":[{{\"title\":\"The waystone\",\"start_time\":0,\"end_time\":95}},",
            "{{\"title\":\"The bridge\",\"start_time\":95,\"end_time\":754}}],",
            "\"width\":1280,\"height\":720,\"vcodec\":\"avc1.64001F\",\"acodec\":\"mp4a.40.2\",",
            "\"ext\":\"mp4\",\"subtitles\":{{\"en\":[{{\"ext\":\"vtt\",\"name\":\"English\"}}]}},",
            "\"automatic_captions\":{{}},",
            "\"formats\":[{{\"format_id\":\"136\",\"ext\":\"mp4\",\"vcodec\":\"avc1.4d401f\",",
            "\"acodec\":\"none\",\"height\":720,\"filesize\":2000}},",
            "{{\"format_id\":\"140\",\"ext\":\"m4a\",\"vcodec\":\"none\",\"acodec\":\"mp4a.40.2\",",
            "\"filesize\":500}}]}}"
        ),
        id = quoted(id),
        title = quoted(&title),
        url = quoted(address),
    )
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if let Ok(log) = env::var("FAKE_YT_DLP_LOG") {
        if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(log) {
            let line: Vec<String> = args.iter().map(|arg| quoted(arg)).collect();
            let _ = writeln!(file, "[{}]", line.join(","));
        }
    }
    if args == ["--version"] {
        println!("2026.11.30-fake");
        return;
    }
    let option = |name: &str| {
        args.iter()
            .position(|arg| arg == name)
            .and_then(|at| args.get(at + 1))
            .cloned()
    };
    let address = args.last().cloned().unwrap_or_default();
    let id = address
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or_default()
        .to_owned();
    if id == "members" {
        eprintln!("ERROR: [clips] members: Join this channel to get access to members-only content");
        exit(1);
    }
    if args.iter().any(|arg| arg == "--dump-single-json") {
        println!("{}", info(&id, &address));
        return;
    }
    let folder = PathBuf::from(option("-P").unwrap_or_else(|| ".".to_owned()));
    let video = video_bytes();
    if let Some(limit) = option("--max-filesize").and_then(|limit| limit.parse::<usize>().ok()) {
        if limit < video.len() {
            println!(
                "[download] File is larger than max-filesize ({} bytes > {limit} bytes). Aborting.",
                video.len()
            );
            return;
        }
    }
    let write = |name: &str, bytes: &[u8]| {
        if let Err(error) = fs::write(folder.join(name), bytes) {
            eprintln!("ERROR: could not write {name}: {error}");
            exit(1);
        }
    };
    let _ = fs::create_dir_all(&folder);
    println!("[download] Destination: {}", folder.join("video.mp4").display());
    println!("AV>{}|{}|NA|1000|1", video.len() / 2, video.len());
    println!("AV>{}|{}|NA|1000|0", video.len(), video.len());
    write("video.mp4", &video);
    write("video.info.json", info(&id, &address).as_bytes());
    if args.iter().any(|arg| arg == "--write-thumbnail") {
        write("video.jpg", b"\xff\xd8\xff\xe0made-up picture");
    }
    if args.iter().any(|arg| arg == "--write-subs") {
        let languages = option("--sub-langs").unwrap_or_default();
        if languages.split(',').any(|language| language == "en") {
            write(
                "video.en.vtt",
                b"WEBVTT\n\n00:00.000 --> 00:02.000\nMade-up words.\n",
            );
        }
    }
}
