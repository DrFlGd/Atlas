//! Reading a pack file: its header alone, or the whole file into the
//! maps folder.
//!
//! The file is untrusted. Before anything is written, every entry is
//! checked: its name must be a plain relative path (no `..`, no absolute
//! path or drive letter, no hidden segment such as `.atlas`, no `\`), and
//! one of the pack's JSON files, a layer's status file, or a map image at
//! a place one of the pack's own layer templates gives (or its "not on the
//! server" marker), or a picture its `pictures.json` lists, or one of the
//! person's own files (`mine/`, checked to be this game's and kept apart,
//! never written into the pack's folder); no symbolic links; sizes within
//! limits; the manifest's pack id the header's. Then there must be room on
//! the disk for all of it.
//! The pack is unpacked into a hidden folder in the maps folder and moved
//! into place only when complete, so a failure or a cancel leaves nothing
//! half written.

use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{self, BufReader, Read, Write},
    path::{Path, PathBuf},
};

use atlas_pack::{
    is_media_file_name, is_media_text_name, is_video_file_name, MAX_GUIDEBOOK_TEXT_BYTES,
    MAX_MEDIA_BYTES, MAX_MEDIA_TEXT_BYTES, MAX_SUBTITLE_BYTES, MAX_VIDEO_BYTES, MEDIA_FILE,
    VERSION_SKIPS_UNKNOWN, VERSION_WITH_LOOK, VERSION_WITH_MEDIA, VERSION_WITH_VIDEOS, VIDEOS_FILE,
};
use serde_json::Value;
use zip::ZipArchive;

use super::{
    is_picture_path, is_preview_name, parse_layers, refusal_text,
    scene::{named_scene_files, MAX_SCENE_FILE_BYTES, VERSION_WITH_SCENES},
    space, Header, ImportedRecord, LayerInfo, Mine, Progress, Stop, TileKind, HEADER_FILE,
    IMPORTED_RECORD, MAX_MINE_PICTURE_BYTES, MAX_PICTURE_BYTES, MAX_PREVIEWS, MAX_PREVIEW_BYTES,
    MINE_ENTRIES, MINE_PICTURES_DIR, PICTURES_FILE, VERSION_WITH_PREVIEWS,
};
use crate::{
    library::{packs_in, PackLock, MAX_PACK_BYTES, MAX_PACK_FILE_BYTES, META_DIR, PACK_FILES},
    manifest::{now_rfc3339, read_head, MANIFEST_FILE, MAX_MANIFEST_BYTES},
    ownlists::MAX_OWN_LISTS_BYTES,
    ownpictures,
    packs::is_valid_pack_id,
    removal::{self, is_real_dir, FileOps},
    tiles::{
        pyramid::relative_path,
        status::{LayerStatus, STATUS_DIR, STATUS_FORMAT},
        store::MISSING_SUFFIX,
    },
};

/// Name prefix of the hidden folder a pack is unpacked into.
pub const IMPORTING_PREFIX: &str = ".importing-";
/// A map image larger than this is not one (the downloader's limit).
const MAX_IMAGE_BYTES: u64 = 16 << 20;
/// A status file larger than this is not one.
const MAX_STATUS_BYTES: u64 = 1 << 20;
/// More entries than this is not a pack file.
const MAX_ENTRIES: usize = 4_000_000;
/// Room kept free on the disk besides the unpacked files.
pub(crate) const SPACE_MARGIN: u64 = 64 << 20;

const NOT_A_PACK_FILE: &str = "This file is not an Atlas pack file.";

/// A finished import.
#[derive(Clone, Debug)]
pub struct Imported {
    pub pack_id: String,
    pub title: String,
    /// The pack's folder in the maps folder.
    pub folder: PathBuf,
    /// A pack with this id was there and was replaced (in the same folder).
    pub replaced: bool,
    pub header: Header,
    /// The person's own lists, locations and types the file carried, checked
    /// to be this game's. They are not written anywhere: the caller adds
    /// them to what the person has.
    pub mine: Mine,
}

/// Reads a pack file's header, its first entry, without reading the rest
/// of the file (see the `atlas-pack` crate), with a refusal in this app's
/// words (see [`refusal_text`]).
pub fn read_header(file: &Path) -> Result<Header, String> {
    atlas_pack::read_header(file).map_err(|refusal| refusal_text(&refusal))
}

/// [`read_header`] from the start of a file being read in order, such as
/// one Android's picker opened, which may not be able to seek.
pub fn read_header_from(file: impl Read) -> Result<Header, String> {
    atlas_pack::read_header_from(file).map_err(|refusal| refusal_text(&refusal))
}

/// The existing folder of a pack id in the maps folder, if any: one whose
/// manifest names it (whatever the folder is called), else `<id>` itself
/// when a folder or file of that name is there.
pub fn existing_folder(maps_folder: &Path, pack_id: &str) -> Result<Option<PathBuf>, String> {
    if let Some((dir, _)) = packs_in(maps_folder)
        .0
        .into_iter()
        .find(|(_, head)| head.id == pack_id)
    {
        return Ok(Some(dir));
    }
    let named = maps_folder.join(pack_id);
    if fs::symlink_metadata(&named).is_ok() {
        return Err(format!(
            "The maps folder already has a folder called {pack_id} that is not this game's pack, so nothing was imported. Move or rename that folder first."
        ));
    }
    Ok(None)
}

/// Imports a pack file into the maps folder.
///
/// `file` is the path of an `.atlaspack` file (a file that Android's picker
/// hands over as a `content://` address is to be copied to the app's cache
/// first, and that path passed);
/// `maps_folder` is the folder that holds one folder per pack. The pack
/// goes to `<maps folder>/<pack id>/`, or, when a pack with that id is
/// already in the maps folder, replaces that one in its own folder (same
/// id, so progress such as found marks, which is kept by pack id, stays),
/// under its lock. The caller decides whether a replace is wanted and
/// whether the pack id may be imported at all (packs that come with the
/// app, downloads that are running): see [`super::shell::check_import`].
///
/// `progress` is told after each entry; `cancelled` is asked between
/// entries. A failure or cancel leaves the maps folder as it was.
pub fn import(
    file: &Path,
    maps_folder: &Path,
    progress: &mut dyn FnMut(Progress),
    cancelled: &dyn Fn() -> bool,
) -> Result<Imported, Stop> {
    import_with(
        file,
        maps_folder,
        &FileOps::default(),
        &space::available,
        progress,
        cancelled,
    )
}

