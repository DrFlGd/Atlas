import { mkdir } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { emitShellEvent, mock, realErrors, setUp } from './fakeShell';
import { collectErrors, openAdd, openGuidesSection, openLibraryGame } from './helpers';
import { expect, test } from './layout';

/**
 * "Offline site" in the reader (`OfflineSiteArea.tsx`, `offlineChoice.ts`):
 * a game's offline copy of its site, shown by the shell in a view of its
 * own over the reader's page area. The fake shell answers which addresses
 * the copy holds and records where the app asks the view to stand; the
 * view itself is the desktop shell's (WebView2, Windows) and is not drawn
 * here. Everything is made up: Lantern Quest, read from a made-up build
 * site (builds.example.org).
 *
 * Set ATLAS_OFFLINE_SITE_SHOTS to a folder to keep screenshots there.
 */

const SHOTS = process.env.ATLAS_OFFLINE_SITE_SHOTS ?? 'test-results/offline-site';
test.use({
  layout: 'standard',
  viewport: { width: 1400, height: 900 },
  // Sharper screenshots when they are kept.
  deviceScaleFactor: process.env.ATLAS_OFFLINE_SITE_SHOTS ? 2 : 1,
});

test.beforeAll(async () => {
  await mkdir(SHOTS, { recursive: true });
});

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS.replace(/\/$/u, '')}/${name}.png` });

const SITE = 'https://builds.example.org/lq';

/** A made-up importer of the made-up build site: its one page gives the game's pages and its menu. */
const LANTERN_IMPORTER = String.raw`
const SITE = '${SITE}';
const page = (local, title, path, order, more = '') => ({
  id: 'lq:guide:' + local,
  title,
  body: 'The made-up page ' + title + ' of Lantern Quest.' + more,
  locationIds: [],
  order,
  source: { url: SITE + path, site: 'Lantern builds', license: { name: 'Made up for tests' }, readAt: '2026-12-01' },
});
export default {
  apiVersion: 1,
  id: 'lantern-builds',
  title: 'Lantern builds',
  description: 'Reads the made-up build site of Lantern Quest.',
  version: '1.0.0',
  matches: (url) => url === SITE,
  // Read in a window, as a build without downloads reads pages.
  fetch: { addresses: (url) => [url], inWindow: () => true },
  pageReader: '() => null',
  convert(pageData) {
    if (pageData?.fetched?.[0]?.status !== 200) return { ok: false, message: 'The page could not be read.' };
    const pack = {
      manifest: {
        schemaVersion: 1,
        gameId: 'lq',
        title: 'Lantern Quest',
        packVersion: '1.0.0',
        gamePatch: 'example',
        attribution: [{ name: 'Lantern builds (made-up test data)' }],
        idMigrations: {},
        homePage: 'lq:guide:home',
        toolLinks: [{ hosts: ['builds.example.org'], address: '/lq/planner/*' }],
      },
      maps: [], layers: [], regions: [], categoryGroups: [], categories: [], locations: [],
      entities: [], checklists: [], checklistItems: [], links: [], presets: [],
      guides: [
        page('home', 'Lantern Quest', '', 0),
        page('starter', 'Starter build', '/builds/starter', 1),
        page('lamps', 'Lamps explained', '/resources/lamps', 2),
        page('keeper', 'Keeper overview', '/resources/keeper-overview', 3),
        page('wicks', 'Wicks', '/resources/wicks', 4, '\n\n[Open in planner](' + SITE + '/planner/ab12)'),
      ],
      sections: [
        { id: 'lq:section:builds', title: 'Builds', items: ['lq:guide:starter'] },
        { id: 'lq:section:resources', title: 'Resources', items: ['lq:guide:lamps', 'lq:guide:keeper', 'lq:guide:wicks'] },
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
  place?: { x: number; y: number; width: number; height: number; scale: number; shown: boolean };
}

const calls = async (page: Page) => (await mock(page)).offline.calls as Call[];

async function openLook(page: Page) {
  await page.getByTestId('guides-look').click();
  return page.getByTestId('guides-look-offline');
}

/** Adds Lantern Quest from its made-up site, whose copy holds two pages of Resources and its planner, and shows its Guides. */
async function addLantern(page: Page) {
  await setUp(page, undefined, {
    pages: { [SITE]: '<!doctype html><html><body><h1>Lantern Quest</h1></body></html>' },
    importers: [{ id: 'lantern-builds', title: 'Lantern builds', source: LANTERN_IMPORTER }],
  });
  // The copy holds two pages of Resources and the planner, and not the game's home.
  await page.evaluate(
    (held) => {
      (
        window as unknown as { __mockShell: { offline: { held: Record<string, string[]> } } }
      ).__mockShell.offline.held.lq = held;
    },
    [`${SITE}/resources/keeper-overview`, `${SITE}/resources/wicks`, `${SITE}/planner/ab12`],
  );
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

test('shows the offline site in the reader’s page area, follows it, and goes back', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await addLantern(page);

  // The game's home: the copy does not hold it, so the choice is there but cannot be chosen.
  let offline = await openLook(page);
  await expect(offline).toBeDisabled();
  await expect(offline).toContainText('The offline site does not hold the home page of this game.');
  await shot(page, '1-home-not-held');
  await page.keyboard.press('Escape');

  // Resources, a list of the section's pages: it opens at the first page of it the copy holds.
  await openGuidesSection(page, 'Resources');
  offline = await openLook(page);
  await expect(offline).toBeEnabled();
  await shot(page, '2-section-menu');
  await offline.click();
  const area = page.getByTestId('guides-offline-area');
  await expect(area).toBeVisible();
  await expect(page.getByTestId('guides-body')).toBeHidden();
  await expect(page.getByTestId('guides-offline')).toContainText(
    'Offline site · builds.example.org',
  );
  await expect.poll(async () => (await calls(page)).map((call) => call.command)).toEqual(['open']);
  const [opened] = await calls(page);
  expect(opened!.url).toBe(`${SITE}/resources/keeper-overview`);
  // It stands over the page area, in the app's pixels, with the screen's scale.
  const box = (await area.boundingBox())!;
  const scale = await page.evaluate(() => window.devicePixelRatio);
  expect(opened!.place).toMatchObject({ shown: true, scale });
  expect(Math.abs(opened!.place!.x - box.x)).toBeLessThan(1);
  expect(Math.abs(opened!.place!.y - box.y)).toBeLessThan(1);
  expect(Math.abs(opened!.place!.width - box.width)).toBeLessThan(1);
  expect(Math.abs(opened!.place!.height - box.height)).toBeLessThan(1);
  await expect(page.getByTestId('guides-look')).toHaveAttribute('data-offline', 'shown');
  if (process.env.ATLAS_OFFLINE_SITE_SHOTS) {
    // For the screenshot only: a stand-in drawn where the shell's view would stand (it is not drawn here).
    await page.evaluate((at) => {
      const stand = document.createElement('div');
      stand.id = 'stand-in';
      Object.assign(stand.style, {
        position: 'fixed',
        left: `${at.x}px`,
        top: `${at.y}px`,
        width: `${at.width}px`,
        height: `${at.height}px`,
        background: '#f4efe4',
        color: '#2b2118',
        font: '15px Georgia, serif',
        padding: '28px 40px',
        boxSizing: 'border-box',
      });
      stand.innerHTML =
        '<div style="font:600 13px system-ui;letter-spacing:.08em;color:#8a6d3b">LANTERN BUILDS · RESOURCES</div>' +
        '<h1 style="font-size:30px;margin:10px 0">Keeper overview</h1>' +
        '<p>The site’s own page, from the offline copy (a made-up stand-in for this picture).</p>' +
        '<p style="color:#1d5f8a;text-decoration:underline">Wicks</p><p style="color:#1d5f8a;text-decoration:underline">Lamps explained</p>';
      document.body.append(stand);
    }, box);
    await shot(page, '3-offline-site-in-the-reader');
    await page.evaluate(() => document.getElementById('stand-in')?.remove());
  } else {
    await shot(page, '3-offline-site-in-the-reader');
  }

  // The window gets smaller: the view follows the area.
  await page.setViewportSize({ width: 1100, height: 760 });
  await expect
    .poll(async () => {
      const last = (await calls(page)).at(-1);
      return last?.command === 'place' ? Math.round(last.place!.width) : null;
    })
    .toBe(Math.round((await area.boundingBox())!.width));

  // A menu of the app over the area hides the view; closing it shows the view again.
  await page.getByTestId('guides-look').click();
  await expect(page.getByTestId('guides-look-offline')).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => (await calls(page)).at(-1)?.place?.shown).toBe(false);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await calls(page)).at(-1)?.place?.shown).toBe(true);

  // Back shows the same place in the app's look again, and closes the view.
  const back = page.getByTestId('guides-back');
  await expect(back).toHaveAccessibleName(/^Back to /u);
  await back.click();
  await expect(page.getByTestId('guides-offline')).toHaveCount(0);
  await expect(page.getByTestId('guides-body')).toBeVisible();
  await expect.poll(async () => (await calls(page)).at(-1)?.command).toBe('close');

  // A page the copy holds opens at its own address; the strip's button also goes back.
  await page
    .getByTestId('guides-body')
    .getByTestId('guides-page-link')
    .filter({ hasText: 'Wicks' })
    .first()
    .click();
  await expect(page.getByTestId('guides-page').locator('h1')).toHaveText('Wicks');
  offline = await openLook(page);
  await offline.click();
  await expect.poll(async () => (await calls(page)).at(-1)?.url).toBe(`${SITE}/resources/wicks`);
  await page.getByTestId('guides-offline-back').click();
  await expect(page.getByTestId('guides-page').locator('h1')).toHaveText('Wicks');
  await expect.poll(async () => (await calls(page)).at(-1)?.command).toBe('close');

  // Going to another place leaves the view too.
  offline = await openLook(page);
  await offline.click();
  await expect(page.getByTestId('guides-offline-area')).toBeVisible();
  await page.getByTestId('guides-home-button').click();
  await expect(page.getByTestId('guides-home')).toBeVisible();
  await expect(page.getByTestId('guides-offline')).toHaveCount(0);
  await expect.poll(async () => (await calls(page)).at(-1)?.command).toBe('close');

  expect(realErrors(errors)).toEqual([]);
});

