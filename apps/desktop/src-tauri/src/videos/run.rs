//! Running yt-dlp (the `downloads` feature only): reading what an address
//! holds (a video, or the list of a playlist, without its videos), and
//! downloading one video with its details, picture and subtitles into a
//! folder, with progress and Stop. yt-dlp is a program the app runs, never
//! one linked in.
//!
//! What a site allows comes from its rules file, as the web app hands it
//! over ([`SiteLimits`]): the identity, the quality, the speed, the size.
//! What no file changes is here: yt-dlp's own settings are never read
//! (`--ignore-config`), no cookies are ever read or written, no browser is
//! imitated (`--impersonate` is never passed), and a site that asks for a
//! sign-in or whether the reader is a person is not answered: the video is
//! not read, and the app says why in plain words.
//!
//! Running a program and reading its error lines follow Vid Sync's
//! `ytdlp.rs` (MIT, by the same owner), adapted from Vid Sync without any
//! of its cookies.

use std::{
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex, PoisonError,
    },
    time::Duration,
};

use serde::{Deserialize, Serialize};

use crate::tiles::download::USER_AGENT;

/// The most text of yt-dlp's answer the app reads.
pub const MAX_ANSWER_BYTES: usize = 64 << 20;
/// The line yt-dlp writes for each step of a download (see `--progress-template`).
const PROGRESS_MARK: &str = "AV>";

/// A command for a program, its console window hidden on Windows; a `.py`
/// file is run with Python (a stand-in for yt-dlp in tests).
pub fn command(program: &Path) -> Command {
    let mut command = if program
        .extension()
        .is_some_and(|extension| extension == "py")
    {
        let python = if cfg!(windows) { "python" } else { "python3" };
        let mut command = Command::new(python);
        command.arg(program);
        command
    } else {
        Command::new(program)
    };
    command.stdin(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW
        command.creation_flags(0x0800_0000);
    }
    command
}

/// The first line a program answers its version question with: for FFmpeg
/// the version alone.
pub fn version_of(program: &Path, flag: &str) -> Result<String, String> {
    let out = command(program)
        .arg(flag)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|error| format!("Could not run {}: {error}", program.display()))?;
    let text = String::from_utf8_lossy(if out.stdout.is_empty() {
        &out.stderr
    } else {
        &out.stdout
    })
    .into_owned();
    let line = text.lines().next().unwrap_or("").trim().to_owned();
    if !out.status.success() || line.is_empty() {
        return Err(format!("{} did not say its version.", program.display()));
    }
    let line = line
        .strip_prefix("ffmpeg version ")
        .map(|rest| rest.split_whitespace().next().unwrap_or(rest).to_owned())
        .unwrap_or(line);
    // Deno says `deno 2.5.6 (stable, release, x86_64-…)`.
    Ok(line
        .strip_prefix("deno ")
        .map(|rest| rest.split_whitespace().next().unwrap_or(rest).to_owned())
        .unwrap_or(line))
}

/// Why a video was not read, as the web app shows it.
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Trouble {
    /// The site refused: it asks whether the reader is a person, or answers
    /// that it will not answer. The app stops reading the site in this
    /// session, as it does at any site's first refusal.
    Refused,
    /// The site shows it only after a sign-in (members only, age, private).
    SignIn,
    /// The site has no MP4 of it the app plays.
    NotPlayable,
    /// It is larger than the size the site's rules file or the settings allow.
    TooLarge,
    /// Anything else: the site could not be reached, it is gone, …
    Failed,
    /// The person pressed Stop.
    Stopped,
}

/// What went wrong, in plain words, with what yt-dlp said.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Explained {
    pub trouble: Trouble,
    /// One plain sentence.
    pub reason: String,
    /// yt-dlp's own words: its error lines (the first three, joined by
    /// " / "), at most [`MAX_SAID`] characters.
    pub said: String,
}

/// The most of yt-dlp's own words an [`Explained`] keeps.
pub const MAX_SAID: usize = 500;

