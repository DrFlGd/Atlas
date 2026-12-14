//! The commands of the earlier copies of a game (`previous.rs`) and of
//! the room games take (`storage.rs`), in the app with downloads only.

use std::sync::Arc;

use serde::Serialize;
use tauri::State;

use crate::{
    activity::{self, Area},
    commands::{blocking, short, LibraryState},
    downloads::Downloads,
    imports::Imports,
    library::{Library, Listing},
    previous, storage,
};

type DownloadsState<'a> = State<'a, Downloads>;

/// The folder of a game of the Library that was read from a site, or why not.
fn imported_folder(library: &Library, id: &str) -> Result<std::path::PathBuf, String> {
    if !library.is_listed(id) || library.is_bundled(id) {
        return Err("That game is not in the Library any more. Look again.".to_owned());
    }
    library
        .pack_folder(id)
        .ok_or_else(|| "That game is not in the Library any more. Look again.".to_owned())
}

/// Keeps the game `pack_id` as it is now, before a session (`why`
/// "session") or "Build again from saved pages" ("rebuild") writes it,
/// keeping `keep` copies at most (0: none). None when nothing was kept (no
/// copies wanted, a new game, or nothing changed since the last copy).
#[tauri::command]
pub async fn previous_copy_keep(
    library: LibraryState<'_>,
    pack_id: String,
    why: String,
    keep: usize,
) -> Result<Option<previous::CopyInfo>, String> {
    let library = Arc::clone(&library);
    blocking(move || {
        // A game not saved yet has nothing to keep.
        let Some(dir) = library.pack_folder(&pack_id) else {
            return Ok(None);
        };
        if library.is_bundled(&pack_id) {
            return Ok(None);
        }
        let why = if why == "rebuild" {
            previous::Why::Rebuild
        } else {
            previous::Why::Session
        };
        previous::keep(&dir, &pack_id, why, keep).inspect_err(|error| {
            activity::warn(
                Area::Import,
                format!(
                    "Could not keep a copy of {} before it was written: {error}",
                    short(&pack_id)
                ),
            );
        })
    })
    .await
}

/// The earlier copies of a game, newest first, and what it holds now.
#[tauri::command]
pub async fn previous_copy_list(
    library: LibraryState<'_>,
    pack_id: String,
) -> Result<previous::Copies, String> {
    let library = Arc::clone(&library);
    blocking(move || {
        let dir = imported_folder(&library, &pack_id)?;
        Ok(previous::list(&dir, &pack_id))
    })
    .await
}

/// What going back to a copy came to, and the Library after it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WentBackListing {
    pub went_back: previous::WentBack,
    pub listing: Listing,
}

/// Goes back to the copy `name` of the game `pack_id` (see
/// `previous::restore`). Refused while a download of the game runs or
/// another window or app works on its files.
#[tauri::command]
pub async fn previous_copy_restore(
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
    pack_id: String,
    name: String,
    keep: usize,
) -> Result<WentBackListing, String> {
    if downloads.active_packs().contains(&pack_id) {
        return Err("A download of this game is under way. Go back to the copy once it is done, or stop it in Downloads.".to_owned());
    }
    let library = Arc::clone(&library);
    blocking(move || {
        let dir = imported_folder(&library, &pack_id)?;
        let went_back = previous::restore(&dir, &pack_id, &name, keep)?;
        crate::keep::changed(&pack_id);
        let listing = library.after_save(&pack_id, &dir);
        Ok(WentBackListing { went_back, listing })
    })
    .await
}

/// Removes the copy `name` of a game, or all its copies: the bytes freed.
#[tauri::command]
pub async fn previous_copy_remove(
    library: LibraryState<'_>,
    pack_id: String,
    name: Option<String>,
) -> Result<u64, String> {
    let library = Arc::clone(&library);
    blocking(move || {
        let dir = imported_folder(&library, &pack_id)?;
        previous::remove(&dir, &pack_id, name.as_deref())
    })
    .await
}

