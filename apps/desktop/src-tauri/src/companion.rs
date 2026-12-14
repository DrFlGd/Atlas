//! "Keep on top": a small second window of the app that stays above other
//! windows, over the game, showing the game shown's map, a list or a guide
//! page. It is the web app itself in a window of its own (`?companion=1`),
//! with the same app data: progress (kept in the web view's own storage)
//! and the person's own files, so a change made in one window shows in the
//! other (the web app tells the other window, see `windowSync.ts`).
//!
//! - **Where it works.** On every desktop. Android has no second window.
//! - **See-through** ([`SEE_THROUGH`]): the window is made transparent and
//!   the web app shows itself as see-through as the person chooses. On
//!   Windows and Linux; macOS gives a transparent window only through a
//!   private API this app does not use, so it is not offered there.
//! - **Click-through** ([`CLICK_THROUGH`]): presses go through the window
//!   to the game below. Only on Windows, and only while the key that ends
//!   it ([`LEAVE_KEYS`]) is registered with the system: a person must never
//!   be left with a window they cannot press. If the system does not take
//!   the key, click-through is refused with why. Pressing the key, turning
//!   it off in the app's window, or closing either window ends it. On Linux
//!   the system may not pass the key to Atlas (Wayland), so it is not
//!   offered there.
//! - **Size and place** are kept in the app's data folder
//!   (`companion-window.json`, the form of `background::place`) when the
//!   window closes, and used when it opens next, when they are on a screen.
//!
//! The window loads only the app's own pages; a web link opens in the
//! system browser, as from the main window. Its capability
//! (`capabilities/companion.json`) grants it the commands for showing a
//! game and keeping the person's own things, not file dialogs, deleting,
//! downloads or settings of the app.

use serde::Serialize;
use tauri::{AppHandle, Runtime};

/// The window's label, which its capability names.
pub const COMPANION_WINDOW: &str = "companion";
/// The event that tells both windows the small window opened, closed, or
/// let presses through or stopped, with [`CompanionState`].
pub const CHANGED: &str = "companion-changed";
/// The key that ends click-through, as a person reads it.
pub const LEAVE_KEYS: &str = "Ctrl+Alt+T";

/// The small window is offered: on a desktop.
pub const OFFERED: bool = cfg!(desktop);
/// See-through is offered (see the module).
pub const SEE_THROUGH: bool = cfg!(any(windows, target_os = "linux"));
/// Click-through is offered (see the module).
pub const CLICK_THROUGH: bool = cfg!(windows);

/// Why see-through is not offered here.
const NO_SEE_THROUGH: &str = "On this system the small window cannot be see-through.";
/// Why click-through is not offered here.
const NO_CLICK_THROUGH: &str = "Only on Windows can presses go through the small window, since only there Atlas is sure to hear the key that stops it.";
/// What a command answers where there is no small window.
#[cfg(not(desktop))]
const NOT_HERE: &str = "This device has no small window that stays on top.";

/// The sizes of the window, in logical pixels.
#[cfg(desktop)]
const FIRST_SIZE: (f64, f64) = (420.0, 640.0);
#[cfg(desktop)]
const MIN_SIZE: (f64, f64) = (300.0, 260.0);

/// What the small window offers here, for `desktop_info`.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CompanionOffer {
    pub see_through: bool,
    pub click_through: bool,
    pub leave_keys: &'static str,
    /// Why a part is not offered here, in words; none when all is.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub why_not: Option<String>,
}

/// What `desktop_info` says of the small window; none on Android.
pub fn offer() -> Option<CompanionOffer> {
    OFFERED.then(|| CompanionOffer {
        see_through: SEE_THROUGH,
        click_through: CLICK_THROUGH,
        leave_keys: LEAVE_KEYS,
        why_not: match (SEE_THROUGH, CLICK_THROUGH) {
            (true, true) => None,
            (true, false) => Some(NO_CLICK_THROUGH.to_owned()),
            (false, true) => Some(NO_SEE_THROUGH.to_owned()),
            (false, false) => Some(format!("{NO_SEE_THROUGH} {NO_CLICK_THROUGH}")),
        },
    })
}