/// What yt-dlp's error lines mean, in a plain sentence.
pub fn explain(stderr: &str) -> Explained {
    let errors: Vec<&str> = stderr
        .lines()
        .filter(|line| line.starts_with("ERROR:"))
        .collect();
    let words: Vec<&str> = errors
        .iter()
        .map(|line| line.trim_start_matches("ERROR:").trim())
        .filter(|line| !line.is_empty())
        .take(3)
        .collect();
    let said: String = crate::activity::clean(&words.join(" / "))
        .chars()
        .take(MAX_SAID)
        .collect();
    let text = errors.join("\n").to_lowercase();
    let (trouble, reason) = if text.contains("not a bot")
        || text.contains("confirm you are not a robot")
        || text.contains("captcha")
        || text.contains("are you a human")
    {
        (
            Trouble::Refused,
            "The site asks whether the reader is a person. Atlas never answers that, so it stopped reading this site for now.",
        )
    } else if text.contains("members-only")
        || text.contains("members only")
        || text.contains("join this channel")
    {
        (
            Trouble::SignIn,
            "Only the site's paying members can watch this video, so it was not read.",
        )
    } else if text.contains("private video") || text.contains("this video is private") {
        (
            Trouble::SignIn,
            "This video is private, so it was not read.",
        )
    } else if text.contains("confirm your age")
        || text.contains("age-restricted")
        || text.contains("inappropriate for some users")
    {
        (
            Trouble::SignIn,
            "The site shows this video only after a sign-in (it is age-restricted). Atlas does not sign in, so it was not read.",
        )
    } else if text.contains("sign in")
        || text.contains("login required")
        || text.contains("log in")
        || text.contains("authentication")
        || text.contains("cookies")
    {
        (
            Trouble::SignIn,
            "The site shows this video only after a sign-in. Atlas does not sign in, so it was not read.",
        )
    } else if text.contains("requested format is not available")
        || text.contains("no video formats")
    {
        (
            Trouble::NotPlayable,
            "The site has no MP4 of this video that Atlas can play, so it was not kept.",
        )
    } else if text.contains("premieres in")
        || text.contains("live event will begin")
        || text.contains("is not yet available")
    {
        (Trouble::Failed, "This video has not started yet.")
    } else if text.contains("video unavailable")
        || text.contains("has been removed")
        || text.contains("no longer available")
    {
        (Trouble::Failed, "This video is no longer on the site.")
    } else if text.contains("unsupported url") {
        (Trouble::Failed, "yt-dlp does not read this address.")
    } else if text.contains("http error 404") || text.contains("does not exist") {
        (Trouble::Failed, "The site has nothing at this address.")
    } else if text.contains("http error 429") {
        (
            Trouble::Refused,
            "The site answered 429 Too Many Requests: it asks Atlas to slow down, so Atlas stopped reading this site for now.",
        )
    } else if text.contains("http error 403") {
        (
            Trouble::Refused,
            "The site answered 403 Forbidden: it will not serve this video to Atlas, so Atlas stopped reading this site for now.",
        )
    } else if text.contains("unable to download webpage")
        || text.contains("getaddrinfo")
        || text.contains("name or service not known")
        || text.contains("timed out")
        || text.contains("network is unreachable")
    {
        (Trouble::Failed, "The site could not be reached.")
    } else if said.is_empty() {
        (Trouble::Failed, "yt-dlp stopped without saying why.")
    } else {
        (Trouble::Failed, "yt-dlp could not read this video.")
    };
    Explained {
        trouble,
        reason: reason.to_owned(),
        said,
    }
}