/// [`import`], with the file operations and the free space check given
/// (tests act out files in use and a full disk).
pub(crate) fn import_with(
    file: &Path,
    maps_folder: &Path,
    ops: &FileOps,
    free_space: &dyn Fn(&Path) -> Option<u64>,
    progress: &mut dyn FnMut(Progress),
    cancelled: &dyn Fn() -> bool,
) -> Result<Imported, Stop> {
    import_with_record(
        file,
        maps_folder,
        ops,
        free_space,
        None,
        progress,
        cancelled,
    )
}

/// A record of the app's own written into the pack folder's `.atlas/`
/// with the import, before the folder is moved into place: its file name
/// there and its bytes (see `madepack`, a map opened for editing).
pub(crate) type ExtraRecord<'a> = Option<(&'a str, &'a [u8])>;

/// [`import_with`], with `extra` written into the new folder's `.atlas/`
/// beside the record of the file it came from, so the folder never exists
/// in its place without it.
pub(crate) fn import_with_record(
    file: &Path,
    maps_folder: &Path,
    ops: &FileOps,
    free_space: &dyn Fn(&Path) -> Option<u64>,
    extra: ExtraRecord<'_>,
    progress: &mut dyn FnMut(Progress),
    cancelled: &dyn Fn() -> bool,
) -> Result<Imported, Stop> {
    let header = read_header(file)?;
    if !is_valid_pack_id(&header.pack_id) {
        return Err(Stop::Failed(
            "This pack file names a game id that Atlas cannot use.".to_owned(),
        ));
    }
    let opened = File::open(file).map_err(|error| format!("Could not open the file: {error}"))?;
    let mut archive = ZipArchive::new(BufReader::new(opened))
        .map_err(|_| "This pack file is damaged: its list of contents cannot be read.")
        .map_err(str::to_owned)?;
    let checked = check_entries(&mut archive, &header)?;

    fs::create_dir_all(maps_folder)
        .map_err(|error| format!("Could not create the maps folder: {error}"))?;
    let existing = existing_folder(maps_folder, &header.pack_id)?;
    match free_space(maps_folder) {
        Some(free) if free < checked.bytes.saturating_add(SPACE_MARGIN) => {
            return Err(Stop::Failed(format!(
                "There is not enough free space for this game: it needs {} and the drive of the maps folder has {} free.",
                space::describe(checked.bytes),
                space::describe(free)
            )));
        }
        _ => {}
    }

    let mut temp = TempFolder::create(maps_folder, &header.pack_id, ops)?;
    let mut done = Progress {
        entries_done: 0,
        entries_total: checked.entries.len() as u64,
        bytes_done: 0,
        bytes_total: checked.bytes,
        ..Progress::default()
    };
    // Map images first, then the status files, the pack files and the
    // manifest last, so the folder is a pack only once it is complete.
    let order = |kind: &Kind| match kind {
        Kind::Image
        | Kind::Marker
        | Kind::Picture
        | Kind::Scene
        | Kind::Guidebook
        | Kind::GuidebookText
        | Kind::Video
        | Kind::Media
        | Kind::Unknown
        | Kind::Look => 0,
        Kind::Status(_) => 1,
        Kind::PackFile | Kind::Mine(_) | Kind::MinePicture | Kind::Preview => 2,
    };
    let mut entries: Vec<&Checked> = checked.entries.iter().collect();
    entries.sort_by_key(|entry| (order(&entry.kind), entry.name == MANIFEST_FILE));
    for entry in entries {
        if cancelled() {
            return Err(Stop::Cancelled);
        }
        let target = temp.path.join(relative_path(&entry.name).expect("checked"));
        let written = match &entry.json {
            Some(bytes) => write_new(&target, &mut &bytes[..], entry.size),
            None => {
                let mut zipped = archive
                    .by_index(entry.index)
                    .map_err(|_| damaged(&entry.name))?;
                write_new(&target, &mut zipped, entry.size)
            }
        };
        written.map_err(|error| match error.kind() {
            io::ErrorKind::InvalidData => damaged(&entry.name),
            _ => Stop::Failed(format!("Could not write {}: {error}", entry.name)),
        })?;
        done.entries_done += 1;
        done.bytes_done += entry.size;
        progress(done);
    }
    if cancelled() {
        return Err(Stop::Cancelled);
    }
    let head = read_head(&temp.path)
        .map_err(|reason| format!("The game in this pack file cannot be used: {reason}."))?;
    if head.id != header.pack_id {
        return Err(Stop::Failed(
            "The game inside this pack file is not the one its description names.".to_owned(),
        ));
    }
    let record = ImportedRecord {
        imported_at: now_rfc3339(),
        file_name: file
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default(),
        header: header.clone(),
    };
    let meta = temp.path.join(META_DIR);
    fs::create_dir_all(&meta)
        .and_then(|()| {
            fs::write(
                meta.join(IMPORTED_RECORD),
                serde_json::to_vec_pretty(&record).expect("the record serialises"),
            )
        })
        .and_then(|()| match extra {
            Some((name, bytes)) => fs::write(meta.join(name), bytes),
            None => Ok(()),
        })
        .map_err(|error| format!("Could not write the pack folder: {error}"))?;

    let (folder, replaced) = match existing {
        Some(dir) => {
            temp.replace(&dir)?;
            (dir, true)
        }
        None => {
            let dir = maps_folder.join(&header.pack_id);
            temp.move_to(&dir)?;
            (dir, false)
        }
    };
    Ok(Imported {
        pack_id: header.pack_id.clone(),
        title: head.title,
        folder,
        replaced,
        header,
        mine: checked.mine,
    })
}

/// What [`check_whole`] found a pack file to hold.
#[derive(Clone, Debug)]
pub struct CheckedWhole {
    pub header: Header,
    /// The pack's own title, from its manifest.
    pub title: String,
    /// The person's own things the file carries, checked to be this
    /// game's, as an import gives them (see [`Imported::mine`]).
    pub mine: Mine,
}

