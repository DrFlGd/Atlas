//! Video guides read from video sites (the `downloads` feature only): the
//! programs that read them (`tools.rs`), running yt-dlp (`run.rs`), and the
//! folder downloads wait in until their guide is saved.
//!
//! The web app decides everything a site's rules file says (which hosts are
//! a video site, its pause between videos, its quality, speed and size
//! limits, the identity) and builds the pack; the shell runs yt-dlp one
//! video at a time and keeps what it wrote in a hidden folder of the maps
//! folder, `.importing-videos/<staged>/`, until the web app saves the guide
//! (`library::SaveImport::video_files` moves the files into the game's
//! `videos/` and `pictures/`) or throws the downloads away.

pub mod run;
pub mod tools;

use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex, PoisonError,
    },
    time::{SystemTime, UNIX_EPOCH},
};

use serde::Serialize;

use run::{Downloaded, Explained, Programs, Progress, ProgressView, SiteLimits, Trouble};
use tools::{Fetching, ToolState};

/// The hidden folder of the maps folder downloads wait in.
pub const STAGING_DIR: &str = ".importing-videos";
/// The longest address read.
const MAX_ADDRESS: usize = 2048;

/// What the app keeps of video work in hand.
#[derive(Default)]
pub struct Videos {
    /// One yt-dlp at a time.
    busy: AtomicBool,
    progress: Progress,
    /// The tools being got, for Settings.
    fetching: Mutex<Option<Fetching>>,
    getting: AtomicBool,
    staged: AtomicU64,
}

/// The tools, as Settings shows them.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolsStatus {
    pub tools: Vec<ToolState>,
    /// What is being got now.
    pub fetching: Option<Fetching>,
    /// yt-dlp is there: videos can be read.
    pub ready: bool,
}

/// What reading an address gave: yt-dlp's answer as JSON text, or why
/// there is none.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inspected {
    pub json: Option<String>,
    pub problem: Option<Explained>,
}

/// What downloading one video gave.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadOutcome {
    /// The folder its files wait in, under the staging folder.
    pub staged: String,
    pub files: Downloaded,
    /// Its `.info.json`, as text, when yt-dlp wrote one.
    pub info: Option<String>,
    pub problem: Option<Explained>,
}

/// The folder of the tools in the app's data folder.
pub fn tools_folder(data: &Path) -> PathBuf {
    data.join(tools::TOOLS_DIR)
}

/// The programs found: yt-dlp, with FFmpeg and Deno where they are.
pub fn programs(tools_dir: &Path) -> Result<Programs, String> {
    let found = tools::find_all(tools_dir, &tools::tool_list(), true);
    let path_of = |id: &str| {
        found
            .iter()
            .find(|tool| tool.id == id && !tool.path.is_empty())
            .map(|tool| PathBuf::from(&tool.path))
    };
    Ok(Programs {
        yt_dlp: path_of("yt-dlp").ok_or(
            "The video tools are not on this computer yet. Press “Get video tools” first.",
        )?,
        ffmpeg: path_of("ffmpeg"),
        deno: path_of("deno"),
    })
}

/// Whether an address may be handed to yt-dlp: a web address of no more
/// than [`MAX_ADDRESS`] characters, with nothing a program would read as
/// an option.
pub fn usable_address(address: &str) -> bool {
    address.len() <= MAX_ADDRESS
        && (address.starts_with("https://") || address.starts_with("http://"))
        && !address.chars().any(|c| c.is_whitespace() || c.is_control())
}

/// Whether a staged folder's name is one this app made.
pub fn usable_staged(name: &str) -> bool {
    name.len() <= 40
        && name.starts_with('v')
        && name[1..]
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
}

impl Videos {
    pub fn status(&self, tools_dir: &Path) -> ToolsStatus {
        let tools = tools::find_all(tools_dir, &tools::tool_list(), true);
        let ready = tools
            .iter()
            .any(|tool| tool.id == "yt-dlp" && !tool.path.is_empty());
        ToolsStatus {
            tools,
            fetching: self
                .fetching
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .clone(),
            ready,
        }
    }

