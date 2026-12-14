//! "Save a problem report…": one ZIP file the person saves where they
//! choose, to send with a question about something that went wrong. It is
//! made on this computer from what the app knows; nothing is sent anywhere
//! and nothing is asked of the network.
//!
//! The file holds (see [`make`]):
//!
//! - [`README_FILE`]: what is in it, in plain words.
//! - [`REPORT_FILE`]: the app's name and version, the system, the web
//!   view's version, the screen it was saved from, and for an import its
//!   game, site and rules file.
//! - [`LOG_FILE`]: the last part of the activity log (at most
//!   [`MAX_LOG_LINES`] lines and [`MAX_LOG_BYTES`]).
//! - [`ERRORS_FILE`]: the errors the web app met lately (a screen that
//!   stopped working, an error nothing caught), with the screen of each.
//! - For an import, in an app with downloads only: the rules file in use
//!   (its text, under `import/rules/`), its entry of the job list
//!   (`import/job.json`), the import's state files (its manifest, the list
//!   of the pages it keeps, the list of its style sheets, its download
//!   records) under `import/state/`, and the report of its offline copy
//!   when it keeps one (`import/offline-report.zip`, see `offline::report`).
//!
//! Left out on purpose: the person's home folder in every text (replaced by
//! `~`, or `%USERPROFILE%` on Windows), found marks, the person's own notes,
//! pages, lists, routes and pictures, page data and pictures of the game,
//! and anything else of theirs.

use std::{
    fs,
    io::{Cursor, Write},
    path::Path,
};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

/// The report's `format` and version, in [`REPORT_FILE`].
pub const FORMAT: &str = "atlas-problem-report";
pub const VERSION: u32 = 1;
pub const README_FILE: &str = "README.txt";
pub const REPORT_FILE: &str = "report.json";
pub const LOG_FILE: &str = "activity.log";
pub const ERRORS_FILE: &str = "errors.json";
/// The last lines of the activity log a report holds at most.
pub const MAX_LOG_LINES: usize = 2_000;
/// And their bytes at most.
pub const MAX_LOG_BYTES: u64 = 2 << 20;
/// Errors of the web app a report lists at most (the last).
pub const MAX_ERRORS: usize = 100;
/// A state file of an import is taken up to this size.
const MAX_STATE_BYTES: u64 = 8 << 20;
/// A rules file's text, at most.
const MAX_RULES_BYTES: usize = 256 << 10;
/// The job list entry, as JSON text, at most.
const MAX_JOB_BYTES: usize = 256 << 10;
const MAX_TEXT_CHARS: usize = 300;
const MAX_MESSAGE_CHARS: usize = 2_000;
/// Download records (`offline-tiles/<layer>.json`) taken at most.
const MAX_STATUS_FILES: usize = 50;

/// One error of the web app, as it keeps them.
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebError {
    #[serde(default)]
    pub at: String,
    #[serde(default)]
    pub screen: String,
    #[serde(default)]
    pub message: String,
}

/// The site's rules file in use for an import: its name, whether it is
/// the person's own or shipped, its key and minor version, and its text.
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProblemRules {
    pub name: String,
    #[serde(default)]
    pub own: bool,
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub minor: Option<u32>,
    #[serde(default)]
    pub comes_with: Option<String>,
    #[serde(default)]
    pub text: String,
}

/// What the web app knows of an import, for a report saved from its page.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportAsk {
    pub pack_id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub address: String,
    #[serde(default)]
    pub rules: Option<ProblemRules>,
    /// Its entry of the job list, as the web app keeps it.
    #[serde(default)]
    pub job: Option<Value>,
    /// What the report of its offline copy needs, when it keeps one.
    #[cfg(feature = "downloads")]
    #[serde(default)]
    pub offline: Option<crate::offline::report::ReportAsk>,
}

/// What the web app gives for a report.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProblemAsk {
    /// The screen it was saved from.
    #[serde(default)]
    pub screen: String,
    /// What the web view says it is (its user agent), when the shell cannot tell.
    #[serde(default)]
    pub web_view: String,
    #[serde(default)]
    pub errors: Vec<WebError>,
    #[serde(default)]
    pub import: Option<ImportAsk>,
}

