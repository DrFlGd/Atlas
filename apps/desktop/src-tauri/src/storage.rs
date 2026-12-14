//! "Storage" (the app with downloads only): how much room each game takes
//! on this computer, in parts the person can act on, and the files in the
//! maps folder no game uses.
//!
//! **A game's room** ([`measure`]) is measured from its folder on disk, by
//! its parts: pages (its pages and the saved pages they were read from),
//! pictures, map images (and 3D maps), videos (and other media), the offline
//! copy of its site, the files of the site's own look, its earlier copies
//! (see `previous.rs`, only the room they take beyond the game) and the
//! rest. Measuring a large folder can be stopped ([`Measures::cancel`]).
//!
//! **Files no game uses** ([`leftovers`]): only what the apps themselves
//! leave in the maps folder and this module recognises: the earlier copies
//! of a game that is not there any more, a game's folder whose removal did
//! not finish (`.deleting-*`), what an unfinished session or download left
//! in the apps' working folders (`.importing-*`, only while nothing is being
//! read or downloaded) and half-written files (`*.part`). Never the
//! person's own files (`*.my-*.json`, `*.guide-links.json`,
//! `game-groups.json`, `*.my-pictures`, `<game>.progress*` with its lock,
//! backups folder and half-written file), never a
//! game, and never anything it does not recognise.

use std::{
    collections::HashMap,
    fs,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, PoisonError,
    },
};

use serde::Serialize;

use crate::{previous, removal::DELETING_PREFIX};

/// A game's room on disk, by part, in bytes.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Storage {
    pub pages: u64,
    pub pictures: u64,
    pub map_images: u64,
    pub videos: u64,
    pub offline: u64,
    pub look: u64,
    pub previous: u64,
    pub other: u64,
    pub total: u64,
    /// Files counted.
    pub files: u64,
    /// Measuring was stopped: the figures are what was counted until then.
    pub stopped: bool,
}

/// The part a top-level entry of a game's folder belongs to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Part {
    Pages,
    Pictures,
    MapImages,
    Videos,
    Offline,
    Look,
    Other,
}

fn part_of(name: &str) -> Part {
    match name {
        "guides.json" | "sections.json" | "import" => Part::Pages,
        "pictures" | "pictures.json" => Part::Pictures,
        "tiles" | "offline-tiles" | "scene" => Part::MapImages,
        "videos" | "videos.json" | "media" | "media.json" => Part::Videos,
        "look" | "look.json" => Part::Look,
        _ => Part::Other,
    }
}

impl Storage {
    fn add(&mut self, part: Part, bytes: u64) {
        match part {
            Part::Pages => self.pages += bytes,
            Part::Pictures => self.pictures += bytes,
            Part::MapImages => self.map_images += bytes,
            Part::Videos => self.videos += bytes,
            Part::Offline => self.offline += bytes,
            Part::Look => self.look += bytes,
            Part::Other => self.other += bytes,
        }
        self.total += bytes;
    }
}

/// Adds the files under `dir` to `part`; false when stopped.
fn walk(dir: &Path, part: Part, out: &mut Storage, stop: &AtomicBool) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        return true;
    };
    for entry in entries.flatten() {
        if stop.load(Ordering::Relaxed) {
            return false;
        }
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_symlink() {
            continue;
        }
        if kind.is_dir() {
            if !walk(&entry.path(), part, out, stop) {
                return false;
            }
        } else if let Ok(meta) = entry.metadata() {
            out.add(part, meta.len());
            out.files += 1;
        }
    }
    true
}

