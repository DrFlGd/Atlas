//! "Offline site": a game's offline copy of a site (see `store.rs`) shown
//! inside the reader, in a webview of its own placed over the reader's
//! page area of the app's window, with the site's own scripts running, and
//! nothing reaching the internet.
//!
//! The view is a second webview of the app's window (Tauri's webviews of
//! one window, `Window::add_child`), locked down as the window that showed
//! it before was:
//!
//! - its own label, which no capability names (the capabilities name the
//!   app's own webview, never its window), so the app refuses every command
//!   it might send; no pack protocol (it answers the app's webview only);
//! - its own data folder for that game, in the app's own data, which no
//!   other webview uses (it keeps what the site's scripts store, a
//!   planner's own changes);
//! - a proxy that leads nowhere, so a request that came past the shell
//!   would fail;
//! - on Windows, every request of the view, of every type and from every
//!   source, answered from the copy by the shell (WebView2's
//!   `WebResourceRequested`), before anything is sent, as `store.rs` says:
//!   what was kept, under its own address; a refusal for everything else.
//!   The view opens on an empty page, and goes to the page asked for only
//!   once the shell answers its requests;
//! - new windows and downloads refused. A link to a page the copy holds
//!   stays in the view; a link to another page of the copy's hosts shows
//!   a note in the view that the copy does not hold it, with "Open online"
//!   (the person's browser opens it) and "Back" (see `store::not_held_page`);
//!   a link to any other site opens in the person's browser, as Atlas's own
//!   links to a site do.
//!
//! The web app places the view (`Place`, in its own pixels) over the page
//! area of the reader as that area moves and changes size, hides it while
//! one of its menus or dialogs stands over it, and closes it when the
//! person leaves the page or chooses another look. The selectors the copy
//! hides are hidden by a style added to each page. When a session of the
//! view ends, one line of the activity log sums up the addresses it
//! refused, by host (see `store::Refusals`).
//!
//! Other systems do not offer it: their web views give no such answering.

use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, PoisonError},
    time::SystemTime,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime, Url};

use super::store::{store_dir, Store, INDEX_FILE};

/// The label of the "Offline site" view. No capability names it.
pub const OFFLINE_VIEW: &str = "offline-site";

/// Whether this system shows offline copies.
pub const SUPPORTED: bool = cfg!(windows);

/// What the app says on a system that does not show offline copies.
pub const NOT_HERE: &str = "Offline sites open in Atlas on Windows only.";

/// Addresses one question of which a copy holds first may name at most.
pub const MAX_ASKED: usize = 2000;

pub(super) fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The copy read last, by its game folder and when its index changed, so a
/// menu that asks often does not read it each time.
static LAST: Mutex<Option<(PathBuf, SystemTime, Arc<Store>)>> = Mutex::new(None);

/// The copy of the game in `pack`, if it keeps one.
pub fn store_of(pack: &Path) -> Option<Arc<Store>> {
    let changed = std::fs::metadata(store_dir(pack).join(INDEX_FILE))
        .and_then(|meta| meta.modified())
        .ok()?;
    let mut last = lock(&LAST);
    if let Some((dir, at, store)) = last.as_ref() {
        if dir == pack && *at == changed {
            return Some(Arc::clone(store));
        }
    }
    let store = Arc::new(Store::read(pack)?);
    *last = Some((pack.to_path_buf(), changed, Arc::clone(&store)));
    Some(store)
}

/// Whether the game in `pack` keeps an offline copy that holds the page at
/// `url`, and this system shows it.
#[derive(Clone, Copy, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OfflineFacts {
    /// This system shows offline copies.
    pub supported: bool,
    /// The game keeps a copy.
    pub kept: bool,
    /// The copy holds the page.
    pub holds: bool,
}

/// What the game in `pack` keeps for the page at `url`.
pub fn facts(pack: Option<&Path>, url: &str) -> OfflineFacts {
    let store = pack.and_then(store_of);
    OfflineFacts {
        supported: SUPPORTED,
        kept: store.is_some(),
        holds: store.is_some_and(|store| store.holds_page(url)),
    }
}

/// The first of some pages the game's copy holds, for a view of Atlas's
/// own (a game's home, a section's list of pages) that stands for them.
#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OfflineHeld {
    /// This system shows offline copies.
    pub supported: bool,
    /// The game keeps a copy.
    pub kept: bool,
    /// The first of the pages asked about that the copy holds; none when it holds none.
    pub url: Option<String>,
}

