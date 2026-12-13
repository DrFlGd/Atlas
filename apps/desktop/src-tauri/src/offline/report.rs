//! A report of a game's offline copy (the app with downloads only): one
//! ZIP file the person saves where they choose, to hand to whoever writes
//! or fixes the site's rules file, so nobody has to dig the copy's index
//! and its bodies out of the game's folder. Nothing is sent anywhere, and
//! nothing is asked of the network: it is made from what the game's folder
//! already holds, and what the web app knows of the site.
//!
//! The file holds (see [`make`]):
//!
//! - [`REPORT_FILE`]: what the copy holds, in numbers (answers by host and
//!   by type, pages, pages kept as "Offline site only", the pictures its
//!   data files name and how many of them the copy holds), the apps and
//!   their versions, the game, the site and its rules file, and what was
//!   left out of the report and why.
//! - [`INDEX_ENTRY`]: the copy's own `index.json`, as it is.
//! - Every kept answer that is JSON (its type is `application/json`, any
//!   `+json`, or its path ends in `.json`), under `data/<host>/<path>`, and
//!   the page of each "Offline site only" page and tool page the copy
//!   holds, under `pages/<host>/<path>`, each under a name made safe for
//!   every system. [`FILES_FILE`] names the address each came from. Their
//!   bodies together are at most [`MAX_FILES_BYTES`]: the data files that
//!   name pictures go first, then those pages, then the other JSON.
//!   Pictures, scripts, styles, fonts and other pages are left out, counted.
//! - The site's rules file in use, as its text, under `rules/`.
//! - [`LOG_FILE`]: the lines of the activity log about the copy of this
//!   game: what was kept of it, the pictures fetched for it, and what the
//!   Offline site refused when it showed one of its pages.
//!
//! The copy holds no cookie, no request and no header but the type, and
//! the report adds none: the activity log's lines have the person's home
//! folder replaced by `~`.

use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::{Cursor, Write},
    path::Path,
};

use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use tauri::Url;
use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

use super::{
    pictures,
    store::{self, is_page_type, standard_url, Saved, Store, INDEX_FILE, MAX_INDEX_BYTES},
};

/// The report's `format` and version, in [`REPORT_FILE`].
pub const FORMAT: &str = "atlas-offline-report";
pub const VERSION: u32 = 1;
/// The bodies of the answers and pages a report holds, together, at most.
pub const MAX_FILES_BYTES: u64 = 50 << 20;
/// The names of the report's own files in the ZIP file.
pub const REPORT_FILE: &str = "report.json";
pub const FILES_FILE: &str = "files.json";
pub const INDEX_ENTRY: &str = "index.json";
pub const LOG_FILE: &str = "activity.log";
const RULES_DIR: &str = "rules";
const DATA_DIR: &str = "data";
const PAGES_DIR: &str = "pages";
/// The answers left out for the size limit the report lists one by one, at most.
const MAX_LISTED_LEFT_OUT: usize = 200;
/// Lines of the activity log a report holds at most (the last).
const MAX_LOG_LINES: usize = 2_000;
/// The pages kept as "Offline site only" a report lists at most.
const MAX_OFFLINE_ONLY: usize = 10_000;
/// One part of a file's name, at most.
const MAX_SEGMENT_CHARS: usize = 80;
/// What the web app gives, at most.
const MAX_APPS: usize = 5;
const MAX_TOOLS: usize = 50;
const MAX_PICTURE_LISTS: usize = 5;
const MAX_TEXT_CHARS: usize = 300;
const MAX_RULES_BYTES: usize = 256 << 10;
/// `guides.json` of the game is read up to this size.
const MAX_GUIDES_BYTES: u64 = 64 << 20;

/// An app and its version, as the web app gives them: the app itself, and
/// the importer that read the game.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppVersion {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(default)]
    pub version: String,
}

/// The site, as its rules file or importer names it.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportSite {
    pub name: String,
    pub host: String,
}

/// The site's rules file in use: its name, whether it is the person's own
/// (or the one shipped with an importer, `comesWith`), and its text.
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportRules {
    pub name: String,
    pub own: bool,
    #[serde(default)]
    pub comes_with: Option<String>,
    pub text: String,
}

/// One entry of the rules file's `offline.dataPictures`, with the data
/// files the copy holds for it (`files`) and every picture address they
/// name (`named`), as the web app read them from the copy.
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AskedPictures {
    #[serde(default)]
    pub data: Vec<String>,
    #[serde(default)]
    pub ids: Vec<String>,
    #[serde(default)]
    pub address: String,
    #[serde(default)]
    pub files: Vec<String>,
    #[serde(default)]
    pub named: Vec<String>,
}

/// What the web app knows of the game and its site, for a report.
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportAsk {
    #[serde(default)]
    pub title: String,
    /// The game's address on the site.
    #[serde(default)]
    pub address: String,
    #[serde(default)]
    pub apps: Vec<AppVersion>,
    #[serde(default)]
    pub site: Option<ReportSite>,
    #[serde(default)]
    pub rules: Option<ReportRules>,
    /// The site's tool pages for the game (`offline.tools`).
    #[serde(default)]
    pub tools: Vec<String>,
    #[serde(default)]
    pub data_pictures: Vec<AskedPictures>,
}

