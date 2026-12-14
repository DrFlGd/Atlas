//! "Offline site" in a window of its own: the same closed view as the one
//! over the reader's page area (see `play.rs`), popped out into a top-level
//! window, so the site's pages (a planner) have the room of a whole window
//! beside Atlas.
//!
//! The window is as closed as the view in the reader:
//!
//! - its own label, which no capability names, so the app refuses every
//!   command its page might send; no pack protocol (it answers the app's
//!   own webview only);
//! - the data folder of the game's offline site, which the view in the
//!   reader uses too (never both at once: popping out closes that view);
//! - a proxy that leads nowhere, and on Windows every request answered
//!   from the copy or refused by the shell before anything is sent
//!   (`play::answer`);
//! - new windows and downloads refused, a page the copy does not hold left
//!   to the person's browser.
//!
//! Its menu bar (the shell's, not the page's) has Back, Forward, Reload and
//! Close. Its title is the page's own, then "— Offline site". There is one
//! such window for all games: opening the offline site of another page
//! while it is open shows that page in it, and of another game, that
//! game's copy in its place, where the window stands. Where it stands and
//! its size are kept for the next time (`offline-site-window.json` in the
//! app's own data, as the main window's place is kept), and used again
//! when that place is still on a screen.
//!
//! When the window closes (its Close, the person closing it, the main
//! window closing), the web app hears of it (`CLOSED_EVENT`) and shows the
//! reader's own page again; "Bring it back" closes it from the web app
//! and shows the page it was on in the reader.
//!
//! Windows only, as the view in the reader: other systems' web views give
//! no answering of every request.

#![cfg_attr(not(windows), allow(dead_code))]

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::background::place::{Screen, WindowPlace};

/// The label of the window and of its webview. No capability names it.
pub const OUT_WINDOW: &str = "offline-site-window";

/// The event the web app hears when the window closes by itself (see [`OutClosed`]).
pub const CLOSED_EVENT: &str = "offline-site-window-closed";

/// The file, in the app's own data folder, that keeps where the window was.
pub const PLACE_FILE: &str = "offline-site-window.json";

/// What the window's title says after the page's own title.
const TITLE_END: &str = " — Offline site";
/// The longest page title shown in the window's title, in characters.
const MAX_TITLE_CHARS: usize = 120;

/// The size the window first opens at, in the app's own pixels.
pub const FIRST_SIZE: (f64, f64) = (1280.0, 860.0);
/// The smallest the window can be made, in the app's own pixels.
pub const MIN_SIZE: (f64, f64) = (480.0, 360.0);

/// The ids of the window's menu items.
pub const MENU_BACK: &str = "offline-site-window-back";
pub const MENU_FORWARD: &str = "offline-site-window-forward";
pub const MENU_RELOAD: &str = "offline-site-window-reload";
pub const MENU_CLOSE: &str = "offline-site-window-close";

/// The window's title for a page whose own title is `page`: the page's
/// title on one line, cut short, then "— Offline site"; "Offline site"
/// alone for a page with no title.
pub fn window_title(page: &str) -> String {
    let words: String = page.split_whitespace().collect::<Vec<_>>().join(" ");
    let words: String = words.chars().filter(|c| !c.is_control()).collect();
    if words.is_empty() {
        return "Offline site".to_owned();
    }
    let cut = if words.chars().count() > MAX_TITLE_CHARS {
        let mut cut: String = words.chars().take(MAX_TITLE_CHARS - 1).collect();
        cut.push('…');
        cut
    } else {
        words
    };
    format!("{cut}{TITLE_END}")
}

/// The file that keeps where the window was, in the app's own data folder.
pub fn place_file(app_data: &Path) -> PathBuf {
    app_data.join(PLACE_FILE)
}

/// Where the window opens: where it was last in this run (`last`, the
/// place of a window just closed for another game's copy), else where it
/// was kept (`kept`), when that place is on one of `screens`; else none,
/// and it opens at its first size in the middle of the screen.
pub fn opening_place(
    last: Option<WindowPlace>,
    kept: Option<WindowPlace>,
    screens: &[Screen],
) -> Option<WindowPlace> {
    last.or(kept).filter(|place| place.on_a_screen(screens))
}

/// The window as it is now, for [`opening`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OutNow {
    /// Counts the windows opened in this run: an event of one closed before
    /// is told apart from the window open now.
    pub serial: u64,
    /// The game whose copy the window shows.
    pub pack_id: String,
}

/// What opening the offline site of a game in the window does.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Opening {
    /// No window is open: a new one opens.
    New,
    /// The window shows this game's copy: it goes to the page.
    Navigate,
    /// The window shows another game's copy: a window with this game's
    /// copy (its own data folder) takes its place, where it stood.
    Replace,
}

