use std::{env, fs, path::Path};

/// The commands of every build.
const COMMANDS: &[&str] = &[
    "desktop_info",
    "open_external",
    "save_text_file",
    "open_text_file",
    "trial_report_save",
    "library_list",
    "library_open_pack",
    "library_add_folder",
    "library_remove_location",
    "library_choose_maps_folder",
    "library_apply_maps_folder",
    "library_choose_packs_folder",
    "library_default_packs_folder",
    "library_apply_packs_folder",
    "library_reveal",
    "library_delete_pack",
    "library_images_info",
    "library_delete_images",
    "library_import_sources",
    "library_import_source_list",
    "library_import_source",
    "library_save_import",
    "library_styles",
    "library_keep_styles",
    "library_look",
    "import_open",
    "import_poll",
    "import_close",
    "import_show",
    "import_jobs_going",
    "app_wait",
    "import_navigate",
    "import_run_once",
    "import_report",
    "activity_log_read",
    "app_log_error",
    "problem_report_save",
    "saves_default_folder",
    "saves_choose_folder",
    "saves_choose_file",
    "saves_list",
    "saves_read",
    "saves_screenshot",
    "saves_watch",
    "saves_watch_status",
    "saves_unwatch",
    "saves_report",
    "game_folder_get",
    "game_folder_choose",
    "game_folder_forget",
    "game_files_scan",
    "game_files_read",
    "game_files_report",
    "packfile_options",
    "packfile_export",
    "packfile_pick",
    "packfile_inspect",
    "packfile_import",
    "packfile_progress",
    "packfile_cancel",
    "library_pack_details",
    "packfile_pick_copy",
    "packfile_copy_picked",
    "packfile_discard_copy",
    "own_lists_read",
    "own_lists_write",
    "own_lists_delete",
    "map_picture_pick",
    "own_game_create",
    "own_game_add_map",
    "own_game_add_level",
    "own_game_progress",
    "own_game_cancel",
    "own_game_rename",
    "own_game_delete_map",
    "own_locations_read",
    "own_locations_write",
    "own_locations_delete",
    "own_pages_read",
    "own_pages_write",
    "own_pages_delete",
    "own_notes_read",
    "own_notes_write",
    "own_notes_delete",
    "own_routes_read",
    "own_routes_write",
    "own_routes_delete",
    "list_file_save",
    "list_file_open",
    "table_file_save",
    "table_file_open",
    "guide_links_read",
    "guide_links_write",
    "guide_links_delete",
    "progress_file_sync",
    "progress_file_backups",
    "progress_file_backup_read",
    "progress_file_delete",
    "game_groups_read",
    "game_groups_write",
    "own_pictures_read",
    "own_pictures_write",
    "own_pictures_list",
    "own_pictures_delete",
    "own_pictures_delete_all",
    "own_picture_pick",
    "library_take_opened",
    "library_forget_pack_file",
    "background_state",
    "background_set",
    "background_set_hotkey",
    "background_pause_hotkey",
    "background_take_show",
    "app_exit",
    "library_old_folders",
    "library_old_folder_size",
    "library_free_space",
    "library_remove_old_folders",
    "made_pack_plan",
    "made_pack_write",
    "made_pack_open_plan",
    "made_pack_open",
    "made_pack_close",
    "made_pack_mine_offer",
    "made_pack_mine_take",
    "made_pack_mine_choose",
    "guidebook_pick",
    "guidebook_forget_picked",
    "guidebook_add",
    "guidebook_remove",
    "update_check",
    "update_download",
    "update_progress",
    "update_install",
    "steam_status",
    "steam_set",
    "steam_restart",
    "offline_site_facts",
    "offline_site_held",
    "offline_site_open",
    "offline_site_place",
    "offline_site_close",
    "offline_site_pop_out",
    "offline_site_window_close",
    "companion_open",
    "companion_close",
    "companion_state",
    "companion_click_through",
];

