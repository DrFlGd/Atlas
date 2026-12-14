//! A game's progress kept as a file: `<maps folder>/<game id>.progress.json`
//! (format `atlas-progress-file`, see `progressFile.ts` in the core package
//! and `docs/file-formats.md`), with dated backups in
//! `<maps folder>/<game id>.progress-backups/`.
//!
//! The web app's storage (IndexedDB) stays its working copy. The web app
//! hands the shell the game's records as it has them ([`sync`]); the shell
//! merges them with the file there, record by record (the newer
//! `updatedAt` wins, a change or a deletion), writes the result and hands
//! it back, so the web app takes what another app wrote. Two apps that
//! share the maps folder (Atlas and Atlas Importer) so share progress: the
//! merge and the write happen together under a lock file both apps honour
//! (`<game id>.progress.lock`), so neither writes over what the other
//! wrote in between.
//!
//! The file is written whole, to a hidden part file renamed over it. Before
//! it is written over, the file as it was is kept as a backup when the
//! newest backup is older than [`BACKUP_EVERY_MS`] (or when asked, before
//! going back to a backup): the newest [`KEEP_LATEST`] are kept, and the
//! newest of each of the last [`KEEP_DAYS`] days.
//!
//! A file that cannot be read as a progress file is never written over: it
//! is renamed `<game id>.progress.<time>.unreadable.json` beside it, said in
//! the answer, and a new file is written from the web app's records. A
//! file a newer Atlas wrote (`version` above [`VERSION`]) is read and never
//! written.
//!
//! The same on Android, where the maps folder is in the app's own storage:
//! there the file and its backups are a copy the web view's storage can be
//! brought back from.

use std::{
    collections::BTreeMap,
    fs,
    io::Write as _,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, PoisonError},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use serde_json::{Map, Value};
use tauri::State;

use crate::{
    activity::{self, Area},
    commands::blocking,
    library::Library,
    manifest::write_atomic,
    packs::is_valid_pack_id,
};

/// The end of a progress file's name, after the game id.
pub const SUFFIX: &str = ".progress.json";
/// What a progress file says it is.
pub const FORMAT: &str = "atlas-progress-file";
/// The version this app writes and reads in full.
pub const VERSION: u64 = 1;
/// The end of the name of a game's folder of backups, after the game id.
pub const BACKUPS_SUFFIX: &str = ".progress-backups";
/// A progress file larger than this is refused, read or written.
pub const MAX_BYTES: usize = 32 << 20;
/// A backup is kept when the newest is older than this.
pub const BACKUP_EVERY_MS: u64 = 10 * 60 * 1000;
/// How many of the newest backups are always kept.
pub const KEEP_LATEST: usize = 5;
/// For how many days, today included, the newest backup of each day is kept.
pub const KEEP_DAYS: i64 = 7;
/// A lock file older than this was left by an app that stopped: it is taken over.
const LOCK_STALE: Duration = Duration::from_secs(30);
/// How long a write waits for another app's write to end.
const LOCK_WAIT: Duration = Duration::from_secs(5);

/// One write at a time in this app.
static WRITING: Mutex<()> = Mutex::new(());

/// What [`sync`] did.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Synced {
    /// The file's text now: the web app's records merged with what was there.
    pub contents: String,
    /// The file was written (anything changed).
    pub written: bool,
    /// A newer Atlas wrote the file: it was read, not written.
    pub newer: bool,
    /// The name an unreadable file was kept aside under, if there was one.
    pub set_aside: Option<String>,
    /// The name of the backup kept this time, if one was.
    pub backup: Option<String>,
}

/// One backup of a game's progress file.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Backup {
    /// The file's name in the folder of backups.
    pub name: String,
    /// When it was kept (ISO 8601, UTC).
    pub saved_at: String,
    pub bytes: u64,
}

/// A game's progress file in a maps folder.
pub fn path(maps_folder: &Path, game_id: &str) -> Result<PathBuf, String> {
    if !is_valid_pack_id(game_id) {
        return Err("That is not a game id Atlas can use.".to_owned());
    }
    Ok(maps_folder.join(format!("{game_id}{SUFFIX}")))
}

