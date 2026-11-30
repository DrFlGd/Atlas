//! Running the stand-in for yt-dlp (`fake_yt_dlp.py`), which makes no
//! request: the arguments the app passes and what it makes of the answers.

use std::{fs, path::PathBuf, process::Command};

use super::{
    run::{Programs, SiteLimits, Trouble},
    usable_address, usable_staged, Videos,
};

fn python_here() -> bool {
    let python = if cfg!(windows) { "python" } else { "python3" };
    Command::new(python).arg("--version").output().is_ok()
}

fn fake() -> Programs {
    Programs {
        yt_dlp: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src/videos/fake_yt_dlp.py"),
        ffmpeg: None,
        deno: None,
    }
}

fn folder(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("atlas-videos-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    dir
}

#[test]
fn reads_what_an_address_holds() {
    if !python_here() {
        return;
    }
    let videos = Videos::default();
    let one = videos
        .inspect(
            &fake(),
            &SiteLimits::default(),
            "https://clips.example/watch/abc",
        )
        .unwrap();
    let json: serde_json::Value = serde_json::from_str(one.json.as_deref().unwrap()).unwrap();
    assert_eq!(json["chapters"][1]["title"], "The Bridge");
    let list = videos
        .inspect(
            &fake(),
            &SiteLimits::default(),
            "https://clips.example/list/l1",
        )
        .unwrap();
    let json: serde_json::Value = serde_json::from_str(list.json.as_deref().unwrap()).unwrap();
    assert_eq!(json["entries"].as_array().map(Vec::len), Some(2));
    // A site that asks whether the reader is a person is not answered.
    let refused = videos
        .inspect(
            &fake(),
            &SiteLimits::default(),
            "https://clips.example/watch/bot",
        )
        .unwrap();
    let problem = refused.problem.unwrap();
    assert_eq!(problem.trouble, Trouble::Refused);
    assert!(problem.said.contains("not a bot"));
    assert!(videos
        .inspect(&fake(), &SiteLimits::default(), "--exec rm")
        .is_err());
}

#[test]
fn downloads_a_video_with_its_details_into_a_folder_of_its_own() {
    if !python_here() {
        return;
    }
    let staging = folder("download");
    let log = staging.with_extension("log");
    std::env::set_var("FAKE_YT_DLP_LOG", &log);
    let videos = Videos::default();
    let limits = SiteLimits {
        thumbnail: true,
        subtitles: vec!["en".to_owned()],
        ..SiteLimits::default()
    };
    let got = videos
        .download(
            &fake(),
            &limits,
            "https://clips.example/watch/abc",
            &staging,
        )
        .unwrap();
    assert!(got.problem.is_none(), "{:?}", got.problem);
    assert!(usable_staged(&got.staged));
    assert_eq!(got.files.video.as_deref(), Some("video.mp4"));
    assert_eq!(got.files.thumbnail.as_deref(), Some("video.jpg"));
    assert_eq!(
        got.files.subtitles,
        vec![("video.en.vtt".to_owned(), "en".to_owned())]
    );
    // The site's automatic captions too, where the maker made none.
    let auto = SiteLimits {
        subtitles: vec!["en".to_owned(), "de".to_owned()],
        auto_subtitles: true,
        ..SiteLimits::default()
    };
    let both = videos
        .download(&fake(), &auto, "https://clips.example/watch/both", &staging)
        .unwrap();
    assert_eq!(
        both.files.subtitles,
        vec![
            ("video.de.vtt".to_owned(), "de".to_owned()),
            ("video.en.vtt".to_owned(), "en".to_owned())
        ]
    );
    assert!(got.files.bytes > 0);
    assert!(got.info.unwrap().contains("Made-up Maker"));
    let asked = fs::read_to_string(&log).unwrap();
    assert!(asked.contains("--no-cookies"));
    assert!(!asked.contains("--impersonate"));
    assert!(asked.contains("Atlas/"));
    // Larger than the site lets a video be: nothing is kept.
    let small = SiteLimits {
        max_bytes: Some(10),
        ..SiteLimits::default()
    };
    let large = videos
        .download(&fake(), &small, "https://clips.example/watch/big", &staging)
        .unwrap();
    assert_eq!(
        large.problem.map(|problem| problem.trouble),
        Some(Trouble::TooLarge)
    );
    assert!(large.files.video.is_none());
    // Members only: a sign-in, never made.
    let members = videos
        .download(
            &fake(),
            &limits,
            "https://clips.example/watch/members",
            &staging,
        )
        .unwrap();
    assert_eq!(
        members.problem.map(|problem| problem.trouble),
        Some(Trouble::SignIn)
    );
    super::discard(
        &staging,
        &[
            got.staged.clone(),
            both.staged.clone(),
            "../outside".to_owned(),
        ],
    );
    assert!(!staging.join(&got.staged).exists());
    std::env::remove_var("FAKE_YT_DLP_LOG");
    let _ = fs::remove_dir_all(&staging);
    let _ = fs::remove_file(&log);
}

#[test]
fn takes_only_web_addresses() {
    assert!(usable_address("https://clips.example/watch/abc"));
    assert!(!usable_address("-o /etc/passwd"));
    assert!(!usable_address("https://clips.example/a b"));
    assert!(!usable_address("file:///etc/passwd"));
    assert!(!usable_staged("../x"));
}