/// Checks a whole pack file exactly as [`import`] checks it, without
/// writing anything: the description, every entry's name, type, packing
/// and size, the JSON files and the person's own things as they are read,
/// every other entry read to its end against its size and checksum, and
/// the game in its manifest. For a pack file kept where it is rather than
/// unpacked (see `packfile::add`).
///
/// `progress` is told after each entry; `cancelled` is asked between
/// entries.
pub fn check_whole(
    file: &Path,
    progress: &mut dyn FnMut(Progress),
    cancelled: &dyn Fn() -> bool,
) -> Result<CheckedWhole, Stop> {
    let header = read_header(file)?;
    if !is_valid_pack_id(&header.pack_id) {
        return Err(Stop::Failed(
            "This pack file names a game id that Atlas cannot use.".to_owned(),
        ));
    }
    let opened = File::open(file).map_err(|error| format!("Could not open the file: {error}"))?;
    let mut archive = ZipArchive::new(BufReader::new(opened))
        .map_err(|_| "This pack file is damaged: its list of contents cannot be read.")
        .map_err(str::to_owned)?;
    let checked = check_entries(&mut archive, &header)?;
    let mut done = Progress {
        entries_done: 0,
        entries_total: checked.entries.len() as u64,
        bytes_done: 0,
        bytes_total: checked.bytes,
        ..Progress::default()
    };
    let mut manifest = None;
    for entry in &checked.entries {
        if cancelled() {
            return Err(Stop::Cancelled);
        }
        match &entry.json {
            Some(bytes) => {
                if entry.name == MANIFEST_FILE {
                    manifest = Some(String::from_utf8_lossy(bytes).into_owned());
                }
            }
            None => {
                // Read to its end, as an import writes it: the archive
                // checks the checksum there.
                let mut zipped = archive
                    .by_index(entry.index)
                    .map_err(|_| damaged(&entry.name))?;
                let read = io::copy(&mut (&mut zipped).take(entry.size + 1), &mut io::sink())
                    .map_err(|_| damaged(&entry.name))?;
                if read != entry.size {
                    return Err(damaged(&entry.name));
                }
            }
        }
        done.entries_done += 1;
        done.bytes_done += entry.size;
        progress(done);
    }
    let manifest = manifest.ok_or_else(|| refuse("This pack file has no manifest.json."))?;
    let head = crate::manifest::head_of_text(&manifest)
        .map_err(|reason| format!("The game in this pack file cannot be used: {reason}."))?;
    if head.id != header.pack_id {
        return Err(Stop::Failed(
            "The game inside this pack file is not the one its description names.".to_owned(),
        ));
    }
    Ok(CheckedWhole {
        header,
        title: head.title,
        mine: checked.mine,
    })
}

/// The person's own things a pack file carries (`mine/`), read and checked
/// exactly as an import reads them: the description and its id, every
/// entry's name, type, packing and size, the pack's JSON files and the own
/// files read whole and checked to be this game's, and each own photo
/// checked to be the picture it says. The map images are not read and
/// nothing is written. For a pack file read where it lies, whose own things
/// are offered to the person (see `madepack`).
pub fn read_mine(file: &Path) -> Result<(Header, Mine), Stop> {
    let header = read_header(file)?;
    if !is_valid_pack_id(&header.pack_id) {
        return Err(Stop::Failed(
            "This pack file names a game id that Atlas cannot use.".to_owned(),
        ));
    }
    let opened = File::open(file).map_err(|error| format!("Could not open the file: {error}"))?;
    let mut archive = ZipArchive::new(BufReader::new(opened))
        .map_err(|_| "This pack file is damaged: its list of contents cannot be read.")
        .map_err(str::to_owned)?;
    let checked = check_entries(&mut archive, &header)?;
    Ok((header, checked.mine))
}

fn damaged(name: &str) -> Stop {
    Stop::Failed(format!(
        "This pack file is damaged: {} cannot be read in full.",
        crate::activity::clean(name)
    ))
}

/// Copies `size` bytes from `data` into a new file; errs with
/// `InvalidData` when there are more or fewer.
fn write_new(target: &Path, data: &mut dyn Read, size: u64) -> io::Result<()> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut file = File::create(target)?;
    let copied = io::copy(&mut data.take(size + 1), &mut file)?;
    if copied != size {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "wrong size"));
    }
    file.flush()
}

// ---------------------------------------------------------------------------
// Checking the entries

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Kind {
    PackFile,
    /// One of a person's own files (`mine/`), by its place in [`MINE_ENTRIES`].
    Mine(usize),
    /// One of a person's own photos (`mine/pictures/<file>`).
    MinePicture,
    Status(usize),
    Image,
    Marker,
    /// A picture that `pictures.json` lists.
    Picture,
    /// A small picture of a map that the header lists (`preview/<name>.jpg`).
    Preview,
    /// A guidebook the header lists (`guidebooks/<name>.pdf` or `.cbz`).
    Guidebook,
    /// The text of a guidebook the header lists
    /// (`guidebooks/<name>.text.json`).
    GuidebookText,
    /// A model file of a 3D map that `maps.json` names (`scene/…`).
    Scene,
    /// A video's file or its subtitles, as `videos.json` names them
    /// (`videos/…`, version 12).
    Video,
    /// A picture or font of the wiki's own look, as `look.json` names it
    /// (`look/…`, version 13).
    Look,
    /// A media file other than a video (audio), its timed text or its
    /// transcript, as `media.json` names them (`media/…`, version 14).
    Media,
    /// From version 14, an entry no list of the file names, with a safe
    /// name: a part of the format added later, which this app does not
    /// know. It is passed over: neither written nor served.
    Unknown,
}

struct Checked {
    index: usize,
    name: String,
    kind: Kind,
    size: u64,
    /// JSON files are read and checked before anything is written.
    json: Option<Vec<u8>>,
}

struct CheckedFile {
    entries: Vec<Checked>,
    bytes: u64,
    /// A person's own files, read in full and kept apart from the pack.
    mine: Mine,
}

fn refuse(message: impl Into<String>) -> Stop {
    Stop::Failed(message.into())
}

/// Reads one entry in full, at most `cap` bytes.
fn read_entry<R: Read + io::Seek>(
    archive: &mut ZipArchive<R>,
    index: usize,
    name: &str,
    cap: u64,
) -> Result<Vec<u8>, Stop> {
    let entry = archive.by_index(index).map_err(|_| damaged(name))?;
    if entry.size() > cap {
        return Err(refuse(format!(
            "{} in this pack file is too large.",
            crate::activity::clean(name)
        )));
    }
    let size = entry.size();
    let mut bytes = Vec::with_capacity(usize::try_from(size).unwrap_or(0));
    entry
        .take(cap + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| damaged(name))?;
    if bytes.len() as u64 != size {
        return Err(damaged(name));
    }
    Ok(bytes)
}