/// A game's folder of backups in a maps folder.
pub fn backups_folder(maps_folder: &Path, game_id: &str) -> Result<PathBuf, String> {
    if !is_valid_pack_id(game_id) {
        return Err("That is not a game id Atlas can use.".to_owned());
    }
    Ok(maps_folder.join(format!("{game_id}{BACKUPS_SUFFIX}")))
}

/// Now, in milliseconds since 1970.
pub fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

/// A time as it stands in a file name: `2026-12-13T22-33-05Z` (no colons, for Windows).
fn stamp(millis: u64) -> String {
    crate::manifest::rfc3339(millis / 1000).replace(':', "-")
}

/// The time of a stamp in a file name, in milliseconds; `None` for anything else.
fn stamp_millis(stamp: &str) -> Option<u64> {
    let bytes = stamp.as_bytes();
    if bytes.len() != 20 || bytes[13] != b'-' || bytes[16] != b'-' {
        return None;
    }
    let mut iso = stamp.to_owned();
    // `YYYY-MM-DDTHH-MM-SSZ`: the dashes at 13 and 16 are colons.
    iso.replace_range(13..14, ":");
    iso.replace_range(16..17, ":");
    crate::packfile::iso_millis(&iso).and_then(|m| u64::try_from(m).ok())
}

/// Reads a file of at most [`MAX_BYTES`]; `None` when there is none.
fn read_limited(path: &Path, what: &str) -> Result<Option<Vec<u8>>, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("Could not read {what}: {error}")),
    };
    if !metadata.is_file() {
        return Err(format!("{} is not a file.", path.display()));
    }
    if metadata.len() > MAX_BYTES as u64 {
        // Too large to be read here: kept aside as unreadable by the caller.
        return Ok(Some(Vec::new()));
    }
    fs::read(path)
        .map(Some)
        .map_err(|error| format!("Could not read {what}: {error}"))
}

/// The file as a progress file of `game_id`: its JSON object, or why not.
fn parse(game_id: &str, bytes: &[u8]) -> Result<Map<String, Value>, &'static str> {
    let text = std::str::from_utf8(bytes).map_err(|_| "it is not text")?;
    let text = text.trim_start_matches('\u{feff}');
    let value: Value = serde_json::from_str(text).map_err(|_| "it is not JSON")?;
    let Value::Object(object) = value else {
        return Err("it is not a progress file");
    };
    if object.get("format").and_then(Value::as_str) != Some(FORMAT) {
        return Err("it is not a progress file");
    }
    if object.get("gameId").and_then(Value::as_str) != Some(game_id) {
        return Err("it is another game's");
    }
    if !object
        .get("version")
        .and_then(Value::as_u64)
        .is_some_and(|v| v >= 1)
    {
        return Err("its version is not one Atlas knows");
    }
    for list in ["profiles", "progress", "presets"] {
        if object.get(list).is_some_and(|value| !value.is_array()) {
            return Err("a list of it is not a list");
        }
    }
    Ok(object)
}

/// The key a record is merged by, in one of the file's lists.
fn key_of(list: &str, record: &Value) -> Option<String> {
    let text = |field: &str| record.get(field).and_then(Value::as_str);
    match list {
        "progress" => Some(format!("{}\u{0}{}", text("profileId")?, text("targetId")?)),
        _ => text("id").map(str::to_owned),
    }
}

fn updated_at(record: &Value) -> f64 {
    record
        .get("updatedAt")
        .and_then(Value::as_f64)
        .unwrap_or(f64::NEG_INFINITY)
}

/// One list of the file merged with the web app's: record by record, the
/// newer `updatedAt` wins (the file's on a tie). A record of the file
/// without a key (a form this app does not know) is kept as it is.
fn merge_list(list: &str, there: Option<&Value>, incoming: Option<&Value>) -> Vec<Value> {
    let mut keyed: BTreeMap<String, Value> = BTreeMap::new();
    let mut unkeyed = Vec::new();
    for record in there.and_then(Value::as_array).into_iter().flatten() {
        match key_of(list, record) {
            Some(key) => {
                keyed.insert(key, record.clone());
            }
            None => unkeyed.push(record.clone()),
        }
    }
    for record in incoming.and_then(Value::as_array).into_iter().flatten() {
        let Some(key) = key_of(list, record) else {
            continue;
        };
        match keyed.get(&key) {
            Some(old) if updated_at(record) <= updated_at(old) => {}
            _ => {
                keyed.insert(key, record.clone());
            }
        }
    }
    keyed.into_values().chain(unkeyed).collect()
}