/// How a site may be read, as its rules file's `video` part and the
/// person's settings give it (the web app works it out).
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteLimits {
    /// `tool`: yt-dlp's own way of asking; `atlas` (the default): the
    /// app's own name, `Atlas/<version>`, and nothing else.
    #[serde(default)]
    pub identity: Option<String>,
    /// The tallest picture asked for, in pixels; none for the best there is.
    #[serde(default)]
    pub quality: Option<u32>,
    /// The fastest a download may go, in kilobytes a second; none for no limit.
    #[serde(default)]
    pub rate_kilobytes: Option<u64>,
    /// The largest file kept, in bytes; none for no limit.
    #[serde(default)]
    pub max_bytes: Option<u64>,
    /// Whether the video's picture is kept.
    #[serde(default)]
    pub thumbnail: bool,
    /// The languages of the subtitles kept; none for none.
    #[serde(default)]
    pub subtitles: Vec<String>,
    /// Whether the site's automatic captions of those languages are kept
    /// too, where the video's maker made none (the person's choice, where
    /// the site's file allows it).
    #[serde(default)]
    pub auto_subtitles: bool,
}

/// The programs yt-dlp is run with: yt-dlp, and FFmpeg and Deno where found.
#[derive(Clone, Debug)]
pub struct Programs {
    pub yt_dlp: PathBuf,
    pub ffmpeg: Option<PathBuf>,
    pub deno: Option<PathBuf>,
}

/// How far the download in hand is, for the web app.
#[derive(Debug, Default)]
pub struct Progress {
    pub done: AtomicU64,
    pub total: AtomicU64,
    pub speed: AtomicU64,
    pub eta: AtomicU64,
    /// Which file of the video (its picture, then its sound), from 1.
    pub part: AtomicU64,
    pub stage: Mutex<String>,
    pub stop: AtomicBool,
}

impl Progress {
    pub fn reset(&self) {
        for value in [&self.done, &self.total, &self.speed, &self.eta, &self.part] {
            value.store(0, Ordering::Relaxed);
        }
        self.set_stage("Starting");
    }

    pub fn set_stage(&self, stage: &str) {
        *self.stage.lock().unwrap_or_else(PoisonError::into_inner) = stage.to_owned();
    }

    pub fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }

    /// Takes in one line yt-dlp wrote.
    fn line(&self, line: &str) {
        if let Some(values) = line.strip_prefix(PROGRESS_MARK) {
            let values: Vec<f64> = values
                .split('|')
                .map(|value| value.trim().parse::<f64>().unwrap_or(0.0))
                .collect();
            if let [done, total, estimate, speed, eta, ..] = values[..] {
                if done < 1.0 && self.done.load(Ordering::Relaxed) > 0 {
                    self.part.fetch_add(1, Ordering::Relaxed);
                }
                self.done.store(done as u64, Ordering::Relaxed);
                let total = if total > 0.0 { total } else { estimate };
                self.total.store(total as u64, Ordering::Relaxed);
                self.speed.store(speed as u64, Ordering::Relaxed);
                self.eta.store(eta.max(0.0) as u64, Ordering::Relaxed);
            }
        } else if line.starts_with("[Merger]") {
            self.set_stage("Putting picture and sound together");
        } else if line.starts_with("[ThumbnailsConvertor]")
            || line.starts_with("[info] Downloading video thumbnail")
        {
            self.set_stage("Saving the picture");
        } else if line.starts_with("[info] Writing video subtitles") {
            self.set_stage("Saving the subtitles");
        } else if line.starts_with("[download] Resuming download") {
            self.set_stage("Going on where the last try stopped");
        } else if line.starts_with("[download] Destination:") {
            self.set_stage("Downloading");
        }
    }
}

/// What the web app sees of a download in hand.
#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProgressView {
    pub done: u64,
    pub total: u64,
    pub speed: u64,
    pub eta: u64,
    pub part: u64,
    pub stage: String,
}

impl Progress {
    pub fn view(&self) -> ProgressView {
        ProgressView {
            done: self.done.load(Ordering::Relaxed),
            total: self.total.load(Ordering::Relaxed),
            speed: self.speed.load(Ordering::Relaxed),
            eta: self.eta.load(Ordering::Relaxed),
            part: self.part.load(Ordering::Relaxed),
            stage: self
                .stage
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .clone(),
        }
    }
}

