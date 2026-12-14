//! The Atlas desktop shell: one window that shows the web app, the
//! `atlas-pack` protocol that serves data packs to it, the maps library on
//! disk, an optional window for importing a map from a web page, and the
//! commands the web app uses for files, links and maps.
//!
//! Fetching map images from other servers ("Download map images" in
//! `tiles`, and "View map page and save images as I browse" in `pageview`)
//! is only in a build with the `downloads` feature; without it that code
//! and its commands are not compiled in.
//!
//! The same shell builds the Android app (`tauri android build`, see
//! `tauri.android.conf.json`), a viewer only. On Android there are no folder
//! dialogs, no file manager to show folders in, no import window and no map
//! images from version 0.2.0 to move; the commands for those answer with an
//! error there, and `desktop_info` tells the web app not to offer them. The
//! packs that come with the Android app are part of its web build, not
//! resources (see `bundled_packs`). Its maps folder is one Android never
//! backs up, and pack files and progress files come from the system's
//! picker as `content://` addresses, read and written through the fs plugin
//! (see `android_storage`, `picked.rs` and the progress file commands).

pub mod activity;
// Atlas in the background: the tray, a hotkey, the window kept above
// others and its place, starting with the system, and the start options of
// another program (the app without downloads).
pub mod background;
#[cfg(test)]
mod command_lists;
mod commands;
pub mod companion;
mod downloads;
pub mod gamefiles;
// A game's own files on this computer, read for an importer's 3D maps.
#[cfg(feature = "downloads")]
mod gamefolders;
pub mod gamegroups;
// Guidebooks (PDF and CBZ files) in packs of their own, and adding one.
pub mod guidebooks;
// A person's links between guide pages and the map, beside the game's folder.
pub mod guidelinks;
mod imports;
// Linux: the web view's settings, set before it starts.
#[cfg(target_os = "linux")]
mod linux;
// Keeping packs up to date in a folder (the app with downloads only).
#[cfg(feature = "downloads")]
mod keep;
pub mod library;
pub mod manifest;
// An offline copy of a site a game keeps, and the "Offline site" window.
pub mod offline;
// The folder maps and wikis a reader no longer uses, offered for removal.
pub mod madepack;
pub mod oldfolders;
pub mod owngame;
mod owngame_commands;
pub mod ownlists;
pub mod ownpictures;
#[cfg(feature = "downloads")]
mod packedbody;
pub mod packfile;
mod packs;
// "Save a problem report…": one ZIP file with what the app knows of a problem.
#[cfg(feature = "downloads")]
mod pagefetch;
#[cfg(feature = "downloads")]
mod pagemeasure;
#[cfg(feature = "downloads")]
mod pageview;
pub mod problemreport;
// The copy of a game kept before a session writes it, to go back to.
pub mod picked;
#[cfg(feature = "downloads")]
mod picturecuts;
#[cfg(feature = "downloads")]
pub mod previous;
pub mod progressfile;
// Pack files opened from the file manager or a second start, and noticed
// as they arrive, change or go.
pub mod receive;
mod removal;
// The commands of earlier copies and of the room games take.
#[cfg(feature = "downloads")]
mod safety;
pub mod saves;
#[cfg(feature = "downloads")]
mod scenebuilds;
pub mod settings;
// The person's site rules files, for importers (commands in a build with downloads).
pub mod sites;
// Atlas in Steam: adding itself to Steam as a non-Steam game, with its
// pictures (the app without downloads, on Windows and Linux).
pub mod steam;
// How much room each game takes, and the files no game uses.
#[cfg(feature = "downloads")]
pub mod storage;
pub mod styles;
pub mod tiles;
// A wiki's own look: `look.json` and its pictures and fonts (see `wikilook.rs`).
pub mod wikilook;
// Updating the viewer itself (on Windows and Linux, without downloads).
pub mod updates;
// Video guides: the programs that read videos, and running them (the app
// with downloads only).
#[cfg(feature = "downloads")]
mod videos;

use std::{fs, path::PathBuf, sync::Arc};

use tauri::{
    http::{Response, StatusCode},
    webview::NewWindowResponse,
    App, AppHandle, Manager, Url, WebviewWindowBuilder,
};

use activity::{ActivityLog, Area};
use downloads::Downloads;
use library::{BundledPack, Library, LEGACY_IDENTIFIER};
pub use packs::{PackRegistry, SCHEME as PACK_SCHEME};
use settings::{shared_dir, SettingsFile};
#[cfg(feature = "downloads")]
use tiles::DownloadManager;

/// The label of the app's own window, the only one the pack protocol and the
/// app's commands answer.
pub const MAIN_WINDOW: &str = "main";