const LISTS: [&str; 3] = ["profiles", "progress", "presets"];

/// Whether two files hold the same records.
fn same_records(a: &Map<String, Value>, b: &Map<String, Value>) -> bool {
    LISTS.iter().all(|list| {
        let empty = Value::Array(Vec::new());
        a.get(*list).unwrap_or(&empty) == b.get(*list).unwrap_or(&empty)
    })
}

/// A lock on a game's progress file, shared by every app that writes it.
struct FileLock(PathBuf);

impl FileLock {
    fn take(maps_folder: &Path, game_id: &str) -> Result<Self, String> {
        let path = maps_folder.join(format!("{game_id}.progress.lock"));
        let start = Instant::now();
        loop {
            match fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&path)
            {
                Ok(mut file) => {
                    let _ = write!(file, "{}", std::process::id());
                    return Ok(Self(path));
                }
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                    let stale = fs::metadata(&path)
                        .and_then(|m| m.modified())
                        .ok()
                        .and_then(|time| time.elapsed().ok())
                        .is_some_and(|age| age > LOCK_STALE);
                    if stale {
                        let _ = fs::remove_file(&path);
                        continue;
                    }
                    if start.elapsed() > LOCK_WAIT {
                        return Err("Your progress file is being written by another Atlas app. It is tried again in a moment.".to_owned());
                    }
                    std::thread::sleep(Duration::from_millis(40));
                }
                Err(error) => return Err(format!("Could not write your progress file: {error}")),
            }
        }
    }
}

impl Drop for FileLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

/// The backups of a game, newest first.
pub fn backups(maps_folder: &Path, game_id: &str) -> Result<Vec<Backup>, String> {
    let folder = backups_folder(maps_folder, game_id)?;
    let Ok(entries) = fs::read_dir(&folder) else {
        return Ok(Vec::new());
    };
    let prefix = format!("{game_id}.progress.");
    let mut found: Vec<(u64, Backup)> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let millis = stamp_millis(name.strip_prefix(&prefix)?.strip_suffix(".json")?)?;
            let bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
            Some((
                millis,
                Backup {
                    name,
                    saved_at: crate::packfile::millis_to_iso(millis),
                    bytes,
                },
            ))
        })
        .collect();
    found.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.name.cmp(&a.1.name)));
    Ok(found.into_iter().map(|(_, backup)| backup).collect())
}

/// The text of one backup of a game, by the name [`backups`] gave.
pub fn read_backup(maps_folder: &Path, game_id: &str, name: &str) -> Result<String, String> {
    let known = backups(maps_folder, game_id)?;
    if !known.iter().any(|backup| backup.name == name) {
        return Err("That backup is not there any more.".to_owned());
    }
    let path = backups_folder(maps_folder, game_id)?.join(name);
    let bytes = read_limited(&path, "the backup")?
        .ok_or_else(|| "That backup is not there any more.".to_owned())?;
    String::from_utf8(bytes)
        .map_err(|_| "That backup is not text, so it cannot be read.".to_owned())
}

/// Keeps the file there now as a backup, then leaves only the backups kept
/// (see the module). The name of the backup.
fn keep_backup(maps_folder: &Path, game_id: &str, file: &Path, now: u64) -> Result<String, String> {
    let folder = backups_folder(maps_folder, game_id)?;
    fs::create_dir_all(&folder)
        .map_err(|error| format!("Could not make the folder of progress backups: {error}"))?;
    let mut name = format!("{game_id}.progress.{}.json", stamp(now));
    // Two in the same second: the later one a second on.
    let mut later = now;
    while folder.join(&name).exists() {
        later += 1000;
        name = format!("{game_id}.progress.{}.json", stamp(later));
    }
    fs::copy(file, folder.join(&name))
        .map_err(|error| format!("Could not keep a backup of your progress: {error}"))?;
    prune(maps_folder, game_id, now);
    Ok(name)
}

