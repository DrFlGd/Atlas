//! Keeping an offline copy of a site (the app with downloads only): the
//! answers a page read in the import window got from the hosts its site's
//! rules file names (`offline`, see `siteRules.ts` in `@atlas/importer-api`),
//! held for the window until the page is kept in a game, then written into
//! that game's folder (`import/offline/`, see `store.rs`).
//!
//! Nothing here asks a server for anything or changes what the window
//! loads: the shell only watches the answers the page's own requests got
//! (WebView2's `WebResourceResponseReceived`, on Windows only) and keeps
//! those of `GET` requests answered 200 by a host of the copy: the address,
//! the type and the body. No cookie, no `Set-Cookie`, no other header and
//! nothing of the request is kept. On other systems nothing is watched and
//! the reading log says so.
//!
//! A window holds at most [`MAX_HELD_BYTES`] of answers; the copy of one
//! game at most [`store::MAX_STORE_BYTES`] and [`store::MAX_ANSWERS`]
//! addresses, one answer at most [`store::MAX_ANSWER_BYTES`]. A body is
//! written once, under a name made from its hash, through a `.part` file
//! and a rename, under the game folder's lock.

use std::{
    collections::{HashMap, HashSet},
    fs,
    path::Path,
    sync::{Arc, Mutex, PoisonError},
};

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::Url;

use super::store::{
    self, clean_type, hide_ok, host_matches, is_host_name, is_host_or_pattern, standard_url, Saved,
    BODIES_DIR, INDEX_FILE, MAX_ANSWERS, MAX_ANSWER_BYTES, MAX_HIDE, MAX_HOSTS, MAX_STORE_BYTES,
};
use crate::{library::PackLock, manifest::write_atomic};

/// Answers one window holds at most until they are kept in a game.
pub const MAX_HELD_BYTES: usize = 256 << 20;

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// One answer the page got.
#[derive(Clone, Debug)]
pub struct Captured {
    pub url: String,
    pub content_type: String,
    pub body: Vec<u8>,
}

/// What one import window holds for an offline copy.
#[derive(Debug, Default)]
pub struct Capture {
    /// The hosts whose answers are kept: host names, and `*.` and a
    /// domain for every host under it (see [`store::is_host_or_pattern`]).
    pub hosts: Vec<String>,
    /// The selectors the copy's window hides.
    pub hide: Vec<String>,
    answers: Vec<Captured>,
    held: usize,
    /// Answers left out for their size or for the window's limit.
    pub left_out: usize,
}

impl Capture {
    /// A capture for the hosts and selectors the web app gives, each checked.
    pub fn new(hosts: &[String], hide: &[String]) -> Self {
        let mut kept_hosts: Vec<String> = Vec::new();
        for host in hosts {
            if kept_hosts.len() < MAX_HOSTS
                && is_host_or_pattern(host)
                && !kept_hosts.contains(host)
            {
                kept_hosts.push(host.clone());
            }
        }
        Capture {
            hosts: kept_hosts,
            hide: hide
                .iter()
                .filter(|one| hide_ok(one))
                .take(MAX_HIDE)
                .cloned()
                .collect(),
            ..Capture::default()
        }
    }

    /// The address to keep the answer under, if an answer to a request of
    /// `method` for `url` with `status` is one to keep: `GET`, 200, `https`
    /// on one of the hosts, or under one named `*.` and a domain.
    pub fn worth_keeping(&self, method: &str, status: i32, url: &str) -> Option<Url> {
        if !method.eq_ignore_ascii_case("GET") || status != 200 {
            return None;
        }
        let url = standard_url(url)?;
        url.host_str()
            .is_some_and(|host| self.hosts.iter().any(|one| host_matches(one, host)))
            .then_some(url)
    }

    /// Holds an answer, in place of one held for the same address. Left out
    /// when it is too large, or the window holds as much as it may.
    pub fn add(&mut self, url: &Url, content_type: &str, body: Vec<u8>) {
        if body.len() > MAX_ANSWER_BYTES {
            self.left_out += 1;
            return;
        }
        let url = url.to_string();
        if let Some(at) = self.answers.iter().position(|one| one.url == url) {
            let old = self.answers.remove(at);
            self.held -= old.body.len();
        }
        if self.held + body.len() > MAX_HELD_BYTES {
            self.left_out += 1;
            return;
        }
        self.held += body.len();
        self.answers.push(Captured {
            url,
            content_type: clean_type(content_type),
            body,
        });
    }

    /// The answers held, which the window holds no more.
    pub fn take(&mut self) -> Vec<Captured> {
        self.held = 0;
        std::mem::take(&mut self.answers)
    }

