//! "Go back to the copy before a session" (the app with downloads only):
//! before a session or "Build again from saved pages" writes a game, the
//! game as it was is kept, so the person can go back to it.
//!
//! **Where.** Beside the game's folder, in a hidden folder no reader reads:
//! `<folder of the game>/.previous-copies/<game id>/<when>/`. Every Atlas
//! app passes over folders whose names begin with a dot (`packs_in`, old
//! folders, the folders of pack files it follows, the kept packs), so a
//! copy is never listed as a game, never written into a pack file and never
//! seen by Game Repo, which reads pack files only. Each copy has
//! [`COPY_FILE`] beside the game's files: when it was kept and why.
//!
//! **Room.** A copy is made of hard links where the drive allows them (NTFS
//! on Windows, and every common Linux and macOS drive): a file of the game
//! that a session does not change (map images, videos, the offline copy,
//! most pictures) takes no room twice, as the apps write every file of a
//! game through a new file and a rename, never in place. A file a session
//! writes again keeps its old version in the copy, which then takes that
//! room. Where a drive cannot hold hard links (FAT32 or exFAT, some network
//! drives) every file is copied, and a copy takes as much room again as
//! the game; [`CopyInfo::extra_bytes`] says how much room each takes beyond
//! the game itself. One copy a game is kept by default; the person sets
//! how many (0 keeps none).
//!
//! **Going back** ([`restore`]) never leaves half a game: the copy chosen is
//! linked into a `.part` folder, the game as it is now is kept as a copy of
//! its own first (so going back can be undone), a journal is written, then
//! the game's files are moved aside and the copy's moved in, its manifest
//! last, all under the game's lock, while no download or session holds it.
//! A failure moves everything back; an app that stops in the middle
//! finishes the swap at its next start ([`finish_at_start`]).

use std::{
    fs, io,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::{
    activity::{self, Area},
    library::{PackLock, META_DIR, PACK_FILES, SAVE_WAIT},
    manifest::MANIFEST_FILE,
    removal::is_real_dir,
};

/// The hidden folder beside the games that holds their copies.
pub const COPIES_DIR: &str = ".previous-copies";
/// What each copy says of itself.
pub const COPY_FILE: &str = ".atlas-previous-copy.json";
pub const COPY_FORMAT: &str = "atlas-previous-copy";
/// The version of the copy record written; a later one is never gone back to.
pub const COPY_VERSION: u32 = 1;
/// The copies a game keeps when the person has not said.
pub const DEFAULT_KEEP: usize = 1;
/// The most copies a game keeps.
pub const MAX_KEEP: usize = 10;
const STAGED: &str = ".restore.part";
const ASIDE: &str = ".aside.part";
const JOURNAL: &str = ".swap.json";
const PART: &str = ".part";
/// A list of a game is read up to this size, for its counts.
const MAX_COUNTED_BYTES: u64 = 64 << 20;

/// Why a copy was kept.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Why {
    /// Before a session wrote the game.
    Session,
    /// Before "Build again from saved pages".
    Rebuild,
    /// The game as it was before the person went back to a copy.
    Back,
}

/// What a copy says of itself, in [`COPY_FILE`].
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyRecord {
    pub format: String,
    pub version: u32,
    pub pack_id: String,
    pub kept_at: String,
    pub why: Why,
    /// What the game's lists were, to tell whether it changed since.
    pub fingerprint: String,
    /// Whether its files are hard links to the game's (false: copied).
    pub linked: bool,
}

/// What a game holds, in numbers.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub pages: usize,
    pub pictures: usize,
    pub locations: usize,
    pub maps: usize,
}

/// One copy, for the person.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyInfo {
    /// Its folder's name: what going back to it names.
    pub name: String,
    pub kept_at: String,
    pub why: Why,
    pub counts: Counts,
    /// Its files' bytes.
    pub bytes: u64,
    /// The room it takes beyond the game itself: its files that are not
    /// the game's own (by path, size and time).
    pub extra_bytes: u64,
    pub linked: bool,
}

/// A game's copies, newest first, and what the game holds now.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Copies {
    pub copies: Vec<CopyInfo>,
    pub current: Counts,
}

/// What going back came to.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WentBack {
    /// The copy of the game as it was just before, to go back to it again.
    pub undo: String,
    pub counts: Counts,
}