/// What a report came to, for the person.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedProblemReport {
    pub name: String,
    /// The files in it.
    pub files: Vec<String>,
    pub bytes: u64,
}

/// The app and the system it runs on.
#[derive(Clone, Debug, Default)]
pub struct AppFacts {
    pub name: String,
    pub version: String,
    pub os: String,
    pub arch: String,
    pub web_view: Option<String>,
}

/// Text cut to `most` characters.
fn cut(text: &str, most: usize) -> String {
    text.chars().take(most).collect()
}

/// Replaces the person's home folder in text, in both kinds of slash.
pub struct HomeOut {
    homes: Vec<String>,
    stand_in: &'static str,
}

impl HomeOut {
    /// For the home folder `home` (none: nothing is replaced), as `~` or,
    /// for a Windows home, `%USERPROFILE%`.
    pub fn new(home: Option<&str>) -> Self {
        let Some(home) = home
            .map(|home| home.trim_end_matches(['/', '\\']))
            .filter(|home| home.len() > 3)
        else {
            return Self {
                homes: Vec::new(),
                stand_in: "~",
            };
        };
        let windows = home.contains('\\') || home.as_bytes().get(1) == Some(&b':');
        let mut homes = vec![
            home.to_owned(),
            home.replace('\\', "/"),
            home.replace('/', "\\"),
            // As JSON writes a Windows path.
            home.replace('\\', "\\\\"),
        ];
        homes.sort();
        homes.dedup();
        // The longest first, so a shorter spelling never cuts into a longer one.
        homes.sort_by_key(|one| std::cmp::Reverse(one.len()));
        Self {
            homes,
            stand_in: if windows { "%USERPROFILE%" } else { "~" },
        }
    }

    /// The home folder of this computer.
    pub fn of_this_computer() -> Self {
        let home = std::env::var("USERPROFILE")
            .or_else(|_| std::env::var("HOME"))
            .ok();
        Self::new(home.as_deref())
    }

    pub fn apply(&self, text: &str) -> String {
        let mut out = text.to_owned();
        for home in &self.homes {
            if out.contains(home.as_str()) {
                out = out.replace(home.as_str(), self.stand_in);
            }
        }
        out
    }
}

/// What the person reads first.
fn readme(facts: &AppFacts, files: &[String], import: Option<&str>) -> String {
    let mut text = format!(
        "Problem report of {} {}\r\n\r\n\
This file was made by \"Save a problem report\" on your computer. Nothing was sent anywhere.\r\n\
Send it to whoever helps you with the problem.\r\n\r\n\
What is in it:\r\n",
        facts.name, facts.version
    );
    let says = |file: &str| -> &'static str {
        match file {
            README_FILE => "this text",
            REPORT_FILE => "the app and its version, the system, the web view's version, and the screen it was saved from",
            LOG_FILE => "the last part of the activity log",
            ERRORS_FILE => "errors the app met lately, with the screen of each",
            "import/job.json" => "the entry of the job list",
            "import/offline-report.zip" => "the report of the game's offline copy of its site",
            _ if file.starts_with("import/rules/") => "the site's rules file in use",
            _ if file.starts_with("import/state/") => "a file the import keeps about itself",
            _ => "",
        }
    };
    for file in files {
        let what = says(file);
        if what.is_empty() {
            text.push_str(&format!("- {file}\r\n"));
        } else {
            text.push_str(&format!("- {file}: {what}\r\n"));
        }
    }
    if let Some(title) = import {
        text.push_str(&format!("\r\nThe import is {title}.\r\n"));
    }
    text.push_str(
        "\r\nWhat is left out: your home folder in every path (shown as ~ or %USERPROFILE%), \
what you marked as found, your own notes, pages, lists, routes and pictures, and the \
pages and pictures of your games.\r\n",
    );
    text
}