    /// Gets the tools this computer does not have, or (with `update`) the
    /// newest of each the app has its own copy of; an optional one only
    /// when it can be got. The first that fails stops it, with why.
    pub fn get_tools(
        &self,
        tools_dir: &Path,
        update: bool,
        fetch: &dyn tools::Fetch,
    ) -> Result<ToolsStatus, String> {
        if self.getting.swap(true, Ordering::SeqCst) {
            return Err("The video tools are being got already.".to_owned());
        }
        let computer = tools::this_computer();
        let result = (|| {
            for spec in tools::tool_list() {
                let state = tools::find(tools_dir, &spec, true);
                let offered = spec.builds.contains_key(&computer);
                let wanted = if update {
                    offered && state.from != "path"
                } else {
                    state.path.is_empty() && (offered || spec.needed)
                };
                if !wanted {
                    continue;
                }
                let got = tools::get_tool(fetch, tools_dir, &spec, &computer, &mut |at| {
                    *self.fetching.lock().unwrap_or_else(PoisonError::into_inner) = Some(at);
                });
                match got {
                    Ok(version) => crate::activity::info(
                        crate::activity::Area::Import,
                        format!("Got {} {version} into the video tools folder", spec.name),
                    ),
                    Err(error) if spec.needed => return Err(error),
                    Err(error) => crate::activity::warn(
                        crate::activity::Area::Import,
                        format!("Could not get {}: {error}", spec.name),
                    ),
                }
            }
            Ok(())
        })();
        *self.fetching.lock().unwrap_or_else(PoisonError::into_inner) = None;
        self.getting.store(false, Ordering::SeqCst);
        result.map(|()| self.status(tools_dir))
    }

    fn hold(&self) -> Result<Held<'_>, String> {
        if self.busy.swap(true, Ordering::SeqCst) {
            return Err("A video is being read already.".to_owned());
        }
        self.progress.stop.store(false, Ordering::SeqCst);
        self.progress.reset();
        Ok(Held(self))
    }

    /// Reads what an address holds.
    pub fn inspect(
        &self,
        programs: &Programs,
        limits: &SiteLimits,
        address: &str,
    ) -> Result<Inspected, String> {
        if !usable_address(address) {
            return Err("This is not a web address.".to_owned());
        }
        let _held = self.hold()?;
        self.progress.set_stage("Reading what the address holds");
        let ran = run::run(
            programs,
            &run::list_args(programs, limits, address),
            &self.progress,
        )?;
        if self.progress.stopped() {
            return Ok(Inspected {
                json: None,
                problem: Some(stopped()),
            });
        }
        if !ran.ok || ran.out.trim().is_empty() {
            return Ok(Inspected {
                json: None,
                problem: Some(run::explain(&ran.err)),
            });
        }
        Ok(Inspected {
            json: Some(ran.out.trim().to_owned()),
            problem: None,
        })
    }

    /// Downloads one video into a new folder of the staging folder.
    pub fn download(
        &self,
        programs: &Programs,
        limits: &SiteLimits,
        address: &str,
        staging: &Path,
    ) -> Result<DownloadOutcome, String> {
        if !usable_address(address) {
            return Err("This is not a web address.".to_owned());
        }
        let _held = self.hold()?;
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |duration| duration.as_millis());
        let staged = format!("v{stamp:x}-{}", self.staged.fetch_add(1, Ordering::Relaxed));
        let folder = staging.join(&staged);
        fs::create_dir_all(&folder)
            .map_err(|error| format!("Could not make a folder for the download: {error}"))?;
        let ran = run::run(
            programs,
            &run::download_args(programs, limits, address, &folder),
            &self.progress,
        )?;
        let files = run::downloaded(&folder);
        let info = files
            .info
            .as_ref()
            .and_then(|name| fs::read_to_string(folder.join(name)).ok())
            .filter(|text| text.len() <= run::MAX_ANSWER_BYTES);
        let problem = if self.progress.stopped() {
            Some(stopped())
        } else if !ran.ok {
            Some(run::explain(&ran.err))
        } else if files.video.is_none() && ran.out.contains("larger than max-filesize") {
            Some(Explained {
                trouble: Trouble::TooLarge,
                reason: "This video is larger than the site's rules file or your settings let a video be, so it was not kept.".to_owned(),
                said: String::new(),
            })
        } else if files.video.is_none() {
            Some(Explained {
                trouble: Trouble::NotPlayable,
                reason: "yt-dlp kept no MP4 of this video, so it was not kept.".to_owned(),
                said: String::new(),
            })
        } else {
            None
        };
        Ok(DownloadOutcome {
            staged,
            files,
            info,
            problem,
        })
    }

    pub fn progress(&self) -> Option<ProgressView> {
        self.busy
            .load(Ordering::SeqCst)
            .then(|| self.progress.view())
    }

    pub fn stop(&self) {
        self.progress.stop.store(true, Ordering::SeqCst);
    }
}

