//! The commands the web app may call (see `capabilities/main.json`, and
//! `capabilities/downloads/` for the commands of a build with downloads).
//!
//! They cover what a browser does differently from a desktop app: saving and
//! opening progress files through the system's dialogs, opening links in the
//! system browser, the maps library, and, in a build with the `downloads`
//! feature only, downloading map images. The web app reaches them through a
//! small bridge that it only uses when it runs inside this shell.

use std::{
    collections::BTreeMap,
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::Manager as _;
use tauri::{AppHandle, Runtime, State, Url, Webview};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder, FilePath};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::oneshot;

use crate::{
    activity::{self, ActivityLog, Area, RecentLog},
    downloads::Downloads,
    imports::{Imports, Navigated, PollResult},
    library::{
        FolderChoice, Library, Listing, PacksFolderChanged, PacksFolderChoice, SaveImport,
        SavedSource, SavedSourceEntry,
    },
    ownlists,
    packfile::{self, AppInfo, ExportOptions, Progress, Stop},
    removal::{ImagesCount, ImagesDeleted, PackDeleted},
    tiles::pyramid::Detail,
};
#[cfg(feature = "downloads")]
use crate::{
    settings::DownloadSettings,
    tiles::{
        manager::{JobEntry, PlanInfo, Snapshot},
        measure::{MeasureRequest, Measured},
        DownloadManager,
    },
};

/// Progress files larger than this are not an Atlas export.
const MAX_OPEN_BYTES: u64 = 64 << 20;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopInfo {
    /// The app's name, which a build may set (see apps/desktop/README.md).
    name: String,
    version: String,
    platform: &'static str,
    /// The build downloads map images and saves them from map pages (the
    /// `downloads` feature). Without it, those commands do not exist.
    downloads: bool,
    /// Folders can be chosen and shown in the file manager: the maps folder
    /// can be changed, pack folders added and the Maps dialog used. False
    /// on Android, which keeps its maps in the app's own storage.
    folders: bool,
    /// The Maps dialog is offered: the packs shown, opening, deleting and
    /// importing them. True in every build; without `folders` (Android) it
    /// has no folder choices and no file manager buttons.
    maps: bool,
    /// Progress can be exported to and imported from files through the
    /// system's save and open dialogs. On Android those give `content://`
    /// addresses, which are read and written through the fs plugin.
    progress_files: bool,
    /// Each game's progress is also kept as a file in the maps folder
    /// (`progress_file_sync`), with dated backups (`progress_file_backups`):
    /// shared by the apps that share the folder. True in every build of
    /// this shell, Android included, where the maps folder is in the app's
    /// own storage.
    progress_file: bool,
    /// Web pages can be opened in the import window, for importers. False on
    /// Android.
    imports: bool,
    /// Pack files are picked with the system's picker and copied into
    /// the app before they are imported (`packfile_pick_copy`,
    /// `packfile_copy_picked`), since the picker gives no path. True on
    /// Android; a desktop uses `packfile_pick`.
    copy_picked_files: bool,
    /// A person's own lists are kept in a file beside the game's folder in
    /// the maps folder (`own_lists_read`, `own_lists_write`). False on
    /// Android, whose maps folder is never backed up: there the web app
    /// keeps them in its own storage, with the found marks.
    own_list_files: bool,
    /// A person's own locations, types and areas are kept in a file beside
    /// the game's folder (`own_locations_read`, `own_locations_write`), as
    /// own lists are. False on Android, for the same reason.
    own_location_files: bool,
    /// Games can be made in the app, and maps and levels added to them, from
    /// a picture chosen with the system's dialog (`map_picture_pick`,
    /// `own_game_create`). False on Android.
    own_games: bool,
    /// The Sites folder of the person's site rules files can be used
    /// (`sites_list`, `sites_add`): in a build with downloads, on a desktop.
    sites: bool,
    /// The games shown under one title are kept in one file in the maps
    /// folder (`game_groups_read`, `game_groups_write`), shared by every
    /// Atlas app on the computer. False on Android, whose web app keeps
    /// them in its own storage.
    game_groups_file: bool,
    /// Settings has "Atlas in the background" (`background_state`,
    /// `background_set`): in the app without downloads, on Windows.
    background: bool,
    /// Settings has "Exit Atlas" in every case (`app_exit`): on Linux, where
    /// Game Mode on a Steam Deck gives the window no close button. On
    /// Windows the web app offers it only while Atlas keeps running when its
    /// window is closed (see `background`).
    exit: bool,
    /// Settings has "Start Atlas with a game in Steam": the line for a
    /// game's launch options, built from the AppImage Atlas runs from (see
    /// `linux.rs`). In the app without downloads on Linux only (the other
    /// apps do not take `--background`); absent elsewhere.
    #[cfg(target_os = "linux")]
    #[serde(skip_serializing_if = "Option::is_none")]
    steam_launch: Option<crate::linux::SteamLaunch>,
    /// Settings has "Atlas in Steam" (`steam_status`, `steam_set`,
    /// `steam_restart`): adding Atlas itself to Steam with its pictures, in
    /// the app without downloads on Windows and Linux.
    steam: bool,
    /// Whether this copy updates itself, and whether it looks at its start,
    /// or where its updates come from (see `updates`). On a desktop only;
    /// absent on Android.
    #[serde(skip_serializing_if = "Option::is_none")]
    updates: Option<crate::updates::UpdateWay>,
    /// "Keep on top": the small window that stays above other windows, and
    /// which of its parts this system has (see `companion`). On a desktop
    /// only; absent on Android.
    #[serde(skip_serializing_if = "Option::is_none")]
    companion: Option<crate::companion::CompanionOffer>,
}

/// Whether this platform has what `DesktopInfo::folders` and
/// `DesktopInfo::imports` need: a desktop's dialogs, file manager and
/// windows.
const DESKTOP_ONLY: bool = cfg!(desktop);

/// "Exit Atlas" is offered whatever the settings (see `DesktopInfo::exit`).
const EXIT_ALWAYS: bool = cfg!(target_os = "linux");

/// The answer of a desktop-only command on Android, whose web app does not
/// offer it.
pub(crate) const NOT_ON_THIS_DEVICE: &str = "This is not available on this device.";

pub(crate) fn desktop_only() -> Result<(), String> {
    if DESKTOP_ONLY {
        Ok(())
    } else {
        Err(NOT_ON_THIS_DEVICE.to_owned())
    }
}

#[tauri::command]
pub fn desktop_info<R: Runtime>(app: AppHandle<R>) -> DesktopInfo {
    DesktopInfo {
        name: app.package_info().name.clone(),
        version: app.package_info().version.to_string(),
        platform: std::env::consts::OS,
        downloads: Downloads::in_build(),
        folders: DESKTOP_ONLY,
        maps: true,
        progress_files: true,
        progress_file: true,
        imports: DESKTOP_ONLY,
        copy_picked_files: !DESKTOP_ONLY,
        own_list_files: DESKTOP_ONLY,
        own_location_files: DESKTOP_ONLY,
        own_games: DESKTOP_ONLY,
        sites: DESKTOP_ONLY && Downloads::in_build(),
        game_groups_file: DESKTOP_ONLY,
        background: crate::background::OFFERED,
        exit: EXIT_ALWAYS,
        #[cfg(target_os = "linux")]
        steam_launch: (!Downloads::in_build())
            .then(|| crate::linux::steam_launch(crate::linux::appimage_now().as_deref())),
        steam: crate::steam::OFFERED,
        updates: app.try_state::<crate::updates::Way>().map(|way| way.0),
        companion: crate::companion::offer(),
    }
}

/// An `http` or `https` URL to show in the system browser, or `None`.
pub fn external_url(url: &str) -> Option<Url> {
    let url = Url::parse(url).ok()?;
    (matches!(url.scheme(), "http" | "https") && url.host_str().is_some()).then_some(url)
}

/// Opens a web link in the system browser. Only `http` and `https`.
#[tauri::command]
pub fn open_external<R: Runtime>(app: AppHandle<R>, url: String) -> Result<(), String> {
    let url = external_url(&url).ok_or_else(|| "Only web links can be opened.".to_owned())?;
    open_in_browser(&app, &url)
}

pub fn open_in_browser<R: Runtime>(app: &AppHandle<R>, url: &Url) -> Result<(), String> {
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|error| format!("Could not open the link: {error}"))
}

/// A file dialog over the window of `webview`: on top of it, where the
/// platform has windows.
///
/// Commands take the webview that called them, not a `WebviewWindow`: the
/// main window holds a second webview while it shows an offline site (see
/// `offline/play.rs`), and a window with two webviews is no `WebviewWindow`.
pub(crate) fn file_dialog<R: Runtime>(webview: &Webview<R>, title: &str) -> FileDialogBuilder<R> {
    let dialog = webview.dialog().file();
    #[cfg(desktop)]
    let dialog = dialog.set_parent(&webview.window());
    dialog.set_title(title)
}

/// What the person chose in a file dialog: a path on a desktop, a
/// `content://` address on Android. `None` when the dialog was closed.
async fn chosen_file(
    pick: impl FnOnce(Box<dyn FnOnce(Option<FilePath>) + Send>),
) -> Option<FilePath> {
    #[cfg(windows)]
    if let Some(answer) = window_test_answer().await {
        return answer;
    }
    let (send, receive) = oneshot::channel();
    pick(Box::new(move |path| {
        let _ = send.send(path);
    }));
    receive.await.ok().flatten()
}

/// The answer the desktop window tests give a file or folder dialog on
/// Windows, where driving the system's own dialog from a test proved
/// unreliable on hosted runners (the Linux tests still answer the real GTK
/// dialogs). Only in a build made for those tests: `ATLAS_E2E_DIALOG_BUILD`
/// set when the app was compiled, which no release build sets; and only when
/// the test names its answer file in `ATLAS_E2E_DIALOG_ANSWER`. The test
/// writes the path chosen (an empty file closes the dialog) and the app
/// takes it, waiting up to 15 seconds for it. `None`: show the real dialog.
#[cfg(windows)]
async fn window_test_answer() -> Option<Option<FilePath>> {
    option_env!("ATLAS_E2E_DIALOG_BUILD")?;
    let file = PathBuf::from(std::env::var_os("ATLAS_E2E_DIALOG_ANSWER")?);
    for _ in 0..150 {
        if let Ok(text) = std::fs::read_to_string(&file) {
            let _ = std::fs::remove_file(&file);
            let answer = text.trim();
            return Some((!answer.is_empty()).then(|| FilePath::Path(PathBuf::from(answer))));
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    Some(None)
}

pub(crate) async fn chosen_path(
    pick: impl FnOnce(Box<dyn FnOnce(Option<FilePath>) + Send>),
) -> Result<Option<PathBuf>, String> {
    match chosen_file(pick).await {
        None => Ok(None),
        Some(path) => path
            .into_path()
            .map(Some)
            .map_err(|error| format!("That location cannot be used: {error}")),
    }
}

/// A file the system's dialog gave as an address rather than a path: a
/// `content://` address on Android. `None` for a path (or a `file:` URL),
/// which is used as on a desktop.
fn content_address(file: &FilePath) -> Option<&Url> {
    match file {
        FilePath::Url(url) if url.scheme() != "file" => Some(url),
        _ => None,
    }
}

/// Files behind `content://` addresses, opened through the fs plugin, which
/// asks Android for a file descriptor. Only the Android app has them.
#[cfg(target_os = "android")]
mod content {
    use std::fs::File;

    use tauri::{AppHandle, Manager as _, Runtime, Url};
    use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};

    pub fn open<R: Runtime>(app: &AppHandle<R>, url: &Url) -> std::io::Result<File> {
        let mut options = OpenOptions::new();
        options.read(true);
        app.fs().open(FilePath::Url(url.clone()), options)
    }

    /// Opens for writing from the start, dropping what was there ("wt").
    /// A file the save screen has just made is empty, so where a provider
    /// does not take "wt", plain "w" does the same.
    pub fn create<R: Runtime>(app: &AppHandle<R>, url: &Url) -> std::io::Result<File> {
        let mut options = OpenOptions::new();
        options.read(false).write(true).truncate(true).create(true);
        app.fs()
            .open(FilePath::Url(url.clone()), options.clone())
            .or_else(|_| {
                options.truncate(false);
                app.fs().open(FilePath::Url(url.clone()), options)
            })
    }

    /// The name the file has where it is, as the system shows it.
    pub fn name<R: Runtime>(app: &AppHandle<R>, url: &Url) -> Option<String> {
        app.path().file_name(url.as_str())
    }
}

#[cfg(not(target_os = "android"))]
mod content {
    use std::fs::File;

    use tauri::{AppHandle, Runtime, Url};

    fn unusable(url: &Url) -> std::io::Error {
        std::io::Error::other(format!("That location cannot be used: {url}"))
    }

    pub fn open<R: Runtime>(_app: &AppHandle<R>, url: &Url) -> std::io::Result<File> {
        Err(unusable(url))
    }

    pub fn create<R: Runtime>(_app: &AppHandle<R>, url: &Url) -> std::io::Result<File> {
        Err(unusable(url))
    }

    pub fn name<R: Runtime>(_app: &AppHandle<R>, _url: &Url) -> Option<String> {
        None
    }
}

/// A file name to suggest in the save dialog: the web app's name, kept to
/// safe characters.
#[cfg(test)]
fn safe_file_name(name: &str) -> String {
    safe_file_name_or(name, PROGRESS_FILE.fallback_name)
}

/// [`safe_file_name`], with `fallback` when nothing usable is left.
fn safe_file_name_or(name: &str, fallback: &str) -> String {
    let cleaned: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ' '))
        .collect();
    let cleaned = cleaned.trim().trim_start_matches('.');
    if cleaned.is_empty() {
        fallback.to_owned()
    } else {
        cleaned.to_owned()
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedFile {
    name: String,
}

/// What a text file the person saves or opens through the system's dialogs
/// is: the dialog's title, the file type and its extensions, and what to
/// call it in messages.
pub(crate) struct TextFileKind {
    pub(crate) save_title: &'static str,
    pub(crate) open_title: &'static str,
    pub(crate) filter: &'static str,
    pub(crate) extensions: &'static [&'static str],
    /// "an Atlas progress file", in "… is too large to be an Atlas progress file."
    pub(crate) what: &'static str,
    /// The name to suggest when the web app's is unusable.
    pub(crate) fallback_name: &'static str,
}

const PROGRESS_FILE: TextFileKind = TextFileKind {
    save_title: "Export progress",
    open_title: "Import progress",
    filter: "Atlas progress",
    extensions: &["json"],
    what: "an Atlas progress file",
    fallback_name: "atlas-progress.json",
};

/// A file of one of the person's own lists (see `ownLists.ts` in the schema
/// package): JSON, named `.atlaslist`.
const LIST_FILE: TextFileKind = TextFileKind {
    save_title: "Export a list",
    open_title: "Import a list",
    filter: "Atlas list",
    extensions: &["atlaslist", "json"],
    what: "an Atlas list",
    fallback_name: "atlas-list.atlaslist",
};

/// A table of a game's locations, types or lists, saved as a spreadsheet
/// (CSV) or as JSON, and a spreadsheet of locations to add.
const TABLE_FILE: TextFileKind = TextFileKind {
    save_title: "Export to a spreadsheet",
    open_title: "Add locations from a spreadsheet",
    filter: "Spreadsheet (CSV) or JSON",
    extensions: &["csv", "json", "txt"],
    what: "a spreadsheet",
    fallback_name: "atlas-locations.csv",
};

/// The report of the 3D trial in Settings: plain text, named `.txt`.
const TRIAL_REPORT_FILE: TextFileKind = TextFileKind {
    save_title: "Save the 3D trial report",
    open_title: "Open a 3D trial report",
    filter: "Text",
    extensions: &["txt"],
    what: "a 3D trial report",
    fallback_name: "atlas-3d-trial.txt",
};

/// Asks where to save a progress export and writes it there. `None` when
/// the person closes the dialog.
///
/// On Android the save screen gives a `content://` address, written through
/// the fs plugin.
#[tauri::command]
pub async fn save_text_file<R: Runtime>(
    app: AppHandle<R>,
    window: Webview<R>,
    suggested_name: String,
    contents: String,
) -> Result<Option<SavedFile>, String> {
    save_text(app, window, &PROGRESS_FILE, suggested_name, contents).await
}

/// Asks where to save the 3D trial's report and writes it there, as
/// [`save_text_file`] does for progress, as a text file.
#[tauri::command]
pub async fn trial_report_save<R: Runtime>(
    app: AppHandle<R>,
    window: Webview<R>,
    suggested_name: String,
    contents: String,
) -> Result<Option<SavedFile>, String> {
    save_text(app, window, &TRIAL_REPORT_FILE, suggested_name, contents).await
}

/// Asks where to save a table of a game (locations, types or lists, as
/// CSV or JSON) and writes it there, as [`save_text_file`] does for
/// progress.
#[tauri::command]
pub async fn table_file_save<R: Runtime>(
    app: AppHandle<R>,
    window: Webview<R>,
    suggested_name: String,
    contents: String,
) -> Result<Option<SavedFile>, String> {
    save_text(app, window, &TABLE_FILE, suggested_name, contents).await
}

/// Asks for a spreadsheet of locations to add and returns its text, as
/// [`open_text_file`] does for progress. The web app checks it.
#[tauri::command]
pub async fn table_file_open<R: Runtime>(
    app: AppHandle<R>,
    window: Webview<R>,
) -> Result<Option<OpenedFile>, String> {
    open_text(app, window, &TABLE_FILE).await
}

/// Asks where to save one of the person's own lists and writes it there,
/// as [`save_text_file`] does for progress.
#[tauri::command]
pub async fn list_file_save<R: Runtime>(
    app: AppHandle<R>,
    window: Webview<R>,
    suggested_name: String,
    contents: String,
) -> Result<Option<SavedFile>, String> {
    save_text(app, window, &LIST_FILE, suggested_name, contents).await
}

pub(crate) async fn save_text<R: Runtime>(
    app: AppHandle<R>,
    window: Webview<R>,
    kind: &TextFileKind,
    suggested_name: String,
    contents: String,
) -> Result<Option<SavedFile>, String> {
    let suggested = safe_file_name_or(&suggested_name, kind.fallback_name);
    let dialog = file_dialog(&window, kind.save_title)
        .set_file_name(suggested.clone())
        .add_filter(kind.filter, kind.extensions);
    let Some(file) = chosen_file(|done| dialog.save_file(done)).await else {
        return Ok(None);
    };
    if let Some(url) = content_address(&file) {
        let url = url.clone();
        return blocking(move || {
            let written = content::create(&app, &url)
                .and_then(|file| write_stream(file, contents.as_bytes()));
            let name = content::name(&app, &url).unwrap_or(suggested);
            written.map_err(|error| format!("Could not save {name}: {error}"))?;
            Ok(Some(SavedFile { name }))
        })
        .await;
    }
    let path = file
        .into_path()
        .map_err(|error| format!("That location cannot be used: {error}"))?;
    write_text(&path, &contents)?;
    Ok(Some(SavedFile {
        name: file_name(&path),
    }))
}

/// Writes all of `bytes` to a file opened for writing and makes sure they
/// reached it.
fn write_stream(mut file: impl std::io::Write, bytes: &[u8]) -> std::io::Result<()> {
    file.write_all(bytes)?;
    file.flush()
}

