//! The offline copy of a site that a game keeps (`import/offline/` in its
//! folder): what it holds, and how a request of the "Offline site" window
//! is answered from it. Nothing here touches a window or the network, so
//! it is tested on its own.
//!
//! The folder holds an index (`index.json`) and one file per body, named
//! by the app from a hash of the body (`bodies/<64 hex digits>`), never by
//! the site. The index names, for each address kept, its type and the file
//! of its body; and the hosts of the copy and the selectors its window
//! hides. No cookie, no header but the type, and no request is kept.
//!
//! A request is answered so (see [`Store::answer`]):
//!
//! - `GET` or `HEAD` of an address kept: 200 with its type and body (none
//!   for `HEAD`). An address with a query that is not kept is looked up
//!   without its query, then as any address kept with the same path.
//! - An answer for a page of another host of the copy (a script's data
//!   from another host, say) says that the page may read it: its origin in
//!   `access-control-allow-origin`, with credentials allowed, as the site
//!   itself does.
//! - `OPTIONS` (a browser's preflight) to a host of the copy: 204 that
//!   allows the request.
//! - A page of a host of the copy that it does not hold: 404, with a note
//!   that says so, the page's address, "Open online" (which the window
//!   leaves to the person's browser, see [`OPEN_ONLINE`]) and "Back".
//! - Anything else: 404. A page gets a small page that says it was not
//!   saved for offline use. Nothing reaches the internet.

use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use tauri::Url;

use crate::packs::IMPORT_DIR;

/// The folder of the copy, inside the game's `import/`.
pub const OFFLINE_DIR: &str = "offline";
/// The folder of the bodies, inside [`OFFLINE_DIR`].
pub const BODIES_DIR: &str = "bodies";
pub const INDEX_FILE: &str = "index.json";
pub const FORMAT: &str = "atlas-offline";
pub const VERSION: u32 = 1;
/// One answer's body at most.
pub const MAX_ANSWER_BYTES: usize = 32 << 20;
/// All bodies of one game's copy at most.
pub const MAX_STORE_BYTES: u64 = 1 << 30;
/// Addresses one game's copy holds at most.
pub const MAX_ANSWERS: usize = 50_000;
/// Hosts and selectors to hide the index holds at most.
pub const MAX_HOSTS: usize = 40;
pub const MAX_HIDE: usize = 20;
/// The index is read only up to this size.
pub const MAX_INDEX_BYTES: u64 = 32 << 20;
/// An address longer than this is not kept.
pub const MAX_URL_CHARS: usize = 4096;
/// A type longer than this is not kept as it is.
const MAX_TYPE_CHARS: usize = 200;
/// A selector to hide longer than this is left out.
const MAX_SELECTOR_CHARS: usize = 500;

/// The index of a game's copy.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Index {
    pub format: String,
    pub version: u32,
    /// The hosts whose answers are kept, which the window may go to.
    #[serde(default)]
    pub hosts: Vec<String>,
    /// Selectors of elements the window hides.
    #[serde(default)]
    pub hide: Vec<String>,
    #[serde(default)]
    pub answers: Vec<Saved>,
}

/// One address kept.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    /// The address, in standard form, without a fragment.
    pub url: String,
    /// Its type, as the site gave it.
    #[serde(rename = "type")]
    pub content_type: String,
    /// The name of its body's file in [`BODIES_DIR`].
    pub body: String,
    /// The body's length.
    pub bytes: u64,
}

impl Default for Index {
    fn default() -> Self {
        Index::new()
    }
}

impl Index {
    /// An empty index.
    pub fn new() -> Self {
        Index {
            format: FORMAT.to_owned(),
            version: VERSION,
            hosts: Vec::new(),
            hide: Vec::new(),
            answers: Vec::new(),
        }
    }

    /// The index with only what it may hold: each host a host name, each
    /// selector one without what could end a style, each address `https`
    /// on one of the hosts with a body's file name, each once (the last).
    fn checked(self) -> Option<Index> {
        if self.format != FORMAT || self.version != VERSION {
            return None;
        }
        let mut hosts: Vec<String> = Vec::new();
        for host in self.hosts {
            if hosts.len() < MAX_HOSTS && is_host_name(&host) && !hosts.contains(&host) {
                hosts.push(host);
            }
        }
        let mut hide: Vec<String> = Vec::new();
        for one in self.hide {
            if hide.len() < MAX_HIDE && hide_ok(&one) && !hide.contains(&one) {
                hide.push(one);
            }
        }
        let mut answers: Vec<Saved> = Vec::new();
        let mut at: HashMap<String, usize> = HashMap::new();
        for saved in self.answers {
            let Some(url) = standard_url(&saved.url) else {
                continue;
            };
            if !url
                .host_str()
                .is_some_and(|host| hosts.iter().any(|h| h == host))
                || !is_body_name(&saved.body)
                || saved.bytes > MAX_ANSWER_BYTES as u64
            {
                continue;
            }
            let saved = Saved {
                url: url.to_string(),
                content_type: clean_type(&saved.content_type),
                ..saved
            };
            match at.get(&saved.url) {
                Some(&n) => answers[n] = saved,
                None if answers.len() < MAX_ANSWERS => {
                    at.insert(saved.url.clone(), answers.len());
                    answers.push(saved);
                }
                None => {}
            }
        }
        Some(Index {
            format: FORMAT.to_owned(),
            version: VERSION,
            hosts,
            hide,
            answers,
        })
    }
}