/// The state files of an import in `pack` that go in a report: name in
/// the report and path, each at most [`MAX_STATE_BYTES`].
fn state_files(pack: &Path) -> Vec<(String, std::path::PathBuf)> {
    let mut out = Vec::new();
    let mut add = |name: String, path: std::path::PathBuf| {
        if fs::symlink_metadata(&path)
            .is_ok_and(|meta| meta.is_file() && meta.len() <= MAX_STATE_BYTES)
        {
            out.push((name, path));
        }
    };
    add(
        "import/state/manifest.json".to_owned(),
        pack.join(crate::manifest::MANIFEST_FILE),
    );
    add(
        "import/state/import-index.json".to_owned(),
        pack.join(crate::packs::IMPORT_DIR).join("index.json"),
    );
    add(
        "import/state/styles-index.json".to_owned(),
        pack.join(crate::packs::IMPORT_DIR)
            .join(crate::styles::STYLES_DIR)
            .join("index.json"),
    );
    add(
        format!("import/state/{}", crate::library::JOB_FILE),
        pack.join(crate::library::META_DIR)
            .join(crate::library::JOB_FILE),
    );
    let status = pack.join(crate::tiles::status::STATUS_DIR);
    if let Ok(entries) = fs::read_dir(&status) {
        let mut names: Vec<String> = entries
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| {
                name.ends_with(".json")
                    && !name.starts_with('.')
                    && name
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
            })
            .collect();
        names.sort();
        for name in names.into_iter().take(MAX_STATUS_FILES) {
            add(
                format!("import/state/offline-tiles/{name}"),
                status.join(&name),
            );
        }
    }
    out
}

/// A rules file's name, made safe for a name in the report.
fn rules_name(name: &str) -> String {
    let safe: String = cut(name, 80)
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let safe = safe.trim_matches('.').to_owned();
    let safe = if safe.is_empty() {
        "rules".to_owned()
    } else {
        safe
    };
    if safe.to_ascii_lowercase().ends_with(".json") {
        safe
    } else {
        format!("{safe}.json")
    }
}

/// The parts of an import that go in a report, made by the caller: its
/// pack folder, and the report of its offline copy when there is one.
pub struct ImportParts<'a> {
    pub pack: Option<&'a Path>,
    pub offline_report: Option<Vec<u8>>,
}

