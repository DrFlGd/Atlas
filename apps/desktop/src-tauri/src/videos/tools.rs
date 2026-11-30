//! The programs the app runs to read videos (the `downloads` feature only):
//! finding them, and getting or updating them from their own releases into
//! the app's data folder when the person presses "Get video tools" or
//! "Update video tools". Which programs, where each comes from and what
//! its checksum file is are in `tools.json`, not in code; each is a
//! program the app runs, never one linked in. A download is kept only when
//! its SHA-256 is the one the release's checksum file gives, and replaces
//! the copy before only once the new one answers its version question.
//!
//! The finding and replacing follow Vid Sync's `tools.rs` (MIT, by the same
//! owner), adapted from Vid Sync.

use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::run::version_of;

/// The list of tools, as it ships with the app.
const TOOLS_JSON: &str = include_str!("tools.json");
/// What the list says it is.
const TOOLS_FORMAT: &str = "atlas-video-tools";
/// The folder of the app's data folder that holds the tools, one folder each.
pub const TOOLS_DIR: &str = "video-tools";
/// A download larger than this is not one of the tools.
const MAX_TOOL_BYTES: u64 = 512 << 20;
/// A checksum file larger than this is not one.
const MAX_SUMS_BYTES: u64 = 1 << 20;

/// One tool of the list.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolSpec {
    pub id: String,
    pub name: String,
    #[serde(rename = "use")]
    pub what: String,
    pub licence: String,
    pub licence_url: String,
    pub home: String,
    /// The app needs it to read videos well; without an optional one it
    /// still reads them.
    pub needed: bool,
    /// The program's name, without `.exe`.
    pub program: String,
    pub version_arg: String,
    /// Where it comes from, by `<os>-<arch>` of the computer.
    pub builds: std::collections::BTreeMap<String, Build>,
}

/// Where one tool comes from for one kind of computer.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Build {
    /// The newest release's file.
    pub url: String,
    /// The release's checksum file, which names the file's SHA-256.
    pub sums: String,
    /// The file's name in the checksum file.
    pub asset: String,
    /// For a ZIP: the files kept from it, by the end of their path in it
    /// (the first is the program); none for a file that is the program.
    #[serde(default)]
    pub unpack: Vec<String>,
}

#[derive(Deserialize)]
struct ToolList {
    format: String,
    version: u32,
    tools: Vec<ToolSpec>,
}

/// The tools the app ships with.
pub fn tool_list() -> Vec<ToolSpec> {
    parse_tool_list(TOOLS_JSON).expect("the shipped list of video tools is valid")
}

fn parse_tool_list(text: &str) -> Result<Vec<ToolSpec>, String> {
    let list: ToolList =
        serde_json::from_str(text).map_err(|error| format!("The list of video tools: {error}"))?;
    if list.format != TOOLS_FORMAT || list.version != 1 {
        return Err("The list of video tools is of another format.".to_owned());
    }
    Ok(list.tools)
}

/// This computer, as `builds` names it.
pub fn this_computer() -> String {
    format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH)
}

fn exe_name(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_owned()
    }
}

/// A tool as Settings shows it.
#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ToolState {
    pub id: String,
    pub name: String,
    #[serde(rename = "use")]
    pub what: String,
    pub licence: String,
    pub licence_url: String,
    pub home: String,
    pub needed: bool,
    /// Where it was found; empty when it was not.
    pub path: String,
    /// What it says its version is.
    pub version: String,
    /// `tools`: the app's own copy; `path`: one found on the computer's
    /// PATH; empty when it was not found.
    pub from: String,
    /// The app can get it for this computer.
    pub offered: bool,
}

/// The program of a tool in the app's folder of tools.
pub fn own_copy(tools_dir: &Path, spec: &ToolSpec) -> PathBuf {
    tools_dir.join(&spec.id).join(exe_name(&spec.program))
}

fn on_path(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    let names = if cfg!(windows) {
        vec![format!("{name}.exe"), name.to_owned()]
    } else {
        vec![name.to_owned()]
    };
    std::env::split_paths(&path)
        .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
        .find(|candidate| candidate.is_file())
}

