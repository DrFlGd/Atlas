//! The import window: a web page opened so that an importer can read the
//! data the page holds (see `@atlas/importer-api`).
//!
//! The window is a normal, visible webview with the platform's own user
//! agent, in a private session (no cookies or storage shared with the app or
//! kept after it closes). The page gets nothing from the app:
//!
//! - no app commands: the capability that grants them names the main window
//!   only, and Tauri refuses every command from a window or remote origin no
//!   capability names;
//! - no packs: the pack protocol answers the main window only;
//! - no navigation off the site of the URL the person entered, no new
//!   windows and no downloads.
//!
//! Data goes the other way only. The shell evaluates the importer's page
//! reader in the page (`eval_with_callback`), which returns a JSON string,
//! and pulls that string out in slices. Nothing the page does can send data
//! to the app; it can only shape what the reader finds. The result is
//! capped, must be JSON, and is validated by the importer and the pack
//! schema before use.
//!
//! The shell never clicks, types or retries anything in the page. If the
//! page shows a check or a sign-in, the person can deal with it in the
//! window, or close it.
//!
//! In a build with downloads, the person can also have the map's picture
//! measured from the page (see `pagemeasure.rs`): the window is then opened
//! as large as the screen allows, with a watching script added before the
//! page's own scripts, and once the page data has been read, the importer's
//! page measuring step runs a bounded number of times before the data and
//! what the page loaded are handed over.
//!
//! For a go of pages that an importer has opened in a window (a wiki whose
//! site asks its readers to confirm they are a person), the web app can
//! open the window *kept*: once a page has been read, `navigate` moves the
//! same window to the next page of the go on the same site, instead of
//! closing it and opening a new one in front of whatever the person is
//! doing. Only the first page opens the window in front; moving it does not
//! focus it or bring it to the front, and the person may put it aside or
//! minimize it. The window is the same private, visible window on the same
//! site as before, and closing it still stops the go. In a kept window the
//! reader runs only once the page asked for has finished loading (or its
//! load has gone on for [`UNFINISHED_AFTER`]: a page may never finish what
//! it loads besides its own document, and the reader says what is there), in a
//! load that started after the window was told to go there, and the data
//! is handed over only when the document's address is that page or one the
//! site led to from it, never the page shown before (see [`Visit`]). When a
//! loaded page gives no data for a while (a check that only the person may
//! answer), the window asks for the person's attention without taking the
//! focus and without being un-minimized. Map pages, and pages whose map
//! picture is measured, are never kept.
//!
//! "Browse and keep" opens the window *browsing*: the person browses the
//! site in it themselves, and the app keeps each page they open. The shell
//! never moves such a window (`navigate` refuses), notices each page the
//! person goes to from the window's own page loads, and runs the reader
//! once a page has finished loading (or has been loading for
//! [`BROWSE_UNFINISHED_AFTER`]), once per page: a page read is not read
//! again until the person goes to another page (a reload is the same
//! page). The data counts only when it comes from the page the window shows
//! now. It never asks for attention; the window stays on its site as every
//! import window does.
//!
//! While a page gives no data, each poll says why when it can: the reader's
//! own reason (a reader that holds back on a page that has loaded throws
//! it), or the shell's (the page did not answer the reader in time). The
//! first time a reason is given for a page, it is written to the activity
//! log with the page's origin and path, never its query (see [`WaitNotes`]).
//! Nothing here changes when a page is read or when the person's attention
//! is asked for.
//!
//! There is no import window on Android, where a second window would
//! replace the app's screen and a private session is not available.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, PoisonError},
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
#[cfg(desktop)]
use tauri::{
    webview::{DownloadEvent, NewWindowResponse, PageLoadEvent},
    UserAttentionType, WebviewUrl, WebviewWindowBuilder,
};
use tauri::{AppHandle, Manager, Runtime, Url, WebviewWindow};
use tokio::sync::oneshot;

use crate::library::MAX_PAGE_DATA_BYTES;

/// The label of the import window. No capability names it.
pub const IMPORT_WINDOW: &str = "import";
/// Reader source longer than this is refused.
#[cfg_attr(mobile, allow(dead_code))]
const MAX_READER_CHARS: usize = 64 * 1024;
/// The page data is read in slices of this many UTF-16 units.
const SLICE_CHARS: usize = 1 << 20;
/// How long one evaluation may take before the page counts as busy.
const EVAL_TIMEOUT: Duration = Duration::from_secs(10);
/// How long a page of a kept window may give no data, after it finished
/// loading, before the window asks for the person's attention.
pub const ATTENTION_AFTER: Duration = Duration::from_secs(8);
/// How long a page of a kept window may take over its load before the
/// reader runs although the load has not finished: a page may load things
/// besides its own document (advertising, say) for minutes, or without
/// end, and the reader is the one to say whether what it reads is there.
pub const UNFINISHED_AFTER: Duration = Duration::from_secs(4);
/// The same for a window the person browses: longer, since a page read is
/// not read again and its reader may take what the page has loaded by then.
pub const BROWSE_UNFINISHED_AFTER: Duration = Duration::from_secs(10);

/// Whether the person may open `url` in the import window: `https`, or
/// `http` to this computer for tests; no user names or passwords.
#[cfg_attr(mobile, allow(dead_code))]
pub fn allowed_page_url(text: &str) -> Option<Url> {
    let url = Url::parse(text.trim()).ok()?;
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    match url.scheme() {
        "https" => url.host_str().is_some().then_some(url),
        "http" => matches!(url.host_str(), Some("127.0.0.1" | "localhost")).then_some(url),
        _ => None,
    }
}

/// The site of a page: its host without a leading `www.`.
#[cfg_attr(mobile, allow(dead_code))]
fn site_of(url: &Url) -> Option<String> {
    let host = url.host_str()?.to_ascii_lowercase();
    Some(host.strip_prefix("www.").map(str::to_owned).unwrap_or(host))
}

/// Whether the import window may go to `next` when the person entered
/// `start`: the same site (the host or its sub-domains, with or without
/// `www.`), over the same kind of connection. Blank frames are allowed;
/// anything else is not.
#[cfg_attr(mobile, allow(dead_code))]
pub fn same_site(start: &Url, next: &Url) -> bool {
    if next.scheme() == "about" {
        return matches!(next.path(), "blank" | "srcdoc");
    }
    if next.scheme() != start.scheme() {
        return false;
    }
    let (Some(site), Some(host)) = (site_of(start), next.host_str()) else {
        return false;
    };
    let host = host.to_ascii_lowercase();
    host == site || host.ends_with(&format!(".{site}"))
}

/// Whether two addresses are the same page: the same address without its
/// fragment.
#[cfg_attr(mobile, allow(dead_code))]
fn same_page(a: &Url, b: &Url) -> bool {
    let mut a = a.clone();
    let mut b = b.clone();
    a.set_fragment(None);
    b.set_fragment(None);
    a == b
}

/// Where a kept import window is on its way to the page asked for, from
/// the page load events of the window. Nothing here touches a window, so
/// it is tested on its own.
///
/// The reader may run only once a page load that started after the window
/// was told to go to `asked` has finished, or has gone on for a while
/// without finishing ([`Visit::readable`]), and the
/// data counts only when the document it came from is `asked` or a page of
/// the same site the site led to from it, but never the document of the
/// page shown before ([`Visit::data_ok`]). So a poll right after the window
/// was told to move, while it still shows the page before, never reads
/// that page.
///
/// A site may lead from the page asked for to the very page shown before:
/// a second name of that page, say, which the site shows at the page's own
/// address. Until a load of the page asked for has started, an address of
/// the page before is the page before ([`Visit::address_ok`]); once one
/// has, the window holds another document, and the data counts there too.
/// Each document also says when it was made (its time origin), which is
/// kept for the page before, so that its document is never read again
/// whatever its address.
#[derive(Debug)]
#[cfg_attr(mobile, allow(dead_code))]
struct Visit {
    /// The site of the window: the first page of the go.
    start: Url,
    /// The page asked for.
    asked: Url,
    /// The addresses of the page before: never read as this one.
    before: Vec<Url>,
    /// A page load of this page has started since it was asked for.
    started: bool,
    /// When the last such load started.
    began: Option<Instant>,
    /// When that load finished, while no other has started since.
    finished: Option<Instant>,
    /// The document address the data was last read from.
    read: Option<Url>,
    /// When the document the reader last answered from was made, as the
    /// document says it (its time origin): one document, one value.
    origin: Option<f64>,
    /// That of the page before: its document is never read as this page.
    before_origin: Option<f64>,
    /// The person's attention was asked for, for this page.
    attention: bool,
    /// The person browses: each page they go to is a new visit, read once.
    browse: bool,
}

#[cfg_attr(mobile, allow(dead_code))]
impl Visit {
    fn new(start: Url) -> Self {
        Visit {
            asked: start.clone(),
            start,
            before: Vec::new(),
            started: false,
            began: None,
            finished: None,
            read: None,
            origin: None,
            before_origin: None,
            attention: false,
            browse: false,
        }
    }

    /// A window the person browses, from `start`.
    fn browsing(start: Url) -> Self {
        Visit {
            browse: true,
            ..Visit::new(start)
        }
    }

    /// The window is told to go to `next`: nothing of this page counts for it.
    fn next(&mut self, next: Url) {
        let mut before = vec![self.asked.clone()];
        before.extend(
            self.read
                .take()
                .filter(|read| !same_page(read, &self.asked)),
        );
        *self = Visit {
            start: self.start.clone(),
            asked: next,
            before,
            started: false,
            began: None,
            finished: None,
            read: None,
            origin: None,
            before_origin: self.origin.or(self.before_origin),
            attention: false,
            browse: self.browse,
        };
    }