/// The commands of a build with the `downloads` feature: "Download map
/// images", measuring an imported map's picture, "View map page and save
/// images as I browse", reading pages for importers that fetch them, reading
/// back a game's kept style sheets to lay its saved pages out, the 3D models
/// of maps an importer reads (fetched, or made from a game's own files in a
/// folder the person picks) and their builds, and the Sites folder of the
/// person's site rules files.
const DOWNLOAD_COMMANDS: &[&str] = &[
    "tiles_plan",
    "tiles_start",
    "tiles_pause",
    "tiles_resume",
    "tiles_cancel",
    "tiles_snapshot",
    "photos_plan",
    "photos_start",
    "photos_set_paces",
    "photos_start_again",
    "photos_start_types",
    "photos_retry",
    "photos_pause",
    "photos_resume",
    "photos_cancel",
    "photos_snapshot",
    "downloads_jobs",
    "downloads_move",
    "picture_tiles",
    "picture_cancel",
    "import_fetch",
    "import_fetch_picture",
    "import_cut_picture",
    "import_discard_pictures",
    "import_fetch_model",
    "import_build_scene",
    "import_discard_scenes",
    "import_reuse_model",
    "import_folder_pick",
    "import_folder_list",
    "import_folder_read",
    "import_folder_close",
    "import_files_open",
    "import_files_download",
    "import_keep_model",
    "library_style_texts",
    "import_keep_offline",
    "offline_site_kept",
    "offline_site_data",
    "offline_pictures_start",
    "offline_report_save",
    "import_fetch_look_file",
    "import_keep_look_text",
    "download_settings_get",
    "download_settings_set",
    "view_pages",
    "view_open",
    "view_status",
    "view_stop_saving",
    "view_close",
    "view_open_in_browser",
    "sites_list",
    "sites_pick",
    "sites_pick_page",
    "sites_add",
    "sites_remove",
    "sites_switch",
    "sites_save",
    "sites_checks_read",
    "sites_check_page",
    "sites_checks_write",
    "kept_packs_status",
    "kept_packs_choose_folder",
    "kept_packs_set",
    "kept_packs_write_all",
    "kept_packs_write_again",
    "kept_packs_cancel",
    "kept_packs_reveal",
    "packfile_export_to_packs",
    "video_tools_status",
    "video_tools_get",
    "video_inspect",
    "video_download",
    "video_progress",
    "video_stop",
    "video_discard",
    "video_keep",
    "previous_copy_keep",
    "previous_copy_list",
    "previous_copy_restore",
    "previous_copy_remove",
    "storage_measure",
    "storage_cancel",
    "storage_leftovers",
    "storage_remove_leftovers",
    "offline_copy_remove",
];

/// Where tauri-build writes a permission file per command.
const AUTOGENERATED: &str = "permissions/autogenerated";

fn main() {
    let downloads = env::var_os("CARGO_FEATURE_DOWNLOADS").is_some();
    let commands: &'static [&'static str] = if downloads {
        COMMANDS
            .iter()
            .chain(DOWNLOAD_COMMANDS)
            .copied()
            .collect::<Vec<_>>()
            .leak()
    } else {
        COMMANDS
    };
    forget_other_commands(commands);
    // `self_update`: the updater is in this build (see `src/updates/`): the
    // app without downloads, on Windows and Linux.
    println!("cargo::rustc-check-cfg=cfg(self_update)");
    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if !downloads && matches!(target_os.as_str(), "windows" | "linux") {
        println!("cargo::rustc-cfg=self_update");
    }
    // `capabilities/main.json` grants the commands of every build to the main
    // window; `capabilities/downloads/` adds the download commands, and is
    // read only when they exist, since a capability naming a command that
    // does not exist stops the build.
    println!("cargo:rerun-if-changed=capabilities");
    let capabilities = if downloads {
        "./capabilities/**/*"
    } else {
        "./capabilities/*"
    };
    // The web app may call only these commands, and only where a capability
    // grants them.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .capabilities_path_pattern(capabilities)
            .app_manifest(tauri_build::AppManifest::new().commands(commands)),
    )
    .expect("failed to run the Tauri build script");
}

/// Removes the permission files of commands this build does not have, left
/// by a build with other features, so no permission names a missing command.
fn forget_other_commands(commands: &[&str]) {
    let Ok(entries) = fs::read_dir(Path::new(AUTOGENERATED)) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let stem = path.file_stem().and_then(|stem| stem.to_str());
        let is_command_file = path.extension().is_some_and(|ext| ext == "toml");
        if is_command_file && stem.is_some_and(|stem| !commands.contains(&stem)) {
            let _ = fs::remove_file(&path);
        }
    }
}
