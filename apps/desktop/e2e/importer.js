// @ts-check
/**
 * The Importer's screens through the built app's window, on a build with
 * downloads, the demo importers and the test packs:
 *
 *   pnpm --filter @atlas/desktop e2e:pack
 *   ATLAS_ENABLE_DOWNLOADS=1 ATLAS_BUNDLE_PACKS=e2e-remote,demo,test-isles \
 *     ATLAS_BUNDLE_IMPORTERS=packages/importer-api/demo/demo-importer.js,packages/importer-api/demo/other-wikis-importer.js,apps/desktop/e2e/glade-importer.js \
 *     pnpm desktop:build --no-bundle
 *   xvfb-run -a pnpm --filter @atlas/desktop test:e2e:importer [path/to/binary]
 *
 * In the app's standard layout, as a person uses the Importer:
 *
 * 1. Add a site: "A site's whole list" of the made-up demo map site on
 *    127.0.0.1 (`demoSite.js`), two of its games ticked, their pages listed
 *    and added.
 * 2. A guide page with its videos (`glade-importer.js`): the switch for the
 *    pages' videos, then Downloads keeps one video through a stand-in for
 *    yt-dlp (`fake-yt-dlp.rs`, built here with `rustc`) and leaves the
 *    other, for members only, a link; the video is in the game's folder.
 * 3. Each tab of an import page: Overview, Pages (Maps for a map site),
 *    Pictures, Videos, Site settings and Activity, for the guide and for
 *    the map site's game.
 * 4. Downloads with two jobs at once: the map images of two games of two
 *    sites (the mock tile server and the demo map site, both slowed down),
 *    side by side, then both done.
 * 5. Site rules: "Try on a saved page…" on the made-up Other wikis reader's
 *    file, with a made-up saved page chosen in the native open dialog.
 * 6. Windows only (the view is WebView2's): a game's offline copy of its
 *    made-up site shown in the reader, popped out into a window of its own
 *    (`Window::add_child`), then brought back.
 *
 * Each step leaves a screenshot in `apps/desktop/test-results/`, in both
 * themes (see `Session.screenshot`). Nothing leaves this computer: every
 * site is made up and served on 127.0.0.1, and the video site
 * (clips.example.org) is only ever named to the stand-in for yt-dlp.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SITE_PORT, startDemoSite } from './demoSite.js';
import { DEFAULT_PORT, PACK_ID as REMOTE_ID } from './remotePack.js';
import { ISLES_ID } from './islesPack.js';
import { startTileServer } from './tileServer.js';
import {
  answerFileDialog,
  check,
  here,
  isolatedEnvironment,
  powershell,
  removeFolder,
  resultsDir,
  skip,
  sleep,
  startDriver,
  windowIsOpen,
  windows,
} from './webdriver.js';
import { openLibraryGame, showImportPane, text, waitForPhase } from './ui.js';

/** @typedef {import('./webdriver.js').Session} Session */

const exists = (/** @type {string} */ path) =>
  access(path).then(
    () => true,
    () => false,
  );

const environment = await isolatedEnvironment();
const root = environment.root;

// ---- Before the first launch ------------------------------------------------

// The stand-in for yt-dlp, where the app keeps its own video tools.
const toolDir = join(environment.shared, 'video-tools', 'yt-dlp');
await mkdir(toolDir, { recursive: true });
const ytDlp = join(toolDir, windows ? 'yt-dlp.exe' : 'yt-dlp');
const built = spawnSync(
  'rustc',
  ['-O', '--edition', '2021', here('./fake-yt-dlp.rs'), '-o', ytDlp],
  { encoding: 'utf8', stdio: ['ignore', 'inherit', 'inherit'] },
);
if (built.status !== 0) {
  throw new Error(`Could not build the stand-in for yt-dlp with rustc (${built.status}).`);
}
const ytDlpLog = join(root, 'yt-dlp.log');