/// The folder of the copies of the game in `pack_dir`.
pub fn copies_dir(pack_dir: &Path, pack_id: &str) -> Option<PathBuf> {
    Some(pack_dir.parent()?.join(COPIES_DIR).join(pack_id))
}

/// A copy's folder name: when it was kept, `20261213T223300123Z`.
fn copy_name(at: SystemTime) -> String {
    let since = at.duration_since(UNIX_EPOCH).unwrap_or_default();
    let stamp = crate::manifest::rfc3339(since.as_secs());
    let digits: String = stamp.chars().filter(char::is_ascii_digit).collect();
    format!(
        "{}T{}{:03}Z",
        &digits[..8.min(digits.len())],
        &digits[8.min(digits.len())..],
        since.subsec_millis()
    )
}

/// Whether `name` is a copy's folder name.
pub fn is_copy_name(name: &str) -> bool {
    name.len() == 19
        && name.as_bytes()[8] == b'T'
        && name.ends_with('Z')
        && name[..8].bytes().all(|b| b.is_ascii_digit())
        && name[9..18].bytes().all(|b| b.is_ascii_digit())
}

/// A name of a game's folder entry a copy leaves out.
fn left_out(name: &str, top: bool) -> bool {
    (top && name == META_DIR) || name.ends_with(PART) || name == COPY_FILE
}

/// What a game's lists are now, as one text: changed lists, another text.
pub fn fingerprint(dir: &Path) -> String {
    let mut hash = Sha256::new();
    let mut names: Vec<&str> = PACK_FILES.to_vec();
    names.push("import/index.json");
    for name in names {
        hash.update(name.as_bytes());
        match fs::read(dir.join(name)) {
            Ok(bytes) => {
                hash.update((bytes.len() as u64).to_le_bytes());
                hash.update(&bytes);
            }
            Err(_) => hash.update(b"-"),
        }
    }
    hash.finalize()
        .iter()
        .take(16)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// How many entries a list of the game holds (0 when it has none).
fn count_of(dir: &Path, file: &str) -> usize {
    let path = dir.join(file);
    if !fs::metadata(&path).is_ok_and(|meta| meta.is_file() && meta.len() <= MAX_COUNTED_BYTES) {
        return 0;
    }
    fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .and_then(|value| value.as_array().map(Vec::len))
        .unwrap_or(0)
}

/// What the game in `dir` holds.
pub fn counts_of(dir: &Path) -> Counts {
    Counts {
        pages: count_of(dir, "guides.json"),
        pictures: count_of(dir, "pictures.json"),
        locations: count_of(dir, "locations.json"),
        maps: count_of(dir, "maps.json"),
    }
}

/// Makes `to` a copy of the folder `from`: hard links where the drive
/// allows, else copied files. Never through a link; leaves out what
/// [`left_out`] says. Answers whether every file was linked.
fn link_tree(from: &Path, to: &Path, top: bool) -> io::Result<bool> {
    fs::create_dir_all(to)?;
    let mut linked = true;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let name = entry.file_name();
        let text = name.to_string_lossy();
        if left_out(&text, top) {
            continue;
        }
        let kind = entry.file_type()?;
        let source = entry.path();
        let target = to.join(&name);
        if kind.is_symlink() {
            continue;
        } else if kind.is_dir() {
            linked &= link_tree(&source, &target, false)?;
        } else if kind.is_file() && fs::hard_link(&source, &target).is_err() {
            fs::copy(&source, &target)?;
            linked = false;
        }
    }
    Ok(linked)
}

