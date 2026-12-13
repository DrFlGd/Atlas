import { mkdir } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import { DOWNLOADS_BUILD, mock, realErrors, setUp } from './fakeShell';
import { collectErrors, openAdd, openImport, openLibraryGame, openSiteRules } from './helpers';
import { expect, test } from './layout';

/**
 * Pages kept only in a game's offline copy of its site ("Offline site
 * only"): a site whose rules file keeps every page of the game
 * (`offline.everyPage`) gives its pages with no text, such as a planner, as
 * guides marked `offlineOnly`. The menu and the page tree mark them, such a
 * page opens in the Offline site where the shell shows one (or says why
 * not), the import's Pages tab lists them under a filter of their own, and
 * the rules file's settings have the switch under "Offline site".
 * Everything is made up: Lantern Quest, read from a made-up build site
 * (builds.example.org).
 *
 * Set ATLAS_OFFLINE_ONLY_SHOTS to a folder to keep screenshots there.
 */

const SHOTS = process.env.ATLAS_OFFLINE_ONLY_SHOTS ?? 'test-results/offline-only';
test.use({
  layout: 'standard',
  viewport: { width: 1400, height: 900 },
  deviceScaleFactor: process.env.ATLAS_OFFLINE_ONLY_SHOTS ? 2 : 1,
});

test.beforeAll(async () => {
  await mkdir(SHOTS, { recursive: true });
});

/** A screenshot in the dark theme and in the light one. */
async function shots(page: Page, name: string, of?: Locator) {
  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate((one) => {
      document.documentElement.dataset.theme = one;
    }, theme);
    const path = `${SHOTS.replace(/\/$/u, '')}/${name}-${theme}.png`;
    await (of ? of.screenshot({ path }) : page.screenshot({ path }));
  }
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
}

const SITE = 'https://builds.example.org/lq';
const PLANNER = `${SITE}/planner`;

/** The made-up site's rules file, as its importer comes with it: every page of a game kept. */
const RULES = {
  format: 'atlas-site-rules',
  version: 1,
  minor: 2,
  site: { id: 'lantern-builds', name: 'Lantern Builds', hosts: ['builds.example.org'] },
  parts: [
    {
      type: 'guide',
      reader: 'rules',
      start: '/{game}',
      pages: { include: ['/{game}/guides/*'], exclude: ['/{game}/news/**', '/{game}/account'] },
      contents: { from: 'links' },
      order: { from: 'menu' },
      article: { content: '#guide-text', title: 'h1' },
      reading: { ways: ['window', 'browse'] },
      offline: { scripts: true, hosts: ['files.example.org'], everyPage: true },
    },
  ],
};

/** A made-up importer of the made-up build site: its one page gives the game, with its planner kept offline only. */
const LANTERN_IMPORTER = String.raw`
const SITE = '${SITE}';
const page = (local, title, path, order, more = {}) => ({
  id: 'lq:guide:' + local,
  title,
  body: 'The made-up page ' + title + ' of Lantern Quest.',
  locationIds: [],
  order,
  source: { url: SITE + path, site: 'Lantern Builds', license: { name: 'Made up for tests' }, readAt: '2026-12-01' },
  ...more,
});
const OFFLINE_ONLY = 'Offline site only: this page is kept only in the offline copy of the site, with the site’s own scripts. Atlas on Windows opens it in the Offline site.';
export default {
  apiVersion: 1,
  id: 'lantern-builds',
  title: 'Lantern builds',
  description: 'Reads the made-up build site of Lantern Quest.',
  version: '1.0.0',
  matches: (url) => url === SITE,
  fetch: { addresses: (url) => [url], inWindow: () => true },
  pageReader: '() => null',
  sites: {
    files: [{ name: 'lantern-builds.atlas-site.json', rules: ${JSON.stringify(RULES)} }],
    readers: ['rules'],
    check: () => [],
    apply: (files) => files.map(() => []),
  },
  convert(pageData) {
    if (pageData?.fetched?.[0]?.status !== 200) return { ok: false, message: 'The page could not be read.' };
    const pack = {
      manifest: {
        schemaVersion: 1,
        gameId: 'lq',
        title: 'Lantern Quest',
        packVersion: '1.0.0',
        gamePatch: 'example',
        attribution: [{ name: 'Lantern Builds (made-up test data)' }],
        idMigrations: {},
        homePage: 'lq:guide:home',
      },
      maps: [], layers: [], regions: [], categoryGroups: [], categories: [], locations: [],
      entities: [], checklists: [], checklistItems: [], links: [], presets: [],
      guides: [
        page('home', 'Lantern Quest', '', 0),
        page('builds', 'Build Guides', '/category/builds', 1),
        page('starter', 'Starter build', '/guides/starter', 2),
        page('lamps', 'Lamps explained', '/guides/lamps', 3),
        { ...page('planner', 'Lantern Planner', '/planner', 4), body: OFFLINE_ONLY, offlineOnly: true },
        { ...page('tree', 'Wick Tree Planner', '/wick-tree', 5), body: OFFLINE_ONLY, offlineOnly: true },
      ],
      sections: [
        { id: 'lq:section:builds', title: 'Build Guides', items: ['lq:guide:builds', 'lq:guide:starter', 'lq:guide:lamps'] },
        { id: 'lq:section:planner', title: 'Lantern Planner', items: ['lq:guide:planner'] },
        { id: 'lq:section:other', title: 'Other pages', items: ['lq:guide:tree'], placeByLinks: true },
      ],
    };
    return {
      ok: true,
      packId: 'lq',
      sourceKey: 'home',
      guideId: 'lq:guide:home',
      pack,
      summary: { game: 'Lantern Quest', map: 'Lantern Quest', maps: 0, locations: 0, mapLocations: 0, categories: 0, refreshed: false },
    };
  },
};
`;