// A made-up page of a made-up wiki, as a person saves it from a browser.
const savedPage = join(root, 'Saved pages', 'Reed beds (saved).html');
await mkdir(join(root, 'Saved pages'), { recursive: true });
await writeFile(
  savedPage,
  `<!doctype html>
<html><head><meta charset="utf-8"><title>Reed Beds - Marsh Wiki</title>
<link rel="canonical" href="https://marsh.example.net/wiki/Reed_Beds"></head>
<body>
<h1 id="page-title">Reed Beds</h1>
<div id="wiki-text">
<p>The reeds grow tall where the river slows. A made-up page for tests.</p>
<h2>North bank</h2><p>Herons nest here.</p>
<h2>South bank</h2><p>Frogs sing at dusk.</p>
</div>
</body></html>
`,
);

/** The made-up build site of the offline copy (never asked: the copy answers). */
const LANTERN = 'https://builds.example.org/lq';
const LANTERN_PAGES = /** @type {const} */ ([
  ['home', 'Lantern Quest', ''],
  ['keeper', 'Keeper overview', '/resources/keeper-overview'],
  ['wicks', 'Wicks', '/resources/wicks'],
]);

/**
 * Writes Lantern Quest into the maps folder: a made-up game of guide pages
 * from a made-up build site, with an offline copy of two of its pages in
 * the shell's own form (`offline/store.rs`).
 */
async function writeLantern() {
  const dir = join(environment.maps, 'lq');
  await mkdir(join(dir, 'import', 'offline', 'bodies'), { recursive: true });
  const files = {
    'manifest.json': {
      schemaVersion: 1,
      gameId: 'lq',
      title: 'Lantern Quest',
      packVersion: '1.0.0',
      gamePatch: 'example',
      attribution: [{ name: 'Lantern builds (made-up test data)' }],
      idMigrations: {},
      homePage: 'lq:guide:home',
    },
    'maps.json': [],
    'layers.json': [],
    'categoryGroups.json': [],
    'categories.json': [],
    'locations.json': [],
    'guides.json': LANTERN_PAGES.map(([local, title, path], order) => ({
      id: `lq:guide:${local}`,
      title,
      body: `The made-up page ${title} of Lantern Quest.`,
      locationIds: [],
      order,
      source: {
        url: `${LANTERN}${path}`,
        site: 'Lantern builds',
        license: { name: 'Made up for tests' },
        readAt: '2026-12-01',
      },
    })),
    'sections.json': [
      {
        id: 'lq:section:resources',
        title: 'Resources',
        items: ['lq:guide:keeper', 'lq:guide:wicks'],
      },
    ],
  };
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(dir, name), `${JSON.stringify(content, null, 2)}\n`);
  }
  const answers = [];
  for (const [, title, path] of LANTERN_PAGES.slice(1)) {
    const body = Buffer.from(
      `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head>` +
        `<body style="font: 18px sans-serif; padding: 24px"><h1>${title}</h1>` +
        '<p>Shown from the offline copy of a made-up build site.</p></body></html>',
    );
    const hash = createHash('sha256').update(body).digest('hex');
    await writeFile(join(dir, 'import', 'offline', 'bodies', hash), body);
    answers.push({
      url: `${LANTERN}${path}`,
      type: 'text/html; charset=utf-8',
      body: hash,
      bytes: body.length,
    });
  }
  await writeFile(
    join(dir, 'import', 'offline', 'index.json'),
    JSON.stringify({
      format: 'atlas-offline',
      version: 1,
      hosts: ['builds.example.org'],
      hide: [],
      answers,
    }),
  );
}
if (windows) await writeLantern();

// ---- Helpers ---------------------------------------------------------------

/** Opens an import in Imports, on a tab. @param {Session} s @param {string} packId */
async function openImport(s, packId) {
  await showImportPane(s, 'imports');
  await s.waitFor(`document.querySelector('[data-testid="import-row"][data-pack="${packId}"]')`, {
    what: `the import of ${packId}`,
  });
  await s.click(`[data-testid="import-row"][data-pack="${packId}"]`);
  await s.waitFor(
    `document.querySelector('[data-testid="import-view"]')?.dataset.pack === '${packId}'`,
    { what: `the import of ${packId} shown` },
  );
}

/**
 * Shows each tab of the import shown, with a screenshot of each, and
 * returns the tabs it has.
 * @param {Session} s @param {string} name
 */