/// The bytes of the files under `dir`, and those of them that are not the
/// same file at the same place under `game` (by size and time).
fn sizes(dir: &Path, game: &Path, top: bool) -> (u64, u64) {
    let Ok(entries) = fs::read_dir(dir) else {
        return (0, 0);
    };
    let (mut all, mut extra) = (0, 0);
    for entry in entries.flatten() {
        let name = entry.file_name();
        if top && name == COPY_FILE {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        if entry.file_type().is_ok_and(|kind| kind.is_symlink()) {
            continue;
        }
        if meta.is_dir() {
            let (a, e) = sizes(&entry.path(), &game.join(&name), false);
            all += a;
            extra += e;
        } else {
            all += meta.len();
            let same = fs::symlink_metadata(game.join(&name)).is_ok_and(|other| {
                other.is_file()
                    && other.len() == meta.len()
                    && other.modified().ok() == meta.modified().ok()
            });
            if !same {
                extra += meta.len();
            }
        }
    }
    (all, extra)
}

fn read_record(copy: &Path) -> Option<CopyRecord> {
    let bytes = fs::read(copy.join(COPY_FILE)).ok()?;
    let record: CopyRecord = serde_json::from_slice(&bytes).ok()?;
    (record.format == COPY_FORMAT && record.version <= COPY_VERSION).then_some(record)
}

/// The copies' folder names of a game, newest first.
fn copy_names(copies: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(copies)
        .map(|entries| {
            entries
                .flatten()
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
                .filter(|name| is_copy_name(name) && is_real_dir(&copies.join(name)))
                .collect()
        })
        .unwrap_or_default();
    names.sort_by(|a, b| b.cmp(a));
    names
}

/// A game's copies, newest first, with what each holds and the room it takes.
pub fn list(pack_dir: &Path, pack_id: &str) -> Copies {
    let current = counts_of(pack_dir);
    let Some(copies) = copies_dir(pack_dir, pack_id) else {
        return Copies {
            copies: Vec::new(),
            current,
        };
    };
    let infos = copy_names(&copies)
        .into_iter()
        .filter_map(|name| {
            let dir = copies.join(&name);
            let record = read_record(&dir)?;
            let (bytes, extra_bytes) = sizes(&dir, pack_dir, true);
            Some(CopyInfo {
                name,
                kept_at: record.kept_at,
                why: record.why,
                counts: counts_of(&dir),
                bytes,
                extra_bytes,
                linked: record.linked,
            })
        })
        .collect();
    Copies {
        copies: infos,
        current,
    }
}

/// Removes the oldest copies past `keep`, and any half-made copy.
fn prune(copies: &Path, keep: usize) {
    for name in copy_names(copies).into_iter().skip(keep) {
        let _ = fs::remove_dir_all(copies.join(name));
    }
    if let Ok(entries) = fs::read_dir(copies) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.ends_with(PART) && name != STAGED && name != ASIDE {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }
}

/// Keeps the game in `pack_dir` as a copy, `why`, under its lock (waiting
/// for it as saving a page does): none when the person keeps no copies
/// (`keep` 0), when the game has no manifest yet (a new game), or when the
/// newest copy holds the same lists. Then removes the oldest copies past
/// `keep`.
pub fn keep(
    pack_dir: &Path,
    pack_id: &str,
    why: Why,
    keep: usize,
) -> Result<Option<CopyInfo>, String> {
    let keep = keep.min(MAX_KEEP);
    if keep == 0 || !pack_dir.join(MANIFEST_FILE).is_file() {
        return Ok(None);
    }
    let copies = copies_dir(pack_dir, pack_id).ok_or("The game's folder has no parent.")?;
    let _lock = PackLock::acquire_waiting(pack_dir, SAVE_WAIT)?;
    let now = fingerprint(pack_dir);
    if let Some(newest) = copy_names(&copies).first() {
        if read_record(&copies.join(newest)).is_some_and(|record| record.fingerprint == now) {
            return Ok(None);
        }
    }
    let made = make_copy(pack_dir, pack_id, &copies, why, now)?;
    prune(&copies, keep);
    Ok(Some(made))
}

/// Links the game into a new copy, through a `.part` folder.
fn make_copy(
    pack_dir: &Path,
    pack_id: &str,
    copies: &Path,
    why: Why,
    fingerprint: String,
) -> Result<CopyInfo, String> {
    let mut name = copy_name(SystemTime::now());
    while copies.join(&name).exists() {
        std::thread::sleep(std::time::Duration::from_millis(2));
        name = copy_name(SystemTime::now());
    }
    let part = copies.join(format!("{name}{PART}"));
    let failed = |error: io::Error| format!("Could not keep a copy of the game: {error}");
    let _ = fs::remove_dir_all(&part);
    let linked = link_tree(pack_dir, &part, true).map_err(|error| {
        let _ = fs::remove_dir_all(&part);
        failed(error)
    })?;
    let record = CopyRecord {
        format: COPY_FORMAT.to_owned(),
        version: COPY_VERSION,
        pack_id: pack_id.to_owned(),
        kept_at: crate::manifest::now_rfc3339(),
        why,
        fingerprint,
        linked,
    };
    let text = serde_json::to_vec_pretty(&record).map_err(|error| error.to_string())?;
    fs::write(part.join(COPY_FILE), text)
        .and_then(|()| fs::rename(&part, copies.join(&name)))
        .map_err(|error| {
            let _ = fs::remove_dir_all(&part);
            failed(error)
        })?;
    let dir = copies.join(&name);
    let (bytes, extra_bytes) = sizes(&dir, pack_dir, true);
    activity::info(
        Area::Import,
        format!(
            "Kept a copy of {pack_id} {} ({name}): {} in its files, {} more room{}",
            match why {
                Why::Session => "before a session wrote it",
                Why::Rebuild => "before it was built again from its saved pages",
                Why::Back => "as it was before going back to an earlier copy",
            },
            bytes,
            extra_bytes,
            if linked {
                ""
            } else {
                "; the drive holds no hard links, so every file was copied"
            }
        ),
    );
    Ok(CopyInfo {
        name,
        kept_at: record.kept_at,
        why,
        counts: counts_of(&dir),
        bytes,
        extra_bytes,
        linked,
    })
}

/// What a swap in the middle says, in [`JOURNAL`].
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Journal {
    /// The copy going in.
    copy: String,
    /// The copy of the game as it was before.
    undo: String,
}

/// Renames, tried again briefly: on Windows a file another program reads
/// for a moment can make a rename fail.
fn rename(from: &Path, to: &Path) -> io::Result<()> {
    let mut attempt = 0;
    loop {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(error) if attempt >= 8 => return Err(error),
            Err(_) => {
                attempt += 1;
                std::thread::sleep(std::time::Duration::from_millis(60 * attempt));
            }
        }
    }
}