/// The folder of the copy of the game in `pack`.
pub fn store_dir(pack: &Path) -> PathBuf {
    pack.join(IMPORT_DIR).join(OFFLINE_DIR)
}

/// The index of the copy of the game in `pack`, checked; None when the game
/// keeps none, or it cannot be read.
pub fn read_index(pack: &Path) -> Option<Index> {
    let path = store_dir(pack).join(INDEX_FILE);
    let meta = fs::symlink_metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > MAX_INDEX_BYTES {
        return None;
    }
    let text = fs::read(&path).ok()?;
    serde_json::from_slice::<Index>(&text).ok()?.checked()
}

/// A web address as the copy keeps it: `https`, with a host and no name,
/// password or fragment, in standard form; None for anything else.
pub fn standard_url(text: &str) -> Option<Url> {
    if text.len() > MAX_URL_CHARS {
        return None;
    }
    let mut url = Url::parse(text).ok()?;
    if url.scheme() != "https"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    url.set_fragment(None);
    Some(url)
}

/// Whether `text` is a lowercase host name with at least one dot.
pub fn is_host_name(text: &str) -> bool {
    let labels: Vec<&str> = text.split('.').collect();
    text.len() <= 253
        && labels.len() >= 2
        && labels.iter().all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
}

/// Whether `text` is a host a rules file may name for an offline copy:
/// a host name, or `*.` and a domain of at least two labels
/// (`*.example.org`), which stands for every host under that domain but
/// not the domain itself. A copy's list of addresses only ever holds host
/// names: the hosts a window's answers were kept from.
pub fn is_host_or_pattern(text: &str) -> bool {
    match text.strip_prefix("*.") {
        Some(domain) => is_host_name(domain) && domain.contains('.'),
        None => is_host_name(text),
    }
}

/// Whether `host` is `named`, or under it when `named` is `*.` and a domain.
pub fn host_matches(named: &str, host: &str) -> bool {
    match named.strip_prefix("*.") {
        Some(domain) => host
            .strip_suffix(domain)
            .is_some_and(|before| before.len() > 1 && before.ends_with('.')),
        None => named == host,
    }
}

/// Whether `text` may be a selector to hide: one selector, nothing that
/// could end a style or start a rule of its own.
pub fn hide_ok(text: &str) -> bool {
    !text.trim().is_empty()
        && text.len() <= MAX_SELECTOR_CHARS
        && !text
            .chars()
            .any(|c| matches!(c, '{' | '}' | ';' | '<' | '@' | '\\') || c.is_control())
}

/// Whether `text` is the name of a body's file: 64 lowercase hexadecimal digits.
pub fn is_body_name(text: &str) -> bool {
    text.len() == 64
        && text
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// A type as the site gave it, if it is plain text of a type; else a
/// type that says nothing.
pub fn clean_type(text: &str) -> String {
    let text = text.trim();
    if text.is_empty()
        || text.len() > MAX_TYPE_CHARS
        || !text.bytes().all(|b| (0x20..0x7f).contains(&b))
    {
        "application/octet-stream".to_owned()
    } else {
        text.to_owned()
    }
}

/// The origin of an address, as a page's `Origin` says it.
fn origin_of(url: &Url) -> String {
    url.origin().ascii_serialization()
}

/// A request of the "Offline site" window.
#[derive(Debug, Default)]
pub struct Request<'a> {
    pub method: &'a str,
    pub url: &'a str,
    /// The request's `Origin`, when it has one.
    pub origin: Option<&'a str>,
    /// The origin of the page the window shows.
    pub page_origin: Option<&'a str>,
    /// The request is for a page (the window's or a frame's).
    pub document: bool,
    /// The headers a preflight asks to send (`Access-Control-Request-Headers`).
    pub request_headers: Option<&'a str>,
}

/// What an answer's body is.
#[derive(Debug, PartialEq, Eq)]
pub enum Body {
    None,
    /// The file of a body kept, by its name in [`BODIES_DIR`].
    File(String),
    Bytes(Vec<u8>),
}