async function everyTab(s, name) {
  /** @type {string[]} */
  const tabs = await s.run(
    `return [...document.querySelectorAll('[data-testid^="import-tab-"]')].map((tab) => tab.dataset.testid.slice('import-tab-'.length));`,
  );
  for (const tab of tabs) {
    await s.click(`[data-testid="import-tab-${tab}"]`);
    await s.waitFor(
      `document.querySelector('[data-testid="import-view"]')?.dataset.tab === '${tab}'`,
      { what: `the ${tab} tab` },
    );
    await sleep(400);
    await s.screenshot(`${name}-${tab}`);
  }
  return tabs;
}

/** A picture of the whole desktop (Windows), for a window the WebDriver session does not show. @param {string} name */
function desktopPicture(name) {
  const path = join(resultsDir, `${name}.png`);
  powershell(
    `Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $screen = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $bitmap = New-Object System.Drawing.Bitmap $screen.Width, $screen.Height
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.CopyFromScreen($screen.Left, $screen.Top, 0, 0, $bitmap.Size)
    $bitmap.Save($env:ATLAS_E2E_PICTURE)`,
    { ATLAS_E2E_PICTURE: path },
  );
  console.log(`Desktop picture saved to ${path}`);
}

// ---- The app ----------------------------------------------------------------

const tiles = await startTileServer({ port: DEFAULT_PORT });
// On the port the demo importer, the glade importer and the bundled test pack name.
const site = await startDemoSite({ port: SITE_PORT });
const driver = await startDriver({ env: { ...environment.env, FAKE_YT_DLP_LOG: ytDlpLog } });
/** @type {Session | null} */
let session = null;
let passed = false;

