//! Pictures a kept data file names (the app with downloads only): some
//! planners fetch the picture of an item only when the item is shown, so
//! a game's offline copy holds the pictures of the items shown while it was
//! kept, and no other. A site's rules file may name, in its `offline`
//! section (`dataPictures`, see `offlinePictures.ts` in
//! `@atlas/importer-api`), the data file that lists them and the address of
//! each picture. After a session that kept such a file, the web app reads
//! the file from the copy ([`data_text`]), makes the pictures' addresses and
//! hands them here: each one the copy does not hold yet, on one of the
//! copy's hosts, is fetched by a download job of its own
//! (`tiles/manager/offline.rs`), as the pictures of pages are, and added to
//! the copy ([`fold`]).
//!
//! The job writes each picture into a folder of its own in the copy,
//! [`INCOMING_DIR`], under a name made from its address, never the site's;
//! a picture the server does not have is recorded there (`.404`) and not
//! asked for again. Once the job ends, however it ends, the pictures it
//! kept go into the copy, under the game folder's lock, and their files
//! there are removed.

use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};

use sha2::{Digest, Sha256};

use super::{
    keep::{keep_locked, Captured, Kept},
    store::{self, standard_url, MAX_ANSWERS, MAX_ANSWER_BYTES},
};
use crate::{library::PackLock, tiles::store::MISSING_SUFFIX};

/// The folder the job writes its pictures into, inside the copy.
pub const INCOMING_DIR: &str = "incoming";
/// Pictures one game's job asks for at most.
pub const MAX_PICTURES: usize = 10_000;
/// The largest picture kept, in bytes (`MAX_DATA_PICTURE_BYTES` of `@atlas/importer-api`).
pub const MAX_PICTURE_BYTES: usize = 2 << 20;
/// Pictures written into the copy at once, so a large job is not all held in memory.
const FOLD_BATCH: usize = 500;

/// The folder of the job's pictures, inside the game folder `pack`.
pub fn incoming_dir(pack: &Path) -> PathBuf {
    store::store_dir(pack).join(INCOMING_DIR)
}

/// One picture to fetch: its address, and its file in [`INCOMING_DIR`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Wanted {
    pub url: String,
    pub file: PathBuf,
}

/// The name of a picture's file in [`INCOMING_DIR`]: the first half of
/// the SHA-256 of its address, in hexadecimal.
fn file_of(url: &str) -> PathBuf {
    let name: String = Sha256::digest(url.as_bytes())[..16]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    PathBuf::from(name)
}

/// The record, in `incoming` ([`INCOMING_DIR`]), that the picture at
/// `url` was not found on the site.
pub fn missing_marker(incoming: &Path, url: &str) -> PathBuf {
    let mut marker = incoming.join(file_of(url)).into_os_string();
    marker.push(MISSING_SUFFIX);
    PathBuf::from(marker)
}

/// Whether the picture at `url` was not found on the site, as a job recorded it in `incoming`.
pub fn recorded_missing(incoming: &Path, url: &str) -> bool {
    missing_marker(incoming, url).is_file()
}

/// Every address the copy of the game in `pack` holds; none without a copy.
pub fn kept_addresses(pack: &Path) -> Vec<String> {
    store::read_index(pack)
        .map(|index| index.answers.into_iter().map(|saved| saved.url).collect())
        .unwrap_or_default()
}

/// The text of the answer the copy holds at `url` (a data file), when it
/// holds one there and it is text.
pub fn data_text(pack: &Path, url: &str) -> Result<Option<String>, String> {
    let Some(index) = store::read_index(pack) else {
        return Ok(None);
    };
    let Some(url) = standard_url(url) else {
        return Ok(None);
    };
    let Some(saved) = index.answers.iter().find(|saved| saved.url == url.as_str()) else {
        return Ok(None);
    };
    let Some(path) = store::Store::body_path(pack, &saved.body) else {
        return Ok(None);
    };
    if saved.bytes > MAX_ANSWER_BYTES as u64 {
        return Ok(None);
    }
    let body = fs::read(path).map_err(|error| format!("Cannot read the offline copy: {error}"))?;
    Ok(String::from_utf8(body).ok())
}