/// What yt-dlp is asked in every run: none of its own settings, no
/// cookies, no colours, and the identity the site's file gives.
pub fn base_args(programs: &Programs, limits: &SiteLimits) -> Vec<String> {
    let mut args: Vec<String> = [
        "--ignore-config",
        "--no-colors",
        "--no-cookies",
        "--no-cookies-from-browser",
    ]
    .map(str::to_owned)
    .to_vec();
    if limits.identity.as_deref() != Some("tool") {
        args.extend(["--user-agent".to_owned(), USER_AGENT.to_owned()]);
    }
    if let Some(ffmpeg) = &programs.ffmpeg {
        args.extend(["--ffmpeg-location".to_owned(), ffmpeg.display().to_string()]);
    }
    if let Some(deno) = &programs.deno {
        args.extend([
            "--js-runtimes".to_owned(),
            format!("deno:{}", deno.display()),
        ]);
    }
    args
}

/// yt-dlp's format arguments: an MP4 of H.264 picture and AAC sound at or
/// below the quality asked for. With FFmpeg the picture and sound may be
/// separate files, put together into one MP4; without it only a file that
/// holds both can be had.
pub fn format_args(quality: Option<u32>, merge: bool) -> Vec<String> {
    let res = quality.map_or_else(|| "res".to_owned(), |height| format!("res:{height}"));
    let mut args = vec!["-S".to_owned(), format!("{res},codec:avc:m4a,ext")];
    if merge {
        args.extend(
            [
                "-f",
                "bv*[vcodec^=avc1]+ba[acodec^=mp4a]/b[vcodec^=avc1][acodec^=mp4a]",
                "--merge-output-format",
                "mp4",
            ]
            .map(str::to_owned),
        );
    } else {
        args.extend(["-f", "b[vcodec^=avc1][acodec^=mp4a]"].map(str::to_owned));
    }
    args
}

/// The arguments of reading what an address holds: one video in full, or a
/// playlist's list without its videos.
pub fn list_args(programs: &Programs, limits: &SiteLimits, address: &str) -> Vec<String> {
    let mut args = base_args(programs, limits);
    args.extend(["--dump-single-json", "--flat-playlist", "--no-warnings"].map(str::to_owned));
    args.extend(format_args(limits.quality, programs.ffmpeg.is_some()));
    args.push("--".to_owned());
    args.push(address.to_owned());
    args
}

/// The arguments of downloading one video into `folder`.
pub fn download_args(
    programs: &Programs,
    limits: &SiteLimits,
    address: &str,
    folder: &Path,
) -> Vec<String> {
    let mut args = base_args(programs, limits);
    args.extend(
        [
            "--no-playlist",
            "--newline",
            "--progress",
            "--continue",
            "--retries",
            "3",
            "--fragment-retries",
            "5",
            "--write-info-json",
            "--no-write-playlist-metafiles",
            "--no-write-comments",
            "--progress-template",
            "download:AV>%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s",
        ]
        .map(str::to_owned),
    );
    if let Some(rate) = limits.rate_kilobytes.filter(|rate| *rate > 0) {
        args.extend(["--limit-rate".to_owned(), format!("{rate}K")]);
    }
    if let Some(max) = limits.max_bytes.filter(|max| *max > 0) {
        args.extend(["--max-filesize".to_owned(), max.to_string()]);
    }
    if limits.thumbnail {
        args.push("--write-thumbnail".to_owned());
        if programs.ffmpeg.is_some() {
            args.extend(["--convert-thumbnails".to_owned(), "jpg".to_owned()]);
        }
    }
    args.extend(subtitle_args(programs, limits));
    args.extend(format_args(limits.quality, programs.ffmpeg.is_some()));
    args.extend(["-P".to_owned(), folder.display().to_string()]);
    args.extend(["-o".to_owned(), "video.%(ext)s".to_owned()]);
    args.push("--".to_owned());
    args.push(address.to_owned());
    args
}