interface Call {
  command: string;
  url?: string;
}

const calls = async (page: Page) => (await mock(page)).offline.calls as Call[];

/** Adds Lantern Quest from its made-up site, whose copy holds `held`, and shows its Guides. */
async function addLantern(page: Page, held: string[] | null) {
  await setUp(page, undefined, {
    pages: { [SITE]: '<!doctype html><html><body><h1>Lantern Quest</h1></body></html>' },
    importers: [{ id: 'lantern-builds', title: 'Lantern builds', source: LANTERN_IMPORTER }],
  });
  if (held) {
    await page.evaluate((pages) => {
      (
        window as unknown as { __mockShell: { offline: { held: Record<string, string[]> } } }
      ).__mockShell.offline.held.lq = pages;
    }, held);
  }
  await openAdd(page);
  await page.getByTestId('add-map-url').fill(SITE);
  await page.getByTestId('add-map-start').click();
  await expect
    .poll(async () => (await mock(page)).reports.map((report) => report.outcome), {
      timeout: 30_000,
    })
    .toContain('added');
  await openLibraryGame(page, 'lq');
  await page.getByTestId('library-show').click();
  await expect(page.getByTestId('guides-screen')).toBeVisible();
}

test('marks the pages kept in the offline copy alone, and opens one in the Offline site', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await addLantern(page, [SITE, PLANNER, `${SITE}/guides/starter`]);

  // The menu marks the section the planner leads, and the page tree marks the page.
  const menu = page.getByTestId('guides-screen');
  await expect(menu.getByTestId('offline-only').first()).toBeVisible();
  await expect(menu.getByTestId('offline-only').first()).toHaveText('Offline site only');
  await shots(page, 'viewer-menu-offline-only');

  // Opened, it shows in the Offline site at once, at its own address.
  await menu.getByRole('button', { name: 'Lantern Planner Offline site only' }).click();
  await expect(page.getByTestId('offline-only-page')).toHaveAttribute('data-state', 'open');
  await expect(page.getByTestId('guides-offline-area')).toBeVisible();
  await expect
    .poll(async () => (await calls(page)).find((c) => c.command === 'open')?.url)
    .toBe(PLANNER);
  // Back shows the page in Atlas again, with the way to open it once more.
  await page.getByTestId('guides-back').click();
  await expect(page.getByTestId('offline-only-open')).toBeVisible();
  await shots(page, 'viewer-offline-only-page');
  expect(realErrors(errors)).toEqual([]);
});

test('says why a page kept in the offline copy alone cannot open where there is no Offline site', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await addLantern(page, null);
  await page.evaluate(() => {
    (
      window as unknown as { __mockShell: { offline: { supported: boolean } } }
    ).__mockShell.offline.supported = false;
  });
  const menu = page.getByTestId('guides-screen');
  await menu.getByRole('button', { name: 'Lantern Planner Offline site only' }).click();
  await expect(page.getByTestId('offline-only-why')).toHaveText(
    'The Offline site is not available on this system: it opens in Atlas on Windows.',
  );
  await expect(page.getByTestId('offline-only-open')).toHaveCount(0);
  expect((await calls(page)).filter((c) => c.command === 'open')).toEqual([]);
  await shots(page, 'viewer-offline-only-not-here');
  expect(realErrors(errors)).toEqual([]);
});

test('lists the pages kept in the offline copy alone on the import’s Pages tab', async ({
  page,
}) => {
  test.skip(!DOWNLOADS_BUILD, 'The Import workspace is Atlas Importer’s.');
  const errors = collectErrors(page);
  await addLantern(page, [PLANNER]);
  const view = await openImport(page, 'lq', 'pages');
  const filter = view.getByTestId('wiki-filter-offline-only');
  await expect(filter).toContainText('Offline site only 2');
  await filter.click();
  const rows = view.getByTestId('wiki-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.getByTestId('offline-only')).toHaveCount(2);
  await expect(rows.first()).toContainText('kept in the Offline site only');
  await shots(page, 'importer-offline-only-list');
  expect(realErrors(errors)).toEqual([]);
});

test('switches keeping every page of a game in the rules file’s settings, against the shipped file', async ({
  page,
}) => {
  test.skip(!DOWNLOADS_BUILD, 'Only a build with downloads keeps site rules files.');
  const errors = collectErrors(page);
  await setUp(page, true, {
    importers: [{ id: 'lantern-builds', title: 'Lantern builds', source: LANTERN_IMPORTER }],
  });
  await openSiteRules(page);
  const shipped = page.locator(
    '[data-testid="site-row"][data-key="lantern-builds/lantern-builds.atlas-site.json"]',
  );
  await shipped.getByTestId('site-settings').click();
  const editor = page.getByTestId('rules-editor');
  const setting = editor.locator(
    '[data-testid="rules-form-setting"][data-field="parts[0].offline.everyPage"]',
  );
  await setting.scrollIntoViewIfNeeded();
  await expect(setting).toContainText('Keep every page of the game');
  await expect(editor.getByText('Offline site', { exact: true })).toBeVisible();
  await shots(page, 'settings-offline-site-switch');
  // Turned off on the copy, it shows the shipped value, and puts it back.
  await setting.getByRole('combobox').selectOption({ label: 'No: the pages read, and the tools' });
  await expect(setting.getByTestId('rules-form-shipped')).toContainText(
    'Yes: every page under the game’s address',
  );
  await shots(page, 'settings-offline-site-switch-changed');
  await setting.getByTestId('rules-form-put-back').click();
  await expect(setting.getByTestId('rules-form-shipped')).toHaveCount(0);
  await expect(setting.getByRole('combobox')).toHaveValue('yes');
  expect(realErrors(errors)).toEqual([]);
});