/// How much room the game `pack_id` takes, by part (see `storage.rs`).
/// Stopped by [`storage_cancel`].
#[tauri::command]
pub async fn storage_measure(
    library: LibraryState<'_>,
    measures: State<'_, Arc<storage::Measures>>,
    pack_id: String,
) -> Result<storage::Storage, String> {
    let library = Arc::clone(&library);
    let measures = Arc::clone(&measures);
    blocking(move || {
        let dir = imported_folder(&library, &pack_id)?;
        let stop = measures.start(&pack_id);
        let measured = storage::measure(&dir, &pack_id, &stop);
        measures.done(&pack_id, &stop);
        Ok(measured)
    })
    .await
}

/// Stops measuring the game `pack_id`, or every game.
#[tauri::command]
pub fn storage_cancel(measures: State<'_, Arc<storage::Measures>>, pack_id: Option<String>) {
    measures.cancel(pack_id.as_deref());
}

/// Whether anything is being read or downloaded now: the working folders
/// are left alone then.
fn busy(downloads: &Downloads, imports: &Imports, asked: bool) -> bool {
    asked || !downloads.active_packs().is_empty() || imports.is_open()
}

/// The files and folders of the maps folder no game uses (see
/// `storage::leftovers`). `busy`: the web app has a session, a job or a
/// video under way.
#[tauri::command]
pub async fn storage_leftovers(
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
    imports: State<'_, Imports>,
    busy: bool,
) -> Result<Vec<storage::Leftover>, String> {
    let busy = self::busy(&downloads, &imports, busy);
    let library = Arc::clone(&library);
    blocking(move || {
        let maps = library.maps_folder();
        Ok(storage::leftovers(&maps, &|id| library.is_listed(id), busy))
    })
    .await
}

/// What removing files no game uses came to.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LeftoversRemoved {
    pub freed: u64,
    /// The names not removed: not left over any more, or in use.
    pub kept: Vec<String>,
}

/// Removes the files and folders named, each only while it is still one
/// no game uses.
#[tauri::command]
pub async fn storage_remove_leftovers(
    library: LibraryState<'_>,
    downloads: DownloadsState<'_>,
    imports: State<'_, Imports>,
    names: Vec<String>,
    busy: bool,
) -> Result<LeftoversRemoved, String> {
    let busy = self::busy(&downloads, &imports, busy);
    let library = Arc::clone(&library);
    blocking(move || {
        let maps = library.maps_folder();
        let (freed, kept) =
            storage::remove_leftovers(&maps, &names, &|id| library.is_listed(id), busy);
        activity::info(
            Area::Library,
            format!(
                "Removed {} files and folders no game uses from the maps folder: {freed} bytes freed{}",
                names.len() - kept.len(),
                if kept.is_empty() {
                    String::new()
                } else {
                    format!("; {} not removed", kept.len())
                }
            ),
        );
        Ok(LeftoversRemoved { freed, kept })
    })
    .await
}

/// Removes the offline copy of the site the game `pack_id` keeps (its
/// `import/offline/` folder), under the game's lock: the bytes freed. Its
/// pages kept as "Offline site only" stay listed and say the copy is not
/// there.
#[tauri::command]
pub async fn offline_copy_remove(
    library: LibraryState<'_>,
    pack_id: String,
) -> Result<u64, String> {
    let library = Arc::clone(&library);
    blocking(move || {
        let dir = imported_folder(&library, &pack_id)?;
        let _lock = crate::library::PackLock::acquire(&dir)?;
        let copy = crate::offline::store::store_dir(&dir);
        if !crate::removal::is_real_dir(&copy) {
            return Ok(0);
        }
        let stop = std::sync::atomic::AtomicBool::new(false);
        let freed = storage::measure(&dir, &pack_id, &stop).offline;
        std::fs::remove_dir_all(&copy)
            .map_err(|error| format!("Could not remove the offline copy: {error}"))?;
        activity::info(
            Area::Import,
            format!(
                "Removed the offline copy of the site of {}: {freed} bytes freed",
                short(&pack_id)
            ),
        );
        Ok(freed)
    })
    .await
}