/// yt-dlp's subtitle arguments: none for no languages; the maker's own
/// (`--write-subs`), with the site's automatic ones too where asked
/// (`--write-auto-subs`; yt-dlp keeps the maker's where a language has
/// both). Converted to WebVTT where FFmpeg is here.
pub fn subtitle_args(programs: &Programs, limits: &SiteLimits) -> Vec<String> {
    if limits.subtitles.is_empty() {
        return Vec::new();
    }
    let mut args = vec!["--write-subs".to_owned()];
    if limits.auto_subtitles {
        args.push("--write-auto-subs".to_owned());
    }
    args.extend([
        "--sub-langs".to_owned(),
        limits.subtitles.join(","),
        "--sub-format".to_owned(),
        "vtt/best".to_owned(),
    ]);
    if programs.ffmpeg.is_some() {
        args.extend(["--convert-subs".to_owned(), "vtt".to_owned()]);
    }
    args
}

/// What one run of yt-dlp gave: its output, its error lines, and whether it ended well.
pub struct Ran {
    pub out: String,
    pub err: String,
    pub ok: bool,
}

/// Runs yt-dlp to its end, Stop watched; each line it writes goes to `progress`.
pub fn run(programs: &Programs, args: &[String], progress: &Progress) -> Result<Ran, String> {
    let mut child = command(&programs.yt_dlp)
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Could not start yt-dlp: {error}"))?;
    let stdout = child.stdout.take().ok_or("yt-dlp gave no output.")?;
    let mut stderr = child.stderr.take().ok_or("yt-dlp gave no output.")?;
    let child = Mutex::new(child);
    let ended = AtomicBool::new(false);
    let (out, err, status) = std::thread::scope(|scope| {
        let errors = scope.spawn(move || {
            let mut text = String::new();
            let _ = (&mut stderr)
                .take(MAX_ANSWER_BYTES as u64)
                .read_to_string(&mut text);
            text
        });
        let watcher = scope.spawn(|| {
            while !ended.load(Ordering::Relaxed) {
                if progress.stopped() {
                    let _ = child.lock().unwrap_or_else(PoisonError::into_inner).kill();
                    return;
                }
                std::thread::sleep(Duration::from_millis(150));
            }
        });
        let mut out = String::new();
        let mut reader = BufReader::new(stdout);
        let mut line = Vec::new();
        loop {
            line.clear();
            match reader.read_until(b'\n', &mut line) {
                Ok(0) | Err(_) => break,
                Ok(_) => {
                    let text = String::from_utf8_lossy(&line);
                    let text = text.trim_end_matches(['\r', '\n']);
                    progress.line(text);
                    if out.len() + text.len() < MAX_ANSWER_BYTES {
                        out.push_str(text);
                        out.push('\n');
                    }
                }
            }
        }
        let status = child.lock().unwrap_or_else(PoisonError::into_inner).wait();
        ended.store(true, Ordering::Relaxed);
        let _ = watcher.join();
        (out, errors.join().unwrap_or_default(), status)
    });
    Ok(Ran {
        out,
        err,
        ok: status.is_ok_and(|status| status.success()),
    })
}

/// The files a download left in its folder.
#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Downloaded {
    /// The video's file, when it was kept.
    pub video: Option<String>,
    pub bytes: u64,
    pub info: Option<String>,
    pub thumbnail: Option<String>,
    /// Subtitle files, with their language.
    pub subtitles: Vec<(String, String)>,
}