/// The narrowest the Importer's window goes, in logical pixels: its Import
/// workspace is made for 1,100 pixels or more and has no narrow layout
/// (`.import-screen` in the web app's `importer.css`). The viewer keeps the
/// smaller minimum of `tauri.conf.json`.
#[cfg(all(feature = "downloads", not(target_os = "android")))]
const IMPORTER_MIN_WIDTH: f64 = 1100.0;
/// Its height where `tauri.conf.json` gives none.
#[cfg(all(feature = "downloads", not(target_os = "android")))]
const IMPORTER_MIN_HEIGHT: f64 = 480.0;

/// Folder under the app's resource directory that holds bundled packs, one
/// sub-folder per pack. Each is served as `<scheme URL>/<folder name>/`.
const BUNDLED_PACKS_DIR: &str = "packs";

/// The commands of every build; `build.rs` and `capabilities/main.json`
/// list the same.
macro_rules! viewer_commands {
    ($($more:tt)*) => {
        tauri::generate_handler![
            commands::desktop_info,
            commands::open_external,
            commands::save_text_file,
            commands::open_text_file,
            commands::trial_report_save,
            commands::library_list,
            commands::library_open_pack,
            commands::library_add_folder,
            commands::library_remove_location,
            commands::library_choose_maps_folder,
            commands::library_apply_maps_folder,
            commands::library_choose_packs_folder,
            commands::library_default_packs_folder,
            commands::library_apply_packs_folder,
            commands::library_reveal,
            commands::library_delete_pack,
            commands::library_images_info,
            commands::library_delete_images,
            commands::library_import_sources,
            commands::library_import_source_list,
            commands::library_import_source,
            commands::library_save_import,
            commands::library_styles,
            commands::library_keep_styles,
            commands::library_look,
            commands::import_open,
            commands::import_poll,
            commands::import_close,
            commands::import_show,
            commands::import_jobs_going,
            commands::app_wait,
            commands::import_navigate,
            commands::import_run_once,
            commands::import_report,
            commands::activity_log_read,
            commands::app_log_error,
            commands::problem_report_save,
            saves::saves_default_folder,
            saves::saves_choose_folder,
            saves::saves_choose_file,
            saves::saves_list,
            saves::saves_read,
            saves::saves_screenshot,
            saves::saves_watch,
            saves::saves_watch_status,
            saves::saves_unwatch,
            saves::saves_report,
            gamefiles::game_folder_get,
            gamefiles::game_folder_choose,
            gamefiles::game_folder_forget,
            gamefiles::game_files_scan,
            gamefiles::game_files_read,
            gamefiles::game_files_report,
            commands::packfile_options,
            commands::packfile_export,
            commands::packfile_pick,
            commands::packfile_inspect,
            commands::packfile_import,
            commands::packfile_progress,
            commands::packfile_cancel,
            commands::library_pack_details,
            commands::packfile_pick_copy,
            commands::packfile_copy_picked,
            commands::packfile_discard_copy,
            commands::own_lists_read,
            commands::own_lists_write,
            commands::own_lists_delete,
            owngame_commands::map_picture_pick,
            owngame_commands::own_game_create,
            owngame_commands::own_game_add_map,
            owngame_commands::own_game_add_level,
            owngame_commands::own_game_progress,
            owngame_commands::own_game_cancel,
            owngame_commands::own_game_rename,
            owngame_commands::own_game_delete_map,
            owngame_commands::own_locations_read,
            owngame_commands::own_locations_write,
            owngame_commands::own_locations_delete,
            owngame_commands::own_pages_read,
            owngame_commands::own_pages_write,
            owngame_commands::own_pages_delete,
            owngame_commands::own_notes_read,
            owngame_commands::own_notes_write,
            owngame_commands::own_notes_delete,
            owngame_commands::own_routes_read,
            owngame_commands::own_routes_write,
            owngame_commands::own_routes_delete,
            commands::list_file_save,
            commands::list_file_open,
            commands::table_file_save,
            commands::table_file_open,
            guidelinks::guide_links_read,
            guidelinks::guide_links_write,
            guidelinks::guide_links_delete,
            progressfile::progress_file_sync,
            progressfile::progress_file_backups,
            progressfile::progress_file_backup_read,
            progressfile::progress_file_delete,
            gamegroups::game_groups_read,
            gamegroups::game_groups_write,
            ownpictures::own_pictures_read,
            ownpictures::own_pictures_write,
            ownpictures::own_pictures_list,
            ownpictures::own_pictures_delete,
            ownpictures::own_pictures_delete_all,
            ownpictures::own_picture_pick,
            receive::library_take_opened,
            receive::library_forget_pack_file,
            background::background_state,
            background::background_set,
            background::background_set_hotkey,
            background::background_pause_hotkey,
            background::background_take_show,
            background::app_exit,
            commands::library_old_folders,
            commands::library_old_folder_size,
            commands::library_free_space,
            commands::library_remove_old_folders,
            madepack::commands::made_pack_plan,
            madepack::commands::made_pack_write,
            madepack::commands::made_pack_open_plan,
            madepack::commands::made_pack_open,
            madepack::commands::made_pack_close,
            madepack::commands::made_pack_mine_offer,
            madepack::commands::made_pack_mine_take,
            madepack::commands::made_pack_mine_choose,
            guidebooks::guidebook_pick,
            guidebooks::guidebook_forget_picked,
            guidebooks::guidebook_add,
            guidebooks::guidebook_remove,
            updates::update_check,
            updates::update_download,
            updates::update_progress,
            updates::update_install,
            steam::steam_status,
            steam::steam_set,
            steam::steam_restart,
            commands::offline_site_facts,
            commands::offline_site_held,
            commands::offline_site_open,
            commands::offline_site_place,
            commands::offline_site_close,
            commands::offline_site_pop_out,
            commands::offline_site_window_close,
            companion::companion_open,
            companion::companion_close,
            companion::companion_state,
            companion::companion_click_through,
            $($more)*
        ]
    };
}