/// The first of `urls` the copy of the game in `pack` holds (the first
/// [`MAX_ASKED`] of them are looked at).
pub fn first_held(pack: Option<&Path>, urls: &[String]) -> OfflineHeld {
    let store = pack.and_then(store_of);
    let asked = &urls[..urls.len().min(MAX_ASKED)];
    OfflineHeld {
        supported: SUPPORTED,
        kept: store.is_some(),
        url: store.and_then(|store| store.first_held(asked).map(str::to_owned)),
    }
}

/// What the window showed when the web app closed it ("Bring it back").
#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BroughtBack {
    /// Whether a window was open.
    pub closed: bool,
    /// The game whose copy it showed.
    pub pack_id: Option<String>,
    /// The page it showed last, when it is one the copy holds.
    pub url: Option<String>,
}

/// Where the view stands: the reader's page area, in the web app's own
/// pixels from the top left of the window's content, with the web app's
/// pixels to the screen's (`devicePixelRatio`); hidden while a menu or a
/// dialog of the app stands over it.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub scale: f64,
    #[serde(default = "shown_at_first")]
    pub shown: bool,
}

const fn shown_at_first() -> bool {
    true
}

/// Where a view stands, in the screen's pixels, from the top left of the
/// window's content.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// The largest side of a view, in the screen's pixels.
const MAX_SIDE: f64 = 32_000.0;

impl Place {
    /// The place in the screen's pixels; None when it is no place (a side
    /// of no length, a number that is none, a scale out of reason).
    pub fn bounds(&self) -> Option<Bounds> {
        let numbers = [self.x, self.y, self.width, self.height, self.scale];
        if numbers.iter().any(|n| !n.is_finite())
            || !(0.25..=8.0).contains(&self.scale)
            || self.width < 1.0
            || self.height < 1.0
        {
            return None;
        }
        let at = |n: f64| (n * self.scale).round().clamp(-MAX_SIDE, MAX_SIDE);
        let side = |n: f64| (n * self.scale).round().clamp(1.0, MAX_SIDE);
        // In range by the clamps above.
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        Some(Bounds {
            x: at(self.x) as i32,
            y: at(self.y) as i32,
            width: side(self.width) as u32,
            height: side(self.height) as u32,
        })
    }
}

/// The data folder of the view for game `pack_id`: its own, in the app's
/// own data, named from the game's id with nothing but plain characters.
#[cfg_attr(not(windows), allow(dead_code))]
pub(super) fn data_folder<R: Runtime>(
    app: &AppHandle<R>,
    pack_id: &str,
) -> Result<PathBuf, String> {
    let name = folder_name(pack_id).ok_or_else(|| "The game has no usable id.".to_owned())?;
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("Cannot find the app's data folder: {error}"))?;
    Ok(base.join("offline-sites").join(name))
}

/// A game's id as a folder name: letters, digits, `-` and `_`, lowercase.
fn folder_name(pack_id: &str) -> Option<String> {
    let name: String = pack_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .take(80)
        .collect();
    (!name.is_empty()).then_some(name)
}

/// What the view does with an address it is asked to go to: stay (a page
/// the copy holds, or the empty page it opens on); show the note that the
/// copy does not hold it (a page of a host of the copy, see
/// `store::not_held_page`); leave the address the note's "Open online"
/// names to the person's browser; leave it to the person's browser (a page
/// of any other site); or nothing (an "Open online" of no page of the copy's
/// hosts).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Going {
    Stay,
    Note,
    Online(Url),
    Browser,
    Nowhere,
}

/// Where the view goes for `url` (see [`Going`]).
pub fn going(store: &Store, url: &str) -> Going {
    if url == "about:blank" || store.holds_page(url) {
        return Going::Stay;
    }
    if let Some(asked) = super::store::open_online_of(url) {
        return match super::store::standard_url(&asked) {
            Some(page) if store.may_go(&page) => Going::Online(page),
            _ => Going::Nowhere,
        };
    }
    match super::store::standard_url(url) {
        Some(page) if store.may_go(&page) => Going::Note,
        _ => Going::Browser,
    }
}

#[cfg(not(windows))]
pub fn open<R: Runtime>(
    _app: &AppHandle<R>,
    _pack: &Path,
    _pack_id: &str,
    _url: &str,
    _place: Place,
) -> Result<(), String> {
    Err(NOT_HERE.to_owned())
}

