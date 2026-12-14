// @ts-check
/**
 * A small WebDriver client for the desktop tests: starts tauri-driver,
 * opens sessions on the built app and drives the page.
 */
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export const here = (/** @type {string} */ path) => fileURLToPath(new URL(path, import.meta.url));

/** The title of the app's window (`tauri.conf.json`, or the build's own name). */
async function mainWindowTitle() {
  const read = (/** @type {string} */ name) =>
    readFile(here(`../src-tauri/${name}`), 'utf8').then(
      (text) => JSON.parse(text),
      () => null,
    );
  const config = (await read('tauri.identity.conf.json')) ?? (await read('tauri.conf.json'));
  return String(config?.app?.windows?.[0]?.title ?? 'Atlas');
}
const exe = process.platform === 'win32' ? '.exe' : '';
/** The app binary: the first command-line argument, else the release build. */
export const appPath = process.argv[2] ?? here(`../src-tauri/target/release/atlas-desktop${exe}`);
export const resultsDir = here('../test-results/');

export const sleep = (/** @type {number} */ ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** Finds a free local port, so the test never collides with other servers. */
export function freePort() {
  return /** @type {Promise<number>} */ (
    new Promise((resolve, reject) => {
      const server = createServer();
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        server.close(() => {
          resolve(typeof address === 'object' && address ? address.port : 0);
        });
      });
    })
  );
}

/** The platforms these tests drive the built app on. */
export const windows = process.platform === 'win32';
export const linux = process.platform === 'linux';

/**
 * The app's identifier (the name of its own data folders), from the build's
 * config: a build with a name of its own (ATLAS_APP_NAME) leaves it in
 * `tauri.identity.conf.json`.
 */
export async function appIdentifier() {
  const config = JSON.parse(await readFile(here('../src-tauri/tauri.conf.json'), 'utf8'));
  const identity = await readFile(here('../src-tauri/tauri.identity.conf.json'), 'utf8').then(
    (text) => JSON.parse(text),
    () => null,
  );
  return /** @type {string} */ ((identity ?? config).identifier);
}

/**
 * @typedef {{
 *   root: string,
 *   opened: string | null,
 *   env: NodeJS.ProcessEnv,
 *   shared: string,
 *   maps: string,
 *   sites: string,
 *   log: string,
 *   appData: string,
 *   localAppData: string,
 * }} Environment
 * `root` is a new temporary folder for the test's own files. `opened` is the
 * file the stand-in system browser writes each link it is asked to open to,
 * or null where there is none (Windows). `shared` is the folder every Atlas
 * app on the computer shares (settings, logs, video tools), `maps` the
 * default maps folder in it, `sites` the folder of the person's site rules
 * files, `log` the activity log; `appData` and `localAppData` are the app's
 * own data folders (`app_data_dir` and `app_local_data_dir`).
 */

/**
 * A home for the app's data where the test may write and delete freely.
 *
 * On Linux: XDG_DATA_HOME and XDG_CONFIG_HOME point into a new temporary
 * folder, so the app starts as on a first launch and never touches the
 * user's data, and http(s) links open a script that only writes the URL to
 * `opened`.
 *
 * On Windows the app finds its folders through the system (known folders),
 * which no variable can point elsewhere: the test uses the real folders of
 * the account it runs as, and empties the app's own ones first, so the app
 * starts as on a first launch. That deletes Atlas's maps, settings and saved
 * progress of that account, so it is done only on a CI machine (`CI` set) or
 * when `ATLAS_E2E_RESET_APP_DATA=1` says the account's Atlas data may go.
 * There is no stand-in system browser on Windows (`opened` is null).
 * @returns {Promise<Environment>}
 */