/// The commands the web app can call. A build with the `downloads` feature
/// adds those for map image downloads and map pages, and for the Sites
/// folder of the person's site rules files, which `build.rs` and
/// `capabilities/downloads/` list and grant.
fn invoke_handler<R: tauri::Runtime>() -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync {
    #[cfg(feature = "downloads")]
    return viewer_commands![
        commands::tiles_plan,
        commands::tiles_start,
        commands::tiles_pause,
        commands::tiles_resume,
        commands::tiles_cancel,
        commands::tiles_snapshot,
        commands::photos_plan,
        commands::photos_start,
        commands::photos_set_paces,
        commands::photos_start_again,
        commands::photos_start_types,
        commands::photos_retry,
        commands::photos_pause,
        commands::photos_resume,
        commands::photos_cancel,
        commands::photos_snapshot,
        commands::downloads_jobs,
        commands::downloads_move,
        commands::picture_tiles,
        commands::picture_cancel,
        commands::import_fetch,
        commands::import_fetch_picture,
        commands::import_cut_picture,
        commands::import_discard_pictures,
        commands::import_fetch_model,
        commands::import_build_scene,
        commands::import_discard_scenes,
        commands::import_reuse_model,
        gamefolders::commands::import_folder_pick,
        gamefolders::commands::import_folder_list,
        gamefolders::commands::import_folder_read,
        gamefolders::commands::import_folder_close,
        gamefolders::commands::import_files_open,
        gamefolders::commands::import_files_download,
        gamefolders::commands::import_keep_model,
        commands::library_style_texts,
        commands::import_keep_offline,
        commands::offline_site_kept,
        commands::offline_site_data,
        commands::offline_pictures_start,
        commands::offline_report_save,
        commands::import_fetch_look_file,
        commands::import_keep_look_text,
        commands::download_settings_get,
        commands::download_settings_set,
        pageview::view_pages,
        pageview::view_open,
        pageview::view_status,
        pageview::view_stop_saving,
        pageview::view_close,
        pageview::view_open_in_browser,
        sites::commands::sites_list,
        sites::commands::sites_pick,
        sites::commands::sites_pick_page,
        sites::commands::sites_add,
        sites::commands::sites_remove,
        sites::commands::sites_switch,
        sites::commands::sites_save,
        sites::commands::sites_checks_read,
        sites::commands::sites_check_page,
        sites::commands::sites_checks_write,
        keep::commands::kept_packs_status,
        keep::commands::kept_packs_choose_folder,
        keep::commands::kept_packs_set,
        keep::commands::kept_packs_write_all,
        keep::commands::kept_packs_write_again,
        keep::commands::kept_packs_cancel,
        keep::commands::kept_packs_reveal,
        commands::packfile_export_to_packs,
        videos::commands::video_tools_status,
        videos::commands::video_tools_get,
        videos::commands::video_inspect,
        videos::commands::video_download,
        videos::commands::video_progress,
        videos::commands::video_stop,
        videos::commands::video_discard,
        commands::video_keep,
        safety::previous_copy_keep,
        safety::previous_copy_list,
        safety::previous_copy_restore,
        safety::previous_copy_remove,
        safety::storage_measure,
        safety::storage_cancel,
        safety::storage_leftovers,
        safety::storage_remove_leftovers,
        safety::offline_copy_remove,
    ];
    #[cfg(not(feature = "downloads"))]
    viewer_commands![]
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // A crash writes its line to the activity log before the app ends
    // (release builds end at once on a panic, `panic = "abort"`).
    activity::install_panic_hook();
    // First, while Atlas has no other thread: on Linux, how the web view
    // draws, so that its window is not blank (see `linux.rs`).
    #[cfg(target_os = "linux")]
    let web_view_set = linux::prepare_web_view();
    // Map image downloads use rustls with the ring provider.
    #[cfg(feature = "downloads")]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let registry = PackRegistry::default();
    let protocol_registry = registry.clone();

    let builder = tauri::Builder::default();
    // One Atlas at a time on a desktop: a second start (a pack file opened
    // from the file manager) hands its arguments over and ends. Registered
    // first, so a second start does nothing else before it ends.
    #[cfg(not(target_os = "android"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
        receive::second_start(app, args, cwd);
    }));
    // The hotkey of Atlas in the background, only where it is offered:
    // elsewhere the system's hotkeys are never touched.
    // The key that stops presses going through the small window that stays
    // on top shares the plugin (see `companion`).
    #[cfg(not(target_os = "android"))]
    let builder = if background::OFFERED || companion::CLICK_THROUGH {
        builder.plugin(background::shell::hotkey_plugin())
    } else {
        builder
    };
    // The updater, where Atlas updates itself (see `updates`).
    #[cfg(self_update)]
    let builder = builder.plugin(updates::plugin());
    let builder = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(registry)
        .manage(imports::Imports::default())
        .manage(imports::JobsGoing::default())
        .manage(commands::PackFileJobs::default())
        .manage(commands::PickedPackFiles::default())
        .manage(guidebooks::PickedGuidebooks::default())
        .manage(owngame_commands::CutJobs::default())
        .manage(Arc::new(receive::Opened::default()))
        .manage(Arc::new(background::Shows::default()));
    // On Android, files the system's dialogs give as `content://` addresses
    // are opened through the fs plugin, from Rust only: no capability grants
    // the web app any of its commands.
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_fs::init());
    #[cfg(feature = "downloads")]
    let builder = builder
        .manage(pageview::PageViews::default())
        .manage(offline::keep::Captures::default())
        .manage(Arc::new(gamefolders::GameFolders::default()))
        .manage(Arc::new(videos::Videos::default()))
        .manage(Arc::new(storage::Measures::default()));
    builder
        .invoke_handler(invoke_handler())
        .register_asynchronous_uri_scheme_protocol(PACK_SCHEME, move |ctx, request, responder| {
            // Only the app's own windows read packs (the main one, and the
            // small one that stays on top, see `companion`); a web page in
            // the import or map page window gets nothing.
            let label = ctx.webview_label();
            if label != MAIN_WINDOW && label != companion::COMPANION_WINDOW {
                responder.respond(
                    Response::builder()
                        .status(StatusCode::FORBIDDEN)
                        .body(Vec::new())
                        .expect("valid response"),
                );
                return;
            }
            let registry = protocol_registry.clone();
            // File reads block, so keep them off the webview's thread.
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(registry.respond(&request));
            });
        })
        .setup(move |app| {
            let paths = app.path();
            let app_data = paths.app_data_dir()?;
            let shared = shared_dir(&paths.local_data_dir()?);
            let info = app.package_info();
            ActivityLog::new(
                activity::log_dir(&shared),
                &info.name,
                &info.version.to_string(),
            )
            .install();
            let registry = app.state::<PackRegistry>().inner().clone();
            // Map images downloaded for bundled packs live here, served before
            // the pack's own files.
            registry.set_overlay_root(tiles::images::overlay_root(&app_data));
            if cfg!(mobile) {
                android_storage(app, &shared);
            }
            let legacy = legacy_dirs(app, &app_data)?;
            let bundled = bundled_packs(app);
            log_start(app, &shared, &bundled);
            #[cfg(target_os = "linux")]
            activity::info(Area::App, linux::web_view_line(&web_view_set));
            let library = Library::new(
                SettingsFile::new(shared.clone()),
                registry.clone(),
                bundled,
                legacy,
            );
            // On Linux, the AppImage the viewer runs from, kept in the shared
            // settings for another app that writes the Steam launch line.
            #[cfg(target_os = "linux")]
            if !Downloads::in_build() {
                keep_appimage(library.settings());
            }
            // Imports are seeded with what measuring their picture learnt.
            #[cfg(feature = "downloads")]
            let library = library.with_picture_cache(tiles::measure::PictureCache::new(&app_data));
            let library = Arc::new(library);
            // An app that reads sites keeps its maps and wikis as working
            // folders in the shared maps folder: it says so in the shared
            // settings, so a reader on this computer offers none of them for
            // removal (see `oldfolders.rs`).
            #[cfg(feature = "downloads")]
            if let Err(error) = library.settings().update(|settings| {
                settings.site_reader_started_at = Some(manifest::now_rfc3339());
            }) {
                activity::warn(Area::Library, error);
            }
            library.start();
            // The pack file Atlas was started with, and the folders of pack
            // files followed from now on.
            #[cfg(not(target_os = "android"))]
            let start_background = {
                let flags = receive::open_at_start(app.handle(), &library);
                receive::follow(app.handle(), Arc::clone(&library));
                // Whether this copy updates itself (see `updates`).
                updates::start(app, flags);
                flags.background
            };
            #[cfg(feature = "downloads")]
            let downloads = {
                let manager =
                    DownloadManager::new(app_data.clone(), registry).with_shared_folder(&shared);
                manager.set_download_settings(&library.settings().read().downloads);
                let manager = Arc::new(manager);
                app.manage(Arc::clone(&manager));
                Downloads::new(manager)
            };
            #[cfg(not(feature = "downloads"))]
            let downloads = Downloads::new(registry, app_data.clone());
            // Packs kept up to date in a folder, written on a thread of
            // their own once each change is finished.
            #[cfg(feature = "downloads")]
            start_keeper(app, &app_data, &library, &downloads);
            app.manage(downloads);
            // What this computer remembers of the pack files of maps made
            // here (see `madepack`).
            app.manage(Arc::new(madepack::store::Store::new(&app_data)));
            app.manage(Arc::new(saves::for_app(app)));
            app.manage(Arc::new(gamefiles::for_app(app)));
            app.manage(Arc::clone(&library));
            // Map images that version 0.2.0 downloaded move into the pack
            // folders in the background; the map shows them as they arrive.
            // Packs whose files were still in use when they were deleted are
            // removed first; they are hidden already. The Android app has no
            // old folders, so nothing moves there.
            std::thread::spawn(move || {
                for left in library.finish_deletes() {
                    eprintln!(
                        "atlas: {} is still in use; it is removed at the next start",
                        left.display()
                    );
                }
                // Map images an import or update was renumbering when the
                // app stopped are put in order first (see `tiles::renumber`).
                #[cfg(feature = "downloads")]
                library.settle_images_at_start();
                // Going back to an earlier copy of a game that the app stopped in the middle of.
                #[cfg(feature = "downloads")]
                previous::finish_at_start(&library.maps_folder());
                let moved = library.migrate_legacy();
                if !moved.is_empty() {
                    activity::info(
                        Area::Migration,
                        format!(
                            "Moved the map images of {} into the maps folder",
                            moved.join(", ")
                        ),
                    );
                }
            });
            // Atlas in Steam: what waited for Steam to close is written
            // now if Steam is closed (see `steam`).
            #[cfg(not(target_os = "android"))]
            steam::at_start(app_data.clone());
            // How the window starts, and where (see `background`).
            #[cfg(not(target_os = "android"))]
            let start = background::shell::prepare(app, &app_data, start_background);
            #[cfg(target_os = "android")]
            let start = ();
            create_main_window(app, start)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running the Atlas desktop shell");
}

/// Starts keeping packs up to date in the folder the person chose (see
/// `keep`), and tells the main window of each change of its state.
#[cfg(feature = "downloads")]
fn start_keeper(
    app: &App,
    app_data: &std::path::Path,
    library: &Arc<Library>,
    downloads: &Downloads,
) {
    use tauri::Emitter as _;
    let probe_app = app.handle().clone();
    let probe_downloads = downloads.clone();
    let tell_app = app.handle().clone();
    let keeper = keep::Keeper::start(keep::Parts {
        app_data: app_data.to_path_buf(),
        library: Arc::clone(library),
        downloads: downloads.clone(),
        app: commands::app_info(app.handle()),
        timing: keep::Timing::default(),
        game_repo: keep::gamerepo::Paths::of_this_computer(),
        probe: Box::new(move || keep::Activity {
            downloads: probe_downloads.active_packs().into_iter().collect(),
            import_window: probe_app
                .try_state::<imports::Imports>()
                .is_some_and(|imports| imports.is_open()),
            view_saving: probe_app
                .try_state::<pageview::PageViews>()
                .and_then(|views| {
                    let status = views.status();
                    (status.open && status.saving)
                        .then_some(status.pack_id)
                        .flatten()
                }),
        }),
        tell: Box::new(move |status| {
            let _ = tell_app.emit_to(MAIN_WINDOW, keep::CHANGED_EVENT, status);
        }),
    });
    keeper.install();
    app.manage(keeper);
}

/// Android start-up: moves map packs from the maps folder of version 0.3.5
/// and earlier, which Auto Backup included, to the one it never backs up
/// (see `settings::default_maps_folder`), and removes copies of picked map
/// pack files left by an import that did not finish (see `picked.rs`).
fn android_storage(app: &App, shared: &std::path::Path) {
    if SettingsFile::new(shared.to_path_buf())
        .read()
        .maps_folder
        .is_none()
    {
        let old = settings::old_android_maps_folder(shared);
        let new = settings::default_maps_folder(shared);
        match settings::move_old_maps(&old, &new) {
            Ok(moved) if moved.is_empty() => {}
            Ok(moved) => activity::info(
                Area::Library,
                format!(
                    "Moved {} from {} to {}, which Android does not back up",
                    moved.join(", "),
                    old.display(),
                    new.display()
                ),
            ),
            Err(error) => activity::warn(
                Area::Library,
                format!(
                    "Could not move the maps in {} to {}: {error}",
                    old.display(),
                    new.display()
                ),
            ),
        }
    }
    if let Ok(copies) = commands::picked_copies_dir(app.handle()) {
        picked::clear(&copies);
    }
}

/// The app data folders of earlier versions, whose downloaded map images
/// move into pack folders: version 0.2.0's (`dev.atlas.desktop`) and this
/// app's own. None on Android, which never had them.
fn legacy_dirs(app: &App, app_data: &std::path::Path) -> tauri::Result<Vec<PathBuf>> {
    if cfg!(mobile) {
        return Ok(Vec::new());
    }
    let mut legacy = vec![app.path().data_dir()?.join(LEGACY_IDENTIFIER)];
    if !legacy.iter().any(|dir| dir == app_data) {
        legacy.push(app_data.to_path_buf());
    }
    Ok(legacy)
}

/// The first lines of a run in the activity log: which app, where its maps
/// are and what it comes with.
/// Keeps the AppImage the viewer runs from as `linuxAppImage` in the
/// shared settings (see `linux::appimage_to_keep`), with a line in the
/// activity log when it changes.
#[cfg(target_os = "linux")]
fn keep_appimage(settings: &SettingsFile) {
    let running = linux::appimage_now();
    let kept = settings.read().linux_app_image;
    let Some(change) = linux::appimage_to_keep(
        kept.as_deref(),
        running.as_deref(),
        std::path::Path::is_file,
    ) else {
        return;
    };
    let line = match &change {
        Some(path) => format!(
            "Atlas runs from the AppImage {path}, kept in the shared settings for another app"
        ),
        None => "The AppImage kept in the shared settings is gone, so it was taken out".to_owned(),
    };
    match settings.update(|settings| settings.linux_app_image = change) {
        Ok(_) => activity::info(Area::App, line),
        Err(error) => activity::warn(Area::App, error),
    }
}

fn log_start(app: &App, shared: &std::path::Path, bundled: &[BundledPack]) {
    let info = app.package_info();
    let settings = SettingsFile::new(shared.to_path_buf()).read();
    let maps = settings.maps_folder.clone().unwrap_or_else(|| {
        format!(
            "{} (the default)",
            settings::default_maps_folder(shared).display()
        )
    });
    let packs = if bundled.is_empty() {
        "none".to_owned()
    } else {
        bundled
            .iter()
            .map(|pack| {
                if pack.downloadable {
                    format!("{} (map images downloadable)", pack.id)
                } else {
                    pack.id.clone()
                }
            })
            .collect::<Vec<_>>()
            .join(", ")
    };
    activity::info(
        Area::App,
        format!(
            "{} {} started on {} ({}) | maps folder: {maps} | {} other locations remembered | packs that come with the app: {packs} | importers: {} | map image downloads: {}",
            info.name,
            info.version,
            std::env::consts::OS,
            std::env::consts::ARCH,
            settings.locations.len(),
            bundled_importers(app),
            if Downloads::in_build() { "in this build" } else { "not in this build" }
        ),
    );
}

/// The importers listed in the bundled frontend's `config.json`.
fn bundled_importers(app: &App) -> String {
    let Some(asset) = app.asset_resolver().get("config.json".to_owned()) else {
        return "unknown (no bundled config.json)".to_owned();
    };
    let ids: Vec<String> = serde_json::from_slice::<serde_json::Value>(&asset.bytes)
        .ok()
        .and_then(|config| config.get("importers").cloned())
        .and_then(|importers| importers.as_array().cloned())
        .unwrap_or_default()
        .iter()
        .filter_map(|importer| importer.get("id")?.as_str().map(activity::clean))
        .collect();
    if ids.is_empty() {
        "none".to_owned()
    } else {
        ids.join(", ")
    }
}

/// The packs shipped in the app's resources, one folder each.
///
/// None on Android: its resources are inside the app package rather than in
/// a folder, so they cannot be listed or served from disk. The packs that
/// come with the Android app are part of its web build instead and are
/// served with the rest of the page (see `scripts/prepare-frontend.js`).
fn bundled_packs(app: &App) -> Vec<BundledPack> {
    if cfg!(mobile) {
        return Vec::new();
    }
    let Ok(dir) = app
        .path()
        .resource_dir()
        .map(|dir| dir.join(BUNDLED_PACKS_DIR))
    else {
        return Vec::new();
    };
    // In `tauri dev` no packs are bundled; the web dev server serves them.
    let Ok(entries) = fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut packs: Vec<BundledPack> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .filter_map(|path: PathBuf| {
            let id = path.file_name()?.to_str()?.to_owned();
            let downloadable =
                tiles::pyramid::read_pack_plan(&path).is_ok_and(|plan| !plan.layers.is_empty());
            Some(BundledPack {
                id,
                path,
                downloadable,
            })
        })
        .collect();
    packs.sort_by(|a, b| a.id.cmp(&b.id));
    packs
}

/// How the main window starts, and where (see `background::shell::prepare`).
#[cfg(not(target_os = "android"))]
type WindowStart = (
    background::decide::FirstWindow,
    Option<background::place::WindowPlace>,
);
#[cfg(target_os = "android")]
type WindowStart = ();

/// WebView2 leaves out `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` when an app
/// passes browser arguments of its own, as Tauri always does (wry's
/// defaults). Microsoft Edge WebDriver, which the desktop window tests use on
/// Windows, starts the app with that variable to open the window's DevTools
/// port, so without this it cannot reach the window ("DevToolsActivePort file
/// doesn't exist"). This passes wry's own defaults followed by the variable's
/// arguments. Every window that shares the app's WebView2 profile must be
/// made with the same arguments, so the main window, the Keep on top window
/// and the map page window all go through here. Without the variable (every
/// ordinary start) the window is made exactly as before.
#[cfg(windows)]
pub(crate) fn with_webview2_env_args<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
) -> WebviewWindowBuilder<'a, R, M> {
    match webview2_env_args() {
        Some(args) => builder.additional_browser_args(&args),
        None => builder,
    }
}