/// Makes a report in memory: the ZIP file's bytes and the names of its
/// files. `log` is the activity log's last lines, `import` what an import
/// adds (in an app with downloads), `made_at` the time.
pub fn make(
    facts: &AppFacts,
    ask: &ProblemAsk,
    log: &[String],
    import: Option<ImportParts<'_>>,
    home: &HomeOut,
    made_at: &str,
) -> Result<(Vec<u8>, Vec<String>), String> {
    let options = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .unix_permissions(0o644);
    let mut entries: Vec<(String, Vec<u8>)> = Vec::new();

    // The activity log: the last lines, at most so many bytes.
    let mut used = 0u64;
    let mut kept: Vec<String> = Vec::new();
    for line in log.iter().rev().take(MAX_LOG_LINES) {
        let line = home.apply(line);
        used += line.len() as u64 + 1;
        if used > MAX_LOG_BYTES {
            break;
        }
        kept.push(line);
    }
    kept.reverse();
    let mut log_text = kept.join("\n");
    if !log_text.is_empty() {
        log_text.push('\n');
    }
    entries.push((LOG_FILE.to_owned(), log_text.into_bytes()));

    // The errors the web app met lately.
    let errors: Vec<Value> = ask
        .errors
        .iter()
        .rev()
        .take(MAX_ERRORS)
        .rev()
        .map(|error| {
            json!({
                "at": cut(&error.at, 40),
                "screen": cut(&home.apply(&error.screen), MAX_TEXT_CHARS),
                "message": cut(&home.apply(&error.message), MAX_MESSAGE_CHARS),
            })
        })
        .collect();
    entries.push((
        ERRORS_FILE.to_owned(),
        serde_json::to_vec_pretty(&errors).map_err(|error| error.to_string())?,
    ));

    // An import's parts.
    let mut import_json = Value::Null;
    let import_ask = ask.import.as_ref().filter(|_| import.is_some());
    if let (Some(asked), Some(parts)) = (import_ask, import) {
        let rules = asked
            .rules
            .as_ref()
            .filter(|rules| rules.text.len() <= MAX_RULES_BYTES);
        let rules_entry = rules.map(|rules| format!("import/rules/{}", rules_name(&rules.name)));
        if let (Some(rules), Some(name)) = (rules, &rules_entry) {
            entries.push((name.clone(), home.apply(&rules.text).into_bytes()));
        }
        if let Some(job) = &asked.job {
            let text = serde_json::to_string_pretty(job).map_err(|error| error.to_string())?;
            if text.len() <= MAX_JOB_BYTES {
                entries.push(("import/job.json".to_owned(), home.apply(&text).into_bytes()));
            }
        }
        if let Some(pack) = parts.pack {
            for (name, path) in state_files(pack) {
                if let Ok(bytes) = fs::read(&path) {
                    let text = String::from_utf8_lossy(&bytes);
                    entries.push((name, home.apply(&text).into_bytes()));
                }
            }
        }
        if let Some(zip) = parts.offline_report {
            entries.push(("import/offline-report.zip".to_owned(), zip));
        }
        import_json = json!({
            "game": cut(&asked.pack_id, MAX_TEXT_CHARS),
            "title": cut(&asked.title, MAX_TEXT_CHARS),
            "address": cut(&asked.address, 2048),
            "rules": rules.map(|rules| json!({
                "file": cut(&rules.name, MAX_TEXT_CHARS),
                "from": if rules.own { "yours" } else { "shipped" },
                "key": cut(&rules.key, MAX_TEXT_CHARS),
                "minor": rules.minor,
                "comesWith": rules.comes_with.as_deref().map(|one| cut(one, MAX_TEXT_CHARS)),
                "inReport": rules_entry,
            })),
        });
    }

    let mut files: Vec<String> = vec![README_FILE.to_owned(), REPORT_FILE.to_owned()];
    files.extend(entries.iter().map(|(name, _)| name.clone()));
    let report = json!({
        "format": FORMAT,
        "version": VERSION,
        "madeAt": made_at,
        "app": { "name": facts.name, "version": facts.version },
        "system": { "os": facts.os, "arch": facts.arch },
        "webView": facts.web_view.clone().map(|one| cut(&one, MAX_TEXT_CHARS))
            .or_else(|| (!ask.web_view.trim().is_empty()).then(|| cut(ask.web_view.trim(), MAX_TEXT_CHARS))),
        "screen": cut(&home.apply(&ask.screen), MAX_TEXT_CHARS),
        "errors": errors.len(),
        "logLines": kept.len(),
        "import": import_json,
        "files": files,
    });
    let import_title = ask
        .import
        .as_ref()
        .filter(|_| !import_json.is_null())
        .map(|asked| {
            if asked.title.is_empty() {
                asked.pack_id.clone()
            } else {
                format!("{} ({})", cut(&asked.title, MAX_TEXT_CHARS), asked.pack_id)
            }
        });

    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let mut add = |name: &str, bytes: &[u8]| {
        zip.start_file(name, options)
            .and_then(|()| zip.write_all(bytes).map_err(Into::into))
            .map_err(|error| format!("Could not make the report: {error}"))
    };
    add(
        README_FILE,
        readme(facts, &files, import_title.as_deref()).as_bytes(),
    )?;
    add(
        REPORT_FILE,
        &serde_json::to_vec_pretty(&report).map_err(|error| error.to_string())?,
    )?;
    for (name, bytes) in &entries {
        add(name, bytes)?;
    }
    let bytes = zip
        .finish()
        .map_err(|error| format!("Could not make the report: {error}"))?
        .into_inner();
    Ok((bytes, files))
}