/// What a job of pictures for the copy of the game in `pack` asks for:
/// each of `addresses` that is `https` on one of the copy's hosts, that the
/// copy does not hold and the server was not found without, each once, at
/// most [`MAX_PICTURES`] and no more than the copy may still hold. Errs when
/// the game keeps no copy.
pub fn wanted(pack: &Path, addresses: &[String]) -> Result<Vec<Wanted>, String> {
    let index = store::read_index(pack)
        .ok_or_else(|| "This game keeps no offline copy of its site.".to_owned())?;
    let held: HashSet<&str> = index
        .answers
        .iter()
        .map(|saved| saved.url.as_str())
        .collect();
    let room = MAX_ANSWERS.saturating_sub(index.answers.len());
    let incoming = incoming_dir(pack);
    let mut seen: HashSet<String> = HashSet::new();
    let mut out = Vec::new();
    for address in addresses {
        if out.len() >= MAX_PICTURES.min(room) {
            break;
        }
        let Some(url) = standard_url(address) else {
            continue;
        };
        let Some(host) = url.host_str() else {
            continue;
        };
        if !index.hosts.iter().any(|one| one == host) {
            continue;
        }
        let url = url.to_string();
        if held.contains(url.as_str()) || !seen.insert(url.clone()) {
            continue;
        }
        if recorded_missing(&incoming, &url) {
            continue;
        }
        let file = file_of(&url);
        out.push(Wanted { url, file });
    }
    Ok(out)
}

/// The type of a picture, from its first bytes.
pub fn picture_type(bytes: &[u8]) -> Option<&'static str> {
    use crate::tiles::downscale::{looks_like_gif, looks_like_svg};
    if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        Some("image/png")
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else if looks_like_gif(bytes) {
        Some("image/gif")
    } else if looks_like_svg(bytes) {
        Some("image/svg+xml")
    } else {
        None
    }
}

/// What a job's pictures came to in the copy.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Folded {
    /// Pictures added to the copy.
    pub added: usize,
    /// Pictures left out for the copy's limits, or that were no picture.
    pub left_out: usize,
    /// The copy after the last of them.
    pub kept: Option<Kept>,
}