/// What opening the offline site of game `pack_id` does, with the window as it is (`now`).
pub fn opening(now: Option<&OutNow>, pack_id: &str) -> Opening {
    match now {
        None => Opening::New,
        Some(now) if now.pack_id == pack_id => Opening::Navigate,
        Some(_) => Opening::Replace,
    }
}

/// What the web app hears when the window closed by itself: which window
/// (`serial`, as `pop_out` answered it), the game, and the page it showed
/// last, when it is one the copy holds.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OutClosed {
    pub serial: u64,
    pub pack_id: String,
    pub url: Option<String>,
}

#[cfg(windows)]
pub use window::{close, pop_out};

/// The window itself (Windows).
#[cfg(windows)]
mod window {
    use std::{
        path::Path,
        sync::{
            atomic::{AtomicU64, Ordering},
            Mutex,
        },
    };

    use tauri::{
        menu::{Menu, MenuItem},
        webview::NewWindowResponse,
        AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Runtime, Url, WebviewUrl,
        WebviewWindow, WebviewWindowBuilder, WindowEvent,
    };

    use super::{
        opening, opening_place, place_file, window_title, Opening, OutClosed, OutNow, CLOSED_EVENT,
        FIRST_SIZE, MENU_BACK, MENU_CLOSE, MENU_FORWARD, MENU_RELOAD, MIN_SIZE, OUT_WINDOW,
    };
    use crate::{
        activity::{self, Area},
        background::place::{self, Screen, WindowPlace},
        offline::{
            play::{
                answer, data_folder, going, lock, store_of, view, BroughtBack, Going, OFFLINE_VIEW,
            },
            store::{hide_script, standard_url},
        },
        MAIN_WINDOW,
    };

    /// The window open now, if any.
    static OUT: Mutex<Option<Shown>> = Mutex::new(None);
    /// Counts the windows opened in this run.
    static SERIAL: AtomicU64 = AtomicU64::new(0);
    /// Where a window stood last in this run, when it was neither
    /// maximised nor minimised, and whether it was maximised.
    static LAST_PLACE: Mutex<Option<WindowPlace>> = Mutex::new(None);

    struct Shown {
        now: OutNow,
        /// The game's folder, to say whether the copy holds a page.
        pack: std::path::PathBuf,
        /// The page the window went to last (a page's own script may move
        /// on without the shell seeing it; the webview's address is asked
        /// first where it can be).
        url: Option<String>,
    }

    fn screens<R: Runtime>(window: &WebviewWindow<R>) -> Vec<Screen> {
        window
            .available_monitors()
            .unwrap_or_default()
            .iter()
            .map(|monitor| Screen {
                x: monitor.position().x,
                y: monitor.position().y,
                width: monitor.size().width,
                height: monitor.size().height,
            })
            .collect()
    }

    /// Notes where the window stands, when it is shown, and neither
    /// maximised nor minimised; whether it is maximised in any case.
    fn note_place<R: Runtime>(window: &WebviewWindow<R>) {
        if window.is_minimized().unwrap_or(true) || !window.is_visible().unwrap_or(false) {
            return;
        }
        let maximized = window.is_maximized().unwrap_or(false);
        let mut last = lock(&LAST_PLACE);
        if maximized {
            if let Some(place) = last.as_mut() {
                place.maximized = true;
            }
            return;
        }
        let (Ok(position), Ok(size)) = (window.outer_position(), window.inner_size()) else {
            return;
        };
        if let Some(place) = WindowPlace::checked(
            position.x.into(),
            position.y.into(),
            size.width.into(),
            size.height.into(),
            false,
        ) {
            *last = Some(place);
        }
    }

    /// Keeps where the window stood last for the next run.
    fn keep_place<R: Runtime>(app: &AppHandle<R>) {
        let Some(place) = *lock(&LAST_PLACE) else {
            return;
        };
        let Ok(data) = app.path().app_local_data_dir() else {
            return;
        };
        if let Err(error) = place::write_file(&place_file(&data), &place) {
            activity::warn(
                Area::App,
                format!("Could not keep where the offline site's window was: {error}"),
            );
        }
    }

    /// The page the window shows now, when the copy of `pack` holds it.
    fn shown_page<R: Runtime>(app: &AppHandle<R>, shown: &Shown) -> Option<String> {
        let store = store_of(&shown.pack)?;
        let now = app
            .get_webview_window(OUT_WINDOW)
            .and_then(|window| window.url().ok())
            .map(|url| url.to_string())
            .or_else(|| shown.url.clone())?;
        store.holds_page(&now).then_some(now)
    }