/// The answer to a request.
#[derive(Debug)]
pub struct Answer {
    pub status: u16,
    pub reason: &'static str,
    pub headers: Vec<(String, String)>,
    pub body: Body,
    /// It is an answer kept, not a refusal.
    pub saved: bool,
}

impl Answer {
    /// The headers as WebView2 takes them: one `name: value` a line.
    pub fn header_lines(&self) -> String {
        self.headers
            .iter()
            .map(|(name, value)| format!("{name}: {value}\r\n"))
            .collect()
    }
}

/// The page shown for a page that was not kept.
pub const NOT_SAVED_PAGE: &str = "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>Not saved for offline use</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:3em auto;max-width:36em;padding:0 1em;color:#222;background:#fafafa}</style></head><body><h1>Not saved for offline use</h1><p>This page was not saved with the game, so it cannot be shown offline. Nothing was asked of the internet.</p><p>Go back to a page that was saved.</p></body></html>";

/// The address of "Open online" on the note a page the copy does not
/// hold gets ([`not_held_page`]): the page's address in its `url`
/// parameter. It is no address of the internet (`.invalid` is never one):
/// the window never loads it, and leaves the address it names to the
/// person's browser (see `play::going`).
pub const OPEN_ONLINE: &str = "https://open-online.atlas.invalid/";

/// The address "Open online" names, when `text` is an address of it.
pub fn open_online_of(text: &str) -> Option<String> {
    let url = Url::parse(text).ok()?;
    if url.scheme() != "https" || url.host_str() != Url::parse(OPEN_ONLINE).ok()?.host_str() {
        return None;
    }
    url.query_pairs()
        .find(|(name, _)| name == "url")
        .map(|(_, value)| value.into_owned())
}

/// Text as HTML shows it, with nothing that could start markup.
fn html_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

/// The note a page of a host of the copy gets when the copy does not hold
/// it: that it is not in the offline copy, its address, "Open online"
/// (the person's browser opens it) and "Back". Light or dark as the
/// system is.
pub fn not_held_page(url: &Url) -> String {
    let mut online = Url::parse(OPEN_ONLINE).expect("a fixed address");
    online.query_pairs_mut().append_pair("url", url.as_str());
    let address = html_text(url.as_str());
    let open = html_text(online.as_str());
    format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"color-scheme\" content=\"light dark\"><title>Not in your offline copy</title><style>{NOTE_STYLE}</style></head><body><main><h1>This page isn’t in your offline copy</h1><p>It was not kept when the game was read, so it cannot be shown here. Nothing was asked of the internet.</p><p class=\"address\">{address}</p><p class=\"buttons\"><a class=\"button main\" href=\"{open}\">Open online</a><button type=\"button\" class=\"button\" onclick=\"history.back()\">Back</button></p><p class=\"small\">Open online opens the page in your browser.</p></main></body></html>"
    )
}

/// The look of the note: the system's light or dark colours.
const NOTE_STYLE: &str = "body{font:15px/1.5 system-ui,sans-serif;margin:0;color:#1d1f23;background:#f6f7f9}main{max-width:34em;margin:4em auto;padding:1.5em 2em;border:1px solid #d6d9df;border-radius:12px;background:#fff}h1{font-size:1.3em;margin:0 0 .5em}p{margin:.6em 0}.address{font-family:ui-monospace,monospace;font-size:.9em;word-break:break-all;padding:.5em .7em;border-radius:6px;background:#eef0f3}.buttons{display:flex;gap:.6em;margin-top:1.2em}.button{font:inherit;padding:.45em 1.1em;border:1px solid #c3c8d0;border-radius:8px;background:#fff;color:inherit;text-decoration:none;cursor:pointer}.button.main{background:#2f6fde;border-color:#2f6fde;color:#fff}.small{font-size:.85em;color:#5c636e}@media (prefers-color-scheme:dark){body{color:#e6e8eb;background:#16181c}main{background:#1f2227;border-color:#343840}.address{background:#2a2e35}.button{background:#2a2e35;border-color:#454a53}.button.main{background:#4a86ee;border-color:#4a86ee}.small{color:#a3a9b3}}";

/// A game's copy, ready to answer requests.
#[derive(Debug)]
pub struct Store {
    pub index: Index,
    exact: HashMap<String, usize>,
    /// Addresses kept by their address without a query.
    by_path: HashMap<String, Vec<usize>>,
}

impl Store {
    pub fn new(index: Index) -> Self {
        let mut exact = HashMap::new();
        let mut by_path: HashMap<String, Vec<usize>> = HashMap::new();
        for (n, saved) in index.answers.iter().enumerate() {
            exact.insert(saved.url.clone(), n);
            if let Some(url) = standard_url(&saved.url) {
                by_path.entry(without_query(&url)).or_default().push(n);
            }
        }
        Store {
            index,
            exact,
            by_path,
        }
    }