export async function isolatedEnvironment() {
  // The long form of the path: Windows runners give TEMP as an 8.3 short
  // name (C:\Users\RUNNER~1\…), which a person's own folders never are.
  const root = realpathSync.native(await mkdtemp(join(tmpdir(), 'atlas-e2e-')));
  const identifier = await appIdentifier();
  if (windows) {
    const local = process.env.LOCALAPPDATA;
    const roaming = process.env.APPDATA;
    if (!local || !roaming) throw new Error('LOCALAPPDATA and APPDATA must be set on Windows.');
    const shared = join(local, 'Atlas');
    const own = [shared, join(roaming, identifier), join(local, identifier)];
    if (!process.env.CI && process.env.ATLAS_E2E_RESET_APP_DATA !== '1') {
      throw new Error(
        `On Windows these tests empty ${own.join(', ')} before they start the app. ` +
          'Set ATLAS_E2E_RESET_APP_DATA=1 to allow that (it deletes Atlas data of this account).',
      );
    }
    for (const folder of own) await removeFolder(folder);
    return {
      root,
      opened: null,
      env: { ...process.env },
      shared,
      maps: join(shared, 'Maps'),
      sites: join(shared, 'Sites'),
      log: join(shared, 'logs', 'atlas.log'),
      appData: join(roaming, identifier),
      localAppData: join(local, identifier),
    };
  }
  const data = join(root, 'data');
  const config = join(root, 'config');
  const opened = join(root, 'opened.txt');
  const browser = join(root, 'browser.sh');
  await mkdir(join(data, 'applications'), { recursive: true });
  await mkdir(config, { recursive: true });
  await writeFile(browser, `#!/bin/sh\nprintf '%s\\n' "$1" >> '${opened}'\n`);
  await chmod(browser, 0o755);
  await writeFile(
    join(data, 'applications', 'atlas-e2e-browser.desktop'),
    `[Desktop Entry]\nType=Application\nName=Test browser\nExec=${browser} %u\n` +
      'MimeType=x-scheme-handler/http;x-scheme-handler/https;\n',
  );
  const handlers =
    'x-scheme-handler/http=atlas-e2e-browser.desktop\nx-scheme-handler/https=atlas-e2e-browser.desktop\n';
  await writeFile(join(config, 'mimeapps.list'), `[Default Applications]\n${handlers}`);
  await writeFile(
    join(data, 'applications', 'mimeapps.list'),
    `[Default Applications]\n${handlers}`,
  );
  const shared = join(data, 'atlas');
  return {
    root,
    opened,
    env: {
      ...process.env,
      XDG_DATA_HOME: data,
      XDG_CONFIG_HOME: config,
      BROWSER: browser,
      // GTK keeps its settings (such as the file dialog's) in memory.
      GSETTINGS_BACKEND: 'memory',
    },
    shared,
    maps: join(shared, 'maps'),
    sites: join(shared, 'sites'),
    log: join(shared, 'logs', 'atlas.log'),
    appData: join(data, identifier),
    localAppData: join(data, identifier),
  };
}

/**
 * Removes a folder and everything in it. On Windows a file can stay in use
 * for a moment after the app that had it open ended (the embedded browser's
 * own processes end last), so it tries again for a while.
 * @param {string} folder
 */
export async function removeFolder(folder) {
  for (let start = Date.now(); ; await sleep(500)) {
    try {
      await rm(folder, { recursive: true, force: true });
      return;
    } catch (error) {
      if (Date.now() - start > 20_000) throw error;
    }
  }
}

/** Says why a part of a test does not run here, in the TAP style the checks print. @param {string} why */
export function skip(why) {
  console.log(`# skipped: ${why}`);
}

/**
 * Runs a PowerShell script (Windows) with the given environment variables
 * and returns what it printed.
 * @param {string} script @param {Record<string, string>} [vars]
 */
export function powershell(script, vars = {}) {
  const result = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, ...vars },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`PowerShell failed (${result.status}): ${result.stderr.trim()}`);
  }
  return result.stdout.trim();
}

/**
 * Windows functions of user32 for PowerShell: finding a top-level window of
 * this session by the start of its title, bringing it to the front, and
 * sending it the close request its close button sends (WM_CLOSE).
 */