    /// Whether `address` may be the page asked for: on the window's site,
    /// and the page asked for, or another page the site led to that is not
    /// the page shown before.
    fn address_ok(&self, address: &Url) -> bool {
        matches!(address.scheme(), "http" | "https")
            && same_site(&self.start, address)
            && (same_page(address, &self.asked)
                || (!self.browse && !self.before.iter().any(|before| same_page(address, before))))
    }

    /// Whether `address` is a web page of the window's site.
    fn on_site(&self, address: &Url) -> bool {
        matches!(address.scheme(), "http" | "https") && same_site(&self.start, address)
    }

    /// Whether data read from the document at `address`, made at `origin`
    /// (see [`Visit::origin`]), counts as the page asked for: at an address
    /// that may be that page ([`Visit::address_ok`]), or, once a load of
    /// the page asked for has started, at an address of the page before
    /// too, where the site led from the page asked for. Never the document
    /// the page before was read from.
    fn data_ok(&self, address: &Url, origin: Option<f64>) -> bool {
        if self.address_ok(address) {
            return true;
        }
        let same_document = matches!(
            (origin, self.before_origin),
            (Some(now), Some(before)) if now == before
        );
        !self.browse && self.started && self.on_site(address) && !same_document
    }

    /// A page load event of the window. Only loads of the page asked for
    /// (or where the site led from it) count; a load that starts again (a
    /// check that reloads the page, say) waits for its own end.
    ///
    /// A load at an address of the page before counts only once a load of
    /// the page asked for has started: the window then holds another
    /// document, which the site shows at the address of the page before (a
    /// second name of that page). Before that, it is the page before.
    fn page_load(&mut self, started: bool, url: &Url, now: Instant) {
        if self.browse {
            self.browsed(started, url, now);
            return;
        }
        if !self.address_ok(url) && !(self.started && self.on_site(url)) {
            return;
        }
        if started {
            self.started = true;
            self.began = Some(now);
            self.finished = None;
        } else if self.started {
            self.finished = Some(now);
        }
    }

    /// A page load event of a window the person browses: a load of another
    /// page of the site is the person going there, a new visit; a load of
    /// the same page (a reload) is the same visit, so a page read is not
    /// read again.
    fn browsed(&mut self, started: bool, url: &Url, now: Instant) {
        if !matches!(url.scheme(), "http" | "https") || !same_site(&self.start, url) {
            return;
        }
        if !same_page(url, &self.asked) {
            self.before = vec![self.asked.clone()];
            self.asked = url.clone();
            self.read = None;
            self.started = false;
            self.began = None;
            self.finished = None;
        }
        if started {
            self.started = true;
            self.began = Some(now);
            self.finished = None;
        } else {
            // A page the site led to finishes without its own start.
            self.started = true;
            self.began.get_or_insert(now);
            self.finished = Some(now);
        }
    }

    /// How long a load of this window may go on before the reader runs
    /// without its end.
    fn unfinished_after(&self) -> Duration {
        if self.browse {
            BROWSE_UNFINISHED_AFTER
        } else {
            UNFINISHED_AFTER
        }
    }

    /// Since when the reader may run: the page asked for finished loading
    /// then, or its load will have gone on long enough then.
    fn readable_since(&self) -> Option<Instant> {
        self.finished
            .or_else(|| self.began.map(|at| at + self.unfinished_after()))
    }

    /// The reader may run: the page asked for has finished loading, or its
    /// load has gone on for a while without finishing, as that of a page
    /// that never stops loading things besides its own document does (the
    /// reader then says whether what it reads is there). A page the person
    /// browsed to is read once.
    fn readable(&self, now: Instant) -> bool {
        let loaded = self.finished.is_some()
            || self
                .began
                .is_some_and(|at| now.saturating_duration_since(at) >= self.unfinished_after());
        loaded && !(self.browse && self.read.is_some())
    }