/// Writes a report to `path` through a `.part` file, so a half report is
/// never left under its name.
pub fn save(path: &Path, bytes: &[u8]) -> Result<(), String> {
    crate::manifest::write_atomic(path, bytes).map_err(|error| {
        format!(
            "Could not save {}: {error}",
            path.file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default()
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tiles::store::tests::TempDir;
    use std::io::Read;

    fn facts() -> AppFacts {
        AppFacts {
            name: "Atlas Importer".to_owned(),
            version: "0.45.0".to_owned(),
            os: "windows".to_owned(),
            arch: "x86_64".to_owned(),
            web_view: Some("131.0.2903.70".to_owned()),
        }
    }

    fn unzip(bytes: &[u8]) -> std::collections::BTreeMap<String, Vec<u8>> {
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        let mut out = std::collections::BTreeMap::new();
        for n in 0..archive.len() {
            let mut file = archive.by_index(n).unwrap();
            let mut body = Vec::new();
            file.read_to_end(&mut body).unwrap();
            out.insert(file.name().unwrap().into_owned(), body);
        }
        out
    }

    #[test]
    fn the_home_folder_never_goes_in() {
        let windows = HomeOut::new(Some(r"C:\Users\Robin"));
        assert_eq!(
            windows.apply(r"Saved C:\Users\Robin\AppData\Local\Atlas\Maps\lq and C:/Users/Robin/x"),
            r"Saved %USERPROFILE%\AppData\Local\Atlas\Maps\lq and %USERPROFILE%/x"
        );
        assert_eq!(
            windows.apply(r#"{"path":"C:\\Users\\Robin\\Maps"}"#),
            r#"{"path":"%USERPROFILE%\\Maps"}"#
        );
        let unix = HomeOut::new(Some("/home/robin/"));
        assert_eq!(
            unix.apply("/home/robin/.local/share/Atlas"),
            "~/.local/share/Atlas"
        );
        // No home, or one too short to be one: nothing changes.
        assert_eq!(HomeOut::new(None).apply("/home/robin"), "/home/robin");
        assert_eq!(HomeOut::new(Some("/")).apply("/home"), "/home");
    }

    #[test]
    fn an_app_report_holds_the_log_and_errors_and_says_what_it_is() {
        let home = HomeOut::new(Some("/home/robin"));
        let log: Vec<String> = (0..2_500)
            .map(|n| format!("2026-12-13T10:00:00.000Z [Atlas 0.45.0] app info: line {n} in /home/robin/Maps"))
            .collect();
        let ask = ProblemAsk {
            screen: "Settings".to_owned(),
            web_view: String::new(),
            errors: vec![WebError {
                at: "2026-12-13T10:00:01.000Z".to_owned(),
                screen: "Map".to_owned(),
                message: "x is undefined at /home/robin/thing".to_owned(),
            }],
            import: None,
        };
        let (bytes, files) = make(
            &facts(),
            &ask,
            &log,
            None,
            &home,
            "2026-12-13T10:00:02.000Z",
        )
        .unwrap();
        assert_eq!(files, vec![README_FILE, REPORT_FILE, LOG_FILE, ERRORS_FILE]);
        let unzipped = unzip(&bytes);
        let text = String::from_utf8(unzipped[LOG_FILE].clone()).unwrap();
        assert_eq!(text.lines().count(), MAX_LOG_LINES);
        assert!(text
            .lines()
            .last()
            .unwrap()
            .ends_with("line 2499 in ~/Maps"));
        assert!(!text.contains("/home/robin"));
        let errors: Value = serde_json::from_slice(&unzipped[ERRORS_FILE]).unwrap();
        assert_eq!(errors[0]["screen"], "Map");
        assert_eq!(errors[0]["message"], "x is undefined at ~/thing");
        let report: Value = serde_json::from_slice(&unzipped[REPORT_FILE]).unwrap();
        assert_eq!(report["format"], FORMAT);
        assert_eq!(report["app"]["version"], "0.45.0");
        assert_eq!(report["system"]["os"], "windows");
        assert_eq!(report["webView"], "131.0.2903.70");
        assert_eq!(report["screen"], "Settings");
        assert!(report["import"].is_null());
        let readme = String::from_utf8(unzipped[README_FILE].clone()).unwrap();
        assert!(readme.contains("Nothing was sent anywhere"));
        assert!(readme.contains("- activity.log: the last part of the activity log"));
        // An import asked for in an app without its parts adds nothing.
        let mut asked = ask.clone();
        asked.import = Some(ImportAsk {
            pack_id: "lantern-quest".to_owned(),
            ..ImportAsk::default()
        });
        let (_, files) = make(&facts(), &asked, &[], None, &home, "now").unwrap();
        assert_eq!(files.len(), 4);
    }

    #[test]
    fn a_long_log_is_cut_to_its_size() {
        let home = HomeOut::new(None);
        let line = "x".repeat(4_000);
        let log: Vec<String> = (0..1_000).map(|_| line.clone()).collect();
        let (bytes, _) = make(&facts(), &ProblemAsk::default(), &log, None, &home, "now").unwrap();
        let text = unzip(&bytes)[LOG_FILE].clone();
        assert!(text.len() as u64 <= MAX_LOG_BYTES);
        assert!(text.len() as u64 > MAX_LOG_BYTES - 8_000);
    }

    #[test]
    fn an_import_report_holds_its_rules_job_and_state_files_only() {
        let dir = TempDir::new("problem-report-import");
        let pack = dir.0.join("lantern-quest");
        fs::create_dir_all(pack.join("import/styles")).unwrap();
        fs::create_dir_all(pack.join(".atlas")).unwrap();
        fs::create_dir_all(pack.join("offline-tiles")).unwrap();
        fs::write(pack.join("manifest.json"), r#"{"gameId":"lantern-quest"}"#).unwrap();
        fs::write(
            pack.join("import/index.json"),
            r#"{"format":"atlas-import"}"#,
        )
        .unwrap();
        fs::write(pack.join("import/page-1.json"), r#"{"page":"data"}"#).unwrap();
        fs::write(
            pack.join("import/styles/index.json"),
            r#"{"format":"atlas-styles"}"#,
        )
        .unwrap();
        fs::write(
            pack.join(".atlas/download-job.json"),
            r#"{"state":"stopped"}"#,
        )
        .unwrap();
        fs::write(pack.join("offline-tiles/world.json"), "{}").unwrap();
        fs::write(pack.join("locations.json"), "[]").unwrap();
        // The person's own things beside the game: never read.
        fs::write(dir.0.join("lantern-quest.my-notes.json"), "{}").unwrap();
        let ask = ProblemAsk {
            screen: "Import page".to_owned(),
            import: Some(ImportAsk {
                pack_id: "lantern-quest".to_owned(),
                title: "Lantern Quest".to_owned(),
                address: "https://wiki.example.org/wiki/Lantern_Quest".to_owned(),
                rules: Some(ProblemRules {
                    name: "wiki.example.org.atlas-site.json".to_owned(),
                    own: true,
                    key: "wiki-example".to_owned(),
                    minor: Some(3),
                    comes_with: None,
                    text: r#"{"format":"atlas-site-rules"}"#.to_owned(),
                }),
                job: Some(
                    json!({ "id": "job-1", "name": "Lantern Quest", "folder": "/home/robin/Maps" }),
                ),
                #[cfg(feature = "downloads")]
                offline: None,
            }),
            ..ProblemAsk::default()
        };
        let parts = ImportParts {
            pack: Some(&pack),
            offline_report: Some(b"PK-made-up".to_vec()),
        };
        let home = HomeOut::new(Some("/home/robin"));
        let (bytes, files) = make(&facts(), &ask, &[], Some(parts), &home, "now").unwrap();
        let unzipped = unzip(&bytes);
        let names: Vec<&str> = unzipped.keys().map(String::as_str).collect();
        assert_eq!(
            names,
            vec![
                ERRORS_FILE,
                README_FILE,
                LOG_FILE,
                "import/job.json",
                "import/offline-report.zip",
                "import/rules/wiki.example.org.atlas-site.json",
                "import/state/download-job.json",
                "import/state/import-index.json",
                "import/state/manifest.json",
                "import/state/offline-tiles/world.json",
                "import/state/styles-index.json",
                REPORT_FILE,
            ]
            .into_iter()
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .collect::<Vec<_>>()
        );
        assert_eq!(files.len(), names.len());
        let job = String::from_utf8(unzipped["import/job.json"].clone()).unwrap();
        assert!(job.contains("\"~/Maps\""));
        let report: Value = serde_json::from_slice(&unzipped[REPORT_FILE]).unwrap();
        assert_eq!(report["import"]["rules"]["from"], "yours");
        assert_eq!(report["import"]["rules"]["minor"], 3);
        assert_eq!(report["import"]["game"], "lantern-quest");
        let readme = String::from_utf8(unzipped[README_FILE].clone()).unwrap();
        assert!(readme.contains("The import is Lantern Quest (lantern-quest)."));
    }
}