/// How the small window is now, for both windows.
#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CompanionState {
    pub open: bool,
    pub click_through: bool,
}

/// The views the window opens at.
const VIEWS: &[&str] = &["map", "lists", "guides"];
/// The longest page id taken.
const MAX_PAGE_ID: usize = 400;

/// The address of the app's page in the small window: `index.html` with
/// `companion=1`, the view, and the page to open (an id of the app's own
/// form: letters, digits and `:._-` only). `None` for anything else.
pub fn start_address(view: &str, page: Option<&str>) -> Option<String> {
    if !VIEWS.contains(&view) {
        return None;
    }
    let mut address = format!("index.html?companion=1&view={view}");
    if let Some(page) = page {
        let fits = !page.is_empty()
            && page.len() <= MAX_PAGE_ID
            && page
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '.' | '_' | '-'));
        if !fits {
            return None;
        }
        address.push_str("&page=");
        address.push_str(page);
    }
    Some(address)
}

#[cfg(desktop)]
mod shell {
    use std::sync::{Mutex, PoisonError};

    use tauri::{
        AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, Runtime, WebviewUrl,
        WebviewWindow, WebviewWindowBuilder, WindowEvent,
    };

    use super::{
        CompanionState, CHANGED, CLICK_THROUGH, COMPANION_WINDOW, FIRST_SIZE, MIN_SIZE,
        NO_CLICK_THROUGH, SEE_THROUGH,
    };
    use crate::{
        activity::{self, Area},
        background::place::{self, Screen, WindowPlace},
        MAIN_WINDOW,
    };

    /// The file in the app's data folder.
    const PLACE_FILE: &str = "companion-window.json";

    /// Whether presses go through the window now.
    static CLICK_THROUGH_ON: Mutex<bool> = Mutex::new(false);
    /// Where the window stood last, while open.
    static LAST_PLACE: Mutex<Option<WindowPlace>> = Mutex::new(None);

    fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
        mutex.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn state<R: Runtime>(app: &AppHandle<R>) -> CompanionState {
        CompanionState {
            open: app.get_webview_window(COMPANION_WINDOW).is_some(),
            click_through: *lock(&CLICK_THROUGH_ON),
        }
    }

    fn tell<R: Runtime>(app: &AppHandle<R>) {
        let now = state(app);
        let _ = app.emit_to(MAIN_WINDOW, CHANGED, now.clone());
        let _ = app.emit_to(COMPANION_WINDOW, CHANGED, now);
    }

    /// Opens the window at `address`, or brings it forward when it is open.
    pub fn open<R: Runtime>(app: &AppHandle<R>, address: String) -> Result<(), String> {
        if let Some(window) = app.get_webview_window(COMPANION_WINDOW) {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            return Ok(());
        }
        let dev_url = if tauri::is_dev() {
            app.config().build.dev_url.clone()
        } else {
            None
        };
        let navigation_app = app.clone();
        let new_window_app = app.clone();
        let builder =
            WebviewWindowBuilder::new(app, COMPANION_WINDOW, WebviewUrl::App(address.into()))
                .title("Atlas – on top")
                .inner_size(FIRST_SIZE.0, FIRST_SIZE.1)
                .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
                .always_on_top(true)
                .visible(false)
                .on_navigation(move |url| {
                    if crate::is_app_url(url, dev_url.as_ref()) {
                        return true;
                    }
                    crate::open_link_outside(&navigation_app, url);
                    false
                })
                .on_new_window(move |url, _features| {
                    crate::open_link_outside(&new_window_app, &url);
                    tauri::webview::NewWindowResponse::Deny
                });
        let builder = if SEE_THROUGH {
            builder.transparent(true)
        } else {
            builder
        };
        let window = builder
            .build()
            .map_err(|error| format!("Could not open the small window: {error}"))?;
        if let Some(kept) = kept_place(app) {
            if kept.on_a_screen(&screens(&window)) {
                let _ = window.set_position(PhysicalPosition::new(kept.x, kept.y));
                let _ = window.set_size(PhysicalSize::new(kept.width, kept.height));
            }
        }
        let _ = window.show();
        let _ = window.set_focus();
        let events_app = app.clone();
        let events_window = window.clone();
        window.on_window_event(move |event| match event {
            WindowEvent::Moved(_) | WindowEvent::Resized(_) => note_place(&events_window),
            WindowEvent::Destroyed => {
                keep_place(&events_app);
                let _ = set_click_through(&events_app, false);
                tell(&events_app);
            }
            _ => {}
        });
        note_place(&window);
        tell(app);
        Ok(())
    }