/// Removes the backups no longer kept: all but the newest [`KEEP_LATEST`]
/// and the newest of each of the last [`KEEP_DAYS`] days.
fn prune(maps_folder: &Path, game_id: &str, now: u64) {
    let (Ok(all), Ok(folder)) = (
        backups(maps_folder, game_id),
        backups_folder(maps_folder, game_id),
    ) else {
        return;
    };
    let today = i64::try_from(now / 86_400_000).unwrap_or(0);
    let mut days_kept = std::collections::BTreeSet::new();
    for (i, backup) in all.iter().enumerate() {
        let day = crate::packfile::iso_millis(&backup.saved_at).map_or(0, |m| m / 86_400_000);
        let keep_day = today - day < KEEP_DAYS && days_kept.insert(day);
        if i < KEEP_LATEST || keep_day {
            continue;
        }
        let _ = fs::remove_file(folder.join(&backup.name));
    }
}

/// Whether a backup is due: none yet, or the newest older than [`BACKUP_EVERY_MS`].
fn backup_due(maps_folder: &Path, game_id: &str, now: u64) -> bool {
    backups(maps_folder, game_id)
        .ok()
        .and_then(|all| all.into_iter().next())
        .and_then(|newest| crate::packfile::iso_millis(&newest.saved_at))
        .and_then(|m| u64::try_from(m).ok())
        .is_none_or(|newest| now.saturating_sub(newest) >= BACKUP_EVERY_MS)
}

/// Checks the web app's records of a game: a progress file of this version.
fn check_incoming(game_id: &str, contents: &str) -> Result<Map<String, Value>, String> {
    if contents.len() > MAX_BYTES {
        return Err("Your progress is too large to save as a file.".to_owned());
    }
    let object = parse(game_id, contents.as_bytes()).map_err(|_| {
        "Your progress could not be saved as a file: it is not this game's progress."
    })?;
    if object.get("version").and_then(Value::as_u64) != Some(VERSION) {
        return Err(
            "Your progress could not be saved as a file: its version is not this app's.".to_owned(),
        );
    }
    Ok(object)
}

fn to_text(object: &Map<String, Value>) -> Result<String, String> {
    serde_json::to_string_pretty(object)
        .map(|text| format!("{text}\n"))
        .map_err(|error| format!("Could not write your progress file: {error}"))
}

/// Merges the web app's records of a game (`contents`, a progress file)
/// with the game's progress file and writes the result (see the module).
/// With `force_backup`, the file there now is kept as a backup first, due
/// or not (before going back to a backup).
pub fn sync(
    maps_folder: &Path,
    game_id: &str,
    contents: &str,
    force_backup: bool,
    now: u64,
) -> Result<Synced, String> {
    let incoming = check_incoming(game_id, contents)?;
    let file = path(maps_folder, game_id)?;
    let _writing = WRITING.lock().unwrap_or_else(PoisonError::into_inner);
    fs::create_dir_all(maps_folder)
        .map_err(|error| format!("Could not create the maps folder: {error}"))?;
    let _lock = FileLock::take(maps_folder, game_id)?;

    let mut set_aside = None;
    let there = match read_limited(&file, "your progress file")? {
        None => None,
        Some(bytes) => match parse(game_id, &bytes) {
            Ok(object) => Some(object),
            Err(why) => {
                let name = format!("{game_id}.progress.{}.unreadable.json", stamp(now));
                fs::rename(&file, maps_folder.join(&name)).map_err(|error| {
                    format!("Your progress file could not be read ({why}), and could not be kept aside: {error}")
                })?;
                activity::warn(
                    Area::Library,
                    format!("The progress file of {game_id} could not be read ({why}): kept aside as {name}"),
                );
                set_aside = Some(name);
                None
            }
        },
    };

    let Some(there) = there else {
        let text = to_text(&incoming)?;
        write_atomic(&file, text.as_bytes())
            .map_err(|error| format!("Could not save your progress file: {error}"))?;
        return Ok(Synced {
            contents: text,
            written: true,
            newer: false,
            set_aside,
            backup: None,
        });
    };

    if there.get("version").and_then(Value::as_u64) > Some(VERSION) {
        return Ok(Synced {
            contents: to_text(&there)?,
            written: false,
            newer: true,
            set_aside,
            backup: None,
        });
    }

    // What is there, with every field it has, and the merged lists.
    let mut merged = there.clone();
    for list in LISTS {
        let records = merge_list(list, there.get(list), incoming.get(list));
        merged.insert(list.to_owned(), Value::Array(records));
    }
    let changed = !same_records(&merged, &there);
    let mut backup = None;
    if force_backup || (changed && backup_due(maps_folder, game_id, now)) {
        backup = Some(keep_backup(maps_folder, game_id, &file, now)?);
    }
    if !changed {
        return Ok(Synced {
            contents: to_text(&there)?,
            written: false,
            newer: false,
            set_aside,
            backup,
        });
    }
    for field in ["savedAt", "savedBy"] {
        match incoming.get(field) {
            Some(value) => merged.insert(field.to_owned(), value.clone()),
            None => merged.remove(field),
        };
    }
    let text = to_text(&merged)?;
    write_atomic(&file, text.as_bytes())
        .map_err(|error| format!("Could not save your progress file: {error}"))?;
    Ok(Synced {
        contents: text,
        written: true,
        newer: false,
        set_aside,
        backup,
    })
}