test('pops the offline site out into a window of its own, sends pages there, and brings it back', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await addLantern(page);
  const commands = async () => (await calls(page)).map((call) => call.command);

  // In the reader first, then popped out: the shell's window shows it, and the view over the reader closes.
  await openGuidesSection(page, 'Resources');
  await (await openLook(page)).click();
  await expect(page.getByTestId('guides-offline-area')).toBeVisible();
  await expect.poll(commands).toEqual(['open']);
  await page.getByTestId('guides-offline-pop-out').click();
  await expect.poll(commands).toEqual(['open', 'popOut', 'close']);
  const popped = (await calls(page))[1]!;
  expect(popped).toMatchObject({
    packId: 'lq',
    url: `${SITE}/resources/keeper-overview`,
    title: 'Lantern Quest',
  });
  const out = page.getByTestId('guides-offline-out');
  await expect(out).toContainText('Shown in its own window');
  await expect(page.getByTestId('guides-offline-area')).toHaveCount(0);
  await expect(page.getByTestId('guides-offline-pop-out')).toHaveCount(0);
  await expect(page.getByTestId('guides-offline-bring-back')).toBeVisible();
  await shot(page, '4-popped-out');
  if (process.env.ATLAS_OFFLINE_SITE_SHOTS) {
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
    });
    await shot(page, '4-popped-out-light');
    await page.evaluate(() => {
      delete document.documentElement.dataset.theme;
    });
  }

  // Another page: the reader shows it in the app's look, and the window stays open.
  await page.getByTestId('guides-back').click();
  await expect(page.getByTestId('guides-offline')).toHaveCount(0);
  await page
    .getByTestId('guides-body')
    .getByTestId('guides-page-link')
    .filter({ hasText: 'Wicks' })
    .first()
    .click();
  await expect(page.getByTestId('guides-page').locator('h1')).toHaveText('Wicks');
  expect((await mock(page)).offline.window).toMatchObject({ packId: 'lq', serial: 1 });
  expect(await commands()).not.toContain('closeWindow');

  // "Open in planner" goes to the window while it is open; the reader says it is shown there.
  await page.getByRole('link', { name: 'Open in planner' }).click();
  await expect
    .poll(async () => (await calls(page)).at(-1))
    .toMatchObject({
      command: 'popOut',
      url: `${SITE}/planner/ab12`,
      title: 'Open in planner',
    });
  await expect(out).toBeVisible();
  // So does "Offline site" of the look menu, for this page.
  await page.getByTestId('guides-back').click();
  await (await openLook(page)).click();
  await expect
    .poll(async () => (await calls(page)).at(-1))
    .toMatchObject({
      command: 'popOut',
      url: `${SITE}/resources/wicks`,
    });
  await expect(out).toBeVisible();
  expect(await commands()).not.toContain('closeWindow');
  expect((await commands()).filter((command) => command === 'open')).toHaveLength(1);

  // Bring it back: the window closes, and the reader shows the page it was on.
  await page.getByTestId('guides-offline-bring-back').click();
  await expect
    .poll(async () => (await calls(page)).slice(-2))
    .toMatchObject([
      { command: 'closeWindow' },
      { command: 'open', url: `${SITE}/resources/wicks` },
    ]);
  await expect(page.getByTestId('guides-offline-area')).toBeVisible();
  await expect(out).toHaveCount(0);

  // Popped out again, then the window is closed by itself: the reader shows its own page again.
  await page.getByTestId('guides-offline-pop-out').click();
  await expect(out).toBeVisible();
  await expect.poll(async () => (await mock(page)).offline.window?.serial).toBe(2);
  // A closing of another window (an older one) changes nothing.
  await emitShellEvent(page, 'offline-site-window-closed', { serial: 7, packId: 'lq', url: null });
  await expect(out).toBeVisible();
  await emitShellEvent(page, 'offline-site-window-closed', {
    serial: 2,
    packId: 'lq',
    url: `${SITE}/resources/wicks`,
  });
  await expect(page.getByTestId('guides-offline')).toHaveCount(0);
  await expect(page.getByTestId('guides-page').locator('h1')).toHaveText('Wicks');

  expect(realErrors(errors)).toEqual([]);
});