/// What a report came to, for the person.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedReport {
    /// The name of the file saved.
    pub name: String,
    /// Answers and pages in it.
    pub files: usize,
    /// Answers of the copy left out of it.
    pub left_out: usize,
    /// The size of the file.
    pub bytes: u64,
}

/// What a report holds, made in memory.
#[derive(Debug)]
pub struct Made {
    pub zip: Vec<u8>,
    pub files: usize,
    pub left_out: usize,
}

/// Text cut to `most` characters.
fn cut(text: &str, most: usize) -> String {
    text.chars().take(most).collect()
}

/// A type without its parameters, in lowercase.
fn main_type(content_type: &str) -> String {
    content_type
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase()
}

/// Whether an answer is JSON: by its type, or a path that ends in `.json`.
pub fn is_json(content_type: &str, url: &Url) -> bool {
    let main = main_type(content_type);
    main == "application/json"
        || main == "text/json"
        || main.ends_with("+json")
        || url.path().to_ascii_lowercase().ends_with(".json")
}

/// Why an answer that is neither JSON nor a page the report holds is left
/// out: what it is, in one word.
fn left_out_as(content_type: &str) -> &'static str {
    let main = main_type(content_type);
    if main.starts_with("image/") {
        "pictures"
    } else if main.contains("javascript") || main.contains("ecmascript") {
        "scripts"
    } else if main == "text/css" {
        "styles"
    } else if main.starts_with("font/") || main.contains("font") || main.contains("woff") {
        "fonts"
    } else if is_page_type(content_type) {
        "pages"
    } else if main.starts_with("video/") || main.starts_with("audio/") {
        "media"
    } else {
        "other"
    }
}

/// Names Windows keeps for devices, which no file may have.
fn reserved(stem: &str) -> bool {
    let upper = stem.to_ascii_uppercase();
    matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((upper.starts_with("COM") || upper.starts_with("LPT"))
            && upper.len() == 4
            && upper.as_bytes()[3].is_ascii_digit())
}

/// One part of an address's path as one part of a file's name: letters,
/// digits, `.`, `-` and `_` only, not beginning or ending with `.`, at most
/// [`MAX_SEGMENT_CHARS`], never a name Windows keeps for a device.
pub fn safe_segment(text: &str) -> String {
    let decoded = percent_decode_str(text).decode_utf8_lossy();
    let cleaned: String = decoded
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let mut out = cut(cleaned.trim_matches('.'), MAX_SEGMENT_CHARS)
        .trim_end_matches('.')
        .to_owned();
    if out.is_empty() {
        out.push('_');
    }
    if reserved(out.split('.').next().unwrap_or_default()) {
        out.insert(0, '_');
    }
    out
}

/// The first `n` hexadecimal digits of the SHA-256 of `text`.
fn hash_hex(text: &str, n: usize) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>()
        .chars()
        .take(n)
        .collect()
}

/// The names of the files of a report, each once, whatever its case
/// (Windows does not tell `A.json` from `a.json`), and never a file where
/// another's folder is.
#[derive(Default)]
struct Names {
    files: HashSet<String>,
    /// Each folder in lowercase, with its first spelling, which others of the same name take.
    folders: HashMap<String, String>,
}

impl Names {
    fn free(&self, name: &str) -> bool {
        let lower = name.to_lowercase();
        if self.files.contains(&lower) || self.folders.contains_key(&lower) {
            return false;
        }
        let mut at = 0;
        while let Some(slash) = lower[at..].find('/') {
            if self.files.contains(&lower[..at + slash]) {
                return false;
            }
            at += slash + 1;
        }
        true
    }

    fn take(&mut self, name: String) -> String {
        let lower = name.to_lowercase();
        let mut at = 0;
        while let Some(slash) = lower[at..].find('/') {
            self.folders
                .entry(lower[..at + slash].to_owned())
                .or_insert_with(|| name[..at + slash].to_owned());
            at += slash + 1;
        }
        self.files.insert(lower);
        name
    }

    /// The name in the report of the answer at `url`, under `top`
    /// (`data` or `pages`), ending in `extension`: `top/<host>/<path>`,
    /// with a short hash of the query where it has one.
    fn of(&mut self, top: &str, url: &Url, extension: &str) -> String {
        let host = url.host_str().unwrap_or("host");
        let mut parts: Vec<String> = url
            .path_segments()
            .map(|segments| {
                segments
                    .filter(|one| !one.is_empty())
                    .map(safe_segment)
                    .collect()
            })
            .unwrap_or_default();
        let mut last = parts.pop().unwrap_or_else(|| "index".to_owned());
        let ends = last.to_ascii_lowercase().ends_with(extension)
            || (extension == ".html" && last.to_ascii_lowercase().ends_with(".htm"));
        let (mut stem, ext) = if ends {
            let at = last.rfind('.').unwrap_or(last.len());
            let ext = last.split_off(at);
            (last, ext)
        } else {
            (last, extension.to_owned())
        };
        if let Some(query) = url.query() {
            stem = format!("{stem}_q{}", hash_hex(query, 8));
        }
        let mut folder = format!("{top}/{host}");
        for part in parts {
            let next = format!("{folder}/{part}");
            folder = self
                .folders
                .get(&next.to_lowercase())
                .cloned()
                .unwrap_or(next);
        }
        let first = format!("{folder}/{stem}{ext}");
        if self.free(&first) {
            return self.take(first);
        }
        for n in 2..=20 {
            let other = format!("{folder}/{stem}~{n}{ext}");
            if self.free(&other) {
                return self.take(other);
            }
        }
        let flat = format!("{top}/{host}/~{}{ext}", hash_hex(url.as_str(), 16));
        self.take(flat)
    }
}