/// The entries of a pack file, by name, as the rules read them.
pub(crate) trait PackEntries {
    /// Whether the file has an entry of this name.
    fn has(&mut self, name: &str) -> bool;
    /// The bytes of an entry it has, at most `cap` of them.
    fn read(&mut self, name: &str, cap: u64) -> Result<Vec<u8>, Stop>;
}

/// The entries of an archive being imported.
struct ArchiveEntries<'a, R>(&'a mut ZipArchive<R>);

impl<R: Read + io::Seek> PackEntries for ArchiveEntries<'_, R> {
    fn has(&mut self, name: &str) -> bool {
        self.0.index_for_name(name).is_some()
    }

    fn read(&mut self, name: &str, cap: u64) -> Result<Vec<u8>, Stop> {
        let index = self.0.index_for_name(name).ok_or_else(|| damaged(name))?;
        read_entry(self.0, index, name, cap)
    }
}

/// What a pack file may hold: the rules every entry after the description
/// is checked against, from the description and the pack's own files
/// (`manifest.json`, `maps.json`, `layers.json` and `pictures.json`). An
/// import and a pack file opened where it lies (see `inplace.rs`) check
/// with the same rules.
pub(crate) struct Rules {
    /// The pack's tile layers.
    pub(crate) layers: Vec<LayerInfo>,
    templates: Vec<Template>,
    /// The pictures `pictures.json` lists, the only ones it may hold.
    pictures: HashSet<String>,
    /// The model files of the 3D maps `maps.json` names, the only ones it
    /// may hold, and only from the version that has them.
    scenes: HashSet<String>,
    /// The small pictures the description lists, the only ones it may hold.
    previews: HashSet<String>,
    /// The guidebooks the description lists, and their text, the only ones
    /// it may hold: each entry name with its size when the description
    /// gives it (a guidebook's file). The issues of a magazine are held
    /// alike: each issue's file with its size, its text and its cover.
    guidebooks: HashMap<String, Option<u64>>,
    /// The files of the videos `videos.json` names, and their subtitles,
    /// the only ones it may hold, and only from the version that has them.
    videos: HashSet<String>,
    /// The pictures and fonts `look.json` names, the only ones of its look
    /// it may hold, and only from the version that has them.
    looks: HashSet<String>,
    /// The files of the media other than videos `media.json` names, with
    /// their timed text and transcripts, the only ones it may hold, and
    /// only from the version that has them.
    media: HashSet<String>,
    /// From [`VERSION_SKIPS_UNKNOWN`]: an entry with a safe name that no
    /// list names is passed over, not refused.
    skips_unknown: bool,
    /// The manifest says the game was made in the app (`madeInApp`).
    pub(crate) made_in_app: bool,
}

impl Rules {
    /// Reads the rules of a pack file with this description from its
    /// entries, refusing in the order an import always has.
    pub(crate) fn read(header: &Header, entries: &mut dyn PackEntries) -> Result<Self, Stop> {
        if !entries.has(MANIFEST_FILE) {
            return Err(refuse("This pack file has no manifest.json."));
        }
        let manifest = entries.read(MANIFEST_FILE, MAX_MANIFEST_BYTES)?;
        let manifest: Value = serde_json::from_slice(&manifest)
            .map_err(|_| refuse("The manifest.json in this pack file is not valid JSON."))?;
        if !matches!(
            manifest.get("schemaVersion").and_then(Value::as_u64),
            Some(1 | 2)
        ) {
            return Err(refuse(
                "The game in this pack file uses a pack format this app does not read. Install a newer version of Atlas to open it.",
            ));
        }
        let game_id = manifest.get("gameId").and_then(Value::as_str);
        if game_id != Some(header.pack_id.as_str()) {
            return Err(refuse(
                "The game inside this pack file is not the one its description names.",
            ));
        }
        let made_in_app = manifest.get("madeInApp") == Some(&Value::Bool(true));
        let text_of = |entries: &mut dyn PackEntries, name: &str| -> Result<String, Stop> {
            if !entries.has(name) {
                return Err(refuse(format!("This pack file has no {name}.")));
            }
            String::from_utf8(entries.read(name, MAX_PACK_FILE_BYTES as u64)?)
                .map_err(|_| refuse(format!("The {name} in this pack file is not text.")))
        };
        // A game with no map has neither file.
        let mut scenes = HashSet::new();
        let layers = if !entries.has("maps.json") && !entries.has("layers.json") {
            Vec::new()
        } else {
            let maps = text_of(entries, "maps.json")?;
            let layers_text = text_of(entries, "layers.json")?;
            if header.version >= VERSION_WITH_SCENES {
                scenes = named_scene_files(&maps);
            }
            parse_layers(&maps, &layers_text).map_err(refuse)?
        };
        // The pictures it lists, the only ones it may hold.
        let pictures: HashSet<String> = if entries.has(PICTURES_FILE) {
            let text = text_of(entries, PICTURES_FILE)?;
            let list: Vec<Value> = serde_json::from_str(&text).map_err(|_| {
                refuse(format!(
                    "The {PICTURES_FILE} in this pack file is not a list."
                ))
            })?;
            list.iter()
                .filter_map(|picture| picture.get("file").and_then(Value::as_str))
                .filter(|file| is_picture_path(file))
                .map(str::to_owned)
                .collect()
        } else {
            HashSet::new()
        };
        // The files of its videos, the only ones it may hold, and only from
        // the version that has them.
        let videos = if header.version >= VERSION_WITH_VIDEOS && entries.has(VIDEOS_FILE) {
            let text = text_of(entries, VIDEOS_FILE)?;
            named_video_files(&text).ok_or_else(|| {
                refuse(format!(
                    "The {VIDEOS_FILE} in this pack file is not a list."
                ))
            })?
        } else {
            HashSet::new()
        };
        // The files of its other media (audio), likewise.
        let media = if header.version >= VERSION_WITH_MEDIA && entries.has(MEDIA_FILE) {
            let text = text_of(entries, MEDIA_FILE)?;
            named_media_files(&text).ok_or_else(|| {
                refuse(format!("The {MEDIA_FILE} in this pack file is not a list."))
            })?
        } else {
            HashSet::new()
        };
        // The files of the wiki's own look, likewise.
        let looks = if header.version >= VERSION_WITH_LOOK
            && entries.has(crate::wikilook::LOOK_FILE)
        {
            let text = text_of(entries, crate::wikilook::LOOK_FILE)?;
            let mut named = crate::wikilook::named_look_files(&text).ok_or_else(|| {
                refuse(format!(
                    "The {} in this pack file is not a wiki's look.",
                    crate::wikilook::LOOK_FILE
                ))
            })?;
            // The original pages kept with the look, as its list names them.
            if entries.has(crate::wikilook::ORIGINALS_FILE) {
                let list = text_of(entries, crate::wikilook::ORIGINALS_FILE)?;
                named.extend(crate::wikilook::named_original_files(&list).ok_or_else(|| {
                    refuse(format!(
                        "The {} in this pack file is not a list of original pages.",
                        crate::wikilook::ORIGINALS_FILE
                    ))
                })?);
            }
            named
        } else {
            HashSet::new()
        };
        // The small pictures of the maps the header lists, the only ones it
        // may hold, and only from the version that has them.
        let previews: HashSet<String> = if header.version >= VERSION_WITH_PREVIEWS {
            header.previews().into_iter().map(str::to_owned).collect()
        } else {
            HashSet::new()
        };
        // The guidebooks and their text the header lists, from the version
        // that has them (the crate leaves them out of an older one).
        let mut guidebooks: HashMap<String, Option<u64>> = HashMap::new();
        for guidebook in &header.guidebooks {
            guidebooks.insert(guidebook.file.clone(), Some(guidebook.bytes));
            if let Some(text) = &guidebook.text {
                guidebooks.insert(text.clone(), None);
            }
        }
        // The issues of a magazine, their text and covers, likewise (the
        // crate leaves them out of a version before magazines).
        for issue in &header.issues {
            guidebooks.insert(issue.file.clone(), Some(issue.bytes));
            for name in issue.text.iter().chain(&issue.cover) {
                guidebooks.insert(name.clone(), None);
            }
        }
        if layers.iter().any(|layer| layer.kind == TileKind::Pmtiles) {
            return Err(refuse(
                "The game in this pack file keeps its map images in one archive file, which a pack file does not carry.",
            ));
        }
        let templates: Vec<Template> = layers
            .iter()
            .map(|layer| {
                Template::compile(&layer.url).ok_or_else(|| {
                    refuse(format!(
                        "The layer {} in this pack file names its map images in a way Atlas cannot check.",
                        crate::activity::clean(&layer.label())
                    ))
                })
            })
            .collect::<Result<_, _>>()?;
        Ok(Self {
            layers,
            templates,
            pictures,
            scenes,
            previews,
            guidebooks,
            videos,
            looks,
            media,
            skips_unknown: header.version >= VERSION_SKIPS_UNKNOWN,
            made_in_app,
        })
    }
}