/// The game's entries a swap moves: all but its own records and the manifest.
fn swapped_entries(dir: &Path) -> io::Result<Vec<std::ffi::OsString>> {
    let mut names = Vec::new();
    for entry in fs::read_dir(dir)? {
        let name = entry?.file_name();
        let text = name.to_string_lossy();
        if text == META_DIR || text == MANIFEST_FILE || text.ends_with(PART) {
            continue;
        }
        names.push(name);
    }
    Ok(names)
}

/// Puts the copy `copy` in place of the game in `pack_dir` (the journal is
/// written): linked afresh into a `.part` folder, the game's entries moved
/// aside, the copy's moved in, its manifest last. On a failure what was
/// moved is moved back, as far as it can be; what is left is finished at
/// the next start.
fn swap_in(pack_dir: &Path, copies: &Path, copy: &str) -> Result<(), String> {
    let failed = |error: io::Error| format!("Could not go back to the copy: {error}");
    let staged = copies.join(STAGED);
    let aside = copies.join(ASIDE);
    let source = copies.join(copy);
    if !is_real_dir(&source) || !source.join(MANIFEST_FILE).is_file() {
        return Err("That copy is not there any more.".to_owned());
    }
    let _ = fs::remove_dir_all(&staged);
    let _ = fs::remove_dir_all(&aside);
    link_tree(&source, &staged, true).map_err(failed)?;
    fs::create_dir_all(&aside).map_err(failed)?;
    let mut moved_aside = Vec::new();
    let mut moved_in = Vec::new();
    let result = (|| -> io::Result<()> {
        for name in swapped_entries(pack_dir)? {
            rename(&pack_dir.join(&name), &aside.join(&name))?;
            moved_aside.push(name);
        }
        for name in swapped_entries(&staged)? {
            rename(&staged.join(&name), &pack_dir.join(&name))?;
            moved_in.push(name);
        }
        rename(&staged.join(MANIFEST_FILE), &pack_dir.join(MANIFEST_FILE))
    })();
    if let Err(error) = result {
        // Back as it was: the copy's entries out, the game's back.
        for name in moved_in.iter().rev() {
            let _ = rename(&pack_dir.join(name), &staged.join(name));
        }
        let back = moved_aside
            .iter()
            .rev()
            .all(|name| rename(&aside.join(name), &pack_dir.join(name)).is_ok());
        if back {
            let _ = fs::remove_dir_all(&staged);
            let _ = fs::remove_dir_all(&aside);
            let _ = fs::remove_file(copies.join(JOURNAL));
        }
        return Err(failed(error));
    }
    let _ = fs::remove_dir_all(&aside);
    let _ = fs::remove_dir_all(&staged);
    Ok(())
}