try {
  session = await driver.session();
  const s = session;
  await s.resize(1400, 900).catch(() => undefined);
  await s.waitFor(`document.querySelector('[data-testid="workspace-switch"]')`, {
    what: 'the Importer to start',
  });
  await s.screenshot('importer-0-start');

  // ---- 1. Add a site: a site's whole list -------------------------------------
  await showImportPane(s, 'add');
  await s.click('[data-testid="add-way-list"]');
  await s.waitFor(`document.querySelector('[data-testid="add-map-browse-games"]')`, {
    what: 'the site lists to browse',
  });
  await s.screenshot('importer-1-add-a-site');
  const seenBefore = site.seen.length;
  await s.click('[data-testid="add-map-browse-games"]');
  await waitForPhase(s, 'catalogue');
  const games = await s.run(
    `return [...document.querySelectorAll('[data-testid="add-map-catalogue-game"]')].map((row) => row.dataset.game);`,
  );
  check(
    games.includes('test-valley') && games.includes('test-hills'),
    `the site's list of games is read (${games.join(', ')})`,
  );
  await s.click('[data-game="test-valley"] input');
  await s.click('[data-game="test-hills"] input');
  check(
    (await text(s, 'add-map-catalogue-confirm')) === 'Read 1 game page',
    'two games ticked: the one with several maps has its game page read',
  );
  await s.screenshot('importer-2-site-games');
  await s.click('[data-testid="add-map-catalogue-confirm"]');
  await waitForPhase(s, 'choose', 90_000);
  const chooseGames = await s.run(
    `return [...document.querySelectorAll('[data-testid="add-map-choose-game"]')].map((row) => row.textContent);`,
  );
  check(
    chooseGames.length === 2 &&
      chooseGames[0].includes('Test Valley') &&
      chooseGames[1].includes('Test Hills'),
    'the pages of both games are listed to choose from',
  );
  await s.screenshot('importer-3-site-pages');
  await s.click('[data-testid="add-map-choose-confirm"]');
  await s.waitFor(
    `document.querySelector('[data-testid="library-flow"]')?.dataset.run === 'finished'`,
    { timeout: 180_000, what: 'the pages of the site to be added' },
  );
  const summary = await text(s, 'add-map-summary');
  check(summary === '4 pages added.', `the site's pages are added (${summary})`);
  await s.screenshot('importer-4-site-added');
  const asked = site.seen
    .slice(seenBefore)
    .map((r) => r.path)
    .filter((path) => path.startsWith('/demo-maps'));
  check(
    JSON.stringify(asked) ===
      JSON.stringify([
        '/demo-maps',
        '/demo-maps/test-valley',
        '/demo-maps/test-valley/east-field',
        '/demo-maps/test-valley/west-ridge',
        '/demo-maps/test-valley/checklists/beacons',
        '/demo-maps/test-hills/high-pass',
      ]),
    `the site was asked for each page once (${asked.join(' ')})`,
  );
  check(
    (await exists(join(environment.maps, 'test-valley', 'manifest.json'))) &&
      (await exists(join(environment.maps, 'test-hills', 'manifest.json'))),
    'both games are in the maps folder',
  );
  await s.click('[data-testid="library-flow-close"]');

  // ---- 2. A guide page with its videos ----------------------------------------
  await showImportPane(s, 'add');
  if (!(await s.run(`return !!document.querySelector('[data-testid="add-map-url"]');`))) {
    await s.click('[data-testid="add-way-one"]');
  }
  await s.waitFor(`document.querySelector('[data-testid="add-map-url"]')`);
  await s.type('[data-testid="add-map-url"]', `${site.url}glade/walk.html`);
  await s.waitFor(`document.querySelector('[data-testid="this-time-page-videos"] .imp-switch')`, {
    what: 'the switch for the pages’ videos',
  });
  await s.click('[data-testid="this-time-page-videos"] .imp-switch');
  await s.waitFor(`document.querySelector('[data-testid="this-time-pageVideos"]')?.checked`, {
    what: 'the pages’ videos switched on',
  });
  await s.run(
    `document.querySelector('[data-testid="this-time-page-videos"]').scrollIntoView({ block: 'center' }); return true;`,
  );
  await s.screenshot('importer-5-guide-with-videos');
  await s.click('[data-testid="add-map-start"]');
  await showImportPane(s, 'downloads');
  // The first video is kept; the second is for the site's members only,
  // which stops the job until the person says what to do, with why.
  await s.waitFor(
    `(document.querySelector('[data-testid="downloads-page-videos"] [data-testid="page-videos-reason"]')?.textContent ?? '').includes('members')`,
    { timeout: 120_000, what: 'the videos of the guide page to stop at the video for members' },
  );
  const videoJob = String(await text(s, 'downloads-page-videos'));
  console.log('Videos of the page:', videoJob);
  check(
    videoJob.includes('Glade guide'),
    'Downloads shows the videos of the guide page, and why the one for members was not read',
  );
  await s.screenshot('importer-6-videos-stopped');
  const glade = join(environment.maps, 'glade');
  check(
    (await exists(join(glade, 'videos', 'crossing.mp4'))) &&
      (await exists(join(glade, 'videos', 'crossing.en.vtt'))),
    'the kept video and its captions are in the game’s folder',
  );
  const videos = /** @type {any[]} */ (
    JSON.parse(await readFile(join(glade, 'videos.json'), 'utf8'))
  );
  check(
    videos.length === 1 &&
      videos[0].file === 'videos/crossing.mp4' &&
      videos[0].pageLinks?.[0] === 'https://clips.example.org/watch/crossing',
    'the game lists the video with the address its page links to it by',
  );
  const ytCalls = (await readFile(ytDlpLog, 'utf8')).trim().split('\n');
  check(
    ytCalls.length > 0 &&
      ytCalls.every((line) => line.includes('clips.example.org') || line.includes('--version')),
    `the stand-in for yt-dlp was asked about the made-up videos only (${ytCalls.length} calls)`,
  );

  // ---- 3. Each tab of an import page ------------------------------------------
  await openImport(s, 'glade');
  const gladeTabs = await everyTab(s, 'importer-7-guide');
  check(
    JSON.stringify(gladeTabs) ===
      JSON.stringify(['overview', 'pages', 'pictures', 'videos', 'site', 'activity']),
    `the guide's import page has its six tabs (${gladeTabs.join(', ')})`,
  );
  await s.click('[data-testid="import-tab-videos"]');
  await s.waitFor(
    `document.querySelector('[data-testid="import-view"]')?.dataset.tab === 'videos' &&
      document.querySelector('[data-testid="import-view"]').textContent.includes('Crossing the Thornwood')`,
    { what: 'the kept video on the Videos tab' },
  );
  await openImport(s, 'test-valley');
  const valleyTabs = await everyTab(s, 'importer-8-maps');
  check(
    ['overview', 'pages', 'pictures', 'videos', 'activity'].every((tab) =>
      valleyTabs.includes(tab),
    ),
    `the map site's import page has its tabs (${valleyTabs.join(', ')})`,
  );

  // ---- 4. Downloads with two jobs at once ------------------------------------
  // One download of map images runs at a time: the first downloads, the
  // second waits its turn under it. The image servers answer slowly so both
  // are still listed when Downloads opens.
  tiles.setMode('slow');
  tiles.setSlowDelay(1500);
  site.setTileDelay(1500);
  for (const packId of [REMOTE_ID, ISLES_ID]) {
    await openLibraryGame(s, packId);
    await s.waitFor(`document.querySelector('[data-testid="library-images-choose"]')`, {
      what: `the map images card of ${packId}`,
    });
    await s.click('[data-testid="library-images-choose"]');
    await s.waitFor(`document.querySelector('[data-testid="library-images-start"]')`);
    await s.click('[data-testid="library-images-start"]');
    await s.waitFor(
      `['running', 'queued'].includes(document.querySelector('[data-testid="library-images-card"]')?.dataset.state ?? '')`,
      { what: `the map images of ${packId} to download or wait their turn` },
    );
  }
  await s.screenshot('importer-9-library-downloading');
  await showImportPane(s, 'downloads');
  await s.waitFor(
    `document.querySelectorAll('[data-testid="downloads-site"] [data-testid="downloads-now"] [data-testid="downloads-job"]').length >= 1 &&
      document.querySelectorAll('[data-testid="downloads-site"] [data-testid="downloads-job"]').length >= 2`,
    { timeout: 30_000, what: 'two downloads listed at once' },
  );
  const listed = String(
    await s.run(
      `return [...document.querySelectorAll('[data-testid="downloads-site"]')].map((band) => band.textContent).join(' | ')`,
    ),
  );
  check(
    listed.includes('Remote tiles test') && listed.includes('Test Isles'),
    'Downloads lists both games’ map images at once: one downloads, one waits its turn',
  );
  await s.screenshot('importer-10-two-downloads');
  tiles.setMode('ok');
  site.setTileDelay(0);
  await s.waitFor(
    `!document.querySelector('[data-testid="downloads-site"] [data-testid="downloads-job"]') &&
      (document.querySelector('[data-testid="downloads-today"]')?.textContent ?? '').includes('Remote tiles test') &&
      (document.querySelector('[data-testid="downloads-today"]')?.textContent ?? '').includes('Test Isles')`,
    { timeout: 180_000, what: 'both downloads to be done' },
  );
  check(true, 'both downloads are done and listed under today');
  await s.screenshot('importer-11-downloads-done');
  check(
    (await exists(join(environment.maps, REMOTE_ID, 'offline-tiles'))) &&
      (await exists(join(environment.maps, ISLES_ID, 'offline-tiles'))),
    'each game’s map images are in its own folder',
  );

  // ---- 5. Site rules: try a file on a saved page ------------------------------
  await showImportPane(s, 'siterules');
  const readerRow =
    '[data-testid="site-row"][data-key="other-wikis/other-wiki.reader.atlas-site.json"]';
  await s.waitFor(`document.querySelector('${readerRow} [data-testid="site-try"]')`, {
    what: 'the Other wikis reader’s file in Site rules',
  });
  await s.run(
    `document.querySelector('${readerRow}').scrollIntoView({ block: 'center' }); return true;`,
  );
  await s.screenshot('importer-12-site-rules');
  const picked = answerFileDialog('Try on a saved page', savedPage, environment.env);
  await s.click(`${readerRow} [data-testid="site-try"]`);
  await picked;
  await s.waitFor(`document.querySelector('${readerRow} [data-testid="site-trial"]')`, {
    what: 'the trial of the file',
  });
  // A page that names its own address is tried at once; one that does not asks for it.
  if (
    await s.run(
      `return !!document.querySelector('${readerRow} [data-testid="site-trial-address"]');`,
    )
  ) {
    await s.type(
      `${readerRow} [data-testid="site-trial-address"]`,
      'https://marsh.example.net/wiki/Reed_Beds',
    );
    await s.click(`${readerRow} [data-testid="site-trial-go"]`);
  }
  await s.waitFor(
    `(document.querySelector('${readerRow} [data-testid="site-trial-facts"]')?.textContent ?? '').includes('read it with this file')`,
    { what: 'what the reader made of the saved page' },
  );
  const trial = String(
    await s.run(
      `return document.querySelector('${readerRow} [data-testid="site-trial"]').textContent;`,
    ),
  );
  check(
    trial.includes('Reed beds (saved).html') && trial.includes('Nothing was kept'),
    'the file was tried on the saved page, and nothing was kept',
  );
  await s.run(
    `document.querySelector('${readerRow} [data-testid="site-trial"]').scrollIntoView({ block: 'center' }); return true;`,
  );
  await s.screenshot('importer-13-tried-on-saved-page');

  // ---- 6. The offline site in a window of its own (Windows) -------------------
  if (windows) {
    await openLibraryGame(s, 'lq');
    await s.click('[data-testid="library-show"]');
    await s.waitFor(`document.querySelector('[data-testid="guides-screen"]')`, {
      what: 'the guides of Lantern Quest',
    });
    // "All pages" lists every page of the game from A to Z, whether the
    // window is wide enough for the bar or not.
    await s.run(
      `[...document.querySelectorAll('[data-testid="guides-all-pages"]')].find((el) => el.offsetParent !== null)?.click(); return true;`,
    );
    await s.waitFor(
      `[...document.querySelectorAll('[data-testid="guides-page-link"], [data-testid="guides-tree-page"], [data-testid="guides-tile"], [data-testid="guides-all-page"]')].some((el) => el.textContent.includes('Keeper overview'))`,
      { what: 'the page Keeper overview' },
    );
    await s.run(`[...document.querySelectorAll('[data-testid="guides-page-link"], [data-testid="guides-tree-page"], [data-testid="guides-tile"], [data-testid="guides-all-page"]')]
      .find((el) => el.textContent.includes('Keeper overview')).click(); return true;`);
    await s.waitFor(`document.querySelector('[data-testid="guides-look"]')`, {
      what: 'the page’s look button',
    });
    await s.click('[data-testid="guides-look"]');
    await s.click('[data-testid="guides-look-offline"]');
    await s.waitFor(`document.querySelector('[data-testid="guides-offline-area"]')`, {
      what: 'the offline site over the reader',
    });
    await sleep(1500);
    desktopPicture('importer-14-offline-site');
    await s.waitFor(`document.querySelector('[data-testid="guides-offline-pop-out"]')`, {
      what: 'the offline site’s Pop out button',
    });
    await s.click('[data-testid="guides-offline-pop-out"]');
    await s.waitFor(`document.querySelector('[data-testid="guides-offline-out"]')`, {
      what: 'the offline site to be shown in its own window',
    });
    for (let start = Date.now(); !windowIsOpen('Keeper overview'); await sleep(250)) {
      if (Date.now() - start > 20_000) throw new Error('No window of the offline site opened');
    }
    check(true, 'the offline site opens in a window of its own');
    await sleep(1500);
    desktopPicture('importer-15-offline-site-window');
    await s.screenshot('importer-15-offline-site-out');
    await s.click('[data-testid="guides-offline-bring-back"]');
    for (let start = Date.now(); windowIsOpen('Keeper overview'); await sleep(250)) {
      if (Date.now() - start > 20_000)
        throw new Error('The window of the offline site stayed open');
    }
    check(true, 'bringing it back closes its window');
  } else {
    skip('the offline site window: the view is WebView2’s, so it exists on Windows only');
  }
  passed = true;
} finally {
  await session?.close();
  driver.stop();
  await tiles.close();
  await site.close();
  if (passed) await removeFolder(root);
  else console.log(`Test data kept in ${root}`);
}