#[cfg(not(windows))]
pub fn place<R: Runtime>(_app: &AppHandle<R>, _place: Place) -> Result<(), String> {
    Err(NOT_HERE.to_owned())
}

/// Closes the view, if it is open. Nothing to close on this system.
#[cfg(not(windows))]
pub fn close<R: Runtime>(_app: &AppHandle<R>) -> bool {
    false
}

#[cfg(windows)]
pub use view::{close, open, place};

/// The view itself (Windows).
#[cfg(windows)]
pub(super) mod view {
    use std::{
        path::Path,
        sync::{Arc, Mutex},
        time::{Duration, Instant},
    };

    use tauri::{
        webview::{NewWindowResponse, WebviewBuilder},
        AppHandle, Manager, PhysicalPosition, PhysicalSize, Runtime, Url, WebviewUrl,
    };

    use super::{data_folder, going, lock, store_of, Going, Place, OFFLINE_VIEW};
    use crate::{
        activity::{self, Area},
        MAIN_WINDOW,
    };

    /// The least time between two pages the view leaves to the browser, so
    /// a page's script that goes from address to address cannot open the
    /// browser again and again.
    const BROWSER_PAUSE: Duration = Duration::from_secs(2);

    static LAST_BROWSER: Mutex<Option<Instant>> = Mutex::new(None);

    /// Opens `url` in the person's browser, unless one was opened a moment ago.
    pub(in crate::offline) fn to_browser<R: Runtime>(app: &AppHandle<R>, url: &Url) {
        {
            let mut last = lock(&LAST_BROWSER);
            if last.is_some_and(|at| at.elapsed() < BROWSER_PAUSE) {
                return;
            }
            *last = Some(Instant::now());
        }
        if let Some(url) = crate::commands::external_url(url.as_str()) {
            match crate::commands::open_in_browser(app, &url) {
                Ok(()) => activity::info(
                    Area::Import,
                    format!(
                        "The offline site does not hold {}: opened in the browser",
                        crate::commands::short(url.as_str())
                    ),
                ),
                Err(error) => activity::warn(Area::Import, error),
            }
        }
    }

    /// Opens the view on `url`, a page the copy of the game in `pack` holds,
    /// at `place`, in place of one open before.
    pub fn open<R: Runtime>(
        app: &AppHandle<R>,
        pack: &Path,
        pack_id: &str,
        url: &str,
        place: Place,
    ) -> Result<(), String> {
        let store = store_of(pack).ok_or_else(|| "This game keeps no offline site.".to_owned())?;
        let start = super::super::store::standard_url(url)
            .filter(|start| store.holds_page(start.as_str()))
            .ok_or_else(|| "The offline site does not hold this page.".to_owned())?;
        let bounds = place
            .bounds()
            .ok_or_else(|| "The reader has no room for the offline site.".to_owned())?;
        let window = app
            .get_window(MAIN_WINDOW)
            .ok_or_else(|| "The app's window is not open.".to_owned())?;
        let folder = data_folder(app, pack_id)?;
        std::fs::create_dir_all(&folder)
            .map_err(|error| format!("Cannot make the offline site's data folder: {error}"))?;
        close(app);
        let blank: Url = "about:blank"
            .parse()
            .map_err(|_| "Cannot open an empty page.".to_owned())?;
        let nowhere: Url = "http://127.0.0.1:9"
            .parse()
            .map_err(|_| "Cannot set up the offline site.".to_owned())?;
        let navigation = Arc::clone(&store);
        let navigation_app = app.clone();
        let new_window = Arc::clone(&store);
        let new_window_app = app.clone();
        let mut builder = WebviewBuilder::new(OFFLINE_VIEW, WebviewUrl::External(blank))
            .on_navigation(move |next| match going(&navigation, next.as_str()) {
                Going::Stay | Going::Note => true,
                Going::Online(page) => {
                    to_browser(&navigation_app, &page);
                    false
                }
                Going::Browser => {
                    to_browser(&navigation_app, next);
                    false
                }
                Going::Nowhere => false,
            })
            // A link that asks for a new window: a page of the copy's hosts opens in the view.
            .on_new_window(move |next, _features| {
                match going(&new_window, next.as_str()) {
                    Going::Stay | Going::Note => {
                        if let Some(view) = new_window_app.get_webview(OFFLINE_VIEW) {
                            let _ = view.navigate(next);
                        }
                    }
                    Going::Online(page) => to_browser(&new_window_app, &page),
                    Going::Browser => to_browser(&new_window_app, &next),
                    Going::Nowhere => {}
                }
                NewWindowResponse::Deny
            })
            .on_download(|_, _| false);
        // Its own data folder and a proxy that leads nowhere, except under
        // the Windows window tests: Edge WebDriver gives every WebView2 of
        // the app one profile, so the view keeps the main window's settings
        // there (see `webdriver_started`); the shell still answers every
        // request from the copy.
        if crate::webdriver_started() {
            if let Some(args) = crate::webview2_env_args() {
                builder = builder.additional_browser_args(&args);
            }
        } else {
            builder = builder.data_directory(folder).proxy_url(nowhere);
        }
        if let Some(script) = super::super::store::hide_script(&store.index.hide) {
            builder = builder.initialization_script(script);
        }
        let view = window
            .add_child(
                builder,
                PhysicalPosition::new(bounds.x, bounds.y),
                PhysicalSize::new(bounds.width, bounds.height),
            )
            .map_err(|error| format!("Could not open the offline site: {error}"))?;
        if !place.shown {
            let _ = view.hide();
        }
        let pack = pack.to_path_buf();
        let closing = view.clone();
        let label = crate::commands::short(start.as_str());
        view.with_webview(move |platform| {
            if super::answer::attach(&platform, store, pack, &start, label).is_err() {
                // Never shown without the shell answering its requests.
                let _ = closing.close();
            }
        })
        .map_err(|error| format!("Could not open the offline site: {error}"))
    }