/// The files `media.json` names: each entry's `file`, and the `file` of
/// its timed text (`subtitles`) and transcripts (`transcripts`), that are
/// names of such files; none when it is not a list.
pub(crate) fn named_media_files(text: &str) -> Option<HashSet<String>> {
    let list: Vec<Value> = serde_json::from_str(text).ok()?;
    let mut files = HashSet::new();
    for entry in &list {
        if let Some(file) = entry.get("file").and_then(Value::as_str) {
            if is_media_file_name(file) && !is_media_text_name(file) {
                files.insert(file.to_owned());
            }
        }
        for field in ["subtitles", "transcripts"] {
            for text in entry
                .get(field)
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                if let Some(file) = text.get("file").and_then(Value::as_str) {
                    if is_media_text_name(file) {
                        files.insert(file.to_owned());
                    }
                }
            }
        }
    }
    Some(files)
}

/// The files `videos.json` names: each video's `file` and its subtitles'
/// `file`s that are names of such files; none when it is not a list.
pub(crate) fn named_video_files(text: &str) -> Option<HashSet<String>> {
    let list: Vec<Value> = serde_json::from_str(text).ok()?;
    let mut files = HashSet::new();
    for video in &list {
        if let Some(file) = video.get("file").and_then(Value::as_str) {
            if is_video_file_name(file) && file.ends_with(".mp4") {
                files.insert(file.to_owned());
            }
        }
        for subtitle in video
            .get("subtitles")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            if let Some(file) = subtitle.get("file").and_then(Value::as_str) {
                if is_video_file_name(file) && file.ends_with(".vtt") {
                    files.insert(file.to_owned());
                }
            }
        }
    }
    Some(files)
}

/// One entry of a pack file, as its archive's list of contents says.
pub(crate) struct EntryFacts<'a> {
    /// Its place in the archive; the description is 0.
    pub(crate) index: usize,
    pub(crate) name: &'a str,
    /// Its size unpacked.
    pub(crate) size: u64,
    pub(crate) symlink: bool,
    pub(crate) dir: bool,
    pub(crate) compression: zip::CompressionMethod,
}

/// What the entries checked so far hold, for the limits on all of them.
#[derive(Default)]
pub(crate) struct Tally {
    /// Their names in lower case: no two may differ only by case.
    seen: HashSet<String>,
    previews: usize,
    mine_pictures: usize,
    mine_picture_bytes: u64,
    json_bytes: u64,
    /// The bytes of what an import writes into the pack folder.
    pub(crate) bytes: u64,
}

/// The number of entries a pack file may have, the description included.
pub(crate) fn check_count(count: usize) -> Result<(), Stop> {
    if count == 0 || count > MAX_ENTRIES {
        return Err(refuse(NOT_A_PACK_FILE));
    }
    Ok(())
}

