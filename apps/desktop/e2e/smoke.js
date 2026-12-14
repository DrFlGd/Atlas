// @ts-check
/**
 * Desktop smoke test: starts the built app through tauri-driver (WebDriver)
 * and checks that the window shows the map with its PMTiles tiles and
 * markers, that progress is saved (IndexedDB works), that the pack protocol
 * answers byte-range requests, that the shell commands answer, and saves a
 * screenshot. It also exports and imports progress through the native
 * save and open dialogs (typed into with `xdotool` on Linux, with SendKeys
 * on Windows) and opens a pack folder through the native folder picker;
 * on Linux it also checks that a guide link opens in the system browser,
 * not in the app window (Windows has no stand-in browser).
 *
 * It also checks that the app has map image downloads exactly when it was
 * built with them (as `pnpm desktop:build` recorded, or as
 * `ATLAS_ENABLE_DOWNLOADS` says when set): in a viewer build (the default)
 * the binary holds no download code, the download and map page commands do
 * not exist, a map without its images only says so, and the Library
 * offers no download and no saving, also for a pack that was added from a
 * web page.
 *
 *   pnpm --filter @atlas/desktop test:e2e [path/to/binary]
 *
 * Needs `tauri-driver` (`cargo install tauri-driver --locked`) and the
 * platform's WebDriver: WebKitWebDriver on Linux (package
 * `webkitgtk-webdriver`, or `webkit2gtk-driver` on older Ubuntu and
 * Debian releases) plus `xdotool`; on Windows, Microsoft Edge WebDriver
 * matching the installed WebView2, named by `TAURI_NATIVE_DRIVER` when it
 * is not on the PATH (on Windows the test empties the app's own data
 * folders first; see `isolatedEnvironment` in `webdriver.js`). On a
 * machine without a display, run it under `xvfb-run`. Build the app first
 * with `pnpm desktop:build`, or
 * `pnpm --filter @atlas/desktop build --debug --no-bundle` and pass
 * `src-tauri/target/debug/atlas-desktop`.
 */
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { checkBinary, expectDownloads } from '../scripts/check-binary.js';
import { PACK_ID as IMPORTED_PACK, writePack as writeImportedPack } from './mapPageSite.js';
import { writeRemotePack } from './remotePack.js';
import {
  answerFileDialog,
  answerFolderDialog,
  appPath,
  check,
  here,
  isolatedEnvironment,
  skip,
  sleep,
  startDriver,
} from './webdriver.js';
import {
  openLibraryGame,
  press,
  selectByName,
  showGame,
  showSection,
  showSettingsTopic,
  shownGame,
} from './ui.js';

const version = /** @type {{ version: string }} */ (
  JSON.parse(await readFile(here('../package.json'), 'utf8'))
).version;
const timeoutMs = 60_000;
/** The app was built with map image downloads. */
const downloads = await expectDownloads();

const problem = await checkBinary(appPath, downloads);
check(
  problem === null,
  problem ?? `the binary ${downloads ? 'holds' : 'holds no'} code to download map images`,
);