    /// Moves the view to `place`, shown or hidden.
    pub fn place<R: Runtime>(app: &AppHandle<R>, place: Place) -> Result<(), String> {
        let view = app
            .get_webview(OFFLINE_VIEW)
            .ok_or_else(|| "The offline site is not open.".to_owned())?;
        let Some(bounds) = place.bounds().filter(|_| place.shown) else {
            return view.hide().map_err(|error| error.to_string());
        };
        view.set_position(PhysicalPosition::new(bounds.x, bounds.y))
            .and_then(|()| view.set_size(PhysicalSize::new(bounds.width, bounds.height)))
            .and_then(|()| view.show())
            .map_err(|error| format!("Could not place the offline site: {error}"))
    }

    /// Closes the view, if it is open; whether one was.
    pub fn close<R: Runtime>(app: &AppHandle<R>) -> bool {
        match app.get_webview(OFFLINE_VIEW) {
            Some(view) => {
                if let Err(error) = view.close() {
                    activity::warn(
                        Area::Import,
                        format!("Could not close the offline site: {error}"),
                    );
                }
                true
            }
            None => false,
        }
    }
}

/// Answering every request of the view from the copy (Windows).
#[cfg(windows)]
pub(super) mod answer {
    use std::{
        path::PathBuf,
        sync::{Arc, Mutex},
    };