const USER32 = `
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class AtlasWindows {
  delegate bool EnumProc(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr data);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int most);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr dialog, int id);
  public static IntPtr Find(string start, bool exact) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((window, data) => {
      if (!IsWindowVisible(window)) return true;
      var text = new StringBuilder(512);
      GetWindowText(window, text, 512);
      var title = text.ToString();
      if (exact ? title == start : title.StartsWith(start)) { found = window; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@
`;

/**
 * Sends the close request a window's close button sends to a window of the
 * app whose title starts with `title`. On Linux, through Xlib with Python's
 * ctypes (WM_DELETE_WINDOW): there is no window manager under Xvfb, and
 * xdotool's `windowclose` destroys the window instead, which ends the app.
 * On Windows, WM_CLOSE through user32. False when that cannot be done here.
 * @param {string} title @param {NodeJS.ProcessEnv} [env]
 */
export function closeWindowByHand(title, env = process.env) {
  if (windows) {
    try {
      const answer = powershell(
        `${USER32}
        $window = [AtlasWindows]::Find($env:ATLAS_E2E_TITLE, $false)
        if ($window -eq [IntPtr]::Zero) { 'none' } else {
          [void][AtlasWindows]::PostMessage($window, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero); 'sent'
        }`,
        { ATLAS_E2E_TITLE: title },
      );
      return answer.endsWith('sent');
    } catch {
      return false;
    }
  }
  const run = (/** @type {string} */ command, /** @type {string[]} */ args) =>
    execFileSync(command, args, { env }).toString().trim();
  const send = `
import ctypes, sys
x = ctypes.cdll.LoadLibrary('libX11.so.6')
x.XOpenDisplay.restype = ctypes.c_void_p
x.XOpenDisplay.argtypes = [ctypes.c_char_p]
x.XInternAtom.restype = ctypes.c_ulong
x.XInternAtom.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]
class Event(ctypes.Structure):
    _fields_ = [('type', ctypes.c_int), ('serial', ctypes.c_ulong), ('send_event', ctypes.c_int),
                ('display', ctypes.c_void_p), ('window', ctypes.c_ulong), ('message_type', ctypes.c_ulong),
                ('format', ctypes.c_int), ('l', ctypes.c_long * 5), ('pad', ctypes.c_long * 12)]
x.XSendEvent.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.c_long, ctypes.POINTER(Event)]
x.XFlush.argtypes = [ctypes.c_void_p]
x.XCloseDisplay.argtypes = [ctypes.c_void_p]
display = x.XOpenDisplay(None)
window = int(sys.argv[1])
event = Event(type=33, window=window, message_type=x.XInternAtom(display, b'WM_PROTOCOLS', 0), format=32)
event.l[0] = x.XInternAtom(display, b'WM_DELETE_WINDOW', 0)
sent = x.XSendEvent(display, window, 0, 0, ctypes.byref(event))
x.XFlush(display)
x.XCloseDisplay(display)
sys.exit(0 if sent else 1)
`;
  try {
    // Every window, by class: xdotool's name search does not read every title encoding.
    const id = run('xdotool', ['search', '--class', ''])
      .split('\n')
      .find((window) => {
        try {
          return run('xdotool', ['getwindowname', window]).startsWith(title);
        } catch {
          return false;
        }
      });
    if (!id) return false;
    run('python3', ['-I', '-c', send, id]);
    return true;
  } catch {
    return false;
  }
}

/** Whether a top-level window whose title starts with `title` is open. @param {string} title */
export function windowIsOpen(title) {
  if (windows) {
    return (
      powershell(
        `${USER32}
        if ([AtlasWindows]::Find($env:ATLAS_E2E_TITLE, $false) -eq [IntPtr]::Zero) { 'no' } else { 'yes' }`,
        { ATLAS_E2E_TITLE: title },
      ) === 'yes'
    );
  }
  try {
    return execFileSync('xdotool', ['search', '--name', `^${escapeRegExp(title)}`])
      .toString()
      .trim()
      .split('\n')
      .some(Boolean);
  } catch {
    return false;
  }
}