    /// Whether to ask for the person's attention now: the reader could run
    /// since [`ATTENTION_AFTER`] ago and the page gave no data, and it was
    /// not asked for this page before. Notes that it is asked.
    fn attention_due(&mut self, now: Instant) -> bool {
        let due = !self.browse
            && !self.attention
            && self.readable_since().is_some_and(|at| {
                now >= at && now.saturating_duration_since(at) >= ATTENTION_AFTER
            });
        if due {
            self.attention = true;
        }
        due
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum PollResult {
    /// The data is not there yet.
    Waiting {
        /// The page is still loading.
        loading: bool,
        /// Why the page gives no data, in a sentence for the person: the
        /// reader's complaint (it threw, see [`reader_script`]), or the
        /// shell's own reason (the page did not answer the reader in time,
        /// the window does not show the page asked for yet). None while the
        /// page loads, or when the reader said nothing.
        note: Option<String>,
        /// A kept window's page has loaded and given no data for a while,
        /// and the window has asked for the person's attention.
        attention: bool,
    },
    /// The page data has been read, and the map's picture is being measured
    /// from the page: the importer's step has run `steps` times, `presses`
    /// of which pressed the page's zoom control.
    #[cfg_attr(not(feature = "downloads"), allow(dead_code))]
    Measuring { steps: u32, presses: u32 },
    /// The page data, as JSON text, and what the page loaded while it was
    /// measured, when it was.
    Ready {
        data: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        page: Option<PageObservations>,
        /// In a kept window, the address of the document the data was read from.
        #[serde(skip_serializing_if = "Option::is_none")]
        address: Option<String>,
        /// In a kept window: that address is one of the page shown before,
        /// where the site led from the page asked for (a second name of
        /// that page), and the document is not the one that page was read
        /// from ([`Visit::data_ok`]). Left out when it is not so.
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        forwarded: bool,
    },
    /// The person closed the window.
    Closed,
    /// The data cannot be used.
    Failed { message: String },
}

/// What the page loaded while it was measured (`pagemeasure::Observations`).
#[cfg(feature = "downloads")]
pub type PageObservations = crate::pagemeasure::Observations;
/// Nothing: a build without downloads does not measure pages.
#[cfg(not(feature = "downloads"))]
#[derive(Clone, Debug, Serialize)]
pub enum PageObservations {}

#[derive(Default)]
struct Session {
    reader: String,
    loading: bool,
    /// A unique name for the page data while it is pulled out in slices.
    key: String,
    /// Measuring the map's picture from the page, when asked for.
    #[cfg(feature = "downloads")]
    measure: Option<Measure>,
    /// Which import this is, so that a poll that overlaps the next import
    /// does not put its measuring into that one.
    #[cfg(feature = "downloads")]
    id: u64,
    /// The window is kept for the next page of the go: where it is going.
    /// None for every other import window, which works as it always has.
    kept: Option<Visit>,
    /// The document the page data was last read from, by its time origin:
    /// the only one [`Imports::run_once`] runs in.
    read_origin: Option<f64>,
    /// Why the page the window shows gives no data, as polls heard it.
    waits: WaitNotes,
}

/// What a poll that got no data heard about why.
#[derive(Debug)]
enum Heard {
    /// The importer's reader answered: with its note (it threw), or none.
    Reader(Option<String>),
    /// The page did not answer the reader within [`EVAL_TIMEOUT`].
    Nothing,
    /// The page answered, but not in the shape every answer has.
    Unreadable,
    /// The shell's own reason, after the reader answered.
    Shell(&'static str),
}

/// What the shell says when the page did not answer the reader in time.
fn unanswered_note() -> String {
    format!(
        "the page did not answer the reader within {} seconds",
        EVAL_TIMEOUT.as_secs()
    )
}

/// What the shell says when the page's answer cannot be read.
const UNREADABLE_NOTE: &str = "the page answered the reader in a way this app cannot read";
/// The window shows another page than the one asked for.
const OTHER_PAGE_NOTE: &str = "the window does not show the page asked for yet";
/// The page's data changed while it was pulled out.
const CHANGED_NOTE: &str = "the page changed while it was read";
/// At most this many notes of one page go to the activity log.
const MAX_LOGGED_NOTES: usize = 4;

/// A page as the activity log names it: its origin and path, never its
/// query or fragment.
fn page_of(url: &Url) -> String {
    format!("{}{}", url.origin().ascii_serialization(), url.path())
}

/// Why the page a window shows gives no data, as the polls of that page
/// heard it: the reader's last note, which a page that does not answer in
/// time does not hide, and the notes already written to the activity log,
/// each once per page. Nothing here touches a window, so it is tested on
/// its own.
#[derive(Debug, Default)]
struct WaitNotes {
    /// The page (its origin and path) the notes are of.
    page: Option<String>,
    /// The reader's note at its last answer on this page.
    reader: Option<String>,
    /// The notes written to the activity log for this page.
    logged: Vec<String>,
}

impl WaitNotes {
    /// The note for what a poll of `page` heard. On another page than the
    /// last, nothing heard before counts. When the page did not answer, or
    /// answered in a way that cannot be read, the reader's last note on the
    /// page stays: it says more than the shell can.
    fn heard(&mut self, page: Option<String>, heard: Heard) -> Option<String> {
        if self.page != page {
            *self = WaitNotes {
                page,
                ..WaitNotes::default()
            };
        }
        match heard {
            Heard::Reader(note) => {
                self.reader.clone_from(&note);
                note
            }
            Heard::Nothing => Some(self.reader.clone().unwrap_or_else(unanswered_note)),
            Heard::Unreadable => Some(
                self.reader
                    .clone()
                    .unwrap_or_else(|| UNREADABLE_NOTE.to_owned()),
            ),
            Heard::Shell(note) => Some(note.to_owned()),
        }
    }

    /// The line for the activity log the first time `note` is said of this
    /// page, at most [`MAX_LOGGED_NOTES`] of them; None after that.
    fn log_line(&mut self, note: &str) -> Option<String> {
        if self.logged.len() >= MAX_LOGGED_NOTES || self.logged.iter().any(|logged| logged == note)
        {
            return None;
        }
        self.logged.push(note.to_owned());
        Some(format!(
            "The page window is waiting on {}. Why it waits: {note}",
            self.page.as_deref().unwrap_or("a page")
        ))
    }
}

/// Measuring the map's picture from the page: the page data, once read, waits here.
#[cfg(feature = "downloads")]
struct Measure {
    measuring: crate::pagemeasure::Measuring,
    data: Option<String>,
    id: u64,
}

/// The current import, if any. Lives in Tauri's managed state.
///
/// The import window itself is slot 0. A session that reads several pages
/// of a site at once (its rules file's `reading.concurrency`), and each
/// job that runs beside others, reads in windows of their own, one a slot
/// (`for_slot`), each with its own page and reader: `import-<slot>`.
#[derive(Clone)]
pub struct Imports {
    session: Arc<Mutex<Option<Session>>>,
    label: String,
    /// 0 for the import window, else the window's slot.
    #[cfg_attr(mobile, allow(dead_code))]
    slot: u32,
    workers: Arc<Mutex<HashMap<u32, Imports>>>,
}

impl Default for Imports {
    fn default() -> Self {
        Self {
            session: Arc::new(Mutex::new(None)),
            label: IMPORT_WINDOW.to_owned(),
            slot: 0,
            workers: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

/// How far (in logical pixels, right and down) the window of `slot` opens
/// from the centre of the screen, so that windows open at once do not
/// hide one another exactly: steps of 36, eight of them, then again.
#[cfg_attr(mobile, allow(dead_code))]
pub fn cascade_offset(slot: u32) -> f64 {
    f64::from(slot % 8) * 36.0
}

/// The title of an import window: what it is for and its site, with its
/// number when it is one of several windows.
#[cfg_attr(mobile, allow(dead_code))]
pub fn window_title(browse: bool, host: &str, slot: u32) -> String {
    let what = if browse {
        "Browse and keep"
    } else {
        "Add a map"
    };
    if slot == 0 {
        format!("{what} \u{2013} {host}")
    } else {
        format!("{what} \u{2013} {host} (window {slot})")
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Evaluates a script in the window and returns its result as JSON text,
/// or `None` when it did not answer in time (for example while a page is
/// loading, when WebKitGTK keeps scripts until the page is ready).
pub(crate) async fn evaluate<R: Runtime>(
    window: &WebviewWindow<R>,
    script: String,
) -> Option<String> {
    let (send, receive) = oneshot::channel();
    let send = Mutex::new(Some(send));
    window
        .eval_with_callback(script, move |result| {
            if let Some(send) = lock(&send).take() {
                let _ = send.send(result);
            }
        })
        .ok()?;
    tokio::time::timeout(EVAL_TIMEOUT, receive).await.ok()?.ok()
}

/// The script that runs the reader. It always returns a JSON string,
/// because exceptions do not come back from every platform's webview. With
/// the data, it gives the address of the document it was read from; and
/// with every answer of a document, when that document was made (its time
/// origin, which no two documents of a window share).
fn reader_script(reader: &str, key: &str) -> String {
    format!(
        r#"(function () {{
  var origin = null;
  try {{ if (typeof performance.timeOrigin === 'number' && isFinite(performance.timeOrigin)) origin = performance.timeOrigin; }} catch (error) {{}}
  try {{
    var value = ({reader})();
    if (value === undefined || value === null) return JSON.stringify({{ state: 'waiting', origin: origin }});
    var text = JSON.stringify(value);
    if (typeof text !== 'string') return JSON.stringify({{ state: 'failed', message: 'not JSON' }});
    if (text.length > {max}) return JSON.stringify({{ state: 'failed', message: 'too large' }});
    Object.defineProperty(window, {key:?}, {{ value: text, configurable: true, enumerable: false, writable: true }});
    return JSON.stringify({{ state: 'ready', length: text.length, address: String(location.href), origin: origin }});
  }} catch (error) {{
    return JSON.stringify({{ state: 'waiting', note: String(error && error.message || error).slice(0, 200), origin: origin }});
  }}
}})()"#,
        max = MAX_PAGE_DATA_BYTES,
    )
}

/// The script that returns one slice of the page data, never splitting a
/// surrogate pair.
fn slice_script(key: &str, start: usize) -> String {
    format!(
        r#"(function () {{
  var text = window[{key:?}];
  if (typeof text !== 'string') return null;
  var end = Math.min(text.length, {start} + {SLICE_CHARS});
  if (end < text.length) {{ var c = text.charCodeAt(end - 1); if (c >= 0xd800 && c <= 0xdbff) end -= 1; }}
  return JSON.stringify({{ next: end, text: text.slice({start}, end) }});
}})()"#
    )
}

#[derive(Deserialize)]
#[serde(tag = "state", rename_all = "camelCase")]
enum ReaderAnswer {
    Waiting {
        note: Option<String>,
        #[serde(default)]
        origin: Option<f64>,
    },
    Ready {
        length: usize,
        #[serde(default)]
        address: Option<String>,
        #[serde(default)]
        origin: Option<f64>,
    },
    Failed {
        message: String,
    },
}

#[derive(Deserialize)]
struct Slice {
    next: usize,
    text: String,
}

/// The import window as the page measuring sees it.
#[cfg(feature = "downloads")]
impl<R: Runtime> crate::pagemeasure::Page for WebviewWindow<R> {
    fn run(
        &self,
        script: String,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Option<String>> + Send + '_>> {
        Box::pin(async move {
            evaluate(self, script)
                .await
                .and_then(|result| decode_string(&result))
        })
    }
}

/// Decodes what `eval_with_callback` passed back for a script that returns
/// a string: the string as JSON. Anything else is `None`.
fn decode_string(result: &str) -> Option<String> {
    serde_json::from_str::<String>(result).ok()
}

/// Why a text the page put aside could not be pulled out.
enum Pulled {
    /// The page changed while it was read.
    Changed,
    /// It is larger than the page data may be.
    TooLarge,
}

/// Pulls the text of `length` UTF-16 units a script put aside in the page
/// under `key` out of it, in slices.
async fn pull<R: Runtime>(
    window: &WebviewWindow<R>,
    key: &str,
    length: usize,
) -> Result<String, Pulled> {
    let mut data = String::with_capacity(length.min(MAX_PAGE_DATA_BYTES));
    let mut start = 0;
    while start < length {
        let slice = evaluate(window, slice_script(key, start))
            .await
            .and_then(|result| decode_string(&result))
            .and_then(|text| serde_json::from_str::<Slice>(&text).ok());
        let Some(slice) = slice.filter(|slice| slice.next > start && slice.next <= length) else {
            return Err(Pulled::Changed);
        };
        data.push_str(&slice.text);
        if data.len() > MAX_PAGE_DATA_BYTES {
            return Err(Pulled::TooLarge);
        }
        start = slice.next;
    }
    Ok(data)
}

/// An argument for [`Imports::run_once`] longer than this, as JSON, is refused.
const MAX_ARGUMENT_CHARS: usize = 256 * 1024;

/// The script that runs a function once with one argument, in the document
/// made at `origin` only. Like [`reader_script`], it always returns a JSON
/// string, and puts the answer aside under `key` to be pulled out in slices.
fn once_script(script: &str, argument: &str, origin: f64, key: &str) -> String {
    format!(
        r#"(function () {{
  var origin = null;
  try {{ if (typeof performance.timeOrigin === 'number' && isFinite(performance.timeOrigin)) origin = performance.timeOrigin; }} catch (error) {{}}
  if (origin !== {origin}) return JSON.stringify({{ state: 'other' }});
  try {{
    var value = ({script})({argument});
    if (value === undefined || value === null) return JSON.stringify({{ state: 'none' }});
    var text = JSON.stringify(value);
    if (typeof text !== 'string' || text.length > {max}) return JSON.stringify({{ state: 'none' }});
    Object.defineProperty(window, {key:?}, {{ value: text, configurable: true, enumerable: false, writable: true }});
    return JSON.stringify({{ state: 'ready', length: text.length }});
  }} catch (error) {{
    return JSON.stringify({{ state: 'none' }});
  }}
}})()"#,
        max = MAX_PAGE_DATA_BYTES,
    )
}

#[derive(Deserialize)]
#[serde(tag = "state", rename_all = "camelCase")]
enum OnceAnswer {
    /// The window shows another document than the one read.
    Other,
    /// The script gave nothing, threw, or gave too much.
    None,
    Ready {
        length: usize,
    },
}

impl Imports {
    /// The independent window and reader state for a session's worker.
    pub fn for_slot(&self, slot: Option<u32>) -> Self {
        match slot {
            None => self.clone(),
            Some(slot) => lock(&self.workers)
                .entry(slot)
                .or_insert_with(|| Self {
                    label: format!("{IMPORT_WINDOW}-{slot}"),
                    slot,
                    ..Self::default()
                })
                .clone(),
        }
    }

    /// The label of this window (`import`, or `import-<slot>`).
    #[cfg_attr(not(feature = "downloads"), allow(dead_code))]
    pub fn window_label(&self) -> &str {
        &self.label
    }

    /// The import window is not available on Android.
    #[cfg(mobile)]
    #[allow(clippy::too_many_arguments)]
    pub fn open<R: Runtime>(
        &self,
        _app: &AppHandle<R>,
        _url: &str,
        _reader: String,
        _measure: Option<String>,
        _keep: bool,
        _browse: bool,
        _blank_first: bool,
    ) -> Result<(), String> {
        Err("Maps cannot be added from web pages on this device.".to_owned())
    }

    /// The import window is not available on Android.
    #[cfg(mobile)]
    pub fn navigate<R: Runtime>(
        &self,
        _app: &AppHandle<R>,
        _url: &str,
        _reader: String,
    ) -> Result<Navigated, String> {
        Err("Maps cannot be added from web pages on this device.".to_owned())
    }