/// Puts the pictures the job kept in [`INCOMING_DIR`] (of `wanted`) into
/// the copy of the game in `pack`, under the game folder's lock, and
/// removes their files, and any other picture's file left there (by a job
/// the app was closed during); the records of pictures the server does not
/// have stay.
pub fn fold(pack: &Path, wanted: &[Wanted]) -> Result<Folded, String> {
    let incoming = incoming_dir(pack);
    let mut folded = Folded::default();
    if !incoming.is_dir() {
        return Ok(folded);
    }
    let _lock =
        PackLock::acquire_waiting(pack, std::time::Duration::from_secs(30)).map_err(|error| {
            format!("{error} The pictures fetched are not added to the offline copy.")
        })?;
    for batch in wanted.chunks(FOLD_BATCH) {
        let mut answers = Vec::new();
        for one in batch {
            let path = incoming.join(&one.file);
            let Ok(bytes) = fs::read(&path) else {
                continue;
            };
            let _ = fs::remove_file(&path);
            match picture_type(&bytes) {
                Some(content_type) if bytes.len() <= MAX_PICTURE_BYTES => {
                    answers.push(Captured {
                        url: one.url.clone(),
                        content_type: content_type.to_owned(),
                        body: bytes,
                    });
                }
                _ => folded.left_out += 1,
            }
        }
        if answers.is_empty() {
            continue;
        }
        let count = answers.len();
        let kept = keep_locked(pack, answers, &[], &[])?;
        folded.added += kept.written;
        folded.left_out += count.saturating_sub(kept.written);
        folded.kept = Some(kept);
    }
    // Pictures of an earlier job that was not over: fetched again when wanted.
    if let Ok(entries) = fs::read_dir(&incoming) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if !name.ends_with(MISSING_SUFFIX) && entry.path().is_file() {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    Ok(folded)
}

/// The line of the activity log for what a job's pictures came to.
pub fn folded_line(folded: &Folded, game: &str) -> String {
    use super::keep::plural;
    let left = if folded.left_out > 0 {
        format!(
            "; {} left out (no picture, or the copy's limits)",
            plural(folded.left_out, "picture")
        )
    } else {
        String::new()
    };
    let holds = folded.kept.as_ref().map_or_else(String::new, |kept| {
        format!(
            " It holds {} ({} MB).",
            plural(kept.answers, "address"),
            kept.bytes.div_ceil(1 << 20)
        )
    });
    format!(
        "Added {} named by its data files to the offline copy of {game}{left}.{holds}",
        plural(folded.added, "picture")
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::offline::keep::keep;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "atlas-offline-pictures-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn webp() -> Vec<u8> {
        let mut bytes = b"RIFF\0\0\0\0WEBPVP8 ".to_vec();
        bytes.extend_from_slice(&[0; 20]);
        bytes
    }

    /// A copy that holds a page and a data file of builds.example.org and files.example.org.
    fn copy(name: &str) -> PathBuf {
        let pack = temp(name);
        keep(
            &pack,
            vec![
                Captured {
                    url: "https://builds.example.org/lq/planner".to_owned(),
                    content_type: "text/html".to_owned(),
                    body: b"<html></html>".to_vec(),
                },
                Captured {
                    url: "https://files.example.org/planner/data.json?v=2".to_owned(),
                    content_type: "application/json".to_owned(),
                    body: br#"{"items":{"lantern":[0,7]}}"#.to_vec(),
                },
                Captured {
                    url: "https://files.example.org/pictures/1.png".to_owned(),
                    content_type: "image/webp".to_owned(),
                    body: webp(),
                },
            ],
            &[
                "builds.example.org".to_owned(),
                "files.example.org".to_owned(),
            ],
            &[],
        )
        .unwrap();
        pack
    }

    #[test]
    fn lists_the_addresses_the_copy_holds_and_reads_a_data_file() {
        let pack = copy("read");
        assert_eq!(kept_addresses(&pack).len(), 3);
        assert_eq!(
            data_text(&pack, "https://files.example.org/planner/data.json?v=2").unwrap(),
            Some(r#"{"items":{"lantern":[0,7]}}"#.to_owned())
        );
        assert_eq!(
            data_text(&pack, "https://files.example.org/planner/other.json").unwrap(),
            None
        );
        assert!(kept_addresses(&temp("none")).is_empty());
        let _ = fs::remove_dir_all(pack);
    }

    #[test]
    fn wants_only_pictures_on_the_copys_hosts_that_it_does_not_hold_each_once() {
        let pack = copy("wanted");
        let asked: Vec<String> = [
            "https://files.example.org/pictures/1.png",
            "https://files.example.org/pictures/2.png",
            "https://files.example.org/pictures/2.png",
            "https://other.example.com/pictures/3.png",
            "http://files.example.org/pictures/4.png",
            "not an address",
            "https://files.example.org/pictures/5.png",
        ]
        .iter()
        .map(|one| (*one).to_owned())
        .collect();
        let wanted = wanted(&pack, &asked).unwrap();
        let urls: Vec<&str> = wanted.iter().map(|one| one.url.as_str()).collect();
        assert_eq!(
            urls,
            [
                "https://files.example.org/pictures/2.png",
                "https://files.example.org/pictures/5.png"
            ]
        );
        // One the server did not have is not asked for again.
        let incoming = incoming_dir(&pack);
        fs::create_dir_all(&incoming).unwrap();
        let mut marker = incoming.join(&wanted[0].file).into_os_string();
        marker.push(MISSING_SUFFIX);
        fs::write(&marker, b"").unwrap();
        let again = super::wanted(&pack, &asked).unwrap();
        assert_eq!(again.len(), 1);
        assert!(super::wanted(&temp("no-copy"), &asked).is_err());
        let _ = fs::remove_dir_all(pack);
    }

    #[test]
    fn adds_the_pictures_kept_to_the_copy_with_their_type_and_removes_their_files() {
        let pack = copy("fold");
        let asked: Vec<String> = (2..=4)
            .map(|n| format!("https://files.example.org/pictures/{n}.png"))
            .collect();
        let wanted = wanted(&pack, &asked).unwrap();
        let incoming = incoming_dir(&pack);
        fs::create_dir_all(&incoming).unwrap();
        fs::write(incoming.join(&wanted[0].file), webp()).unwrap();
        fs::write(
            incoming.join(&wanted[1].file),
            b"<html>not a picture</html>",
        )
        .unwrap();
        let mut marker = incoming.join(&wanted[2].file).into_os_string();
        marker.push(MISSING_SUFFIX);
        fs::write(&marker, b"").unwrap();
        fs::write(incoming.join("0123456789abcdef0123456789abcdef"), webp()).unwrap();
        let folded = fold(&pack, &wanted).unwrap();
        assert_eq!(folded.added, 1);
        assert_eq!(folded.left_out, 1);
        let index = store::read_index(&pack).unwrap();
        let saved = index
            .answers
            .iter()
            .find(|saved| saved.url == "https://files.example.org/pictures/2.png")
            .unwrap();
        assert_eq!(saved.content_type, "image/webp");
        let left: Vec<String> = fs::read_dir(&incoming)
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(left.len(), 1);
        assert!(left[0].ends_with(MISSING_SUFFIX));
        assert!(folded_line(&folded, "lq").starts_with(
            "Added 1 picture named by its data files to the offline copy of lq; 1 picture left out"
        ));
        let _ = fs::remove_dir_all(pack);
    }

    #[test]
    fn knows_a_picture_by_its_first_bytes() {
        assert_eq!(picture_type(&webp()), Some("image/webp"));
        assert_eq!(
            picture_type(&[0x89, b'P', b'N', b'G', 0]),
            Some("image/png")
        );
        assert_eq!(picture_type(b"GIF89a..."), Some("image/gif"));
        assert_eq!(picture_type(b"{\"json\":1}"), None);
    }
}