/// Deletes a game's progress file and its backups, when the person asks
/// for it as they delete the game. Whether there was a file.
pub fn delete(maps_folder: &Path, game_id: &str) -> Result<bool, String> {
    let file = path(maps_folder, game_id)?;
    let _writing = WRITING.lock().unwrap_or_else(PoisonError::into_inner);
    let _lock = FileLock::take(maps_folder, game_id)?;
    let deleted = match fs::remove_file(&file) {
        Ok(()) => true,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(error) => return Err(format!("Could not delete your progress file: {error}")),
    };
    let folder = backups_folder(maps_folder, game_id)?;
    if folder.is_dir() {
        fs::remove_dir_all(&folder)
            .map_err(|error| format!("Could not delete your progress backups: {error}"))?;
    }
    Ok(deleted)
}

/// When the maps folder changes: the progress files and their backups go
/// to the new one, moved or copied as the own files are (see
/// `ownlists::carry_over`). One the new folder has already is left as it
/// is in both. The names carried over.
pub fn carry_over(old: &Path, new: &Path, move_files: bool) -> Vec<String> {
    let Ok(entries) = fs::read_dir(old) else {
        return Vec::new();
    };
    let mut names: Vec<(String, bool)> = entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().into_owned();
            let kind = entry.file_type().ok()?;
            if kind.is_file() && name.strip_suffix(SUFFIX).is_some_and(is_valid_pack_id) {
                Some((name, false))
            } else if kind.is_dir()
                && name
                    .strip_suffix(BACKUPS_SUFFIX)
                    .is_some_and(is_valid_pack_id)
            {
                Some((name, true))
            } else {
                None
            }
        })
        .collect();
    names.sort();
    let mut carried = Vec::new();
    for (name, folder) in names {
        let target = new.join(&name);
        if fs::symlink_metadata(&target).is_ok() {
            continue;
        }
        let from = old.join(&name);
        let done = if folder {
            copy_folder(&from, &target).and_then(|()| {
                if move_files {
                    fs::remove_dir_all(&from)
                } else {
                    Ok(())
                }
            })
        } else if move_files {
            fs::rename(&from, &target)
                .or_else(|_| fs::copy(&from, &target).and_then(|_| fs::remove_file(&from)))
        } else {
            fs::copy(&from, &target).map(drop)
        };
        if done.is_ok() {
            carried.push(name);
        }
    }
    carried
}