const escapeRegExp = (/** @type {string} */ text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * On Windows, a build made for these tests (`ATLAS_E2E_DIALOG_BUILD` set
 * when it was compiled) takes a dialog's answer from the file named in
 * `ATLAS_E2E_DIALOG_ANSWER` instead of showing the system's dialog, which
 * hosted runners could not be relied on to drive (see `window_test_answer`
 * in the shell). True when the answer was given and taken that way.
 * @param {string} title @param {string} path
 */
async function answerThroughFile(title, path) {
  const file = process.env.ATLAS_E2E_DIALOG_ANSWER;
  if (!windows || !file) return false;
  // Written beside it and renamed, so the app never reads a half-written
  // (empty) answer, which it would take as a cancelled dialog.
  await writeFile(`${file}.part`, path);
  await rename(`${file}.part`, file);
  for (let start = Date.now(); Date.now() - start < 20_000; await sleep(200)) {
    if (!existsSync(file)) {
      console.log(`"${title}": the app took ${path} (the test build's stand-in for the dialog)`);
      return true;
    }
  }
  throw new Error(`The app did not ask for "${title}" (its answer ${path} was not taken)`);
}

/**
 * Waits for a native file dialog with this title, then types a path into it
 * and presses Enter, as a person would. On Linux (GTK) with xdotool: Ctrl+L
 * opens the location field in an open dialog; in a save dialog it selects
 * the name field, and either way the typed path replaces its text. On
 * Windows Alt+N puts the focus in the dialog's name box and the path is
 * typed there with SendKeys; a file dialog that is still open afterwards
 * gets Enter once more, then fails the test with a clear message. A folder
 * dialog (`folder`) is left to `answerFolderDialog`.
 * @param {string} title @param {string} path @param {NodeJS.ProcessEnv} [env]
 * @param {boolean} [folder]
 */
export async function answerFileDialog(title, path, env = process.env, folder = false) {
  if (await answerThroughFile(title, path)) return;
  if (windows) {
    for (let start = Date.now(); !windowIsExactlyOpen(title); await sleep(250)) {
      if (Date.now() - start > 15_000) throw new Error(`No "${title}" dialog appeared`);
    }
    await sleep(700);
    powershell(
      `${USER32}
      Add-Type -AssemblyName System.Windows.Forms
      $window = [AtlasWindows]::Find($env:ATLAS_E2E_TITLE, $true)
      [void][AtlasWindows]::SetForegroundWindow($window)
      $shell = New-Object -ComObject WScript.Shell
      [void]$shell.AppActivate($env:ATLAS_E2E_TITLE)
      Start-Sleep -Milliseconds 400
      if ($env:ATLAS_E2E_FOLDER -ne '1') { [System.Windows.Forms.SendKeys]::SendWait('%n'); Start-Sleep -Milliseconds 200 }
      [System.Windows.Forms.SendKeys]::SendWait('^a')
      [System.Windows.Forms.SendKeys]::SendWait($env:ATLAS_E2E_KEYS)
      Start-Sleep -Milliseconds 300
      [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')`,
      {
        ATLAS_E2E_TITLE: title,
        ATLAS_E2E_KEYS: path.replace(/[+^%~(){}[\]]/g, '{$&}'),
        ATLAS_E2E_FOLDER: folder ? '1' : '0',
      },
    );
    if (folder) return;
    // An Open dialog can keep the typed name without accepting it (the
    // focus was on the list of files, or the first Enter only completed the
    // name): press Enter in the name box once more before giving up.
    for (let tries = 0; tries < 2; tries++) {
      for (let start = Date.now(); Date.now() - start < 3_000; await sleep(250)) {
        if (!windowIsExactlyOpen(title)) return;
      }
      console.log(`The "${title}" dialog is still open: pressing Enter in its name box again`);
      powershell(
        `${USER32}
        Add-Type -AssemblyName System.Windows.Forms
        [void][AtlasWindows]::SetForegroundWindow([AtlasWindows]::Find($env:ATLAS_E2E_TITLE, $true))
        Start-Sleep -Milliseconds 300
        [System.Windows.Forms.SendKeys]::SendWait('%n')
        Start-Sleep -Milliseconds 200
        [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')`,
        { ATLAS_E2E_TITLE: title },
      );
    }
    if (windowIsExactlyOpen(title)) throw new Error(`The "${title}" dialog did not take ${path}`);
    return;
  }
  const run = promisify(execFile);
  let window = '';
  for (let start = Date.now(); !window; await sleep(250)) {
    window = await run('xdotool', ['search', '--name', `^${title}$`], { env }).then(
      ({ stdout }) => stdout.trim().split('\n')[0] ?? '',
      () => '',
    );
    if (!window && Date.now() - start > 15_000) throw new Error(`No "${title}" dialog appeared`);
  }
  await sleep(500);
  // xdotool can find the dialog a moment before it is shown, when focusing
  // it fails with BadMatch: try again for a few seconds.
  for (let tries = 0; ; tries++) {
    try {
      await run('xdotool', ['windowfocus', '--sync', window], { env });
      break;
    } catch (error) {
      if (tries >= 20) throw error;
      await sleep(250);
    }
  }
  await run('xdotool', ['key', '--window', window, 'ctrl+l'], { env });
  await run('xdotool', ['key', '--window', window, 'ctrl+a'], { env });
  await run('xdotool', ['type', '--window', window, '--delay', '20', path], { env });
  await sleep(300);
  await run('xdotool', ['key', '--window', window, 'Return'], { env });
}

/** Whether a window with exactly this title is open (Windows). @param {string} title */
function windowIsExactlyOpen(title) {
  return (
    powershell(
      `${USER32}
      if ([AtlasWindows]::Find($env:ATLAS_E2E_TITLE, $true) -eq [IntPtr]::Zero) { 'no' } else { 'yes' }`,
      { ATLAS_E2E_TITLE: title },
    ) === 'yes'
  );
}

/**
 * Chooses a folder in a native folder dialog, as a person would by typing
 * its path. On Linux, Enter accepts the completed path and opens the folder
 * in the dialog, and the Open button (Alt+O) chooses it. On Windows, UI
 * Automation puts the path in the folder box and presses Select Folder.
 * @param {string} title @param {string} path @param {NodeJS.ProcessEnv} [env]
 */
export async function answerFolderDialog(title, path, env = process.env) {
  if (await answerThroughFile(title, path)) return;
  if (windows) {
    for (let start = Date.now(); !windowIsExactlyOpen(title); await sleep(250)) {
      if (Date.now() - start > 15_000) throw new Error(`No "${title}" dialog appeared`);
    }
    await sleep(700);
    // UI Automation, not keys: the path goes into the dialog's name box
    // (id 1152) and its Select Folder button (id 1) is pressed, whatever
    // has the focus. If the first press only went into the folder, the
    // second chooses the folder the dialog then shows.
    for (let tries = 0; tries < 3 && windowIsExactlyOpen(title); tries++) {
      const said = powershell(
        `${USER32}
        Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
        $A = [System.Windows.Automation.AutomationElement]
        $scope = [System.Windows.Automation.TreeScope]::Descendants
        $root = $A::FromHandle([AtlasWindows]::Find($env:ATLAS_E2E_TITLE, $true))
        $box = $root.FindFirst($scope, (New-Object System.Windows.Automation.PropertyCondition($A::AutomationIdProperty, '1152')))
        if ($box -ne $null -and $env:ATLAS_E2E_TRY -eq '0') {
          $box.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($env:ATLAS_E2E_PATH)
        }
        $buttons = $root.FindAll($scope, (New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)))
        $seen = ($buttons | ForEach-Object { "$($_.Current.Name)#$($_.Current.AutomationId)" }) -join ', '
        $button = $buttons | Where-Object { $_.Current.Name -eq 'Select Folder' } | Select-Object -First 1
        if ($button -eq $null) { $button = $buttons | Where-Object { $_.Current.AutomationId -eq '1' } | Select-Object -First 1 }
        "buttons: $seen" 
        if ($button -eq $null -and $box -ne $null) {
          Add-Type -AssemblyName System.Windows.Forms
          [void][AtlasWindows]::SetForegroundWindow([AtlasWindows]::Find($env:ATLAS_E2E_TITLE, $true))
          $box.SetFocus()
          Start-Sleep -Milliseconds 300
          [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
          'no Select Folder button: pressed Enter in the name box'
        } elseif ($button -eq $null) { 'no Select Folder button and no name box' } else {
          $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
          "pressed Select Folder (name box found: $($box -ne $null))"
        }`,
        { ATLAS_E2E_TITLE: title, ATLAS_E2E_PATH: path, ATLAS_E2E_TRY: String(tries) },
      );
      console.log(`"${title}" dialog: ${said}`);
      await sleep(1000);
    }
    if (windowIsExactlyOpen(title)) throw new Error(`The "${title}" dialog did not choose ${path}`);
    return;
  }
  await answerFileDialog(title, path, env, true);
  const run = promisify(execFile);
  for (const key of ['Return', 'alt+o']) {
    await sleep(1000);
    const window = await run('xdotool', ['search', '--name', `^${title}$`], { env }).then(
      ({ stdout }) => stdout.trim().split('\n')[0] ?? '',
      () => '',
    );
    if (window) await run('xdotool', ['key', '--window', window, key], { env });
  }
}

/**
 * Whether no other program holds the lock of a file (as another Atlas app
 * would find it): `flock` on Linux, a lock on its first byte on Windows
 * (the shell locks the whole file with `File::try_lock`).
 * @param {string} path
 */
export function lockIsFree(path) {
  if (windows) {
    try {
      return (
        powershell(
          `$file = [System.IO.File]::Open($env:ATLAS_E2E_LOCK, 'OpenOrCreate', 'ReadWrite', 'ReadWrite')
          try { $file.Lock(0, 1); $file.Unlock(0, 1); 'free' } catch { 'held' } finally { $file.Dispose() }`,
          { ATLAS_E2E_LOCK: path },
        ) === 'free'
      );
    } catch {
      return false;
    }
  }
  try {
    execFileSync('flock', ['--nonblock', path, 'true'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** @param {boolean} condition @param {string} message */
export function check(condition, message) {
  if (!condition) throw new Error(`Check failed: ${message}`);
  console.log(`ok - ${message}`);
}

/**
 * Starts tauri-driver with an optional environment for the app.
 * @param {{ env?: NodeJS.ProcessEnv }} [options]
 */
export async function startDriver({ env } = {}) {
  const port = await freePort();
  const nativePort = await freePort();
  const driverUrl = `http://127.0.0.1:${port}`;
  const child = spawn(
    process.env.TAURI_DRIVER ?? 'tauri-driver',
    [
      '--port',
      String(port),
      '--native-port',
      String(nativePort),
      // The platform's WebDriver, when it is not on the PATH.
      ...(process.env.TAURI_NATIVE_DRIVER
        ? ['--native-driver', process.env.TAURI_NATIVE_DRIVER]
        : []),
    ],
    { stdio: ['ignore', 'inherit', 'inherit'], env: env ?? process.env },
  );
  // On Windows, Edge WebDriver gives each session a new, empty WebView2
  // profile unless it is told one, so what the page stored (the last game
  // picked, for one) would be gone after a restart. The app on a person's
  // computer always starts with the same profile: so do the sessions of one
  // test.
  const profile = windows
    ? realpathSync.native(await mkdtemp(join(tmpdir(), 'atlas-e2e-webview-')))
    : null;

  /**
   * @param {string} method @param {string} path @param {unknown} [body]
   * @returns {Promise<any>}
   */
  async function wd(method, path, body) {
    const response = await fetch(`${driverUrl}${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = /** @type {{ value: unknown }} */ (await response.json());
    if (!response.ok) throw new Error(`${method} ${path}: ${JSON.stringify(json.value)}`);
    return json.value;
  }

  for (let start = Date.now(); ; await sleep(250)) {
    const ready = await fetch(`${driverUrl}/status`).then(
      (response) => response.ok,
      () => false,
    );
    if (ready) break;
    if (Date.now() - start > 15_000) {
      child.kill();
      throw new Error('tauri-driver did not start');
    }
  }

  return {
    /**
     * Starts the app and returns a session on its window, once its page is
     * loaded. The app has one layout (`apps/web/src/touch/`); `ui.js` has
     * the ways around it.
     * @param {string} [application]
     */
    async session(application = appPath) {
      const { sessionId } = await wd('POST', '/session', {
        capabilities: {
          alwaysMatch: {
            'tauri:options': {
              application,
              ...(profile ? { args: [`--user-data-dir=${profile}`] } : {}),
            },
          },
        },
      });
      const session = new Session(wd, sessionId);
      await session.waitForPage();
      return session;
    },
    stop() {
      child.kill();
      if (profile) void rm(profile, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}

/** The id in a WebDriver element reference (W3C key, or the only key). */
const elementId = (/** @type {Record<string, string>} */ reference) =>
  reference['element-6066-11e4-a52e-4f735466cecc'] ?? Object.values(reference)[0];

export class Session {
  /**
   * @param {(method: string, path: string, body?: unknown) => Promise<any>} wd
   * @param {string} id
   */
  constructor(wd, id) {
    this.wd = wd;
    this.id = id;
    /** Whether the script timeout was set for this session. */
    this.timeoutsSet = false;
  }

  /** Waits for the app's page to be loaded. */
  async waitForPage() {
    for (let start = Date.now(); ; await sleep(250)) {
      const ready = await this.run(
        `return document.readyState === 'complete' && location.href !== 'about:blank' &&
          document.getElementById('root') !== null;`,
      ).catch(() => false);
      if (ready) return;
      if (Date.now() - start > 30_000) throw new Error('Timed out waiting for the app page');
    }
  }

  /** Runs a script in the page and returns its result. @param {string} script @param {unknown[]} [args] */
  run(script, args = []) {
    return this.wd('POST', `/session/${this.id}/execute/sync`, { script, args });
  }

  /**
   * Runs an async script: its body may `await`, and its return value is the result.
   * @param {string} body @param {unknown[]} [args]
   */
  async runAsync(body, args = []) {
    // Scripts may run up to a minute (the WebDriver default is 30 seconds).
    if (!this.timeoutsSet) {
      this.timeoutsSet = true;
      await this.wd('POST', `/session/${this.id}/timeouts`, { script: 60_000 }).catch(
        () => undefined,
      );
    }
    return this.wd('POST', `/session/${this.id}/execute/async`, {
      args,
      script: `const done = arguments[arguments.length - 1];
        (async (...args) => { ${body} })(...Array.from(arguments).slice(0, -1))
          .then(done, (error) => done({ error: String(error) }));`,
    });
  }

  /** Polls a page expression until it is truthy, and returns it. @param {string} expression */
  async waitFor(expression, { timeout = 30_000, what = expression } = {}) {
    let value;
    for (let start = Date.now(); Date.now() - start < timeout; await sleep(250)) {
      // Notices come and go: those seen while waiting are kept for the note below.
      value = await this.run(
        `const seen = (window.__atlasE2eNotices ??= new Set());
        for (const n of document.querySelectorAll('[data-testid="toast"], [role="alert"], [role="status"]')) {
          const text = n.textContent.trim();
          if (text) seen.add(text);
        }
        return (${expression});`,
      );
      if (value) return value;
    }
    // What the window shows, so a failure in CI (where its screenshots may
    // be out of reach) says what the app said: its notices and open dialogs.
    const shown = await this.run(
      `return {
        address: location.href,
        layer: document.querySelector('[data-testid="map-status"]')?.dataset.layer ?? null,
        markers: document.querySelector('[data-testid="marker-count"]')?.textContent ?? null,
        screens: [...document.querySelectorAll('[data-testid$="-screen"]')].map((n) => n.dataset.testid),
        text: (document.querySelector('main') ?? document.body).innerText.replace(/\\s+/g, ' ').slice(0, 400),
        noticesSeen: [...(window.__atlasE2eNotices ?? [])].slice(-12),
        notices: [...document.querySelectorAll('[data-testid="toast"], [role="alert"], [role="status"]')]
          .map((n) => n.textContent.trim()).filter(Boolean).slice(0, 8),
        dialogs: [...document.querySelectorAll('dialog[open], [role="dialog"]')]
          .map((d) => d.textContent.trim().replace(/\\s+/g, ' ').slice(0, 300)).slice(0, 4),
      };`,
    ).catch((error) => ({ error: String(error) }));
    console.log(`The window when ${what} timed out: ${JSON.stringify(shown)}`);
    throw new Error(`Timed out waiting for ${what} (last value ${JSON.stringify(value)})`);
  }

  /** Clicks the first element matching a CSS selector, as a user would. @param {string} selector */
  async click(selector) {
    const element = await this.wd('POST', `/session/${this.id}/element`, {
      using: 'css selector',
      value: selector,
    });
    await this.wd('POST', `/session/${this.id}/element/${elementId(element)}/click`, {});
  }

  /** Types into the first element matching a CSS selector. @param {string} selector @param {string} text */
  async type(selector, text) {
    const element = await this.wd('POST', `/session/${this.id}/element`, {
      using: 'css selector',
      value: selector,
    });
    await this.wd('POST', `/session/${this.id}/element/${elementId(element)}/value`, { text });
  }

  /** @param {number} width @param {number} height */
  resize(width, height) {
    return this.wd('POST', `/session/${this.id}/window/rect`, { width, height });
  }

  /**
   * Saves a screenshot of the window to the results folder as `<name>.png`,
   * in the theme the app shows, and, unless `ATLAS_E2E_BOTH_THEMES=0`, one
   * in the other theme as `<name>-light.png` or `<name>-dark.png`: the
   * theme is switched on the page only for the picture (as the app's own
   * setting does, without saving it) and switched back. Returns the path of
   * the first.
   * @param {string} name
   */
  async screenshot(name) {
    await mkdir(resultsDir, { recursive: true });
    const save = async (/** @type {string} */ path) => {
      const png = await this.wd('GET', `/session/${this.id}/screenshot`);
      await writeFile(path, Buffer.from(png, 'base64'));
      console.log(`Screenshot saved to ${path}`);
    };
    const path = `${resultsDir}${name}.png`;
    await save(path);
    if (process.env.ATLAS_E2E_BOTH_THEMES === '0') return path;
    /** @type {string | null} */
    const other = await this.run(
      `
      const root = document.documentElement;
      const shown = root.dataset.theme === 'light' ? 'light' : 'dark';
      const other = shown === 'light' ? 'dark' : 'light';
      root.dataset.atlasE2eTheme = shown;
      root.dataset.theme = other;
      return other;`,
    ).catch(() => null);
    if (!other) return path;
    try {
      // Two frames, so the page is drawn in the other theme.
      await this.runAsync(
        'await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));',
      );
      await sleep(150);
      await save(`${resultsDir}${name}-${other}.png`);
    } finally {
      await this.run(
        `
        const root = document.documentElement;
        if (root.dataset.atlasE2eTheme) root.dataset.theme = root.dataset.atlasE2eTheme;
        delete root.dataset.atlasE2eTheme;
        return true;`,
      ).catch(() => undefined);
    }
    return path;
  }

  /**
   * Closes the app. On Windows it first closes the app's window as its
   * close button does and waits for it to go: Edge WebDriver ends the app's
   * process at once, and WebView2 may not yet have written what the page
   * stored a moment before (the last game picked, for one), which it does
   * when the window closes.
   */
  async close() {
    if (windows) {
      const title = await mainWindowTitle();
      if (closeWindowByHand(title)) {
        for (let start = Date.now(); windowIsOpen(title) && Date.now() - start < 15_000;) {
          await sleep(250);
        }
        await sleep(1000);
      }
    }
    return this.wd('DELETE', `/session/${this.id}`).catch(() => undefined);
  }
}