    /// Opens the offline site of game `pack_id` (in `pack`) at `url` in the
    /// window, or shows it in the window open; brings the window to the
    /// front. Where the view over the reader is open on a page the copy
    /// holds, the window goes on from that page and the view closes.
    /// Answers the window's serial (see [`OutNow`]).
    pub fn pop_out<R: Runtime>(
        app: &AppHandle<R>,
        pack: &Path,
        pack_id: &str,
        url: &str,
        title: &str,
    ) -> Result<u64, String> {
        let store = store_of(pack).ok_or_else(|| "This game keeps no offline site.".to_owned())?;
        // The page the view in the reader shows now, when it is of this game's copy.
        let from_reader = app
            .get_webview(OFFLINE_VIEW)
            .and_then(|view| view.url().ok())
            .filter(|now| store.holds_page(now.as_str()));
        let start = from_reader
            .or_else(|| standard_url(url).filter(|start| store.holds_page(start.as_str())))
            .ok_or_else(|| "The offline site does not hold this page.".to_owned())?;
        // Never both at once: they share the game's data folder.
        view::close(app);

        // No lock is held while the window is asked anything: its events take it on the main thread.
        let now = lock(&OUT).as_ref().map(|shown| shown.now.clone());
        let window_now = app.get_webview_window(OUT_WINDOW);
        match (opening(now.as_ref(), pack_id), now, window_now) {
            (Opening::Navigate, Some(now), Some(window)) => {
                if let Some(shown) = lock(&OUT).as_mut() {
                    shown.url = Some(start.to_string());
                }
                window
                    .navigate(start.clone())
                    .map_err(|error| format!("Could not show the page: {error}"))?;
                let _ = window.set_title(&window_title(title));
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
                return Ok(now.serial);
            }
            (_, _, Some(window)) => {
                // Another game's copy (its own data folder): a new window, where this one stands.
                *lock(&OUT) = None;
                note_place(&window);
                let _ = window.destroy();
            }
            // None open (or it went meanwhile): a new one.
            (_, _, None) => {
                *lock(&OUT) = None;
            }
        }

        let serial = SERIAL.fetch_add(1, Ordering::Relaxed) + 1;
        *lock(&OUT) = Some(Shown {
            now: OutNow {
                serial,
                pack_id: pack_id.to_owned(),
            },
            pack: pack.to_path_buf(),
            url: Some(start.to_string()),
        });
        let window = match build(app, &store, pack_id, title) {
            Ok(window) => window,
            Err(error) => {
                *lock(&OUT) = None;
                return Err(error);
            }
        };

        // Where it was last (this run, or kept), when that is on a screen now.
        let kept = app
            .path()
            .app_local_data_dir()
            .ok()
            .and_then(|data| place::read_file(&place_file(&data)));
        let last = *lock(&LAST_PLACE);
        match opening_place(last, kept, &screens(&window)) {
            Some(place) => {
                let _ = window.set_position(PhysicalPosition::new(place.x, place.y));
                let _ = window.set_size(PhysicalSize::new(place.width, place.height));
                if place.maximized {
                    let _ = window.maximize();
                }
            }
            None => {
                let _ = window.center();
            }
        }
        watch(app, &window, serial);
        let _ = window.show();
        let _ = window.set_focus();

        let pack = pack.to_path_buf();
        let closing = window.clone();
        let label = crate::commands::short(start.as_str());
        window
            .with_webview(move |platform| {
                if answer::attach(&platform, store, pack, &start, label).is_err() {
                    // Never shown without the shell answering its requests.
                    let _ = closing.destroy();
                }
            })
            .map_err(|error| format!("Could not open the offline site's window: {error}"))?;
        Ok(serial)
    }