    /// Closes the window, when it is open.
    pub fn close<R: Runtime>(app: &AppHandle<R>) {
        if let Some(window) = app.get_webview_window(COMPANION_WINDOW) {
            let _ = window.close();
        }
    }

    /// Lets presses go through the window, or stops it. On: only with the
    /// key that ends it registered with the system.
    pub fn set_click_through<R: Runtime>(app: &AppHandle<R>, on: bool) -> Result<(), String> {
        let window = app.get_webview_window(COMPANION_WINDOW);
        if on {
            if !CLICK_THROUGH {
                return Err(NO_CLICK_THROUGH.to_owned());
            }
            let Some(window) = window else {
                return Err("The small window is not open.".to_owned());
            };
            keys::register(app)?;
            if let Err(error) = window.set_ignore_cursor_events(true) {
                keys::unregister(app);
                return Err(format!(
                    "Presses cannot go through the small window: {error}"
                ));
            }
            *lock(&CLICK_THROUGH_ON) = true;
        } else {
            let was = std::mem::replace(&mut *lock(&CLICK_THROUGH_ON), false);
            if let Some(window) = window {
                let _ = window.set_ignore_cursor_events(false);
            }
            if was {
                keys::unregister(app);
            }
        }
        tell(app);
        Ok(())
    }

    /// The key that ends click-through was pressed.
    pub fn leave_key_pressed<R: Runtime>(app: &AppHandle<R>) {
        let _ = set_click_through(app, false);
        if let Some(window) = app.get_webview_window(COMPANION_WINDOW) {
            let _ = window.set_focus();
        }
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

    fn note_place<R: Runtime>(window: &WebviewWindow<R>) {
        if window.is_minimized().unwrap_or(true) || !window.is_visible().unwrap_or(false) {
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
            *lock(&LAST_PLACE) = Some(place);
        }
    }

    fn kept_place<R: Runtime>(app: &AppHandle<R>) -> Option<WindowPlace> {
        let data = app.path().app_data_dir().ok()?;
        place::read_file(&data.join(PLACE_FILE))
    }

    fn keep_place<R: Runtime>(app: &AppHandle<R>) {
        let Some(place) = lock(&LAST_PLACE).take() else {
            return;
        };
        let Ok(data) = app.path().app_data_dir() else {
            return;
        };
        if let Err(error) = place::write_file(&data.join(PLACE_FILE), &place) {
            activity::warn(
                Area::App,
                format!("Could not keep where the small window was: {error}"),
            );
        }
    }

    /// The key that ends click-through, registered with the system only
    /// while presses go through the window, on Windows.
    #[cfg(windows)]
    mod keys {
        use tauri::{AppHandle, Runtime};
        use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut};

        pub fn leave_shortcut() -> Shortcut {
            Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyT)
        }