/// The pages of the game kept as "Offline site only": title and address
/// of each guide of its `guides.json` with `"offlineOnly": true`.
pub fn offline_only_pages(pack: &Path) -> Vec<(String, String)> {
    let path = pack.join("guides.json");
    let Ok(meta) = fs::metadata(&path) else {
        return Vec::new();
    };
    if !meta.is_file() || meta.len() > MAX_GUIDES_BYTES {
        return Vec::new();
    }
    let Ok(text) = fs::read(&path) else {
        return Vec::new();
    };
    let Ok(Value::Array(guides)) = serde_json::from_slice::<Value>(&text) else {
        return Vec::new();
    };
    guides
        .iter()
        .filter(|guide| guide.get("offlineOnly") == Some(&Value::Bool(true)))
        .filter_map(|guide| {
            let url = guide.get("source")?.get("url")?.as_str()?;
            let title = guide.get("title").and_then(Value::as_str).unwrap_or("");
            Some((cut(title, MAX_TEXT_CHARS), cut(url, store::MAX_URL_CHARS)))
        })
        .take(MAX_OFFLINE_ONLY)
        .collect()
}

/// Whether `word` stands in `line` as a word of its own (a game's id, say),
/// not inside a longer one.
fn has_word(line: &str, word: &str) -> bool {
    if word.is_empty() {
        return false;
    }
    let part = |c: char| c.is_alphanumeric() || matches!(c, '-' | '_');
    line.match_indices(word).any(|(at, _)| {
        let before = line[..at].chars().next_back();
        let after = line[at + word.len()..].chars().next();
        !before.is_some_and(part) && !after.is_some_and(part)
    })
}

/// The address of `(opened at …)` in a line of the Offline site.
fn opened_at(line: &str) -> Option<&str> {
    let start = line.rfind("(opened at ")? + "(opened at ".len();
    let rest = &line[start..];
    Some(rest.strip_suffix(')').unwrap_or(rest))
}

/// The lines of the activity log about the copy of game `game`: those that
/// speak of the offline copy or site and name the game, or name a page
/// the Offline site opened that the copy holds; the last
/// [`MAX_LOG_LINES`], with `home` (the person's home folder) replaced by `~`.
pub fn offline_lines(
    lines: &[String],
    game: &str,
    store: &Store,
    home: Option<&str>,
) -> Vec<String> {
    let mut found: Vec<String> = lines
        .iter()
        .filter(|line| {
            line.to_lowercase().contains("offline")
                && (has_word(line, game)
                    || opened_at(line).is_some_and(|url| store.holds_page(url)))
        })
        .map(|line| {
            let mut line = line.clone();
            if let Some(home) = home.filter(|home| home.len() > 3) {
                line = line.replace(home, "~");
                let other = if home.contains('\\') {
                    home.replace('\\', "/")
                } else {
                    home.replace('/', "\\")
                };
                line = line.replace(&other, "~");
            }
            line
        })
        .collect();
    if found.len() > MAX_LOG_LINES {
        found.drain(..found.len() - MAX_LOG_LINES);
    }
    found
}

/// Why an answer is in the report.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Why {
    /// A data file that names pictures (`offline.dataPictures`).
    DataFile,
    /// The page of an "Offline site only" page.
    OfflineOnly,
    /// A tool page of the site (`offline.tools`).
    Tool,
    /// Any other JSON.
    Json,
}

impl Why {
    fn words(self) -> &'static str {
        match self {
            Why::DataFile => "data file that names pictures",
            Why::OfflineOnly => "Offline site only page",
            Why::Tool => "tool page",
            Why::Json => "JSON",
        }
    }
}

/// The name of the rules file in the report: its own, made safe.
fn rules_name(name: &str) -> String {
    let safe = safe_segment(name);
    if safe.to_ascii_lowercase().ends_with(".json") {
        safe
    } else {
        format!("{safe}.json")
    }
}

/// Text from the web app, cut to a sensible length.
fn text_of(text: &str) -> String {
    cut(text.trim(), MAX_TEXT_CHARS)
}