/// Finds a tool: the app's own copy first, then one on the computer's PATH.
pub fn find(tools_dir: &Path, spec: &ToolSpec, search_path: bool) -> ToolState {
    let mut state = ToolState {
        id: spec.id.clone(),
        name: spec.name.clone(),
        what: spec.what.clone(),
        licence: spec.licence.clone(),
        licence_url: spec.licence_url.clone(),
        home: spec.home.clone(),
        needed: spec.needed,
        offered: spec.builds.contains_key(&this_computer()),
        ..ToolState::default()
    };
    let mut tries = vec![(own_copy(tools_dir, spec), "tools")];
    if search_path {
        if let Some(found) = on_path(&spec.program) {
            tries.push((found, "path"));
        }
    }
    for (path, from) in tries {
        if !path.is_file() {
            continue;
        }
        if let Ok(version) = version_of(&path, &spec.version_arg) {
            state.path = path.display().to_string();
            state.version = version;
            state.from = from.to_owned();
            break;
        }
    }
    state
}

/// Every tool of the list, found or not.
pub fn find_all(tools_dir: &Path, specs: &[ToolSpec], search_path: bool) -> Vec<ToolState> {
    specs
        .iter()
        .map(|spec| find(tools_dir, spec, search_path))
        .collect()
}

/// How a file is fetched: by the app's own HTTP client, or a stand-in in
/// tests. `progress` is told the bytes so far and the whole, when known.
pub trait Fetch {
    fn fetch_to(
        &self,
        url: &str,
        target: &Path,
        max: u64,
        progress: &mut dyn FnMut(u64, Option<u64>),
    ) -> Result<(), String>;
}

/// The SHA-256 of a file, in lower-case hexadecimal.
pub fn sha256_of(path: &Path) -> io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 1 << 16];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

/// The SHA-256 a checksum file gives a file: the line that names it, in
/// the form `<hash>  <name>` (or `<hash> *<name>`); or, in a file for one
/// file only, the one hash it holds (as some releases write it, with other
/// words around it). None when it gives none.
pub fn checksum_for(sums: &str, asset: &str) -> Option<String> {
    let is_hash = |word: &str| word.len() == 64 && word.chars().all(|c| c.is_ascii_hexdigit());
    for line in sums.lines() {
        let mut words = line.split_whitespace();
        let (Some(first), Some(name)) = (words.next(), words.next()) else {
            continue;
        };
        let name = name.trim_start_matches('*');
        let name = name.rsplit('/').next().unwrap_or(name);
        if is_hash(first) && name == asset {
            return Some(first.to_ascii_lowercase());
        }
    }
    // A file for one file only: its one hash. A wrong one is caught when
    // the download's own checksum is compared with it.
    let hashes: Vec<&str> = sums
        .split(|c: char| !c.is_ascii_hexdigit())
        .filter(|word| is_hash(word))
        .collect();
    match hashes.as_slice() {
        [only] => Some(only.to_ascii_lowercase()),
        _ => None,
    }
}

/// What getting the tools is doing, for Settings.
#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Fetching {
    /// The tool being fetched.
    pub tool: String,
    pub done: u64,
    pub total: Option<u64>,
}