/// Sorts what a download wrote into its folder.
pub fn downloaded(folder: &Path) -> Downloaded {
    let mut found = Downloaded::default();
    let Ok(entries) = std::fs::read_dir(folder) else {
        return found;
    };
    let mut names: Vec<(String, u64)> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
        .map(|entry| {
            let size = entry.metadata().map_or(0, |metadata| metadata.len());
            (entry.file_name().to_string_lossy().into_owned(), size)
        })
        .collect();
    names.sort();
    for (name, size) in names {
        let lower = name.to_ascii_lowercase();
        if lower == "video.mp4" {
            found.video = Some(name);
            found.bytes = size;
        } else if lower == "video.info.json" {
            found.info = Some(name);
        } else if matches!(
            lower.as_str(),
            "video.jpg" | "video.jpeg" | "video.png" | "video.webp"
        ) {
            found.thumbnail = Some(name);
        } else if let Some(language) = lower
            .strip_prefix("video.")
            .and_then(|rest| rest.strip_suffix(".vtt"))
        {
            found.subtitles.push((name.clone(), language.to_owned()));
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn programs(ffmpeg: bool) -> Programs {
        Programs {
            yt_dlp: PathBuf::from("yt-dlp"),
            ffmpeg: ffmpeg.then(|| PathBuf::from("ffmpeg")),
            deno: None,
        }
    }

    #[test]
    fn a_refusal_says_the_code_the_site_answered() {
        let slow = explain(
            "ERROR: [site] abc: Unable to download webpage: HTTP Error 429: Too Many Requests",
        );
        assert_eq!(slow.trouble, Trouble::Refused);
        assert!(slow
            .reason
            .starts_with("The site answered 429 Too Many Requests"));
        let forbidden = explain("ERROR: [site] abc: HTTP Error 403: Forbidden");
        assert_eq!(forbidden.trouble, Trouble::Refused);
        assert!(forbidden
            .reason
            .starts_with("The site answered 403 Forbidden"));
        assert!(!forbidden.reason.contains("slow down"));
    }

    #[test]
    fn errors_are_said_in_plain_words() {
        let check = explain(
            "WARNING: x\nERROR: [site] abc: Sign in to confirm you’re not a bot. Use --cookies",
        );
        assert_eq!(check.trouble, Trouble::Refused);
        assert!(check.said.starts_with("[site] abc: Sign in to confirm"));
        assert_eq!(
            explain("ERROR: [site] abc: Join this channel to get access to members-only content")
                .trouble,
            Trouble::SignIn
        );
        assert_eq!(
            explain("ERROR: [site] abc: Private video. Sign in if you've been granted access")
                .trouble,
            Trouble::SignIn
        );
        assert_eq!(
            explain("ERROR: [site] abc: Sign in to confirm your age").trouble,
            Trouble::SignIn
        );
        assert_eq!(
            explain("ERROR: [site] abc: Requested format is not available").trouble,
            Trouble::NotPlayable
        );
        let odd = explain("ERROR: Something odd");
        assert_eq!(
            (odd.trouble, odd.said.as_str()),
            (Trouble::Failed, "Something odd")
        );
        assert_eq!(explain("").reason, "yt-dlp stopped without saying why.");
        // Every error line is kept (the first three), not only the first: the line that says why
        // may come after another.
        let two = explain(
            "ERROR: [site] abc: Unable to extract player\nWARNING: y\nERROR: [site] abc: Requested format is not available\nERROR: c\nERROR: d",
        );
        assert_eq!(two.trouble, Trouble::NotPlayable);
        assert_eq!(
            two.said,
            "[site] abc: Unable to extract player / [site] abc: Requested format is not available / c"
        );
        let long = explain(&format!("ERROR: {}", "a".repeat(2000)));
        assert_eq!(long.said.chars().count(), MAX_SAID);
    }

    #[test]
    fn asks_for_an_mp4_that_plays_at_the_quality_chosen() {
        assert_eq!(
            format_args(Some(720), true).join(" "),
            "-S res:720,codec:avc:m4a,ext -f bv*[vcodec^=avc1]+ba[acodec^=mp4a]/b[vcodec^=avc1][acodec^=mp4a] --merge-output-format mp4"
        );
        assert_eq!(
            format_args(None, false).join(" "),
            "-S res,codec:avc:m4a,ext -f b[vcodec^=avc1][acodec^=mp4a]"
        );
    }

    #[test]
    fn never_reads_cookies_and_names_the_app_unless_the_file_says_otherwise() {
        let atlas = download_args(
            &programs(true),
            &SiteLimits::default(),
            "https://clips.example/v/1",
            Path::new("staged"),
        );
        let line = atlas.join(" ");
        assert!(line.contains("--ignore-config"));
        assert!(line.contains("--no-cookies --no-cookies-from-browser"));
        assert!(line.contains(&format!("--user-agent {USER_AGENT}")));
        assert!(!line.contains("--impersonate"));
        assert!(!line.contains("--cookies "));
        assert!(!line.contains("--max-filesize"));
        assert_eq!(
            atlas.last().map(String::as_str),
            Some("https://clips.example/v/1")
        );
        let limits = SiteLimits {
            identity: Some("tool".to_owned()),
            quality: Some(480),
            rate_kilobytes: Some(500),
            max_bytes: Some(1_000_000),
            thumbnail: true,
            subtitles: vec!["en".to_owned()],
            auto_subtitles: false,
        };
        let tool = download_args(
            &programs(true),
            &limits,
            "https://clips.example/v/1",
            Path::new("staged"),
        )
        .join(" ");
        assert!(!tool.contains("--user-agent"));
        assert!(tool.contains("--limit-rate 500K"));
        assert!(tool.contains("--max-filesize 1000000"));
        assert!(tool.contains("--write-thumbnail --convert-thumbnails jpg"));
        assert!(tool.contains("--write-subs --sub-langs en"));
        assert!(tool.contains("res:480"));
    }

    #[test]
    fn asks_for_the_captions_chosen() {
        let with = |subtitles: &[&str], auto_subtitles: bool, ffmpeg: bool| {
            let limits = SiteLimits {
                subtitles: subtitles.iter().map(|s| (*s).to_owned()).collect(),
                auto_subtitles,
                ..SiteLimits::default()
            };
            let one = subtitle_args(&programs(ffmpeg), &limits).join(" ");
            let all = download_args(
                &programs(ffmpeg),
                &limits,
                "https://clips.example/v/1",
                Path::new("staged"),
            )
            .join(" ");
            assert!(all.contains(&one), "{all}");
            one
        };
        // None: no captions are asked for, automatic or not.
        assert_eq!(with(&[], false, true), "");
        assert_eq!(with(&[], true, true), "");
        // The maker's own.
        assert_eq!(
            with(&["en"], false, true),
            "--write-subs --sub-langs en --sub-format vtt/best --convert-subs vtt"
        );
        // The maker's and automatic ones, in two languages.
        assert_eq!(
            with(&["en", "de"], true, true),
            "--write-subs --write-auto-subs --sub-langs en,de --sub-format vtt/best --convert-subs vtt"
        );
        // Without FFmpeg, WebVTT where the site has it, nothing converted.
        assert_eq!(
            with(&["en"], true, false),
            "--write-subs --write-auto-subs --sub-langs en --sub-format vtt/best"
        );
        let none = download_args(
            &programs(true),
            &SiteLimits::default(),
            "https://clips.example/v/1",
            Path::new("staged"),
        )
        .join(" ");
        assert!(!none.contains("-subs"));
    }

    #[test]
    fn reads_progress_lines() {
        let progress = Progress::default();
        progress.line("[download] Destination: staged/video.f136.mp4");
        progress.line("AV>1000|4000|NA|250|12");
        assert_eq!(progress.view().done, 1000);
        assert_eq!(progress.view().total, 4000);
        assert_eq!(progress.view().stage, "Downloading");
        progress.line("AV>0|NA|2000|0|NA");
        progress.line("AV>500|NA|2000|100|15");
        let view = progress.view();
        assert_eq!((view.part, view.total, view.eta), (1, 2000, 15));
        progress.line("[Merger] Merging formats into \"staged/video.mp4\"");
        assert_eq!(progress.view().stage, "Putting picture and sound together");
    }
}