    /// The copy of the game in `pack`, if it keeps one.
    pub fn read(pack: &Path) -> Option<Self> {
        read_index(pack).map(Store::new)
    }

    /// Whether `host` is a host of the copy.
    pub fn has_host(&self, host: &str) -> bool {
        self.index.hosts.iter().any(|one| one == host)
    }

    /// Whether the window may go to `url`: `https` on a host of the copy.
    pub fn may_go(&self, url: &Url) -> bool {
        url.scheme() == "https" && url.host_str().is_some_and(|host| self.has_host(host))
    }

    /// The address kept for `url`: the same address; else, for one with a
    /// query, the same address without it, then the first kept with the
    /// same path whatever its query.
    pub fn find(&self, url: &Url) -> Option<&Saved> {
        let mut url = url.clone();
        url.set_fragment(None);
        if let Some(&n) = self.exact.get(url.as_str()) {
            return self.index.answers.get(n);
        }
        let path = without_query(&url);
        if let Some(&n) = self.exact.get(&path) {
            return self.index.answers.get(n);
        }
        self.by_path
            .get(&path)
            .and_then(|list| list.first())
            .and_then(|&n| self.index.answers.get(n))
    }

    /// Whether the copy holds the page at `text` (an answer of a type of a page).
    pub fn holds_page(&self, text: &str) -> bool {
        standard_url(text)
            .and_then(|url| self.find(&url))
            .is_some_and(|saved| is_page_type(&saved.content_type))
    }

    /// The first of `addresses` that is a page the copy holds.
    pub fn first_held<'a>(&self, addresses: &'a [String]) -> Option<&'a str> {
        addresses
            .iter()
            .map(String::as_str)
            .find(|address| self.holds_page(address))
    }

    /// The answer to `request`, from the copy alone.
    pub fn answer(&self, request: &Request<'_>) -> Answer {
        let url = standard_url(request.url);
        let method = request.method.to_ascii_uppercase();
        let on_host = url
            .as_ref()
            .and_then(Url::host_str)
            .is_some_and(|host| self.has_host(host));
        let cors = url
            .as_ref()
            .filter(|_| on_host)
            .map(|url| self.cors(url, request))
            .unwrap_or_default();
        if method == "OPTIONS" && on_host {
            let mut headers = cors;
            if !headers.is_empty() {
                headers.push((
                    "Access-Control-Allow-Methods".to_owned(),
                    "GET, HEAD, POST, OPTIONS".to_owned(),
                ));
                if let Some(asked) = request.request_headers.filter(|text| header_list_ok(text)) {
                    headers.push(("Access-Control-Allow-Headers".to_owned(), asked.to_owned()));
                }
                headers.push(("Access-Control-Max-Age".to_owned(), "600".to_owned()));
            }
            return Answer {
                status: 204,
                reason: "No Content",
                headers,
                body: Body::None,
                saved: false,
            };
        }
        if matches!(method.as_str(), "GET" | "HEAD") && on_host {
            if let Some(saved) = url.as_ref().and_then(|url| self.find(url)) {
                let mut headers = vec![("Content-Type".to_owned(), saved.content_type.clone())];
                headers.extend(cors);
                return Answer {
                    status: 200,
                    reason: "OK",
                    headers,
                    body: if method == "HEAD" {
                        Body::None
                    } else {
                        Body::File(saved.body.clone())
                    },
                    saved: true,
                };
            }
        }
        // A page of a host of the copy that it does not hold: the note, with the way online.
        if request.document && on_host && matches!(method.as_str(), "GET" | "HEAD") {
            if let Some(url) = url.as_ref() {
                return not_held(url, cors);
            }
        }
        refusal(request.document, cors)
    }

    /// The headers that let the page read an answer of another host of the
    /// copy: none for an answer of the page's own origin, or for a page of
    /// no host of the copy.
    fn cors(&self, url: &Url, request: &Request<'_>) -> Vec<(String, String)> {
        let asking = request
            .origin
            .filter(|origin| *origin != "null")
            .or(request.page_origin);
        let Some(asking) = asking.and_then(|text| Url::parse(text).ok()) else {
            return Vec::new();
        };
        if !self.may_go(&asking) || origin_of(&asking) == origin_of(url) {
            return Vec::new();
        }
        vec![
            ("Access-Control-Allow-Origin".to_owned(), origin_of(&asking)),
            (
                "Access-Control-Allow-Credentials".to_owned(),
                "true".to_owned(),
            ),
            ("Vary".to_owned(), "Origin".to_owned()),
        ]
    }

    /// The file of a body kept, in the copy of the game in `pack`.
    pub fn body_path(pack: &Path, name: &str) -> Option<PathBuf> {
        is_body_name(name).then(|| store_dir(pack).join(BODIES_DIR).join(name))
    }
}