/// Gets one tool for this computer into the app's folder of tools: its
/// newest release, checked against its release's checksum file, unpacked
/// when it is a ZIP; the copy before is replaced only once the new one
/// answers its version question. Its version.
pub fn get_tool(
    fetch: &dyn Fetch,
    tools_dir: &Path,
    spec: &ToolSpec,
    computer: &str,
    progress: &mut dyn FnMut(Fetching),
) -> Result<String, String> {
    let build = spec.builds.get(computer).ok_or_else(|| {
        format!(
            "There is no {} for this computer to get. Install it yourself, and the app finds it.",
            spec.name
        )
    })?;
    let folder = tools_dir.join(&spec.id);
    fs::create_dir_all(&folder)
        .map_err(|error| format!("Could not make the folder for {}: {error}", spec.name))?;
    let fresh = folder.join(".download.part");
    let sums_path = folder.join(".sums.part");
    let cleanup = |paths: &[&Path]| {
        for path in paths {
            let _ = fs::remove_file(path);
        }
    };
    let result = (|| {
        fetch.fetch_to(&build.sums, &sums_path, MAX_SUMS_BYTES, &mut |_, _| {})?;
        let sums = fs::read_to_string(&sums_path)
            .map_err(|_| format!("The checksum file of {} could not be read.", spec.name))?;
        let wanted = checksum_for(&sums, &build.asset).ok_or_else(|| {
            format!(
                "The checksum file of {} does not name {}, so it was not kept.",
                spec.name, build.asset
            )
        })?;
        fetch.fetch_to(&build.url, &fresh, MAX_TOOL_BYTES, &mut |done, total| {
            progress(Fetching {
                tool: spec.name.clone(),
                done,
                total,
            });
        })?;
        let got =
            sha256_of(&fresh).map_err(|error| format!("Could not read the download: {error}"))?;
        if got != wanted {
            return Err(format!(
                "The download of {} is not the file its release names (its checksum differs), so it was not kept. Try again later.",
                spec.name
            ));
        }
        let program = own_copy(tools_dir, spec);
        if build.unpack.is_empty() {
            let new = folder.join(format!("{STAGED}{}", exe_name(&spec.program)));
            fs::rename(&fresh, &new).map_err(|error| error.to_string())?;
            make_executable(&new)?;
            let version = version_of(&new, &spec.version_arg)
                .map_err(|_| format!("The {} that was downloaded does not run.", spec.name))?;
            replace(&new, &program)?;
            Ok(version)
        } else {
            let names = unpack(&fresh, &folder, &build.unpack)?;
            let first = names.first().cloned().ok_or_else(|| {
                format!("The download of {} did not hold the program.", spec.name)
            })?;
            let new = folder.join(&first);
            make_executable(&new)?;
            let version = version_of(&new, &spec.version_arg)
                .map_err(|_| format!("The {} that was downloaded does not run.", spec.name))?;
            for name in &names {
                let target = folder.join(name.strip_prefix(STAGED).unwrap_or(name));
                replace(&folder.join(name), &target)?;
            }
            Ok(version)
        }
    })();
    cleanup(&[&fresh, &sums_path]);
    result
}

/// The start of the name of a new copy of a file, until it takes the old
/// one's place: it keeps its extension, so Windows runs a new `.exe`.
const STAGED: &str = "new-";

/// Takes the files `wanted` names (by the end of their path) out of a ZIP
/// into `folder`, each as `new-<name>`; their names, in the order asked,
/// of those it held.
fn unpack(zip_path: &Path, folder: &Path, wanted: &[String]) -> Result<Vec<String>, String> {
    let file = File::open(zip_path).map_err(|error| error.to_string())?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|_| "The download is not a ZIP file.".to_owned())?;
    let mut found: Vec<Option<String>> = vec![None; wanted.len()];
    for index in 0..archive.len() {
        let mut entry = archive.by_index(index).map_err(|error| error.to_string())?;
        if !entry.is_file() {
            continue;
        }
        let name = entry
            .name()
            .map_err(|error| error.to_string())?
            .replace('\\', "/");
        let Some(at) = wanted
            .iter()
            .position(|end| name == *end || name.ends_with(&format!("/{end}")))
        else {
            continue;
        };
        if found[at].is_some() {
            continue;
        }
        let base = wanted[at]
            .rsplit('/')
            .next()
            .unwrap_or(&wanted[at])
            .to_owned();
        let staged = format!("{STAGED}{base}");
        let mut out = File::create(folder.join(&staged)).map_err(|error| error.to_string())?;
        io::copy(&mut (&mut entry).take(MAX_TOOL_BYTES), &mut out)
            .map_err(|error| error.to_string())?;
        out.flush().map_err(|error| error.to_string())?;
        found[at] = Some(staged);
    }
    if found.first().is_none_or(Option::is_none) {
        return Err("The download did not hold the program.".to_owned());
    }
    Ok(found.into_iter().flatten().collect())
}

fn make_executable(path: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if path.extension().is_none_or(|extension| extension != "txt") {
            fs::set_permissions(path, fs::Permissions::from_mode(0o755))
                .map_err(|error| error.to_string())?;
        }
    }
    let _ = path;
    Ok(())
}