/// Copies the files of a folder (no folders inside: backups have none).
fn copy_folder(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)?.flatten() {
        if entry.file_type()?.is_file() {
            fs::copy(entry.path(), to.join(entry.file_name()))?;
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// The commands, in every build and on Android

/// Merges the web app's records of a game with its progress file and
/// writes the result; see [`sync`].
#[tauri::command]
pub async fn progress_file_sync(
    library: State<'_, Arc<Library>>,
    game_id: String,
    contents: String,
    force_backup: bool,
) -> Result<Synced, String> {
    let maps = library.maps_folder();
    blocking(move || sync(&maps, &game_id, &contents, force_backup, now_millis())).await
}

/// The backups of a game's progress file, newest first.
#[tauri::command]
pub async fn progress_file_backups(
    library: State<'_, Arc<Library>>,
    game_id: String,
) -> Result<Vec<Backup>, String> {
    let maps = library.maps_folder();
    blocking(move || backups(&maps, &game_id)).await
}

/// The text of one backup of a game's progress file, by its name.
#[tauri::command]
pub async fn progress_file_backup_read(
    library: State<'_, Arc<Library>>,
    game_id: String,
    name: String,
) -> Result<String, String> {
    let maps = library.maps_folder();
    blocking(move || read_backup(&maps, &game_id, &name)).await
}

/// Deletes a game's progress file and its backups, when the person asks
/// for it as they delete the game. Whether there was a file.
#[tauri::command]
pub async fn progress_file_delete(
    library: State<'_, Arc<Library>>,
    game_id: String,
) -> Result<bool, String> {
    let maps = library.maps_folder();
    blocking(move || {
        let deleted = delete(&maps, &game_id)?;
        if deleted {
            activity::info(
                Area::Library,
                format!("Deleted the progress file of {game_id}, as asked with the game"),
            );
        }
        Ok(deleted)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tiles::store::tests::TempDir;

    const DAY: u64 = 86_400_000;
    /// 2026-12-13T12:00:00Z.
    const NOW: u64 = 1_797_163_200_000;

    fn file(game: &str, profiles: &str, progress: &str) -> String {
        format!(
            r#"{{"format":"atlas-progress-file","version":1,"gameId":"{game}","savedAt":"2026-12-13T12:00:00.000Z","profiles":[{profiles}],"progress":[{progress}],"presets":[]}}"#
        )
    }

    fn profile(id: &str, updated: u64) -> String {
        format!(
            r#"{{"id":"{id}","gameId":"demo","name":"Run {id}","createdAt":1,"updatedAt":{updated},"deleted":false}}"#
        )
    }

    fn row(profile: &str, target: &str, updated: u64, deleted: bool) -> String {
        format!(
            r#"{{"profileId":"{profile}","targetId":"demo:loc:{target}","state":"found","updatedAt":{updated},"deleted":{deleted},"source":"manual"}}"#
        )
    }

    fn targets(text: &str) -> Vec<(String, bool)> {
        let value: Value = serde_json::from_str(text).unwrap();
        value["progress"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| {
                (
                    r["targetId"].as_str().unwrap().to_owned(),
                    r["deleted"].as_bool().unwrap(),
                )
            })
            .collect()
    }

    #[test]
    fn writes_the_file_and_merges_newest_wins() {
        let maps = TempDir::new("progress-file-1");
        let dir = maps.0.as_path();
        let first = file("demo", &profile("a", 1), &row("a", "1", 10, false));
        let done = sync(dir, "demo", &first, false, NOW).unwrap();
        assert!(done.written);
        assert!(dir.join("demo.progress.json").is_file());
        // Another app: took 1 back (newer), found 2; this one's older copy of 1 loses.
        let theirs = file(
            "demo",
            &profile("a", 1),
            &format!("{},{}", row("a", "1", 20, true), row("a", "2", 21, false)),
        );
        sync(dir, "demo", &theirs, false, NOW).unwrap();
        let again = sync(dir, "demo", &first, false, NOW).unwrap();
        assert!(!again.written);
        assert_eq!(
            targets(&again.contents),
            vec![
                ("demo:loc:1".to_owned(), true),
                ("demo:loc:2".to_owned(), false)
            ]
        );
        // No lock or part file is left behind.
        let mut names: Vec<_> = fs::read_dir(dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(names, vec!["demo.progress-backups", "demo.progress.json"]);
    }

    #[test]
    fn keeps_what_it_does_not_know() {
        let maps = TempDir::new("progress-file-2");
        let dir = maps.0.as_path();
        let there = file(
            "demo",
            &profile("a", 1),
            &format!(r#"{},{{"later":true}}"#, row("a", "1", 10, false)),
        )
        .replace(r#""presets":[]"#, r#""presets":[],"laterField":{"x":1}"#);
        fs::write(dir.join("demo.progress.json"), there).unwrap();
        let done = sync(
            dir,
            "demo",
            &file("demo", &profile("a", 1), &row("a", "2", 30, false)),
            false,
            NOW,
        )
        .unwrap();
        assert!(done.written);
        assert!(done.contents.contains("laterField"));
        assert!(done.contents.contains(r#""later": true"#));
        assert!(done.contents.contains("demo:loc:1"));
        assert!(done.contents.contains("demo:loc:2"));
    }

    #[test]
    fn never_writes_over_an_unreadable_file_and_keeps_it_aside() {
        let maps = TempDir::new("progress-file-3");
        let dir = maps.0.as_path();
        fs::write(dir.join("demo.progress.json"), "{ half a fi").unwrap();
        let done = sync(dir, "demo", &file("demo", &profile("a", 1), ""), false, NOW).unwrap();
        let aside = done.set_aside.expect("kept aside");
        assert!(aside.ends_with(".unreadable.json"), "{aside}");
        assert_eq!(fs::read_to_string(dir.join(&aside)).unwrap(), "{ half a fi");
        assert!(done.written);
        // Another game's file, or not a progress file, is unreadable too.
        fs::write(dir.join("demo.progress.json"), file("other", "", "")).unwrap();
        let other = sync(dir, "demo", &file("demo", "", ""), false, NOW + 1000).unwrap();
        assert!(other.set_aside.is_some());
        assert_ne!(other.set_aside, Some(aside));
    }

    #[test]
    fn reads_but_never_writes_a_newer_file() {
        let maps = TempDir::new("progress-file-4");
        let dir = maps.0.as_path();
        let newer = file("demo", &profile("a", 1), "").replace(r#""version":1"#, r#""version":2"#);
        fs::write(dir.join("demo.progress.json"), &newer).unwrap();
        let done = sync(dir, "demo", &file("demo", &profile("b", 5), ""), false, NOW).unwrap();
        assert!(done.newer && !done.written);
        assert_eq!(
            fs::read_to_string(dir.join("demo.progress.json")).unwrap(),
            newer
        );
    }

    #[test]
    fn refuses_what_is_not_this_games_progress() {
        let maps = TempDir::new("progress-file-5");
        let dir = maps.0.as_path();
        assert!(sync(dir, "demo", "not json", false, NOW).is_err());
        assert!(sync(dir, "demo", &file("other", "", ""), false, NOW).is_err());
        assert!(sync(dir, "../demo", &file("../demo", "", ""), false, NOW).is_err());
        let newer = file("demo", "", "").replace(r#""version":1"#, r#""version":2"#);
        assert!(sync(dir, "demo", &newer, false, NOW).is_err());
        assert!(!dir.join("demo.progress.json").exists());
    }

    #[test]
    fn keeps_dated_backups_and_prunes_them() {
        let maps = TempDir::new("progress-file-6");
        let dir = maps.0.as_path();
        // A change every three hours for ten days.
        for step in 0..80u64 {
            let at = NOW - 10 * DAY + step * 3 * 3_600_000;
            let text = file(
                "demo",
                &profile("a", 1),
                &row("a", &step.to_string(), at, false),
            );
            sync(dir, "demo", &text, false, at).unwrap();
        }
        let kept = backups(dir, "demo").unwrap();
        let last = NOW - 10 * DAY + 79 * 3 * 3_600_000;
        // The five newest, and one for each earlier day of the last week.
        let days: std::collections::BTreeSet<_> =
            kept.iter().map(|b| b.saved_at[..10].to_owned()).collect();
        assert!(
            kept.len() >= KEEP_LATEST && kept.len() <= KEEP_LATEST + KEEP_DAYS as usize,
            "{kept:?}"
        );
        assert_eq!(days.len(), KEEP_DAYS as usize, "{days:?}");
        assert_eq!(kept[0].saved_at, crate::packfile::millis_to_iso(last));
        // A backup can be read back by its name, and only by a name listed.
        let text = read_backup(dir, "demo", &kept[1].name).unwrap();
        assert!(text.contains("atlas-progress-file"));
        assert!(read_backup(dir, "demo", "../demo.progress.json").is_err());
    }

    #[test]
    fn a_backup_is_kept_when_asked_and_not_more_often_than_due() {
        let maps = TempDir::new("progress-file-7");
        let dir = maps.0.as_path();
        sync(dir, "demo", &file("demo", &profile("a", 1), ""), false, NOW).unwrap();
        let second = sync(
            dir,
            "demo",
            &file("demo", &profile("a", 2), ""),
            false,
            NOW + 1000,
        )
        .unwrap();
        assert!(second.backup.is_some());
        let third = sync(
            dir,
            "demo",
            &file("demo", &profile("a", 3), ""),
            false,
            NOW + 2000,
        )
        .unwrap();
        assert_eq!(third.backup, None);
        let asked = sync(
            dir,
            "demo",
            &file("demo", &profile("a", 3), ""),
            true,
            NOW + 3000,
        )
        .unwrap();
        assert!(asked.backup.is_some() && !asked.written);
        assert_eq!(backups(dir, "demo").unwrap().len(), 2);
    }

    #[test]
    fn two_apps_writing_at_once_lose_nothing() {
        let maps = TempDir::new("progress-file-8");
        let dir = maps.0.as_path().to_owned();
        let threads: Vec<_> = (0..2)
            .map(|app| {
                let dir = dir.clone();
                std::thread::spawn(move || {
                    for step in 0..25u64 {
                        let target = format!("{app}-{step}");
                        let text = file(
                            "demo",
                            &profile("a", 1),
                            &row("a", &target, 100 + step, false),
                        );
                        // Each app writes only its own newest mark, as two apps would.
                        sync(&dir, "demo", &text, false, NOW + step).unwrap();
                    }
                })
            })
            .collect();
        for thread in threads {
            thread.join().unwrap();
        }
        let text = fs::read_to_string(dir.join("demo.progress.json")).unwrap();
        assert_eq!(targets(&text).len(), 50);
    }

    #[test]
    fn a_lock_left_by_an_app_that_stopped_is_taken_over() {
        let maps = TempDir::new("progress-file-9");
        let dir = maps.0.as_path();
        let lock = dir.join("demo.progress.lock");
        fs::write(&lock, "1").unwrap();
        let old = SystemTime::now() - Duration::from_secs(120);
        fs::File::options()
            .write(true)
            .open(&lock)
            .unwrap()
            .set_modified(old)
            .unwrap();
        assert!(sync(dir, "demo", &file("demo", "", ""), false, NOW).is_ok());
        assert!(!lock.exists());
    }

    #[test]
    fn deletes_and_carries_over_with_the_backups() {
        let maps = TempDir::new("progress-file-10");
        let dir = maps.0.as_path();
        sync(dir, "demo", &file("demo", &profile("a", 1), ""), false, NOW).unwrap();
        sync(
            dir,
            "demo",
            &file("demo", &profile("a", 2), ""),
            false,
            NOW + 1000,
        )
        .unwrap();
        let new = TempDir::new("progress-file-11");
        let carried = carry_over(dir, new.0.as_path(), false);
        assert_eq!(carried, vec!["demo.progress-backups", "demo.progress.json"]);
        assert_eq!(backups(new.0.as_path(), "demo").unwrap().len(), 1);
        assert!(delete(dir, "demo").unwrap());
        assert!(!dir.join("demo.progress.json").exists());
        assert!(!dir.join("demo.progress-backups").exists());
        assert!(!delete(dir, "demo").unwrap());
    }

    #[test]
    fn stamps_in_names_read_back() {
        assert_eq!(stamp(NOW), "2026-12-13T12-00-00Z");
        assert_eq!(stamp_millis("2026-12-13T12-00-00Z"), Some(NOW));
        assert_eq!(stamp_millis("2026-12-13T12:00:00Z"), None);
        assert_eq!(stamp_millis("nonsense"), None);
    }
}