const environment = await isolatedEnvironment();
// A pack added from a web page, in the maps folder. Its addresses are
// never visited: nothing here opens its pages.
await writeImportedPack(
  join(environment.maps, IMPORTED_PACK),
  'http://127.0.0.1:9',
  'http://127.0.0.1:9',
);
const driver = await startDriver({ env: environment.env });
/** @type {import('./webdriver.js').Session | null} */
let session = null;
try {
  session = await driver.session();
  const s = session;
  await s.resize(1400, 900).catch(() => undefined);
  if (
    (await s.run(`return document.querySelector('.touch')?.dataset.section ?? null;`)) !== 'map'
  ) {
    await showSection(s, 'map');
  }

  /**
   * @type {{ error: string | null, map: boolean, tiles: number, loaded: number,
   *   markers: string | null, storage: string | null }}
   */
  let state = { error: null, map: false, tiles: 0, loaded: 0, markers: null, storage: null };
  for (let start = Date.now(); Date.now() - start < timeoutMs; await sleep(500)) {
    state = await s.run(`
      const tiles = [...document.querySelectorAll('.atlas-tiles img')];
      return {
        error: document.querySelector('.status-error')?.textContent ?? null,
        map: !!document.querySelector('.leaflet-container'),
        tiles: tiles.length,
        loaded: tiles.filter((tile) => tile.complete && tile.naturalWidth > 0).length,
        markers: document.querySelector('[data-testid="marker-count"]')?.textContent ?? null,
        storage: document.documentElement.dataset.saving ?? null,
      };`);
    if (state.error || (state.tiles > 0 && state.loaded === state.tiles)) break;
  }
  console.log('Window state:', JSON.stringify(state));
  check(state.error === null, 'the app shows no load error');
  check(state.map, 'the map is shown');
  check(state.tiles > 0 && state.loaded === state.tiles, 'every visible tile has loaded');
  check(/^[1-9][\d,]*$/.test(state.markers ?? ''), 'the pack markers are shown');
  check(state.storage !== null, 'the app keeps progress on this device');

  // The request the PMTiles reader makes first: the archive header.
  /** @type {{ url: string, status: number, contentRange: string | null, bytes: number }} */
  const probe = await s.runAsync(`
    const configUrl = new URL('config.json', document.baseURI);
    const config = await (await fetch(configUrl, { cache: 'no-store' })).json();
    const packUrl = new URL(config.packs?.[0]?.url ?? config.packUrl, configUrl);
    const layers = await (await fetch(new URL('layers.json', packUrl))).json();
    const layer = layers.find((candidate) => candidate.tiles.type === 'pmtiles');
    if (!layer) return { url: '', status: 0, contentRange: null, bytes: 0 };
    const url = new URL(layer.tiles.url, packUrl).href;
    const response = await fetch(url, { headers: { range: 'bytes=0-126' } });
    const bytes = (await response.arrayBuffer()).byteLength;
    return { url, status: response.status, contentRange: response.headers.get('content-range'), bytes };`);
  console.log('Range request:', JSON.stringify(probe));
  if (probe.url) {
    check(probe.status === 206 && probe.bytes === 127, 'PMTiles byte ranges are answered with 206');
    check(/^bytes 0-126\/\d+$/.test(probe.contentRange ?? ''), 'Content-Range is reported');
  }

  // The shell's commands answer the page.
  const info = await s.runAsync(`return window.__TAURI_INTERNALS__.invoke('desktop_info');`);
  console.log('Desktop info:', JSON.stringify(info));
  check(info?.version === version, `the shell reports version ${version}`);
  check(
    info?.downloads === downloads,
    `the shell says it ${downloads ? 'downloads' : 'does not download'} map images`,
  );
  check(
    info?.folders === true && info?.progressFiles === true && info?.imports === true,
    'the desktop shell offers folders, progress files and the import window',
  );
  if (!downloads) {
    // The commands are not in the build, so the page cannot reach them.
    for (const [command, args] of /** @type {[string, Record<string, unknown>][]} */ ([
      ['tiles_plan', { packId: 'demo' }],
      ['tiles_start', { packId: 'demo', detail: 'overview' }],
      ['download_settings_get', {}],
      ['view_pages', { packId: 'demo' }],
      ['view_open', { packId: 'demo', url: 'http://127.0.0.1:9/', save: true }],
    ])) {
      const result = await s.runAsync(
        `try { await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)}); return 'ok'; }
         catch (error) { return 'refused: ' + String(error && error.message || error); }`,
      );
      check(String(result).startsWith('refused'), `${command} is refused (${result})`);
    }
  }
  // Game saves: nothing is followed yet, and a file nobody chose is not read.
  const watching = await s.runAsync(
    `return window.__TAURI_INTERNALS__.invoke('saves_watch_status');`,
  );
  check(watching?.path === null && watching?.revision === 0, 'no saves are followed at first');
  const unchosen = await s.runAsync(
    `try { await window.__TAURI_INTERNALS__.invoke('saves_read', { path: '/etc/hostname.sav' }); return 'ok'; }
     catch (error) { return 'refused: ' + String(error && error.message || error); }`,
  );
  check(
    String(unchosen).startsWith('refused'),
    `saves_read refuses a file nobody chose (${unchosen})`,
  );
  // The game's files: no folder is chosen yet, and nothing is read without one.
  const gameFolder = await s.runAsync(
    `return window.__TAURI_INTERNALS__.invoke('game_folder_get', { game: 'witcher3' });`,
  );
  check(
    gameFolder?.path === null && gameFolder?.valid === false,
    'no game folder is chosen at first',
  );
  for (const [command, args] of [
    ['game_files_scan', { game: 'witcher3' }],
    ['game_files_read', { game: 'witcher3', index: 0 }],
  ]) {
    const result = await s.runAsync(
      `try { await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)}); return 'ok'; }
       catch (error) { return 'refused: ' + String(error && error.message || error); }`,
    );
    check(
      String(result).startsWith('refused'),
      `${command} is refused without a folder (${result})`,
    );
  }
  check(
    !(await s.run(
      `return !!document.querySelector('[data-testid="download-map-images"], [data-testid="map-images-button"]');`,
    )),
    'a pack without remote map images offers no download',
  );
  await s.screenshot('desktop-smoke');

  // A location with a guide, to mark found and to follow its link.
  await selectByName(s, 'Rusted key 14');
  const found = () =>
    s.run(
      `return document.querySelector('[data-testid="mark-found"]')?.getAttribute('aria-pressed');`,
    );
  await s.click('[data-testid="mark-found"]');
  await s.waitFor(
    `document.querySelector('[data-testid="mark-found"]')?.getAttribute('aria-pressed') === 'true'`,
  );
  // Progress is kept on this device (IndexedDB): it is there after the page loads again.
  await s.waitFor(`document.documentElement.dataset.saving === 'false'`, {
    what: 'the found mark to be saved',
  });
  await s.run('window.location.reload(); return true;');
  await sleep(1000);
  await s.waitForPage();
  await s.waitFor(
    `/^[1-9]/.test(document.querySelector('[data-testid="marker-count"]')?.textContent ?? '')`,
    {
      what: 'the map after a reload',
    },
  );
  await selectByName(s, 'Rusted key 14');
  check((await found()) === 'true', 'progress is saved on this device (kept over a reload)');
  await s.screenshot('desktop-smoke-location');

  {
    // Export through the save dialog, undo the change, then import it back.
    const exported = join(environment.root, 'progress.json');
    await showSection(s, 'progress');
    await s.click('[data-testid="profile-chip"]');
    await s.waitFor(`document.querySelector('[data-testid="profile-dialog"]')?.open`);
    await s.run(`[...document.querySelectorAll('[data-testid="profile-dialog"] button')]
      .find((button) => button.textContent.includes('Export this profile')).click();`);
    await answerFileDialog('Export progress', exported, environment.env);
    await s.waitFor(
      `[...document.querySelectorAll('[data-testid="toast"]')].some((t) => t.textContent.includes('Exported 1 profile'))`,
      { what: 'the export to be confirmed' },
    );
    /** @type {{ format: string, profiles: unknown[], progress: { targetId: string, deleted: boolean }[] }} */
    const file = JSON.parse(await readFile(exported, 'utf8'));
    check(
      file.format === 'atlas-progress' &&
        file.profiles.length === 1 &&
        file.progress.some((row) => row.targetId === 'demo:loc:deep-0014' && !row.deleted),
      'the save dialog wrote the profile with the found location',
    );
    await s.screenshot('desktop-smoke-exported');
    await s.click('[data-testid="profile-dialog"] .dialog-head .icon-button');
    await selectByName(s, 'Rusted key 14');
    await s.click('[data-testid="mark-found"]');
    await s.waitFor(
      `document.querySelector('[data-testid="mark-found"]')?.getAttribute('aria-pressed') === 'false'`,
    );

    await showSection(s, 'progress');
    await s.click('[data-testid="profile-chip"]');
    await s.waitFor(`document.querySelector('[data-testid="profile-dialog"]')?.open`);
    await s.run(`document.querySelector('[data-testid="import-file-desktop"]').click();`);
    await answerFileDialog('Import progress', exported, environment.env);
    await s.waitFor(`document.querySelector('[data-testid="import-review"]')`, {
      what: 'the opened file to be reviewed',
    });
    await s.click('[data-testid="import-review"] input[value="replace"]');
    await s.waitFor(`document.querySelector('[data-testid="import-review"] [role="status"]')`);
    await s.click('[data-testid="import-review"] .button-primary');
    await s.waitFor(
      `[...document.querySelectorAll('[data-testid="toast"]')].some((t) => t.textContent.includes('Imported progress.json (replace)'))`,
      { what: 'the import to be confirmed' },
    );
    await s.screenshot('desktop-smoke-imported');
    await s.click('[data-testid="profile-dialog"] .dialog-head .icon-button');
    await selectByName(s, 'Rusted key 14');
    await s.waitFor(
      `document.querySelector('[data-testid="mark-found"]')?.getAttribute('aria-pressed') === 'true'`,
      { what: 'the imported progress to be shown' },
    );
    check((await found()) === 'true', 'the open dialog imported the file back');

    // A guide link opens in the system browser, and the window stays on the app.
    if (environment.opened) {
      const pageUrl = await s.run('return location.href;');
      await s.waitFor(`document.querySelector('.guide-body a')`, {
        what: 'the guide of the location',
      });
      const href = await s.run(`return document.querySelector('.guide-body a')?.href;`);
      await press(s, '.guide-body a');
      let opened = '';
      for (let start = Date.now(); Date.now() - start < 10_000 && !opened; await sleep(250)) {
        opened = await readFile(environment.opened, 'utf8').catch(() => '');
      }
      check(
        !!href && opened.trim() === href,
        `the guide link opened in the system browser (${href})`,
      );
      check((await s.run('return location.href;')) === pageUrl, 'the window stayed on the app');
    } else {
      skip(
        'the guide link in the system browser: Windows has no stand-in browser, and the real one would open a web page',
      );
    }

    // A pack folder from anywhere, through the native folder picker. The
    // plain app has no importers, so it offers no "Add a map".
    if (!downloads) {
      check(
        !(await s.run(
          `return !!document.querySelector('[data-testid="workspace-import"], [data-testid="section-add"]');`,
        )),
        'the plain app offers no Import workspace and no "Add"',
      );
    }
    const folder = join(environment.root, 'Elsewhere', 'Remote pack');
    await writeRemotePack(folder);
    await showSettingsTopic(s, 'folders');
    await s.waitFor(`document.querySelector('[data-testid="open-pack"]')`, {
      what: '"Open a pack folder" in Settings',
    });
    await s.screenshot('desktop-smoke-folders');
    // Notices fade after a few seconds: keep every one shown from here on,
    // so a failure below can say what the app answered.
    await s.run(`window.__atlasNotices = [];
      new MutationObserver(() => {
        for (const t of document.querySelectorAll('[data-testid="toast"], [role="alert"], [role="status"]')) {
          const text = t.textContent.trim();
          if (text && !window.__atlasNotices.includes(text)) window.__atlasNotices.push(text);
        }
      }).observe(document.body, { childList: true, subtree: true, characterData: true });`);
    const picked = answerFolderDialog('Open a map pack', folder, environment.env);
    await press(s, '[data-testid="open-pack"]');
    await picked;
    await s
      .waitFor(
        `(document.querySelector('[data-testid="map-status"]')?.dataset.layer ?? '').startsWith('e2e-remote:') ||
          !!document.querySelector('[data-testid="location-row"]')`,
        { what: 'the opened pack' },
      )
      .catch(async (error) => {
        // A notice may be gone by now: the activity log says what happened.
        const notices = await s.run('return window.__atlasNotices;').catch(() => null);
        console.log(`Notices since the dialog: ${JSON.stringify(notices)}`);
        const log = await readFile(environment.log, 'utf8').catch(() => '(no activity log)');
        console.log(`The activity log's last lines:\n${log.split('\n').slice(-25).join('\n')}`);
        throw error;
      });
    if ((await shownGame(s)) !== 'e2e-remote') await showGame(s, 'e2e-remote');
    if ((await s.run(`return document.querySelector('.touch')?.dataset.section;`)) !== 'map') {
      await showSection(s, 'map');
    }
    check(
      (await shownGame(s)) === 'e2e-remote',
      'a pack folder opened through the folder picker is shown',
    );
    await s.screenshot('desktop-smoke-opened-pack');

    // Its map images are not there: the notice says so, and only a build
    // with downloads offers to download them.
    await s.waitFor(`document.querySelector('[data-testid="tile-notice"]')`, {
      what: 'the map image notice',
    });
    const notice = await s.run(
      `return document.querySelector('[data-testid="tile-notice"]')?.textContent ?? '';`,
    );
    const offers = await s.run(
      `return [...document.querySelectorAll('[data-testid="download-map-images"], [data-testid="map-images-button"], [data-testid="download-panel"]')].length;`,
    );
    if (downloads) {
      check(offers > 0, 'a map without its images offers to download them');
    } else {
      check(
        notice.startsWith('Map image not installed.'),
        `the notice only says the map image is not installed ("${notice}")`,
      );
      check(offers === 0, 'nothing offers to download map images');
    }
    // The note that the pack was added goes away by itself.
    await s.waitFor(`!document.querySelector('[data-testid="toast"]')`, {
      timeout: 20_000,
      what: 'the toast to go',
    });
    await s.screenshot('desktop-smoke-image-notice');

    // The Library lists the pack added from a web page; only a build with
    // downloads offers its map page, to view it and save its images.
    await openLibraryGame(s, IMPORTED_PACK);
    const dialog = await s.run(`
      const pane = document.querySelector('[data-testid="library-game-pane"]');
      return {
        mapPages: pane.querySelectorAll('[data-testid="map-page-details"]').length,
        text: pane.textContent,
      };`);
    if (downloads) {
      check(dialog.mapPages > 0, 'the Library offers the map page of the added pack');
    } else {
      check(dialog.mapPages === 0, 'the Library offers no map page');
      check(
        !/download map images|save (map )?images as I browse|map page/i.test(dialog.text),
        'the Library offers no download and no saving',
      );
    }
    await s.screenshot('desktop-smoke-library');
  }
} finally {
  await session?.close();
  driver.stop();
  await rm(environment.root, { recursive: true, force: true });
}
