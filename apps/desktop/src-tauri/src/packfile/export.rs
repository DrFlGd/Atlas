//! Writing a pack file; see the module above for what goes in.

use std::{
    fs::{self, File},
    io::{self, BufWriter, Read, Seek, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde_json::{json, Value};
use zip::{write::SimpleFileOptions, CompressionMethod, DateTime, ZipWriter};

use super::{
    analyse,
    card::{read_card, site_name},
    categories_without_pictures, count_contents, describe_pack, pack_file_entries, plan_images,
    preview::make_previews,
    refusal,
    scene::{scene_export, MAPS_FILE, VERSION_WITH_SCENES},
    shared_media, shared_pictures_with, shared_videos, smaller, space, type_picture_ids,
    unavailable, AppInfo, Counts, DirCache, Entry, EntryData, Header, ImagesFacts, LayerFacts,
    Mine, PackSource, Progress, Stop, CATEGORIES_FILE, FORMAT, HEADER_FILE, MINE_PICTURES_DIR,
    PICTURES_FILE, ROUTES_FILE, VERSION_WITHOUT_MINE, VERSION_WITH_PREVIEWS, VERSION_WITH_ROUTES,
};
use crate::{
    library::PackLock,
    manifest::{civil, rfc3339, MANIFEST_FILE},
    packfile::import::SPACE_MARGIN,
    tiles::{pyramid::Detail, status::status_for},
};

/// A finished export.
#[derive(Clone, Debug)]
pub struct Exported {
    pub path: PathBuf,
    /// The file's size on disk.
    pub size: u64,
    pub header: Header,
}

/// The suffix of the file being written; it is renamed into place when complete.
pub const PART_SUFFIX: &str = ".part";

/// How the refusal of a file the drive has no room for begins.
pub const NO_ROOM: &str = "There is not enough room on the drive";

/// Exports a pack to a pack file at `destination`, at `detail`.
///
/// The file is written to `<destination>.part` and renamed when complete;
/// on failure or cancel the part file is removed and nothing else is left.
/// The pack folder's lock is held while it is read, when the person keeps
/// it (a folder that cannot be written, such as one on a read-only drive,
/// is read without it). The caller checks that no download of the pack is
/// running. `progress` is told after each entry; `cancelled` is asked
/// between entries.
pub fn export(
    source: &PackSource,
    app: &AppInfo,
    detail: Detail,
    destination: &Path,
    progress: &mut dyn FnMut(Progress),
    cancelled: &dyn Fn() -> bool,
) -> Result<Exported, Stop> {
    export_with_mine(
        source,
        app,
        detail,
        destination,
        &Mine::default(),
        progress,
        cancelled,
    )
}

/// [`export`], with a person's own lists, locations and types of the game
/// when `mine` has any: then the file is version 2 or later (see the
/// module). A file with small pictures of its maps is version 7.
pub fn export_with_mine(
    source: &PackSource,
    app: &AppInfo,
    detail: Detail,
    destination: &Path,
    mine: &Mine,
    progress: &mut dyn FnMut(Progress),
    cancelled: &dyn Fn() -> bool,
) -> Result<Exported, Stop> {
    let part = part_path(destination);
    let (size, header) = write_part(
        source,
        app,
        detail,
        &part,
        mine,
        PartOptions::default(),
        progress,
        cancelled,
    )?;
    if let Err(error) = fs::rename(&part, destination) {
        let _ = fs::remove_file(&part);
        return Err(Stop::Failed(format!(
            "Could not save {}: {error}",
            destination.display()
        )));
    }
    Ok(Exported {
        path: destination.to_path_buf(),
        size,
        header,
    })
}

/// How [`write_part`] writes a file, besides what the Export dialog offers.
#[derive(Clone, Copy, Debug, Default)]
pub struct PartOptions {
    /// Write the file even when the images of the detail are not all
    /// downloaded: every image of its levels that is on disk goes in, and
    /// the description, the status files and the manifest name only the
    /// levels recorded complete (see [`keep_recorded_levels`]). For a pack
    /// kept up to date in a folder, which is written again when more
    /// images arrive.
    pub partial: bool,
    /// Refuse before anything is written when the drive of the file has
    /// less room than the file's entries and a margin (see `space.rs`).
    pub check_space: bool,
}

/// Writes a pack file to `part`, everything [`export_with_mine`] does but
/// the rename: the caller checks the file and renames it. On failure or
/// cancel the part file is removed and nothing else is left. Returns the
/// file's size on disk and its description.
#[allow(clippy::too_many_arguments)]
pub fn write_part(
    source: &PackSource,
    app: &AppInfo,
    detail: Detail,
    part: &Path,
    mine: &Mine,
    options: PartOptions,
    progress: &mut dyn FnMut(Progress),
    cancelled: &dyn Fn() -> bool,
) -> Result<(u64, Header), Stop> {
    let mine_facts = if mine.is_empty() {
        None
    } else {
        Some(mine.check(&source.pack_id)?)
    };
    let _lock = if source.lock {
        match PackLock::acquire(&source.root) {
            Ok(lock) => Some(lock),
            Err(error) if error.starts_with("Another Atlas") => return Err(Stop::Failed(error)),
            // Nobody can write to it either, so it cannot change while read.
            Err(_) => None,
        }
    } else {
        None
    };
    let analysis = analyse(source)?;
    if let Some(reason) = refusal(&analysis) {
        return Err(Stop::Failed(reason));
    }
    if let Some(reason) = unavailable(&analysis, detail).filter(|_| !options.partial) {
        return Err(Stop::Failed(format!(
            "The map images for this level of detail are not all downloaded. {reason}"
        )));
    }
    let (pack, mut source_facts) = describe_pack(&source.root, source.comes_with_app)?;
    let mut images = DirCache::new(&source.images);
    let mut shipped = (source.images != source.root).then(|| DirCache::new(&source.root));
    let (image_entries, mut layer_facts) =
        plan_images(&analysis, detail, &mut images, &mut shipped);
    if options.partial {
        keep_recorded_levels(&analysis, &mut layer_facts);
    }

    // What a card for the file shows, and a small picture of each map drawn
    // from its images in the file; they go right after the header.
    let group = source.group.as_deref().or(mine.group.as_deref());
    let card = read_card(&source.root, &pack.title, group);
    let mut maps = card.maps;
    let previews = make_previews(
        &analysis,
        &layer_facts,
        &maps,
        &mut images,
        &mut shipped,
        cancelled,
    )?;
    for preview in &previews {
        maps[preview.map].preview = Some(preview.name.clone());
    }
    let cover = maps.iter().find_map(|map| map.preview.clone());
    source_facts.name = site_name(card.site_name, &source_facts);

    let exported_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let exported_at = rfc3339(exported_secs);

    // The pack's JSON files, the manifest's image summaries rewritten, and
    // its pictures that may be passed on (the list cut down to them).
    let mut pictures = shared_pictures_with(
        &source.root,
        &source.images,
        source.own_use_pictures,
        source.type_pictures,
    )?;
    // The map's icons: their pictures in the file, or nothing of them (the
    // types then name no picture).
    let type_ids = type_picture_ids(&source.root);
    let with_type_pictures = source.type_pictures
        && pictures.as_ref().is_some_and(|pictures| {
            pictures.list.iter().any(|picture| {
                picture
                    .get("id")
                    .and_then(Value::as_str)
                    .is_some_and(|id| type_ids.contains(id))
            })
        });
    let categories = if with_type_pictures {
        None
    } else {
        categories_without_pictures(&source.root)?
    };
    if let Some(pictures) = pictures.as_mut().filter(|_| source.smaller_pictures) {
        let saved = smaller::make_smaller(pictures, progress, cancelled)?;
        if saved.pictures > 0 {
            crate::activity::info(
                crate::activity::Area::Library,
                format!(
                    "Made {} pictures smaller for the pack file of {}: {} bytes in place of {}.",
                    saved.pictures, source.pack_id, saved.after, saved.before
                ),
            );
        }
    }
    // The 3D maps: the levels of detail this detail picks, and `maps.json`
    // naming only what the file carries.
    let scenes = scene_export(&source.root, detail)?;
    for map in &mut maps {
        map.scene = scenes.maps.contains(&map.id);
    }
    let mut entries: Vec<Entry> = previews
        .into_iter()
        .map(|preview| Entry {
            name: preview.name,
            size: preview.bytes.len() as u64,
            data: EntryData::Bytes(preview.bytes),
        })
        .collect();
    let with_previews = !entries.is_empty();
    // The videos: listed, with their files only when the person asked.
    let videos = shared_videos(&source.root, source.videos)?;
    let with_videos = videos.is_some();
    // What the description counts: the videos listed, and those whose file
    // goes in with them.
    let (video_count, video_files) = videos.as_ref().map_or((0, 0), |videos| videos.counts());
    // Media other than videos (audio): listed, with their files only when
    // the person ticked "Include audio".
    let media = shared_media(&source.root, source.media)?;
    let with_media = media.is_some();
    let (media_count, media_files) = media.as_ref().map_or((0, 0), |media| media.counts());
    let pack_entries = pack_file_entries(&source.root)?;
    let with_routes = pack_entries.iter().any(|entry| entry.name == ROUTES_FILE);
    // The wiki's own look: only when the person ticked it, with its files.
    let look = if source.look {
        crate::wikilook::look_entries(&source.root)
    } else {
        None
    };
    let with_look = look.is_some();
    for entry in pack_entries {
        if entry.name == crate::wikilook::LOOK_FILE && !with_look {
            continue;
        }
        if entry.name == PICTURES_FILE {
            if let Some(pictures) = &pictures {
                let list = pictures.list_bytes();
                entries.push(Entry {
                    name: entry.name,
                    size: list.len() as u64,
                    data: EntryData::Bytes(list),
                });
            }
        } else if entry.name == atlas_pack::VIDEOS_FILE {
            if let Some(videos) = &videos {
                let list = videos.list_bytes();
                entries.push(Entry {
                    name: entry.name,
                    size: list.len() as u64,
                    data: EntryData::Bytes(list),
                });
            }
        } else if entry.name == atlas_pack::MEDIA_FILE {
            if let Some(media) = &media {
                let list = media.list_bytes();
                entries.push(Entry {
                    name: entry.name,
                    size: list.len() as u64,
                    data: EntryData::Bytes(list),
                });
            }
        } else if entry.name == MAPS_FILE && scenes.maps_json.is_some() {
            let bytes = scenes.maps_json.clone().unwrap_or_default();
            entries.push(Entry {
                name: entry.name,
                size: bytes.len() as u64,
                data: EntryData::Bytes(bytes),
            });
        } else if entry.name == CATEGORIES_FILE && categories.is_some() {
            let bytes = categories.clone().unwrap_or_default();
            entries.push(Entry {
                name: entry.name,
                size: bytes.len() as u64,
                data: EntryData::Bytes(bytes),
            });
        } else if entry.name == MANIFEST_FILE {
            let EntryData::File(path) = &entry.data else {
                unreachable!("pack files are read from disk");
            };
            let bytes =
                fs::read(path).map_err(|error| format!("Could not read manifest.json: {error}"))?;
            let bytes = manifest_for_export(&bytes, &layer_facts, &exported_at);
            let bytes = if with_look {
                bytes
            } else {
                manifest_without_look(bytes)
            };
            entries.push(Entry {
                name: entry.name,
                size: bytes.len() as u64,
                data: EntryData::Bytes(bytes),
            });
        } else {
            entries.push(entry);
        }
    }
    // The status files, rewritten to the levels included; their time stays
    // when the images were downloaded.
    for layer in analysis.layers.iter().filter(|layer| layer.remote) {
        let (Some(plan), Some(status), Some(facts)) = (
            analysis.plans.get(&layer.id),
            analysis.statuses.get(&layer.id),
            layer_facts.iter().find(|facts| facts.id == layer.id),
        ) else {
            continue;
        };
        let mut rewritten = status_for(plan, &facts.levels.iter().copied().collect());
        rewritten.updated_at = status.updated_at;
        let mut bytes = serde_json::to_vec_pretty(&rewritten).expect("the status serialises");
        bytes.push(b'\n');
        entries.push(Entry {
            name: layer.status_name(),
            size: bytes.len() as u64,
            data: EntryData::Bytes(bytes),
        });
    }
    entries.extend(image_entries);
    let with_scenes = !scenes.maps.is_empty();
    entries.extend(scenes.files);
    entries.extend(pictures.map(|pictures| pictures.files).unwrap_or_default());
    entries.extend(videos.map(|videos| videos.files).unwrap_or_default());
    entries.extend(media.map(|media| media.files).unwrap_or_default());
    for (name, path, size) in look.map(|(_, _, files)| files).unwrap_or_default() {
        entries.push(Entry {
            name,
            size,
            data: EntryData::File(path),
        });
    }
    for (name, _, text) in mine.files() {
        entries.push(Entry {
            name: name.to_owned(),
            size: text.len() as u64,
            data: EntryData::Bytes(text.as_bytes().to_vec()),
        });
    }
    for (file, bytes) in &mine.pictures {
        entries.push(Entry {
            name: format!("{MINE_PICTURES_DIR}{file}"),
            size: bytes.len() as u64,
            data: EntryData::Bytes(bytes.clone()),
        });
    }

    let carried = if mine_facts.is_some() {
        mine.version()
    } else {
        VERSION_WITHOUT_MINE
    };
    let header = Header {
        format: FORMAT.to_owned(),
        minor: 0,
        // The lowest version that holds what the file carries, so an older
        // app reads every file it can.
        version: if with_media {
            carried.max(atlas_pack::VERSION_WITH_MEDIA)
        } else if with_look {
            carried.max(atlas_pack::VERSION_WITH_LOOK)
        } else if with_videos {
            carried.max(atlas_pack::VERSION_WITH_VIDEOS)
        } else if with_scenes {
            carried.max(VERSION_WITH_SCENES)
        } else if with_routes || with_type_pictures {
            carried.max(VERSION_WITH_ROUTES)
        } else if with_previews {
            carried.max(VERSION_WITH_PREVIEWS)
        } else {
            carried
        },
        pack_id: source.pack_id.clone(),
        title: pack.title.clone(),
        game: Some(card.game),
        pack_version: pack.pack_version.clone(),
        detail,
        exported_at: exported_at.clone(),
        exported_by: app.clone(),
        pack,
        personal_use: card.personal_use,
        source: source_facts,
        contents: Counts {
            type_pictures: if with_type_pictures {
                type_ids.len() as u64
            } else {
                0
            },
            videos: video_count,
            video_files,
            media: media_count,
            media_files,
            ..count_contents(&source.root)
        },
        maps,
        guides: card.guides,
        cover,
        images: ImagesFacts {
            detail,
            files: layer_facts.iter().map(|layer| layer.files).sum(),
            bytes: layer_facts.iter().map(|layer| layer.bytes).sum(),
            layers: layer_facts,
        },
        files: entries.len() as u64,
        bytes: entries.iter().map(|entry| entry.size).sum(),
        mine: mine_facts,
        // A pack of guidebooks is not exported (see `export_refusal`).
        guidebooks: Vec::new(),
        // Nor is a pack of magazines.
        magazine: None,
        issues: Vec::new(),
    };
    let mut header_bytes = serde_json::to_vec_pretty(&header).expect("the header serialises");
    header_bytes.push(b'\n');

    if options.check_space {
        let needed = header.bytes + header_bytes.len() as u64 + SPACE_MARGIN;
        let folder = part.parent().unwrap_or(part);
        if let Some(free) = space::available(folder) {
            if free < needed {
                return Err(Stop::Failed(format!(
                    "{NO_ROOM} that holds {} for this pack file: it needs about {}, and {} is free.",
                    folder.display(),
                    space::describe(needed),
                    space::describe(free)
                )));
            }
        }
    }
    let written = write_file(
        part,
        &header_bytes,
        &entries,
        zip_time(exported_secs),
        progress,
        cancelled,
    );
    match written {
        Ok(size) => Ok((size, header)),
        Err(stop) => {
            let _ = fs::remove_file(part);
            Err(stop)
        }
    }
}

/// Cuts each downloadable layer's levels down to those its status file
/// records complete, for a file written with images missing: the file
/// still carries every image of the other levels that is on disk, so an
/// app with downloads skips them, but neither the description nor the
/// status file nor the manifest says such a level is there.
fn keep_recorded_levels(analysis: &super::Analysis, layers: &mut [LayerFacts]) {
    for facts in layers.iter_mut().filter(|facts| facts.downloadable) {
        let recorded = analysis
            .statuses
            .get(&facts.id)
            .map(|status| status.levels.clone())
            .unwrap_or_default();
        facts.levels.retain(|z| recorded.contains(z));
        facts.full = facts.levels.last() == Some(&facts.max_zoom);
    }
}

/// `<destination>.part`.
pub fn part_path(destination: &Path) -> PathBuf {
    let mut name = destination.as_os_str().to_owned();
    name.push(PART_SUFFIX);
    PathBuf::from(name)
}

/// The ZIP time of every entry: when the file was made (ZIP times have no
/// zone; UTC is used).
fn zip_time(seconds: u64) -> DateTime {
    let (year, month, day, hour, minute, second) = civil(seconds);
    let narrow = |value: i64| u8::try_from(value).unwrap_or(1);
    DateTime::from_date_and_time(
        u16::try_from(year).unwrap_or(1980),
        narrow(month),
        narrow(day),
        u8::try_from(hour).unwrap_or(0),
        u8::try_from(minute).unwrap_or(0),
        u8::try_from(second).unwrap_or(0),
    )
    .unwrap_or_default()
}

/// Writes the archive: the header first, then the entries. Returns the
/// file's size.
fn write_file(
    part: &Path,
    header: &[u8],
    entries: &[Entry],
    time: DateTime,
    progress: &mut dyn FnMut(Progress),
    cancelled: &dyn Fn() -> bool,
) -> Result<u64, Stop> {
    let failed = |error: &dyn std::fmt::Display| {
        Stop::Failed(format!(
            "Could not write {}: {error}",
            part.with_extension("").display()
        ))
    };
    let file = File::create(part).map_err(|error| failed(&error))?;
    let mut writer = PackWriter::new(BufWriter::with_capacity(1 << 20, file), time);
    let mut done = Progress {
        entries_done: 0,
        entries_total: entries.len() as u64 + 1,
        bytes_done: 0,
        bytes_total: entries.iter().map(|entry| entry.size).sum::<u64>() + header.len() as u64,
        ..Progress::default()
    };
    writer
        .add(HEADER_FILE, true, &mut &header[..])
        .map_err(|error| failed(&error))?;
    done.entries_done += 1;
    done.bytes_done += header.len() as u64;
    progress(done);
    for entry in entries {
        if cancelled() {
            return Err(Stop::Cancelled);
        }
        let json = entry.name.ends_with(".json");
        match &entry.data {
            EntryData::Bytes(bytes) => writer.add(&entry.name, json, &mut &bytes[..]),
            EntryData::File(path) => {
                let mut file = File::open(path).map_err(|error| {
                    Stop::Failed(format!("Could not read {}: {error}", path.display()))
                })?;
                if json {
                    writer.add(&entry.name, json, &mut file)
                } else {
                    writer.add_stored(&entry.name, entry.size, &mut file)
                }
            }
        }
        .map_err(|error| failed(&error))?;
        done.entries_done += 1;
        done.bytes_done += entry.size;
        progress(done);
    }
    if cancelled() {
        return Err(Stop::Cancelled);
    }
    let mut inner = writer.finish().map_err(|error| failed(&error))?;
    inner.flush().map_err(|error| failed(&error))?;
    let file = inner
        .into_inner()
        .map_err(|error| failed(&error.into_error()))?;
    file.sync_all().map_err(|error| failed(&error))?;
    let size = file.metadata().map_err(|error| failed(&error))?.len();
    Ok(size)
}

/// The ZIP writer of pack files: JSON deflated, everything else (map
/// images, which are compressed already, and empty markers) stored. ZIP64
/// records are written where sizes, offsets or the number of entries need
/// them.
pub struct PackWriter<W: Write + Seek> {
    zip: ZipWriter<W>,
    json: SimpleFileOptions,
    stored: SimpleFileOptions,
    /// For an entry of 4 GB or more (a long video's file).
    large: SimpleFileOptions,
}

impl<W: Write + Seek> PackWriter<W> {
    pub fn new(inner: W, time: DateTime) -> Self {
        let base = SimpleFileOptions::default()
            .last_modified_time(time)
            .unix_permissions(0o644);
        Self {
            zip: ZipWriter::new(inner),
            json: base.compression_method(CompressionMethod::Deflated),
            // A single image is never near 4 GB; `large_file` would only
            // add a ZIP64 field to every entry.
            stored: base.compression_method(CompressionMethod::Stored),
            large: base
                .compression_method(CompressionMethod::Stored)
                .large_file(true),
        }
    }

    /// Adds one stored entry of `size` bytes, with a ZIP64 field when it
    /// needs one (4 GB or more), copying it from `data`.
    pub fn add_stored(&mut self, name: &str, size: u64, data: &mut dyn Read) -> io::Result<()> {
        if size < u64::from(u32::MAX) {
            return self.add(name, false, data);
        }
        self.zip
            .start_file(name, self.large)
            .map_err(io::Error::other)?;
        io::copy(data, &mut self.zip)?;
        Ok(())
    }

    /// Adds one entry, copying it from `data`.
    pub fn add(&mut self, name: &str, deflate: bool, data: &mut dyn Read) -> io::Result<()> {
        let options = if deflate { self.json } else { self.stored };
        self.zip
            .start_file(name, options)
            .map_err(io::Error::other)?;
        io::copy(data, &mut self.zip)?;
        Ok(())
    }

    /// Writes the central directory and returns the writer.
    pub fn finish(self) -> io::Result<W> {
        self.zip.finish().map_err(io::Error::other)
    }
}

/// The manifest of a file without the wiki's own look: without `look`,
/// which says the pack keeps one, so the app that reads it asks for none.
/// A manifest without it, or that is not JSON, is left as it is.
fn manifest_without_look(bytes: Vec<u8>) -> Vec<u8> {
    let Ok(mut manifest) = serde_json::from_slice::<Value>(&bytes) else {
        return bytes;
    };
    let Some(object) = manifest.as_object_mut() else {
        return bytes;
    };
    if object.remove("look").is_none() {
        return bytes;
    }
    let mut out = serde_json::to_vec_pretty(&manifest).expect("the manifest serialises");
    out.push(b'\n');
    out
}

/// The manifest as exported: a version 2 manifest's image summary of each
/// layer with a remote source says which levels the file holds, how many
/// images and bytes, and whether every level is there. Every other field
/// and the field order are kept; a version 1 manifest is left as it is.
fn manifest_for_export(bytes: &[u8], layers: &[LayerFacts], exported_at: &str) -> Vec<u8> {
    let Ok(mut manifest) = serde_json::from_slice::<Value>(bytes) else {
        return bytes.to_vec();
    };
    if manifest.get("schemaVersion") != Some(&json!(2)) {
        return bytes.to_vec();
    }
    let Some(maps) = manifest
        .pointer_mut("/contents/maps")
        .and_then(Value::as_array_mut)
    else {
        return bytes.to_vec();
    };
    let mut changed = false;
    for layer in maps
        .iter_mut()
        .filter_map(|map| map.get_mut("layers").and_then(Value::as_array_mut))
        .flatten()
    {
        let Some(facts) = layer.get("id").and_then(Value::as_str).and_then(|id| {
            layers
                .iter()
                .find(|facts| facts.id == id && facts.downloadable)
        }) else {
            continue;
        };
        let updated_at = layer
            .pointer("/images/updatedAt")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .or_else(|| facts.downloaded_at.clone())
            .unwrap_or_else(|| exported_at.to_owned());
        if let Some(object) = layer.as_object_mut() {
            object.insert(
                "images".to_owned(),
                json!({
                    "levels": facts.levels,
                    "complete": facts.full,
                    "files": facts.files,
                    "bytes": facts.bytes,
                    "updatedAt": updated_at,
                }),
            );
            changed = true;
        }
    }
    if !changed {
        return bytes.to_vec();
    }
    let mut out = serde_json::to_vec_pretty(&manifest).expect("the manifest serialises");
    out.push(b'\n');
    out
}