/// Goes back to the copy `name` of the game in `pack_dir`: the game as it
/// is now is kept as a copy first (to go back again), then swapped (see
/// [`swap_in`]). Errs while another window, app, download or session works
/// on the game.
pub fn restore(
    pack_dir: &Path,
    pack_id: &str,
    name: &str,
    keep: usize,
) -> Result<WentBack, String> {
    if !is_copy_name(name) {
        return Err("That copy is not there any more.".to_owned());
    }
    let copies = copies_dir(pack_dir, pack_id).ok_or("The game's folder has no parent.")?;
    if !is_real_dir(&copies.join(name)) {
        return Err("That copy is not there any more.".to_owned());
    }
    let _lock = PackLock::acquire(pack_dir)?;
    if copies.join(JOURNAL).exists() {
        return Err(
            "Going back to a copy of this game did not finish. Start the app again to finish it."
                .to_owned(),
        );
    }
    let undo = make_copy(pack_dir, pack_id, &copies, Why::Back, fingerprint(pack_dir))?;
    let journal = Journal {
        copy: name.to_owned(),
        undo: undo.name.clone(),
    };
    fs::write(
        copies.join(JOURNAL),
        serde_json::to_vec(&journal).map_err(|error| error.to_string())?,
    )
    .map_err(|error| format!("Could not go back to the copy: {error}"))?;
    if let Err(error) = swap_in(pack_dir, &copies, name) {
        if !copies.join(JOURNAL).exists() {
            // Nothing changed: the copy of now is not needed.
            let _ = fs::remove_dir_all(copies.join(&undo.name));
        }
        activity::warn(
            Area::Import,
            format!("Could not go back to the copy {name} of {pack_id}: {error}"),
        );
        return Err(error);
    }
    // The copy is the game now; the game as it was is the copy to go back to.
    let _ = fs::remove_dir_all(copies.join(name));
    let _ = fs::remove_file(copies.join(JOURNAL));
    prune(&copies, keep.clamp(1, MAX_KEEP));
    let counts = counts_of(pack_dir);
    activity::info(
        Area::Import,
        format!(
            "Went back to the copy {name} of {pack_id}: {} pages, {} pictures, {} locations, {} maps; the game as it was is kept as {}",
            counts.pages, counts.pictures, counts.locations, counts.maps, undo.name
        ),
    );
    Ok(WentBack {
        undo: undo.name,
        counts,
    })
}

/// Removes a game's copy `name`, or all its copies: the bytes freed (those
/// the game does not share).
pub fn remove(pack_dir: &Path, pack_id: &str, name: Option<&str>) -> Result<u64, String> {
    let copies = copies_dir(pack_dir, pack_id).ok_or("The game's folder has no parent.")?;
    if copies.join(JOURNAL).exists() {
        return Err(
            "Going back to a copy of this game did not finish. Start the app again to finish it."
                .to_owned(),
        );
    }
    let names = match name {
        Some(one) if is_copy_name(one) => vec![one.to_owned()],
        Some(_) => return Err("That copy is not there any more.".to_owned()),
        None => copy_names(&copies),
    };
    let mut freed = 0;
    for one in names {
        let dir = copies.join(&one);
        freed += sizes(&dir, pack_dir, true).1;
        fs::remove_dir_all(&dir).map_err(|error| format!("Could not remove the copy: {error}"))?;
    }
    if name.is_none() {
        let _ = fs::remove_dir(&copies);
    }
    let _ = fs::remove_dir(copies.parent().unwrap_or(&copies));
    activity::info(
        Area::Import,
        format!("Removed the earlier copies of {pack_id}: {freed} bytes freed"),
    );
    Ok(freed)
}

