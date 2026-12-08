//! "Offline site": a game's offline copy of a site (see `store.rs`) shown
//! in a closed window of its own, with the site's own scripts running, and
//! nothing reaching the internet.
//!
//! The window is locked down like the import window (`imports.rs`): its
//! own label, which no capability names, so the app refuses every command
//! it might send; no pack protocol (it answers the main window only); new
//! windows and downloads refused; navigation kept on the hosts of the copy.
//! Unlike the import window it keeps what the site's scripts store (a
//! planner's own changes) in a data folder of its own for that game, in the
//! app's own data, which no other window uses.
//!
//! On Windows, every request of the window, of every type and from every
//! source, is answered from the copy by the shell (WebView2's
//! `WebResourceRequested`), before anything is sent, as `store.rs` says:
//! what was kept, under its own address; a refusal for everything else.
//! The window also has a proxy that leads nowhere, so a request that came
//! past the shell would fail as well. The window opens on an empty page,
//! and goes to the page asked for only once the shell answers its requests.
//! The selectors the copy hides are hidden by a style added to each page.
//!
//! Other systems do not offer it: their web views give no such answering.

use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex, PoisonError},
    time::SystemTime,
};

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime};

use super::store::{store_dir, Store, INDEX_FILE};

/// The label of the "Offline site" window. No capability names it.
pub const OFFLINE_WINDOW: &str = "offline-site";

/// Whether this system shows offline copies.
pub const SUPPORTED: bool = cfg!(windows);

/// What the app says on a system that does not show offline copies.
pub const NOT_HERE: &str = "Offline sites open in Atlas on Windows only.";

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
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

/// The data folder of the window for game `pack_id`: its own, in the app's
/// own data, named from the game's id with nothing but plain characters.
#[cfg_attr(not(windows), allow(dead_code))]
fn data_folder<R: Runtime>(app: &AppHandle<R>, pack_id: &str) -> Result<PathBuf, String> {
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
    if name.is_empty() {
        return Err("The game has no usable id.".to_owned());
    }
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|error| format!("Cannot find the app's data folder: {error}"))?;
    Ok(base.join("offline-sites").join(name))
}

/// Opens the "Offline site" window on `url`, a page the copy of the game
/// in `pack` holds, in place of one open before.
#[cfg(not(windows))]
pub fn open<R: Runtime>(
    _app: &AppHandle<R>,
    _pack: &Path,
    _pack_id: &str,
    _url: &str,
) -> Result<(), String> {
    Err(NOT_HERE.to_owned())
}

/// Opens the "Offline site" window on `url`, a page the copy of the game
/// in `pack` holds, in place of one open before.
#[cfg(windows)]
pub fn open<R: Runtime>(
    app: &AppHandle<R>,
    pack: &Path,
    pack_id: &str,
    url: &str,
) -> Result<(), String> {
    use tauri::{webview::NewWindowResponse, Url, WebviewUrl, WebviewWindowBuilder};

    let store = store_of(pack).ok_or_else(|| "This game keeps no offline site.".to_owned())?;
    let start = super::store::standard_url(url)
        .filter(|start| store.holds_page(start.as_str()))
        .ok_or_else(|| "The offline site does not hold this page.".to_owned())?;
    let folder = data_folder(app, pack_id)?;
    std::fs::create_dir_all(&folder)
        .map_err(|error| format!("Cannot make the offline site's data folder: {error}"))?;
    if let Some(window) = app.get_webview_window(OFFLINE_WINDOW) {
        let _ = window.destroy();
    }
    let blank: Url = "about:blank"
        .parse()
        .map_err(|_| "Cannot open an empty page.".to_owned())?;
    let nowhere: Url = "http://127.0.0.1:9"
        .parse()
        .map_err(|_| "Cannot set up the window.".to_owned())?;
    let navigation = Arc::clone(&store);
    let host = start.host_str().unwrap_or_default().to_owned();
    let mut builder = WebviewWindowBuilder::new(app, OFFLINE_WINDOW, WebviewUrl::External(blank))
        .title(format!("Offline site: {host}"))
        .inner_size(1280.0, 860.0)
        .center()
        .data_directory(folder)
        .proxy_url(nowhere)
        .on_navigation(move |next| next.as_str() == "about:blank" || navigation.may_go(next))
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false);
    if let Some(script) = super::store::hide_script(&store.index.hide) {
        builder = builder.initialization_script(script);
    }
    let window = builder
        .build()
        .map_err(|error| format!("Could not open the offline site: {error}"))?;
    let pack = pack.to_path_buf();
    let closing = window.clone();
    window
        .with_webview(move |platform| {
            if answer::attach(&platform, store, pack, &start).is_err() {
                // Never shown without the shell answering its requests.
                let _ = closing.destroy();
            }
        })
        .map_err(|error| format!("Could not open the offline site: {error}"))
}

/// Answering every request of the window from the copy (Windows).
#[cfg(windows)]
mod answer {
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
        store::{refusal, Body, Request, Store, MAX_ANSWER_BYTES},
        win,
    };

    /// Answers every request of the window from `store`, then moves it to `start`.
    pub fn attach(
        platform: &PlatformWebview,
        store: Arc<Store>,
        pack: PathBuf,
        start: &Url,
    ) -> windows::core::Result<()> {
        let environment = platform.environment();
        // SAFETY: called on the window's own thread, which `with_webview`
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
            // The origin of the page the window shows, from its last page answered.
            let page: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
            let mut token = Default::default();
            core.add_WebResourceRequested(
                &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                    if let Some(args) = args {
                        if respond(&args, &environment, &store, &pack, &page).is_err() {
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
    /// On the window's own thread, with the arguments of its event.
    unsafe fn respond(
        args: &ICoreWebView2WebResourceRequestedEventArgs,
        environment: &ICoreWebView2Environment,
        store: &Store,
        pack: &std::path::Path,
        page: &Mutex<Option<String>>,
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
                None => make(environment, &refusal(document, Vec::new()), None)?,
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
    /// On the window's own thread.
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

    #[test]
    fn says_what_a_game_without_a_copy_keeps() {
        let facts = facts(None, "https://builds.example.org/");
        assert_eq!(facts.supported, cfg!(windows));
        assert!(!facts.kept && !facts.holds);
    }
}