    #[cfg(test)]
    fn held(&self) -> usize {
        self.answers.len()
    }
}

/// The captures of the import windows, by slot (0 for the import window).
#[derive(Clone, Default)]
pub struct Captures(Arc<Mutex<HashMap<u32, Arc<Mutex<Capture>>>>>);

impl Captures {
    /// A new capture for the window of `slot`, in place of the one before.
    pub fn start(&self, slot: u32, capture: Capture) -> Arc<Mutex<Capture>> {
        let capture = Arc::new(Mutex::new(capture));
        lock(&self.0).insert(slot, Arc::clone(&capture));
        capture
    }

    /// The window of `slot` keeps no copy now.
    pub fn stop(&self, slot: u32) {
        lock(&self.0).remove(&slot);
    }

    /// The capture of the window of `slot`, if it keeps a copy.
    pub fn of(&self, slot: u32) -> Option<Arc<Mutex<Capture>>> {
        lock(&self.0).get(&slot).cloned()
    }
}

/// What keeping answers in a game came to.
#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Kept {
    /// Answers written (new, or changed).
    pub written: usize,
    /// Answers left out for the copy's limits.
    pub left_out: usize,
    /// Addresses the copy holds now.
    pub answers: usize,
    /// The bytes of its bodies now.
    pub bytes: u64,
}

impl Kept {
    /// The line for the activity log.
    pub fn line(&self, game: &str) -> String {
        let left = if self.left_out > 0 {
            format!(
                "; {} left out for the copy's limits",
                plural(self.left_out, "answer")
            )
        } else {
            String::new()
        };
        format!(
            "Kept {} of the offline copy of {game}{left}. It holds {} ({} MB).",
            plural(self.written, "answer"),
            plural(self.answers, "address"),
            self.bytes.div_ceil(1 << 20)
        )
    }
}

pub(crate) fn plural(count: usize, word: &str) -> String {
    if count == 1 {
        format!("1 {word}")
    } else if word.ends_with("ss") {
        format!("{count} {word}es")
    } else {
        format!("{count} {word}s")
    }
}