pub(crate) fn file_name(path: &std::path::Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn write_text(path: &std::path::Path, contents: &str) -> Result<(), String> {
    fs::write(path, contents)
        .map_err(|error| format!("Could not save {}: {error}", file_name(path)))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedFile {
    name: String,
    contents: String,
}

#[cfg(test)]
fn read_text(path: &std::path::Path) -> Result<OpenedFile, String> {
    read_text_as(path, PROGRESS_FILE.what)
}

/// [`read_text`] for a file that is `what` ("an Atlas list").
fn read_text_as(path: &std::path::Path, what: &str) -> Result<OpenedFile, String> {
    let name = file_name(path);
    let size = fs::metadata(path)
        .map_err(|error| format!("Could not open {name}: {error}"))?
        .len();
    if size > MAX_OPEN_BYTES {
        return Err(format!("{name} is too large to be {what}."));
    }
    let bytes = fs::read(path).map_err(|error| format!("Could not open {name}: {error}"))?;
    let contents = String::from_utf8(bytes)
        .map_err(|_| format!("{name} is not a text file, so it is not {what}."))?;
    Ok(OpenedFile { name, contents })
}

/// The text of a progress file read in order (a `content://` file on
/// Android), with the same limits as [`read_text`].
#[cfg(test)]
fn read_text_stream(name: String, file: impl std::io::Read) -> Result<OpenedFile, String> {
    read_text_stream_as(name, file, PROGRESS_FILE.what)
}

/// [`read_text_stream`] for a file that is `what`.
fn read_text_stream_as(
    name: String,
    file: impl std::io::Read,
    what: &str,
) -> Result<OpenedFile, String> {
    use std::io::Read as _;
    let mut bytes = Vec::new();
    file.take(MAX_OPEN_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Could not open {name}: {error}"))?;
    if bytes.len() as u64 > MAX_OPEN_BYTES {
        return Err(format!("{name} is too large to be {what}."));
    }
    let contents = String::from_utf8(bytes)
        .map_err(|_| format!("{name} is not a text file, so it is not {what}."))?;
    Ok(OpenedFile { name, contents })
}

/// Asks for a progress file to import and returns its text. `None` when the
/// person closes the dialog.
///
/// On Android the picker gives a `content://` address, read through the fs
/// plugin. It offers every file there, since a progress file in a cloud
/// drive or a chat app may not be marked as JSON; the web app checks what
/// is read.
#[tauri::command]
pub async fn open_text_file<R: Runtime>(
    app: AppHandle<R>,
    window: Webview<R>,
) -> Result<Option<OpenedFile>, String> {
    open_text(app, window, &PROGRESS_FILE).await
}

/// Asks for a file of one of the person's own lists and returns its text,
/// as [`open_text_file`] does for progress. The web app checks it.
#[tauri::command]
pub async fn list_file_open<R: Runtime>(
    app: AppHandle<R>,
    window: Webview<R>,
) -> Result<Option<OpenedFile>, String> {
    open_text(app, window, &LIST_FILE).await
}

async fn open_text<R: Runtime>(
    app: AppHandle<R>,
    window: Webview<R>,
    kind: &'static TextFileKind,
) -> Result<Option<OpenedFile>, String> {
    let dialog = file_dialog(&window, kind.open_title);
    #[cfg(desktop)]
    let dialog = dialog.add_filter(kind.filter, kind.extensions);
    let Some(file) = chosen_file(|done| dialog.pick_file(done)).await else {
        return Ok(None);
    };
    if let Some(url) = content_address(&file) {
        let url = url.clone();
        return blocking(move || {
            let name = content::name(&app, &url).unwrap_or_else(|| "The file".to_owned());
            let opened = content::open(&app, &url)
                .map_err(|error| format!("Could not open {name}: {error}"))?;
            read_text_stream_as(name, opened, kind.what).map(Some)
        })
        .await;
    }
    let path = file
        .into_path()
        .map_err(|error| format!("That location cannot be used: {error}"))?;
    read_text_as(&path, kind.what).map(Some)
}

// ---------------------------------------------------------------------------
// Own lists

/// A person's own lists of a game, from their file beside the game's folder
/// in the maps folder (see `ownlists`); `None` when there is none yet. Not
/// on Android, where the web app keeps them itself.
#[tauri::command]
pub async fn own_lists_read(
    library: LibraryState<'_>,
    game_id: String,
) -> Result<Option<String>, String> {
    desktop_only()?;
    let maps = library.maps_folder();
    blocking(move || ownlists::read(&maps, &game_id)).await
}

/// Writes a person's own lists of a game, whole and at once. With
/// `keep_copy` (a time), the file as it was is kept beside it first; the
/// name of that copy is returned.
#[tauri::command]
pub async fn own_lists_write(
    library: LibraryState<'_>,
    game_id: String,
    contents: String,
    keep_copy: Option<String>,
) -> Result<Option<String>, String> {
    desktop_only()?;
    let maps = library.maps_folder();
    blocking(move || {
        let kept = ownlists::write(&maps, &game_id, &contents, keep_copy.as_deref())?;
        if let Some(name) = &kept {
            activity::info(
                Area::Library,
                format!("Kept a copy of the lists of {game_id} as {name} before saving them"),
            );
        }
        kept_game_changed(&game_id);
        Ok(kept)
    })
    .await
}

/// Deletes a person's own lists of a game, when they ask for it as they
/// delete the game. Whether there were any.
#[tauri::command]
pub async fn own_lists_delete(library: LibraryState<'_>, game_id: String) -> Result<bool, String> {
    desktop_only()?;
    let maps = library.maps_folder();
    blocking(move || {
        let deleted = ownlists::delete(&maps, &game_id)?;
        if deleted {
            kept_game_changed(&game_id);
            activity::info(
                Area::Library,
                format!("Deleted the lists of {game_id}, as asked with the game"),
            );
        }
        Ok(deleted)
    })
    .await
}

/// Tells the keeper of packs that a game or the person's own things of it
/// changed (the app with downloads only; nothing otherwise).
pub(crate) fn kept_game_changed(id: &str) {
    #[cfg(feature = "downloads")]
    crate::keep::changed(id);
    #[cfg(not(feature = "downloads"))]
    let _ = id;
}

#[cfg(feature = "downloads")]
type Manager<'a> = State<'a, Arc<DownloadManager>>;

/// The download choices for a pack, with estimates.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn tiles_plan(manager: Manager<'_>, pack_id: String) -> Result<PlanInfo, String> {
    let manager = Arc::clone(&manager);
    // Looks at every tile on disk.
    tokio::task::spawn_blocking(move || manager.plan_info(&pack_id))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn tiles_start(
    manager: Manager<'_>,
    pack_id: String,
    detail: Detail,
) -> Result<Snapshot, String> {
    // A short job may end between two looks of the keeper of packs.
    crate::keep::changed(&pack_id);
    manager.start(&pack_id, detail)
}

#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn tiles_pause(manager: Manager<'_>, pack_id: String) -> Result<Snapshot, String> {
    manager.pause(&pack_id)
}

#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn tiles_resume(manager: Manager<'_>, pack_id: String) -> Result<Snapshot, String> {
    manager.resume(&pack_id)
}

#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn tiles_cancel(manager: Manager<'_>, pack_id: String) -> Result<(), String> {
    manager.cancel(&pack_id)
}

/// Which map images of one zoom exist around a start tile, for an importer
/// that sizes a map's picture by them (`ImportContext.pictureTiles`), or
/// what was learnt about them before. Only the app's own window may ask;
/// the capability grants it to no other window either. None when the
/// picture cannot be measured; the activity log says why.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn picture_tiles<R: Runtime>(
    window: Webview<R>,
    manager: Manager<'_>,
    request: MeasureRequest,
) -> Result<Option<Measured>, String> {
    if window.label() != crate::MAIN_WINDOW {
        return Err("Only the app's own window can measure a map picture.".to_owned());
    }
    let manager = Arc::clone(&manager);
    Ok(manager.measure_picture(&request).await)
}

/// Stops a measurement of a map picture, when an import is cancelled.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn picture_cancel<R: Runtime>(
    window: Webview<R>,
    manager: Manager<'_>,
) -> Result<(), String> {
    if window.label() != crate::MAIN_WINDOW {
        return Err("Only the app's own window can stop measuring a map picture.".to_owned());
    }
    manager.cancel_measuring();
    Ok(())
}

/// Reads one address for an importer that reads pages by fetching them
/// (see `pagefetch.rs`). With `conditions` ("Check for changes"), the
/// site's `ETag` and `Last-Modified` of the last answer are sent back, and
/// a page that has not changed is answered 304, with no text. Only the
/// app's own window may ask.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn import_fetch<R: Runtime>(
    window: Webview<R>,
    url: String,
    conditions: Option<crate::pagefetch::Conditions>,
) -> Result<crate::pagefetch::FetchedPage, String> {
    if window.label() != crate::MAIN_WINDOW {
        return Err("Only the app's own window can read pages.".to_owned());
    }
    crate::keep::reading();
    let page = crate::pagefetch::fetch_page_if(&url, &conditions.unwrap_or_default()).await?;
    if page.cut {
        activity::warn(
            Area::Import,
            format!(
                "The answer from {} was longer than {} MiB and was cut off there: a list read from it may be short",
                page_address(&url),
                crate::pagefetch::MAX_FETCHED_BYTES >> 20
            ),
        );
    }
    Ok(page)
}

/// Where whole pictures of maps and their cuts wait for their import (see
/// `picturecuts.rs`): a hidden folder of the maps folder.
#[cfg(feature = "downloads")]
fn picture_cuts(library: &Library) -> std::path::PathBuf {
    library.maps_folder().join(crate::picturecuts::CUTS_DIR)
}

/// Fetches one whole picture of a map for an importer, as the app (see
/// `picturecuts.rs`); the web app has followed the site's rules and
/// `robots.txt` first. Only the app's own window may ask.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn import_fetch_picture<R: Runtime>(
    window: Webview<R>,
    library: LibraryState<'_>,
    url: String,
) -> Result<crate::picturecuts::FetchedPicture, String> {
    if window.label() != crate::MAIN_WINDOW {
        return Err("Only the app's own window can read pages.".to_owned());
    }
    crate::keep::reading();
    let cuts = picture_cuts(&library);
    crate::picturecuts::fetch_picture(&url, &cuts).await
}

/// Cuts a picture `import_fetch_picture` kept into map images, as "New
/// game" does. Not on Android, which has no cutter.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn import_cut_picture<R: Runtime>(
    window: Webview<R>,
    library: LibraryState<'_>,
    picture: String,
) -> Result<crate::picturecuts::PictureCut, String> {
    if window.label() != crate::MAIN_WINDOW {
        return Err("Only the app's own window can read pages.".to_owned());
    }
    #[cfg(target_os = "android")]
    {
        let _ = (library, picture);
        Err(NOT_ON_THIS_DEVICE.to_owned())
    }
    #[cfg(not(target_os = "android"))]
    {
        let cuts = picture_cuts(&library);
        tauri::async_runtime::spawn_blocking(move || {
            crate::picturecuts::cut_picture(&cuts, &picture)
        })
        .await
        .map_err(|error| error.to_string())
    }
}

/// Throws away pictures and cuts no saved import named.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn import_discard_pictures<R: Runtime>(
    window: Webview<R>,
    library: LibraryState<'_>,
    pictures: Vec<String>,
) -> Result<(), String> {
    if window.label() != crate::MAIN_WINDOW {
        return Err("Only the app's own window can read pages.".to_owned());
    }
    let cuts = picture_cuts(&library);
    tauri::async_runtime::spawn_blocking(move || crate::picturecuts::discard(&cuts, &pictures))
        .await
        .map_err(|error| error.to_string())
}

/// Where 3D models of maps and their builds wait for their import (see
/// `scenebuilds.rs`): a hidden folder of the maps folder.
#[cfg(feature = "downloads")]
fn scene_builds(library: &Library) -> std::path::PathBuf {
    library.maps_folder().join(crate::scenebuilds::BUILDS_DIR)
}

/// Fetches a map's 3D model, or one of its pieces (`field`, added after
/// the pieces kept in `build`), for an importer, as the app (see
/// `scenebuilds.rs`); the web app has followed the site's rules and
/// `robots.txt` first. Only the app's own window may ask.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn import_fetch_model<R: Runtime>(
    window: Webview<R>,
    library: LibraryState<'_>,
    url: String,
    build: Option<String>,
    field: Option<String>,
) -> Result<crate::scenebuilds::FetchedModel, String> {
    if window.label() != crate::MAIN_WINDOW {
        return Err("Only the app's own window can read pages.".to_owned());
    }
    crate::keep::reading();
    let builds = scene_builds(&library);
    crate::scenebuilds::fetch_model_part(&url, &builds, build.as_deref(), field.as_deref()).await
}

/// Builds a model `import_fetch_model` kept with Atlas's 3D builder. Not on
/// Android, which has no builder.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn import_build_scene<R: Runtime>(
    window: Webview<R>,
    library: LibraryState<'_>,
    build: String,
    request: crate::scenebuilds::BuildRequest,
) -> Result<crate::scenebuilds::SceneBuilt, String> {
    if window.label() != crate::MAIN_WINDOW {
        return Err("Only the app's own window can read pages.".to_owned());
    }
    #[cfg(target_os = "android")]
    {
        let _ = (library, build, request);
        Err(NOT_ON_THIS_DEVICE.to_owned())
    }
    #[cfg(not(target_os = "android"))]
    {
        let builds = scene_builds(&library);
        crate::keep::reading();
        tauri::async_runtime::spawn_blocking(move || {
            crate::scenebuilds::build_scene(&builds, &build, &request)
        })
        .await
        .map_err(|error| error.to_string())
    }
}

/// Makes a build of the original model a game keeps for its map `folder`
/// (see `scenebuilds::reuse_kept_model`), for "Build again from saved
/// pages": its name, for `import_build_scene`, or none when the game keeps
/// no model for that map. Nothing is fetched.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn import_reuse_model<R: Runtime>(
    window: Webview<R>,
    library: LibraryState<'_>,
    pack_id: String,
    folder: String,
) -> Result<Option<String>, String> {
    if window.label() != crate::MAIN_WINDOW {
        return Err("Only the app's own window can read pages.".to_owned());
    }
    let Some(pack) = library.pack_folder(&pack_id) else {
        return Ok(None);
    };
    let builds = scene_builds(&library);
    tauri::async_runtime::spawn_blocking(move || {
        crate::scenebuilds::reuse_kept_model(&builds, &pack, &folder)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Throws away models and builds no saved import named.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn import_discard_scenes<R: Runtime>(
    window: Webview<R>,
    library: LibraryState<'_>,
    builds: Vec<String>,
) -> Result<(), String> {
    if window.label() != crate::MAIN_WINDOW {
        return Err("Only the app's own window can read pages.".to_owned());
    }
    let folder = scene_builds(&library);
    tauri::async_runtime::spawn_blocking(move || crate::scenebuilds::discard(&folder, &builds))
        .await
        .map_err(|error| error.to_string())
}

#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn tiles_snapshot(
    manager: Manager<'_>,
    pack_id: String,
) -> Result<Option<Snapshot>, String> {
    Ok(manager.snapshot(&pack_id))
}

// ---------------------------------------------------------------------------
// "Download location photos" (see `tiles::manager::photos`)

/// How many pictures a pack lists to be fetched later, and its photo job.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn photos_plan(
    manager: Manager<'_>,
    pack_id: String,
) -> Result<crate::tiles::manager::photos::PhotoPlan, String> {
    let manager = Arc::clone(&manager);
    // Looks at every picture's file.
    tokio::task::spawn_blocking(move || manager.photos_plan(&pack_id))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn photos_start(manager: Manager<'_>, pack_id: String) -> Result<Snapshot, String> {
    crate::keep::changed(&pack_id);
    manager.start_photos(&pack_id)
}

/// The pace of each site's pictures, by host, as the site rules files in
/// force set it (`pictures.pauseMs`, `pictures.concurrency`): photo jobs
/// that start afterwards go at it.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn photos_set_paces(
    manager: Manager<'_>,
    paces: std::collections::HashMap<String, crate::tiles::manager::PicturePace>,
) -> Result<(), String> {
    if paces.len() > 10_000 {
        return Err("Too many sites.".to_owned());
    }
    manager.set_picture_paces(paces);
    Ok(())
}

/// "Get this map's icons": the pictures of the pack's types not here yet,
/// as a photo job of their own.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn photos_start_types(manager: Manager<'_>, pack_id: String) -> Result<Snapshot, String> {
    crate::keep::changed(&pack_id);
    manager.start_type_pictures(&pack_id)
}

/// "Try these again": the pictures at these addresses (those a photo job
/// could not keep), asked for once more each, as a photo job of their own.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn photos_retry(
    manager: Manager<'_>,
    pack_id: String,
    addresses: Vec<String>,
) -> Result<Snapshot, String> {
    if addresses.is_empty() || addresses.len() > 10_000 {
        return Err("No pictures to try again.".to_owned());
    }
    crate::keep::changed(&pack_id);
    let manager = Arc::clone(&manager);
    tokio::task::spawn_blocking(move || manager.start_photos_only(&pack_id, &addresses))
        .await
        .map_err(|error| error.to_string())?
}

/// "Download again at full size": the photos kept smaller before, asked
/// for once more each, with those not here yet.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn photos_start_again(manager: Manager<'_>, pack_id: String) -> Result<Snapshot, String> {
    crate::keep::changed(&pack_id);
    let manager = Arc::clone(&manager);
    // Looks at every photo's file.
    tokio::task::spawn_blocking(move || manager.start_photos_again(&pack_id))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn photos_pause(manager: Manager<'_>, pack_id: String) -> Result<Snapshot, String> {
    manager.pause(&crate::tiles::manager::photos::photos_key(&pack_id))
}

#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn photos_resume(manager: Manager<'_>, pack_id: String) -> Result<Snapshot, String> {
    manager.resume(&crate::tiles::manager::photos::photos_key(&pack_id))
}

#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn photos_cancel(manager: Manager<'_>, pack_id: String) -> Result<(), String> {
    manager.cancel(&crate::tiles::manager::photos::photos_key(&pack_id))
}

#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn photos_snapshot(
    manager: Manager<'_>,
    pack_id: String,
) -> Result<Option<Snapshot>, String> {
    Ok(manager.photos_snapshot(&pack_id))
}

// ---------------------------------------------------------------------------
// The Downloads panel: every job of this app, and the order of the queue

/// Every map image and photo job of this session, the one downloading
/// first, then the queue in order, then paused ones, then those over.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn downloads_jobs(manager: Manager<'_>) -> Result<Vec<JobEntry>, String> {
    Ok(manager.jobs())
}

/// Moves a job waiting its turn one place earlier or later in the queue.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn downloads_move(
    manager: Manager<'_>,
    key: String,
    earlier: bool,
) -> Result<(), String> {
    manager.move_job(&key, earlier)
}

// ---------------------------------------------------------------------------
// Download settings

#[cfg(feature = "downloads")]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadSettingsInfo {
    settings: DownloadSettings,
    /// Lowest and highest allowed value of each setting.
    bounds: DownloadBounds,
}

#[cfg(feature = "downloads")]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadBounds {
    parallel: (u32, u32),
    pause_ms: (u32, u32),
    requests_per_minute: (u32, u32),
    kilobytes_per_second: (u32, u32),
}

pub(crate) type LibraryState<'a> = State<'a, Arc<Library>>;

#[cfg(feature = "downloads")]
fn settings_info(settings: DownloadSettings) -> DownloadSettingsInfo {
    DownloadSettingsInfo {
        settings,
        bounds: DownloadBounds {
            parallel: DownloadSettings::PARALLEL,
            pause_ms: DownloadSettings::PAUSE_MS,
            requests_per_minute: DownloadSettings::REQUESTS_PER_MINUTE,
            kilobytes_per_second: DownloadSettings::KILOBYTES_PER_SECOND,
        },
    }
}

#[cfg(feature = "downloads")]
#[tauri::command]
pub fn download_settings_get(library: LibraryState<'_>) -> DownloadSettingsInfo {
    settings_info(library.settings().read().downloads)
}

/// Saves the download settings for every Atlas app and applies them at once.
#[cfg(feature = "downloads")]
#[tauri::command]
pub fn download_settings_set(
    library: LibraryState<'_>,
    manager: Manager<'_>,
    settings: DownloadSettings,
) -> Result<DownloadSettingsInfo, String> {
    let settings = settings.validate()?;
    library
        .settings()
        .update(|shared| shared.downloads = settings)?;
    manager.set_download_settings(&settings);
    Ok(settings_info(settings))
}

// ---------------------------------------------------------------------------
// The maps library

/// This app's downloads, as the library sees them; none in a build without
/// downloads.
type DownloadsState<'a> = State<'a, Downloads>;

pub(crate) async fn blocking<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(task)
        .await
        .map_err(|error| error.to_string())?
}

/// Asks for a folder. Android has no folder dialog.
#[cfg(desktop)]
async fn pick_folder<R: Runtime>(
    window: &Webview<R>,
    title: &str,
) -> Result<Option<PathBuf>, String> {
    let mut dialog = file_dialog(window, title);
    // Start in the home folder rather than a list of recent files.
    if let Ok(home) = window.path().home_dir() {
        dialog = dialog.set_directory(home);
    }
    chosen_path(|done| dialog.pick_folder(done)).await
}

#[cfg(mobile)]
#[allow(clippy::unused_async)]
async fn pick_folder<R: Runtime>(
    _window: &Webview<R>,
    _title: &str,
) -> Result<Option<PathBuf>, String> {
    Err(NOT_ON_THIS_DEVICE.to_owned())
}

/// Asks for a folder, starting in `start` when given (saves and game
/// folders). Android has no folder dialog.
#[cfg(desktop)]
pub(crate) async fn pick_folder_at<R: Runtime>(
    window: &Webview<R>,
    title: &str,
    start: Option<PathBuf>,
) -> Result<Option<PathBuf>, String> {
    let mut dialog = file_dialog(window, title);
    if let Some(start) = start {
        dialog = dialog.set_directory(start);
    }
    chosen_path(|done| dialog.pick_folder(done)).await
}

#[cfg(mobile)]
#[allow(clippy::unused_async)]
pub(crate) async fn pick_folder_at<R: Runtime>(
    _window: &Webview<R>,
    _title: &str,
    _start: Option<PathBuf>,
) -> Result<Option<PathBuf>, String> {
    Err(NOT_ON_THIS_DEVICE.to_owned())
}

/// Lists every pack the app can show, after looking at every folder again.
#[tauri::command]
pub async fn library_list(library: LibraryState<'_>) -> Result<Listing, String> {
    let library = Arc::clone(&library);
    blocking(move || Ok(library.scan())).await
}

/// Asks for a pack folder and remembers it. The pack id, or `None` when the
/// dialog was closed.
#[tauri::command]
pub async fn library_open_pack<R: Runtime>(
    window: Webview<R>,
    library: LibraryState<'_>,
) -> Result<Option<String>, String> {
    let Some(path) = pick_folder(&window, "Open a map pack").await? else {
        return Ok(None);
    };
    let library = Arc::clone(&library);
    blocking(move || library.add_pack_location(&path).map(Some)).await
}

/// Asks for a folder of map packs and remembers it. The number of packs in
/// it, or `None` when the dialog was closed.
#[tauri::command]
pub async fn library_add_folder<R: Runtime>(
    window: Webview<R>,
    library: LibraryState<'_>,
) -> Result<Option<usize>, String> {
    let Some(path) = pick_folder(&window, "Add a folder of map packs").await? else {
        return Ok(None);
    };
    let library = Arc::clone(&library);
    blocking(move || library.add_folder_location(&path).map(Some)).await
}

/// Forgets a remembered location. Its files are left alone.
#[tauri::command]
pub fn library_remove_location(library: LibraryState<'_>, path: String) -> Result<(), String> {
    library.remove_location(&path)
}

/// Asks for a new maps folder. It is used only after
/// `library_apply_maps_folder`.
#[tauri::command]
pub async fn library_choose_maps_folder<R: Runtime>(
    window: Webview<R>,
    library: LibraryState<'_>,
) -> Result<Option<FolderChoice>, String> {
    let Some(path) = pick_folder(&window, "Choose where maps are saved").await? else {
        return Ok(None);
    };
    let library = Arc::clone(&library);
    blocking(move || library.propose_maps_folder(&path).map(Some)).await
}