    /// Opens the import window on `url`, replacing an earlier import. With
    /// `measure`, the importer's page measuring step, the map's picture is
    /// measured from the page once its data has been read. With `keep`, the
    /// window is kept for the next page of a go on the same site
    /// ([`Imports::navigate`]); a page that is measured cannot be kept. With
    /// `browse`, the person browses the site in the window and each page they
    /// open is read once (see the module's notes); the window is never moved.
    /// With `blank_first`, the window opens on an empty page, and the caller
    /// moves it to `url` once it has set up what it watches (an offline copy
    /// of the site, see `offline/keep.rs`), so no answer of the page is missed.
    #[cfg(desktop)]
    #[allow(clippy::too_many_arguments)]
    pub fn open<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        url: &str,
        reader: String,
        measure: Option<String>,
        keep: bool,
        browse: bool,
        blank_first: bool,
    ) -> Result<(), String> {
        let start = allowed_page_url(url)
            .ok_or_else(|| "Only https web addresses can be imported from.".to_owned())?;
        check_reader(&reader)?;
        if (keep || browse) && measure.is_some() {
            return Err(
                "A page whose map picture is measured cannot be kept open for the next page."
                    .to_owned(),
            );
        }
        #[cfg(not(feature = "downloads"))]
        if measure.is_some() {
            return Err("This app does not measure map pictures from pages.".to_owned());
        }
        #[cfg(feature = "downloads")]
        let measure = measure
            .map(|step| {
                crate::pagemeasure::Measuring::new(
                    step,
                    format!("__atlasMeasure{:016x}", rand_u64()),
                    crate::activity::ActivityLog::global(),
                )
            })
            .transpose()?;
        self.close(app);
        let key = format!("__atlasImport{:016x}", rand_u64());
        #[cfg(feature = "downloads")]
        let watch = measure.as_ref().map(|measuring| measuring.watch_script());
        #[cfg(feature = "downloads")]
        let id = {
            use std::sync::atomic::{AtomicU64, Ordering};
            static NEXT: AtomicU64 = AtomicU64::new(1);
            NEXT.fetch_add(1, Ordering::Relaxed)
        };
        *lock(&self.session) = Some(Session {
            reader,
            loading: true,
            key,
            #[cfg(feature = "downloads")]
            measure: measure.map(|measuring| Measure {
                measuring,
                data: None,
                id,
            }),
            #[cfg(feature = "downloads")]
            id,
            kept: if browse {
                Some(Visit::browsing(start.clone()))
            } else {
                keep.then(|| Visit::new(start.clone()))
            },
            read_origin: None,
            waits: WaitNotes::default(),
        });

        let navigation_start = start.clone();
        let session = Arc::clone(&self.session);
        let title = window_title(browse, start.host_str().unwrap_or_default(), self.slot);
        let first = if blank_first {
            "about:blank"
                .parse()
                .map_err(|_| "Could not open the page window.".to_owned())?
        } else {
            start
        };
        let builder =
            WebviewWindowBuilder::new(app, self.label.clone(), WebviewUrl::External(first))
                .title(title)
                .inner_size(1100.0, 760.0)
                .center()
                // A window of several open at once does not take the focus
                // from what the person is doing; it asks for attention when
                // a page waits for them.
                .focused(self.slot == 0)
                .incognito(true)
                .on_navigation(move |next| {
                    // The empty page a window opens on before it goes to its page.
                    if blank_first && next.as_str() == "about:blank" {
                        return true;
                    }
                    let allowed = same_site(&navigation_start, next);
                    if !allowed {
                        crate::activity::warn(
                            crate::activity::Area::Import,
                            format!(
                                "The import window stays on its site; not opening {}{}",
                                next.origin().ascii_serialization(),
                                next.path()
                            ),
                        );
                    }
                    allowed
                })
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .on_download(|_, event| !matches!(event, DownloadEvent::Requested { .. }))
                .on_page_load(move |_, payload| {
                    if let Some(session) = lock(&session).as_mut() {
                        let started = matches!(payload.event(), PageLoadEvent::Started);
                        session.loading = started;
                        if let Some(visit) = session.kept.as_mut() {
                            visit.page_load(started, payload.url(), Instant::now());
                        }
                    }
                });
        // On Windows, WebView2 slows the timers of a page whose window is
        // hidden, minimised or covered (to about once a minute after a few
        // minutes), and a page read in a job may wait behind other windows
        // for long: page windows run without that slowing. Browser arguments
        // other than the app window's need a data folder of their own; every
        // page window shares this one (they are private windows anyway).
        // Under the Windows window tests every window keeps the main
        // window's settings instead (see `webdriver_started`).
        let builder = match page_window_data(app) {
            Some(folder) if cfg!(windows) && !crate::webdriver_started() => builder
                .data_directory(folder)
                .additional_browser_args(PAGE_WINDOW_BROWSER_ARGS),
            _ => crate::with_webview2_env_args(builder),
        };
        // A page's map only loads the images in its view: as large as the
        // screen allows while it is measured.
        #[cfg(feature = "downloads")]
        let builder = match &watch {
            Some(script) => builder
                .inner_size(1600.0, 1000.0)
                .maximized(true)
                .initialization_script(script),
            None => builder,
        };
        match builder.build() {
            Ok(window) => {
                // Windows open at once each sit a step from the one before.
                let offset = cascade_offset(self.slot);
                if offset > 0.0 {
                    if let (Ok(at), Ok(scale)) = (window.outer_position(), window.scale_factor()) {
                        #[allow(clippy::cast_possible_truncation)]
                        let step = (offset * scale).round() as i32;
                        let _ = window
                            .set_position(tauri::PhysicalPosition::new(at.x + step, at.y + step));
                    }
                }
            }
            Err(error) => {
                lock(&self.session).take();
                return Err(format!("Could not open the page window: {error}"));
            }
        }
        Ok(())
    }

    /// Moves a kept import window to the next page of the go, `url`, on the
    /// same site, to be read with `reader`. The window is not focused, not
    /// brought to the front and not un-minimized. Nothing of the page it
    /// showed is read for the new one (see [`Visit`]). When the person has
    /// closed the window, nothing is opened and the answer says so.
    #[cfg(desktop)]
    pub fn navigate<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        url: &str,
        reader: String,
    ) -> Result<Navigated, String> {
        let next = allowed_page_url(url)
            .ok_or_else(|| "Only https web addresses can be imported from.".to_owned())?;
        check_reader(&reader)?;
        let Some(window) = app.get_webview_window(&self.label) else {
            return if lock(&self.session).take().is_some() {
                Ok(Navigated::Closed)
            } else {
                Err("No page window is open.".to_owned())
            };
        };
        {
            let mut guard = lock(&self.session);
            let session = guard
                .as_mut()
                .ok_or_else(|| "No page window is open.".to_owned())?;
            let visit = session
                .kept
                .as_mut()
                .ok_or_else(|| "The page window is not kept for the next page.".to_owned())?;
            // The person browses: the app never moves the window.
            if visit.browse {
                return Err(
                    "The person browses in this window, so this app does not move it.".to_owned(),
                );
            }
            // The window stays on its site; another site gets a window of its own.
            if !same_site(&visit.start, &next) {
                return Err(
                    "The next page is on another site, so it is not opened in this window."
                        .to_owned(),
                );
            }
            visit.next(next.clone());
            session.reader = reader;
            session.key = format!("__atlasImport{:016x}", rand_u64());
            session.loading = true;
            session.read_origin = None;
        }
        // Asking for the person's attention ends with the page it was for.
        stop_attention(&window);
        window
            .navigate(next)
            .map_err(|error| format!("Could not move the page window to the next page: {error}"))?;
        Ok(Navigated::Navigated)
    }

    /// Asks the page for its data once; once it has been read, measures the
    /// map's picture from the page one step at a time when that was asked for.
    pub async fn poll<R: Runtime>(&self, app: &AppHandle<R>) -> PollResult {
        #[cfg(feature = "downloads")]
        if let Some(result) = self.poll_measuring(app).await {
            return result;
        }
        let Some(window) = app.get_webview_window(&self.label) else {
            return if lock(&self.session).take().is_some() {
                PollResult::Closed
            } else {
                PollResult::Failed {
                    message: "No page is open.".to_owned(),
                }
            };
        };
        let Some((reader, key, loading, kept, browse)) =
            lock(&self.session).as_ref().map(|session| {
                (
                    session.reader.clone(),
                    session.key.clone(),
                    session.loading,
                    session.kept.is_some(),
                    session.kept.as_ref().is_some_and(|visit| visit.browse),
                )
            })
        else {
            return PollResult::Failed {
                message: "No page is open.".to_owned(),
            };
        };
        // A kept window is read only once the page asked for has loaded; a
        // page the person browsed to, only once.
        if kept && !self.kept_readable() {
            return PollResult::Waiting {
                // A browsed page read waits for the person, not for a load.
                loading: !browse || loading,
                note: None,
                attention: false,
            };
        }
        let answer = match evaluate(&window, reader_script(&reader, &key)).await {
            None => {
                let note = self.note(&window, Heard::Nothing);
                return self.waiting(&window, loading, note);
            }
            Some(result) => decode_string(&result)
                .and_then(|text| serde_json::from_str::<ReaderAnswer>(&text).ok()),
        };
        let (length, address, origin) = match answer {
            None => {
                let note = self.note(&window, Heard::Unreadable);
                return self.waiting(&window, loading, note);
            }
            Some(ReaderAnswer::Waiting { note, origin }) => {
                self.answered_from(origin);
                let note = self.note(&window, Heard::Reader(note));
                return self.waiting(&window, loading, note);
            }
            Some(ReaderAnswer::Failed { message }) => {
                return PollResult::Failed {
                    message: if message == "too large" {
                        "The page holds more data than a map can have.".to_owned()
                    } else {
                        "The page's data could not be read as JSON.".to_owned()
                    },
                }
            }
            Some(ReaderAnswer::Ready {
                length,
                address,
                origin,
            }) => (length, address, origin),
        };
        // A kept window's data counts only from the page asked for.
        let (address, forwarded) = if kept {
            let checked = {
                let mut guard = lock(&self.session);
                let Some(visit) = guard.as_mut().and_then(|session| session.kept.as_mut()) else {
                    return PollResult::Failed {
                        message: "No page is open.".to_owned(),
                    };
                };
                let parsed = address.as_deref().and_then(|text| Url::parse(text).ok());
                match parsed {
                    Some(parsed)
                        if visit.readable(Instant::now()) && visit.data_ok(&parsed, origin) =>
                    {
                        let forwarded = !visit.address_ok(&parsed);
                        visit.read = Some(parsed);
                        visit.origin = origin.or(visit.origin);
                        Ok((address, forwarded))
                    }
                    _ => Err((!visit.readable(Instant::now()), visit.attention)),
                }
            };
            match checked {
                Ok(found) => found,
                Err((loading, attention)) => {
                    let _ = window.eval(format!("delete window[{key:?}];"));
                    let note = self.note(&window, Heard::Shell(OTHER_PAGE_NOTE));
                    return PollResult::Waiting {
                        loading,
                        note,
                        attention,
                    };
                }
            }
        } else {
            (None, false)
        };
        let data = match pull(&window, &key, length).await {
            Ok(data) => data,
            Err(Pulled::Changed) => {
                return PollResult::Waiting {
                    loading,
                    note: self.note(&window, Heard::Shell(CHANGED_NOTE)),
                    attention: false,
                }
            }
            Err(Pulled::TooLarge) => {
                return PollResult::Failed {
                    message: "The page holds more data than a map can have.".to_owned(),
                }
            }
        };
        let _ = window.eval(format!("delete window[{key:?}];"));
        if serde_json::from_str::<serde::de::IgnoredAny>(&data).is_err() {
            return PollResult::Failed {
                message: "The page's data could not be read as JSON.".to_owned(),
            };
        }
        if let Some(session) = lock(&self.session).as_mut() {
            session.read_origin = origin;
        }
        #[cfg(feature = "downloads")]
        {
            let mut session = lock(&self.session);
            if let Some(measure) = session
                .as_mut()
                .and_then(|session| session.measure.as_mut())
            {
                measure.data = Some(data);
                return PollResult::Measuring {
                    steps: 0,
                    presses: 0,
                };
            }
        }
        if kept {
            // The attention asked for, if it was, is no longer needed.
            stop_attention(&window);
        }
        PollResult::Ready {
            data,
            page: None,
            address,
            forwarded,
        }
    }

    /// Notes the document a kept window's reader answered from with no
    /// data yet, by when it was made, when it is not the page before's: the
    /// next page is then never read from it.
    fn answered_from(&self, origin: Option<f64>) {
        if let Some(visit) = lock(&self.session)
            .as_mut()
            .and_then(|session| session.kept.as_mut())
        {
            if origin.is_some() && origin != visit.before_origin && visit.readable(Instant::now()) {
                visit.origin = origin;
            }
        }
    }

    /// Whether the reader may run on the page a kept window was asked for.
    fn kept_readable(&self) -> bool {
        let now = Instant::now();
        lock(&self.session)
            .as_ref()
            .and_then(|session| session.kept.as_ref())
            .is_some_and(|visit| visit.readable(now))
    }

    /// Why the page the window shows gives no data, from what this poll
    /// heard (see [`WaitNotes`]). The first time a note is said of a page,
    /// it goes to the activity log, with the page's origin and path only.
    fn note<R: Runtime>(&self, window: &WebviewWindow<R>, heard: Heard) -> Option<String> {
        let page = window.url().ok().map(|url| page_of(&url));
        let (note, line) = match lock(&self.session).as_mut() {
            Some(session) => {
                let note = session.waits.heard(page, heard);
                let line = note
                    .as_deref()
                    .and_then(|note| session.waits.log_line(note));
                (note, line)
            }
            None => (WaitNotes::default().heard(page, heard), None),
        };
        if let Some(line) = line {
            crate::activity::info(crate::activity::Area::Import, line);
        }
        note
    }

    /// The data is not there yet. A kept window's page that has loaded and
    /// given no data for a while asks for the person's attention, once: in
    /// the task bar or the dock, without taking the focus, coming to the
    /// front or being un-minimized.
    fn waiting<R: Runtime>(
        &self,
        window: &WebviewWindow<R>,
        loading: bool,
        note: Option<String>,
    ) -> PollResult {
        let (due, attention) = match lock(&self.session)
            .as_mut()
            .and_then(|session| session.kept.as_mut())
        {
            Some(visit) => (visit.attention_due(Instant::now()), visit.attention),
            None => (false, false),
        };
        if due {
            ask_attention(window);
        }
        PollResult::Waiting {
            loading,
            note,
            attention,
        }
    }

    /// One poll of a page whose data has been read and whose map picture is
    /// being measured; None when that is not the case.
    #[cfg(feature = "downloads")]
    async fn poll_measuring<R: Runtime>(&self, app: &AppHandle<R>) -> Option<PollResult> {
        use crate::pagemeasure::Progress;
        let (mut measure, data) = {
            let mut session = lock(&self.session);
            let slot = &mut session.as_mut()?.measure;
            slot.as_ref()?.data.as_ref()?;
            let mut measure = slot.take()?;
            let data = measure.data.take()?;
            (measure, data)
        };
        let now = std::time::Instant::now();
        let Some(window) = app.get_webview_window(&self.label) else {
            // Closed while it was measured: the data, and what was seen.
            lock(&self.session).take();
            return Some(PollResult::Ready {
                data,
                page: Some(measure.measuring.closed(now)),
                address: None,
                forwarded: false,
            });
        };
        let size = window.inner_size().ok().map(|size| {
            let scale = window.scale_factor().unwrap_or(1.0).max(0.1);
            (
                (f64::from(size.width) / scale).round() as u32,
                (f64::from(size.height) / scale).round() as u32,
            )
        });
        match measure.measuring.advance(&window, now, size).await {
            // The session goes on, with the data handed over.
            Progress::Finished(observations) => Some(PollResult::Ready {
                data,
                page: Some(observations),
                address: None,
                forwarded: false,
            }),
            Progress::Measuring { steps, presses } => {
                if let Some(current) = lock(&self.session)
                    .as_mut()
                    .filter(|current| current.measure.is_none() && current.id == measure.id)
                {
                    measure.data = Some(data);
                    current.measure = Some(measure);
                }
                Some(PollResult::Measuring { steps, presses })
            }
        }
    }

    /// Runs `script`, the source of a function taking one argument, once
    /// in the page whose data was read last, with `argument`, and returns
    /// what the function returned as JSON text: for what an importer reads
    /// from a page besides its data (its style sheets, `styleReader` in the
    /// contract). It runs only while the window still shows the document
    /// the data was read from (by its time origin, which no two documents
    /// share); then, and when the function gives nothing, throws or gives
    /// more than page data may be, the answer is none. Like a reader, it
    /// cannot call the app, and the page cannot call it.
    pub async fn run_once<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        script: &str,
        argument: &serde_json::Value,
    ) -> Result<Option<String>, String> {
        check_reader(script)?;
        let argument = serde_json::to_string(argument).map_err(|error| error.to_string())?;
        if argument.len() > MAX_ARGUMENT_CHARS {
            return Err("The script's argument is too large.".to_owned());
        }
        let Some(window) = app.get_webview_window(&self.label) else {
            return Ok(None);
        };
        let Some(origin) = lock(&self.session)
            .as_ref()
            .and_then(|session| session.read_origin)
        else {
            return Ok(None);
        };
        let key = format!("__atlasOnce{:016x}", rand_u64());
        let answer = evaluate(&window, once_script(script, &argument, origin, &key))
            .await
            .and_then(|result| decode_string(&result))
            .and_then(|text| serde_json::from_str::<OnceAnswer>(&text).ok());
        let Some(OnceAnswer::Ready { length }) = answer else {
            return Ok(None);
        };
        let data = pull(&window, &key, length).await.ok();
        let _ = window.eval(format!("delete window[{key:?}];"));
        Ok(data.filter(|data| serde_json::from_str::<serde::de::IgnoredAny>(data).is_ok()))
    }

    /// Whether an import window is open: a session is reading pages.
    #[cfg_attr(not(feature = "downloads"), allow(dead_code))]
    pub fn is_open(&self) -> bool {
        lock(&self.session).is_some() || lock(&self.workers).values().any(Self::is_open)
    }

    /// Brings this window to the front, at the person's request ("Show its
    /// window" on a job that needs them): out of the task bar if it was
    /// minimised, shown and focused. False when it is not open.
    pub fn show<R: Runtime>(&self, app: &AppHandle<R>) -> bool {
        let Some(window) = app.get_webview_window(&self.label) else {
            return false;
        };
        #[cfg(desktop)]
        {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
        #[cfg(mobile)]
        let _ = window;
        true
    }

    /// Closes this window, if it is open. The windows of other slots stay:
    /// each belongs to a session or job of its own, which closes it.
    pub fn close<R: Runtime>(&self, app: &AppHandle<R>) {
        lock(&self.session).take();
        if let Some(window) = app.get_webview_window(&self.label) {
            let _ = window.destroy();
        }
    }
}