    /// The window, closed and empty, as `play::view::open` makes the view in the reader.
    fn build<R: Runtime>(
        app: &AppHandle<R>,
        store: &std::sync::Arc<crate::offline::store::Store>,
        pack_id: &str,
        title: &str,
    ) -> Result<WebviewWindow<R>, String> {
        let folder = data_folder(app, pack_id)?;
        std::fs::create_dir_all(&folder)
            .map_err(|error| format!("Cannot make the offline site's data folder: {error}"))?;
        let blank: Url = "about:blank"
            .parse()
            .map_err(|_| "Cannot open an empty page.".to_owned())?;
        let nowhere: Url = "http://127.0.0.1:9"
            .parse()
            .map_err(|_| "Cannot set up the offline site.".to_owned())?;
        let menu =
            menu(app).map_err(|error| format!("Could not make the window's menu: {error}"))?;
        let navigation = std::sync::Arc::clone(store);
        let navigation_app = app.clone();
        let new_window = std::sync::Arc::clone(store);
        let new_window_app = app.clone();
        let mut builder = WebviewWindowBuilder::new(app, OUT_WINDOW, WebviewUrl::External(blank))
            .title(window_title(title))
            .inner_size(FIRST_SIZE.0, FIRST_SIZE.1)
            .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
            .visible(false)
            .menu(menu)
            .on_menu_event(|window, event| on_menu(window.app_handle(), event.id().as_ref()))
            .on_navigation(move |next| match going(&navigation, next.as_str()) {
                Going::Stay => {
                    if next.as_str() != "about:blank" {
                        if let Some(shown) = lock(&OUT).as_mut() {
                            shown.url = Some(next.to_string());
                        }
                    }
                    true
                }
                // The note that the copy does not hold the page: not a page to bring back.
                Going::Note => true,
                Going::Online(page) => {
                    view::to_browser(&navigation_app, &page);
                    false
                }
                Going::Browser => {
                    view::to_browser(&navigation_app, next);
                    false
                }
                Going::Nowhere => false,
            })
            // A link that asks for a new window: a page the copy holds opens in this one.
            .on_new_window(move |next, _features| {
                match going(&new_window, next.as_str()) {
                    Going::Stay | Going::Note => {
                        if let Some(window) = new_window_app.get_webview_window(OUT_WINDOW) {
                            let _ = window.navigate(next);
                        }
                    }
                    Going::Online(page) => view::to_browser(&new_window_app, &page),
                    Going::Browser => view::to_browser(&new_window_app, &next),
                    Going::Nowhere => {}
                }
                NewWindowResponse::Deny
            })
            .on_download(|_, _| false)
            // The page's own title, then "— Offline site".
            .on_document_title_changed(|window, title| {
                if !title.trim().is_empty() && title != "about:blank" {
                    let _ = window.set_title(&window_title(&title));
                }
            });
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
        if let Some(script) = hide_script(&store.index.hide) {
            builder = builder.initialization_script(script);
        }
        builder
            .build()
            .map_err(|error| format!("Could not open the offline site's window: {error}"))
    }