        pub fn register<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
            let shortcuts = app.global_shortcut();
            let shortcut = leave_shortcut();
            if shortcuts.is_registered(shortcut) {
                return Ok(());
            }
            shortcuts.register(shortcut).map_err(|_| {
                format!(
                    "Another program uses {} already, so presses cannot go through the small window: Atlas would not hear the key that stops it.",
                    super::super::LEAVE_KEYS
                )
            })
        }

        pub fn unregister<R: Runtime>(app: &AppHandle<R>) {
            let _ = app.global_shortcut().unregister(leave_shortcut());
        }
    }

    #[cfg(not(windows))]
    mod keys {
        use tauri::{AppHandle, Runtime};

        pub fn register<R: Runtime>(_app: &AppHandle<R>) -> Result<(), String> {
            Err(super::NO_CLICK_THROUGH.to_owned())
        }

        pub fn unregister<R: Runtime>(_app: &AppHandle<R>) {}
    }

    #[cfg(windows)]
    pub use keys::leave_shortcut;
}

#[cfg(windows)]
pub use shell::leave_shortcut;
#[cfg(desktop)]
pub use shell::{close as close_window, leave_key_pressed};

/// Opens the small window at a view (`map`, `lists` or `guides`), and a
/// guide page in Guides; or brings it forward when it is open.
#[tauri::command]
pub fn companion_open<R: Runtime>(
    app: AppHandle<R>,
    view: String,
    page: Option<String>,
) -> Result<CompanionState, String> {
    let address = start_address(&view, page.as_deref())
        .ok_or_else(|| "The small window cannot open there.".to_owned())?;
    #[cfg(desktop)]
    {
        shell::open(&app, address)?;
        Ok(shell::state(&app))
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, address);
        Err(NOT_HERE.to_owned())
    }
}

/// Closes the small window.
#[tauri::command]
pub fn companion_close<R: Runtime>(app: AppHandle<R>) -> Result<CompanionState, String> {
    #[cfg(desktop)]
    {
        shell::close(&app);
        let _ = shell::set_click_through(&app, false);
        Ok(CompanionState {
            open: false,
            click_through: false,
        })
    }
    #[cfg(not(desktop))]
    {
        let _ = app;
        Err(NOT_HERE.to_owned())
    }
}

/// Whether the small window is open, and lets presses through.
#[tauri::command]
pub fn companion_state<R: Runtime>(app: AppHandle<R>) -> Result<CompanionState, String> {
    #[cfg(desktop)]
    return Ok(shell::state(&app));
    #[cfg(not(desktop))]
    {
        let _ = app;
        Err(NOT_HERE.to_owned())
    }
}

/// Lets presses go through the small window (`on`), or stops it.
#[tauri::command]
pub fn companion_click_through<R: Runtime>(
    app: AppHandle<R>,
    on: bool,
) -> Result<CompanionState, String> {
    #[cfg(desktop)]
    {
        shell::set_click_through(&app, on)?;
        Ok(shell::state(&app))
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, on);
        Err(NOT_HERE.to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_only_at_the_apps_own_views_and_pages() {
        assert_eq!(
            start_address("map", None).as_deref(),
            Some("index.html?companion=1&view=map")
        );
        assert_eq!(
            start_address("guides", Some("demo:guide:isle-portal")).as_deref(),
            Some("index.html?companion=1&view=guides&page=demo:guide:isle-portal")
        );
        assert_eq!(start_address("settings", None), None);
        assert_eq!(start_address("map&x=1", None), None);
        assert_eq!(start_address("guides", Some("")), None);
        assert_eq!(start_address("guides", Some("a&view=x")), None);
        assert_eq!(start_address("guides", Some("https://example.org/")), None);
        assert_eq!(start_address("guides", Some(&"a".repeat(401))), None);
    }

    #[test]
    fn says_what_is_offered_here() {
        let offer = offer();
        assert_eq!(offer.is_some(), cfg!(desktop));
        if let Some(offer) = offer {
            assert_eq!(offer.leave_keys, LEAVE_KEYS);
            assert_eq!(offer.why_not.is_none(), SEE_THROUGH && CLICK_THROUGH);
            // Presses never go through without the key that stops it.
            assert!(!offer.click_through || cfg!(windows));
        }
    }
}