/// Moves `fresh` over `target`; a program that runs can be renamed away
/// first on Windows.
fn replace(fresh: &Path, target: &Path) -> Result<(), String> {
    if target.exists() {
        let old = target.with_extension("old");
        let _ = fs::remove_file(&old);
        fs::rename(target, &old).map_err(|error| {
            format!("Could not set the old {} aside: {error}", target.display())
        })?;
        if let Err(error) = fs::rename(fresh, target) {
            let _ = fs::rename(&old, target);
            return Err(format!(
                "Could not put the new {} in place: {error}",
                target.display()
            ));
        }
        let _ = fs::remove_file(&old);
        Ok(())
    } else {
        fs::rename(fresh, target)
            .map_err(|error| format!("Could not put {} in place: {error}", target.display()))
    }
}

/// The app's own HTTP client, as map image downloads use it: the app's
/// name, no cookies, and the redirects a release download takes.
pub struct HttpFetch;

impl Fetch for HttpFetch {
    fn fetch_to(
        &self,
        url: &str,
        target: &Path,
        max: u64,
        progress: &mut dyn FnMut(u64, Option<u64>),
    ) -> Result<(), String> {
        let unreachable = |error: reqwest::Error| {
            format!(
                "The download could not be made: {}",
                crate::activity::clean(&error.to_string())
            )
        };
        tauri::async_runtime::block_on(async {
            let client = reqwest::Client::builder()
                .user_agent(crate::tiles::download::USER_AGENT)
                .redirect(reqwest::redirect::Policy::limited(10))
                .connect_timeout(std::time::Duration::from_secs(20))
                .build()
                .map_err(unreachable)?;
            let mut response = client.get(url).send().await.map_err(unreachable)?;
            if !response.status().is_success() {
                return Err(format!(
                    "The download was refused (HTTP {}).",
                    response.status().as_u16()
                ));
            }
            let total = response.content_length();
            if total.is_some_and(|total| total > max) {
                return Err("The download is larger than such a tool is.".to_owned());
            }
            let mut file = File::create(target).map_err(|error| error.to_string())?;
            let mut done = 0u64;
            while let Some(chunk) = response.chunk().await.map_err(unreachable)? {
                done += chunk.len() as u64;
                if done > max {
                    return Err("The download is larger than such a tool is.".to_owned());
                }
                file.write_all(&chunk).map_err(|error| error.to_string())?;
                progress(done, total);
            }
            file.flush().map_err(|error| error.to_string())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    use std::collections::HashMap;

    #[test]
    fn the_shipped_list_names_each_tool_with_its_licence_and_checksum_file() {
        let tools = tool_list();
        let ids: Vec<&str> = tools.iter().map(|tool| tool.id.as_str()).collect();
        assert_eq!(ids, ["yt-dlp", "ffmpeg", "deno"]);
        for tool in &tools {
            assert!(!tool.licence.is_empty());
            for build in tool.builds.values() {
                assert!(
                    build.url.starts_with("https://github.com/"),
                    "{}",
                    build.url
                );
                assert!(
                    build.sums.starts_with("https://github.com/"),
                    "{}",
                    build.sums
                );
            }
        }
        assert!(tools[0].needed && !tools[2].needed);
        assert!(tools
            .iter()
            .all(|tool| tool.builds.contains_key("windows-x86_64")));
        assert!(parse_tool_list(r#"{"format":"other","version":1,"tools":[]}"#).is_err());
    }

    #[test]
    fn reads_the_checksum_of_a_file_from_a_release_list() {
        let hash = "a".repeat(64);
        let other = "b".repeat(64);
        let list = format!("{other}  yt-dlp_linux\n{hash}  yt-dlp.exe\n{other} *yt-dlp_macos\n");
        assert_eq!(checksum_for(&list, "yt-dlp.exe"), Some(hash.clone()));
        assert_eq!(checksum_for(&list, "yt-dlp_x86.exe"), None);
        // A file for one file only, with other words around its hash.
        let one = format!(
            "Algorithm : SHA256\nHash      : {}\nPath      : deno.zip\n",
            hash.to_uppercase()
        );
        assert_eq!(
            checksum_for(&one, "deno-x86_64-pc-windows-msvc.zip"),
            Some(hash)
        );
    }

    // Only the tests that run a made-up program (Unix only) use these.
    #[cfg(unix)]
    struct Stand(HashMap<String, Vec<u8>>);

    #[cfg(unix)]
    impl Fetch for Stand {
        fn fetch_to(
            &self,
            url: &str,
            target: &Path,
            _max: u64,
            progress: &mut dyn FnMut(u64, Option<u64>),
        ) -> Result<(), String> {
            let bytes = self.0.get(url).ok_or("not there")?;
            fs::write(target, bytes).map_err(|error| error.to_string())?;
            progress(bytes.len() as u64, Some(bytes.len() as u64));
            Ok(())
        }
    }

    // Only the tests that run a made-up program (Unix only) use these.
    #[cfg(unix)]
    fn sha(bytes: &[u8]) -> String {
        Sha256::digest(bytes)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect()
    }

    // Only the tests that run a made-up program (Unix only) use these.
    #[cfg(unix)]
    fn spec(unpack: Vec<String>, asset: &str) -> ToolSpec {
        let mut builds = std::collections::BTreeMap::new();
        builds.insert(
            "test-computer".to_owned(),
            Build {
                url: "https://example.org/tool".to_owned(),
                sums: "https://example.org/sums".to_owned(),
                asset: asset.to_owned(),
                unpack,
            },
        );
        ToolSpec {
            id: "made-up".to_owned(),
            name: "Made-up tool".to_owned(),
            what: String::new(),
            licence: "MIT".to_owned(),
            licence_url: String::new(),
            home: String::new(),
            needed: true,
            program: "made-up".to_owned(),
            version_arg: "--version".to_owned(),
            builds,
        }
    }

    #[cfg(unix)]
    #[test]
    fn keeps_a_tool_only_when_its_checksum_matches() {
        let dir = std::env::temp_dir().join(format!("atlas-video-tools-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let program = b"#!/bin/sh\necho 2026.11.30-made-up\n".to_vec();
        let mut files = HashMap::new();
        files.insert("https://example.org/tool".to_owned(), program.clone());
        files.insert(
            "https://example.org/sums".to_owned(),
            format!("{}  made-up-file\n", sha(&program)).into_bytes(),
        );
        let stand = Stand(files.clone());
        let tool = spec(Vec::new(), "made-up-file");
        let mut seen = Vec::new();
        let version = get_tool(&stand, &dir, &tool, "test-computer", &mut |at| {
            seen.push(at)
        })
        .unwrap();
        assert_eq!(version, "2026.11.30-made-up");
        assert!(!seen.is_empty());
        let found = find(&dir, &tool, false);
        assert_eq!(
            (found.from.as_str(), found.version.as_str()),
            ("tools", "2026.11.30-made-up")
        );
        // A download whose checksum differs is not kept, and the copy before stays.
        files.insert(
            "https://example.org/tool".to_owned(),
            b"#!/bin/sh\necho other\n".to_vec(),
        );
        let refused = get_tool(&Stand(files), &dir, &tool, "test-computer", &mut |_| {});
        assert!(refused.unwrap_err().contains("checksum differs"));
        assert_eq!(find(&dir, &tool, false).version, "2026.11.30-made-up");
        // Nothing for another computer.
        assert!(get_tool(&stand, &dir, &tool, "other-computer", &mut |_| {}).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn unpacks_a_tool_from_a_zip() {
        let dir = std::env::temp_dir().join(format!("atlas-video-zip-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mut zipped = io::Cursor::new(Vec::new());
        {
            let mut writer = zip::ZipWriter::new(&mut zipped);
            let options = zip::write::SimpleFileOptions::default();
            writer.start_file("build/bin/made-up", options).unwrap();
            writer.write_all(b"#!/bin/sh\necho 7.1-made-up\n").unwrap();
            writer.start_file("build/LICENSE.txt", options).unwrap();
            writer.write_all(b"made-up licence").unwrap();
            writer.finish().unwrap();
        }
        let bytes = zipped.into_inner();
        let mut files = HashMap::new();
        files.insert("https://example.org/tool".to_owned(), bytes.clone());
        files.insert(
            "https://example.org/sums".to_owned(),
            format!("{}  made-up.zip\n", sha(&bytes)).into_bytes(),
        );
        let tool = spec(
            vec!["bin/made-up".to_owned(), "LICENSE.txt".to_owned()],
            "made-up.zip",
        );
        let version = get_tool(&Stand(files), &dir, &tool, "test-computer", &mut |_| {}).unwrap();
        assert_eq!(version, "7.1-made-up");
        assert!(dir.join("made-up").join("LICENSE.txt").is_file());
        let _ = fs::remove_dir_all(&dir);
    }
}