    use tauri::{webview::PlatformWebview, Url};
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::{
            ICoreWebView2Environment, ICoreWebView2WebResourceRequestedEventArgs, ICoreWebView2_22,
            COREWEBVIEW2_WEB_RESOURCE_CONTEXT, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
            COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT,
            COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
        },
        WebResourceRequestedEventHandler,
    };
    use windows::{
        core::{Interface, HSTRING},
        Win32::UI::Shell::SHCreateMemStream,
    };

    use super::super::{
        store::{refusal, Body, Refusals, Request, Store, MAX_ANSWER_BYTES},
        win,
    };
    use crate::activity::{self, Area};

    /// What one session of the view refused, said in the log when it ends
    /// (when the view closes, and the shell lets go of its handler).
    struct Session {
        store: Arc<Store>,
        /// The page the session opened on, for the log.
        start: String,
        refused: Mutex<Refusals>,
    }

    impl Drop for Session {
        fn drop(&mut self) {
            let refused = super::lock(&self.refused);
            match refused.summary(&self.store) {
                Some(line) => activity::info(Area::Import, format!("{line} (opened at {})", self.start)),
                None => activity::info(
                    Area::Import,
                    format!(
                        "The offline site opened at {} refused nothing: it held every address its pages asked for",
                        self.start
                    ),
                ),
            }
        }
    }

    /// Answers every request of the view from `store`, then moves it to `start`.
    pub fn attach(
        platform: &PlatformWebview,
        store: Arc<Store>,
        pack: PathBuf,
        start: &Url,
        label: String,
    ) -> windows::core::Result<()> {
        let environment = platform.environment();
        let session = Arc::new(Session {
            store: Arc::clone(&store),
            start: label,
            refused: Mutex::new(Refusals::default()),
        });
        // SAFETY: called on the view's own thread, which `with_webview`
        // runs this on, with the interfaces it gives.
        unsafe {
            let core = platform.controller().CoreWebView2()?;
            let every = HSTRING::from("*");
            match core.cast::<ICoreWebView2_22>() {
                Ok(newer) => newer.AddWebResourceRequestedFilterWithRequestSourceKinds(
                    &every,
                    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
                    COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
                )?,
                Err(_) => core
                    .AddWebResourceRequestedFilter(&every, COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL)?,
            }
            // The origin of the page the view shows, from its last page answered.
            let page: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
            let mut token = Default::default();
            core.add_WebResourceRequested(
                &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                    if let Some(args) = args {
                        if respond(&args, &environment, &store, &pack, &page, &session).is_err() {
                            // Whatever went wrong, the request gets a refusal.
                            if let Ok(refused) =
                                make(&environment, &refusal(false, Vec::new()), None)
                            {
                                let _ = args.SetResponse(&refused);
                            }
                        }
                    }
                    Ok(())
                })),
                &mut token,
            )?;
            core.Navigate(&HSTRING::from(start.as_str()))
        }
    }

    /// Answers one request.
    ///
    /// # Safety
    /// On the view's own thread, with the arguments of its event.
    unsafe fn respond(
        args: &ICoreWebView2WebResourceRequestedEventArgs,
        environment: &ICoreWebView2Environment,
        store: &Store,
        pack: &std::path::Path,
        page: &Mutex<Option<String>>,
        session: &Session,
    ) -> windows::core::Result<()> {
        unsafe {
            let request = args.Request()?;
            let method = win::take(|text| request.Method(text))?;
            let url = win::take(|text| request.Uri(text))?;
            let headers = request.Headers()?;
            let origin = win::take(|text| headers.GetHeader(&HSTRING::from("Origin"), text)).ok();
            let asked = win::take(|text| {
                headers.GetHeader(&HSTRING::from("Access-Control-Request-Headers"), text)
            })
            .ok();
            let mut context = COREWEBVIEW2_WEB_RESOURCE_CONTEXT::default();
            args.ResourceContext(&mut context)?;
            let document = context == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT;
            let page_origin = super::lock(page).clone();
            let answer = store.answer(&Request {
                method: &method,
                url: &url,
                origin: origin.as_deref().filter(|text| !text.is_empty()),
                page_origin: page_origin.as_deref(),
                document,
                request_headers: asked.as_deref().filter(|text| !text.is_empty()),
            });
            if document && answer.saved {
                if let Ok(shown) = Url::parse(&url) {
                    *super::lock(page) = Some(shown.origin().ascii_serialization());
                }
            }
            if !answer.saved && answer.status >= 400 {
                super::lock(&session.refused).note(&url);
            }
            let body = match &answer.body {
                Body::File(name) => Store::body_path(pack, name)
                    .and_then(|path| read_body(&path))
                    .map(Some),
                Body::Bytes(bytes) => Some(Some(bytes.clone())),
                Body::None => Some(None),
            };
            let response = match body {
                Some(body) => make(environment, &answer, body.as_deref())?,
                // A body kept that cannot be read now is refused.
                None => {
                    super::lock(&session.refused).note(&url);
                    make(environment, &refusal(document, Vec::new()), None)?
                }
            };
            args.SetResponse(&response)
        }
    }

    /// A body's bytes, if its file is a plain file within the limit.
    fn read_body(path: &std::path::Path) -> Option<Vec<u8>> {
        let meta = std::fs::symlink_metadata(path).ok()?;
        if !meta.is_file() || meta.len() > MAX_ANSWER_BYTES as u64 {
            return None;
        }
        std::fs::read(path).ok()
    }

    /// The answer as WebView2 takes it; for a refusal, its own body.
    ///
    /// # Safety
    /// On the view's own thread.
    unsafe fn make(
        environment: &ICoreWebView2Environment,
        answer: &super::super::store::Answer,
        body: Option<&[u8]>,
    ) -> windows::core::Result<
        webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2WebResourceResponse,
    > {
        let bytes = match (&answer.body, body) {
            (_, Some(body)) => Some(body),
            (Body::Bytes(bytes), None) => Some(bytes.as_slice()),
            _ => None,
        };
        unsafe {
            let stream = bytes.and_then(|bytes| SHCreateMemStream(Some(bytes)));
            environment.CreateWebResourceResponse(
                stream.as_ref(),
                i32::from(answer.status),
                &HSTRING::from(answer.reason),
                &HSTRING::from(answer.header_lines()),
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::offline::store::{Index, Saved};

    #[test]
    fn says_what_a_game_without_a_copy_keeps() {
        let facts = facts(None, "https://builds.example.org/");
        assert_eq!(facts.supported, cfg!(windows));
        assert!(!facts.kept && !facts.holds);
        let held = first_held(None, &["https://builds.example.org/".to_owned()]);
        assert_eq!(held.supported, cfg!(windows));
        assert!(!held.kept);
        assert_eq!(held.url, None);
    }

    fn place(x: f64, y: f64, width: f64, height: f64, scale: f64) -> Place {
        Place {
            x,
            y,
            width,
            height,
            scale,
            shown: true,
        }
    }

    #[test]
    fn places_the_view_in_the_screens_pixels() {
        assert_eq!(
            place(240.0, 56.5, 800.0, 600.0, 1.5).bounds(),
            Some(Bounds {
                x: 360,
                y: 85,
                width: 1200,
                height: 900
            })
        );
        // No room, or numbers that are none, give no place.
        assert_eq!(place(0.0, 0.0, 0.0, 600.0, 1.0).bounds(), None);
        assert_eq!(place(f64::NAN, 0.0, 10.0, 10.0, 1.0).bounds(), None);
        assert_eq!(place(0.0, 0.0, 10.0, 10.0, 0.0).bounds(), None);
        assert_eq!(place(0.0, 0.0, 10.0, f64::INFINITY, 1.0).bounds(), None);
        // Far too large is cut to the largest side.
        assert_eq!(
            place(-1e9, 0.0, 1e9, 10.0, 1.0).bounds(),
            Some(Bounds {
                x: -32_000,
                y: 0,
                width: 32_000,
                height: 10
            })
        );
        let read: Place =
            serde_json::from_str(r#"{"x": 1, "y": 2, "width": 3, "height": 4, "scale": 2}"#)
                .unwrap();
        assert!(read.shown);
    }

    #[test]
    fn keeps_held_pages_in_the_view_notes_others_of_its_hosts_and_leaves_the_rest_to_the_browser() {
        let index = Index {
            hosts: vec!["builds.example.org".to_owned()],
            answers: vec![Saved {
                url: "https://builds.example.org/lq/planner".to_owned(),
                content_type: "text/html".to_owned(),
                body: "a".repeat(64),
                bytes: 10,
            }],
            ..Index::new()
        };
        let store =
            Store::new(serde_json::from_value(serde_json::to_value(index).unwrap()).unwrap());
        assert_eq!(going(&store, "about:blank"), Going::Stay);
        assert_eq!(
            going(&store, "https://builds.example.org/lq/planner#gear"),
            Going::Stay
        );
        // A page of the copy's hosts it does not hold: the note, in the view.
        assert_eq!(
            going(&store, "https://builds.example.org/lq/notes"),
            Going::Note
        );
        // Its "Open online": the browser, for a page of the copy's hosts only.
        assert_eq!(
            going(
                &store,
                "https://open-online.atlas.invalid/?url=https%3A%2F%2Fbuilds.example.org%2Flq%2Fnotes"
            ),
            Going::Online(Url::parse("https://builds.example.org/lq/notes").unwrap())
        );
        assert_eq!(
            going(
                &store,
                "https://open-online.atlas.invalid/?url=https%3A%2F%2Felsewhere.example.net%2F"
            ),
            Going::Nowhere
        );
        assert_eq!(
            going(&store, "https://elsewhere.example.net/"),
            Going::Browser
        );
    }

    #[test]
    fn names_a_data_folder_from_the_games_id() {
        assert_eq!(
            folder_name("lantern-guides-lq").as_deref(),
            Some("lantern-guides-lq")
        );
        assert_eq!(folder_name("A b/../c").as_deref(), Some("a_b____c"));
        assert_eq!(folder_name(""), None);
    }
}