/// What moving a kept window to the next page did.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(mobile, allow(dead_code))]
pub enum Navigated {
    /// The window is on its way to the next page.
    Navigated,
    /// The person had closed the window: nothing was opened.
    Closed,
}

/// Checks the importer's page reader before it is run in a page.
#[cfg_attr(mobile, allow(dead_code))]
fn check_reader(reader: &str) -> Result<(), String> {
    if reader.is_empty() || reader.len() > MAX_READER_CHARS {
        return Err("The importer's page reader is not usable.".to_owned());
    }
    Ok(())
}

/// Asks for the person's attention in the window's task bar button or dock
/// icon until they look at it. It never focuses, raises or un-minimizes it.
#[cfg(desktop)]
fn ask_attention<R: Runtime>(window: &WebviewWindow<R>) {
    let _ = window.request_user_attention(Some(UserAttentionType::Critical));
}

/// Stops asking for the person's attention, where the platform can.
#[cfg(desktop)]
fn stop_attention<R: Runtime>(window: &WebviewWindow<R>) {
    let _ = window.request_user_attention(None);
}

/// No import window on Android.
#[cfg(mobile)]
fn ask_attention<R: Runtime>(_window: &WebviewWindow<R>) {}

/// No import window on Android.
#[cfg(mobile)]
fn stop_attention<R: Runtime>(_window: &WebviewWindow<R>) {}

