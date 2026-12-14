//! A guard for the lists of the web app's commands: every command the shell
//! registers (`invoke_handler` in `lib.rs`) must be named in `build.rs`,
//! which writes a permission for it, and granted in the capability of its
//! build (`capabilities/main.json`, or `capabilities/downloads/` for the
//! commands of a build with downloads). A command registered and not listed
//! there is refused at run time ("Command … not allowed by ACL"), which no
//! other test sees, so the lists are compared here as text. The commands the
//! web app calls (`apps/web/src/desktop.ts` and `pageViewBridge.ts`) are
//! compared with them too: a call of a command no build has is refused as
//! "not found", and a command nothing calls is one the web view can reach
//! for no reason. `e2e/commands.js` then calls each one from the window of
//! a built app, where the capabilities are applied.

use std::collections::BTreeSet;

const LIB: &str = include_str!("lib.rs");
const BUILD: &str = include_str!("../build.rs");
const MAIN_CAPABILITY: &str = include_str!("../capabilities/main.json");
const DOWNLOADS_CAPABILITY: &str = include_str!("../capabilities/downloads/main-downloads.json");
const COMPANION_CAPABILITY: &str = include_str!("../capabilities/companion.json");
/// The web app's bridges to the shell: every command it calls is named in them.
const WEB_BRIDGES: [(&str, &str); 2] = [
    (
        "apps/web/src/desktop.ts",
        include_str!("../../../web/src/desktop.ts"),
    ),
    (
        "apps/web/src/pageViewBridge.ts",
        include_str!("../../../web/src/pageViewBridge.ts"),
    ),
];

/// The text between `start` and the first `end` after it.
fn between<'a>(text: &'a str, start: &str, end: &str) -> &'a str {
    let from = text
        .find(start)
        .unwrap_or_else(|| panic!("no `{start}` in the file"))
        + start.len();
    let to = text[from..]
        .find(end)
        .unwrap_or_else(|| panic!("no `{end}` after `{start}`"));
    &text[from..from + to]
}

/// The names of the commands a `generate_handler!` list registers, by
/// their last path segment (`commands::video_keep` is `video_keep`).
fn registered(list: &str) -> BTreeSet<String> {
    list.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with("//") && !line.starts_with('$'))
        .map(|line| {
            let path = line.trim_end_matches(',');
            path.rsplit("::").next().unwrap_or(path).to_owned()
        })
        .collect()
}

/// The names of a `const …: &[&str] = &[…];` list of `build.rs`.
fn listed(build: &str, name: &str) -> BTreeSet<String> {
    between(build, &format!("const {name}: &[&str] = &["), "];")
        .lines()
        .map(str::trim)
        .filter(|line| line.starts_with('"'))
        .map(|line| line.trim_end_matches(',').trim_matches('"').to_owned())
        .collect()
}

/// The commands a capability grants (`allow-video-keep` is `video_keep`).
fn granted(capability: &str) -> BTreeSet<String> {
    let value: serde_json::Value = serde_json::from_str(capability).expect("a capability is JSON");
    value["permissions"]
        .as_array()
        .expect("a capability lists permissions")
        .iter()
        .filter_map(serde_json::Value::as_str)
        .filter_map(|permission| permission.strip_prefix("allow-"))
        .map(|name| name.replace('-', "_"))
        .collect()
}

/// What `left` holds that `right` does not, for a message.
fn missing(left: &BTreeSet<String>, right: &BTreeSet<String>) -> Vec<String> {
    left.difference(right).cloned().collect()
}

#[test]
fn every_command_of_every_build_is_listed_and_granted() {
    let shell = registered(between(LIB, "tauri::generate_handler![", "$($more)*"));
    let build = listed(BUILD, "COMMANDS");
    let capability = granted(MAIN_CAPABILITY);
    assert!(
        shell.len() > 50,
        "the list of lib.rs was not read: {shell:?}"
    );
    assert!(
        missing(&shell, &build).is_empty(),
        "registered in lib.rs but not in COMMANDS of build.rs: {:?}",
        missing(&shell, &build)
    );
    assert!(
        missing(&build, &shell).is_empty(),
        "in COMMANDS of build.rs but not registered in lib.rs: {:?}",
        missing(&build, &shell)
    );
    assert!(
        missing(&build, &capability).is_empty(),
        "in COMMANDS of build.rs but not granted in capabilities/main.json: {:?}",
        missing(&build, &capability)
    );
    assert!(
        missing(&capability, &build).is_empty(),
        "granted in capabilities/main.json but not in COMMANDS of build.rs: {:?}",
        missing(&capability, &build)
    );
}