/// Uses the chosen maps folder from now on, moving the maps there or not.
#[tauri::command]
pub async fn library_apply_maps_folder(
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
    move_packs: bool,
) -> Result<Vec<String>, String> {
    let busy = downloads.active_packs();
    let library = Arc::clone(&library);
    let applied = blocking(move || library.apply_maps_folder(move_packs, &busy)).await;
    // The games to keep packs of are in another folder now.
    #[cfg(feature = "downloads")]
    crate::keep::changed_all();
    applied
}

/// Asks for a new packs folder, starting at the one in use, and says what
/// changing to it would do. It is used only after
/// `library_apply_packs_folder`. Desktop only: Android keeps its packs in
/// the app's own storage.
#[tauri::command]
pub async fn library_choose_packs_folder<R: Runtime>(
    window: Webview<R>,
    library: LibraryState<'_>,
) -> Result<Option<PacksFolderChoice>, String> {
    desktop_only()?;
    let start = library
        .packs_folder()
        .ancestors()
        .find(|folder| folder.is_dir())
        .map(std::path::Path::to_path_buf);
    let Some(path) = pick_folder_at(&window, "Choose the packs folder", start).await? else {
        return Ok(None);
    };
    let library = Arc::clone(&library);
    blocking(move || library.propose_packs_folder(&path).map(Some)).await
}

/// "Use the default folder": what changing back to the default packs
/// folder would do. It is used only after `library_apply_packs_folder`.
#[tauri::command]
pub async fn library_default_packs_folder(
    library: LibraryState<'_>,
) -> Result<PacksFolderChoice, String> {
    desktop_only()?;
    let library = Arc::clone(&library);
    blocking(move || library.propose_default_packs_folder()).await
}

/// Uses the chosen packs folder from now on, moving the pack files there
/// or leaving them where they are. Not while a pack file is written,
/// added or imported; the keeper of packs, in the app with downloads,
/// stops its run first and follows the new folder after.
#[tauri::command]
pub async fn library_apply_packs_folder(
    library: LibraryState<'_>,
    store: crate::madepack::commands::StoreState<'_>,
    jobs: PackFileJobsState<'_>,
    move_files: bool,
) -> Result<PacksFolderChanged, String> {
    desktop_only()?;
    let turn = jobs.begin("move", "", "")?;
    let old = library.packs_folder();
    #[cfg(feature = "downloads")]
    crate::keep::packs_folder_changing();
    let (library, store) = (Arc::clone(&library), Arc::clone(&store));
    let changed = blocking(move || {
        let _turn = turn;
        let changed = library.apply_packs_folder(move_files)?;
        match store.follow_moves(&changed.moves) {
            Ok(0) => {}
            Ok(followed) => activity::info(
                Area::Library,
                format!("Updated {followed} pack files this computer wrote that moved"),
            ),
            Err(error) => activity::warn(Area::Library, error),
        }
        Ok(changed)
    })
    .await;
    #[cfg(feature = "downloads")]
    if changed.is_ok() {
        crate::keep::packs_folder_changed(&old);
    }
    #[cfg(not(feature = "downloads"))]
    let _ = old;
    changed
}

/// What to show in the system's file manager.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum RevealTarget {
    MapsFolder,
    /// The folder of pack files read where they lie.
    PacksFolder,
    Pack {
        id: String,
    },
    Location {
        path: String,
    },
    /// The activity log's folder.
    LogFolder,
}

/// Opens the maps folder, the packs folder, a pack's folder (the folder
/// that holds a pack file) or a remembered location in the system's file
/// manager. Only those: the web app cannot name another path.
#[tauri::command]
pub fn library_reveal<R: Runtime>(
    app: AppHandle<R>,
    library: LibraryState<'_>,
    target: RevealTarget,
) -> Result<(), String> {
    desktop_only()?;
    let path = match target {
        RevealTarget::MapsFolder => {
            let folder = library.maps_folder();
            fs::create_dir_all(&folder)
                .map_err(|error| format!("Cannot create the maps folder: {error}"))?;
            folder
        }
        RevealTarget::PacksFolder => library.ensure_packs_folder()?,
        // A pack read from a pack file: the folder that holds the file.
        RevealTarget::Pack { id } => library
            .pack_folder(&id)
            .or_else(|| {
                library
                    .pack_file(&id)
                    .and_then(|file| file.parent().map(std::path::Path::to_path_buf))
            })
            .ok_or_else(|| "That pack has no folder.".to_owned())?,
        RevealTarget::Location { path } => library
            .known_location(&path)
            .ok_or_else(|| "That location is not remembered.".to_owned())?,
        RevealTarget::LogFolder => {
            let folder = ActivityLog::global()
                .dir()
                .map(std::path::Path::to_path_buf)
                .ok_or_else(|| "This app keeps no activity log.".to_owned())?;
            fs::create_dir_all(&folder)
                .map_err(|error| format!("Cannot create the log folder: {error}"))?;
            folder
        }
    };
    if !path.is_dir() {
        return Err("That folder cannot be found.".to_owned());
    }
    app.opener()
        .open_path(path.display().to_string(), None::<&str>)
        .map_err(|error| format!("Could not open the folder: {error}"))
}

/// How long a download may take to stop before a delete gives up.
const STOP_TIMEOUT: Duration = Duration::from_secs(60);

/// Stops a pack's download, if one is running or paused, and waits until it
/// has let go of the pack's files.
async fn stop_download(downloads: &Downloads, id: &str) -> Result<(), String> {
    if downloads.stop_and_wait(id, STOP_TIMEOUT).await {
        Ok(())
    } else {
        Err("The download of this map did not stop in time, so nothing was deleted. Try again in a moment.".to_owned())
    }
}

fn listed(library: &Library, id: &str) -> Result<(), String> {
    if library.is_listed(id) {
        Ok(())
    } else {
        Err("That map is not in the list any more. Refresh the list and try again.".to_owned())
    }
}

/// Deletes a pack, with its map images, from the maps folder. A download of
/// it is stopped first, and everything kept about its downloads is
/// forgotten. Only packs in the maps folder that do not come with the app.
#[tauri::command]
pub async fn library_delete_pack(
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
    id: String,
) -> Result<PackDeleted, String> {
    delete_pack(Arc::clone(&library), downloads.inner().clone(), id).await
}

async fn delete_pack(
    library: Arc<Library>,
    downloads: Downloads,
    id: String,
) -> Result<PackDeleted, String> {
    listed(&library, &id)?;
    {
        // The same checks as deleting, before any download is stopped.
        let library = Arc::clone(&library);
        let id = id.clone();
        blocking(move || library.check_deletable(&id)).await?;
    }
    stop_download(&downloads, &id).await?;
    let deleted = {
        let id = id.clone();
        blocking(move || library.delete_pack(&id)).await
    };
    let deleted = match deleted {
        Ok(deleted) => deleted,
        Err(error) => {
            activity::warn(
                Area::Library,
                format!("Could not delete the map {}: {error}", short(&id)),
            );
            return Err(error);
        }
    };
    downloads.forget(&id);
    activity::info(
        Area::Library,
        if deleted.complete {
            format!("Deleted the map {} from the maps folder", short(&id))
        } else {
            format!(
                "Deleted the map {} from the maps folder; some files were in use and are removed at the next start",
                short(&id)
            )
        },
    );
    Ok(deleted)
}

/// The folder maps, wikis and guides in the maps folder that a reader no
/// longer uses (see `oldfolders.rs`), without their sizes. Refused in an
/// app that is not a reader.
#[tauri::command]
pub async fn library_old_folders(
    library: LibraryState<'_>,
) -> Result<crate::oldfolders::OldFolders, String> {
    crate::oldfolders::check_reader()?;
    let library = Arc::clone(&library);
    blocking(move || Ok(crate::oldfolders::list(&library))).await
}

/// How much room one folder of the maps folder takes, by its name in the
/// list of old folders: counted off the async runtime, within a limit of
/// files and of time.
#[tauri::command]
pub async fn library_old_folder_size(
    library: LibraryState<'_>,
    folder: String,
) -> Result<crate::oldfolders::FolderSize, String> {
    crate::oldfolders::check_reader()?;
    let library = Arc::clone(&library);
    blocking(move || crate::oldfolders::size_of(&library, &folder)).await
}

/// Bytes this user may still write on the drive of the maps folder, where
/// added games are written: none when the folder is missing or the system
/// cannot tell. Shown before games are added one after another, beside the
/// space they need.
#[tauri::command]
pub async fn library_free_space(library: LibraryState<'_>) -> Result<Option<u64>, String> {
    let folder = library.maps_folder();
    blocking(move || {
        // A folder not made yet is on the drive of the nearest folder that is.
        let existing = folder.ancestors().find(|path| path.is_dir());
        Ok(existing.and_then(packfile::space::available))
    })
    .await
}

/// What removing old folders came to, and the packs listed after it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OldFoldersRemoved {
    removed: Vec<crate::oldfolders::OldFolderRemoved>,
    listing: Listing,
}

/// Removes old folders the person confirmed, each with the delete of a
/// pack folder, then lists the packs again: a game whose folder went and
/// whose pack file is there is then shown from the pack file.
#[tauri::command]
pub async fn library_remove_old_folders(
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
    folders: Vec<crate::oldfolders::OldFolderRef>,
) -> Result<OldFoldersRemoved, String> {
    crate::oldfolders::check_reader()?;
    if folders.is_empty() || folders.len() > 10_000 {
        return Err("Choose the folders to remove.".to_owned());
    }
    let library = Arc::clone(&library);
    let downloads = downloads.inner().clone();
    blocking(move || {
        let removed = crate::oldfolders::remove(&library, &folders, &|id| downloads.is_active(id));
        for done in removed.iter().filter(|done| done.removed) {
            downloads.forget(&done.id);
        }
        Ok(OldFoldersRemoved {
            removed,
            listing: library.scan(),
        })
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImagesInfo {
    /// Downloaded map images and their bytes.
    #[serde(flatten)]
    count: ImagesCount,
    /// A download of the pack is running or paused.
    downloading: bool,
}

/// How many map images were downloaded for a pack, to say what a delete
/// would remove. A pack without map images to download has none.
#[tauri::command]
pub async fn library_images_info(
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
    id: String,
) -> Result<ImagesInfo, String> {
    images_info(Arc::clone(&library), downloads.inner().clone(), id).await
}

async fn images_info(
    library: Arc<Library>,
    downloads: Downloads,
    id: String,
) -> Result<ImagesInfo, String> {
    listed(&library, &id)?;
    let downloading = downloads.is_active(&id);
    let Ok(location) = downloads.images_location(&id) else {
        return Ok(ImagesInfo {
            count: ImagesCount::default(),
            downloading,
        });
    };
    let count = blocking(move || Ok(library.count_images(&id, &location))).await?;
    Ok(ImagesInfo { count, downloading })
}

/// Deletes the map images downloaded for a pack and their bookkeeping, and
/// keeps the pack. A download of it is stopped first.
#[tauri::command]
pub async fn library_delete_images(
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
    id: String,
) -> Result<ImagesDeleted, String> {
    delete_images(Arc::clone(&library), downloads.inner().clone(), id).await
}

async fn delete_images(
    library: Arc<Library>,
    downloads: Downloads,
    id: String,
) -> Result<ImagesDeleted, String> {
    listed(&library, &id)?;
    let location = downloads
        .images_location(&id)
        .map_err(|_| "This map has no map images to delete.".to_owned())?;
    stop_download(&downloads, &id).await?;
    let deleted = {
        let id = id.clone();
        blocking(move || library.delete_images(&id, &location)).await
    };
    let deleted = match deleted {
        Ok(deleted) => deleted,
        Err(error) => {
            activity::warn(
                Area::Library,
                format!(
                    "Could not delete the downloaded map images of {}: {error}",
                    short(&id)
                ),
            );
            return Err(error);
        }
    };
    downloads.forget(&id);
    #[cfg(feature = "downloads")]
    crate::keep::changed(&id);
    activity::info(
        Area::Library,
        format!(
            "Deleted the downloaded map images of {}: {} images, {} bytes; {} left because they were in use",
            short(&id),
            deleted.files,
            deleted.bytes,
            deleted.left
        ),
    );
    Ok(deleted)
}

/// Page data an importer stored with a pack.
#[tauri::command]
pub async fn library_import_sources(
    library: LibraryState<'_>,
    pack_id: String,
    importer_id: String,
) -> Result<Vec<SavedSource>, String> {
    let library = Arc::clone(&library);
    blocking(move || library.saved_sources(&pack_id, &importer_id)).await
}

/// The pages an importer stored with a pack, without their data.
#[tauri::command]
pub async fn library_import_source_list(
    library: LibraryState<'_>,
    pack_id: String,
    importer_id: String,
) -> Result<Vec<SavedSourceEntry>, String> {
    let library = Arc::clone(&library);
    blocking(move || library.saved_source_list(&pack_id, &importer_id)).await
}

/// The data of one page an importer stored with a pack, by its key.
#[tauri::command]
pub async fn library_import_source(
    library: LibraryState<'_>,
    pack_id: String,
    importer_id: String,
    key: String,
) -> Result<Option<SavedSource>, String> {
    let library = Arc::clone(&library);
    blocking(move || library.saved_source(&pack_id, &importer_id, &key)).await
}

/// Writes an imported pack and lists the packs again.
#[tauri::command]
pub async fn library_save_import(
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
    request: SaveImport,
) -> Result<Listing, String> {
    // Map images of the game downloading give way to the write, as its
    // pictures do: they stop, and go on after it from the images saved.
    let pack_id = request.pack_id.clone();
    let Some(images_again) = downloads
        .stop_images_for_write(&pack_id, STOP_TIMEOUT)
        .await
    else {
        return Err(format!(
            "{} its map images are downloading and did not stop in time. The page is read again later.",
            crate::library::GAME_BUSY_START
        ));
    };
    // The pictures of pages added before may still be coming in: that
    // download stops for the write and starts again after it, when it also
    // fetches the pictures these files list.
    let Some(photos_again) = downloads.stop_photos_and_wait(&pack_id, STOP_TIMEOUT).await else {
        if let Some(gave) = images_again {
            downloads.start_images_again(&pack_id, gave);
        }
        return Err(format!(
            "{} its photos are downloading and did not stop in time. The page is read again later.",
            crate::library::GAME_BUSY_START
        ));
    };
    let library = Arc::clone(&library);
    let saved = blocking(move || match library.save_import(&request) {
        Ok(dir) => {
            activity::info(
                Area::Import,
                format!(
                    "Wrote the imported pack {} ({} pack files, page data {} characters) to {}",
                    request.pack_id,
                    request.files.len(),
                    request.page_data.len(),
                    dir.display()
                ),
            );
            // Only the game saved is read again, where the listing shows it already.
            Ok(library.after_save(&request.pack_id, &dir))
        }
        Err(error) => {
            activity::warn(
                Area::Import,
                format!(
                    "Could not write the imported pack {}: {error}",
                    short(&request.pack_id)
                ),
            );
            Err(error)
        }
    })
    .await;
    if let Some(gave) = images_again {
        downloads.start_images_again(&pack_id, gave);
    }
    if photos_again {
        downloads.start_photos(&pack_id);
    }
    // A page saved: the pack kept in a folder is written once the session
    // is over.
    #[cfg(feature = "downloads")]
    if saved.is_ok() {
        crate::keep::changed(&pack_id);
    }
    saved
}

/// Keeps videos a game's pages show from a video site, downloaded after
/// their session, and lists the packs again (see
/// [`Library::keep_videos`]). The pictures of the game's pages that are
/// coming in stop for the write and start again after it.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn video_keep(
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
    request: crate::library::KeepVideos,
) -> Result<Listing, String> {
    let pack_id = request.pack_id.clone();
    // Map images of the game downloading give way to the write, as they do to a page saved.
    let Some(images_again) = downloads
        .stop_images_for_write(&pack_id, STOP_TIMEOUT)
        .await
    else {
        return Err(
            "The map images of this game are downloading and did not stop in time. Try again in a moment."
                .to_owned(),
        );
    };
    let Some(photos_again) = downloads.stop_photos_and_wait(&pack_id, STOP_TIMEOUT).await else {
        if let Some(gave) = images_again {
            downloads.start_images_again(&pack_id, gave);
        }
        return Err(
            "The pictures of this game are downloading and did not stop in time. Try again in a moment."
                .to_owned(),
        );
    };
    let library = Arc::clone(&library);
    let kept = blocking(move || match library.keep_videos(&request) {
        Ok(dir) => {
            activity::info(
                Area::Import,
                format!(
                    "Wrote the videos of the pages of {} ({} video files) to {}",
                    short(&request.pack_id),
                    request.video_files.len(),
                    dir.display()
                ),
            );
            // Only the game written is read again, as after a page saved.
            Ok(library.after_save(&request.pack_id, &dir))
        }
        Err(error) => {
            activity::warn(
                Area::Import,
                format!(
                    "Could not keep the videos of the pages of {}: {error}",
                    short(&request.pack_id)
                ),
            );
            Err(error)
        }
    })
    .await;
    if let Some(gave) = images_again {
        downloads.start_images_again(&pack_id, gave);
    }
    if photos_again {
        downloads.start_photos(&pack_id);
    }
    if kept.is_ok() {
        crate::keep::changed(&pack_id);
    }
    kept
}

/// What is kept of the style sheets of a game read from a wiki's pages
/// (see `styles.rs`): nothing for a game without any.
#[tauri::command]
pub async fn library_styles(
    library: LibraryState<'_>,
    pack_id: String,
) -> Result<crate::styles::StylesList, String> {
    let library = Arc::clone(&library);
    blocking(move || {
        Ok(library
            .pack_folder(&pack_id)
            .map(|dir| crate::styles::list(&dir))
            .unwrap_or_default())
    })
    .await
}

/// The style sheets kept for a game read from a wiki's pages, with their
/// texts, for the web app to lay its saved pages out as a browser shows
/// them (see `styles.rs`): none for a game without any. Only in a build
/// with downloads, which reads pages and builds games again from them.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn library_style_texts(
    library: LibraryState<'_>,
    pack_id: String,
) -> Result<Vec<crate::styles::SheetText>, String> {
    let library = Arc::clone(&library);
    blocking(move || {
        Ok(library
            .pack_folder(&pack_id)
            .map(|dir| crate::styles::texts(&dir))
            .unwrap_or_default())
    })
    .await
}

/// Keeps style sheets of a game read from a wiki's pages, once each, in
/// its folder (see `styles.rs`), and notes those the web app could not get.
/// The log says in one line what was kept or why not, when anything was.
#[tauri::command]
pub async fn library_keep_styles(
    library: LibraryState<'_>,
    pack_id: String,
    request: crate::styles::KeepStyles,
) -> Result<crate::styles::StylesList, String> {
    let library = Arc::clone(&library);
    blocking(move || {
        library.check_changeable(&pack_id)?;
        let Some(dir) = library.pack_folder(&pack_id) else {
            return Err("The game is not in the Library.".to_owned());
        };
        let now = crate::manifest::now_rfc3339();
        match crate::styles::keep(&dir, &request, &now) {
            Ok(kept) => {
                if kept.worth_noting() {
                    activity::info(Area::Import, kept.line(&short(&pack_id), request.way));
                }
                Ok(crate::styles::list(&dir))
            }
            Err(error) => {
                activity::warn(
                    Area::Import,
                    format!(
                        "Could not keep the style sheets of {}: {error}",
                        short(&pack_id)
                    ),
                );
                Err(error)
            }
        }
    })
    .await
}

/// What a game keeps of its wiki's own look (see `wikilook.rs`): whether
/// it has one, and its pictures and fonts here; nothing for a game without
/// one.
#[tauri::command]
pub async fn library_look(
    library: LibraryState<'_>,
    pack_id: String,
) -> Result<crate::wikilook::LookHere, String> {
    let library = Arc::clone(&library);
    blocking(move || {
        Ok(library
            .pack_folder(&pack_id)
            .map(|dir| crate::wikilook::look_here(&dir))
            .unwrap_or_default())
    })
    .await
}

/// Fetches one picture or font file of a game's wiki's own look as the app
/// (see `wikilook.rs`) and keeps it in the game's `look/` folder when it is
/// what its name says, within `most` bytes. The web app asks for it as it
/// asks for pages (see `lookFiles.ts`).
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn import_fetch_look_file<R: Runtime>(
    window: Webview<R>,
    library: LibraryState<'_>,
    pack_id: String,
    url: String,
    file: String,
    most: u64,
) -> Result<crate::wikilook::LookFetched, String> {
    if window.label() != crate::MAIN_WINDOW {
        return Err("Only the app's own window can read pages.".to_owned());
    }
    library.check_changeable(&pack_id)?;
    let Some(dir) = library.pack_folder(&pack_id) else {
        return Err("The game is not in the Library.".to_owned());
    };
    crate::keep::reading();
    let fetched = crate::wikilook::fetch(&url, &dir, &file, most).await;
    if matches!(&fetched, Ok(answer) if answer.kept.is_some()) {
        crate::keep::changed(&pack_id);
    }
    fetched
}

/// Keeps one text of a game's original pages (see `wikilook.rs`): a page's
/// original, a style sheet they use, or their list, as the web app made it
/// harmless, in the game's `look/` folder. Its bytes.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn import_keep_look_text<R: Runtime>(
    window: Webview<R>,
    library: LibraryState<'_>,
    pack_id: String,
    file: String,
    text: String,
) -> Result<u64, String> {
    if window.label() != crate::MAIN_WINDOW {
        return Err("Only the app's own window can keep pages.".to_owned());
    }
    library.check_changeable(&pack_id)?;
    let Some(dir) = library.pack_folder(&pack_id) else {
        return Err("The game is not in the Library.".to_owned());
    };
    let kept = blocking(move || crate::wikilook::keep_text(&dir, &file, &text)).await?;
    crate::keep::changed(&pack_id);
    Ok(kept)
}

// ---------------------------------------------------------------------------
// Pack files

/// The pack file being written or read, if any: one at a time. Cheap
/// to clone.
#[derive(Clone, Default)]
pub struct PackFileJobs(Arc<std::sync::Mutex<Option<PackFileJob>>>);