/// The answer for a page of a host of the copy that it does not hold: 404, with the note.
pub fn not_held(url: &Url, cors: Vec<(String, String)>) -> Answer {
    let mut headers = vec![(
        "Content-Type".to_owned(),
        "text/html; charset=utf-8".to_owned(),
    )];
    headers.extend(cors);
    Answer {
        status: 404,
        reason: "Not Found",
        headers,
        body: Body::Bytes(not_held_page(url).into_bytes()),
        saved: false,
    }
}

/// The answer for what the copy does not hold: 404, with a small page for a page.
pub fn refusal(document: bool, cors: Vec<(String, String)>) -> Answer {
    let mut headers = vec![(
        "Content-Type".to_owned(),
        if document {
            "text/html; charset=utf-8"
        } else {
            "text/plain; charset=utf-8"
        }
        .to_owned(),
    )];
    headers.extend(cors);
    Answer {
        status: 404,
        reason: "Not Found",
        headers,
        body: if document {
            Body::Bytes(NOT_SAVED_PAGE.as_bytes().to_vec())
        } else {
            Body::Bytes(b"Not saved for offline use".to_vec())
        },
        saved: false,
    }
}

/// Hosts a session's summary of refused addresses names at most, and the
/// addresses it names of each.
pub const REFUSED_HOSTS_SHOWN: usize = 12;
pub const REFUSED_ADDRESSES_SHOWN: usize = 3;
/// Hosts one session counts refusals of at most.
const MAX_REFUSED_HOSTS: usize = 200;
/// An address in the summary is cut at this many characters.
const MAX_REFUSED_CHARS: usize = 200;

/// What one session of the offline view refused, by host, for one line of
/// the activity log when it ends: so an address the copy lacks (a picture
/// of a host its site's rules file does not name, say) shows in the log
/// instead of only as a broken picture.
#[derive(Debug, Default)]
pub struct Refusals {
    /// By host: how many, and the first addresses.
    by_host: Vec<(String, usize, Vec<String>)>,
    total: usize,
}

impl Refusals {
    /// Counts a refused address.
    pub fn note(&mut self, address: &str) {
        self.total += 1;
        let host = Url::parse(address)
            .ok()
            .and_then(|url| url.host_str().map(str::to_owned))
            .unwrap_or_else(|| "(no host)".to_owned());
        let shown: String = crate::activity::clean(address)
            .chars()
            .take(MAX_REFUSED_CHARS)
            .collect();
        if let Some((_, count, first)) = self.by_host.iter_mut().find(|(one, ..)| *one == host) {
            *count += 1;
            if first.len() < REFUSED_ADDRESSES_SHOWN && !first.contains(&shown) {
                first.push(shown);
            }
        } else if self.by_host.len() < MAX_REFUSED_HOSTS {
            self.by_host.push((host, 1, vec![shown]));
        }
    }

    /// How many addresses were refused.
    pub fn total(&self) -> usize {
        self.total
    }

    /// The line for the log: the hosts of the copy first, then the others,
    /// each with its count and first addresses, most first; None when
    /// nothing was refused.
    pub fn summary(&self, store: &Store) -> Option<String> {
        if self.total == 0 {
            return None;
        }
        let mut hosts: Vec<&(String, usize, Vec<String>)> = self.by_host.iter().collect();
        hosts.sort_by(|a, b| {
            store
                .has_host(&b.0)
                .cmp(&store.has_host(&a.0))
                .then(b.1.cmp(&a.1))
                .then(a.0.cmp(&b.0))
        });
        let named: Vec<String> = hosts
            .iter()
            .take(REFUSED_HOSTS_SHOWN)
            .map(|(host, count, first)| {
                let whose = if store.has_host(host) {
                    "a host of the copy, address not kept"
                } else {
                    "not a host of the copy"
                };
                format!("{host} {count} ({whose}: {})", first.join(", "))
            })
            .collect();
        let more = hosts.len().saturating_sub(REFUSED_HOSTS_SHOWN);
        Some(format!(
            "The offline site refused {} {} it does not hold, by host: {}{}",
            self.total,
            if self.total == 1 {
                "address"
            } else {
                "addresses"
            },
            named.join("; "),
            if more > 0 {
                format!("; and {more} other hosts")
            } else {
                String::new()
            }
        ))
    }
}

/// Whether a type is that of a page.
pub fn is_page_type(content_type: &str) -> bool {
    let main = content_type
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    main == "text/html" || main == "application/xhtml+xml"
}

/// An address without its query and fragment.
fn without_query(url: &Url) -> String {
    let mut url = url.clone();
    url.set_query(None);
    url.set_fragment(None);
    url.to_string()
}

/// Whether a preflight's list of headers is plain names and commas.
fn header_list_ok(text: &str) -> bool {
    text.len() <= 1000
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b',' | b' '))
}