#[test]
fn every_command_of_a_build_with_downloads_is_listed_and_granted() {
    let shell = registered(between(LIB, "return viewer_commands![", "];"));
    let build = listed(BUILD, "DOWNLOAD_COMMANDS");
    let capability = granted(DOWNLOADS_CAPABILITY);
    assert!(
        shell.len() > 20,
        "the list of lib.rs was not read: {shell:?}"
    );
    assert!(
        missing(&shell, &build).is_empty(),
        "registered in lib.rs but not in DOWNLOAD_COMMANDS of build.rs: {:?}",
        missing(&shell, &build)
    );
    assert!(
        missing(&build, &shell).is_empty(),
        "in DOWNLOAD_COMMANDS of build.rs but not registered in lib.rs: {:?}",
        missing(&build, &shell)
    );
    assert!(
        missing(&build, &capability).is_empty(),
        "in DOWNLOAD_COMMANDS of build.rs but not granted in capabilities/downloads/main-downloads.json: {:?}",
        missing(&build, &capability)
    );
    assert!(
        missing(&capability, &build).is_empty(),
        "granted in capabilities/downloads/main-downloads.json but not in DOWNLOAD_COMMANDS of build.rs: {:?}",
        missing(&capability, &build)
    );
}

#[test]
fn reads_the_lists_as_written() {
    let shell = registered("\n    commands::desktop_info,\n    videos::commands::video_keep,\n    // a note\n    $($more)*\n");
    assert_eq!(
        shell,
        BTreeSet::from(["desktop_info".to_owned(), "video_keep".to_owned()])
    );
    let build = listed(
        "const COMMANDS: &[&str] = &[\n    \"desktop_info\",\n    \"video_keep\",\n];",
        "COMMANDS",
    );
    assert_eq!(build, shell);
    assert_eq!(
        granted(r#"{"permissions": ["allow-video-keep", "core:event:allow-listen"]}"#),
        BTreeSet::from(["video_keep".to_owned()])
    );
}

/// The commands a web bridge calls: the first argument of each `call(…)` or
/// `invoke(…)` written as a string (`call('tiles_plan', …)`,
/// `call<Type>('x')`, `invoke('import_keep_model', …)`), other than the
/// plugins' own (`plugin:event|listen`).
fn called(source: &str) -> BTreeSet<String> {
    let mut names = BTreeSet::new();
    for word in ["call", "invoke"] {
        let mut rest = source;
        while let Some(at) = rest.find(word) {
            let before = rest[..at].chars().next_back();
            rest = &rest[at + word.len()..];
            if before.is_some_and(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.') {
                continue;
            }
            let mut after = rest;
            if let Some(generic) = after.strip_prefix('<') {
                // `call<Type<Inner>>(`: skip to the `>` that closes the first `<`.
                let mut depth = 1;
                let Some(end) = generic.char_indices().find_map(|(i, c)| {
                    match c {
                        '<' => depth += 1,
                        '>' => depth -= 1,
                        _ => {}
                    }
                    (depth == 0).then_some(i)
                }) else {
                    continue;
                };
                after = &generic[end + 1..];
            }
            let Some(args) = after.strip_prefix('(') else {
                continue;
            };
            let args = args.trim_start();
            let Some(quoted) = args.strip_prefix('\'') else {
                continue;
            };
            let Some(end) = quoted.find('\'') else {
                continue;
            };
            let name = &quoted[..end];
            if !name.is_empty()
                && name
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
            {
                names.insert(name.to_owned());
            }
        }
    }
    names
}

#[test]
fn every_command_the_web_app_calls_is_listed_and_every_listed_one_is_called() {
    let listed_all: BTreeSet<String> = listed(BUILD, "COMMANDS")
        .into_iter()
        .chain(listed(BUILD, "DOWNLOAD_COMMANDS"))
        .collect();
    let mut web = BTreeSet::new();
    for (name, source) in WEB_BRIDGES {
        let calls = called(source);
        assert!(!calls.is_empty(), "no command calls were read from {name}");
        web.extend(calls);
    }
    assert!(
        web.len() > 100,
        "the calls of the web app were not read: {web:?}"
    );
    assert!(
        missing(&web, &listed_all).is_empty(),
        "called by the web app but in no list of build.rs (refused as not found): {:?}",
        missing(&web, &listed_all)
    );
    assert!(
        missing(&listed_all, &web).is_empty(),
        "in build.rs but never called by the web app (remove it, or call it): {:?}",
        missing(&listed_all, &web)
    );
}

#[test]
fn reads_the_web_app_calls_as_written() {
    let source = "info: () => call('desktop_info'),\n\
        plan: (id) => call<Plan<string>>('tiles_plan', { id }),\n\
        keep: invoke('import_keep_model', part, {}),\n\
        listen: invoke('plugin:event|listen', {}),\n\
        recall('not_a_command'),\n\
        call(command, args),\n";
    assert_eq!(
        called(source),
        BTreeSet::from([
            "desktop_info".to_owned(),
            "import_keep_model".to_owned(),
            "tiles_plan".to_owned(),
        ])
    );
}

/// The value of a capability's top-level `key`, if it has one.
fn capability_list(capability: &str, key: &str) -> Option<Vec<String>> {
    let value: serde_json::Value = serde_json::from_str(capability).expect("a capability is JSON");
    value.get(key).map(|list| {
        list.as_array()
            .expect("a list")
            .iter()
            .map(|item| item.as_str().expect("a label").to_owned())
            .collect()
    })
}

/// The "Offline site" view is a second webview of the app's window
/// (`offline/play.rs`): a capability that named the window, not the app's
/// own webview, would grant the view every command too. Its window of its
/// own (`offline/out.rs`) is named by none either.
#[test]
fn capabilities_name_the_apps_own_webview_and_never_its_window() {
    for (name, capability) in [
        ("capabilities/main.json", MAIN_CAPABILITY),
        (
            "capabilities/downloads/main-downloads.json",
            DOWNLOADS_CAPABILITY,
        ),
    ] {
        assert_eq!(
            capability_list(capability, "windows"),
            None,
            "{name} names windows: name the main webview instead"
        );
        assert_eq!(
            capability_list(capability, "webviews"),
            Some(vec![crate::MAIN_WINDOW.to_owned()]),
            "{name} must name the main webview only"
        );
        assert!(
            !capability.contains(&format!("\"{}\"", crate::offline::play::OFFLINE_VIEW))
                && !capability.contains(&format!("\"{}\"", "offline-site-window"))
                && !capability.contains("\"remote\""),
            "{name} must not reach the offline view, its window or a remote page"
        );
    }
}

/// The small window that stays on top (`companion.rs`) has a capability of
/// its own: for its own webview only, granting commands every build has,
/// and none that opens a file dialog, deletes, downloads or changes the
/// app's settings.
#[test]
fn the_small_window_on_top_is_granted_only_what_showing_a_game_takes() {
    assert_eq!(capability_list(COMPANION_CAPABILITY, "windows"), None);
    assert_eq!(
        capability_list(COMPANION_CAPABILITY, "webviews"),
        Some(vec![crate::companion::COMPANION_WINDOW.to_owned()])
    );
    let build = listed(BUILD, "COMMANDS");
    let capability = granted(COMPANION_CAPABILITY);
    assert!(
        missing(&capability, &build).is_empty(),
        "granted in capabilities/companion.json but not in COMMANDS of build.rs: {:?}",
        missing(&capability, &build)
    );
    for command in &capability {
        for word in [
            "delete",
            "remove",
            "pick",
            "choose",
            "save_",
            "export",
            "import",
            "background",
            "steam",
            "update",
            "exit",
            "offline",
            "made_pack",
            "packfile",
            "open_pack",
            "add_folder",
            "own_game",
            "saves",
            "game_folder",
            "game_files",
            "guidebook",
            "companion_open",
        ] {
            assert!(
                !command.contains(word),
                "capabilities/companion.json grants {command}, which the small window must not have"
            );
        }
    }
    for needed in [
        "desktop_info",
        "library_list",
        "own_pages_read",
        "own_pages_write",
        "progress_file_sync",
        "app_log_error",
        "companion_close",
        "companion_click_through",
    ] {
        assert!(
            capability.contains(needed),
            "the small window needs {needed}"
        );
    }
    let value: serde_json::Value = serde_json::from_str(COMPANION_CAPABILITY).unwrap();
    let plugins: Vec<&str> = value["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(serde_json::Value::as_str)
        .filter(|permission| permission.contains(':'))
        .collect();
    assert_eq!(
        plugins,
        ["core:event:allow-listen", "core:event:allow-unlisten"]
    );
}