/// Measures the game `pack_id` in `pack_dir`, by part; stops early (and
/// says so) when `stop` is set.
pub fn measure(pack_dir: &Path, pack_id: &str, stop: &AtomicBool) -> Storage {
    let mut out = Storage::default();
    let Ok(entries) = fs::read_dir(pack_dir) else {
        return out;
    };
    for entry in entries.flatten() {
        if stop.load(Ordering::Relaxed) {
            out.stopped = true;
            return out;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_symlink() {
            continue;
        }
        let path = entry.path();
        if kind.is_dir() && name == crate::packs::IMPORT_DIR {
            // The offline copy is a part of its own; the rest is the saved pages.
            if let Ok(inside) = fs::read_dir(&path) {
                for one in inside.flatten() {
                    let Ok(kind) = one.file_type() else { continue };
                    let part = if one.file_name() == "offline" {
                        Part::Offline
                    } else {
                        Part::Pages
                    };
                    if kind.is_dir() {
                        if !walk(&one.path(), part, &mut out, stop) {
                            out.stopped = true;
                            return out;
                        }
                    } else if kind.is_file() {
                        if let Ok(meta) = one.metadata() {
                            out.add(part, meta.len());
                            out.files += 1;
                        }
                    }
                }
            }
        } else if kind.is_dir() {
            if !walk(&path, part_of(&name), &mut out, stop) {
                out.stopped = true;
                return out;
            }
        } else if let Ok(meta) = entry.metadata() {
            out.add(part_of(&name), meta.len());
            out.files += 1;
        }
    }
    let copies: u64 = previous::list(pack_dir, pack_id)
        .copies
        .iter()
        .map(|copy| copy.extra_bytes)
        .sum();
    out.previous = copies;
    out.total += copies;
    out
}

/// The measures running, by game, to stop them.
#[derive(Default)]
pub struct Measures(Mutex<HashMap<String, Arc<AtomicBool>>>);

impl Measures {
    /// A new measure of `pack_id`: its stop switch.
    pub fn start(&self, pack_id: &str) -> Arc<AtomicBool> {
        let stop = Arc::new(AtomicBool::new(false));
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(pack_id.to_owned(), Arc::clone(&stop));
        stop
    }

    pub fn done(&self, pack_id: &str, stop: &Arc<AtomicBool>) {
        let mut all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if all.get(pack_id).is_some_and(|one| Arc::ptr_eq(one, stop)) {
            all.remove(pack_id);
        }
    }

    /// Stops the measure of `pack_id`, or every measure.
    pub fn cancel(&self, pack_id: Option<&str>) {
        let all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        for (id, stop) in all.iter() {
            if pack_id.is_none_or(|one| one == id) {
                stop.store(true, Ordering::Relaxed);
            }
        }
    }
}

/// What a file or folder no game uses is.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LeftoverKind {
    /// The earlier copies of a game that is not there any more.
    PreviousCopies,
    /// A game whose removal did not finish.
    Removing,
    /// What an unfinished session or download left.
    Unfinished,
    /// A half-written file.
    Part,
}

/// One file or folder of the maps folder no game uses.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Leftover {
    /// Its path in the maps folder, with `/`: what removing it names.
    pub name: String,
    pub kind: LeftoverKind,
    pub bytes: u64,
}

/// A half-written file counts as left over once it is this old.
const PART_AGE: std::time::Duration = std::time::Duration::from_secs(600);

/// The working folders where sessions and downloads keep what they have
/// not saved yet.
const WORKING_DIRS: &[&str] = &[
    ".importing-picture-cuts",
    ".importing-scene-builds",
    crate::videos::STAGING_DIR,
];

/// Whether a file name is one of the person's own files, which this
/// module never lists or removes.
pub fn is_own_file(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.contains(".my-")
        || lower.ends_with(".guide-links.json")
        || lower == "game-groups.json"
        || lower.ends_with(".my-pictures")
        // A game's progress file and what goes with it: its lock, its
        // backups folder, a file kept aside as unreadable and the
        // half-written file of a write under way (see `progressfile.rs`).
        || lower.contains(".progress")
}

fn bytes_of(path: &Path) -> u64 {
    let mut out = Storage::default();
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() => {
            walk(path, Part::Other, &mut out, &AtomicBool::new(false));
            out.total
        }
        Ok(meta) => meta.len(),
        Err(_) => 0,
    }
}

/// The files and folders of the maps folder `maps` no game uses, that the
/// apps left: `known` says whether a game id is a game of the Library;
/// `busy` (a session, a job or a download under way) leaves the working
/// folders out.
pub fn leftovers(maps: &Path, known: &dyn Fn(&str) -> bool, busy: bool) -> Vec<Leftover> {
    let mut out = Vec::new();
    for (id, bytes) in previous::orphans(maps, known) {
        out.push(Leftover {
            name: format!("{}/{id}", previous::COPIES_DIR),
            kind: LeftoverKind::PreviousCopies,
            bytes,
        });
    }
    let Ok(entries) = fs::read_dir(maps) else {
        return out;
    };
    let mut names: Vec<(String, bool)> = entries
        .flatten()
        .filter_map(|entry| {
            let kind = entry.file_type().ok()?;
            if kind.is_symlink() {
                return None;
            }
            Some((
                entry.file_name().to_string_lossy().into_owned(),
                kind.is_dir(),
            ))
        })
        .collect();
    names.sort();
    for (name, dir) in names {
        if is_own_file(&name) {
            continue;
        }
        let path = maps.join(&name);
        if dir && name.starts_with(DELETING_PREFIX) {
            out.push(Leftover {
                bytes: bytes_of(&path),
                name,
                kind: LeftoverKind::Removing,
            });
        } else if dir && WORKING_DIRS.contains(&name.as_str()) {
            if busy {
                continue;
            }
            let Ok(inside) = fs::read_dir(&path) else {
                continue;
            };
            let mut inner: Vec<String> = inside
                .flatten()
                .filter(|one| one.file_type().is_ok_and(|kind| !kind.is_symlink()))
                .map(|one| one.file_name().to_string_lossy().into_owned())
                .collect();
            inner.sort();
            for one in inner {
                out.push(Leftover {
                    bytes: bytes_of(&path.join(&one)),
                    name: format!("{name}/{one}"),
                    kind: LeftoverKind::Unfinished,
                });
            }
        } else if !dir && name.ends_with(".part") {
            // One being written now is not a leftover: only one not touched for a while.
            let old = fs::symlink_metadata(&path)
                .and_then(|meta| meta.modified())
                .ok()
                .and_then(|at| at.elapsed().ok())
                .is_some_and(|age| age >= PART_AGE);
            if busy || !old {
                continue;
            }
            out.push(Leftover {
                bytes: bytes_of(&path),
                name,
                kind: LeftoverKind::Part,
            });
        }
    }
    out
}