/// The browser arguments `with_webview2_env_args` gives a window: wry's own
/// defaults followed by the variable's, or none without it.
#[cfg(windows)]
pub(crate) fn webview2_env_args() -> Option<String> {
    match std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") {
        Ok(extra) if !extra.trim().is_empty() => Some(format!(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection {}",
            extra.trim()
        )),
        _ => None,
    }
}

/// Whether Microsoft Edge WebDriver started the app (the desktop window tests
/// on Windows): it sets `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` and a profile
/// of its own for every WebView2 the app makes, so a window that asks for a
/// data folder and browser arguments of its own cannot be made ("the group
/// or resource is not in the correct state"). Such windows then share the
/// main window's settings through `with_webview2_env_args`. Never true on an
/// ordinary start.
#[cfg(desktop)]
pub(crate) fn webdriver_started() -> bool {
    cfg!(windows)
        && std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS")
            .is_ok_and(|extra| !extra.trim().is_empty())
}

/// Elsewhere WebView2 is not used: the builder is returned as it is.
#[cfg(not(windows))]
pub(crate) fn with_webview2_env_args<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
) -> WebviewWindowBuilder<'a, R, M> {
    builder
}

/// Creates the window declared in `tauri.conf.json` (which has `create:
/// false`), adding a navigation guard that keeps the webview on the app and
/// sends web links to the system browser.
fn create_main_window(app: &App, start: WindowStart) -> tauri::Result<()> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN_WINDOW)
        .cloned()
        .expect("tauri.conf.json declares the main window");
    let dev_url = if tauri::is_dev() {
        app.config().build.dev_url.clone()
    } else {
        None
    };
    let navigation_app = app.handle().clone();
    let new_window_app = app.handle().clone();
    let builder = with_webview2_env_args(WebviewWindowBuilder::from_config(app.handle(), &config)?);
    #[cfg(all(feature = "downloads", not(target_os = "android")))]
    let builder = builder.min_inner_size(
        IMPORTER_MIN_WIDTH,
        config.min_height.unwrap_or(IMPORTER_MIN_HEIGHT),
    );
    #[cfg(not(target_os = "android"))]
    let builder = background::shell::build_window(builder, start.0, start.1.as_ref());
    #[cfg(target_os = "android")]
    let () = start;
    let window = builder
        .on_navigation(move |url| {
            if is_app_url(url, dev_url.as_ref()) {
                return true;
            }
            open_link_outside(&navigation_app, url);
            false
        })
        // Links with `target="_blank"`. The web app sends the links it shows
        // to `open_external` itself; this catches any other new window.
        .on_new_window(move |url, _features| {
            open_link_outside(&new_window_app, &url);
            NewWindowResponse::Deny
        })
        .build()?;
    // The window getting the focus looks for pack files that arrived
    // meanwhile (see `receive::watch`). Closing it, and where it is, are
    // for Atlas in the background.
    #[cfg(not(target_os = "android"))]
    {
        let focus_app = app.handle().clone();
        // As a window: it holds a second webview while it shows an offline site.
        let events_window = window.as_ref().window();
        window.on_window_event(move |event| {
            if let tauri::WindowEvent::Focused(focused) = event {
                receive::focus_changed(&focus_app, *focused);
            }
            // Jobs of Downloads not finished: the web app asks before Atlas closes.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if imports::ask_before_close(&focus_app, &events_window, api) {
                    return;
                }
            }
            background::shell::window_event(&focus_app, &events_window, event);
            // The small window that stays on top goes with the app's window.
            if let tauri::WindowEvent::Destroyed = event {
                companion::close_window(&focus_app);
            }
            // The "Offline site" window goes with the app's window: when it
            // closes, and when it is put away while Atlas keeps running.
            #[cfg(windows)]
            match event {
                tauri::WindowEvent::Destroyed => {
                    offline::out::close(&focus_app);
                }
                tauri::WindowEvent::CloseRequested { .. }
                    if !events_window.is_visible().unwrap_or(true) =>
                {
                    offline::out::close(&focus_app);
                }
                _ => {}
            }
        });
        background::shell::start(app.handle(), &events_window_of(&window), start.0, start.1);
    }
    #[cfg(target_os = "android")]
    drop(window);
    Ok(())
}