/// Finishes a swap that an app stopped in the middle of, for every game in
/// `folder` (a folder that holds games): the copy goes in as it would
/// have. The game as it was is kept already, as the journal's `undo`.
pub fn finish_at_start(folder: &Path) {
    let root = folder.join(COPIES_DIR);
    let Ok(entries) = fs::read_dir(&root) else {
        return;
    };
    for entry in entries.flatten() {
        let copies = entry.path();
        let Ok(bytes) = fs::read(copies.join(JOURNAL)) else {
            continue;
        };
        let pack_id = entry.file_name().to_string_lossy().into_owned();
        let pack_dir = folder.join(&pack_id);
        let Ok(journal) = serde_json::from_slice::<Journal>(&bytes) else {
            let _ = fs::remove_file(copies.join(JOURNAL));
            continue;
        };
        let Ok(_lock) = PackLock::acquire(&pack_dir) else {
            continue;
        };
        match swap_in(&pack_dir, &copies, &journal.copy) {
            Ok(()) => {
                let _ = fs::remove_dir_all(copies.join(&journal.copy));
                let _ = fs::remove_file(copies.join(JOURNAL));
                activity::info(
                    Area::Import,
                    format!(
                        "Finished going back to the copy {} of {pack_id}, which the app stopped in the middle of; the game as it was is kept as {}",
                        journal.copy, journal.undo
                    ),
                );
            }
            Err(error) => activity::warn(
                Area::Import,
                format!(
                    "Could not finish going back to the copy {} of {pack_id}: {error}",
                    journal.copy
                ),
            ),
        }
    }
}