/// Removes the files and folders named, each only when it is still one
/// [`leftovers`] lists: the bytes freed, and the names not removed.
pub fn remove_leftovers(
    maps: &Path,
    names: &[String],
    known: &dyn Fn(&str) -> bool,
    busy: bool,
) -> (u64, Vec<String>) {
    let listed = leftovers(maps, known, busy);
    let mut freed = 0;
    let mut kept = Vec::new();
    for name in names {
        let Some(one) = listed.iter().find(|one| &one.name == name) else {
            kept.push(name.clone());
            continue;
        };
        let path = maps.join(one.name.replace('/', std::path::MAIN_SEPARATOR_STR));
        let removed = match fs::symlink_metadata(&path) {
            Ok(meta) if meta.is_dir() => fs::remove_dir_all(&path),
            Ok(_) => fs::remove_file(&path),
            Err(error) => Err(error),
        };
        match removed {
            Ok(()) => freed += one.bytes,
            Err(_) => kept.push(name.clone()),
        }
    }
    // An empty folder of copies goes too.
    let _ = fs::remove_dir(maps.join(previous::COPIES_DIR));
    (freed, kept)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tiles::store::tests::TempDir;

    fn file(path: &Path, bytes: usize) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, vec![1u8; bytes]).unwrap();
    }

    #[test]
    fn measures_a_game_by_part() {
        let dir = TempDir::new("storage-measure");
        let maps = dir.0.join("Maps");
        let pack = maps.join("lantern-quest");
        file(&pack.join("manifest.json"), 100);
        file(&pack.join("guides.json"), 1_000);
        file(&pack.join("import/index.json"), 10);
        file(&pack.join("import/page-1.json"), 2_000);
        file(&pack.join("import/offline/index.json"), 30);
        file(&pack.join("import/offline/bodies/a"), 40_000);
        file(&pack.join("pictures/a.png"), 3_000);
        file(&pack.join("pictures.json"), 50);
        file(&pack.join("tiles/world/0/0/0.png"), 20_000);
        file(&pack.join("offline-tiles/world.json"), 20);
        file(&pack.join("videos/v.mp4"), 500_000);
        file(&pack.join("videos.json"), 40);
        file(&pack.join("look/font.woff2"), 7_000);
        file(&pack.join("look.json"), 5);
        file(&pack.join(".atlas/download-job.json"), 3);
        let measured = measure(&pack, "lantern-quest", &AtomicBool::new(false));
        assert_eq!(measured.pages, 3_010);
        assert_eq!(measured.offline, 40_030);
        assert_eq!(measured.pictures, 3_050);
        assert_eq!(measured.map_images, 20_020);
        assert_eq!(measured.videos, 500_040);
        assert_eq!(measured.look, 7_005);
        assert_eq!(measured.other, 103);
        assert_eq!(measured.previous, 0);
        assert_eq!(measured.files, 15);
        assert_eq!(
            measured.total,
            3_010 + 40_030 + 3_050 + 20_020 + 500_040 + 7_005 + 103
        );
        assert!(!measured.stopped);
        // An earlier copy counts only the room it takes beyond the game.
        previous::keep(&pack, "lantern-quest", previous::Why::Session, 1).unwrap();
        crate::manifest::write_atomic(&pack.join("guides.json"), &[2u8; 1_200]).unwrap();
        let again = measure(&pack, "lantern-quest", &AtomicBool::new(false));
        assert_eq!(again.previous, 1_000);
        // Stopped: says so.
        let stopped = measure(&pack, "lantern-quest", &AtomicBool::new(true));
        assert!(stopped.stopped);
    }

    #[test]
    fn measures_can_be_stopped_by_game() {
        let measures = Measures::default();
        let a = measures.start("a");
        let b = measures.start("b");
        measures.cancel(Some("a"));
        assert!(a.load(Ordering::Relaxed));
        assert!(!b.load(Ordering::Relaxed));
        measures.cancel(None);
        assert!(b.load(Ordering::Relaxed));
        measures.done("a", &a);
        measures.done("b", &b);
        assert!(measures.0.lock().unwrap().is_empty());
    }

    #[test]
    fn finds_only_what_the_apps_left_and_never_own_files() {
        let dir = TempDir::new("storage-leftovers");
        let maps = dir.0.join("Maps");
        // A game, and the person's own files beside it.
        file(&maps.join("lantern-quest/manifest.json"), 10);
        for own in [
            "lantern-quest.my-lists.json",
            "lantern-quest.my-notes.json",
            "lantern-quest.guide-links.json",
            "game-groups.json",
            "lantern-quest.progress.json",
            "lantern-quest.progress-2.json",
            "lantern-quest.progress.lock",
            "lantern-quest.progress.20261201T000000000Z.unreadable.json",
            "lantern-quest.progress-backups/lantern-quest.progress.20261201T000000000Z.json",
            "gone-game.progress.json",
            ".lantern-quest.progress.json.part",
        ] {
            file(&maps.join(own), 5);
        }
        fs::File::options()
            .write(true)
            .open(maps.join(".lantern-quest.progress.json.part"))
            .unwrap()
            .set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(3_600))
            .unwrap();
        fs::create_dir_all(maps.join("lantern-quest.my-pictures")).unwrap();
        file(&maps.join("lantern-quest.my-pictures/p.jpg"), 5);
        // Things it does not know: left alone.
        file(&maps.join("notes.txt"), 5);
        file(&maps.join("some-folder/thing.bin"), 5);
        file(&maps.join(".hidden-thing/x"), 5);
        // What the apps left.
        file(&maps.join(".deleting-old-game/manifest.json"), 300);
        file(&maps.join(".importing-videos/v-123/video.mp4"), 4_000);
        file(&maps.join(".importing-picture-cuts/cut-1/0.png"), 600);
        file(&maps.join(".game-groups.json.part"), 7);
        fs::File::options()
            .write(true)
            .open(maps.join(".game-groups.json.part"))
            .unwrap()
            .set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(3_600))
            .unwrap();
        // One being written now is not listed.
        file(&maps.join(".lantern-quest.my-lists.json.part"), 7);
        file(&maps.join(".settings.json.part"), 7);
        file(
            &maps.join(".previous-copies/gone-game/20261201T000000000Z/manifest.json"),
            50,
        );

        let known = |id: &str| id == "lantern-quest";
        let found = leftovers(&maps, &known, false);
        let names: Vec<&str> = found.iter().map(|one| one.name.as_str()).collect();
        assert_eq!(
            names,
            vec![
                ".previous-copies/gone-game",
                ".deleting-old-game",
                ".game-groups.json.part",
                ".importing-picture-cuts/cut-1",
                ".importing-videos/v-123",
            ]
        );
        assert_eq!(found[0].bytes, 50);
        assert_eq!(found[4].bytes, 4_000);
        // While something is read or downloaded, the working folders are left out.
        let busy = leftovers(&maps, &known, true);
        assert_eq!(busy.len(), 2);

        // Removing: only what is listed; a name not listed stays.
        let (freed, kept) = remove_leftovers(
            &maps,
            &[
                ".importing-videos/v-123".to_owned(),
                ".deleting-old-game".to_owned(),
                "lantern-quest.my-notes.json".to_owned(),
                "notes.txt".to_owned(),
                "../outside".to_owned(),
                ".previous-copies/gone-game".to_owned(),
                "lantern-quest.progress-backups".to_owned(),
                ".lantern-quest.progress.json.part".to_owned(),
            ],
            &known,
            false,
        );
        assert_eq!(freed, 4_000 + 300 + 50);
        assert_eq!(
            kept,
            vec![
                "lantern-quest.my-notes.json",
                "notes.txt",
                "../outside",
                "lantern-quest.progress-backups",
                ".lantern-quest.progress.json.part",
            ]
        );
        assert!(!maps.join(".importing-videos/v-123").exists());
        assert!(!maps.join(".previous-copies").exists());
        for own in [
            "lantern-quest.my-notes.json",
            "lantern-quest.guide-links.json",
            "game-groups.json",
            "lantern-quest.progress.json",
            "lantern-quest.progress.lock",
            "lantern-quest.progress.20261201T000000000Z.unreadable.json",
            "lantern-quest.progress-backups/lantern-quest.progress.20261201T000000000Z.json",
            "gone-game.progress.json",
            ".lantern-quest.progress.json.part",
            "lantern-quest.my-pictures/p.jpg",
            "notes.txt",
            "some-folder/thing.bin",
            ".hidden-thing/x",
            "lantern-quest/manifest.json",
        ] {
            assert!(maps.join(own).exists(), "{own}");
        }
        assert!(is_own_file("Lantern-Quest.MY-lists.json"));
        assert!(!is_own_file(".deleting-x"));
    }
}