/// Frees the one yt-dlp at a time when dropped.
struct Held<'a>(&'a Videos);

impl Drop for Held<'_> {
    fn drop(&mut self) {
        self.0.busy.store(false, Ordering::SeqCst);
    }
}

fn stopped() -> Explained {
    Explained {
        trouble: Trouble::Stopped,
        reason: "Stopped.".to_owned(),
        said: String::new(),
    }
}

/// Throws away staged downloads no saved guide took.
pub fn discard(staging: &Path, names: &[String]) {
    for name in names.iter().filter(|name| usable_staged(name)) {
        let _ = fs::remove_dir_all(staging.join(name));
    }
}

pub mod commands {
    use std::sync::Arc;

    use tauri::State;

    use super::run::ProgressView;
    use super::{
        discard, programs, run::SiteLimits, tools::HttpFetch, tools_folder, DownloadOutcome,
        Inspected, ToolsStatus, Videos, STAGING_DIR,
    };
    use crate::commands::{blocking, desktop_only, LibraryState};

    pub type VideosState<'a> = State<'a, Arc<Videos>>;

    fn tools_dir(library: &LibraryState<'_>) -> std::path::PathBuf {
        tools_folder(library.settings().dir())
    }

    /// The video tools, found or not, with their versions and licences.
    #[tauri::command]
    pub async fn video_tools_status(
        library: LibraryState<'_>,
        videos: VideosState<'_>,
    ) -> Result<ToolsStatus, String> {
        desktop_only()?;
        let dir = tools_dir(&library);
        let videos = Arc::clone(&videos);
        blocking(move || Ok(videos.status(&dir))).await
    }

    /// "Get video tools" (`update` false) and "Update video tools" (true).
    #[tauri::command]
    pub async fn video_tools_get(
        library: LibraryState<'_>,
        videos: VideosState<'_>,
        update: bool,
    ) -> Result<ToolsStatus, String> {
        desktop_only()?;
        let dir = tools_dir(&library);
        let videos = Arc::clone(&videos);
        blocking(move || videos.get_tools(&dir, update, &HttpFetch)).await
    }

    /// Reads what a video address holds (a video, or a playlist's list).
    #[tauri::command]
    pub async fn video_inspect(
        library: LibraryState<'_>,
        videos: VideosState<'_>,
        address: String,
        limits: SiteLimits,
    ) -> Result<Inspected, String> {
        desktop_only()?;
        let programs = programs(&tools_dir(&library))?;
        let videos = Arc::clone(&videos);
        blocking(move || videos.inspect(&programs, &limits, &address)).await
    }

    /// Downloads one video, to wait until its guide is saved.
    #[tauri::command]
    pub async fn video_download(
        library: LibraryState<'_>,
        videos: VideosState<'_>,
        address: String,
        limits: SiteLimits,
    ) -> Result<DownloadOutcome, String> {
        desktop_only()?;
        let programs = programs(&tools_dir(&library))?;
        let staging = library.maps_folder().join(STAGING_DIR);
        let videos = Arc::clone(&videos);
        blocking(move || videos.download(&programs, &limits, &address, &staging)).await
    }

    /// How far the video in hand is; none when none is being read.
    #[tauri::command]
    pub fn video_progress(videos: VideosState<'_>) -> Option<ProgressView> {
        videos.progress()
    }

    /// Stops the video in hand.
    #[tauri::command]
    pub fn video_stop(videos: VideosState<'_>) {
        videos.stop();
    }

    /// Throws away downloads no saved guide took.
    #[tauri::command]
    pub async fn video_discard(
        library: LibraryState<'_>,
        staged: Vec<String>,
    ) -> Result<(), String> {
        desktop_only()?;
        let staging = library.maps_folder().join(STAGING_DIR);
        blocking(move || {
            discard(&staging, &staged);
            Ok(())
        })
        .await
    }
}

#[cfg(test)]
mod tests;