/// The name of a body's file: its SHA-256 in hexadecimal.
fn body_name(body: &[u8]) -> String {
    Sha256::digest(body)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// Writes the answers held into the copy of the game in `pack`, under the
/// folder's lock: each body once, each address in place of what it held,
/// within the copy's limits; the hosts and the selectors to hide added.
/// A host `hosts` names as `*.` and a domain is not written in the copy's
/// list of hosts: each host under it an answer is kept from is, so that the
/// list holds host names only, as every app reads it. Bodies no address
/// names any more are removed.
pub fn keep(
    pack: &Path,
    answers: Vec<Captured>,
    hosts: &[String],
    hide: &[String],
) -> Result<Kept, String> {
    // The window holds these answers no more: wait a while for a picture
    // download or a pack being written rather than lose them.
    let _lock = PackLock::acquire_waiting(pack, std::time::Duration::from_secs(30))
        .map_err(|error| format!("{error} The offline copy of these pages is not kept."))?;
    keep_locked(pack, answers, hosts, hide)
}

/// [`keep`], for a caller that holds the game folder's lock.
pub fn keep_locked(
    pack: &Path,
    answers: Vec<Captured>,
    hosts: &[String],
    hide: &[String],
) -> Result<Kept, String> {
    let dir = store::store_dir(pack);
    let bodies = dir.join(BODIES_DIR);
    fs::create_dir_all(&bodies)
        .map_err(|error| format!("Cannot write the offline copy: {error}"))?;
    let mut index = match store::read_index(pack) {
        Some(index) => index,
        // A list that is there but cannot be read (a newer app's, say) is
        // not replaced by an empty one: that would throw away every body.
        None if fs::symlink_metadata(dir.join(INDEX_FILE)).is_ok() => {
            return Err(
                "Its list of addresses could not be read, so the copy is left as it was."
                    .to_owned(),
            );
        }
        None => store::Index::default(),
    };
    for host in hosts {
        if index.hosts.len() < MAX_HOSTS && is_host_name(host) && !index.hosts.contains(host) {
            index.hosts.push(host.clone());
        }
    }
    if !hide.is_empty() {
        index.hide = hide
            .iter()
            .filter(|one| hide_ok(one))
            .take(MAX_HIDE)
            .cloned()
            .collect();
    }
    let mut sizes: HashMap<String, u64> = index
        .answers
        .iter()
        .map(|saved| (saved.body.clone(), saved.bytes))
        .collect();
    let mut total: u64 = sizes.values().sum();
    let mut kept = Kept::default();
    for answer in answers {
        let Some(url) = standard_url(&answer.url) else {
            continue;
        };
        let Some(host) = url.host_str().map(str::to_owned) else {
            continue;
        };
        // A host under one named `*.` and a domain, not listed yet.
        let new_host = !index.hosts.contains(&host);
        if new_host {
            if !is_host_name(&host) || !hosts.iter().any(|one| host_matches(one, &host)) {
                continue;
            }
            if index.hosts.len() >= MAX_HOSTS {
                kept.left_out += 1;
                continue;
            }
        }
        let name = body_name(&answer.body);
        let bytes = answer.body.len() as u64;
        let at = index
            .answers
            .iter()
            .position(|saved| saved.url == url.as_str());
        if at.is_some_and(|n| index.answers[n].body == name) {
            continue;
        }
        let new_body = !sizes.contains_key(&name);
        if answer.body.len() > MAX_ANSWER_BYTES
            || (new_body && total + bytes > MAX_STORE_BYTES)
            || (at.is_none() && index.answers.len() >= MAX_ANSWERS)
        {
            kept.left_out += 1;
            continue;
        }
        if new_body {
            let path = bodies.join(&name);
            if !fs::symlink_metadata(&path).is_ok_and(|meta| meta.is_file()) {
                write_atomic(&path, &answer.body)
                    .map_err(|error| format!("Cannot write the offline copy: {error}"))?;
            }
            sizes.insert(name.clone(), bytes);
            total += bytes;
        }
        let saved = Saved {
            url: url.to_string(),
            content_type: clean_type(&answer.content_type),
            body: name,
            bytes,
        };
        match at {
            Some(n) => index.answers[n] = saved,
            None => index.answers.push(saved),
        }
        if new_host {
            index.hosts.push(host);
        }
        kept.written += 1;
    }
    let named: HashSet<&str> = index
        .answers
        .iter()
        .map(|saved| saved.body.as_str())
        .collect();
    if let Ok(entries) = fs::read_dir(&bodies) {
        for entry in entries.flatten() {
            let file = entry.file_name().to_string_lossy().into_owned();
            if store::is_body_name(&file) && !named.contains(file.as_str()) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    let text = serde_json::to_vec(&index)
        .map_err(|error| format!("Cannot write the offline copy: {error}"))?;
    // A list longer than the copy reads back would be read as none at all.
    if text.len() as u64 > store::MAX_INDEX_BYTES {
        return Err(
            "Its list of addresses would be too long, so these pages are not added to it."
                .to_owned(),
        );
    }
    write_atomic(&dir.join(INDEX_FILE), &text)
        .map_err(|error| format!("Cannot write the offline copy: {error}"))?;
    kept.answers = index.answers.len();
    kept.bytes = index
        .answers
        .iter()
        .map(|saved| (saved.body.as_str(), saved.bytes))
        .collect::<HashMap<_, _>>()
        .values()
        .sum();
    Ok(kept)
}

/// The line the reading log gets where answers cannot be watched.
pub const WINDOWS_ONLY: &str =
    "Offline copies of a site are kept on Windows only, so this window keeps none; reading goes on as usual.";

/// Watching the answers of a window, and moving it to the page asked for
/// once that is set up, so no answer of that page is missed (Windows).
#[cfg(windows)]
pub mod watch {
    use std::sync::{Arc, Mutex};

    use tauri::{Runtime, Url, WebviewWindow};
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::{
            ICoreWebView2WebResourceResponseReceivedEventArgs,
            ICoreWebView2WebResourceResponseView, ICoreWebView2_2,
        },
        WebResourceResponseReceivedEventHandler, WebResourceResponseViewGetContentCompletedHandler,
    };
    use windows::core::{Interface, HSTRING};

    use super::{lock, Capture};
    use crate::offline::win;

    /// Watches the answers of `window` into `capture`, then moves the
    /// window to `start`. When it cannot be set up, the window still goes
    /// to `start`, and nothing is kept.
    pub fn attach<R: Runtime>(
        window: &WebviewWindow<R>,
        capture: Arc<Mutex<Capture>>,
        start: Url,
    ) -> Result<(), String> {
        let fallback = window.clone();
        let target = start.clone();
        window
            .with_webview(move |platform| {
                let result = (|| -> windows::core::Result<()> {
                    // SAFETY: called on the window's own thread, which
                    // `with_webview` runs this on, with interfaces it gives.
                    unsafe {
                        let core = platform.controller().CoreWebView2()?;
                        let mut token = Default::default();
                        core.cast::<ICoreWebView2_2>()?
                            .add_WebResourceResponseReceived(
                                &WebResourceResponseReceivedEventHandler::create(Box::new(
                                    move |_, args| {
                                        if let Some(args) = args {
                                            let _ = received(&args, &capture);
                                        }
                                        Ok(())
                                    },
                                )),
                                &mut token,
                            )?;
                        core.Navigate(&HSTRING::from(start.as_str()))
                    }
                })();
                if result.is_err() {
                    let _ = fallback.navigate(target);
                }
            })
            .map_err(|error| format!("Could not watch the page window: {error}"))
    }

    /// One answer the page got: held when it is one to keep.
    ///
    /// # Safety
    /// On the window's own thread, with the arguments of its event.
    unsafe fn received(
        args: &ICoreWebView2WebResourceResponseReceivedEventArgs,
        capture: &Arc<Mutex<Capture>>,
    ) -> windows::core::Result<()> {
        unsafe {
            let request = args.Request()?;
            let method = win::take(|text| request.Method(text))?;
            let address = win::take(|text| request.Uri(text))?;
            let response: ICoreWebView2WebResourceResponseView = args.Response()?;
            let mut status = 0;
            response.StatusCode(&mut status)?;
            let Some(url) = lock(capture).worth_keeping(&method, status, &address) else {
                return Ok(());
            };
            let headers = response.Headers()?;
            let content_type =
                win::take(|text| headers.GetHeader(&HSTRING::from("Content-Type"), text))
                    .unwrap_or_default();
            let capture = Arc::clone(capture);
            response.GetContent(&WebResourceResponseViewGetContentCompletedHandler::create(
                Box::new(move |result, stream| {
                    if result.is_ok() {
                        if let Some(body) = stream.and_then(|stream| {
                            win::read_stream(&stream, super::MAX_ANSWER_BYTES).ok()
                        }) {
                            lock(&capture).add(&url, &content_type, body);
                        }
                    }
                    Ok(())
                }),
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("atlas-offline-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn hosts() -> Vec<String> {
        vec![
            "builds.example.org".to_owned(),
            "data.example.org".to_owned(),
        ]
    }

    #[test]
    fn keeps_only_get_answers_of_200_from_the_hosts() {
        let capture = Capture::new(&hosts(), &[]);
        assert!(capture
            .worth_keeping("GET", 200, "https://builds.example.org/a#x")
            .is_some());
        assert!(capture
            .worth_keeping("POST", 200, "https://builds.example.org/a")
            .is_none());
        assert!(capture
            .worth_keeping("GET", 304, "https://builds.example.org/a")
            .is_none());
        assert!(capture
            .worth_keeping("GET", 200, "https://ads.example.net/a")
            .is_none());
        assert!(capture
            .worth_keeping("GET", 200, "http://builds.example.org/a")
            .is_none());
    }

    #[test]
    fn checks_the_hosts_and_selectors_it_is_given() {
        let capture = Capture::new(
            &["*".to_owned(), "builds.example.org".to_owned()],
            &["#a".to_owned(), "a{}".to_owned()],
        );
        assert_eq!(capture.hosts, vec!["builds.example.org"]);
        assert_eq!(capture.hide, vec!["#a"]);
    }

    #[test]
    fn keeps_the_answers_of_every_host_under_a_domain_named_with_a_star() {
        let capture = Capture::new(
            &[
                "*.example.org".to_owned(),
                "*.org".to_owned(),
                "*example.net".to_owned(),
                "*.*.example.net".to_owned(),
            ],
            &[],
        );
        assert_eq!(capture.hosts, vec!["*.example.org"]);
        for kept in [
            "https://cdn.example.org/a.png",
            "https://a.b.example.org/a.png",
        ] {
            assert!(capture.worth_keeping("GET", 200, kept).is_some(), "{kept}");
        }
        for left in [
            "https://example.org/a.png",
            "https://badexample.org/a.png",
            "https://cdn.example.org.example.net/a.png",
        ] {
            assert!(capture.worth_keeping("GET", 200, left).is_none(), "{left}");
        }
    }

    #[test]
    fn lists_each_host_kept_under_a_domain_named_with_a_star() {
        let pack = temp("star");
        let answer = |url: &str, body: &[u8]| Captured {
            url: url.to_owned(),
            content_type: "image/png".to_owned(),
            body: body.to_vec(),
        };
        let named = vec!["builds.example.org".to_owned(), "*.example.net".to_owned()];
        let kept = keep(
            &pack,
            vec![
                answer("https://pictures.example.net/a.png", b"one"),
                answer("https://old.pictures.example.net/b.png", b"two"),
                answer("https://example.net/c.png", b"three"),
                answer("https://elsewhere.example.com/d.png", b"four"),
            ],
            &named,
            &[],
        )
        .unwrap();
        assert_eq!(kept.written, 2);
        let index = store::Store::read(&pack).unwrap().index;
        // Host names only, as every app reads the list: never the star.
        assert_eq!(
            index.hosts,
            vec![
                "builds.example.org",
                "pictures.example.net",
                "old.pictures.example.net"
            ]
        );
        let _ = fs::remove_dir_all(&pack);
    }

    #[test]
    fn holds_one_answer_an_address_within_its_limits() {
        let mut capture = Capture::new(&hosts(), &[]);
        let url = Url::parse("https://builds.example.org/a").unwrap();
        capture.add(&url, "text/html", b"one".to_vec());
        capture.add(&url, "text/html", b"two".to_vec());
        assert_eq!(capture.held(), 1);
        capture.add(&url, "text/html", vec![0; MAX_ANSWER_BYTES + 1]);
        assert_eq!(capture.left_out, 1);
        let taken = capture.take();
        assert_eq!(taken[0].body, b"two");
        assert_eq!(capture.held(), 0);
    }

    #[test]
    fn writes_bodies_once_and_the_index_with_them() {
        let pack = temp("keep");
        let answer = |url: &str, body: &[u8]| Captured {
            url: url.to_owned(),
            content_type: "text/html".to_owned(),
            body: body.to_vec(),
        };
        let kept = keep(
            &pack,
            vec![
                answer("https://builds.example.org/a", b"page"),
                answer("https://data.example.org/b", b"page"),
                answer("https://ads.example.net/c", b"ad"),
            ],
            &hosts(),
            &["#notice".to_owned()],
        )
        .unwrap();
        assert_eq!(kept.written, 2);
        assert_eq!(kept.answers, 2);
        assert_eq!(kept.bytes, 4);
        let bodies = store::store_dir(&pack).join(BODIES_DIR);
        assert_eq!(fs::read_dir(&bodies).unwrap().count(), 1);
        let store = store::Store::read(&pack).unwrap();
        assert!(store.holds_page("https://builds.example.org/a"));
        assert_eq!(store.index.hide, vec!["#notice"]);
        // The same answer again writes nothing; a new body replaces the old.
        let again = keep(
            &pack,
            vec![answer("https://builds.example.org/a", b"page")],
            &hosts(),
            &[],
        )
        .unwrap();
        assert_eq!(again.written, 0);
        let changed = keep(
            &pack,
            vec![
                answer("https://builds.example.org/a", b"new page"),
                answer("https://data.example.org/b", b"new page"),
            ],
            &hosts(),
            &[],
        )
        .unwrap();
        assert_eq!(changed.written, 2);
        assert_eq!(fs::read_dir(&bodies).unwrap().count(), 1);
        assert_eq!(
            store::Store::read(&pack).unwrap().index.hide,
            vec!["#notice"]
        );
        let _ = fs::remove_dir_all(&pack);
    }

    #[test]
    fn leaves_a_copy_whose_list_it_cannot_read_as_it_was() {
        let pack = temp("unread");
        let answer = Captured {
            url: "https://builds.example.org/a".to_owned(),
            content_type: "text/html".to_owned(),
            body: b"page".to_vec(),
        };
        keep(&pack, vec![answer.clone()], &hosts(), &[]).unwrap();
        let dir = store::store_dir(&pack);
        let bodies = dir.join(BODIES_DIR);
        // A list from a newer app: not read, and not replaced by an empty one.
        let index = dir.join(INDEX_FILE);
        let newer = fs::read_to_string(&index)
            .unwrap()
            .replace("\"version\":1", "\"version\":2");
        fs::write(&index, &newer).unwrap();
        let error = keep(
            &pack,
            vec![Captured {
                url: "https://data.example.org/b".to_owned(),
                body: b"other".to_vec(),
                ..answer
            }],
            &hosts(),
            &[],
        )
        .unwrap_err();
        assert_eq!(
            error,
            "Its list of addresses could not be read, so the copy is left as it was."
        );
        assert_eq!(fs::read_to_string(&index).unwrap(), newer);
        assert_eq!(fs::read_dir(&bodies).unwrap().count(), 1);
        let _ = fs::remove_dir_all(&pack);
    }

    #[test]
    fn says_what_was_kept_in_plain_words() {
        let kept = Kept {
            written: 1,
            left_out: 2,
            answers: 3,
            bytes: 10,
        };
        assert_eq!(
            kept.line("lq"),
            "Kept 1 answer of the offline copy of lq; 2 answers left out for the copy's limits. It holds 3 addresses (1 MB)."
        );
    }
}