    /// The window's menu bar: Back, Forward, Reload and Close, with the
    /// keys a browser has for them.
    fn menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
        let back = MenuItem::with_id(app, MENU_BACK, "&Back", true, Some("Alt+Left"))?;
        let forward = MenuItem::with_id(app, MENU_FORWARD, "&Forward", true, Some("Alt+Right"))?;
        let reload = MenuItem::with_id(app, MENU_RELOAD, "&Reload", true, Some("F5"))?;
        let close = MenuItem::with_id(app, MENU_CLOSE, "&Close", true, Some("Ctrl+W"))?;
        Menu::with_items(app, &[&back, &forward, &reload, &close])
    }

    /// Does what an item of the window's menu says.
    fn on_menu<R: Runtime>(app: &AppHandle<R>, id: &str) {
        let Some(window) = app.get_webview_window(OUT_WINDOW) else {
            return;
        };
        match id {
            MENU_BACK | MENU_FORWARD => {
                let back = id == MENU_BACK;
                let _ = window.with_webview(move |platform| {
                    // SAFETY: run on the webview's own thread, with the
                    // interfaces `with_webview` gives.
                    unsafe {
                        if let Ok(core) = platform.controller().CoreWebView2() {
                            let _ = if back {
                                core.GoBack()
                            } else {
                                core.GoForward()
                            };
                        }
                    }
                });
            }
            MENU_RELOAD => {
                let _ = window.reload();
            }
            MENU_CLOSE => {
                let _ = window.close();
            }
            _ => {}
        }
    }

    /// Follows the window: where it stands, and its closing, which the web
    /// app hears of while it is the window open (`serial`).
    fn watch<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>, serial: u64) {
        let app = app.clone();
        let watched = window.clone();
        window.on_window_event(move |event| match event {
            WindowEvent::Moved(_) | WindowEvent::Resized(_) => note_place(&watched),
            WindowEvent::CloseRequested { .. } => note_place(&watched),
            WindowEvent::Destroyed => {
                keep_place(&app);
                let mut out = lock(&OUT);
                if out.as_ref().is_some_and(|shown| shown.now.serial == serial) {
                    let shown = out.take().expect("checked above");
                    drop(out);
                    let url = store_of(&shown.pack)
                        .zip(shown.url.clone())
                        .and_then(|(store, url)| store.holds_page(&url).then_some(url));
                    let _ = app.emit_to(
                        MAIN_WINDOW,
                        CLOSED_EVENT,
                        OutClosed {
                            serial,
                            pack_id: shown.now.pack_id,
                            url,
                        },
                    );
                }
            }
            _ => {}
        });
    }

    /// Closes the window, if it is open, without the web app hearing of it
    /// (it asked): what it showed, for the reader to show it again.
    pub fn close<R: Runtime>(app: &AppHandle<R>) -> BroughtBack {
        let shown = lock(&OUT).take();
        let window = app.get_webview_window(OUT_WINDOW);
        let url = shown.as_ref().and_then(|shown| shown_page(app, shown));
        if let Some(window) = &window {
            note_place(window);
            if let Err(error) = window.destroy() {
                activity::warn(
                    Area::Import,
                    format!("Could not close the offline site's window: {error}"),
                );
            }
        }
        BroughtBack {
            closed: window.is_some(),
            pack_id: shown.map(|shown| shown.now.pack_id),
            url,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_the_window_after_its_page() {
        assert_eq!(
            window_title("Keeper overview"),
            "Keeper overview — Offline site"
        );
        assert_eq!(
            window_title("  Lantern\n  builds\t planner "),
            "Lantern builds planner — Offline site"
        );
        assert_eq!(window_title(""), "Offline site");
        assert_eq!(window_title(" \n "), "Offline site");
        assert_eq!(window_title("a\u{7}b"), "ab — Offline site");
        let long = window_title(&"x".repeat(500));
        assert_eq!(
            long.chars().count(),
            MAX_TITLE_CHARS + TITLE_END.chars().count()
        );
        assert!(long.ends_with("x… — Offline site"));
    }

    #[test]
    fn one_window_for_every_game() {
        let now = OutNow {
            serial: 3,
            pack_id: "lantern-builds".to_owned(),
        };
        assert_eq!(opening(None, "lantern-builds"), Opening::New);
        assert_eq!(opening(Some(&now), "lantern-builds"), Opening::Navigate);
        assert_eq!(opening(Some(&now), "harbour-wiki"), Opening::Replace);
    }

    const SCREEN: Screen = Screen {
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
    };

    fn place(x: i32, y: i32, maximized: bool) -> WindowPlace {
        WindowPlace {
            x,
            y,
            width: 1100,
            height: 760,
            maximized,
        }
    }

    #[test]
    fn opens_where_it_was_last_when_that_is_on_a_screen() {
        // Nothing kept: its first size, in the middle.
        assert_eq!(opening_place(None, None, &[SCREEN]), None);
        // Kept from an earlier run.
        assert_eq!(
            opening_place(None, Some(place(200, 120, false)), &[SCREEN]),
            Some(place(200, 120, false))
        );
        // Where a window of this run stood wins over the file.
        assert_eq!(
            opening_place(
                Some(place(400, 50, true)),
                Some(place(200, 120, false)),
                &[SCREEN]
            ),
            Some(place(400, 50, true))
        );
        // A place on a screen that is not there any more is not used.
        assert_eq!(
            opening_place(None, Some(place(-1500, 40, false)), &[SCREEN]),
            None
        );
        assert_eq!(opening_place(None, Some(place(200, 120, false)), &[]), None);
    }

    #[test]
    fn keeps_its_place_in_a_file_of_its_own() {
        let dir = crate::tiles::store::tests::TempDir::new("offline-window-place");
        let file = place_file(&dir.0);
        assert!(file.ends_with(PLACE_FILE));
        assert_ne!(PLACE_FILE, crate::background::place::PLACE_FILE);
        assert_eq!(crate::background::place::read_file(&file), None);
        crate::background::place::write_file(&file, &place(-300, 64, true)).unwrap();
        assert_eq!(
            crate::background::place::read_file(&file),
            Some(place(-300, 64, true))
        );
        // The main window's place is another file.
        assert_eq!(crate::background::place::read(&dir.0), None);
    }

    #[test]
    fn says_which_window_closed() {
        let closed = OutClosed {
            serial: 2,
            pack_id: "lq".to_owned(),
            url: Some("https://builds.example.org/lq/planner".to_owned()),
        };
        assert_eq!(
            serde_json::to_value(&closed).unwrap(),
            serde_json::json!({
                "serial": 2,
                "packId": "lq",
                "url": "https://builds.example.org/lq/planner"
            })
        );
        assert_eq!(
            serde_json::to_value(crate::offline::play::BroughtBack::default()).unwrap(),
            serde_json::json!({ "closed": false, "packId": null, "url": null })
        );
    }
}