struct PackFileJob {
    progress: PackFileProgress,
    cancel: Arc<AtomicBool>,
}

/// What `packfile_progress` says about the running export or import.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackFileProgress {
    /// `export`, `import`, or `copy` (a picked file copied into the app,
    /// counted in bytes only).
    kind: &'static str,
    pack_id: String,
    title: String,
    #[serde(flatten)]
    progress: Progress,
    cancelling: bool,
}

/// Clears the job when the work ends, however it ends.
pub(crate) struct PackFileTurn {
    jobs: PackFileJobs,
    cancel: Arc<AtomicBool>,
}

impl Drop for PackFileTurn {
    fn drop(&mut self) {
        *lock_jobs(&self.jobs) = None;
    }
}

fn lock_jobs(jobs: &PackFileJobs) -> std::sync::MutexGuard<'_, Option<PackFileJob>> {
    jobs.0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl PackFileJobs {
    pub(crate) fn begin(
        &self,
        kind: &'static str,
        pack_id: &str,
        title: &str,
    ) -> Result<PackFileTurn, String> {
        let mut job = lock_jobs(self);
        if job.is_some() {
            return Err(
                "Another pack file is being saved or imported. Wait until it has finished."
                    .to_owned(),
            );
        }
        let cancel = Arc::new(AtomicBool::new(false));
        *job = Some(PackFileJob {
            progress: PackFileProgress {
                kind,
                pack_id: pack_id.to_owned(),
                title: title.to_owned(),
                progress: Progress::default(),
                cancelling: false,
            },
            cancel: Arc::clone(&cancel),
        });
        Ok(PackFileTurn {
            jobs: self.clone(),
            cancel,
        })
    }
}

impl PackFileTurn {
    pub(crate) fn update(&self, progress: Progress) {
        if let Some(job) = lock_jobs(&self.jobs).as_mut() {
            job.progress.progress = progress;
        }
    }

    pub(crate) fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::Relaxed)
    }
}

pub(crate) type PackFileJobsState<'a> = State<'a, PackFileJobs>;

pub(crate) fn app_info<R: Runtime>(app: &AppHandle<R>) -> AppInfo {
    AppInfo {
        name: app.package_info().name.clone(),
        version: app.package_info().version.to_string(),
        platform: std::env::consts::OS.to_owned(),
    }
}

/// The Export dialog's choices for a pack, with their sizes.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackFileChoices {
    #[serde(flatten)]
    options: ExportOptions,
    /// A download of the pack is not over; exporting waits for it.
    downloading: bool,
}

/// What can be exported of a pack, and how large each detail is.
#[tauri::command]
pub async fn packfile_options(
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
    id: String,
) -> Result<PackFileChoices, String> {
    let library = Arc::clone(&library);
    let downloads = downloads.inner().clone();
    blocking(move || {
        let source = packfile::shell::source_for(&library, &downloads, &id)?;
        Ok(PackFileChoices {
            options: packfile::export_options(&source)?,
            downloading: downloads.is_active(&id),
        })
    })
    .await
}

/// A finished export.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackFileExported {
    path: String,
    file_name: String,
    /// The file's size on disk.
    size: u64,
    header: packfile::Header,
    /// The progress export written beside it, when asked for.
    progress_file: Option<String>,
    /// Why the progress export could not be written; the pack file is fine.
    progress_error: Option<String>,
}

/// The name of the progress export beside a pack file:
/// `<name>.progress.json` for `<name>.atlaspack`.
fn progress_file_beside(pack_file: &std::path::Path) -> PathBuf {
    let stem = pack_file
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_else(|| "atlas".to_owned());
    pack_file.with_file_name(format!("{stem}.progress.json"))
}

/// Writes the pack file of game `id` into the packs folder without asking
/// where (a job's "Make the .atlaspack file when it is done"): at `detail`,
/// with the wiki's own look when it keeps one, and its videos with
/// `include_videos`; named `<Game> - <Site> - <day>.atlaspack`, a free name
/// in the folder. Only in a build with downloads, where jobs read sites.
#[cfg(feature = "downloads")]
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn packfile_export_to_packs<R: Runtime>(
    app: AppHandle<R>,
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
    jobs: PackFileJobsState<'_>,
    id: String,
    detail: Detail,
    day: String,
    include_videos: Option<bool>,
) -> Result<PackFileExported, String> {
    desktop_only()?;
    listed(&library, &id)?;
    if !packfile::names::is_day(&day) {
        return Err("The day of the pack file is not a date.".to_owned());
    }
    if downloads.is_active(&id) {
        return Err(
            "Map images of this game are downloading. The pack file is made once they are done."
                .to_owned(),
        );
    }
    let source = packfile::shell::source_for(&library, &downloads, &id)?;
    let group = crate::gamegroups::carried(&library.maps_folder(), &id)
        .ok()
        .flatten();
    let stem = packfile::names::dated_stem(
        &packfile::names::stem_of_game(&source.root, &id, source.comes_with_app, group.as_deref()),
        &day,
    );
    let look = source.root.join(crate::wikilook::LOOK_FILE).is_file();
    let folder = library.ensure_packs_folder()?;
    let destination = packfile::names::free_path(&folder, &stem).ok_or_else(|| {
        "No free name was found for the pack file in the packs folder.".to_owned()
    })?;
    let title = library
        .scan()
        .packs
        .iter()
        .find(|pack| pack.id == id)
        .map_or_else(|| id.clone(), |pack| pack.title.clone());
    let turn = jobs.begin("export", &id, &title)?;
    let library = Arc::clone(&library);
    let downloads = downloads.inner().clone();
    let app_info = app_info(&app);
    blocking(move || {
        activity::info(
            Area::Library,
            format!(
                "A job is done: writing the pack file of {} at {} detail to {}",
                short(&id),
                packfile::detail_name(detail),
                destination.display()
            ),
        );
        let exported = packfile::shell::export_pack_with_mine(
            &library,
            &downloads,
            &id,
            &app_info,
            detail,
            &destination,
            false,
            false,
            false,
            false,
            include_videos.unwrap_or(false),
            // A job's pack file leaves out the files of other media (audio).
            false,
            look,
            &mut |done| turn.update(done),
            &|| turn.cancelled(),
        )
        .map_err(|stop| {
            let message = stop.message();
            activity::warn(
                Area::Library,
                format!("Could not write the pack file of {}: {message}", short(&id)),
            );
            message
        })?;
        activity::info(
            Area::Library,
            format!(
                "Wrote the pack file of {} to {}: {}",
                short(&id),
                exported.path.display(),
                packfile::space::describe(exported.size)
            ),
        );
        Ok(PackFileExported {
            file_name: file_name(&exported.path),
            path: exported.path.display().to_string(),
            size: exported.size,
            header: exported.header,
            progress_file: None,
            progress_error: None,
        })
    })
    .await
}

/// Asks where to save a pack file of a pack at `detail` and writes it.
/// With `progress` (the text of a progress export, as "Export all
/// profiles" writes it), that is saved beside it too. With `include_mine`,
/// the person's own lists, locations and types of the game go in the file
/// (the web app saves them first). With `include_photos`, so do the
/// pictures downloaded for the person's own use (location photos, the
/// pictures of guide pages), for a file they keep to themselves. With
/// `smaller_pictures` ("Pictures in the file: Smaller"), the pictures in
/// the file are made smaller as they are written (see
/// `packfile::smaller`); the files on this computer stay as they are.
/// With `include_videos` ("Include videos"), the files of the game's videos
/// go in too; without it the file lists them without their files. With
/// `include_media` ("Include audio"), so do the files of its other media
/// (audio, `media.json`); without it the file lists them without. With
/// `include_look` ("Include the wiki's own look"), the game's `look.json`
/// and the pictures and fonts of its look go in too; without it, nothing of
/// the look.
/// `None` when the person closes the
/// dialog. `packfile_progress` reports how far it is and `packfile_cancel`
/// stops it.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn packfile_export<R: Runtime>(
    app: AppHandle<R>,
    window: Webview<R>,
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
    jobs: PackFileJobsState<'_>,
    id: String,
    detail: Detail,
    progress: Option<String>,
    include_mine: Option<bool>,
    include_photos: Option<bool>,
    include_type_pictures: Option<bool>,
    smaller_pictures: Option<bool>,
    include_videos: Option<bool>,
    include_media: Option<bool>,
    include_look: Option<bool>,
    day: Option<String>,
) -> Result<Option<PackFileExported>, String> {
    desktop_only()?;
    listed(&library, &id)?;
    if downloads.is_active(&id) {
        return Err(
            "Map images of this game are downloading. Pause or cancel that first, then try again."
                .to_owned(),
        );
    }
    // `<Game> - <Site> - <day>.atlaspack`, the day as the person's computer gives it.
    let suggested = match day.as_deref().filter(|day| packfile::names::is_day(day)) {
        Some(day) => {
            let source = packfile::shell::source_for(&library, &downloads, &id)?;
            let group = crate::gamegroups::carried(&library.maps_folder(), &id)
                .ok()
                .flatten();
            let stem = packfile::names::stem_of_game(
                &source.root,
                &id,
                source.comes_with_app,
                group.as_deref(),
            );
            format!(
                "{}.{}",
                packfile::names::dated_stem(&stem, day),
                packfile::EXTENSION
            )
        }
        None => packfile::default_file_name(&id, detail),
    };
    let dialog = file_dialog(&window, "Export pack file")
        .set_file_name(suggested)
        .add_filter("Atlas pack file", &[packfile::EXTENSION]);
    let Some(mut destination) = chosen_path(|done| dialog.save_file(done)).await? else {
        return Ok(None);
    };
    let named = destination
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case(packfile::EXTENSION));
    if !named {
        let mut name = destination.as_os_str().to_owned();
        name.push(format!(".{}", packfile::EXTENSION));
        destination = PathBuf::from(name);
    }
    let title = library
        .scan()
        .packs
        .iter()
        .find(|pack| pack.id == id)
        .map_or_else(|| id.clone(), |pack| pack.title.clone());
    let turn = jobs.begin("export", &id, &title)?;
    let library = Arc::clone(&library);
    let downloads = downloads.inner().clone();
    let app_info = app_info(&app);
    blocking(move || {
        activity::info(
            Area::Library,
            format!(
                "Exporting {} at {} detail to the pack file {}",
                short(&id),
                packfile::detail_name(detail),
                destination.display()
            ),
        );
        let result = packfile::shell::export_pack_with_mine(
            &library,
            &downloads,
            &id,
            &app_info,
            detail,
            &destination,
            include_mine.unwrap_or(false),
            include_photos.unwrap_or(false),
            include_type_pictures.unwrap_or(false),
            smaller_pictures.unwrap_or(false),
            include_videos.unwrap_or(false),
            include_media.unwrap_or(false),
            include_look.unwrap_or(false),
            &mut |done| turn.update(done),
            &|| turn.cancelled(),
        );
        let exported = match result {
            Ok(exported) => exported,
            Err(Stop::Cancelled) => {
                activity::info(
                    Area::Library,
                    format!("Cancelled exporting {}; nothing was saved", short(&id)),
                );
                return Err(Stop::Cancelled.message());
            }
            Err(Stop::Failed(error)) => {
                activity::warn(
                    Area::Library,
                    format!("Could not export {}: {error}", short(&id)),
                );
                return Err(error);
            }
        };
        activity::info(
            Area::Library,
            format!(
                "Exported {} ({} detail, {} map images) to {}: {} files, {}",
                short(&id),
                packfile::detail_name(detail),
                exported.header.images.files,
                exported.path.display(),
                exported.header.files + 1,
                packfile::space::describe(exported.size)
            ),
        );
        let (progress_file, progress_error) = match progress {
            None => (None, None),
            Some(text) => {
                let beside = progress_file_beside(&exported.path);
                match fs::write(&beside, text) {
                    Ok(()) => {
                        activity::info(
                            Area::Library,
                            format!("Saved the progress export beside it: {}", beside.display()),
                        );
                        (Some(beside.display().to_string()), None)
                    }
                    Err(error) => {
                        activity::warn(
                            Area::Library,
                            format!(
                                "Could not save the progress export {}: {error}",
                                beside.display()
                            ),
                        );
                        (
                            None,
                            Some(format!(
                                "Your progress could not be saved beside it ({}): {error}",
                                file_name(&beside)
                            )),
                        )
                    }
                }
            }
        };
        Ok(Some(PackFileExported {
            file_name: file_name(&exported.path),
            path: exported.path.display().to_string(),
            size: exported.size,
            header: exported.header,
            progress_file,
            progress_error,
        }))
    })
    .await
}

/// Asks for a pack file to import (on a reader, to add to the packs
/// folder) and says what is in it and what importing or adding it would
/// do. `None` when the person closes the dialog.
#[tauri::command]
pub async fn packfile_pick<R: Runtime>(
    window: Webview<R>,
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
) -> Result<Option<packfile::shell::FileInfo>, String> {
    desktop_only()?;
    let title = if crate::library::READER {
        "Add pack file"
    } else {
        "Import pack file"
    };
    let dialog = file_dialog(&window, title).add_filter("Atlas pack file", &[packfile::EXTENSION]);
    let Some(path) = chosen_path(|done| dialog.pick_file(done)).await? else {
        return Ok(None);
    };
    inspect_pack_file(Arc::clone(&library), downloads.inner().clone(), path)
        .await
        .map(Some)
}

async fn inspect_pack_file(
    library: Arc<Library>,
    downloads: Downloads,
    path: PathBuf,
) -> Result<packfile::shell::FileInfo, String> {
    blocking(move || {
        packfile::shell::inspect(&library, &downloads, &path).inspect_err(|error| {
            activity::warn(
                Area::Library,
                format!("Could not read the pack file {}: {error}", path.display()),
            );
        })
    })
    .await
}

/// Reads the header of the pack file at `path` (a `.atlaspack` file)
/// and says what importing it would do, without unpacking anything. For a
/// file the app has a path for already, such as one the Android app
/// copied from the system's picker.
#[tauri::command]
pub async fn packfile_inspect(
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
    path: String,
) -> Result<packfile::shell::FileInfo, String> {
    inspect_pack_file(
        Arc::clone(&library),
        downloads.inner().clone(),
        PathBuf::from(path),
    )
    .await
}

// ---------------------------------------------------------------------------
// Pack files picked with Android's picker (see `picked.rs`)

/// The pack file picked with `packfile_pick_copy`, waiting for
/// `packfile_copy_picked`.
#[derive(Default)]
pub struct PickedPackFiles(std::sync::Mutex<Option<Picked>>);

struct Picked {
    file: FilePath,
    copy_name: String,
    size: Option<u64>,
    header: packfile::Header,
}

fn lock_picked(picked: &PickedPackFiles) -> std::sync::MutexGuard<'_, Option<Picked>> {
    picked
        .0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// What the person picked, before it is copied.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedPackFile {
    /// The file's name where it is.
    file_name: String,
    /// Its size, when the system says.
    size: Option<u64>,
    pack_id: String,
    title: String,
    /// The room importing it takes: the copy and the game unpacked.
    room_needed: u64,
}

/// Where copies of picked files are kept: `pack-files` in the app's cache,
/// which Android never backs up and may empty when the app is not running.
pub fn picked_copies_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    app.path()
        .app_cache_dir()
        .map(|dir| dir.join(crate::picked::COPIES_DIR))
        .map_err(|error| format!("The app has no cache folder: {error}"))
}

/// The picked file, read from its start.
fn open_picked<R: Runtime>(app: &AppHandle<R>, file: &FilePath) -> std::io::Result<fs::File> {
    match content_address(file) {
        Some(url) => content::open(app, url),
        None => fs::File::open(file.clone().into_path().map_err(std::io::Error::other)?),
    }
}

fn picked_name<R: Runtime>(app: &AppHandle<R>, file: &FilePath) -> Option<String> {
    match file {
        FilePath::Path(path) => Some(file_name(path)),
        FilePath::Url(url) => {
            content::name(app, url).or_else(|| url.path_segments()?.next_back().map(str::to_owned))
        }
    }
}

/// Asks for a pack file with the system's picker (Android), reads what
/// it holds from its start, and checks there is room to copy and import
/// it. `None` when the person closes the picker. `packfile_copy_picked`
/// then copies it into the app.
#[tauri::command]
pub async fn packfile_pick_copy<R: Runtime>(
    app: AppHandle<R>,
    window: Webview<R>,
    picked: State<'_, PickedPackFiles>,
) -> Result<Option<PickedPackFile>, String> {
    if DESKTOP_ONLY {
        return Err("On a computer, use Import pack file… in the Maps dialog.".to_owned());
    }
    // No filter: Android knows no type for `.atlaspack`, and would grey it out.
    let dialog = file_dialog(&window, "Import pack file");
    let Some(file) = chosen_file(|done| dialog.pick_file(done)).await else {
        return Ok(None);
    };
    let copies = picked_copies_dir(&app)?;
    let checked = {
        let file = file.clone();
        blocking(move || {
            let name = picked_name(&app, &file);
            let opened = open_picked(&app, &file)
                .map_err(|error| format!("Could not open the file you chose: {error}"))?;
            // A real file says its size; a stream from a cloud drive may not.
            let size = opened
                .metadata()
                .ok()
                .filter(std::fs::Metadata::is_file)
                .map(|metadata| metadata.len())
                .filter(|&size| size > 0);
            let header = packfile::import::read_header_from(opened)?;
            fs::create_dir_all(&copies)
                .map_err(|error| format!("Could not make room for a copy of the file: {error}"))?;
            crate::picked::check_room(size, &header, packfile::space::available(&copies))?;
            Ok((name, size, header))
        })
        .await
    };
    let (name, size, header) = checked.inspect_err(|error| {
        activity::warn(
            Area::Library,
            format!("Could not use the picked pack file: {error}"),
        );
    })?;
    let info = PickedPackFile {
        file_name: name.clone().unwrap_or_else(|| "The file".to_owned()),
        size,
        pack_id: header.pack_id.clone(),
        title: header.title.clone(),
        room_needed: crate::picked::room_needed(size, &header),
    };
    *lock_picked(&picked) = Some(Picked {
        file,
        copy_name: crate::picked::copy_name(name.as_deref()),
        size,
        header,
    });
    Ok(Some(info))
}

/// Copies the file picked with `packfile_pick_copy` into the app's cache
/// and returns the copy's path, for `packfile_inspect` and
/// `packfile_import`. `packfile_progress` reports how far it is (kind
/// `copy`) and `packfile_cancel` stops it; a failure or cancel leaves no
/// copy. `packfile_discard_copy` deletes the copy when the import is over.
#[tauri::command]
pub async fn packfile_copy_picked<R: Runtime>(
    app: AppHandle<R>,
    jobs: PackFileJobsState<'_>,
    picked: State<'_, PickedPackFiles>,
) -> Result<String, String> {
    let Some(chosen) = lock_picked(&picked).take() else {
        return Err("Choose the pack file again.".to_owned());
    };
    let copies = picked_copies_dir(&app)?;
    let turn = jobs.begin("copy", &chosen.header.pack_id, &chosen.header.title)?;
    blocking(move || {
        let Picked {
            file,
            copy_name,
            size,
            header,
        } = chosen;
        let total = size.unwrap_or(header.bytes);
        let progress = |bytes_done: u64| Progress {
            entries_done: 0,
            entries_total: 0,
            bytes_done,
            bytes_total: total.max(bytes_done),
            ..Progress::default()
        };
        turn.update(progress(0));
        let result = fs::create_dir_all(&copies)
            .map_err(|error| {
                Stop::Failed(format!(
                    "Could not make room for a copy of the file: {error}"
                ))
            })
            .and_then(|()| {
                crate::picked::check_room(size, &header, packfile::space::available(&copies))
                    .map_err(Stop::Failed)
            })
            .and_then(|()| {
                open_picked(&app, &file).map_err(|error| {
                    Stop::Failed(format!("Could not open the file you chose: {error}"))
                })
            })
            .and_then(|mut opened| {
                crate::picked::copy_in(
                    &mut opened,
                    &copies,
                    &copy_name,
                    &mut |done| turn.update(progress(done)),
                    &|| turn.cancelled(),
                )
            });
        match result {
            Ok(copy) => {
                activity::info(
                    Area::Library,
                    format!(
                        "Copied the picked pack file {} ({}) into the app to import it",
                        short(&copy_name),
                        packfile::space::describe(fs::metadata(&copy).map_or(0, |m| m.len()))
                    ),
                );
                Ok(copy.display().to_string())
            }
            Err(Stop::Cancelled) => {
                activity::info(
                    Area::Library,
                    format!("Cancelled copying {}; nothing was kept", short(&copy_name)),
                );
                Err("Cancelled. Nothing was imported.".to_owned())
            }
            Err(Stop::Failed(error)) => {
                activity::warn(
                    Area::Library,
                    format!("Could not copy {}: {error}", short(&copy_name)),
                );
                Err(error)
            }
        }
    })
    .await
}

/// Deletes a copy made by `packfile_copy_picked`. Any other path is left
/// alone.
#[tauri::command]
pub async fn packfile_discard_copy<R: Runtime>(
    app: AppHandle<R>,
    path: String,
) -> Result<(), String> {
    let copies = picked_copies_dir(&app)?;
    blocking(move || crate::picked::discard(&copies, std::path::Path::new(&path)).map(|_| ())).await
}

/// A finished import.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackFileImported {
    pack_id: String,
    title: String,
    replaced: bool,
    header: packfile::Header,
    listing: Listing,
    /// The person's own lists and own locations, types and areas the file
    /// carried (the text of their files), for the web app to add to theirs.
    own_lists: Option<String>,
    own_locations: Option<String>,
    /// Their links between guide pages and the map (the text of the file).
    guide_links: Option<String>,
    /// Their own guide pages and changes to the pack's pages (the text of
    /// the file).
    own_pages: Option<String>,
    /// Their notes on the game's locations (the text of the file).
    own_notes: Option<String>,
    /// Their own routes (the text of the file).
    own_routes: Option<String>,
    /// The title the game is shown under with other games, and their ids
    /// (the text of the file).
    game_group: Option<String>,
    /// Their own photos: each file's name and bytes in base64.
    own_pictures: Vec<OwnPictureFile>,
    /// On a reader, the pack file added to the packs folder rather than
    /// unpacked (see `packfile::add`).
    added: Option<AddedFile>,
}