/// Checks one entry after the description against the rules and the
/// limits: its name, what it is, how it is packed, its size, and that no
/// other entry has its name. `None` for a folder entry, which holds
/// nothing. The contents of the person's own files, the small pictures and
/// the JSON files are the caller's to read and check.
pub(crate) fn check_entry(
    rules: &Rules,
    tally: &mut Tally,
    entry: &EntryFacts<'_>,
) -> Result<Option<Kind>, Stop> {
    let name = entry.name;
    let size = entry.size;
    let shown = crate::activity::clean(name);
    if entry.symlink {
        return Err(refuse(format!(
            "This pack file holds a link ({shown}), which a pack never has."
        )));
    }
    if !matches!(
        entry.compression,
        zip::CompressionMethod::Stored | zip::CompressionMethod::Deflated
    ) {
        return Err(refuse(format!(
            "{shown} in this pack file is packed in a way Atlas does not read."
        )));
    }
    if entry.dir {
        // Folders are made as needed; a folder entry must still be a safe
        // path.
        let trimmed = name.trim_end_matches('/');
        if relative_path(trimmed).is_none() || name.starts_with('/') {
            return Err(refuse(format!(
                "This pack file holds a file outside the pack ({shown})."
            )));
        }
        return Ok(None);
    }
    let kind = classify(name, rules)
    .or_else(|| (rules.skips_unknown && is_safe_unknown(name)).then_some(Kind::Unknown))
    .ok_or_else(|| {
        refuse(format!(
            "This pack file holds a file that is not part of a pack ({shown}), so it was not imported."
        ))
    })?;
    if !tally.seen.insert(name.to_lowercase()) {
        return Err(refuse(format!("This pack file holds {shown} twice.")));
    }
    let too_large = || refuse(format!("{shown} in this pack file is too large."));
    match kind {
        Kind::Mine(_) => {
            if size > MAX_OWN_LISTS_BYTES as u64 {
                return Err(too_large());
            }
        }
        Kind::Preview => {
            // Right after the header, so another app reads them from the
            // start of the file.
            if entry.index != tally.previews + 1 || tally.previews >= MAX_PREVIEWS {
                return Err(refuse(format!(
                    "This pack file holds a small picture of a map out of its place ({shown}), so it was not imported."
                )));
            }
            tally.previews += 1;
            if size > MAX_PREVIEW_BYTES {
                return Err(too_large());
            }
        }
        Kind::MinePicture => {
            if tally.mine_pictures >= ownpictures::MAX_OWN_PICTURES {
                return Err(refuse("This pack file holds too many photos."));
            }
            tally.mine_pictures += 1;
            tally.mine_picture_bytes = tally.mine_picture_bytes.saturating_add(size);
            if size > ownpictures::MAX_OWN_PICTURE_BYTES as u64
                || tally.mine_picture_bytes > MAX_MINE_PICTURE_BYTES
            {
                return Err(too_large());
            }
        }
        Kind::Look => {
            if size > crate::wikilook::max_bytes_of(name) {
                return Err(too_large());
            }
            tally.bytes = tally.bytes.saturating_add(size);
        }
        Kind::Unknown => {}
        Kind::Media => {
            // Stored, so a player reads any part of it.
            if entry.compression != zip::CompressionMethod::Stored {
                return Err(refuse(format!(
                    "{shown} in this pack file is packed in a way Atlas does not read."
                )));
            }
            let limit = if is_media_text_name(name) {
                MAX_MEDIA_TEXT_BYTES
            } else {
                MAX_MEDIA_BYTES
            };
            if size > limit {
                return Err(too_large());
            }
            tally.bytes = tally.bytes.saturating_add(size);
        }
        Kind::Video => {
            // Stored, so a player reads any part of it.
            if entry.compression != zip::CompressionMethod::Stored {
                return Err(refuse(format!(
                    "{shown} in this pack file is packed in a way Atlas does not read."
                )));
            }
            let limit = if name.ends_with(".vtt") {
                MAX_SUBTITLE_BYTES
            } else {
                MAX_VIDEO_BYTES
            };
            if size > limit {
                return Err(too_large());
            }
            tally.bytes = tally.bytes.saturating_add(size);
        }
        Kind::Guidebook | Kind::GuidebookText => {
            // Stored, so a reader reads any part of it; a guidebook of the
            // size the description gives.
            if entry.compression != zip::CompressionMethod::Stored {
                return Err(refuse(format!(
                    "{shown} in this pack file is packed in a way Atlas does not read."
                )));
            }
            let fits = match rules.guidebooks.get(name).copied().flatten() {
                Some(bytes) => size == bytes,
                None => size <= MAX_GUIDEBOOK_TEXT_BYTES,
            };
            if !fits {
                return Err(
                    if size > MAX_GUIDEBOOK_TEXT_BYTES && kind == Kind::GuidebookText {
                        too_large()
                    } else {
                        damaged(name)
                    },
                );
            }
            tally.bytes = tally.bytes.saturating_add(size);
        }
        Kind::PackFile
        | Kind::Status(_)
        | Kind::Image
        | Kind::Marker
        | Kind::Picture
        | Kind::Scene => {
            let limit = match kind {
                Kind::PackFile => MAX_PACK_FILE_BYTES as u64,
                Kind::Status(_) => MAX_STATUS_BYTES,
                Kind::Image => MAX_IMAGE_BYTES,
                Kind::Scene => MAX_SCENE_FILE_BYTES,
                Kind::Marker => 0,
                _ => MAX_PICTURE_BYTES,
            };
            if size > limit {
                return Err(too_large());
            }
            if matches!(kind, Kind::PackFile | Kind::Status(_)) {
                tally.json_bytes += size;
                if tally.json_bytes > MAX_PACK_BYTES as u64 {
                    return Err(refuse("The game in this pack file is too large."));
                }
            }
            tally.bytes = tally.bytes.saturating_add(size);
        }
    }
    Ok(Some(kind))
}