/// The window of the app's window and webview.
#[cfg(not(target_os = "android"))]
fn events_window_of(window: &tauri::WebviewWindow) -> tauri::Window {
    window.as_ref().window()
}

/// Opens a web link the page tried to follow in the system browser. Other
/// schemes are ignored.
pub(crate) fn open_link_outside<R: tauri::Runtime>(app: &AppHandle<R>, url: &Url) {
    if let Some(url) = commands::external_url(url.as_str()) {
        if let Err(error) = commands::open_in_browser(app, &url) {
            activity::warn(Area::App, error);
        }
    }
}

/// Whether the webview may navigate to `url`: only the app's own pages.
/// Anything else stays out of the window; web links open in the system
/// browser instead.
pub(crate) fn is_app_url(url: &Url, dev_url: Option<&Url>) -> bool {
    match url.scheme() {
        // The bundled frontend on Linux and macOS.
        "tauri" => url.host_str() == Some("localhost"),
        // The bundled frontend on Windows and Android, or the dev server
        // during `tauri dev`.
        "http" | "https" => {
            url.host_str() == Some("tauri.localhost")
                || dev_url.is_some_and(|dev| dev.origin() == url.origin())
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(value: &str) -> Url {
        Url::parse(value).unwrap()
    }

    #[test]
    fn allows_only_app_navigation() {
        let dev = url("http://localhost:1420/");
        assert!(is_app_url(&url("tauri://localhost/index.html"), None));
        assert!(is_app_url(&url("http://tauri.localhost/#@1,2,3"), None));
        assert!(is_app_url(
            &url("http://localhost:1420/?clustering=off"),
            Some(&dev)
        ));

        assert!(!is_app_url(&url("http://localhost:1420/"), None));
        assert!(!is_app_url(&url("http://localhost:5173/"), Some(&dev)));
        assert!(!is_app_url(&url("https://example.com/"), Some(&dev)));
        assert!(!is_app_url(&url("tauri://elsewhere/"), None));
        assert!(!is_app_url(&url("file:///etc/passwd"), None));
        assert!(!is_app_url(
            &url("atlas-pack://localhost/demo/manifest.json"),
            None
        ));
    }
}