/// A random number for the page data's name, from the standard library's
/// randomly seeded hasher.
#[cfg_attr(mobile, allow(dead_code))]
fn rand_u64() -> u64 {
    use std::hash::{BuildHasher, RandomState};
    RandomState::new().hash_one(std::time::SystemTime::now())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    #[test]
    fn windows_open_at_once_do_not_hide_one_another() {
        // The import window itself sits in the centre; each slot a step further.
        assert!(cascade_offset(0).abs() < f64::EPSILON);
        let offsets: Vec<f64> = (1..=7).map(cascade_offset).collect();
        assert!(offsets.windows(2).all(|pair| pair[1] > pair[0]));
        assert!(offsets.iter().all(|offset| *offset > 0.0));
        assert_eq!(
            window_title(false, "wiki.example.org", 0),
            "Add a map \u{2013} wiki.example.org"
        );
        assert_eq!(
            window_title(false, "wiki.example.org", 3),
            "Add a map \u{2013} wiki.example.org (window 3)"
        );
    }

    #[test]
    fn each_slot_has_a_window_of_its_own_and_closing_one_leaves_the_others() {
        let imports = Imports::default();
        let one = imports.for_slot(Some(1));
        let two = imports.for_slot(Some(2));
        assert_eq!(imports.label, IMPORT_WINDOW);
        assert_eq!(one.label, "import-1");
        assert_eq!(two.label, "import-2");
        assert_eq!((one.slot, two.slot), (1, 2));
        // The same slot is the same window and session.
        assert!(Arc::ptr_eq(
            &imports.for_slot(Some(1)).session,
            &one.session
        ));
        assert!(!Arc::ptr_eq(&one.session, &two.session));
        assert!(!Arc::ptr_eq(&imports.session, &one.session));
    }

    #[test]
    fn accepts_https_and_loopback_pages_only() {
        assert!(allowed_page_url("https://maps.example.com/game/map?x=1").is_some());
        assert!(allowed_page_url(" http://127.0.0.1:4432/demo-maps/a/b ").is_some());
        assert!(allowed_page_url("http://localhost/x").is_some());
        for bad in [
            "http://example.com/",
            "http://127.0.0.2/",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,hi",
            "https://user:pass@example.com/",
            "atlas-pack://localhost/demo/manifest.json",
            "tauri://localhost/",
            "nonsense",
        ] {
            assert!(allowed_page_url(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn keeps_navigation_on_the_site() {
        let start = url("https://www.example.com/game/maps/one");
        for ok in [
            "https://www.example.com/game/maps/two",
            "https://example.com/login",
            "https://cdn.example.com/check",
            "about:blank",
            "about:srcdoc",
        ] {
            assert!(same_site(&start, &url(ok)), "{ok}");
        }
        for bad in [
            "http://www.example.com/",
            "https://example.com.evil.net/",
            "https://notexample.com/",
            "https://other.org/",
            "file:///etc/passwd",
            "atlas-pack://localhost/demo/manifest.json",
            "javascript:alert(1)",
            "data:text/html,hi",
        ] {
            assert!(!same_site(&start, &url(bad)), "{bad}");
        }
        let local = url("http://127.0.0.1:4432/demo-maps/a/b");
        assert!(same_site(&local, &url("http://127.0.0.1:4432/other")));
        assert!(!same_site(&local, &url("http://localhost:4432/other")));
        assert!(!same_site(&local, &url("https://example.com/")));
    }

    #[test]
    fn builds_scripts_that_always_return_strings() {
        let script = reader_script("function () { return 1; }", "__atlasImport1");
        assert!(script.contains("JSON.stringify({ state: 'waiting', origin: origin })"));
        assert!(script.contains("performance.timeOrigin"));
        assert!(script.contains("\"__atlasImport1\""));
        assert!(script.contains("catch (error)"));
        let slice = slice_script("__atlasImport1", 5);
        assert!(slice.contains("text.slice(5, end)"));
    }

    #[test]
    fn runs_a_script_once_only_in_the_document_read() {
        let script = once_script(
            "function (marks) { return marks; }",
            r#"["12-a"]"#,
            1_731_594_012_345.5,
            "__atlasOnce1",
        );
        // Another document answers `other`, before the function runs.
        assert!(script.contains(
            "if (origin !== 1731594012345.5) return JSON.stringify({ state: 'other' });"
        ));
        assert!(script.contains(r#"(function (marks) { return marks; })(["12-a"])"#));
        assert!(script.contains("\"__atlasOnce1\""));
        assert!(script.contains("catch (error)"));
        assert!(matches!(
            serde_json::from_str::<OnceAnswer>(r#"{"state":"ready","length":9}"#),
            Ok(OnceAnswer::Ready { length: 9 })
        ));
        assert!(matches!(
            serde_json::from_str::<OnceAnswer>(r#"{"state":"other"}"#),
            Ok(OnceAnswer::Other)
        ));
        assert!(serde_json::from_str::<OnceAnswer>(r#"{"state":"pwned"}"#).is_err());
    }

    #[test]
    fn decodes_answers() {
        assert_eq!(
            decode_string(r#""{\"state\":\"waiting\"}""#).as_deref(),
            Some(r#"{"state":"waiting"}"#)
        );
        assert_eq!(decode_string(""), None);
        assert_eq!(decode_string("null"), None);
        assert_eq!(decode_string("{}"), None);
        assert!(matches!(
            serde_json::from_str::<ReaderAnswer>(r#"{"state":"ready","length":5}"#),
            Ok(ReaderAnswer::Ready {
                length: 5,
                address: None,
                origin: None
            })
        ));
        assert!(matches!(
            serde_json::from_str::<ReaderAnswer>(
                r#"{"state":"ready","length":5,"address":null,"origin":1731594012345.5}"#
            ),
            Ok(ReaderAnswer::Ready { origin: Some(origin), .. }) if origin == 1_731_594_012_345.5
        ));
        assert!(matches!(
            serde_json::from_str::<ReaderAnswer>(r#"{"state":"waiting","origin":null}"#),
            Ok(ReaderAnswer::Waiting {
                note: None,
                origin: None
            })
        ));
        assert!(matches!(
            serde_json::from_str::<ReaderAnswer>(r#"{"state":"waiting","note":"x","origin":7}"#),
            Ok(ReaderAnswer::Waiting { note: Some(_), origin: Some(origin) }) if origin == 7.0
        ));
        assert!(matches!(
            serde_json::from_str::<ReaderAnswer>(
                r#"{"state":"ready","length":5,"address":"https://wiki.example.org/wiki/A"}"#
            ),
            Ok(ReaderAnswer::Ready { length: 5, address: Some(address), origin: None })
                if address == "https://wiki.example.org/wiki/A"
        ));
        assert!(serde_json::from_str::<ReaderAnswer>(r#"{"state":"pwned"}"#).is_err());
        assert!(reader_script("function () { return 1; }", "__atlasImport1")
            .contains("address: String(location.href)"));
    }

    #[test]
    fn says_what_a_poll_found_in_the_shape_the_web_app_reads() {
        let waiting = PollResult::Waiting {
            loading: false,
            note: None,
            attention: true,
        };
        assert_eq!(
            serde_json::to_value(waiting).unwrap(),
            serde_json::json!({ "state": "waiting", "loading": false, "note": null, "attention": true })
        );
        let ready = PollResult::Ready {
            data: "{}".to_owned(),
            page: None,
            address: None,
            forwarded: false,
        };
        assert_eq!(
            serde_json::to_value(ready).unwrap(),
            serde_json::json!({ "state": "ready", "data": "{}" })
        );
        let kept = PollResult::Ready {
            data: "{}".to_owned(),
            page: None,
            address: Some("https://wiki.example.org/wiki/B".to_owned()),
            forwarded: false,
        };
        assert_eq!(
            serde_json::to_value(kept).unwrap(),
            serde_json::json!({ "state": "ready", "data": "{}", "address": "https://wiki.example.org/wiki/B" })
        );
        let forwarded = PollResult::Ready {
            data: "{}".to_owned(),
            page: None,
            address: Some("https://wiki.example.org/wiki/A#B".to_owned()),
            forwarded: true,
        };
        assert_eq!(
            serde_json::to_value(forwarded).unwrap(),
            serde_json::json!({ "state": "ready", "data": "{}", "address": "https://wiki.example.org/wiki/A#B", "forwarded": true })
        );
        assert_eq!(
            serde_json::to_value(Navigated::Navigated).unwrap(),
            serde_json::json!("navigated")
        );
        assert_eq!(
            serde_json::to_value(Navigated::Closed).unwrap(),
            serde_json::json!("closed")
        );
    }

    #[test]
    fn names_a_page_by_its_origin_and_path_only() {
        assert_eq!(
            page_of(&url(
                "https://wiki.example.org/wiki/Old_Name?ticket=1#Tides"
            )),
            "https://wiki.example.org/wiki/Old_Name"
        );
        assert_eq!(
            page_of(&url("http://127.0.0.1:4432/demo-maps/a")),
            "http://127.0.0.1:4432/demo-maps/a"
        );
    }

    #[test]
    fn says_why_a_page_waits_and_keeps_the_readers_reason() {
        let page = || Some("https://wiki.example.org/wiki/A".to_owned());
        let mut waits = WaitNotes::default();
        // The reader said nothing: no reason, and a page that does not answer gets the shell's.
        assert_eq!(waits.heard(page(), Heard::Reader(None)), None);
        assert_eq!(
            waits.heard(page(), Heard::Nothing).as_deref(),
            Some("the page did not answer the reader within 10 seconds")
        );
        assert_eq!(
            waits.heard(page(), Heard::Unreadable).as_deref(),
            Some(UNREADABLE_NOTE)
        );
        // The reader's reason is never hidden by a later poll the page did not answer.
        let reason = "The page names /wiki/B as its own address, but the window shows /wiki/A.";
        assert_eq!(
            waits
                .heard(page(), Heard::Reader(Some(reason.to_owned())))
                .as_deref(),
            Some(reason)
        );
        assert_eq!(waits.heard(page(), Heard::Nothing).as_deref(), Some(reason));
        assert_eq!(
            waits.heard(page(), Heard::Unreadable).as_deref(),
            Some(reason)
        );
        // The shell's own reasons after the reader answered stand as they are.
        assert_eq!(
            waits
                .heard(page(), Heard::Shell(OTHER_PAGE_NOTE))
                .as_deref(),
            Some(OTHER_PAGE_NOTE)
        );
        // Once the reader says nothing again, its reason is gone.
        assert_eq!(waits.heard(page(), Heard::Reader(None)), None);
        assert_eq!(
            waits.heard(page(), Heard::Nothing).as_deref(),
            Some("the page did not answer the reader within 10 seconds")
        );
        // On another page nothing said of the page before counts.
        waits.heard(page(), Heard::Reader(Some(reason.to_owned())));
        assert_eq!(
            waits
                .heard(
                    Some("https://wiki.example.org/wiki/B".to_owned()),
                    Heard::Nothing
                )
                .as_deref(),
            Some("the page did not answer the reader within 10 seconds")
        );
    }

    #[test]
    fn logs_each_reason_once_per_page() {
        let a = || Some("https://wiki.example.org/wiki/A".to_owned());
        let mut waits = WaitNotes::default();
        let reason = "The page’s title looks like that of a check page: \"Saltmarsh\".";
        waits.heard(a(), Heard::Reader(Some(reason.to_owned())));
        assert_eq!(
            waits.log_line(reason).as_deref(),
            Some(
                "The page window is waiting on https://wiki.example.org/wiki/A. Why it waits: \
                 The page’s title looks like that of a check page: \"Saltmarsh\"."
            )
        );
        // Not on every poll.
        waits.heard(a(), Heard::Reader(Some(reason.to_owned())));
        assert_eq!(waits.log_line(reason), None);
        // Another reason of the same page, once.
        waits.heard(a(), Heard::Shell(OTHER_PAGE_NOTE));
        assert!(waits.log_line(OTHER_PAGE_NOTE).is_some());
        assert_eq!(waits.log_line(OTHER_PAGE_NOTE), None);
        // At most a few of one page.
        assert!(waits.log_line("one").is_some());
        assert!(waits.log_line("two").is_some());
        assert_eq!(waits.log_line("three"), None);
        // The same reason of the next page, again.
        waits.heard(
            Some("https://wiki.example.org/wiki/B".to_owned()),
            Heard::Reader(Some(reason.to_owned())),
        );
        assert!(waits
            .log_line(reason)
            .is_some_and(|line| line.contains("https://wiki.example.org/wiki/B.")));
        // A page the window cannot name.
        let mut unnamed = WaitNotes::default();
        unnamed.heard(None, Heard::Nothing);
        assert!(unnamed
            .log_line(&unanswered_note())
            .is_some_and(|line| line.starts_with("The page window is waiting on a page.")));
    }

    const A: &str = "https://wiki.example.org/wiki/A";
    const B: &str = "https://wiki.example.org/wiki/B";

    /// A kept window that read page A and was then told to go to B.
    fn moved_to_b(at: Instant) -> Visit {
        let mut visit = Visit::new(url(A));
        visit.page_load(true, &url(A), at);
        visit.page_load(false, &url(A), at);
        assert!(visit.readable(at));
        visit.read = Some(url(A));
        visit.next(url(B));
        visit
    }

    /// A kept window that read page A from the document made at `origin`.
    fn read_a_made_at(origin: f64, at: Instant) -> Visit {
        let mut visit = Visit::new(url(A));
        visit.page_load(true, &url(A), at);
        visit.page_load(false, &url(A), at);
        assert!(visit.data_ok(&url(A), Some(origin)));
        visit.read = Some(url(A));
        visit.origin = Some(origin);
        visit
    }

    #[test]
    fn reads_the_first_page_only_once_it_has_loaded() {
        let at = Instant::now();
        let mut visit = Visit::new(url(A));
        assert!(!visit.readable(at));
        // A load that ends without having started for this page does not count.
        visit.page_load(false, &url(A), at);
        assert!(!visit.readable(at));
        visit.page_load(true, &url(A), at);
        assert!(!visit.readable(at));
        visit.page_load(false, &url(A), at);
        assert!(visit.readable(at));
    }

    #[test]
    fn never_reads_the_page_shown_before_after_moving() {
        let at = Instant::now();
        let mut visit = moved_to_b(at);
        // Straight after the move the window still shows A: not readable.
        assert!(!visit.readable(at));
        // A late end of A's load, or a new load of A, does not count for B.
        visit.page_load(false, &url(A), at);
        assert!(!visit.readable(at));
        visit.page_load(true, &url(A), at);
        visit.page_load(false, &url(A), at);
        assert!(!visit.readable(at));
        assert!(!visit.address_ok(&url(A)));
        assert!(!visit.address_ok(&url("https://wiki.example.org/wiki/A#Section")));
        // B's own load.
        visit.page_load(true, &url(B), at);
        assert!(!visit.readable(at));
        visit.page_load(false, &url(B), at);
        assert!(visit.readable(at));
        assert!(visit.address_ok(&url(B)));
        assert!(visit.address_ok(&url("https://wiki.example.org/wiki/B#History")));
    }

    #[test]
    fn reads_a_name_the_site_shows_at_the_address_of_the_page_before() {
        let at = Instant::now();
        // A was read from the document made at 100; the window is told to go
        // to B, a second name of A, which the site shows at A's address.
        let section = url("https://wiki.example.org/wiki/A#B");
        let mut visit = read_a_made_at(100.0, at);
        visit.next(url(B));
        assert_eq!(visit.before_origin, Some(100.0));
        // Until a load of B has started, A's address is A: its late events
        // do not count, and nothing read there does, whatever the document.
        visit.page_load(false, &section, at);
        assert!(!visit.readable(at));
        assert!(!visit.data_ok(&section, Some(100.0)));
        assert!(!visit.data_ok(&section, Some(200.0)));
        assert!(!visit.data_ok(&section, None));
        // B's load starts at its own address and ends at A's, where the
        // page has moved the address to.
        visit.page_load(true, &url(B), at);
        assert!(!visit.readable(at));
        visit.page_load(false, &section, at);
        assert!(visit.readable(at));
        // The new document counts at A's address; A's own document never.
        assert!(visit.data_ok(&section, Some(200.0)));
        assert!(visit.data_ok(&url(A), Some(200.0)));
        assert!(visit.data_ok(&section, None));
        assert!(!visit.data_ok(&section, Some(100.0)));
        assert!(!visit.data_ok(&url(A), Some(100.0)));
        // Still never another site, nor anything but a web page.
        assert!(!visit.data_ok(&url("https://other.example.net/wiki/A"), Some(200.0)));
        assert!(!visit.data_ok(&url("about:blank"), Some(200.0)));
        // A check that loads the page again at A's address waits for its end.
        visit.page_load(true, &section, at);
        assert!(!visit.readable(at));
        visit.page_load(false, &section, at + Duration::from_secs(1));
        assert!(visit.readable(at));
        // Asked for attention like any page that gives no data.
        assert!(visit.attention_due(at + Duration::from_secs(1) + ATTENTION_AFTER));
    }

    #[test]
    fn reads_the_page_before_asked_for_again_under_another_name_and_back() {
        let at = Instant::now();
        // A, then its second name B (read at A's address), then A itself.
        let section = url("https://wiki.example.org/wiki/A#B");
        let mut visit = read_a_made_at(100.0, at);
        visit.next(url(B));
        visit.page_load(true, &url(B), at);
        visit.page_load(false, &section, at);
        assert!(visit.data_ok(&section, Some(200.0)));
        visit.read = Some(section.clone());
        visit.origin = Some(200.0);
        visit.next(url(A));
        assert_eq!(visit.before, vec![url(B), section.clone()]);
        assert_eq!(visit.before_origin, Some(200.0));
        // The page asked for is A, so A's address is right, but not from
        // the document B was read from.
        assert!(visit.address_ok(&url(A)));
        visit.page_load(true, &url(A), at);
        visit.page_load(false, &url(A), at);
        assert!(visit.readable(at));
        assert!(visit.data_ok(&url(A), Some(300.0)));
        // A page that never answered keeps the document before it in mind.
        visit.next(url("https://wiki.example.org/wiki/C"));
        assert_eq!(visit.before_origin, Some(200.0));
    }

    #[test]
    fn a_browsed_window_never_counts_the_page_before() {
        let at = Instant::now();
        let mut visit = Visit::browsing(url(A));
        visit.page_load(true, &url(A), at);
        visit.page_load(false, &url(A), at);
        visit.read = Some(url(A));
        visit.page_load(true, &url(B), at);
        visit.page_load(false, &url(B), at);
        assert!(visit.data_ok(&url(B), Some(200.0)));
        assert!(!visit.data_ok(&url(A), Some(200.0)));
    }

    #[test]
    fn allows_the_sites_own_redirects_on_the_same_site_only() {
        let at = Instant::now();
        let mut visit = moved_to_b(at);
        // The site leads from B to another of its pages.
        let redirected = url("https://wiki.example.org/wiki/B_(page)");
        visit.page_load(true, &redirected, at);
        visit.page_load(false, &redirected, at);
        assert!(visit.readable(at));
        assert!(visit.address_ok(&redirected));
        assert!(visit.address_ok(&url("https://www.wiki.example.org/wiki/Other")));
        // Never another site, and never anything but a web page.
        for bad in [
            "https://other.example.net/wiki/B",
            "http://wiki.example.org/wiki/B",
            "about:blank",
            "data:text/html,B",
        ] {
            assert!(!visit.address_ok(&url(bad)), "{bad}");
        }
        // A load of another site does not count as B's.
        let mut other = moved_to_b(at);
        other.page_load(true, &url("https://other.example.net/wiki/B"), at);
        other.page_load(false, &url("https://other.example.net/wiki/B"), at);
        assert!(!other.readable(at + UNFINISHED_AFTER * 4));
    }

    #[test]
    fn reads_a_page_whose_load_goes_on_without_finishing() {
        let at = Instant::now();
        let mut visit = moved_to_b(at);
        // Never while the window still shows the page before: no load of B has started.
        assert!(!visit.readable(at + UNFINISHED_AFTER * 100));
        // B's document is there, and what it loads besides never ends.
        visit.page_load(true, &url(B), at);
        assert!(!visit.readable(at));
        assert!(!visit.readable(at + UNFINISHED_AFTER - Duration::from_millis(1)));
        assert!(visit.readable(at + UNFINISHED_AFTER));
        assert!(visit.data_ok(&url(B), Some(2.0)));
        // A page that gives nothing after that asks for attention, as a loaded one does.
        assert!(!visit
            .attention_due(at + UNFINISHED_AFTER + ATTENTION_AFTER - Duration::from_millis(1)));
        assert!(visit.attention_due(at + UNFINISHED_AFTER + ATTENTION_AFTER));
        // A load that starts again (a check that reloads the page) waits anew.
        let again = at + UNFINISHED_AFTER * 2;
        visit.page_load(true, &url(B), again);
        assert!(!visit.readable(again + UNFINISHED_AFTER - Duration::from_millis(1)));
        assert!(visit.readable(again + UNFINISHED_AFTER));
        // A load that finishes is read at once.
        let mut quick = moved_to_b(at);
        quick.page_load(true, &url(B), at);
        quick.page_load(false, &url(B), at + Duration::from_millis(300));
        assert!(quick.readable(at + Duration::from_millis(300)));
        // The next page starts afresh.
        visit.read = Some(url(B));
        visit.next(url("https://wiki.example.org/wiki/C"));
        assert!(!visit.readable(again + UNFINISHED_AFTER * 100));
    }

    #[test]
    fn a_browsed_page_whose_load_goes_on_is_read_once_after_a_longer_while() {
        let at = Instant::now();
        let mut visit = Visit::browsing(url(A));
        visit.page_load(true, &url(A), at);
        visit.page_load(false, &url(A), at);
        visit.read = Some(url(A));
        // The person goes to B, whose load never finishes.
        visit.page_load(true, &url(B), at);
        assert!(!visit.readable(at + UNFINISHED_AFTER));
        assert!(!visit.readable(at + BROWSE_UNFINISHED_AFTER - Duration::from_millis(1)));
        assert!(visit.readable(at + BROWSE_UNFINISHED_AFTER));
        // Read once, and never attention: the person is there.
        visit.read = Some(url(B));
        assert!(!visit.readable(at + BROWSE_UNFINISHED_AFTER * 2));
        assert!(!visit.attention_due(at + BROWSE_UNFINISHED_AFTER + ATTENTION_AFTER * 2));
    }

    #[test]
    fn a_page_that_loads_again_waits_for_its_new_load() {
        let at = Instant::now();
        let mut visit = moved_to_b(at);
        visit.page_load(true, &url(B), at);
        visit.page_load(false, &url(B), at);
        assert!(visit.readable(at));
        // The site's check reloads the page once the person has answered it.
        visit.page_load(true, &url(B), at);
        assert!(!visit.readable(at));
        visit.page_load(false, &url(B), at + Duration::from_secs(1));
        assert!(visit.readable(at));
    }

    #[test]
    fn asks_for_attention_once_a_page_has_given_nothing_for_a_while() {
        let at = Instant::now();
        let mut visit = moved_to_b(at);
        // Not while it loads.
        assert!(!visit.attention_due(at + ATTENTION_AFTER * 2));
        visit.page_load(true, &url(B), at);
        visit.page_load(false, &url(B), at);
        assert!(!visit.attention_due(at + ATTENTION_AFTER - Duration::from_millis(1)));
        assert!(!visit.attention);
        assert!(visit.attention_due(at + ATTENTION_AFTER));
        assert!(visit.attention);
        // Once per page.
        assert!(!visit.attention_due(at + ATTENTION_AFTER * 3));
        // The next page starts afresh.
        visit.read = Some(url(B));
        visit.next(url("https://wiki.example.org/wiki/C"));
        assert!(!visit.attention);
        assert_eq!(visit.before, vec![url(B)]);
    }

    #[test]
    fn a_browsed_window_reads_each_page_the_person_opens_once() {
        let at = Instant::now();
        let mut visit = Visit::browsing(url(A));
        assert!(!visit.readable(at));
        visit.page_load(true, &url(A), at);
        assert!(!visit.readable(at));
        visit.page_load(false, &url(A), at);
        assert!(visit.readable(at));
        assert!(visit.address_ok(&url(A)));
        visit.read = Some(url(A));
        // Read once: not again, not even when the page loads again.
        assert!(!visit.readable(at));
        visit.page_load(true, &url(A), at);
        visit.page_load(false, &url(A), at);
        assert!(!visit.readable(at));
        // The person goes to B: a new visit, read once its load has finished.
        visit.page_load(true, &url(B), at);
        assert_eq!(visit.asked, url(B));
        assert!(!visit.readable(at));
        // A's data never counts for B.
        assert!(!visit.address_ok(&url(A)));
        visit.page_load(false, &url(B), at);
        assert!(visit.readable(at));
        assert!(visit.address_ok(&url("https://wiki.example.org/wiki/B#Notes")));
        visit.read = Some(url(B));
        // Back to A: a new visit of A, read again in this visit.
        visit.page_load(true, &url(A), at);
        visit.page_load(false, &url(A), at);
        assert!(visit.readable(at));
        // A page the site led to finishes without a start of its own.
        visit.read = Some(url(A));
        visit.page_load(false, &url("https://wiki.example.org/wiki/C"), at);
        assert!(visit.readable(at));
        // Never another site, and never attention: the person is there.
        visit.page_load(true, &url("https://other.example.net/wiki/D"), at);
        assert_eq!(visit.asked, url("https://wiki.example.org/wiki/C"));
        assert!(!visit.attention_due(at + ATTENTION_AFTER * 2));
    }

    #[test]
    fn remembers_where_the_page_before_was_read() {
        let at = Instant::now();
        let mut visit = Visit::new(url(A));
        visit.page_load(true, &url(A), at);
        visit.page_load(false, &url(A), at);
        // A was read where the site had led: both addresses are A's.
        visit.read = Some(url("https://wiki.example.org/wiki/A_(page)"));
        visit.next(url(B));
        assert!(!visit.address_ok(&url(A)));
        assert!(!visit.address_ok(&url("https://wiki.example.org/wiki/A_(page)")));
        assert!(visit.address_ok(&url(B)));
    }
}

/// How many jobs of Downloads are in its queue now (started, or waiting
/// their turn), as the web app last said (`import_jobs_going`). While there
/// are any, closing the app's window asks the person first
/// ([`ask_before_close`]).
#[derive(Default)]
pub struct JobsGoing(std::sync::atomic::AtomicU32);

impl JobsGoing {
    pub fn set(&self, count: u32) {
        self.0.store(count, std::sync::atomic::Ordering::Relaxed);
    }

    #[cfg(desktop)]
    pub fn get(&self) -> u32 {
        self.0.load(std::sync::atomic::Ordering::Relaxed)
    }
}

/// The event the app's window gets, with how many jobs have not finished,
/// when the person closes it while jobs of Downloads run.
#[cfg(desktop)]
pub const CLOSE_ASKED: &str = "close-asked";

/// The person closes the app's window while jobs of Downloads have not
/// finished, and closing it would end Atlas: the window stays open and the
/// web app asks whether to close (it ends Atlas itself when they say so).
/// False, with nothing done, when no job runs or closing only hides the
/// window (Atlas keeps running then, and so do the jobs).
#[cfg(desktop)]
pub fn ask_before_close<R: Runtime>(
    app: &AppHandle<R>,
    window: &tauri::Window<R>,
    api: &tauri::CloseRequestApi,
) -> bool {
    use tauri::Emitter;
    let going = app.try_state::<JobsGoing>().map_or(0, |jobs| jobs.get());
    if going == 0
        || window.label() != crate::MAIN_WINDOW
        || crate::background::shell::hides_on_close(app)
    {
        return false;
    }
    api.prevent_close();
    let _ = window.unminimize();
    let _ = window.set_focus();
    let _ = app.emit_to(crate::MAIN_WINDOW, CLOSE_ASKED, going);
    crate::activity::info(
        crate::activity::Area::Import,
        format!(
            "Closing the window waits for the person: {going} jobs in Downloads have not finished"
        ),
    );
    true
}

/// The browser arguments of page windows on Windows: wry's own
/// (`--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection`), and
/// no slowing of the timers of a page whose window is hidden or covered.
#[cfg(desktop)]
const PAGE_WINDOW_BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,IntensiveWakeUpThrottling --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

/// The data folder page windows share on Windows (see `PAGE_WINDOW_BROWSER_ARGS`).
#[cfg(desktop)]
fn page_window_data<R: Runtime>(app: &AppHandle<R>) -> Option<std::path::PathBuf> {
    app.path()
        .app_local_data_dir()
        .ok()
        .map(|dir| dir.join("page-windows"))
}