/// A pack file added to the packs folder, on a reader.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AddedFile {
    /// The file in the packs folder.
    path: String,
    file_name: String,
    /// It was copied there now; otherwise it was there already.
    copied: bool,
    /// It is the pack shown for its game.
    shown: bool,
    /// Which pack of the game is shown instead, and why.
    note: Option<String>,
}

impl PackFileImported {
    pub(crate) fn new(
        pack_id: String,
        title: String,
        replaced: bool,
        header: packfile::Header,
        listing: Listing,
        mine: packfile::Mine,
        added: Option<AddedFile>,
    ) -> Self {
        Self {
            pack_id,
            title,
            replaced,
            header,
            listing,
            own_lists: mine.lists,
            own_locations: mine.locations,
            guide_links: mine.guide_links,
            own_pages: mine.pages,
            own_notes: mine.notes,
            own_routes: mine.routes,
            game_group: mine.group,
            own_pictures: mine
                .pictures
                .iter()
                .map(|(file, bytes)| OwnPictureFile {
                    file: file.clone(),
                    data: crate::ownpictures::to_base64(bytes),
                })
                .collect(),
            added,
        }
    }
}

/// One of a person's own photos a pack file carried.
#[derive(Debug, Serialize)]
pub struct OwnPictureFile {
    file: String,
    data: String,
}

/// Imports the pack file at `path` (a `.atlaspack` file) into the maps
/// folder, replacing the game with the same id there only with `replace`,
/// and lists the packs again. On a reader (see `library::READER`) it adds
/// the file to the packs folder instead, a file still (see
/// `packfile::add`), and `replace` is not used. `packfile_progress` reports
/// how far it is and `packfile_cancel` stops it.
#[tauri::command]
pub async fn packfile_import(
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
    jobs: PackFileJobsState<'_>,
    path: String,
    replace: bool,
) -> Result<PackFileImported, String> {
    import_pack_file(
        Arc::clone(&library),
        downloads.inner().clone(),
        jobs.inner().clone(),
        PathBuf::from(path),
        replace,
    )
    .await
}

async fn import_pack_file(
    library: Arc<Library>,
    downloads: Downloads,
    jobs: PackFileJobs,
    path: PathBuf,
    replace: bool,
) -> Result<PackFileImported, String> {
    let header = {
        let path = path.clone();
        blocking(move || packfile::import::read_header(&path)).await?
    };
    if crate::library::READER {
        return add_pack_file(library, jobs, path, header).await;
    }
    let turn = jobs.begin("import", &header.pack_id, &header.title)?;
    blocking(move || {
        activity::info(
            Area::Library,
            format!(
                "Importing the pack file {}: {} version {}, {} detail, exported {} by {} {}",
                path.display(),
                short(&header.pack_id),
                short(&header.pack_version),
                packfile::detail_name(header.detail),
                short(&header.exported_at),
                short(&header.exported_by.name),
                short(&header.exported_by.version)
            ),
        );
        let result = packfile::shell::import_pack_file(
            &library,
            &downloads,
            &path,
            replace,
            &mut |done| turn.update(done),
            &|| turn.cancelled(),
        );
        let imported = match result {
            Ok(imported) => imported,
            Err(Stop::Cancelled) => {
                activity::info(
                    Area::Library,
                    format!(
                        "Cancelled importing {}; nothing was changed",
                        short(&header.pack_id)
                    ),
                );
                return Err(Stop::Cancelled.message());
            }
            Err(Stop::Failed(error)) => {
                activity::warn(
                    Area::Library,
                    format!("Could not import the pack file {}: {error}", path.display()),
                );
                return Err(error);
            }
        };
        #[cfg(feature = "downloads")]
        crate::keep::changed(&imported.pack_id);
        if imported.replaced {
            // Its old download record went with the old folder.
            downloads.forget(&imported.pack_id);
        }
        activity::info(
            Area::Library,
            format!(
                "Imported {} into {}{}",
                short(&imported.pack_id),
                imported.folder.display(),
                if imported.replaced {
                    " (replaced the pack that was there; progress is kept)"
                } else {
                    ""
                }
            ),
        );
        Ok(PackFileImported::new(
            imported.pack_id,
            imported.title,
            imported.replaced,
            imported.header,
            library.scan(),
            imported.mine,
            None,
        ))
    })
    .await
}

/// Adds the pack file at `path` to the packs folder, on a reader, and
/// lists the packs again: see `packfile::add`.
async fn add_pack_file(
    library: Arc<Library>,
    jobs: PackFileJobs,
    path: PathBuf,
    header: packfile::Header,
) -> Result<PackFileImported, String> {
    let turn = jobs.begin("add", &header.pack_id, &header.title)?;
    blocking(move || {
        activity::info(
            Area::Library,
            format!(
                "Adding the pack file {} to the packs folder: {} version {}, {} detail, exported {} by {} {}",
                path.display(),
                short(&header.pack_id),
                short(&header.pack_version),
                packfile::detail_name(header.detail),
                short(&header.exported_at),
                short(&header.exported_by.name),
                short(&header.exported_by.version)
            ),
        );
        let result = packfile::shell::add_pack_file(
            &library,
            &path,
            &mut |done| turn.update(done),
            &|| turn.cancelled(),
        );
        let added = match result {
            Ok(added) => added,
            Err(Stop::Cancelled) => {
                activity::info(
                    Area::Library,
                    format!(
                        "Cancelled adding {}; nothing was added",
                        short(&header.pack_id)
                    ),
                );
                return Err("Cancelled. Nothing was added.".to_owned());
            }
            Err(Stop::Failed(error)) => {
                activity::warn(
                    Area::Library,
                    format!("Could not add the pack file {}: {error}", path.display()),
                );
                return Err(error);
            }
        };
        let listing = library.scan();
        let shown = listing.packs.iter().any(|pack| {
            pack.id == added.pack_id
                && pack.pack_file
                && pack
                    .path
                    .as_deref()
                    .is_some_and(|shown| crate::library::same_path(std::path::Path::new(shown), &added.path))
        });
        let note = if shown {
            None
        } else {
            packfile::add::note(&library, &listing, &added.header, &added.path, false).or_else(
                || {
                    listing
                        .unreadable
                        .iter()
                        .find(|file| {
                            crate::library::same_path(std::path::Path::new(&file.path), &added.path)
                        })
                        .map(|file| file.reason.clone())
                },
            )
        };
        activity::info(
            Area::Library,
            format!(
                "{} {} as {}{}",
                if added.copied {
                    "Copied the pack file of"
                } else {
                    "The packs folder has the pack file of"
                },
                short(&added.pack_id),
                added.path.display(),
                if shown { " (shown)" } else { " (not shown)" }
            ),
        );
        let file = AddedFile {
            path: added.path.display().to_string(),
            file_name: file_name(&added.path),
            copied: added.copied,
            shown,
            note,
        };
        Ok(PackFileImported::new(
            added.pack_id,
            added.title,
            false,
            added.header,
            listing,
            added.mine,
            Some(file),
        ))
    })
    .await
}

/// How far the pack file being saved or imported is; `None` when none is.
#[tauri::command]
pub fn packfile_progress(jobs: PackFileJobsState<'_>) -> Option<PackFileProgress> {
    lock_jobs(&jobs).as_ref().map(|job| job.progress.clone())
}

/// Stops the pack file being saved or imported; it leaves nothing behind.
#[tauri::command]
pub fn packfile_cancel(jobs: PackFileJobsState<'_>) {
    if let Some(job) = lock_jobs(&jobs).as_mut() {
        job.cancel.store(true, Ordering::Relaxed);
        job.progress.cancelling = true;
    }
}

/// What is known about a listed pack: where its data came from and when,
/// its version and its map images, as a pack file would say.
#[tauri::command]
pub async fn library_pack_details(
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
    id: String,
) -> Result<packfile::PackDetails, String> {
    let library = Arc::clone(&library);
    let downloads = downloads.inner().clone();
    blocking(move || packfile::shell::details(&library, &downloads, &id)).await
}

// ---------------------------------------------------------------------------
// Importing from a web page

/// Opens a web page in the import window, for an importer's page reader.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn import_open<R: Runtime>(
    app: AppHandle<R>,
    imports: State<'_, Imports>,
    url: String,
    reader: String,
    importer_id: Option<String>,
    wait_seconds: Option<u32>,
    purpose: Option<String>,
    measure: Option<String>,
    keep: Option<bool>,
    browse: Option<bool>,
    slot: Option<u32>,
    offline: Option<OfflineAsk>,
) -> Result<(), String> {
    desktop_only()?;
    #[cfg(feature = "downloads")]
    crate::keep::reading();
    lock_poll().remove(&slot);
    // An offline copy of the site, as its rules file asks: kept in a build with downloads only.
    #[cfg(feature = "downloads")]
    let watch = offline_watch(&app, slot.unwrap_or(0), offline.as_ref());
    #[cfg(not(feature = "downloads"))]
    let _ = offline;
    #[cfg(feature = "downloads")]
    let blank_first = watch.is_some();
    #[cfg(not(feature = "downloads"))]
    let blank_first = false;
    let keep = keep.unwrap_or(false);
    let browse = browse.unwrap_or(false);
    // Only for the log: what is read from the page. Nothing about the window changes.
    let listing = matches!(purpose.as_deref(), Some("game" | "catalogue"));
    lock_listing().insert(slot, listing);
    let reading = match purpose.as_deref() {
        Some("game") => " to read the list of the game's pages",
        Some("catalogue") => " to read the list of games",
        _ => "",
    };
    let importer = importer_id
        .as_deref()
        .map(short)
        .unwrap_or_else(|| "unknown".to_owned());
    let page = page_address(&url);
    let wait = wait_seconds.map_or_else(String::new, |seconds| {
        let what = if listing { "list" } else { "page data" };
        format!(", waiting up to {seconds} s for its {what}")
    });
    let measuring = if measure.is_some() {
        ", and then to measure the map picture from the page: the window is as large as the screen allows, the page's own requests are watched, and the importer's script may press the page's zoom control (at most 20 steps within 90 s)"
    } else {
        ""
    };
    let kept = if browse {
        "; the person browses the site in it, and each page they open is read once (browse and keep): this app never moves the window"
    } else if keep {
        "; the window is kept for the next pages of the session on the same site"
    } else {
        ""
    };
    match imports
        .for_slot(slot)
        .open(&app, &url, reader, measure, keep, browse, blank_first)
    {
        Ok(()) => {
            #[cfg(feature = "downloads")]
            if let Some(capture) = watch {
                offline_attach(&app, &imports.for_slot(slot), capture, &url);
            }
            activity::info(
                Area::Import,
                format!(
                    "Opened {page} in the import window{reading} for importer {importer}{wait}{measuring}{kept}"
                ),
            );
            Ok(())
        }
        Err(error) => {
            activity::warn(
                Area::Import,
                format!("Could not open {page} for importer {importer}: {error}"),
            );
            Err(error)
        }
    }
}

/// What the web app asks of an import window for an offline copy of its
/// site (`SiteInfo.offline` in `@atlas/importer-api`): the hosts whose
/// answers are kept, and the selectors the copy's window hides.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineAsk {
    #[cfg_attr(not(feature = "downloads"), allow(dead_code))]
    hosts: Vec<String>,
    #[serde(default)]
    #[cfg_attr(not(feature = "downloads"), allow(dead_code))]
    hide: Vec<String>,
}

/// The capture of the window of `slot` for an offline copy, when one is
/// asked for and can be kept here (Windows); the window keeps none
/// otherwise, and on another system the reading log says why.
#[cfg(feature = "downloads")]
fn offline_watch<R: Runtime>(
    app: &AppHandle<R>,
    slot: u32,
    offline: Option<&OfflineAsk>,
) -> Option<Arc<std::sync::Mutex<crate::offline::keep::Capture>>> {
    use crate::offline::keep::{Capture, Captures, WINDOWS_ONLY};
    let captures = app.state::<Captures>();
    let capture = offline
        .map(|ask| Capture::new(&ask.hosts, &ask.hide))
        .filter(|capture| !capture.hosts.is_empty());
    let Some(capture) = capture else {
        captures.stop(slot);
        return None;
    };
    if !cfg!(windows) {
        captures.stop(slot);
        activity::info(Area::Import, WINDOWS_ONLY);
        return None;
    }
    Some(captures.start(slot, capture))
}

/// Watches the answers of the import window just opened on an empty page,
/// then moves it to `url`; when that cannot be set up, it moves there all
/// the same and keeps nothing.
#[cfg(feature = "downloads")]
fn offline_attach<R: Runtime>(
    app: &AppHandle<R>,
    imports: &Imports,
    capture: Arc<std::sync::Mutex<crate::offline::keep::Capture>>,
    url: &str,
) {
    let Some(window) = app.get_webview_window(imports.window_label()) else {
        return;
    };
    let Some(start) = crate::imports::allowed_page_url(url) else {
        return;
    };
    #[cfg(windows)]
    let watched = crate::offline::keep::watch::attach(&window, capture, start.clone());
    #[cfg(not(windows))]
    let watched: Result<(), String> = {
        let _ = capture;
        Err(crate::offline::keep::WINDOWS_ONLY.to_owned())
    };
    if let Err(error) = watched {
        activity::warn(
            Area::Import,
            format!("The page window keeps no offline copy: {error}"),
        );
        let _ = window.navigate(start);
    }
}

/// Keeps what the import window of `slot` held for an offline copy of its
/// site in game `pack_id`, once a page of it is kept there (see
/// `offline/keep.rs`). Nothing when the window holds nothing.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn import_keep_offline<R: Runtime>(
    app: AppHandle<R>,
    library: LibraryState<'_>,
    pack_id: String,
    slot: Option<u32>,
) -> Result<Option<crate::offline::keep::Kept>, String> {
    let Some(capture) = app
        .state::<crate::offline::keep::Captures>()
        .of(slot.unwrap_or(0))
    else {
        return Ok(None);
    };
    let (answers, hosts, hide, left_out) = {
        let mut held = capture
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let left_out = std::mem::take(&mut held.left_out);
        (held.take(), held.hosts.clone(), held.hide.clone(), left_out)
    };
    if answers.is_empty() {
        return Ok(None);
    }
    let library = Arc::clone(&library);
    blocking(move || {
        library.check_changeable(&pack_id)?;
        let Some(dir) = library.pack_folder(&pack_id) else {
            return Err("The game is not in the Library.".to_owned());
        };
        match crate::offline::keep::keep(&dir, answers, &hosts, &hide) {
            Ok(mut kept) => {
                kept.left_out += left_out;
                activity::info(Area::Import, kept.line(&short(&pack_id)));
                Ok(Some(kept))
            }
            Err(error) => {
                activity::warn(
                    Area::Import,
                    format!(
                        "Could not keep the offline copy of {}: {error}",
                        short(&pack_id)
                    ),
                );
                Err(error)
            }
        }
    })
    .await
}

/// Every address the offline copy of game `pack_id` holds, for the web app
/// to find the data files that name pictures (`offline.dataPictures` of a
/// site rules file, see `offline/pictures.rs`).
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn offline_site_kept(
    library: LibraryState<'_>,
    pack_id: String,
) -> Result<Vec<String>, String> {
    let library = Arc::clone(&library);
    blocking(move || {
        Ok(library
            .pack_folder(&pack_id)
            .map(|dir| crate::offline::pictures::kept_addresses(&dir))
            .unwrap_or_default())
    })
    .await
}

/// The text of the answer the offline copy of game `pack_id` holds at
/// `url` (a data file that names pictures); none where it holds none.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn offline_site_data(
    library: LibraryState<'_>,
    pack_id: String,
    url: String,
) -> Result<Option<String>, String> {
    let library = Arc::clone(&library);
    blocking(move || match library.pack_folder(&pack_id) {
        Some(dir) => crate::offline::pictures::data_text(&dir, &url),
        None => Ok(None),
    })
    .await
}

/// Fetches the pictures at `addresses` that the offline copy of game
/// `pack_id` does not hold yet, on the copy's hosts, as a download job of
/// their own, and adds them to the copy (see `tiles/manager/offline.rs`).
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn offline_pictures_start(
    manager: Manager<'_>,
    library: LibraryState<'_>,
    pack_id: String,
    addresses: Vec<String>,
) -> Result<Snapshot, String> {
    if addresses.is_empty() || addresses.len() > crate::offline::pictures::MAX_PICTURES {
        return Err("No pictures to fetch, or too many.".to_owned());
    }
    library.check_changeable(&pack_id)?;
    let manager = Arc::clone(&manager);
    blocking(move || manager.start_offline_pictures(&pack_id, &addresses)).await
}

/// Asks where to save a report of the offline copy of game `pack_id` (one
/// ZIP file, see `offline/report.rs`) and writes it there, from what the
/// game's folder holds, the activity log's lines about the copy and what
/// the web app knows of the site (`ask`). Nothing is sent anywhere. `None`
/// when the dialog was closed.
#[cfg(feature = "downloads")]
#[tauri::command]
pub async fn offline_report_save<R: Runtime>(
    window: Webview<R>,
    library: LibraryState<'_>,
    pack_id: String,
    suggested_name: String,
    ask: crate::offline::report::ReportAsk,
) -> Result<Option<crate::offline::report::SavedReport>, String> {
    use crate::offline::report;
    let library = Arc::clone(&library);
    let Some(dir) = library.pack_folder(&pack_id) else {
        return Err("The game is not in the Library.".to_owned());
    };
    let looked = dir.clone();
    if !blocking(move || Ok(crate::offline::store::read_index(&looked).is_some())).await? {
        return Err("This game keeps no offline copy of its site.".to_owned());
    }
    let dialog = file_dialog(&window, "Save the report of the offline copy")
        .set_file_name(safe_file_name_or(&suggested_name, "offline-report.zip"))
        .add_filter("ZIP file", &["zip"]);
    let Some(path) = chosen_path(|done| dialog.save_file(done)).await? else {
        return Ok(None);
    };
    blocking(move || {
        let lines = ActivityLog::global()
            .read_recent(50_000, 16 << 20)
            .map(|recent| recent.lines)
            .unwrap_or_default();
        let home = std::env::var("USERPROFILE")
            .or_else(|_| std::env::var("HOME"))
            .ok();
        let log = crate::offline::store::Store::read(&dir)
            .map(|copy| report::offline_lines(&lines, &pack_id, &copy, home.as_deref()))
            .unwrap_or_default();
        let made_at = activity::timestamp(std::time::SystemTime::now());
        let saved = report::save(&dir, &pack_id, &ask, &log, &made_at, &path)?;
        activity::info(
            Area::Import,
            format!(
                "Saved a report of the offline copy of {} as {}: {} files, {} answers left out",
                short(&pack_id),
                short(&saved.name),
                saved.files,
                saved.left_out
            ),
        );
        Ok(Some(saved))
    })
    .await
}

/// Whether the game `pack_id` keeps an offline copy of its site that holds
/// the page at `url`, and this system opens it.
#[tauri::command]
pub async fn offline_site_facts(
    library: LibraryState<'_>,
    pack_id: String,
    url: String,
) -> Result<crate::offline::play::OfflineFacts, String> {
    let library = Arc::clone(&library);
    blocking(move || {
        Ok(crate::offline::play::facts(
            library.pack_folder(&pack_id).as_deref(),
            &url,
        ))
    })
    .await
}

/// The first of `urls` the offline copy of game `pack_id` holds, for a view
/// of Atlas's own (a game's home, a section's list of pages) that stands
/// for those pages.
#[tauri::command]
pub async fn offline_site_held(
    library: LibraryState<'_>,
    pack_id: String,
    urls: Vec<String>,
) -> Result<crate::offline::play::OfflineHeld, String> {
    let library = Arc::clone(&library);
    blocking(move || {
        Ok(crate::offline::play::first_held(
            library.pack_folder(&pack_id).as_deref(),
            &urls,
        ))
    })
    .await
}

/// Opens the "Offline site" view on `url`, a page the offline copy of game
/// `pack_id` holds, over the reader's page area at `place` (see
/// `offline/play.rs`). Windows only.
#[tauri::command]
pub async fn offline_site_open<R: Runtime>(
    app: AppHandle<R>,
    library: LibraryState<'_>,
    pack_id: String,
    url: String,
    place: crate::offline::play::Place,
) -> Result<(), String> {
    desktop_only()?;
    if !crate::offline::play::SUPPORTED {
        return Err(crate::offline::play::NOT_HERE.to_owned());
    }
    let Some(dir) = library.pack_folder(&pack_id) else {
        return Err("The game is not in the Library.".to_owned());
    };
    let page = page_address(&url);
    match crate::offline::play::open(&app, &dir, &pack_id, &url, place) {
        Ok(()) => {
            activity::info(
                Area::Import,
                format!(
                    "Opened {page} in the offline site of {}, in the reader: nothing it asks for reaches the internet",
                    short(&pack_id)
                ),
            );
            Ok(())
        }
        Err(error) => {
            activity::warn(
                Area::Import,
                format!("Could not open the offline site at {page}: {error}"),
            );
            Err(error)
        }
    }
}

/// Moves the "Offline site" view to `place`, as the reader's page area
/// moves or changes size, or hides it while a menu or dialog stands over it.
#[tauri::command]
pub async fn offline_site_place<R: Runtime>(
    app: AppHandle<R>,
    place: crate::offline::play::Place,
) -> Result<(), String> {
    desktop_only()?;
    crate::offline::play::place(&app, place)
}