fn check_entries<R: Read + io::Seek>(
    archive: &mut ZipArchive<R>,
    header: &Header,
) -> Result<CheckedFile, Stop> {
    let count = archive.len();
    check_count(count)?;
    if archive.name_for_index(0).and_then(Result::ok).as_deref() != Some(HEADER_FILE) {
        return Err(refuse(NOT_A_PACK_FILE));
    }
    let rules = Rules::read(header, &mut ArchiveEntries(archive))?;

    let mut entries = Vec::new();
    let mut mine = Mine::default();
    let mut tally = Tally::default();
    for index in 1..count {
        let (name, size, kind) = {
            let entry = archive
                .by_index_raw(index)
                .map_err(|_| refuse(NOT_A_PACK_FILE))?;
            let name = entry
                .name()
                .map_err(|_| refuse("This pack file holds a file with an unreadable name."))?
                .into_owned();
            let facts = EntryFacts {
                index,
                name: &name,
                size: entry.size(),
                symlink: entry.is_symlink(),
                dir: entry.is_dir(),
                compression: entry.compression(),
            };
            let Some(kind) = check_entry(&rules, &mut tally, &facts)? else {
                continue;
            };
            (name, entry.size(), kind)
        };
        let shown = crate::activity::clean(&name);
        match kind {
            Kind::Mine(which) => {
                let (_, own) = MINE_ENTRIES[which];
                let data = read_entry(archive, index, &name, MAX_OWN_LISTS_BYTES as u64)?;
                let text = String::from_utf8(data)
                    .map_err(|_| refuse(format!("{shown} in this pack file is not text.")))?;
                own.check(&header.pack_id, &text).map_err(|_| {
                    refuse(format!(
                        "{shown} in this pack file is not this game's {}.",
                        own.what
                    ))
                })?;
                *mine.slot(own) = Some(text);
                continue;
            }
            Kind::Preview => {
                // Checked, and not written anywhere.
                let data = read_entry(archive, index, &name, MAX_PREVIEW_BYTES)?;
                if !data.starts_with(&[0xff, 0xd8, 0xff]) {
                    return Err(refuse(format!(
                        "{shown} in this pack file is not the picture it says it is."
                    )));
                }
                continue;
            }
            Kind::MinePicture => {
                let file = name[MINE_PICTURES_DIR.len()..].to_owned();
                let data = read_entry(
                    archive,
                    index,
                    &name,
                    ownpictures::MAX_OWN_PICTURE_BYTES as u64,
                )?;
                if !ownpictures::bytes_match_name(&file, &data) {
                    return Err(refuse(format!(
                        "{shown} in this pack file is not the picture it says it is."
                    )));
                }
                mine.pictures.push((file, data));
                continue;
            }
            Kind::PackFile
            | Kind::Status(_)
            | Kind::Image
            | Kind::Marker
            | Kind::Picture
            | Kind::Scene
            | Kind::Guidebook
            | Kind::GuidebookText
            | Kind::Video
            | Kind::Media => {}
            // Passed over: neither read nor written.
            Kind::Unknown => continue,
            Kind::Look => {
                // A picture of a look is a PNG and a font starts as its type does; nothing else is taken.
                let data = read_entry(archive, index, &name, crate::wikilook::max_bytes_of(&name))?;
                if !crate::wikilook::is_look_bytes(&name, &data) {
                    return Err(refuse(format!(
                        "{shown} in this pack file is not the file of a wiki's look it says it is."
                    )));
                }
            }
        }
        let json = match kind {
            Kind::PackFile | Kind::Status(_) => {
                let data = read_entry(archive, index, &name, size)?;
                let layer = match kind {
                    Kind::Status(layer) => Some(rules.layers[layer].id.as_str()),
                    _ => None,
                };
                check_json(&name, &data, layer)?;
                Some(data)
            }
            _ => None,
        };
        entries.push(Checked {
            index,
            name,
            kind,
            size,
            json,
        });
    }
    Ok(CheckedFile {
        entries,
        bytes: tally.bytes,
        mine,
    })
}

/// Checks the content of one of the pack's JSON files, or of the status
/// file of the layer `status_of` names: valid JSON, and a status file in
/// its format for that layer.
pub(crate) fn check_json(name: &str, data: &[u8], status_of: Option<&str>) -> Result<(), Stop> {
    let shown = crate::activity::clean(name);
    let value: Value = serde_json::from_slice(data)
        .map_err(|_| refuse(format!("{shown} in this pack file is not valid JSON.")))?;
    if let Some(layer_id) = status_of {
        let usable = serde_json::from_value::<LayerStatus>(value)
            .is_ok_and(|status| status.format == STATUS_FORMAT && status.layer_id == layer_id);
        if !usable {
            return Err(refuse(format!(
                "{shown} in this pack file is not a usable status file."
            )));
        }
    }
    Ok(())
}

/// What an entry is, or none when it has no place in a map pack.
fn classify(name: &str, rules: &Rules) -> Option<Kind> {
    let Rules {
        layers,
        templates,
        pictures,
        scenes,
        previews,
        guidebooks,
        videos,
        looks,
        media,
        ..
    } = rules;
    // A plain relative path: no `..`, nothing absolute, no drive letter, no
    // hidden segment (`.atlas`), no `\`.
    if name.starts_with('/') || relative_path(name).is_none() {
        return None;
    }
    if is_preview_name(name) && previews.contains(name) {
        return Some(Kind::Preview);
    }
    if PACK_FILES.contains(&name) {
        return Some(Kind::PackFile);
    }
    if let Some(which) = MINE_ENTRIES.iter().position(|(entry, _)| *entry == name) {
        return Some(Kind::Mine(which));
    }
    if name
        .strip_prefix(MINE_PICTURES_DIR)
        .is_some_and(ownpictures::is_own_picture_name)
    {
        return Some(Kind::MinePicture);
    }
    if pictures.contains(name) {
        return Some(Kind::Picture);
    }
    if scenes.contains(name) {
        return Some(Kind::Scene);
    }
    if videos.contains(name) {
        return Some(Kind::Video);
    }
    if looks.contains(name) {
        return Some(Kind::Look);
    }
    if media.contains(name) {
        return Some(Kind::Media);
    }
    if let Some(size) = guidebooks.get(name) {
        return Some(if size.is_some() {
            Kind::Guidebook
        } else {
            Kind::GuidebookText
        });
    }
    if let Some(file) = name.strip_prefix(&format!("{STATUS_DIR}/")) {
        return layers
            .iter()
            .position(|layer| layer.remote && format!("{}.json", layer.local_id) == file)
            .map(Kind::Status);
    }
    let (tile, kind) = match name.strip_suffix(MISSING_SUFFIX) {
        Some(tile) => (tile, Kind::Marker),
        None => (name, Kind::Image),
    };
    layers
        .iter()
        .zip(templates)
        .any(|(layer, template)| {
            (kind == Kind::Image || layer.remote) && template.is_tile_of(tile, layer)
        })
        .then_some(kind)
}

/// Whether an entry no list names may be passed over (from version 14): a
/// plain relative path, as [`classify`] takes one, in none of the places
/// whose entries are fixed (the person's own things under `mine/`, the
/// small pictures) or that are never in a pack file (the page data under
/// `import/`). Such an entry is a part of the format added later.
fn is_safe_unknown(name: &str) -> bool {
    !name.starts_with('/')
        && relative_path(name).is_some()
        && !["mine/", "import/", atlas_pack::PREVIEW_DIR]
            .iter()
            .any(|place| name.starts_with(place))
}

/// A layer's tile URL template, to tell whether a name is one of its tiles.
#[derive(Debug)]
struct Template {
    parts: Vec<Part>,
}

#[derive(Debug, PartialEq, Eq)]
enum Part {
    Text(String),
    Z,
    X,
    Y,
}