/// Makes the report of the copy of game `game` in `pack`, with what the
/// web app knows (`ask`) and the activity log's `log` lines (already
/// filtered with [`offline_lines`]), at `made_at`. Errs when the game
/// keeps no copy.
pub fn make(
    pack: &Path,
    game: &str,
    ask: &ReportAsk,
    log: &[String],
    made_at: &str,
) -> Result<Made, String> {
    let no_copy = || "This game keeps no offline copy of its site.".to_owned();
    let index_path = store::store_dir(pack).join(INDEX_FILE);
    let index_bytes = match fs::metadata(&index_path) {
        Ok(meta) if meta.is_file() && meta.len() <= MAX_INDEX_BYTES => {
            fs::read(&index_path).map_err(|_| no_copy())?
        }
        _ => return Err(no_copy()),
    };
    let index = store::read_index(pack).ok_or_else(no_copy)?;
    let copy = Store::new(index);
    let answers: &[Saved] = &copy.index.answers;

    // The pages kept as "Offline site only", and the tool pages: the answers that hold them.
    let offline_only = offline_only_pages(pack);
    let held_page = |text: &str| -> Option<String> {
        let url = standard_url(text)?;
        let saved = copy.find(&url)?;
        is_page_type(&saved.content_type).then(|| saved.url.clone())
    };
    let mut wanted: HashMap<String, Why> = HashMap::new();
    let mut only_listed = Vec::new();
    for (title, url) in &offline_only {
        let held = held_page(url);
        if let Some(held) = &held {
            wanted.entry(held.clone()).or_insert(Why::OfflineOnly);
        }
        only_listed.push(json!({ "title": title, "url": url, "held": held.is_some() }));
    }
    let mut tools_listed = Vec::new();
    for url in ask.tools.iter().take(MAX_TOOLS) {
        let held = held_page(url);
        if let Some(held) = &held {
            wanted.entry(held.clone()).or_insert(Why::Tool);
        }
        tools_listed.push(json!({ "url": cut(url, store::MAX_URL_CHARS), "held": held.is_some() }));
    }
    let data_files: HashSet<String> = ask
        .data_pictures
        .iter()
        .take(MAX_PICTURE_LISTS)
        .flat_map(|entry| entry.files.iter())
        .filter_map(|url| standard_url(url).map(|url| url.to_string()))
        .collect();

    // What each answer is, and which go in, in their order of need.
    let mut by_host: BTreeMap<String, (usize, u64, BTreeMap<String, usize>)> = BTreeMap::new();
    let mut by_type: BTreeMap<String, usize> = BTreeMap::new();
    let mut left_by: BTreeMap<&'static str, usize> = BTreeMap::new();
    let mut pages = 0usize;
    let mut chosen: Vec<(Why, usize)> = Vec::new();
    for (n, saved) in answers.iter().enumerate() {
        let Some(url) = standard_url(&saved.url) else {
            continue;
        };
        let host = url.host_str().unwrap_or_default().to_owned();
        let kind = main_type(&saved.content_type);
        let kind = if kind.is_empty() {
            "(none)".to_owned()
        } else {
            kind
        };
        let entry = by_host.entry(host).or_default();
        entry.0 += 1;
        entry.1 += saved.bytes;
        *entry.2.entry(kind.clone()).or_default() += 1;
        *by_type.entry(kind).or_default() += 1;
        if is_page_type(&saved.content_type) {
            pages += 1;
        }
        let why = if data_files.contains(&saved.url) {
            Some(Why::DataFile)
        } else if let Some(&why) = wanted.get(&saved.url) {
            Some(why)
        } else if is_json(&saved.content_type, &url) {
            Some(Why::Json)
        } else {
            None
        };
        match why {
            Some(why) => chosen.push((why, n)),
            None => *left_by.entry(left_out_as(&saved.content_type)).or_default() += 1,
        }
    }
    chosen.sort();

    let options = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .unix_permissions(0o644);
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let add = |zip: &mut ZipWriter<Cursor<Vec<u8>>>, name: &str, bytes: &[u8]| {
        zip.start_file(name, options)
            .and_then(|()| zip.write_all(bytes).map_err(Into::into))
            .map_err(|error| format!("Could not make the report: {error}"))
    };

    let mut names = Names::default();
    for own in [REPORT_FILE, FILES_FILE, INDEX_ENTRY, LOG_FILE] {
        names.take(own.to_owned());
    }
    let mut listed_files = Vec::new();
    let mut over_limit = Vec::new();
    let mut over_limit_count = 0usize;
    let mut unreadable = 0usize;
    let mut used: u64 = 0;
    let mut bodies: Vec<(String, Vec<u8>)> = Vec::new();
    for (why, n) in chosen {
        let saved = &answers[n];
        if used + saved.bytes > MAX_FILES_BYTES {
            over_limit_count += 1;
            if over_limit.len() < MAX_LISTED_LEFT_OUT {
                over_limit.push(
                    json!({ "url": saved.url, "type": saved.content_type, "bytes": saved.bytes }),
                );
            }
            continue;
        }
        let body = store::Store::body_path(pack, &saved.body).and_then(|path| fs::read(path).ok());
        let (Some(body), Some(url)) = (body, standard_url(&saved.url)) else {
            unreadable += 1;
            continue;
        };
        used += body.len() as u64;
        let name = match why {
            Why::OfflineOnly | Why::Tool => names.of(PAGES_DIR, &url, ".html"),
            Why::DataFile | Why::Json => names.of(DATA_DIR, &url, ".json"),
        };
        listed_files.push(json!({
            "file": name,
            "url": saved.url,
            "type": saved.content_type,
            "bytes": body.len(),
            "why": why.words(),
        }));
        bodies.push((name, body));
    }
    if over_limit_count > 0 {
        left_by.insert("overLimit", over_limit_count);
    }
    if unreadable > 0 {
        left_by.insert("unreadable", unreadable);
    }
    let left_out: usize = left_by.values().sum();

    // The pictures the data files name, against what the copy holds.
    let held: HashSet<&str> = answers.iter().map(|saved| saved.url.as_str()).collect();
    let incoming = pictures::incoming_dir(pack);
    let pictures_listed: Vec<Value> = ask
        .data_pictures
        .iter()
        .take(MAX_PICTURE_LISTS)
        .map(|entry| {
            let named: HashSet<String> = entry
                .named
                .iter()
                .take(pictures::MAX_PICTURES)
                .filter_map(|url| standard_url(url).map(|url| url.to_string()))
                .collect();
            let have = named.iter().filter(|url| held.contains(url.as_str())).count();
            let missing = named
                .iter()
                .filter(|url| !held.contains(url.as_str()) && pictures::recorded_missing(&incoming, url))
                .count();
            json!({
                "data": entry.data.iter().take(10).map(|one| cut(one, store::MAX_URL_CHARS)).collect::<Vec<_>>(),
                "ids": entry.ids.iter().take(20).map(|one| cut(one, MAX_TEXT_CHARS)).collect::<Vec<_>>(),
                "address": cut(&entry.address, store::MAX_URL_CHARS),
                "dataFilesHeld": entry.files.iter().take(10).map(|one| cut(one, store::MAX_URL_CHARS)).collect::<Vec<_>>(),
                "named": named.len(),
                "held": have,
                "missing": missing,
                "notFetched": named.len() - have - missing,
            })
        })
        .collect();

    let rules = ask
        .rules
        .as_ref()
        .filter(|rules| rules.text.len() <= MAX_RULES_BYTES);
    let rules_entry = rules.map(|rules| format!("{RULES_DIR}/{}", rules_name(&rules.name)));
    let hosts: Map<String, Value> = by_host
        .into_iter()
        .map(|(host, (count, bytes, types))| {
            (
                host,
                json!({ "answers": count, "bytes": bytes, "types": types }),
            )
        })
        .collect();
    let report = json!({
        "format": FORMAT,
        "version": VERSION,
        "madeAt": made_at,
        "apps": ask.apps.iter().take(MAX_APPS).map(|app| AppVersion {
            name: text_of(&app.name),
            id: app.id.as_deref().map(text_of),
            version: text_of(&app.version),
        }).collect::<Vec<_>>(),
        "game": { "id": game, "title": text_of(&ask.title), "address": cut(&ask.address, store::MAX_URL_CHARS) },
        "site": ask.site.as_ref().map(|site| json!({ "name": text_of(&site.name), "host": text_of(&site.host) })),
        "rules": rules.map(|rules| json!({
            "file": text_of(&rules.name),
            "from": if rules.own { "yours" } else { "shipped" },
            "comesWith": rules.comes_with.as_deref().map(text_of),
            "inReport": rules_entry,
        })),
        "copy": {
            "answers": answers.len(),
            "bytes": answers.iter().map(|saved| saved.bytes).sum::<u64>(),
            "hosts": hosts,
            "types": by_type,
        },
        "pages": {
            "held": pages,
            "offlineOnly": only_listed.len(),
            "offlineOnlyHeld": only_listed.iter().filter(|one| one["held"] == Value::Bool(true)).count(),
            "offlineOnlyPages": only_listed,
            "tools": tools_listed,
        },
        "dataPictures": pictures_listed,
        "files": {
            "count": bodies.len(),
            "bytes": used,
            "limitBytes": MAX_FILES_BYTES,
            "list": FILES_FILE,
        },
        "leftOut": {
            "count": left_out,
            "byWhy": left_by,
            "overLimit": over_limit,
            "note": "Pictures, scripts, styles, fonts and pages other than those kept as \"Offline site only\" and the tool pages are left out, counted here. Answers past the size limit are listed under overLimit (the first 200).",
        },
        "activityLog": { "lines": log.len(), "file": LOG_FILE },
    });

    let pretty = |value: &Value| serde_json::to_vec_pretty(value).unwrap_or_default();
    add(&mut zip, REPORT_FILE, &pretty(&report))?;
    add(&mut zip, INDEX_ENTRY, &index_bytes)?;
    add(&mut zip, FILES_FILE, &pretty(&Value::Array(listed_files)))?;
    let mut log_text = log.join("\n");
    if !log_text.is_empty() {
        log_text.push('\n');
    }
    add(&mut zip, LOG_FILE, log_text.as_bytes())?;
    if let (Some(rules), Some(entry)) = (rules, &rules_entry) {
        add(&mut zip, entry, rules.text.as_bytes())?;
    }
    let files = bodies.len();
    for (name, body) in bodies {
        add(&mut zip, &name, &body)?;
    }
    let zip = zip
        .finish()
        .map_err(|error| format!("Could not make the report: {error}"))?
        .into_inner();
    Ok(Made {
        zip,
        files,
        left_out,
    })
}