/// Closes the "Offline site" view; whether one was open.
#[tauri::command]
pub async fn offline_site_close<R: Runtime>(app: AppHandle<R>) -> Result<bool, String> {
    desktop_only()?;
    Ok(crate::offline::play::close(&app))
}

/// Opens the "Offline site" of game `pack_id` at `url` in a window of its
/// own, or shows that page in the window open (one window for all games);
/// where the view over the reader shows a page of that game's copy, the
/// window goes on from there and the view closes (see `offline/out.rs`).
/// `title` is the page's title until the page gives its own. Answers the
/// window's serial, which its closing event names. Windows only.
#[tauri::command]
pub async fn offline_site_pop_out<R: Runtime>(
    app: AppHandle<R>,
    library: LibraryState<'_>,
    pack_id: String,
    url: String,
    title: Option<String>,
) -> Result<u64, String> {
    desktop_only()?;
    if !crate::offline::play::SUPPORTED {
        return Err(crate::offline::play::NOT_HERE.to_owned());
    }
    let Some(dir) = library.pack_folder(&pack_id) else {
        return Err("The game is not in the Library.".to_owned());
    };
    #[cfg(windows)]
    {
        let page = page_address(&url);
        match crate::offline::out::pop_out(
            &app,
            &dir,
            &pack_id,
            &url,
            title.as_deref().unwrap_or(""),
        ) {
            Ok(serial) => {
                activity::info(
                    Area::Import,
                    format!(
                        "Opened {page} in the offline site of {}, in its own window: nothing it asks for reaches the internet",
                        short(&pack_id)
                    ),
                );
                Ok(serial)
            }
            Err(error) => {
                activity::warn(
                    Area::Import,
                    format!("Could not open the offline site's window at {page}: {error}"),
                );
                Err(error)
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (app, dir, url, title);
        Err(crate::offline::play::NOT_HERE.to_owned())
    }
}

/// Closes the "Offline site" window, if it is open ("Bring it back"):
/// the game and the page it showed, for the reader to show it again.
#[tauri::command]
pub async fn offline_site_window_close<R: Runtime>(
    app: AppHandle<R>,
) -> Result<crate::offline::play::BroughtBack, String> {
    desktop_only()?;
    #[cfg(windows)]
    {
        Ok(crate::offline::out::close(&app))
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Ok(crate::offline::play::BroughtBack::default())
    }
}

/// Moves the import window, kept for a go, to the go's next page on the
/// same site, for the importer's page reader. The window is not focused or
/// brought to the front. Answers `closed` when the person closed it.
#[tauri::command]
pub async fn import_navigate<R: Runtime>(
    app: AppHandle<R>,
    imports: State<'_, Imports>,
    url: String,
    reader: String,
    importer_id: Option<String>,
    wait_seconds: Option<u32>,
    slot: Option<u32>,
) -> Result<Navigated, String> {
    desktop_only()?;
    #[cfg(feature = "downloads")]
    crate::keep::reading();
    lock_poll().remove(&slot);
    let importer = importer_id
        .as_deref()
        .map(short)
        .unwrap_or_else(|| "unknown".to_owned());
    let page = page_address(&url);
    let wait = wait_seconds.map_or_else(String::new, |seconds| {
        format!(", waiting up to {seconds} s for its page data")
    });
    match imports.for_slot(slot).navigate(&app, &url, reader) {
        Ok(Navigated::Navigated) => {
            activity::info(
                Area::Import,
                format!("Moved the import window to {page} for importer {importer}{wait}"),
            );
            Ok(Navigated::Navigated)
        }
        Ok(Navigated::Closed) => {
            activity::warn(
                Area::Import,
                format!("The page window was closed, so {page} was not opened"),
            );
            Ok(Navigated::Closed)
        }
        Err(error) => {
            activity::warn(
                Area::Import,
                format!(
                    "Could not move the import window to {page} for importer {importer}: {error}"
                ),
            );
            Err(error)
        }
    }
}

/// A page address for the log: its host and path, without the query or
/// fragment, which may hold personal tokens.
fn page_address(url: &str) -> String {
    match Url::parse(url.trim()) {
        Ok(url) => site_address(&url) + url.path(),
        Err(_) => "an address that is not a URL".to_owned(),
    }
}

/// The site of a page for the log: `scheme://host[:port]`.
fn site_address(url: &Url) -> String {
    format!(
        "{}://{}{}",
        url.scheme(),
        url.host_str().unwrap_or_default(),
        url.port()
            .map_or_else(String::new, |port| format!(":{port}"))
    )
}

/// A short, clean piece of text from the web app, for the log.
pub(crate) fn short(text: &str) -> String {
    let text = activity::clean(text);
    if text.chars().count() > 300 {
        text.chars().take(300).collect::<String>() + "…"
    } else {
        text
    }
}

/// The state of the last poll that was logged for each import window (its
/// slot: none for the import window, a number for each window of a session
/// that reads several pages at once), so each change is logged once.
fn lock_poll(
) -> std::sync::MutexGuard<'static, std::collections::BTreeMap<Option<u32>, &'static str>> {
    static LAST_POLL: std::sync::Mutex<std::collections::BTreeMap<Option<u32>, &'static str>> =
        std::sync::Mutex::new(std::collections::BTreeMap::new());
    LAST_POLL
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Whether the page open in each import window (by its slot, as
/// `lock_poll`) is read for a list (a game's pages, or games) rather than
/// page data (a map page, or a checklist or guide page), for the wording of
/// the log: each window its own, as jobs read side by side.
fn lock_listing() -> std::sync::MutexGuard<'static, std::collections::BTreeMap<Option<u32>, bool>> {
    static LISTING: std::sync::Mutex<std::collections::BTreeMap<Option<u32>, bool>> =
        std::sync::Mutex::new(std::collections::BTreeMap::new());
    LISTING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Asks the open page for its data once.
#[tauri::command]
pub async fn import_poll<R: Runtime>(
    app: AppHandle<R>,
    imports: State<'_, Imports>,
    slot: Option<u32>,
) -> Result<PollResult, String> {
    let result = imports.for_slot(slot).poll(&app).await;
    let listing = lock_listing().get(&slot).copied().unwrap_or(false);
    let what = if listing { "list" } else { "page data" };
    // What the page holds is never logged; only what the app saw happen.
    let (state, line) = match &result {
        PollResult::Waiting { loading: true, .. } => ("loading", None),
        PollResult::Waiting {
            loading: false,
            attention: true,
            ..
        } => (
            "attention",
            Some((
                false,
                format!(
                    "The page has loaded but has not provided its {what} for {} s; the page window asked for the person's attention, without coming to the front",
                    crate::imports::ATTENTION_AFTER.as_secs()
                ),
            )),
        ),
        PollResult::Waiting { loading: false, .. } => (
            "waiting",
            Some((
                false,
                format!("The page has loaded; waiting for its {what}"),
            )),
        ),
        // The page measuring logs its own steps.
        PollResult::Measuring { .. } => ("measuring", None),
        PollResult::Ready { data, .. } => (
            "ready",
            Some((
                false,
                if listing {
                    format!("Read the page's list ({} characters)", data.len())
                } else {
                    format!("Read the page data ({} characters)", data.len())
                },
            )),
        ),
        PollResult::Closed => (
            "closed",
            Some((
                true,
                format!("The page window was closed before the {what} appeared"),
            )),
        ),
        PollResult::Failed { message } => ("failed", Some((true, short(message)))),
    };
    let mut last = lock_poll();
    if last.get(&slot) != Some(&state) {
        last.insert(slot, state);
        match line {
            Some((true, line)) => activity::warn(Area::Import, line),
            Some((false, line)) => activity::info(Area::Import, line),
            None => {}
        }
    }
    Ok(result)
}

/// Runs a script of the importer's once in the page whose data was read
/// last, while the window still shows it (see `Imports::run_once`): its
/// answer as JSON text, or none.
#[tauri::command]
pub async fn import_run_once<R: Runtime>(
    app: AppHandle<R>,
    imports: State<'_, Imports>,
    script: String,
    argument: serde_json::Value,
    slot: Option<u32>,
) -> Result<Option<String>, String> {
    desktop_only()?;
    imports
        .for_slot(slot)
        .run_once(&app, &script, &argument)
        .await
}

/// Brings the page window of `slot` to the front, because the person
/// pressed "Show its window" on a job whose page wants attention. Only the
/// app's own window may ask. False when that window is not open.
#[tauri::command]
pub async fn import_show<R: Runtime>(
    app: AppHandle<R>,
    window: Webview<R>,
    imports: State<'_, Imports>,
    slot: Option<u32>,
) -> Result<bool, String> {
    if window.label() != crate::MAIN_WINDOW {
        return Err("Only the app's own window can show a page window.".to_owned());
    }
    let shown = imports.for_slot(slot).show(&app);
    if shown {
        activity::info(
            Area::Import,
            "The person brought a page window to the front from Downloads",
        );
    }
    Ok(shown)
}

/// The longest one wait of [`app_wait`] lasts; longer waits ask again.
const MAX_APP_WAIT_MS: u64 = 10 * 60 * 1000;

/// Waits `ms` milliseconds (at most ten minutes) and answers. The web app's
/// pauses between the pages of a site wait here: a timer of the page is
/// slowed down a great deal while its window is hidden or minimised
/// (WebView2 wakes a hidden page's timers about once a minute after a few
/// minutes), a timer of the shell is not.
#[tauri::command]
pub async fn app_wait(ms: u64) -> Result<(), String> {
    tokio::time::sleep(Duration::from_millis(ms.min(MAX_APP_WAIT_MS))).await;
    Ok(())
}

/// How many jobs of Downloads are in its queue now: while there are any,
/// closing the app's window asks first (see `imports::ask_before_close`).
/// Only the app's own window may say.
#[tauri::command]
pub fn import_jobs_going<R: Runtime>(
    window: Webview<R>,
    jobs: State<'_, crate::imports::JobsGoing>,
    count: u32,
) -> Result<(), String> {
    if window.label() != crate::MAIN_WINDOW {
        return Err("Only the app's own window can say how many jobs run.".to_owned());
    }
    jobs.set(count);
    Ok(())
}

#[tauri::command]
pub async fn import_close<R: Runtime>(
    app: AppHandle<R>,
    imports: State<'_, Imports>,
    slot: Option<u32>,
) -> Result<(), String> {
    imports.for_slot(slot).close(&app);
    Ok(())
}

/// How an import ended, or how a run of several went, as the web app
/// reports it for the activity log.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    importer_id: Option<String>,
    outcome: ImportOutcome,
    pack_id: Option<String>,
    map_id: Option<String>,
    /// A failure message, as the dialog shows it.
    message: Option<String>,
    /// Locations of the map, maps and locations of the game, categories.
    counts: Option<ImportCounts>,
    /// The pages of a run, when it starts. Only their hosts are logged.
    pages: Option<Vec<String>>,
    /// A run's figures.
    run: Option<RunCounts>,
    /// A run that updates games the person has, rather than adding maps.
    #[serde(default)]
    update: bool,
    /// What a game page listed: its pages by kind.
    kinds: Option<BTreeMap<String, u64>>,
    /// Of a game page's map pages, or a list's games: how many are already added.
    already_added: Option<u64>,
    /// Games: in a list of games, or to update.
    games: Option<u64>,
    /// How the map's picture was sized, when the importer could measure it.
    picture: Option<PictureReport>,
    /// What a site answered, when it was an error code or no answer.
    answer: Option<AnswerReport>,
    /// What "Check for changes" found.
    changes: Option<ChangesCounts>,
}

/// One answer of a site that was an error code or no answer, and the rule
/// that decided what came next (see `answers.ts` in the importer contract).
/// Never the answer's text.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnswerReport {
    url: String,
    status: Option<u16>,
    reason: Option<String>,
    retry_after: Option<String>,
    #[serde(default)]
    person_check: bool,
    network_error: Option<String>,
    rule: String,
    /// `again`, `skip` or `stop`.
    next: String,
    #[serde(default)]
    wait_ms: u64,
    #[serde(default)]
    attempt: u32,
}

/// Whether an import measured the map's picture (see `tiles::measure`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PictureReport {
    measured: bool,
    /// The map images found, when it was measured.
    tiles: Option<u64>,
    /// The importer's words: why it was not measured, or what was done.
    note: Option<String>,
    /// What the page showed, when the picture was measured from the page.
    page: Option<PageReport>,
}

/// What measuring a map's picture from its page found (see `pagemeasure.rs`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageReport {
    zoom: u64,
    images: u64,
    missing: u64,
    unseen: u64,
    complete: bool,
    used: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ImportOutcome {
    Added,
    Updated,
    Rebuilt,
    Failed,
    Cancelled,
    TimedOut,
    /// Several addresses: the pages are opened one at a time.
    RunStarted,
    /// A run ended before its last page.
    RunStopped,
    /// A run ended; its summary.
    RunFinished,
    /// A game page was read: its pages by kind.
    GameListed,
    /// The list of games was read.
    CatalogueListed,
    /// A game page or the list of games gave no usable list.
    ListingFailed,
    /// Reading game pages to update games started.
    UpdateStarted,
    /// A site answered with an error code or not at all.
    Answer,
    /// The videos a game's pages show: a step of their download (`message`).
    PageVideos,
    /// The videos a game's pages show: one that was not kept, and why (`message`).
    PageVideoNotKept,
    /// A session reached a limit its site's rules file sets (`message` says which).
    Limit,
    /// "Check for changes" on an import ended: its counts (`changes`), and how it asked (`message`).
    ChangesChecked,
}

/// What "Check for changes" on an import found: counts of pages, never which.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangesCounts {
    #[serde(default)]
    changed: u64,
    #[serde(default)]
    new: u64,
    #[serde(default)]
    gone: u64,
    #[serde(default)]
    unchanged: u64,
    /// Pages that could not be checked or read again.
    #[serde(default)]
    failed: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportCounts {
    map_locations: u64,
    maps: u64,
    locations: u64,
    categories: u64,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RunCounts {
    added: u64,
    refreshed: u64,
    not_added: u64,
    not_started: u64,
    /// Addresses left out because no importer recognises them.
    left_out: u64,
}

/// The sites of a run's pages, each once, as `scheme://host[:port]`: no
/// paths and no queries.
fn run_hosts(pages: &[String]) -> String {
    const SHOWN: usize = 10;
    let mut hosts: Vec<String> = Vec::new();
    for page in pages {
        let Ok(url) = Url::parse(page.trim()) else {
            continue;
        };
        let host = site_address(&url);
        if !hosts.contains(&host) {
            hosts.push(host);
        }
    }
    let more = hosts.len().saturating_sub(SHOWN);
    hosts.truncate(SHOWN);
    let mut text = short(&hosts.join(", "));
    if more > 0 {
        text.push_str(&format!(" and {more} more"));
    }
    text
}

/// The site of the one page a report is about, as `scheme://host[:port]`.
fn report_host(report: &ImportReport) -> String {
    let pages = report.pages.as_deref().unwrap_or_default();
    if pages.is_empty() {
        "an unknown site".to_owned()
    } else {
        run_hosts(&pages[..1])
    }
}

/// The line a report about reading a list (a game's pages, or games) becomes.
/// "1 game", "2 games".
fn count(n: u64, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

fn listing_report_line(report: &ImportReport) -> (bool, String) {
    let host = report_host(report);
    let added = report.already_added.unwrap_or(0);
    match report.outcome {
        ImportOutcome::GameListed => {
            let mut kinds: Vec<(String, u64)> = report
                .kinds
                .iter()
                .flatten()
                .take(20)
                .map(|(kind, count)| (short(kind), *count))
                .collect();
            let maps = kinds
                .iter()
                .position(|(kind, _)| kind == "map")
                .map_or(0, |at| kinds.remove(at).1);
            let others = kinds
                .iter()
                .map(|(kind, count)| format!(", {count} of type {kind}"))
                .collect::<String>();
            (
                false,
                format!(
                    "Read the list of a game's pages from {host}: {} ({added} already added, {} new){others}",
                    count(maps, "map page", "map pages"),
                    maps.saturating_sub(added)
                ),
            )
        }
        ImportOutcome::CatalogueListed => (
            false,
            format!(
                "Read the list of games from {host}: {} ({added} already in the maps folder)",
                count(report.games.unwrap_or(0), "game", "games")
            ),
        ),
        ImportOutcome::UpdateStarted => {
            let pages = report.pages.as_deref().unwrap_or_default();
            (
                false,
                format!(
                    "Updating {} from {} site: reading {}, one at a time, from {}",
                    count(report.games.unwrap_or(0), "game", "games"),
                    if report.games == Some(1) {
                        "its"
                    } else {
                        "their"
                    },
                    count(pages.len() as u64, "game page", "game pages"),
                    if pages.is_empty() {
                        "no site (only the pages they were made from)".to_owned()
                    } else {
                        run_hosts(pages)
                    }
                ),
            )
        }
        _ => (
            true,
            format!(
                "Could not read a list of pages from {host}: {}",
                report.message.as_deref().map_or_else(String::new, short)
            ),
        ),
    }
}

/// The line a report about a run of several pages becomes.
fn run_report_line(report: &ImportReport) -> (bool, String) {
    let counts = report.run.as_ref();
    let left_out = counts.map_or(0, |counts| counts.left_out);
    let left_out = if left_out > 0 {
        format!(" | left out, as no importer recognises them: {left_out}")
    } else {
        String::new()
    };
    let figures = || {
        counts.map_or_else(String::new, |c| {
            format!(
                "{} added, {} refreshed, {} not added, {} not started",
                c.added, c.refreshed, c.not_added, c.not_started
            )
        })
    };
    match report.outcome {
        ImportOutcome::RunStarted => {
            let pages = report.pages.as_deref().unwrap_or_default();
            (
                false,
                format!(
                    "{} {} from {}{left_out}",
                    if report.update { "Updating" } else { "Adding" },
                    count(pages.len() as u64, "page", "pages"),
                    run_hosts(pages)
                ),
            )
        }
        ImportOutcome::RunStopped => (
            true,
            format!(
                "Stopped {} pages early: {} | {}",
                if report.update { "updating" } else { "adding" },
                report.message.as_deref().map_or_else(String::new, short),
                figures()
            ),
        ),
        _ => (
            false,
            format!(
                "{} pages ended: {}{left_out}",
                if report.update { "Updating" } else { "Adding" },
                figures()
            ),
        ),
    }
}

/// The line a site's answer that was an error code or no answer becomes:
/// the code and its reason, the address without its query, `Retry-After`,
/// a check page, why there was no answer, the rule and what came next.
fn answer_report_line(report: &ImportReport) -> (bool, String) {
    let importer = report
        .importer_id
        .as_deref()
        .map_or_else(|| "none".to_owned(), short);
    let Some(answer) = &report.answer else {
        return (
            true,
            format!("A site's answer for importer {importer} was not an error"),
        );
    };
    let page = page_address(&answer.url);
    let mut line = match answer.status {
        Some(status) => {
            let reason = answer
                .reason
                .as_deref()
                .filter(|reason| !reason.is_empty())
                .map_or_else(String::new, |reason| format!(" {}", short(reason)));
            format!("The site answered {status}{reason} for {page}")
        }
        None => format!(
            "No answer from {page}: {}",
            answer
                .network_error
                .as_deref()
                .map_or_else(|| "no reason given".to_owned(), short)
        ),
    };
    line.push_str(&format!(" (try {})", answer.attempt.max(1)));
    if let Some(retry_after) = &answer.retry_after {
        line.push_str(&format!(" | Retry-After: {}", short(retry_after)));
    }
    line.push_str(if answer.person_check {
        " | a page that asks to confirm the reader is a person"
    } else {
        " | not a check page"
    });
    line.push_str(&format!(" | rule: {}", short(&answer.rule)));
    line.push_str(&match answer.next.as_str() {
        "again" => format!(" | asking again in {} ms", answer.wait_ms),
        "stop" => " | the session stopped".to_owned(),
        _ => " | the page was not read".to_owned(),
    });
    line.push_str(&format!(" | importer {importer}"));
    (true, line)
}

/// The line of a step of downloading the videos a game's pages show.
fn page_videos_line(report: &ImportReport) -> (bool, String) {
    let pack = report
        .pack_id
        .as_deref()
        .map_or_else(|| "a game".to_owned(), short);
    let message = report
        .message
        .as_deref()
        .map_or_else(|| "no words given".to_owned(), short);
    (
        matches!(report.outcome, ImportOutcome::PageVideoNotKept),
        format!("Videos of the pages of {pack}: {message}"),
    )
}

/// The line an import report becomes.
fn import_report_line(report: &ImportReport) -> (bool, String) {
    let importer = report
        .importer_id
        .as_deref()
        .map_or_else(|| "unknown".to_owned(), short);
    let what = match report.outcome {
        ImportOutcome::Added => "added",
        ImportOutcome::Updated => "updated",
        ImportOutcome::Rebuilt => "rebuilt",
        ImportOutcome::Failed => "failed",
        ImportOutcome::Cancelled => "was cancelled",
        ImportOutcome::TimedOut => "timed out",
        ImportOutcome::RunStarted | ImportOutcome::RunStopped | ImportOutcome::RunFinished => {
            return run_report_line(report);
        }
        ImportOutcome::GameListed
        | ImportOutcome::CatalogueListed
        | ImportOutcome::ListingFailed
        | ImportOutcome::UpdateStarted => return listing_report_line(report),
        ImportOutcome::Answer => return answer_report_line(report),
        ImportOutcome::PageVideos | ImportOutcome::PageVideoNotKept => {
            return page_videos_line(report);
        }
        ImportOutcome::Limit => {
            return (
                false,
                format!(
                    "Session of importer {importer} reached a limit of the site's rules file | {}",
                    report.message.as_deref().map_or_else(String::new, short)
                ),
            );
        }
        ImportOutcome::ChangesChecked => return changes_report_line(report, &importer),
    };
    let mut line = format!("Import with importer {importer} {what}");
    if let Some(pack) = &report.pack_id {
        line.push_str(&format!(": pack {}", short(pack)));
        if let Some(map) = &report.map_id {
            line.push_str(&format!(", map {}", short(map)));
        }
    }
    if let Some(counts) = &report.counts {
        line.push_str(&format!(
            " | locations on this map: {} | in the game: maps {}, locations {}, types {}",
            counts.map_locations, counts.maps, counts.locations, counts.categories
        ));
    }
    if let Some(picture) = &report.picture {
        line.push_str(&match (picture.measured, picture.tiles) {
            (true, Some(tiles)) => format!(" | map picture: measured, {tiles} map images found"),
            (true, None) => " | map picture: measured".to_owned(),
            (false, _) => {
                " | map picture: not measured, sized from where the locations are".to_owned()
            }
        });
        if let Some(page) = &picture.page {
            line.push_str(&format!(
                " | measured from the page at zoom {}: {} map images, {} not there, {} next to them not seen, {}, {}",
                page.zoom,
                page.images,
                page.missing,
                page.unseen,
                if page.complete {
                    "complete"
                } else {
                    "not complete"
                },
                if page.used {
                    "used for the map's size"
                } else {
                    "not used"
                }
            ));
        }
        if let Some(note) = &picture.note {
            line.push_str(&format!(" ({})", short(note)));
        }
    }
    if let Some(message) = &report.message {
        line.push_str(&format!(" | {}", short(message)));
    }
    (
        matches!(
            report.outcome,
            ImportOutcome::Failed | ImportOutcome::TimedOut
        ),
        line,
    )
}

/// The line of "Check for changes": its counts and how it asked; a warning
/// when pages could not be checked or read again.
fn changes_report_line(report: &ImportReport, importer: &str) -> (bool, String) {
    let counts = report.changes.as_ref();
    let count = |pick: fn(&ChangesCounts) -> u64| counts.map_or(0, pick);
    let mut line = format!(
        "Checked for changes with importer {importer}{}: {} changed, {} new, {} gone, {} unchanged",
        report
            .pack_id
            .as_deref()
            .map_or_else(String::new, |pack| format!(": pack {}", short(pack))),
        count(|c| c.changed),
        count(|c| c.new),
        count(|c| c.gone),
        count(|c| c.unchanged),
    );
    let failed = count(|c| c.failed);
    if failed > 0 {
        line.push_str(&format!(", {failed} not checked"));
    }
    if let Some(message) = &report.message {
        line.push_str(&format!(" | {}", short(message)));
    }
    (failed > 0, line)
}

/// Records how an import ended in the activity log.
#[tauri::command]
pub async fn import_report(report: ImportReport) -> Result<(), String> {
    // The log is written off the main thread: a line is file work.
    blocking(move || {
        match import_report_line(&report) {
            (true, line) => activity::warn(Area::Import, line),
            (false, line) => activity::info(Area::Import, line),
        }
        Ok(())
    })
    .await
}

// ---------------------------------------------------------------------------
// The activity log

/// Lines the log viewer loads at most.
const LOG_LINES: usize = 2000;
const LOG_BYTES: u64 = 512 * 1024;

/// The most recent lines of the activity log, newest last.
#[tauri::command]
pub async fn activity_log_read() -> Result<RecentLog, String> {
    blocking(|| ActivityLog::global().read_recent(LOG_LINES, LOG_BYTES)).await
}

/// The gate of the web app's error lines (see `activity::ErrorGate`).
fn error_gate() -> &'static std::sync::Mutex<activity::ErrorGate> {
    static GATE: std::sync::OnceLock<std::sync::Mutex<activity::ErrorGate>> =
        std::sync::OnceLock::new();
    GATE.get_or_init(Default::default)
}

/// Writes an error of the web app to the activity log, with the screen it
/// came from (`level` "warn" or "error"): an identical line at most once a
/// minute, and at most twenty lines a minute in all. Answers whether it
/// was written.
#[tauri::command]
pub async fn app_log_error(level: String, screen: String, message: String) -> Result<bool, String> {
    blocking(move || {
        let level = if level == "warn" {
            activity::Level::Warn
        } else {
            activity::Level::Error
        };
        Ok(activity::web_error(
            &ActivityLog::global(),
            error_gate(),
            level,
            &screen,
            &message,
        ))
    })
    .await
}

/// "Save a problem report…": asks where to save one ZIP file with what
/// the app knows of a problem (see `problemreport.rs`), and saves it.
/// Null when the person closed the dialog. An app without downloads makes
/// the app's report only, whatever it is asked.
#[tauri::command]
pub async fn problem_report_save<R: Runtime>(
    window: Webview<R>,
    app: AppHandle<R>,
    library: LibraryState<'_>,
    suggested_name: String,
    ask: crate::problemreport::ProblemAsk,
) -> Result<Option<crate::problemreport::SavedProblemReport>, String> {
    use crate::problemreport::{self, AppFacts, HomeOut};
    let library = Arc::clone(&library);
    let dialog = file_dialog(&window, "Save a problem report")
        .set_file_name(safe_file_name_or(
            &suggested_name,
            "atlas-problem-report.zip",
        ))
        .add_filter("ZIP file", &["zip"]);
    let Some(path) = chosen_path(|done| dialog.save_file(done)).await? else {
        return Ok(None);
    };
    let info = app.package_info();
    let facts = AppFacts {
        name: info.name.clone(),
        version: info.version.to_string(),
        os: std::env::consts::OS.to_owned(),
        arch: std::env::consts::ARCH.to_owned(),
        web_view: tauri::webview_version().ok(),
    };
    blocking(move || {
        let lines = ActivityLog::global()
            .read_recent(problemreport::MAX_LOG_LINES, problemreport::MAX_LOG_BYTES)
            .map(|recent| recent.lines)
            .unwrap_or_default();
        let home = HomeOut::of_this_computer();
        let made_at = activity::timestamp(std::time::SystemTime::now());
        // An import's own parts: only in an app with downloads, of a game in the Library.
        #[cfg(feature = "downloads")]
        let pack = ask
            .import
            .as_ref()
            .and_then(|asked| library.pack_folder(&asked.pack_id));
        #[cfg(not(feature = "downloads"))]
        let pack: Option<PathBuf> = {
            let _ = &library;
            None
        };
        #[cfg(feature = "downloads")]
        let offline_report = match (&pack, ask.import.as_ref()) {
            (Some(dir), Some(asked)) if crate::offline::store::read_index(dir).is_some() => {
                let offline = asked.offline.clone().unwrap_or_default();
                let all = ActivityLog::global()
                    .read_recent(50_000, 16 << 20)
                    .map(|recent| recent.lines)
                    .unwrap_or_default();
                let home_text = std::env::var("USERPROFILE")
                    .or_else(|_| std::env::var("HOME"))
                    .ok();
                let log = crate::offline::store::Store::read(dir)
                    .map(|copy| {
                        crate::offline::report::offline_lines(
                            &all,
                            &asked.pack_id,
                            &copy,
                            home_text.as_deref(),
                        )
                    })
                    .unwrap_or_default();
                crate::offline::report::make(dir, &asked.pack_id, &offline, &log, &made_at)
                    .map(|made| made.zip)
                    .ok()
            }
            _ => None,
        };
        #[cfg(not(feature = "downloads"))]
        let offline_report: Option<Vec<u8>> = None;
        let import = if cfg!(feature = "downloads") && ask.import.is_some() {
            Some(problemreport::ImportParts {
                pack: pack.as_deref(),
                offline_report,
            })
        } else {
            None
        };
        let (bytes, files) = problemreport::make(&facts, &ask, &lines, import, &home, &made_at)?;
        problemreport::save(&path, &bytes)?;
        let name = path
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        activity::info(
            Area::App,
            format!(
                "Saved a problem report as {}: {} files{}",
                short(&name),
                files.len(),
                ask.import
                    .as_ref()
                    .filter(|_| cfg!(feature = "downloads"))
                    .map(|asked| format!(", with the import {}", short(&asked.pack_id)))
                    .unwrap_or_default()
            ),
        );
        Ok(Some(problemreport::SavedProblemReport {
            name,
            files,
            bytes: bytes.len() as u64,
        }))
    })
    .await
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    async fn the_shells_wait_answers_after_the_time_asked() {
        let started = std::time::Instant::now();
        super::app_wait(30).await.unwrap();
        assert!(started.elapsed() >= std::time::Duration::from_millis(30));
        assert_eq!(super::MAX_APP_WAIT_MS, 600_000);
    }

    use super::*;
    use crate::tiles::store::tests::TempDir;

    #[test]
    fn opens_only_web_links() {
        assert!(external_url("https://example.com/guide?x=1#y").is_some());
        assert!(external_url("http://example.com/").is_some());
        for bad in [
            "javascript:alert(1)",
            "file:///etc/passwd",
            "atlas-pack://localhost/demo/manifest.json",
            "tauri://localhost/",
            "mailto:someone@example.com",
            "data:text/html,hi",
            "ftp://example.com/",
            "not a url",
        ] {
            assert!(external_url(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn logs_what_a_check_for_changes_found_without_its_pages() {
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":"wiki","outcome":"changes-checked","packId":"lantern-quest",
                "changes":{"changed":12,"new":3,"gone":1,"unchanged":840},
                "message":"asked by revision ids"}"#,
        )
        .unwrap();
        assert_eq!(
            import_report_line(&report),
            (
                false,
                "Checked for changes with importer wiki: pack lantern-quest: 12 changed, 3 new, 1 gone, 840 unchanged | asked by revision ids"
                    .to_owned()
            )
        );
        let failed: ImportReport = serde_json::from_str(
            r#"{"importerId":"wiki","outcome":"changes-checked","changes":{"failed":2}}"#,
        )
        .unwrap();
        let (warning, line) = import_report_line(&failed);
        assert!(warning);
        assert!(line.ends_with("0 unchanged, 2 not checked"), "{line}");
    }

    #[test]
    fn logs_a_limit_a_session_reached() {
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":"wiki","outcome":"limit","message":"the session holds 40 pages"}"#,
        )
        .unwrap();
        assert_eq!(
            import_report_line(&report),
            (
                false,
                "Session of importer wiki reached a limit of the site's rules file | the session holds 40 pages"
                    .to_owned()
            )
        );
    }

    #[test]
    fn logs_page_addresses_and_import_reports_without_page_data() {
        assert_eq!(
            page_address("https://maps.example.com:8443/game/map?token=secret#x"),
            "https://maps.example.com:8443/game/map"
        );
        assert_eq!(page_address("nonsense"), "an address that is not a URL");
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":"demo-maps","outcome":"added","packId":"test-valley","mapId":"test-valley:map:east",
                "counts":{"mapLocations":4,"maps":1,"locations":4,"categories":3}}"#,
        )
        .unwrap();
        let (warn, line) = import_report_line(&report);
        assert!(!warn);
        assert_eq!(
            line,
            "Import with importer demo-maps added: pack test-valley, map test-valley:map:east | locations on this map: 4 | in the game: maps 1, locations 4, types 3"
        );
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":"demo-maps","outcome":"updated","packId":"test-valley",
                "picture":{"measured":true,"tiles":40}}"#,
        )
        .unwrap();
        assert!(import_report_line(&report)
            .1
            .ends_with("updated: pack test-valley | map picture: measured, 40 map images found"));
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":"demo-maps","outcome":"added","packId":"test-valley",
                "picture":{"measured":false,"note":"the image server could\nnot be asked"}}"#,
        )
        .unwrap();
        assert!(import_report_line(&report).1.ends_with(
            "| map picture: not measured, sized from where the locations are (the image server could not be asked)"
        ));
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":"demo-maps","outcome":"updated","packId":"test-valley",
                "picture":{"measured":true,"tiles":16,"note":"Measured from the page",
                  "page":{"zoom":10,"images":16,"missing":4,"unseen":2,"complete":false,"used":true}}}"#,
        )
        .unwrap();
        assert!(import_report_line(&report).1.ends_with(
            "| map picture: measured, 16 map images found | measured from the page at zoom 10: 16 map images, 4 not there, 2 next to them not seen, not complete, used for the map's size (Measured from the page)"
        ));
        let report: ImportReport = serde_json::from_str(
            r#"{"outcome":"timed-out","message":"The page did not provide\nthe map data"}"#,
        )
        .unwrap();
        let (warn, line) = import_report_line(&report);
        assert!(warn);
        assert!(line.ends_with("timed out | The page did not provide the map data"));
        assert!(serde_json::from_str::<ImportReport>(r#"{"outcome":"pwned"}"#).is_err());
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":null,"outcome":"page-videos","packId":"thornwood",
                "message":"Kept “The bridge” from clips.example.org, 21 MB, for 2 pages"}"#,
        )
        .unwrap();
        assert_eq!(
            import_report_line(&report),
            (
                false,
                "Videos of the pages of thornwood: Kept “The bridge” from clips.example.org, 21 MB, for 2 pages".to_owned()
            )
        );
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":null,"outcome":"page-video-not-kept","packId":"thornwood",
                "message":"Not kept “The ford”: the site asked for a sign-in.\nIt stays a link."}"#,
        )
        .unwrap();
        let (warn, line) = import_report_line(&report);
        assert!(warn);
        assert!(line.ends_with("the site asked for a sign-in. It stays a link."));
    }

    #[test]
    fn logs_a_sites_answer_with_its_code_and_rule_without_the_query() {
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":"demo-wiki","outcome":"answer","message":"The site answered 429",
                "answer":{"url":"https://wiki.example.org/w/Page?token=secret","status":429,
                  "reason":"Too Many Requests","retryAfter":"120","personCheck":false,
                  "networkError":null,"rule":"429 Too Many Requests in Settings, as shipped: pause the session",
                  "next":"again","waitMs":120000,"attempt":1}}"#,
        )
        .unwrap();
        assert_eq!(
            import_report_line(&report),
            (
                true,
                "The site answered 429 Too Many Requests for https://wiki.example.org/w/Page (try 1) | Retry-After: 120 | not a check page | rule: 429 Too Many Requests in Settings, as shipped: pause the session | asking again in 120000 ms | importer demo-wiki".to_owned()
            )
        );
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":"demo-wiki","outcome":"answer",
                "answer":{"url":"https://wiki.example.org/w/Other","status":null,"reason":null,
                  "retryAfter":null,"personCheck":false,"networkError":"The site did not answer in time.",
                  "rule":"No answer in Settings: try again","next":"skip","waitMs":0,"attempt":3}}"#,
        )
        .unwrap();
        assert_eq!(
            import_report_line(&report).1,
            "No answer from https://wiki.example.org/w/Other: The site did not answer in time. (try 3) | not a check page | rule: No answer in Settings: try again | the page was not read | importer demo-wiki"
        );
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":null,"outcome":"answer",
                "answer":{"url":"https://wiki.example.org/","status":403,"reason":"Forbidden",
                  "retryAfter":null,"personCheck":true,"networkError":null,
                  "rule":"a page that asks to confirm you are a person, fixed in this app: stop the session",
                  "next":"stop","waitMs":0,"attempt":1}}"#,
        )
        .unwrap();
        assert!(import_report_line(&report).1.ends_with(
            "| a page that asks to confirm the reader is a person | rule: a page that asks to confirm you are a person, fixed in this app: stop the session | the session stopped | importer none"
        ));
    }

    #[test]
    fn logs_game_pages_and_updates_with_hosts_and_kinds_only() {
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":"demo-maps","outcome":"game-listed","pages":["https://maps.example.com/game?token=secret"],
                "kinds":{"map":3,"guides":17,"checklist\nx":1},"alreadyAdded":2}"#,
        )
        .unwrap();
        assert_eq!(
            import_report_line(&report),
            (
                false,
                "Read the list of a game's pages from https://maps.example.com: 3 map pages (2 already added, 1 new), 1 of type checklist x, 17 of type guides".to_owned()
            )
        );
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":"demo-maps","outcome":"catalogue-listed","pages":["https://maps.example.com/"],"games":274,"alreadyAdded":3}"#,
        )
        .unwrap();
        assert_eq!(
            import_report_line(&report).1,
            "Read the list of games from https://maps.example.com: 274 games (3 already in the maps folder)"
        );
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":null,"outcome":"update-started","games":2,"pages":["https://maps.example.com/a","https://maps.example.com/b/c"]}"#,
        )
        .unwrap();
        assert_eq!(
            import_report_line(&report).1,
            "Updating 2 games from their site: reading 2 game pages, one at a time, from https://maps.example.com"
        );
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":null,"outcome":"run-started","update":true,"pages":["https://maps.example.com/a"]}"#,
        )
        .unwrap();
        assert_eq!(
            import_report_line(&report).1,
            "Updating 1 page from https://maps.example.com"
        );
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":"demo-maps","outcome":"listing-failed","pages":["https://maps.example.com/a"],"message":"No list."}"#,
        )
        .unwrap();
        assert_eq!(
            import_report_line(&report),
            (
                true,
                "Could not read a list of pages from https://maps.example.com: No list.".to_owned()
            )
        );
    }

    #[test]
    fn logs_runs_with_hosts_only() {
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":null,"outcome":"run-started","run":{"leftOut":1},"pages":[
                "https://maps.example.com/world/one?token=secret",
                "https://maps.example.com/world/two#x",
                "http://127.0.0.1:4432/demo-maps/a/b",
                "not a url"]}"#,
        )
        .unwrap();
        assert_eq!(
            import_report_line(&report),
            (
                false,
                "Adding 4 pages from https://maps.example.com, http://127.0.0.1:4432 | left out, as no importer recognises them: 1".to_owned()
            )
        );
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":null,"outcome":"run-stopped","message":"Two pages in a row\ndid not provide their data.",
                "run":{"added":1,"refreshed":0,"notAdded":2,"notStarted":3}}"#,
        )
        .unwrap();
        assert_eq!(
            import_report_line(&report),
            (
                true,
                "Stopped adding pages early: Two pages in a row did not provide their data. | 1 added, 0 refreshed, 2 not added, 3 not started".to_owned()
            )
        );
        let report: ImportReport = serde_json::from_str(
            r#"{"importerId":null,"outcome":"run-finished","run":{"added":4,"refreshed":1,"notAdded":1}}"#,
        )
        .unwrap();
        assert_eq!(
            import_report_line(&report),
            (
                false,
                "Adding pages ended: 4 added, 1 refreshed, 1 not added, 0 not started".to_owned()
            )
        );
        let many: Vec<String> = (0..12)
            .map(|i| format!("https://site{i}.example.com/x"))
            .collect();
        assert!(run_hosts(&many).ends_with("https://site9.example.com and 2 more"));
    }

    #[test]
    fn suggests_safe_file_names() {
        assert_eq!(
            safe_file_name("atlas-demo-2026-11-10.json"),
            "atlas-demo-2026-11-10.json"
        );
        assert_eq!(safe_file_name("../../etc/passwd"), "etcpasswd");
        assert_eq!(safe_file_name("..."), "atlas-progress.json");
        assert_eq!(safe_file_name("a\\b:c.json"), "abc.json");
    }

    #[test]
    fn the_trial_report_is_saved_as_text() {
        assert_eq!(TRIAL_REPORT_FILE.save_title, "Save the 3D trial report");
        assert_eq!(TRIAL_REPORT_FILE.extensions, ["txt"]);
        assert_eq!(
            safe_file_name_or(
                "atlas-3d-trial-2026-11-23.txt",
                TRIAL_REPORT_FILE.fallback_name
            ),
            "atlas-3d-trial-2026-11-23.txt"
        );
        assert_eq!(
            safe_file_name_or("..", TRIAL_REPORT_FILE.fallback_name),
            "atlas-3d-trial.txt"
        );
    }

    #[test]
    fn names_and_reads_list_files_as_lists() {
        assert_eq!(
            safe_file_name_or("Flame build.atlaslist", LIST_FILE.fallback_name),
            "Flame build.atlaslist"
        );
        assert_eq!(
            safe_file_name_or("../..", LIST_FILE.fallback_name),
            "atlas-list.atlaslist"
        );
        let binary = [0xff_u8, 0xfe, 0x00].as_slice();
        assert_eq!(
            read_text_stream_as("photo.jpg".into(), binary, LIST_FILE.what).unwrap_err(),
            "photo.jpg is not a text file, so it is not an Atlas list."
        );
        let opened =
            read_text_stream_as("a.atlaslist".into(), b"{}".as_slice(), LIST_FILE.what).unwrap();
        assert_eq!(opened.contents, "{}");
    }

    #[test]
    fn writes_and_reads_progress_files() {
        let dir = TempDir::new("files");
        let path = dir.0.join("progress.json");
        write_text(&path, "{\"format\":\"atlas-progress\"}").unwrap();
        let opened = read_text(&path).unwrap();
        assert_eq!(opened.name, "progress.json");
        assert_eq!(opened.contents, "{\"format\":\"atlas-progress\"}");

        fs::write(dir.0.join("binary.json"), [0xff, 0xfe, 0x00]).unwrap();
        assert!(read_text(&dir.0.join("binary.json"))
            .unwrap_err()
            .contains("not a text file"));
        assert!(read_text(&dir.0.join("missing.json")).is_err());
        assert!(write_text(&dir.0.join("no/such/dir/x.json"), "x").is_err());
    }

    /// Android's save and open screens give `content://` addresses, which
    /// are read and written as streams; paths and `file:` URLs are used as
    /// on a desktop.
    #[test]
    fn reads_and_writes_progress_files_as_streams() {
        let content = FilePath::Url(
            Url::parse("content://com.android.providers.downloads.documents/document/42").unwrap(),
        );
        assert!(content_address(&content).is_some());
        let local = FilePath::Url(Url::parse("file:///home/test/progress.json").unwrap());
        assert!(content_address(&local).is_none());
        assert!(content_address(&FilePath::Path(PathBuf::from("/home/test/p.json"))).is_none());

        let mut written = Vec::new();
        write_stream(&mut written, b"{\"format\":\"atlas-progress\"}").unwrap();
        let opened = read_text_stream("progress.json".into(), written.as_slice()).unwrap();
        assert_eq!(opened.name, "progress.json");
        assert_eq!(opened.contents, "{\"format\":\"atlas-progress\"}");

        let binary: &[u8] = &[0xff, 0xfe, 0x00];
        assert!(read_text_stream("photo.jpg".into(), binary)
            .unwrap_err()
            .contains("photo.jpg is not a text file"));
        // Read no further than the limit, whatever the stream holds.
        let huge = std::io::Read::take(std::io::repeat(b' '), MAX_OPEN_BYTES + 10);
        assert!(read_text_stream("big.json".into(), huge)
            .unwrap_err()
            .contains("too large"));
    }

    /// Images another Atlas app or an earlier version downloaded, which every
    /// build counts and deletes, also one without downloads.
    mod images_on_disk {
        use std::path::Path;

        use super::*;
        use crate::{library::BundledPack, packs::PackRegistry, settings::SettingsFile};

        /// A pack "My Game" whose one map's levels 0 and 1 come from a
        /// remote source, with three images, a status file and the record
        /// of an unfinished download on disk, as a download leaves them.
        fn write_downloaded_pack(dir: &Path, id: &str) {
            fs::create_dir_all(dir).unwrap();
            fs::write(
                dir.join("manifest.json"),
                format!(
                    r#"{{"schemaVersion":1,"gameId":"{id}","title":"My Game","packVersion":"1.0.0","gamePatch":"1","attribution":[],"idMigrations":{{}}}}"#
                ),
            )
            .unwrap();
            fs::write(
                dir.join("maps.json"),
                format!(r#"[{{"id":"{id}:map:a","name":"Island","width":512,"height":512}}]"#),
            )
            .unwrap();
            fs::write(
                dir.join("layers.json"),
                format!(
                    r#"[{{"id":"{id}:layer:a","mapId":"{id}:map:a","name":"Surface","minZoom":0,"maxZoom":1,"tileSize":256,
                      "tiles":{{"type":"xyz","url":"tiles/a/{{z}}/{{x}}/{{y}}.png","remote":{{
                        "urlTemplate":"https://tiles.invalid/{{z}}/{{x}}/{{y}}.png",
                        "levels":[{{"z":1,"sourceZ":1,"offsetX":0,"offsetY":0}}]}}}}}}]"#
                ),
            )
            .unwrap();
            fs::write(dir.join("locations.json"), "[]").unwrap();
            for tile in ["0/0/0", "1/0/0", "1/1/0"] {
                let path = dir.join(format!("tiles/a/{tile}.png"));
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::write(path, b"\x89PNG image").unwrap();
            }
            fs::create_dir_all(dir.join("offline-tiles")).unwrap();
            fs::write(dir.join("offline-tiles/a.json"), "{}").unwrap();
            fs::create_dir_all(dir.join(".atlas")).unwrap();
            fs::write(
                dir.join(".atlas/download-job.json"),
                format!(r#"{{"packId":"{id}","detail":"full","stopReason":"closed"}}"#),
            )
            .unwrap();
        }

        fn setup(dir: &TempDir) -> (Arc<Library>, Downloads) {
            let registry = PackRegistry::default();
            let library = Arc::new(Library::new(
                SettingsFile::new(dir.0.join("shared")),
                registry.clone(),
                Vec::<BundledPack>::new(),
                Vec::new(),
            ));
            let downloads = crate::downloads::for_tests(&registry, dir.0.join("data"));
            (library, downloads)
        }

        #[tokio::test(flavor = "multi_thread")]
        async fn counts_and_deletes_images_another_app_downloaded() {
            let dir = TempDir::new("images-on-disk");
            let (library, downloads) = setup(&dir);
            let pack = library.maps_folder().join("my-game");
            write_downloaded_pack(&pack, "my-game");
            library.scan();

            let info = images_info(Arc::clone(&library), downloads.clone(), "my-game".into())
                .await
                .unwrap();
            assert_eq!((info.count.files, info.downloading), (3, false));
            let deleted = delete_images(Arc::clone(&library), downloads.clone(), "my-game".into())
                .await
                .unwrap();
            assert_eq!((deleted.files, deleted.left), (3, 0));
            assert!(!pack.join("tiles").exists());
            assert!(!pack.join("offline-tiles").exists());
            assert!(!pack.join(".atlas/download-job.json").exists());
            assert!(pack.join("manifest.json").exists(), "the pack stays");
            assert!(pack.join("layers.json").exists());

            delete_pack(Arc::clone(&library), downloads.clone(), "my-game".into())
                .await
                .unwrap();
            assert!(!pack.exists());
            assert!(library.scan().packs.is_empty());
        }

        #[tokio::test(flavor = "multi_thread")]
        async fn deletes_a_pack_that_nothing_downloads() {
            let dir = TempDir::new("images-on-disk-pack");
            let (library, downloads) = setup(&dir);
            let pack = library.maps_folder().join("my-game");
            write_downloaded_pack(&pack, "my-game");
            library.scan();
            assert!(downloads.active_packs().is_empty());
            assert!(!downloads.is_active("my-game"));
            assert!(downloads.stop_and_wait("my-game", Duration::ZERO).await);
            delete_pack(Arc::clone(&library), downloads.clone(), "my-game".into())
                .await
                .unwrap();
            assert!(!pack.exists());
            // Nothing to delete for a pack that is gone or not listed.
            for id in ["my-game", "../my-game", ""] {
                let error = delete_images(Arc::clone(&library), downloads.clone(), id.into())
                    .await
                    .unwrap_err();
                assert!(error.contains("not in the list"), "{id}: {error}");
            }
        }
    }

    #[cfg(feature = "downloads")]
    mod deleting {
        use std::path::Path;

        use super::*;
        use crate::{
            library::{BundledPack, PackLock},
            packs::PackRegistry,
            settings::SettingsFile,
            tiles::{
                download::{
                    tests::{ensure_crypto, Handler, MockServer, Reply},
                    Settings,
                },
                manager::JobState,
                pyramid::Detail,
            },
        };

        fn tile() -> Vec<u8> {
            let image = image::RgbImage::from_pixel(256, 256, image::Rgb([10, 20, 30]));
            let mut out = std::io::Cursor::new(Vec::new());
            image.write_to(&mut out, image::ImageFormat::Png).unwrap();
            out.into_inner()
        }

        /// Answers every tile after a while, so a download takes some seconds.
        fn slow_server() -> Handler {
            let tile = tile();
            Arc::new(move |_, _| Reply::image(tile.clone()).delayed(Duration::from_millis(60)))
        }

        /// A pack "My Game" with one 4096 px map whose levels 3 and 4 come
        /// from the mock server (320 images), a place and a checklist.
        fn write_pack(dir: &Path, id: &str, server: &MockServer) {
            fs::create_dir_all(dir).unwrap();
            fs::write(
                dir.join("manifest.json"),
                format!(
                    r#"{{"schemaVersion":2,"gameId":"{id}","title":"My Game","packVersion":"1.0.0","gamePatch":"1","attribution":[],"idMigrations":{{}},
                      "contents":{{"maps":[{{"id":"{id}:map:a","name":"Island","layers":[{{"id":"{id}:layer:a","name":"Surface","tiles":"xyz"}}]}}]}}}}"#
                ),
            )
            .unwrap();
            fs::write(
                dir.join("maps.json"),
                format!(r#"[{{"id":"{id}:map:a","name":"Island","width":4096,"height":4096}}]"#),
            )
            .unwrap();
            let template = server.url("/remote/{z}/{x}/{y}.png");
            fs::write(
                dir.join("layers.json"),
                format!(
                    r#"[{{"id":"{id}:layer:a","mapId":"{id}:map:a","name":"Surface","minZoom":0,"maxZoom":4,"tileSize":256,
                      "tiles":{{"type":"xyz","url":"tiles/a/{{z}}/{{x}}/{{y}}.png","remote":{{
                        "urlTemplate":"{template}",
                        "levels":[{{"z":3,"sourceZ":3,"offsetX":0,"offsetY":0}},
                                  {{"z":4,"sourceZ":4,"offsetX":0,"offsetY":0}}]}}}}}}]"#
                ),
            )
            .unwrap();
            fs::write(dir.join("locations.json"), "[]").unwrap();
            fs::write(dir.join("checklists.json"), "[]").unwrap();
        }

        struct Setup {
            dir: TempDir,
            registry: PackRegistry,
            library: Arc<Library>,
            manager: Arc<DownloadManager>,
            downloads: Downloads,
        }

        fn setup(name: &str, bundled: Vec<BundledPack>) -> Setup {
            let dir = TempDir::new(name);
            let registry = PackRegistry::default();
            let library = Arc::new(Library::new(
                SettingsFile::new(dir.0.join("shared")),
                registry.clone(),
                bundled,
                Vec::new(),
            ));
            let manager = Arc::new(DownloadManager::with_settings(
                dir.0.join("data"),
                registry.clone(),
                Settings {
                    delay: Duration::from_millis(1),
                    ..Settings::default()
                },
            ));
            Setup {
                dir,
                registry,
                library,
                downloads: Downloads::new(Arc::clone(&manager)),
                manager,
            }
        }

        async fn wait_for_images(s: &Setup, id: &str, at_least: u64) {
            for _ in 0..400 {
                if s.manager
                    .snapshot(id)
                    .is_some_and(|job| job.saved >= at_least)
                {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
            panic!("no images were downloaded");
        }

        fn hidden_entries(dir: &Path) -> Vec<String> {
            fs::read_dir(dir)
                .unwrap()
                .flatten()
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
                .filter(|name| name.starts_with('.'))
                .collect()
        }

        #[tokio::test(flavor = "multi_thread")]
        async fn map_pack_files_wait_for_a_running_download() {
            ensure_crypto();
            let server = MockServer::start(slow_server()).await;
            let s = setup("packfile-downloading", Vec::new());
            let pack = s.library.maps_folder().join("my-game");
            write_pack(&pack, "my-game", &server);
            s.library.scan();
            s.manager.start("my-game", Detail::Full).unwrap();
            wait_for_images(&s, "my-game", 1).await;
            let file = s.dir.0.join("my-game.atlaspack");
            let error = packfile::shell::export_pack(
                &s.library,
                &s.downloads,
                "my-game",
                &AppInfo::default(),
                Detail::Overview,
                &file,
                &mut |_| {},
                &|| false,
            )
            .unwrap_err();
            assert!(error.message().contains("downloading"), "{error:?}");
            assert!(!file.exists());
            let header: packfile::Header = serde_json::from_value(serde_json::json!({
                "format": "atlas-pack-file", "version": 1, "packId": "my-game", "title": "My Game",
                "packVersion": "1.0.0", "detail": "overview", "exportedAt": "2026-11-11T10:00:00Z",
                "exportedBy": {"name": "Atlas", "version": "0.3.5", "platform": "linux"},
                "pack": {"id": "my-game", "title": "My Game", "packVersion": "1.0.0", "schemaVersion": 2},
                "source": {"kind": "unknown"}, "contents": {},
                "images": {"detail": "overview", "files": 0, "bytes": 0, "layers": []},
                "files": 0, "bytes": 0
            }))
            .unwrap();
            let error =
                packfile::shell::check_import(&s.library, &s.downloads, &header).unwrap_err();
            assert!(error.contains("downloading"), "{error}");
            s.manager.cancel("my-game").unwrap();
        }

        #[tokio::test(flavor = "multi_thread")]
        async fn deletes_a_pack_while_its_download_runs() {
            ensure_crypto();
            let server = MockServer::start(slow_server()).await;
            let s = setup("delete-running", Vec::new());
            let maps = s.library.maps_folder();
            let pack = maps.join("my-game");
            write_pack(&pack, "my-game", &server);
            s.library.scan();
            s.manager.start("my-game", Detail::Full).unwrap();
            wait_for_images(&s, "my-game", 3).await;
            assert!(s.manager.is_active("my-game"));

            let info = images_info(
                Arc::clone(&s.library),
                s.downloads.clone(),
                "my-game".into(),
            )
            .await
            .unwrap();
            assert!(info.downloading);
            assert!(info.count.files >= 3);

            let deleted = delete_pack(
                Arc::clone(&s.library),
                s.downloads.clone(),
                "my-game".into(),
            )
            .await
            .unwrap();
            assert!(deleted.complete);
            assert!(!pack.exists(), "the pack folder is gone");
            assert!(hidden_entries(&maps).is_empty(), "nothing left behind");
            assert!(s.registry.root("my-game").is_none(), "no longer served");
            assert!(s.library.scan().packs.is_empty());
            // The download is stopped and forgotten, and makes no more requests.
            assert!(!s.manager.is_active("my-game"));
            assert!(s.manager.snapshot("my-game").is_none());
            let seen = server.seen().len();
            tokio::time::sleep(Duration::from_millis(300)).await;
            assert_eq!(server.seen().len(), seen);
            assert!(!pack.exists(), "the stopped job wrote nothing afterwards");
            // It is not there to delete again.
            let again = delete_pack(
                Arc::clone(&s.library),
                s.downloads.clone(),
                "my-game".into(),
            )
            .await
            .unwrap_err();
            assert!(again.contains("not in the list"), "{again}");
        }

        #[tokio::test(flavor = "multi_thread")]
        async fn deletes_a_pack_whose_download_stopped_part_way() {
            ensure_crypto();
            let refusing = MockServer::start(Arc::new(|_, _| Reply::status(403))).await;
            let s = setup("delete-stopped", Vec::new());
            let pack = s.library.maps_folder().join("my-game");
            write_pack(&pack, "my-game", &refusing);
            s.library.scan();
            s.manager.start("my-game", Detail::Full).unwrap();
            for _ in 0..200 {
                if !s.manager.is_active("my-game") {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
            assert_eq!(
                s.manager.snapshot("my-game").unwrap().state,
                JobState::Stopped
            );
            assert!(pack.join(".atlas/download-job.json").exists());
            delete_pack(
                Arc::clone(&s.library),
                s.downloads.clone(),
                "my-game".into(),
            )
            .await
            .unwrap();
            assert!(!pack.exists());
            assert!(s.manager.snapshot("my-game").is_none());
        }

        #[tokio::test(flavor = "multi_thread")]
        async fn refuses_packs_it_may_not_delete_without_stopping_their_download() {
            ensure_crypto();
            let server = MockServer::start(slow_server()).await;
            let s = setup("delete-refused", Vec::new());
            // A pack opened from another folder: only removed from the list.
            let elsewhere = s.dir.0.join("USB drive/My Game");
            write_pack(&elsewhere, "my-game", &server);
            s.library.add_pack_location(&elsewhere).unwrap();
            s.library.scan();
            s.manager.start("my-game", Detail::Full).unwrap();
            let error = delete_pack(
                Arc::clone(&s.library),
                s.downloads.clone(),
                "my-game".into(),
            )
            .await
            .unwrap_err();
            assert!(error.contains("Remove from list"), "{error}");
            assert!(s.manager.is_active("my-game"), "its download goes on");
            assert!(elsewhere.join("manifest.json").exists());
            assert!(s.manager.stop_and_wait("my-game", STOP_TIMEOUT).await);

            // Ids that are not listed, or try to leave the maps folder.
            for id in ["../my-game", "..", "my-game/..", "", "C:\\Windows"] {
                let error = delete_pack(Arc::clone(&s.library), s.downloads.clone(), id.into())
                    .await
                    .unwrap_err();
                assert!(error.contains("not in the list"), "{id}: {error}");
                assert!(
                    delete_images(Arc::clone(&s.library), s.downloads.clone(), id.into())
                        .await
                        .is_err()
                );
            }
            assert!(elsewhere.join("manifest.json").exists());
        }

        #[tokio::test(flavor = "multi_thread")]
        async fn says_so_when_another_app_holds_the_pack() {
            ensure_crypto();
            let server = MockServer::start(slow_server()).await;
            let s = setup("delete-other-app", Vec::new());
            let pack = s.library.maps_folder().join("my-game");
            write_pack(&pack, "my-game", &server);
            fs::create_dir_all(pack.join("tiles/a/3/0")).unwrap();
            fs::write(pack.join("tiles/a/3/0/0.png"), tile()).unwrap();
            s.library.scan();
            // The other Atlas app (viewer or importer) is downloading into it.
            let other_app = PackLock::acquire(&pack).unwrap();
            let error = delete_pack(
                Arc::clone(&s.library),
                s.downloads.clone(),
                "my-game".into(),
            )
            .await
            .unwrap_err();
            assert!(error.contains("Another Atlas window or app"), "{error}");
            let error = delete_images(
                Arc::clone(&s.library),
                s.downloads.clone(),
                "my-game".into(),
            )
            .await
            .unwrap_err();
            assert!(error.contains("Another Atlas window or app"), "{error}");
            assert!(pack.join("manifest.json").exists());
            assert!(pack.join("tiles/a/3/0/0.png").exists());
            assert!(s.registry.root("my-game").is_some(), "still listed");
            drop(other_app);
            delete_pack(
                Arc::clone(&s.library),
                s.downloads.clone(),
                "my-game".into(),
            )
            .await
            .unwrap();
            assert!(!pack.exists());
        }

        #[tokio::test(flavor = "multi_thread")]
        async fn deletes_downloaded_images_while_a_download_runs() {
            ensure_crypto();
            let server = MockServer::start(slow_server()).await;
            let s = setup("delete-images-running", Vec::new());
            let pack = s.library.maps_folder().join("my-game");
            write_pack(&pack, "my-game", &server);
            fs::create_dir_all(pack.join("import")).unwrap();
            fs::write(pack.join("import/index.json"), "{}").unwrap();
            s.library.scan();
            s.manager.start("my-game", Detail::Full).unwrap();
            wait_for_images(&s, "my-game", 3).await;

            let deleted = delete_images(
                Arc::clone(&s.library),
                s.downloads.clone(),
                "my-game".into(),
            )
            .await
            .unwrap();
            assert!(deleted.files >= 3);
            assert_eq!(deleted.left, 0);
            assert!(!pack.join("tiles").exists(), "every image is gone");
            assert!(!pack.join("offline-tiles").exists());
            assert!(!pack.join(".atlas/download-job.json").exists());
            for kept in [
                "manifest.json",
                "maps.json",
                "layers.json",
                "locations.json",
                "checklists.json",
                "import/index.json",
            ] {
                assert!(pack.join(kept).exists(), "{kept} is kept");
            }
            let manifest: serde_json::Value =
                serde_json::from_str(&fs::read_to_string(pack.join("manifest.json")).unwrap())
                    .unwrap();
            assert!(manifest["contents"]["maps"][0]["layers"][0]
                .get("images")
                .is_none());
            assert_eq!(manifest["title"], "My Game");
            assert!(!s.manager.is_active("my-game"));
            assert!(s.manager.snapshot("my-game").is_none());
            let seen = server.seen().len();
            tokio::time::sleep(Duration::from_millis(300)).await;
            assert_eq!(server.seen().len(), seen, "no requests after stopping");
            // Still listed, and it can be downloaded again from the start.
            assert_eq!(s.library.scan().packs.len(), 1);
            let info = images_info(
                Arc::clone(&s.library),
                s.downloads.clone(),
                "my-game".into(),
            )
            .await
            .unwrap();
            assert_eq!((info.count.files, info.downloading), (0, false));
            let plan = s.manager.plan_info("my-game").unwrap();
            assert!(plan.unfinished.is_none());
            assert_eq!(plan.options.last().unwrap().remaining, 320);
        }

        #[tokio::test(flavor = "multi_thread")]
        async fn deletes_the_images_of_a_bundled_pack_in_the_maps_folder() {
            ensure_crypto();
            let server = MockServer::start(slow_server()).await;
            let resources = TempDir::new("delete-images-bundled-src");
            let shipped = resources.0.join("my-game");
            write_pack(&shipped, "my-game", &server);
            // One image comes with the app.
            fs::create_dir_all(shipped.join("tiles/a/0/0")).unwrap();
            fs::write(shipped.join("tiles/a/0/0/0.png"), tile()).unwrap();
            let s = setup(
                "delete-images-bundled",
                vec![BundledPack {
                    id: "my-game".into(),
                    path: shipped.clone(),
                    downloadable: true,
                }],
            );
            s.library.start();
            let pack = s.library.maps_folder().join("my-game");
            assert!(pack.join("tiles/a/0/0/0.png").exists(), "installed");
            // A finished download. The slow server takes about ten seconds for
            // the 320 images at best, and three times that on a busy machine,
            // so the wait ends at a time, not after a count of short sleeps.
            s.manager.start("my-game", Detail::Full).unwrap();
            let give_up = std::time::Instant::now() + Duration::from_secs(120);
            while s.manager.is_active("my-game") && std::time::Instant::now() < give_up {
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
            assert_eq!(s.manager.snapshot("my-game").unwrap().state, JobState::Done);
            assert!(pack.join("offline-tiles/a.json").exists());
            let info = images_info(
                Arc::clone(&s.library),
                s.downloads.clone(),
                "my-game".into(),
            )
            .await
            .unwrap();
            // 320 downloaded and 20 built below them (levels 0 to 2), less the
            // one that came with the app.
            assert_eq!(info.count.files, 320 + 16 + 4 + 1 - 1);

            let deleted = delete_images(
                Arc::clone(&s.library),
                s.downloads.clone(),
                "my-game".into(),
            )
            .await
            .unwrap();
            assert_eq!(deleted.files, info.count.files);
            assert!(
                pack.join("tiles/a/0/0/0.png").exists(),
                "what came with the app stays"
            );
            assert!(!pack.join("tiles/a/4").exists());
            assert!(!pack.join("offline-tiles").exists());
            assert!(pack.join("manifest.json").exists());
            assert!(s.manager.snapshot("my-game").is_none());
            // The pack itself still cannot be deleted: it comes with the app.
            let error = delete_pack(
                Arc::clone(&s.library),
                s.downloads.clone(),
                "my-game".into(),
            )
            .await
            .unwrap_err();
            assert!(error.contains("comes with the app"), "{error}");
        }
    }
}