/// The copies' folders in `folder` of games that are not there any more:
/// their game ids and bytes.
pub fn orphans(folder: &Path, known: &dyn Fn(&str) -> bool) -> Vec<(String, u64)> {
    let root = folder.join(COPIES_DIR);
    let Ok(entries) = fs::read_dir(&root) else {
        return Vec::new();
    };
    let mut out: Vec<(String, u64)> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|id| !known(id) && !folder.join(id).join(MANIFEST_FILE).is_file())
        .filter(|id| !root.join(id).join(JOURNAL).exists())
        .map(|id| {
            // Measured against a game folder that is not there: every byte counts.
            let bytes = sizes(&root.join(&id), &root.join(&id).join(".no-game"), false).0;
            (id, bytes)
        })
        .collect();
    out.sort();
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tiles::store::tests::TempDir;

    /// A made-up game in `maps`, with a map image and its lists.
    fn game(maps: &Path, pages: usize) -> PathBuf {
        let dir = maps.join("lantern-quest");
        fs::create_dir_all(dir.join("tiles/world/0/0")).unwrap();
        fs::create_dir_all(dir.join("import")).unwrap();
        fs::create_dir_all(dir.join(META_DIR)).unwrap();
        write_lists(&dir, pages);
        fs::write(dir.join("tiles/world/0/0/0.png"), vec![7u8; 5000]).unwrap();
        fs::write(dir.join(META_DIR).join("download-job.json"), "{}").unwrap();
        dir
    }

    fn write_lists(dir: &Path, pages: usize) {
        let guides: Vec<Value> = (0..pages)
            .map(|n| serde_json::json!({ "id": format!("lq:guide:{n}") }))
            .collect();
        crate::manifest::write_atomic(
            &dir.join("manifest.json"),
            format!(r#"{{"gameId":"lantern-quest","pages":{pages}}}"#).as_bytes(),
        )
        .unwrap();
        crate::manifest::write_atomic(
            &dir.join("guides.json"),
            serde_json::to_string(&guides).unwrap().as_bytes(),
        )
        .unwrap();
        crate::manifest::write_atomic(&dir.join("maps.json"), br#"[{"id":"a"},{"id":"b"}]"#)
            .unwrap();
        crate::manifest::write_atomic(&dir.join("locations.json"), b"[1,2,3]").unwrap();
        crate::manifest::write_atomic(
            &dir.join("import/index.json"),
            format!("{pages}").as_bytes(),
        )
        .unwrap();
    }

    #[test]
    fn copy_names_sort_by_time() {
        let name = copy_name(UNIX_EPOCH + std::time::Duration::from_millis(1_781_390_000_123));
        assert!(is_copy_name(&name), "{name}");
        assert!(name.ends_with("123Z"));
        assert!(!is_copy_name("lantern-quest"));
        assert!(!is_copy_name(".restore.part"));
    }

    #[test]
    fn keeps_one_copy_beside_the_game_where_no_reader_looks() {
        let dir = TempDir::new("previous-keep");
        let maps = dir.0.join("Maps");
        let pack = game(&maps, 3);
        // A new game (no manifest) and the setting 0 keep nothing.
        assert!(keep(&maps.join("new-game"), "new-game", Why::Session, 1)
            .unwrap()
            .is_none());
        assert!(keep(&pack, "lantern-quest", Why::Session, 0)
            .unwrap()
            .is_none());

        let first = keep(&pack, "lantern-quest", Why::Session, 1)
            .unwrap()
            .unwrap();
        assert_eq!(
            first.counts,
            Counts {
                pages: 3,
                pictures: 0,
                locations: 3,
                maps: 2
            }
        );
        let copy = maps
            .join(COPIES_DIR)
            .join("lantern-quest")
            .join(&first.name);
        assert!(copy.join("tiles/world/0/0/0.png").is_file());
        // The app's own records are not copied.
        assert!(!copy.join(META_DIR).exists());
        // Hard links: the map image takes no room twice.
        assert!(first.linked);
        assert_eq!(first.extra_bytes, 0);
        // The games of the folder are still just the one.
        let (packs, others) = crate::library::packs_in(&maps);
        let seen: Vec<PathBuf> = packs
            .into_iter()
            .map(|(path, _)| path)
            .chain(others)
            .collect();
        assert_eq!(seen, vec![pack.clone()]);

        // Nothing changed since: no second copy.
        assert!(keep(&pack, "lantern-quest", Why::Session, 1)
            .unwrap()
            .is_none());
        // A session writes the game again (through new files, as the apps do).
        write_lists(&pack, 5);
        let second = keep(&pack, "lantern-quest", Why::Rebuild, 1)
            .unwrap()
            .unwrap();
        assert_eq!(second.counts.pages, 5);
        let listed = list(&pack, "lantern-quest");
        assert_eq!(listed.copies.len(), 1, "one copy a game by default");
        assert_eq!(listed.copies[0].name, second.name);
        assert_eq!(listed.copies[0].why, Why::Rebuild);
        // Two copies when asked: the older stays, and takes the room of its old lists.
        write_lists(&pack, 6);
        keep(&pack, "lantern-quest", Why::Session, 2)
            .unwrap()
            .unwrap();
        let listed = list(&pack, "lantern-quest");
        assert_eq!(listed.copies.len(), 2);
        assert_eq!(listed.current.pages, 6);
        assert_eq!(listed.copies[0].counts.pages, 6);
        assert_eq!(listed.copies[1].counts.pages, 5);
        assert!(listed.copies[1].extra_bytes > 0);
        assert!(listed.copies[1].extra_bytes < 1000);
    }

    #[test]
    fn going_back_swaps_whole_and_can_be_undone() {
        let dir = TempDir::new("previous-restore");
        let maps = dir.0.join("Maps");
        let pack = game(&maps, 3);
        let kept = keep(&pack, "lantern-quest", Why::Session, 1)
            .unwrap()
            .unwrap();
        // The session: more pages, a new picture, a map image downloaded.
        write_lists(&pack, 9);
        fs::create_dir_all(pack.join("pictures")).unwrap();
        fs::write(pack.join("pictures/new.png"), b"new").unwrap();
        fs::write(pack.join("tiles/world/0/0/1.png"), b"more").unwrap();

        let back = restore(&pack, "lantern-quest", &kept.name, 1).unwrap();
        assert_eq!(back.counts.pages, 3);
        assert_eq!(counts_of(&pack).pages, 3);
        assert!(!pack.join("pictures/new.png").exists());
        assert!(!pack.join("tiles/world/0/0/1.png").exists());
        assert!(pack.join("tiles/world/0/0/0.png").is_file());
        // The app's own records stay with the game.
        assert!(pack.join(META_DIR).join("download-job.json").is_file());
        let copies = maps.join(COPIES_DIR).join("lantern-quest");
        assert!(!copies.join(STAGED).exists());
        assert!(!copies.join(ASIDE).exists());
        assert!(!copies.join(JOURNAL).exists());
        // The copy taken is the game now; the game as it was is the one to go back to.
        let listed = list(&pack, "lantern-quest");
        assert_eq!(listed.copies.len(), 1);
        assert_eq!(listed.copies[0].name, back.undo);
        assert_eq!(listed.copies[0].why, Why::Back);
        assert_eq!(listed.copies[0].counts.pages, 9);

        // Undo.
        let again = restore(&pack, "lantern-quest", &back.undo, 1).unwrap();
        assert_eq!(again.counts.pages, 9);
        assert_eq!(fs::read(pack.join("pictures/new.png")).unwrap(), b"new");
        assert_eq!(
            fs::read(pack.join("tiles/world/0/0/1.png")).unwrap(),
            b"more"
        );
    }

    #[test]
    fn going_back_waits_for_nobody_and_refuses_while_the_game_is_busy() {
        let dir = TempDir::new("previous-busy");
        let maps = dir.0.join("Maps");
        let pack = game(&maps, 3);
        let kept = keep(&pack, "lantern-quest", Why::Session, 1)
            .unwrap()
            .unwrap();
        write_lists(&pack, 4);
        let held = PackLock::acquire(&pack).unwrap();
        let error = restore(&pack, "lantern-quest", &kept.name, 1).unwrap_err();
        assert!(error.contains("Another Atlas window or app"), "{error}");
        drop(held);
        assert_eq!(counts_of(&pack).pages, 4);
        assert!(restore(&pack, "lantern-quest", "../elsewhere", 1).is_err());
        assert!(restore(&pack, "lantern-quest", "20200101T000000000Z", 1).is_err());
    }

    #[test]
    fn a_swap_stopped_in_the_middle_is_finished_at_the_next_start() {
        let dir = TempDir::new("previous-finish");
        let maps = dir.0.join("Maps");
        let pack = game(&maps, 3);
        let kept = keep(&pack, "lantern-quest", Why::Session, 1)
            .unwrap()
            .unwrap();
        write_lists(&pack, 7);
        let copies = maps.join(COPIES_DIR).join("lantern-quest");
        // As restore leaves it when the app stops after moving the game's files aside.
        let undo = make_copy(
            &pack,
            "lantern-quest",
            &copies,
            Why::Back,
            fingerprint(&pack),
        )
        .unwrap();
        fs::write(
            copies.join(JOURNAL),
            serde_json::to_vec(&Journal {
                copy: kept.name.clone(),
                undo: undo.name.clone(),
            })
            .unwrap(),
        )
        .unwrap();
        fs::create_dir_all(copies.join(ASIDE)).unwrap();
        fs::rename(
            pack.join("guides.json"),
            copies.join(ASIDE).join("guides.json"),
        )
        .unwrap();
        // Nothing else may change the game meanwhile.
        assert!(remove(&pack, "lantern-quest", None).is_err());

        finish_at_start(&maps);
        assert_eq!(counts_of(&pack).pages, 3);
        assert!(!copies.join(JOURNAL).exists());
        let listed = list(&pack, "lantern-quest");
        assert_eq!(listed.copies.len(), 1);
        assert_eq!(listed.copies[0].counts.pages, 7);
    }

    #[test]
    fn removing_copies_and_finding_those_of_games_gone() {
        let dir = TempDir::new("previous-remove");
        let maps = dir.0.join("Maps");
        let pack = game(&maps, 3);
        keep(&pack, "lantern-quest", Why::Session, 1)
            .unwrap()
            .unwrap();
        write_lists(&pack, 4);
        assert_eq!(list(&pack, "lantern-quest").copies.len(), 1);
        assert!(orphans(&maps, &|id| id == "lantern-quest").is_empty());
        // The game is deleted: its copies are left over.
        let gone = orphans(&maps, &|_| false);
        assert!(gone.is_empty(), "its folder is still there");
        fs::remove_dir_all(&pack).unwrap();
        let gone = orphans(&maps, &|_| false);
        assert_eq!(gone.len(), 1);
        assert_eq!(gone[0].0, "lantern-quest");
        assert!(gone[0].1 > 5000);
        fs::create_dir_all(pack.join("import")).unwrap();
        write_lists(&pack, 2);
        let freed = remove(&pack, "lantern-quest", None).unwrap();
        assert!(freed > 0);
        assert!(!maps.join(COPIES_DIR).exists());
    }
}