impl Template {
    /// None for a template whose placeholders follow each other with
    /// nothing in between, which cannot be read back.
    fn compile(url: &str) -> Option<Self> {
        let mut parts = Vec::new();
        let mut rest = url;
        while !rest.is_empty() {
            let next = ["{z}", "{x}", "{y}"]
                .iter()
                .filter_map(|tag| rest.find(tag).map(|at| (at, *tag)))
                .min();
            match next {
                Some((0, tag)) => {
                    if !matches!(parts.last(), None | Some(Part::Text(_))) {
                        return None;
                    }
                    parts.push(match tag {
                        "{z}" => Part::Z,
                        "{x}" => Part::X,
                        _ => Part::Y,
                    });
                    rest = &rest[3..];
                }
                Some((at, _)) => {
                    parts.push(Part::Text(rest[..at].to_owned()));
                    rest = &rest[at..];
                }
                None => {
                    parts.push(Part::Text(rest.to_owned()));
                    rest = "";
                }
            }
        }
        Some(Self { parts })
    }

    /// Whether `name` is exactly a tile of `layer` inside its pyramid.
    fn is_tile_of(&self, name: &str, layer: &LayerInfo) -> bool {
        let mut values: [Option<u64>; 3] = [None; 3];
        let mut rest = name;
        for part in &self.parts {
            let slot = match part {
                Part::Text(text) => {
                    let Some(after) = rest.strip_prefix(text.as_str()) else {
                        return false;
                    };
                    rest = after;
                    continue;
                }
                Part::Z => 0,
                Part::X => 1,
                Part::Y => 2,
            };
            let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
            if digits == 0 || digits > 12 {
                return false;
            }
            let Ok(value) = rest[..digits].parse::<u64>() else {
                return false;
            };
            if values[slot].is_some_and(|known| known != value) {
                return false;
            }
            values[slot] = Some(value);
            rest = &rest[digits..];
        }
        let [Some(z), Some(x), Some(y)] = values else {
            return false;
        };
        if !rest.is_empty() {
            return false;
        }
        let Ok(z) = u8::try_from(z) else {
            return false;
        };
        if z < layer.min_zoom || z > layer.max_zoom {
            return false;
        }
        let (columns, rows) = layer.grid(z);
        // The same name the layer gives this tile (no leading zeros).
        x < columns && y < rows && layer.tile_name(z, x, y) == name
    }
}

// ---------------------------------------------------------------------------
// The hidden folder

/// The hidden folder a pack is unpacked into, under its own lock, removed
/// unless it was moved into place. A folder left by an app that ended
/// mid-way is removed at the next start (see `removal::finish_pending_deletes`).
struct TempFolder {
    path: PathBuf,
    lock: Option<PackLock>,
    ops: FileOps,
    kept: bool,
}

impl TempFolder {
    fn create(maps_folder: &Path, pack_id: &str, ops: &FileOps) -> Result<Self, Stop> {
        let first = maps_folder.join(format!("{IMPORTING_PREFIX}{pack_id}"));
        let path = std::iter::once(first)
            .chain((2..).map(|n| maps_folder.join(format!("{IMPORTING_PREFIX}{pack_id}-{n}"))))
            .take(100)
            .find(|path| {
                if fs::symlink_metadata(path).is_err() {
                    return true;
                }
                // Left by an earlier import that did not finish, unless
                // another one is unpacking into it now.
                is_real_dir(path)
                    && PackLock::acquire(path)
                        .map(drop)
                        .is_ok_and(|()| fs::remove_dir_all(path).is_ok())
            })
            .ok_or_else(|| refuse("The maps folder cannot be written."))?;
        fs::create_dir_all(&path)
            .map_err(|error| format!("Could not write to the maps folder: {error}"))?;
        let lock = PackLock::acquire(&path)?;
        Ok(Self {
            path,
            lock: Some(lock),
            ops: ops.clone(),
            kept: false,
        })
    }

    /// Renames the folder to `target`, which does not exist. Some systems
    /// refuse to rename a folder with an open file in it, so the lock is let
    /// go and the rename tried again for a moment.
    fn move_to(&mut self, target: &Path) -> Result<(), Stop> {
        let mut renamed = (self.ops.rename)(&self.path, target).is_ok();
        if !renamed {
            self.lock = None;
            renamed = retrying(&self.ops, || (self.ops.rename)(&self.path, target)).is_ok();
        }
        if !renamed {
            return Err(refuse(format!(
                "Could not move the imported game into {}. Another program may be using the maps folder; try again in a moment.",
                target.display()
            )));
        }
        self.kept = true;
        self.lock = None;
        Ok(())
    }

    /// Puts the folder in place of the pack folder `existing`, under its
    /// lock: the old folder is renamed to a hidden name and removed once
    /// the new one is in place, or renamed back if that fails.
    fn replace(&mut self, existing: &Path) -> Result<(), Stop> {
        let maps = existing
            .parent()
            .ok_or_else(|| refuse("The game's folder cannot be replaced."))?;
        let id = existing
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default();
        let lock = PackLock::acquire(existing)?;
        let doomed = removal::doomed_path(&self.ops, maps, &id);
        let mut held = Some(lock);
        let mut renamed = (self.ops.rename)(existing, &doomed).is_ok();
        if !renamed {
            held = None;
            renamed = retrying(&self.ops, || (self.ops.rename)(existing, &doomed)).is_ok();
        }
        if !renamed {
            return Err(refuse(
                "Some of this game's files are in use by another program, so it was not replaced. Close programs that may be using them, such as a file window showing its folder, and try again.",
            ));
        }
        if let Err(stop) = self.move_to(existing) {
            let _ = retrying(&self.ops, || (self.ops.rename)(&doomed, existing));
            return Err(stop);
        }
        drop(held);
        // What stays in use is removed at the next start, like a delete.
        let _ = retrying(&self.ops, || (self.ops.remove_tree)(&doomed));
        Ok(())
    }
}

impl Drop for TempFolder {
    fn drop(&mut self) {
        if self.kept {
            return;
        }
        self.lock = None;
        let _ = retrying(&self.ops, || (self.ops.remove_tree)(&self.path));
    }
}

fn retrying(ops: &FileOps, mut task: impl FnMut() -> io::Result<()>) -> io::Result<()> {
    let mut result = task();
    for wait in &ops.retry_waits {
        if result.is_ok() {
            return result;
        }
        std::thread::sleep(*wait);
        result = task();
    }
    result
}

/// The entries of a pack file and what each is, for tests and tools.
#[cfg(test)]
pub(crate) fn entry_names(file: &Path) -> std::collections::BTreeMap<String, u64> {
    let mut archive = ZipArchive::new(BufReader::new(File::open(file).unwrap())).unwrap();
    (0..archive.len())
        .map(|i| {
            let entry = archive.by_index(i).unwrap();
            (entry.name().unwrap().into_owned(), entry.size())
        })
        .collect()
}