/// Makes the report (see [`make`]) and writes it at `path`.
pub fn save(
    pack: &Path,
    game: &str,
    ask: &ReportAsk,
    log: &[String],
    made_at: &str,
    path: &Path,
) -> Result<SavedReport, String> {
    let made = make(pack, game, ask, log, made_at)?;
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    if let Err(error) = fs::write(path, &made.zip) {
        let _ = fs::remove_file(path);
        return Err(format!("Could not save {name}: {error}"));
    }
    Ok(SavedReport {
        name,
        files: made.files,
        left_out: made.left_out,
        bytes: made.zip.len() as u64,
    })
}

#[cfg(test)]
mod tests {
    use std::io::Read;

    use super::*;
    use crate::offline::keep::{keep, Captured};

    fn temp(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "atlas-offline-report-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn answer(url: &str, content_type: &str, body: &[u8]) -> Captured {
        Captured {
            url: url.to_owned(),
            content_type: content_type.to_owned(),
            body: body.to_vec(),
        }
    }

    /// A made-up copy of Lantern Quest, of builds.example.org and files.example.org.
    fn copy(name: &str) -> std::path::PathBuf {
        let pack = temp(name);
        keep(
            &pack,
            vec![
                answer(
                    "https://builds.example.org/lq",
                    "text/html",
                    b"<html>home</html>",
                ),
                answer(
                    "https://builds.example.org/lq/planner",
                    "text/html; charset=utf-8",
                    b"<html>planner</html>",
                ),
                answer(
                    "https://builds.example.org/lq/wick-tree",
                    "text/html",
                    b"<html>tree</html>",
                ),
                answer(
                    "https://files.example.org/planner/data.json?v=2",
                    "application/json",
                    br#"{"items":{"lantern":[0,7],"wick":[1,8]}}"#,
                ),
                answer(
                    "https://builds.example.org/api/builds/7",
                    "application/vnd.lq+json",
                    br#"{"build":7}"#,
                ),
                answer(
                    "https://builds.example.org/API/Builds/7.json",
                    "text/plain",
                    br#"{"build":"seven"}"#,
                ),
                answer(
                    "https://builds.example.org/con/aux",
                    "application/json",
                    b"{}",
                ),
                answer(
                    "https://files.example.org/icons/7.png",
                    "image/png",
                    b"\x89PNG",
                ),
                answer(
                    "https://files.example.org/app.js",
                    "text/javascript",
                    b"let a;",
                ),
                answer("https://files.example.org/look.css", "text/css", b"a{}"),
                answer(
                    "https://files.example.org/font.woff2",
                    "font/woff2",
                    b"wOF2",
                ),
            ],
            &[
                "builds.example.org".to_owned(),
                "files.example.org".to_owned(),
            ],
            &[],
        )
        .unwrap();
        fs::write(
            pack.join("guides.json"),
            r#"[
              {"id":"lq:guide:home","title":"Lantern Quest","body":"","locationIds":[],"source":{"url":"https://builds.example.org/lq"}},
              {"id":"lq:guide:planner","title":"Lantern Planner","body":"","locationIds":[],"offlineOnly":true,"source":{"url":"https://builds.example.org/lq/planner"}},
              {"id":"lq:guide:gone","title":"Old Planner","body":"","locationIds":[],"offlineOnly":true,"source":{"url":"https://builds.example.org/lq/old"}}
            ]"#,
        )
        .unwrap();
        pack
    }

    fn ask() -> ReportAsk {
        ReportAsk {
            title: "Lantern Quest".to_owned(),
            address: "https://builds.example.org/lq".to_owned(),
            apps: vec![
                AppVersion {
                    name: "Atlas Importer".to_owned(),
                    id: None,
                    version: "0.44.0".to_owned(),
                },
                AppVersion {
                    name: "Lantern builds".to_owned(),
                    id: Some("lantern-builds".to_owned()),
                    version: "1.0.0".to_owned(),
                },
            ],
            site: Some(ReportSite {
                name: "Lantern Builds".to_owned(),
                host: "builds.example.org".to_owned(),
            }),
            rules: Some(ReportRules {
                name: "lantern-builds.atlas-site.json".to_owned(),
                own: true,
                comes_with: None,
                text: "{\"format\":\"atlas-site-rules\"}".to_owned(),
            }),
            tools: vec!["https://builds.example.org/lq/wick-tree".to_owned()],
            data_pictures: vec![AskedPictures {
                data: vec!["https://files.example.org/planner/data.json".to_owned()],
                ids: vec!["items[*][1]".to_owned()],
                address: "https://files.example.org/icons/{id}.png".to_owned(),
                files: vec!["https://files.example.org/planner/data.json?v=2".to_owned()],
                named: vec![
                    "https://files.example.org/icons/7.png".to_owned(),
                    "https://files.example.org/icons/8.png".to_owned(),
                    "https://files.example.org/icons/9.png".to_owned(),
                ],
            }],
        }
    }

    fn entries(zip: &[u8]) -> BTreeMap<String, Vec<u8>> {
        let mut archive = zip::ZipArchive::new(Cursor::new(zip)).unwrap();
        (0..archive.len())
            .map(|n| {
                let mut file = archive.by_index(n).unwrap();
                let mut bytes = Vec::new();
                file.read_to_end(&mut bytes).unwrap();
                (file.name().unwrap().to_string(), bytes)
            })
            .collect()
    }

    #[test]
    fn holds_the_index_the_json_the_pages_kept_offline_only_the_rules_and_the_log() {
        let pack = copy("whole");
        // One picture named was not found on the site: recorded as missing.
        let incoming = pictures::incoming_dir(&pack);
        fs::create_dir_all(&incoming).unwrap();
        fs::write(
            pictures::missing_marker(&incoming, "https://files.example.org/icons/8.png"),
            b"",
        )
        .unwrap();
        let log = vec!["2026-12-13T10:00:00.000Z [Atlas Importer] import INFO: Kept 11 answers of the offline copy of lq. It holds 11 addresses (1 MB).".to_owned()];
        let made = make(&pack, "lq", &ask(), &log, "2026-12-13T10:00:00.000Z").unwrap();
        let files = entries(&made.zip);
        let names: Vec<&str> = files.keys().map(String::as_str).collect();
        assert_eq!(
            names,
            [
                "activity.log",
                "data/builds.example.org/_con/_aux.json",
                "data/builds.example.org/api/builds/7.json",
                // The same name but for its case: a name of its own, in the folder of the first.
                "data/builds.example.org/api/builds/7~2.json",
                "data/files.example.org/planner/data_q269fc203.json",
                "files.json",
                "index.json",
                "pages/builds.example.org/lq/planner.html",
                "pages/builds.example.org/lq/wick-tree.html",
                "report.json",
                "rules/lantern-builds.atlas-site.json",
            ]
        );
        assert_eq!(
            files["index.json"],
            fs::read(store::store_dir(&pack).join(INDEX_FILE)).unwrap()
        );
        assert_eq!(
            files["pages/builds.example.org/lq/planner.html"],
            b"<html>planner</html>"
        );
        assert_eq!(
            files["rules/lantern-builds.atlas-site.json"],
            b"{\"format\":\"atlas-site-rules\"}"
        );
        assert!(String::from_utf8_lossy(&files["activity.log"]).contains("offline copy of lq"));
        assert_eq!(made.files, 6);
        // The home page, a picture, a script, a style and a font.
        assert_eq!(made.left_out, 5);

        let listed: Vec<Value> = serde_json::from_slice(&files["files.json"]).unwrap();
        let data = listed
            .iter()
            .find(|one| one["url"] == "https://files.example.org/planner/data.json?v=2")
            .unwrap();
        assert_eq!(
            data["file"],
            "data/files.example.org/planner/data_q269fc203.json"
        );
        assert_eq!(data["why"], "data file that names pictures");
        // The data file first, then the pages, then the other JSON.
        assert_eq!(listed[0]["why"], "data file that names pictures");
        assert_eq!(listed[1]["why"], "Offline site only page");
        assert_eq!(listed[2]["why"], "tool page");

        let report: Value = serde_json::from_slice(&files["report.json"]).unwrap();
        assert_eq!(report["format"], FORMAT);
        assert_eq!(report["game"]["id"], "lq");
        assert_eq!(report["apps"][1]["id"], "lantern-builds");
        assert_eq!(report["rules"]["from"], "yours");
        assert_eq!(report["copy"]["answers"], 11);
        assert_eq!(report["copy"]["hosts"]["files.example.org"]["answers"], 5);
        assert_eq!(report["copy"]["types"]["text/html"], 3);
        assert_eq!(report["pages"]["held"], 3);
        assert_eq!(report["pages"]["offlineOnly"], 2);
        assert_eq!(report["pages"]["offlineOnlyHeld"], 1);
        assert_eq!(report["pages"]["offlineOnlyPages"][1]["held"], false);
        assert_eq!(report["pages"]["tools"][0]["held"], true);
        let pictures = &report["dataPictures"][0];
        assert_eq!(
            (
                &pictures["named"],
                &pictures["held"],
                &pictures["missing"],
                &pictures["notFetched"]
            ),
            (&json!(3), &json!(1), &json!(1), &json!(1))
        );
        assert_eq!(
            report["leftOut"]["byWhy"],
            json!({ "fonts": 1, "pages": 1, "pictures": 1, "scripts": 1, "styles": 1 })
        );
        assert_eq!(report["activityLog"]["lines"], 1);
        let _ = fs::remove_dir_all(pack);
    }

    #[test]
    fn leaves_out_what_is_past_the_size_limit_and_says_so() {
        let pack = temp("limit");
        let big = vec![b' '; 20 << 20];
        keep(
            &pack,
            (1..=3)
                .map(|n| {
                    answer(
                        &format!("https://builds.example.org/api/{n}.json"),
                        "application/json",
                        &big,
                    )
                })
                .collect(),
            &["builds.example.org".to_owned()],
            &[],
        )
        .unwrap();
        let made = make(
            &pack,
            "lq",
            &ReportAsk::default(),
            &[],
            "2026-12-13T10:00:00.000Z",
        )
        .unwrap();
        assert_eq!((made.files, made.left_out), (2, 1));
        let files = entries(&made.zip);
        let report: Value = serde_json::from_slice(&files["report.json"]).unwrap();
        assert_eq!(report["leftOut"]["byWhy"]["overLimit"], 1);
        assert_eq!(
            report["leftOut"]["overLimit"][0]["url"],
            "https://builds.example.org/api/3.json"
        );
        assert_eq!(report["rules"], Value::Null);
        let _ = fs::remove_dir_all(pack);
    }

    #[test]
    fn says_when_the_game_keeps_no_copy() {
        let pack = temp("none");
        assert_eq!(
            make(&pack, "lq", &ReportAsk::default(), &[], "").unwrap_err(),
            "This game keeps no offline copy of its site."
        );
        let _ = fs::remove_dir_all(pack);
    }

    #[test]
    fn names_files_safely_for_every_system_each_once_whatever_its_case() {
        assert_eq!(safe_segment("a%20b"), "a_b");
        assert_eq!(safe_segment("..hidden."), "hidden");
        assert_eq!(safe_segment("nul.json"), "_nul.json");
        assert_eq!(safe_segment("COM1"), "_COM1");
        assert_eq!(safe_segment("com10"), "com10");
        assert_eq!(safe_segment("%2e%2e"), "_");
        assert_eq!(safe_segment(&"x".repeat(200)).len(), MAX_SEGMENT_CHARS);
        let mut names = Names::default();
        let url = |text: &str| Url::parse(text).unwrap();
        assert_eq!(
            names.of("data", &url("https://a.example.org/"), ".json"),
            "data/a.example.org/index.json"
        );
        assert_eq!(
            names.of("data", &url("https://a.example.org/x/Data.JSON"), ".json"),
            "data/a.example.org/x/Data.JSON"
        );
        assert_eq!(
            names.of("data", &url("https://a.example.org/x/data.json"), ".json"),
            "data/a.example.org/x/data~2.json"
        );
        assert_eq!(
            names.of("pages", &url("https://a.example.org/x/page.htm"), ".html"),
            "pages/a.example.org/x/page.htm"
        );
        // A file where another's folder would be is put apart.
        assert_eq!(
            names.of(
                "data",
                &url("https://a.example.org/x/data.json/more"),
                ".json"
            ),
            format!(
                "data/a.example.org/~{}.json",
                hash_hex("https://a.example.org/x/data.json/more", 16)
            )
        );
        assert!(names
            .of("data", &url("https://a.example.org/../../up.json"), ".json")
            .starts_with("data/a.example.org/"));
    }

    #[test]
    fn takes_the_lines_of_the_log_about_this_games_copy_without_the_home_folder() {
        let pack = copy("log");
        let copy = Store::read(&pack).unwrap();
        let lines: Vec<String> = [
            "… import INFO: Kept 3 answers of the offline copy of lq. It holds 11 addresses (1 MB).",
            "… import INFO: Kept 3 answers of the offline copy of lq-two. It holds 4 addresses (1 MB).",
            "… import INFO: The offline site refused 2 addresses it does not hold, by host: ads.example.net (2) (opened at https://builds.example.org/lq/planner)",
            "… import INFO: The offline site refused 1 address it does not hold, by host: ads.example.net (1) (opened at https://builds.example.org/other/planner)",
            "… import WARN: Could not keep the offline copy of lq: C:\\Users\\someone\\Maps\\lq is locked",
            "… import INFO: Read 3 pages of lq.",
        ]
        .iter()
        .map(|one| (*one).to_owned())
        .collect();
        let found = offline_lines(&lines, "lq", &copy, Some("C:\\Users\\someone"));
        assert_eq!(found.len(), 3);
        assert!(found[0].contains("offline copy of lq."));
        assert!(found[1].contains("opened at https://builds.example.org/lq/planner"));
        assert_eq!(
            found[2],
            "… import WARN: Could not keep the offline copy of lq: ~\\Maps\\lq is locked"
        );
        let _ = fs::remove_dir_all(pack);
    }

    #[test]
    fn knows_json_by_its_type_or_its_name() {
        let url = |text: &str| Url::parse(text).unwrap();
        assert!(is_json(
            "application/json; charset=utf-8",
            &url("https://a.example.org/x")
        ));
        assert!(is_json(
            "application/ld+json",
            &url("https://a.example.org/x")
        ));
        assert!(is_json(
            "text/plain",
            &url("https://a.example.org/x.JSON?v=1")
        ));
        assert!(!is_json("text/html", &url("https://a.example.org/x")));
        assert_eq!(left_out_as("image/webp"), "pictures");
        assert_eq!(left_out_as("application/javascript"), "scripts");
        assert_eq!(left_out_as("application/font-woff"), "fonts");
        assert_eq!(left_out_as("text/html"), "pages");
    }
}