/// The script that hides the copy's selectors in every page of the window,
/// as a style added as soon as the page has a root element.
pub fn hide_script(hide: &[String]) -> Option<String> {
    let rules: Vec<String> = hide
        .iter()
        .filter(|one| hide_ok(one))
        .map(|one| format!("{one} {{ display: none !important; }}"))
        .collect();
    if rules.is_empty() {
        return None;
    }
    let css = serde_json::to_string(&rules.join("\n")).ok()?;
    Some(format!(
        r#"(function () {{
  var css = {css};
  function add() {{
    var root = document.head || document.documentElement;
    if (!root) return false;
    var style = document.createElement('style');
    style.setAttribute('data-atlas-offline', '');
    style.textContent = css;
    root.appendChild(style);
    return true;
  }}
  if (!add()) document.addEventListener('DOMContentLoaded', add, {{ once: true }});
}})();"#
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    const BODY_A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const BODY_B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    fn saved(url: &str, content_type: &str, body: &str) -> Saved {
        Saved {
            url: url.to_owned(),
            content_type: content_type.to_owned(),
            body: body.to_owned(),
            bytes: 10,
        }
    }

    fn store() -> Store {
        let index = Index {
            hosts: vec![
                "builds.example.org".to_owned(),
                "data.example.org".to_owned(),
            ],
            hide: vec!["#notice".to_owned()],
            answers: vec![
                saved(
                    "https://builds.example.org/lq/planner/abc",
                    "text/html; charset=utf-8",
                    BODY_A,
                ),
                saved(
                    "https://data.example.org/profiles/lq/abc",
                    "application/json",
                    BODY_B,
                ),
                saved(
                    "https://builds.example.org/app.js?v=2",
                    "text/javascript",
                    BODY_B,
                ),
            ],
            ..Index::new()
        };
        Store::new(index.checked().unwrap())
    }

    fn get<'a>(url: &'a str, page: Option<&'a str>) -> Request<'a> {
        Request {
            method: "GET",
            url,
            page_origin: page,
            ..Request::default()
        }
    }

    fn header<'a>(answer: &'a Answer, name: &str) -> Option<&'a str> {
        answer
            .headers
            .iter()
            .find(|(n, _)| n.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }

    #[test]
    fn answers_an_address_kept_with_its_type_and_body() {
        let answer = store().answer(&get(
            "https://builds.example.org/lq/planner/abc#top",
            Some("https://builds.example.org"),
        ));
        assert_eq!(answer.status, 200);
        assert!(answer.saved);
        assert_eq!(answer.body, Body::File(BODY_A.to_owned()));
        assert_eq!(
            header(&answer, "content-type"),
            Some("text/html; charset=utf-8")
        );
        // The page's own origin needs no permission to read it.
        assert_eq!(header(&answer, "access-control-allow-origin"), None);
        let head = store().answer(&Request {
            method: "HEAD",
            ..get("https://builds.example.org/lq/planner/abc", None)
        });
        assert_eq!((head.status, head.body), (200, Body::None));
    }

    #[test]
    fn lets_a_page_read_an_answer_of_another_host_of_the_copy() {
        let answer = store().answer(&get(
            "https://data.example.org/profiles/lq/abc",
            Some("https://builds.example.org"),
        ));
        assert_eq!(answer.status, 200);
        assert_eq!(
            header(&answer, "access-control-allow-origin"),
            Some("https://builds.example.org")
        );
        assert_eq!(
            header(&answer, "access-control-allow-credentials"),
            Some("true")
        );
        // The request's own Origin wins over the page's.
        let framed = store().answer(&Request {
            origin: Some("https://data.example.org"),
            ..get(
                "https://builds.example.org/app.js?v=2",
                Some("https://builds.example.org"),
            )
        });
        assert_eq!(
            header(&framed, "access-control-allow-origin"),
            Some("https://data.example.org")
        );
        // A page of no host of the copy is never let in.
        let other = store().answer(&Request {
            origin: Some("https://other.example.net"),
            ..get("https://data.example.org/profiles/lq/abc", None)
        });
        assert_eq!(header(&other, "access-control-allow-origin"), None);
    }

    #[test]
    fn answers_a_preflight_to_a_host_of_the_copy() {
        let answer = store().answer(&Request {
            method: "OPTIONS",
            request_headers: Some("content-type, x-requested-with"),
            ..get(
                "https://data.example.org/profiles/lq/abc",
                Some("https://builds.example.org"),
            )
        });
        assert_eq!(answer.status, 204);
        assert_eq!(
            header(&answer, "access-control-allow-headers"),
            Some("content-type, x-requested-with")
        );
        assert_eq!(
            header(&answer, "access-control-allow-origin"),
            Some("https://builds.example.org")
        );
        let odd = store().answer(&Request {
            method: "OPTIONS",
            request_headers: Some("a\r\nb"),
            ..get(
                "https://data.example.org/x",
                Some("https://builds.example.org"),
            )
        });
        assert_eq!(header(&odd, "access-control-allow-headers"), None);
        let elsewhere = store().answer(&Request {
            method: "OPTIONS",
            ..get(
                "https://other.example.net/x",
                Some("https://builds.example.org"),
            )
        });
        assert_eq!(elsewhere.status, 404);
    }

    #[test]
    fn looks_an_address_up_without_its_query_when_it_was_not_kept() {
        let store = store();
        let answer = store.answer(&get(
            "https://builds.example.org/lq/planner/abc?share=1",
            None,
        ));
        assert_eq!(answer.body, Body::File(BODY_A.to_owned()));
        let script = store.answer(&get("https://builds.example.org/app.js?v=3", None));
        assert_eq!(script.body, Body::File(BODY_B.to_owned()));
        let bare = store.answer(&get("https://builds.example.org/app.js", None));
        assert_eq!(bare.status, 200);
    }

    #[test]
    fn writes_the_note_of_a_page_not_held_with_nothing_that_starts_markup() {
        let url = Url::parse("https://builds.example.org/lq/<b>\"x\"?a=1&b=2").unwrap();
        let note = not_held_page(&url);
        assert!(!note.contains("<b>"));
        let online = note
            .split("href=\"")
            .nth(1)
            .and_then(|rest| rest.split('"').next())
            .unwrap()
            .replace("&amp;", "&");
        assert_eq!(open_online_of(&online).as_deref(), Some(url.as_str()));
        assert_eq!(open_online_of("https://builds.example.org/?url=x"), None);
        assert_eq!(
            open_online_of("http://open-online.atlas.invalid/?url=x"),
            None
        );
        assert_eq!(open_online_of("https://open-online.atlas.invalid/"), None);
    }

    #[test]
    fn refuses_what_was_not_kept_and_every_other_host() {
        let store = store();
        let page = store.answer(&Request {
            document: true,
            ..get("https://builds.example.org/lq/other", None)
        });
        assert_eq!(page.status, 404);
        assert!(!page.saved);
        // A page of a host of the copy that it does not hold: the note, with the way online.
        let Body::Bytes(note) = &page.body else {
            panic!("a note page");
        };
        let note = String::from_utf8(note.clone()).unwrap();
        assert!(note.contains("This page isn’t in your offline copy"));
        assert!(note.contains("https://builds.example.org/lq/other"));
        assert!(note.contains(
            "https://open-online.atlas.invalid/?url=https%3A%2F%2Fbuilds.example.org%2Flq%2Fother"
        ));
        assert!(note.contains("history.back()"));
        // A page of any other host gets the plain page.
        let other = store.answer(&Request {
            document: true,
            ..get("https://elsewhere.example.net/page", None)
        });
        assert_eq!(other.status, 404);
        assert_eq!(other.body, Body::Bytes(NOT_SAVED_PAGE.as_bytes().to_vec()));
        let script = store.answer(&get("https://ads.example.net/ad.js", None));
        assert_eq!(script.status, 404);
        assert_eq!(
            script.body,
            Body::Bytes(b"Not saved for offline use".to_vec())
        );
        let posted = store.answer(&Request {
            method: "POST",
            ..get("https://data.example.org/profiles/lq/abc", None)
        });
        assert_eq!(posted.status, 404);
        let plain = store.answer(&get("http://builds.example.org/lq/planner/abc", None));
        assert_eq!(plain.status, 404);
    }

    #[test]
    fn knows_which_pages_it_holds_and_where_the_window_may_go() {
        let store = store();
        assert!(store.holds_page("https://builds.example.org/lq/planner/abc"));
        assert!(!store.holds_page("https://data.example.org/profiles/lq/abc"));
        assert!(!store.holds_page("https://builds.example.org/lq/else"));
        assert!(store.may_go(&Url::parse("https://data.example.org/x").unwrap()));
        assert!(!store.may_go(&Url::parse("https://example.org/").unwrap()));
        assert!(!store.may_go(&Url::parse("http://builds.example.org/").unwrap()));
    }

    #[test]
    fn names_a_host_or_every_host_under_a_domain() {
        for ok in ["example.org", "*.example.org", "*.cdn.example.org"] {
            assert!(is_host_or_pattern(ok), "{ok}");
        }
        for wrong in [
            "*",
            "*.org",
            "*example.org",
            "*.*.example.org",
            "a.*.example.org",
        ] {
            assert!(!is_host_or_pattern(wrong), "{wrong}");
        }
        assert!(host_matches("*.example.org", "a.example.org"));
        assert!(host_matches("*.example.org", "a.b.example.org"));
        assert!(!host_matches("*.example.org", "example.org"));
        assert!(!host_matches("*.example.org", "badexample.org"));
        assert!(host_matches("example.org", "example.org"));
        assert!(!host_matches("example.org", "a.example.org"));
    }

    #[test]
    fn keeps_only_what_an_index_may_hold() {
        let index = Index {
            hosts: vec![
                "builds.example.org".to_owned(),
                "*.example.org".to_owned(),
                "Upper.example.org".to_owned(),
                "localhost".to_owned(),
            ],
            hide: vec![
                "#ok".to_owned(),
                "a{}".to_owned(),
                "@import x".to_owned(),
                "</style>".to_owned(),
            ],
            answers: vec![
                saved("https://builds.example.org/a", "text/html", BODY_A),
                saved("https://elsewhere.example.net/a", "text/html", BODY_A),
                saved("https://builds.example.org/b", "text/html", "../../etc"),
                saved("https://user:pw@builds.example.org/c", "text/html", BODY_A),
                saved("https://builds.example.org/a", "text/plain\u{7}", BODY_B),
            ],
            ..Index::new()
        }
        .checked()
        .unwrap();
        assert_eq!(index.hosts, vec!["builds.example.org"]);
        assert_eq!(index.hide, vec!["#ok"]);
        assert_eq!(index.answers.len(), 1);
        assert_eq!(index.answers[0].body, BODY_B);
        assert_eq!(index.answers[0].content_type, "application/octet-stream");
        assert!(Index {
            format: "other".to_owned(),
            ..Index::new()
        }
        .checked()
        .is_none());
    }

    #[test]
    fn reads_the_index_of_a_game_folder() {
        let dir = std::env::temp_dir().join(format!("atlas-offline-store-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        assert!(Store::read(&dir).is_none());
        fs::create_dir_all(store_dir(&dir)).unwrap();
        let index = Index {
            hosts: vec!["builds.example.org".to_owned()],
            answers: vec![saved("https://builds.example.org/a", "text/html", BODY_A)],
            ..Index::new()
        };
        fs::write(
            store_dir(&dir).join(INDEX_FILE),
            serde_json::to_vec(&index).unwrap(),
        )
        .unwrap();
        let store = Store::read(&dir).unwrap();
        assert!(store.holds_page("https://builds.example.org/a"));
        assert_eq!(
            Store::body_path(&dir, BODY_A),
            Some(store_dir(&dir).join(BODIES_DIR).join(BODY_A))
        );
        assert_eq!(Store::body_path(&dir, "../index.json"), None);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn hides_selectors_with_a_style_and_nothing_else() {
        assert_eq!(hide_script(&[]), None);
        let script = hide_script(&[
            "#notice".to_owned(),
            "a{}".to_owned(),
            "div:has(> p)".to_owned(),
        ])
        .unwrap();
        assert!(script.contains(
            r##""#notice { display: none !important; }\ndiv:has(> p) { display: none !important; }""##
        ));
        assert!(!script.contains("a{}"));
    }

    #[test]
    fn finds_the_first_page_it_holds_of_a_list() {
        let store = store();
        let list = [
            "https://builds.example.org/lq/notes".to_owned(),
            "https://data.example.org/profiles/lq/abc".to_owned(),
            "https://builds.example.org/lq/planner/abc#top".to_owned(),
        ];
        // A page, not any answer kept: the profile is data.
        assert_eq!(
            store.first_held(&list),
            Some("https://builds.example.org/lq/planner/abc#top")
        );
        assert_eq!(store.first_held(&list[..2]), None);
        assert_eq!(store.first_held(&[]), None);
    }

    #[test]
    fn sums_up_what_a_session_refused_by_host() {
        let store = store();
        let mut refused = Refusals::default();
        assert_eq!(refused.summary(&store), None);
        for n in 0..5 {
            refused.note(&format!("https://ads.example.net/slot/{n}"));
        }
        refused.note("https://builds.example.org/icons/lamp.webp");
        refused.note("https://builds.example.org/icons/lamp.webp");
        refused.note("not an address");
        assert_eq!(refused.total(), 8);
        let line = refused.summary(&store).unwrap();
        assert_eq!(
            line,
            "The offline site refused 8 addresses it does not hold, by host: \
             builds.example.org 2 (a host of the copy, address not kept: https://builds.example.org/icons/lamp.webp); \
             ads.example.net 5 (not a host of the copy: https://ads.example.net/slot/0, https://ads.example.net/slot/1, https://ads.example.net/slot/2); \
             (no host) 1 (not a host of the copy: not an address)"
        );
    }

    #[test]
    fn writes_headers_one_a_line() {
        let answer = refusal(false, Vec::new());
        assert_eq!(
            answer.header_lines(),
            "Content-Type: text/plain; charset=utf-8\r\n"
        );
    }
}
