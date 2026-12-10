import { mkdir } from 'node:fs/promises';
import type { Page, Route } from '@playwright/test';
import {
  collectErrors,
  libraryMore,
  openAdd,
  openGuidesSection,
  openLibrary,
  openLibraryGame,
  putSetting,
  storedSetting,
} from './helpers';
import { expect, test } from './layout';
import { DOWNLOADS_BUILD, mock, paste, realErrors, setUp, url, type WikiSite } from './fakeShell';

/**
 * Games shown under one title: made in Games (a browser, the Android app)
 * and in the Library (the desktop app), the title's one row with its
 * sources, the maps menu with the maps of each source, Guides with the
 * pages of a wiki of the title, taking a source out and showing them
 * separately again, and the Importer's offer when a game of the same
 * title is added. Every game here is the made-up demo world, copied under
 * other ids and titles.
 */

const SHOTS = process.env.ATLAS_TITLE_SHOTS ?? 'test-results/one-title';

test.beforeAll(async () => {
  await mkdir(SHOTS, { recursive: true });
});

// A game's files may still be on their way when a test ends: what the copies
// are served with (see `serveGames`) is taken off first, so a file cut short
// by the page closing is not an error of the test.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

// Pictures for people to read: sharp on a screen of high density.
test.use({ deviceScaleFactor: 2 });

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS}/${name}.png`, animations: 'disabled' });

interface Copy {
  id: string;
  title: string;
  /** The title of the importer that made it, its source's name. */
  importer?: string;
  /** A game of pages: the demo's guides only, without its maps. */
  wiki?: boolean;
  /** The web pages its manifest records it was made from (with `importer`). */
  pages?: string[];
}

/**
 * Lists the demo world and copies of it in `packs/index.json`, and serves
 * each copy from the demo's files with its ids changed. `demoImporter`
 * names the importer the demo world came from.
 */
async function serveGames(page: Page, copies: Copy[], demoImporter?: string): Promise<void> {
  await page.route('**/packs/index.json', (route) =>
    route.fulfill({
      json: {
        packs: [
          { id: 'demo', url: 'packs/demo/', title: 'Atlas demo world' },
          ...copies.map((copy) => ({ id: copy.id, url: `packs/${copy.id}/`, title: copy.title })),
        ],
      },
    }),
  );
  if (demoImporter) {
    await page.route('**/packs/demo/manifest.json', async (route) => {
      const response = await route.fetch();
      const manifest = (await response.json()) as Record<string, unknown>;
      await route.fulfill({ json: { ...manifest, source: importedBy(demoImporter) } });
    });
  }
  for (const copy of copies) {
    await page.route(`**/packs/${copy.id}/**`, (route) => serveCopy(route, copy));
  }
}

const importedBy = (title: string, pages: string[] = []) => ({
  importer: { id: title.toLowerCase().replaceAll(' ', '-'), title },
  pages: pages.map((url) => ({ url, importedAt: '2026-01-05T10:00:00.000Z' })),
});

const WIKI_FILES = ['manifest.json', 'sections.json', 'pictures.json', 'guides.json'];

async function serveCopy(route: Route, copy: Copy): Promise<void> {
  const name = new URL(route.request().url()).pathname.split(`/packs/${copy.id}/`)[1] ?? '';
  if (copy.wiki && !WIKI_FILES.includes(name) && !name.startsWith('pictures/')) {
    return route.fulfill({ status: 404, body: 'not found' });
  }
  const response = await route.fetch({
    url: route.request().url().replace(`/packs/${copy.id}/`, '/packs/demo/'),
  });
  if (!response.ok() || !name.endsWith('.json')) return route.fulfill({ response });
  const value = JSON.parse(
    (await response.text())
      .replaceAll('"demo:', `"${copy.id}:`)
      .replaceAll('(demo:', `(${copy.id}:`),
  ) as unknown;
  if (name === 'manifest.json') {
    const { contents, ...manifest } = value as Record<string, unknown>;
    return route.fulfill({
      json: {
        ...manifest,
        ...(copy.wiki ? {} : { contents }),
        gameId: copy.id,
        title: copy.title,
        idMigrations: {},
        ...(copy.importer ? { source: importedBy(copy.importer, copy.pages) } : {}),
      },
    });
  }
  if (copy.wiki && name === 'guides.json') {
    const all = value as { id: string }[];
    return route.fulfill({ json: all.filter((g) => g.id.startsWith(`${copy.id}:guide:wiki-`)) });
  }
  return route.fulfill({ json: value });
}

const SECOND: Copy = { id: 'isles-two', title: 'Atlas Demo World!', importer: 'Second map site' };
const WIKI: Copy = { id: 'isle-wiki', title: 'Isle Wiki', wiki: true };

const LONG_HOST = 'fenmoor-marsh-and-the-sunken-villages.pages.example';

/**
 * Four sources of one title, all named Fenmoor: three of one importer (two
 * read from sites of their own, one whose pack records no page) and one of
 * another importer.
 */
const FENMOOR: Copy[] = [
  {
    id: 'fen-wiki',
    title: 'Fenmoor',
    importer: 'Example Wiki',
    pages: ['https://wiki.fenmoor.example/wiki/Stones', 'https://maps.fenmoor.example/marsh'],
  },
  {
    id: 'fen-map',
    title: 'Fenmoor',
    importer: 'Demo map site',
    pages: ['https://maps.fenmoor.example/fenmoor/marsh'],
  },
  {
    id: 'fen-pages',
    title: 'Fenmoor',
    importer: 'Example Wiki',
    pages: [`https://www.${LONG_HOST}/Stones`],
  },
  { id: 'fen-old', title: 'Fenmoor', importer: 'Example Wiki' },
];

/** A copy as the shell lists a pack in the maps folder that an importer made. */
const listedCopy = (copy: Copy, base: string) => ({
  id: copy.id,
  title: copy.title,
  url: new URL(`packs/${copy.id}/`, base).href,
  origin: 'maps-folder',
  path: `/maps/${copy.id}`,
  packVersion: '1.0.0',
  bundled: false,
  imported: copy.importer
    ? { importerId: copy.importer.toLowerCase().replaceAll(' ', '-'), importerTitle: copy.importer }
    : null,
  pages: (copy.pages ?? []).map((url) => ({ url, mapId: null })),
});

/** In the form of showing with another game, chooses the game `id` (the titles are the same) and saves. */
async function chooseOther(page: Page, id: string): Promise<void> {
  const form = page.getByTestId('title-form');
  await form.locator(`input[value="${id}"]`).check();
  await form.getByTestId('title-name').fill('Fenmoor');
  await form.getByTestId('title-save').click();
  await expect(form).toHaveCount(0);
}

/** The sources of pages Guides lists at its top, by game id, as its switcher lists them. */
async function guideSources(page: Page): Promise<(string | null)[]> {
  const menu = page.getByTestId('guides-sources-menu');
  await page.getByTestId('guides-source-chip').click();
  await expect(menu).toBeVisible();
  const rows = menu.getByTestId('guides-source');
  const sources = await Promise.all(
    (await rows.all()).map((row) => row.getAttribute('data-source')),
  );
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  return sources;
}

const gameRow = (page: Page, id: string) =>
  page.locator(`[data-testid="game-row"][data-pack="${id}"]`);

/** The record of titles as it is stored now: the text of the file, in a setting. */
async function storedGroups(page: Page) {
  const text = await storedSetting(page, 'gameGroups');
  if (typeof text !== 'string') return null;
  const file = JSON.parse(text) as {
    format: string;
    version: number;
    groups: { title: string; members: { gameId: string }[] }[];
  };
  expect(file).toMatchObject({ format: 'atlas-game-groups', version: 1 });
  return file;
}

/** Waits until the titles are stored as `titles` say, each with its games. */
async function stored(page: Page, titles: Record<string, string[]>): Promise<void> {
  await expect
    .poll(async () =>
      Object.fromEntries(
        ((await storedGroups(page))?.groups ?? []).map((group) => [
          group.title,
          group.members.map((member) => member.gameId),
        ]),
      ),
    )
    .toEqual(titles);
}

async function reloadShown(page: Page): Promise<void> {
  await page.reload();
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');
}

/** Games › the demo world › Show with another game…: chooses `other` and names the title. */
async function showWithAnother(page: Page, other: string, title?: string): Promise<void> {
  await page.getByTestId('section-games').click();
  // The cards: each game with what can be done with it in view (covers keep it under More).
  const cards = page.getByTestId('games-view-cards');
  await expect(page.getByTestId('games-screen')).toBeVisible();
  if (await cards.isVisible()) await cards.click();
  await gameRow(page, 'demo').getByTestId('show-with-another').click();
  const form = page.getByTestId('title-form');
  await form.getByTestId('title-choice').filter({ hasText: other }).click();
  // The first game's title is offered; another can be typed.
  await expect(form.getByTestId('title-name')).toHaveValue('Atlas demo world');
  if (title) await form.getByTestId('title-name').fill(title);
}

test.describe('in Games', () => {
  test.use({ layout: 'standard' });

  test('two games are shown under one title, with the maps of each, and separately again', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await serveGames(page, [SECOND, WIKI], 'First map site');
    await page.goto('./');
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');

    await showWithAnother(page, 'Atlas Demo World!', 'The Sundered Isle');
    const form = page.getByTestId('title-form');
    await expect(form).toContainText(
      'Each source stays a whole game: found marks, lists, locations, notes and progress stay with the source they were made on.',
    );
    await shot(page, '1-making-a-title');
    await form.getByTestId('title-save').click();

    // One row for the title, with its sources; the one shown is said.
    const title = page.getByTestId('title-row');
    await expect(title).toHaveCount(1);
    await expect(title.locator('.touch-row-title')).toHaveText('The Sundered Isle');
    await expect(title.getByTestId('title-sources')).toHaveText('2 map sources');
    await expect(title.getByTestId('title-sources')).toHaveAttribute(
      'title',
      'Sources: First map site, Second map site',
    );
    await expect(title.getByTestId('title-shown')).toHaveText('Shown: First map site');
    await expect(gameRow(page, 'demo')).toHaveCount(0);
    await expect(gameRow(page, 'isles-two')).toHaveCount(0);
    await expect(gameRow(page, 'isle-wiki')).toHaveCount(1);
    await stored(page, { 'The Sundered Isle': ['demo', 'isles-two'] });
    await reloadShown(page);
    await page.getByTestId('section-games').click();
    await expect(title.getByTestId('title-sources')).toHaveText('2 map sources');
    await title.getByTestId('title-sources-toggle').click();
    await expect(title.getByTestId('title-source')).toHaveCount(2);
    await shot(page, '2-title-row-in-games');

    // The maps menu: the maps of each source under its name.
    await page.getByTestId('section-map').click();
    const chip = page.getByTestId('map-chip');
    await expect(chip.getByTestId('map-chip-source')).toHaveText('First map site ·');
    await chip.click();
    const menu = page.getByTestId('maps-menu');
    await expect(menu.locator('.touch-sheet-title')).toHaveText('Maps for The Sundered Isle');
    await expect(menu.getByTestId('maps-menu-source')).toHaveText([
      'First map site · shown',
      'Second map site',
    ]);
    await shot(page, '3-maps-menu-two-sources');
    // A map of the other source is renamed here, in that game's own data.
    await menu.locator('[data-testid="rename-map"][data-id="isles-two:map:world"]').click();
    await page.getByTestId('rename-map-input').fill('The far isle');
    await page.getByTestId('rename-map-save').click();
    await expect(page.getByTestId('rename-map-dialog')).toHaveCount(0);
    await expect(
      menu
        .locator('div')
        .filter({ has: page.locator('[data-testid="maps-menu-source"][data-pack="isles-two"]') })
        .getByText('The far isle'),
    ).toBeVisible();
    // A map of the other source shows that source, at that map.
    await menu
      .locator('div')
      .filter({ has: page.locator('[data-testid="maps-menu-source"][data-pack="isles-two"]') })
      .locator('.touch-menu-row')
      .filter({ hasText: 'The Hollow Deep' })
      .click();
    await expect(chip).toContainText('Second map site · The Hollow Deep');
    await expect(page.getByTestId('marker-count')).not.toHaveText('');

    // Another game shown, then the title: the source shown last opens.
    await page.getByTestId('section-games').click();
    await expect(title.getByTestId('title-shown')).toHaveText('Shown: Second map site');
    await gameRow(page, 'isle-wiki').locator('.touch-game-main').click();
    // A game of pages opens on its Guides.
    await expect(page.getByTestId('section-guides')).toHaveAttribute('aria-current', /page|true/);
    await page.getByTestId('section-games').click();
    await expect(gameRow(page, 'isle-wiki')).toHaveAttribute('data-current', 'true');
    await expect(title).toHaveAttribute('data-current', 'false');
    const groupId = (await title.getAttribute('data-group'))!;
    await expect
      .poll(() => storedSetting(page, 'gameGroupsLast'))
      .toMatchObject({ [groupId]: 'isles-two' });
    await title.locator('.touch-game-main').click();
    await expect(title.getByTestId('title-shown')).toHaveText('Shown: Second map site');

    // Show separately again: two games, as before, and nothing lost; Undo is offered.
    await title.getByTestId('title-sources-toggle').click();
    await title.getByTestId('title-separate').click();
    await expect(page.getByTestId('title-row')).toHaveCount(0);
    await expect(gameRow(page, 'demo')).toHaveCount(1);
    await expect(gameRow(page, 'isles-two')).toHaveAttribute('data-current', 'true');
    await stored(page, {});
    await shot(page, '6-shown-separately-again');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByTestId('title-row')).toHaveCount(1);
    await stored(page, { 'The Sundered Isle': ['demo', 'isles-two'] });
    expect(errors.filter((e) => !e.includes('404'))).toEqual([]);
  });

  test('a wiki under the title shows its pages in Guides for every source', async ({ page }) => {
    const errors = collectErrors(page);
    await serveGames(page, [SECOND, WIKI]);
    await page.goto('./');
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');
    await showWithAnother(page, 'Isle Wiki');
    await page.getByTestId('title-save').click();
    await expect(page.getByTestId('title-row')).toHaveCount(1);
    // A third game joins the title from its sources.
    const title = page.getByTestId('title-row');
    await title.getByTestId('title-sources-toggle').click();
    await title.getByTestId('title-add').click();
    await title.getByTestId('title-choice').filter({ hasText: 'Atlas Demo World!' }).click();
    await title.getByTestId('title-save').click();
    await expect(title.getByTestId('title-sources')).toHaveText('2 map sources, 1 wiki or guide');
    await expect(title.getByTestId('title-sources')).toHaveAttribute(
      'title',
      'Sources: Atlas demo world, Isle Wiki, Second map site',
    );
    await stored(page, { 'Atlas demo world': ['demo', 'isle-wiki', 'isles-two'] });

    // Guides: the wiki's pages, a source of their own, said to come with the title.
    await page.getByTestId('section-guides').click();
    const sections = page.locator('.guides-side .guides-tree-section');
    await expect(sections).toHaveText([/Basics/, /The isle/, /Gear/]);
    // Every source of the title that has pages is listed, in the title's order.
    expect(await guideSources(page)).toEqual(['demo', 'isle-wiki', 'isles-two']);
    await expect(page.getByTestId('guides-from-game')).toHaveText([
      /^Isle Wiki\s*With this title$/,
      /^Second map site\s*With this title$/,
    ]);
    await shot(page, '4-guides-wiki-of-the-title');

    // The other source has them too: worked out when shown, never written.
    await page.getByTestId('section-map').click();
    await page.getByTestId('map-chip').click();
    await page
      .getByTestId('maps-menu')
      .locator('.touch-menu-row')
      .filter({ hasText: 'The Sundered Isle' })
      .last()
      .click();
    await expect(page.getByTestId('map-chip')).toContainText('Second map site');
    await page.getByTestId('section-guides').click();
    await expect(page.locator('.guides-side .guides-tree-section')).toHaveText([
      /Basics/,
      /The isle/,
      /Gear/,
    ]);
    // The same list, in the same order, whichever source of the title is shown.
    expect(await guideSources(page)).toEqual(['demo', 'isle-wiki', 'isles-two']);
    expect(await storedSetting(page, 'guideLinks:isles-two')).toBeUndefined();

    // Reading the wiki from the title's sources keeps the map source shown: the game does
    // not become the wiki, so the map, the lists and "Add to build" stay.
    await page.getByTestId('section-games').click();
    await title.getByTestId('title-sources-toggle').click();
    const wikiRow = title.locator('[data-testid="title-source"][data-pack="isle-wiki"]');
    await expect(wikiRow.getByTestId('title-source-type')).toHaveText('Wiki');
    await expect(wikiRow.getByTestId('title-source-open')).toHaveText('Read');
    await wikiRow.getByTestId('title-source-open').click();
    await expect(page.getByTestId('section-guides')).toHaveAttribute('aria-current', /page|true/);
    await expect(page.getByTestId('guides-source-chip')).toHaveAttribute(
      'data-source',
      'isle-wiki',
    );
    await expect(page.getByTestId('title-maps')).toHaveCount(0);
    await page.getByTestId('section-map').click();
    await expect(page.getByTestId('map-chip')).toContainText('Second map site');
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');

    // The wiki on its own, to edit its pages, is one row of the list: the maps of its title
    // are then a press away.
    await page.getByTestId('section-guides').click();
    await page.getByTestId('guides-source-chip').click();
    await page.getByTestId('guides-sources-menu').getByTestId('guides-source-alone').click();
    const maps = page.getByTestId('title-maps');
    await expect(maps).toContainText('Maps for Atlas demo world');
    await maps.getByTestId('title-maps-show').first().click();
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');

    // Taking the wiki out leaves the other two under the title, and Guides without its pages.
    await page.getByTestId('section-games').click();
    await title.getByTestId('title-sources-toggle').click();
    await title
      .locator('[data-testid="title-source"][data-pack="isle-wiki"]')
      .getByTestId('title-source-out')
      .click();
    await expect(title.getByTestId('title-sources')).toHaveText('2 map sources');
    await expect(title.getByTestId('title-sources')).toHaveAttribute(
      'title',
      'Sources: Atlas demo world, Second map site',
    );
    await expect(gameRow(page, 'isle-wiki')).toHaveCount(1);
    await stored(page, { 'Atlas demo world': ['demo', 'isles-two'] });
    await reloadShown(page);
    await page.getByTestId('section-guides').click();
    await expect(sections).toHaveText([/Basics/, /The isle/, /Gear/]);
    // The pages of the two map sources are still listed: each has pages of its own.
    expect(await guideSources(page)).toEqual(['demo', 'isles-two']);
    expect(errors.filter((e) => !e.includes('404'))).toEqual([]);
  });

  test('a page of the title’s wiki goes into a build of the open source, and is found', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await serveGames(page, [WIKI]);
    await page.goto('./');
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');
    await showWithAnother(page, 'Isle Wiki');
    await page.getByTestId('title-save').click();
    await stored(page, { 'Atlas demo world': ['demo', 'isle-wiki'] });

    await page.getByTestId('section-guides').click();
    await page.getByTestId('guides-source-chip').click();
    await page
      .getByTestId('guides-sources-menu')
      .locator('[data-testid="guides-source"][data-source="isle-wiki"]')
      .click();
    await openGuidesSection(page, 'Gear');
    await page.getByTestId('guides-page-link').filter({ hasText: 'Ember blade' }).click();
    const shown = page.getByTestId('guides-page');
    await expect(page.locator('.guides-crumbs')).toHaveText(/Isle Wiki\s*›\s*Gear/);
    await shown.getByTestId('add-to-build').click();
    const dialog = page.getByTestId('build-list-dialog');
    await dialog.getByTestId('build-list-name').fill('Wiki build');
    await dialog.getByTestId('build-list-done').click();
    await expect(page.getByTestId('toast')).toHaveText(/Added “Ember blade” to Wiki build\./);
    // The list is the open source's, its step linked to the wiki's page.
    await expect
      .poll(async () => {
        const text = (await storedSetting(page, 'ownLists:demo')) as string | undefined;
        const lists = text
          ? (JSON.parse(text) as { lists: { items: { note?: string }[] }[] }).lists
          : [];
        return lists[0]?.items.map((item) => item.note);
      })
      .toEqual(['[Ember blade](isle-wiki:guide:wiki-ember-blade)']);
    expect(await storedSetting(page, 'ownLists:isle-wiki')).toBeUndefined();

    // Found on the map from the wiki's page.
    await page.getByTestId('section-lists').click();
    await page.getByTestId('list-link').filter({ hasText: 'Wiki build' }).click();
    await page.getByTestId('list-find-on-map').click();
    const found = page.getByTestId('find-found').getByTestId('find-step');
    await expect(found).toContainText('Ember blade');
    await expect(found).toContainText('Named in its page');
    expect(errors.filter((e) => !e.includes('404'))).toEqual([]);
  });

  test('at phone size, the title is one row with its sources', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const errors = collectErrors(page);
    await serveGames(page, [SECOND], 'First map site');
    await page.goto('./');
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');
    await showWithAnother(page, 'Atlas Demo World!');
    await page.getByTestId('title-save').click();
    const title = page.getByTestId('title-row');
    await expect(title.getByTestId('title-sources')).toHaveText('2 map sources');
    await title.getByTestId('title-sources-toggle').click();
    await expect(title.getByTestId('title-panel')).toBeVisible();
    // Nothing wider than the screen.
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    // In the light theme, as a phone set to it would show it.
    await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Light' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await title.getByTestId('title-panel').scrollIntoViewIfNeeded();
    await shot(page, '8-phone-games-light');
    // The keyboard reaches the title's buttons in order.
    await title.getByTestId('title-separate').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('title-row')).toHaveCount(0);
    expect(errors.filter((e) => !e.includes('404'))).toEqual([]);
  });
});

test.describe('in the Library', () => {
  test('a title is one row, and opens its source', async ({ page }) => {
    const errors = collectErrors(page);
    await serveGames(page, [SECOND], 'First map site');
    await setUp(page);
    await page.getByTestId('section-library').click();
    const library = page.getByTestId('library');
    await library.locator('[data-testid="library-game"][data-pack="demo"]').click();
    const pane = page.getByTestId('library-game-pane');
    await pane.getByTestId('library-more').click();
    await page.getByTestId('library-more-menu').getByTestId('show-with-another').click();
    const form = pane.getByTestId('title-form');
    await expect(form.getByTestId('title-name')).toHaveValue('Atlas demo world');
    await form.getByTestId('title-save').click();

    const row = library.getByTestId('library-title');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Atlas demo world');
    await expect(row.getByTestId('title-sources')).toHaveText('2 map sources');
    await expect(row.getByTestId('title-sources')).toHaveAttribute(
      'title',
      'Sources: First map site, Second map site',
    );
    await expect(library.getByTestId('library-game')).toHaveCount(0);
    const card = pane.getByTestId('library-title-card');
    await expect(card).toContainText('One title: Atlas demo world');
    await shot(page, '2-title-row-in-library');

    // Its other source opens in the pane; showing it switches the game.
    await card
      .locator('[data-testid="title-source"][data-pack="isles-two"]')
      .getByTestId('title-source-open')
      .click();
    await expect(pane).toHaveAttribute('data-pack', 'isles-two');
    await pane.getByTestId('library-show').click();
    await expect(library).toBeHidden();
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');
    await expect(page.getByTestId('map-chip')).toContainText('Second map site');
    expect(realErrors(errors)).toEqual([]);
  });

  test('sources of one importer are told apart by their sites, in the heading and the card', async ({
    page,
    baseURL,
  }) => {
    const errors = collectErrors(page);
    await serveGames(page, FENMOOR);
    await setUp(page, DOWNLOADS_BUILD, {
      listed: FENMOOR.map((copy) => listedCopy(copy, baseURL ?? '')),
    });
    await openLibraryGame(page, 'fen-wiki');
    const pane = page.getByTestId('library-game-pane');
    // Where the game came from: its importer, and the site of its first page.
    await expect(pane.getByTestId('library-origin')).toHaveText(
      'Added with Example Wiki from wiki.fenmoor.example',
    );
    await libraryMore(page, 'show-with-another');
    await chooseOther(page, 'fen-map');
    const card = pane.getByTestId('library-title-card');
    for (const other of ['fen-pages', 'fen-old']) {
      await card.getByTestId('title-add').click();
      await chooseOther(page, other);
    }
    await stored(page, { Fenmoor: ['fen-wiki', 'fen-map', 'fen-pages', 'fen-old'] });

    // The title's row says what it holds; the names of its sources, on one line, on hover:
    // one importer's sources by their sites, the one left without a site by the plain name.
    const library = page.getByTestId('library');
    const line = library.getByTestId('library-title').getByTestId('title-sources');
    await expect(line).toHaveText('4 map sources');
    await expect(line).toHaveAttribute(
      'title',
      `Sources: Example Wiki (wiki.fenmoor.example), Demo map site, Example Wiki (${LONG_HOST}), Example Wiki`,
    );
    // In the card each source is on two lines: its name with its type, then the host of its
    // site, which tells sources of one name apart. The game's own title is not said again.
    await expect(card.getByTestId('title-source').locator('.title-source-name')).toHaveText([
      'Example WikiMap',
      'Demo map siteMap',
      'Example WikiMap',
      'Example WikiMap',
    ]);
    await expect(card.getByTestId('title-source-type')).toHaveText(['Map', 'Map', 'Map', 'Map']);
    await expect(card.getByTestId('title-source-detail')).toHaveText([
      'wiki.fenmoor.example · shown',
      'maps.fenmoor.example',
      LONG_HOST,
    ]);
    await expect(card.getByTestId('title-panel')).not.toContainText('Fenmoor ·');
    await expect(card).toContainText('This is the source Example Wiki (wiki.fenmoor.example).');
    // Buttons are named as the rows read.
    await expect(
      card.getByRole('button', { name: `Open Example Wiki (${LONG_HOST})` }),
    ).toBeVisible();

    // A game whose pack records no page says only its importer.
    await card
      .locator('[data-testid="title-source"][data-pack="fen-old"]')
      .getByTestId('title-source-open')
      .click();
    await expect(pane).toHaveAttribute('data-pack', 'fen-old');
    await expect(pane.getByTestId('library-origin')).toHaveText('Added with Example Wiki');
    await expect(card).toContainText('This is the source Example Wiki.');

    // At phone width, the long site wraps: nothing is wider than the window.
    await page.setViewportSize({ width: 390, height: 844 });
    await card
      .locator('[data-testid="title-source"][data-pack="fen-pages"]')
      .getByTestId('title-source-open')
      .click();
    await expect(pane.getByTestId('library-origin')).toHaveText(
      `Added with Example Wiki from ${LONG_HOST}`,
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    for (const text of await card.getByTestId('title-source-detail').all()) {
      expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    expect(realErrors(errors)).toEqual([]);
  });

  test('adding a game of the same title offers, once, to show them under one title', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await serveGames(page, [{ id: 'hills-before', title: 'Test hills' }]);
    await setUp(page);
    await paste(page, url('test-hills', 'high-pass'));
    await page.getByTestId('add-map-start').click();
    await expect(page.getByTestId('library-flow')).toHaveAttribute('data-phase', 'done');
    expect((await mock(page)).reports.map((r) => r.outcome)).toEqual(['added']);
    // The offer is under the result, in the steps of adding.
    const offer = page.getByTestId('library-flow').getByTestId('title-offer');
    if (!DOWNLOADS_BUILD) {
      // The viewer has no Importer: it never offers.
      await expect(offer).toHaveCount(0);
      expect(await storedSetting(page, 'gameGroups')).toBeUndefined();
      expect(realErrors(errors)).toEqual([]);
      return;
    }
    await expect(offer).toHaveAttribute('data-pack', 'test-hills');
    await expect(offer).toContainText('Test Hills has the same title as Test hills, already here');
    await expect(offer.getByTestId('title-offer-name')).toHaveValue('Test hills');
    await shot(page, '7-importer-offer');
    await offer.getByTestId('title-offer-accept').click();
    await expect(offer).toHaveCount(0);
    await stored(page, { 'Test hills': ['hills-before', 'test-hills'] });
    await page.getByTestId('add-map-done').click();
    await openLibrary(page);
    await expect(
      page.getByTestId('library').getByTestId('library-title').filter({ hasText: 'Test hills' }),
    ).toHaveCount(1);
    // Asked once: adding to it again does not ask again.
    expect(await storedSetting(page, 'gameGroupsAsked')).toEqual(
      expect.arrayContaining(['test-hills']),
    );
    expect(realErrors(errors)).toEqual([]);
  });
});

/** A made-up wiki read by the "Other wikis" importer of the contract's demo folder. */
const TARN: WikiSite = {
  headings: [{ title: 'Shore', pages: ['Stones'] }],
  pages: {
    Stones: {
      title: 'Stones',
      body: 'Flat stones skip.',
      licence: 'https://creativecommons.org/licenses/by-sa/3.0/',
    },
  },
};
const TARN_WIKI = 'https://wiki.tarn.example/wiki';
const TARN_PACK = 'wiki-tarn-example-wiki';

test.describe('a wiki under one title, in the Library', () => {
  test.skip(!DOWNLOADS_BUILD, 'Pages are fetched only in a build with downloads.');

  /** Reads the tarn's page by itself, after the question of how it is read. */
  async function readTarn(page: Page) {
    const flow = page.getByTestId('library-flow');
    // The question of how a site is read the first time, a default setting of adding.
    await putSetting(page, 'addingDefaults', { askFirst: true });
    await openAdd(page);
    await page.getByTestId('add-map-url').fill(`${TARN_WIKI}/Stones`);
    await page.getByTestId('add-map-url').press('Enter');
    await expect(flow).toHaveAttribute('data-phase', 'how');
    await flow.getByTestId('add-how-go').click();
    await expect(flow).toHaveAttribute('data-phase', 'done', { timeout: 30_000 });
    await flow.getByTestId('library-flow-close').click();
  }

  /** Shows the tarn's wiki with Test Valley under the title Valley. */
  async function underOneTitle(page: Page) {
    await openLibraryGame(page, TARN_PACK);
    await libraryMore(page, 'show-with-another');
    const form = page.getByTestId('title-form');
    await form.getByTestId('title-choice').filter({ hasText: 'Test Valley' }).click();
    await form.getByTestId('title-name').fill('Valley');
    await form.getByTestId('title-save').click();
    await stored(page, { Valley: [TARN_PACK, 'test-valley'] });
  }

  test('deleting the wiki leaves the maps of the title; started again, it returns under the title', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await setUp(page, true, { others: { 'wiki.tarn.example': TARN } });
    await paste(page, url('test-valley', 'east-field'));
    await page.getByTestId('add-map-start').click();
    const flow = page.getByTestId('library-flow');
    await expect(flow).toHaveAttribute('data-phase', 'done');
    await readTarn(page);
    await underOneTitle(page);

    // Delete this wiki: only it goes, and the title's other source stays.
    const pane = page.getByTestId('library-game-pane');
    await expect(pane).toHaveAttribute('data-pack', TARN_PACK);
    await pane.getByTestId('library-more').click();
    const row = page.getByTestId('library-more-menu').getByTestId('delete-pack');
    await expect(row).toContainText('Delete this wiki');
    await expect(row).toContainText('The other sources of its title stay.');
    await row.click();
    const confirm = pane.getByTestId('delete-pack-confirm');
    await expect(confirm.getByTestId('delete-pack-title')).toHaveText(
      'Only this wiki is deleted. It leaves the title Valley. The other sources stay under it.',
    );
    await shot(page, '8-delete-wiki-of-title');
    await confirm.getByTestId('confirm-delete-pack').click();
    const library = page.getByTestId('library');
    await expect(library.locator(`[data-pack="${TARN_PACK}"]`)).toHaveCount(0);
    await expect(
      library.locator('[data-testid="library-game"][data-pack="test-valley"]'),
    ).toHaveCount(1);
    await stored(page, {});
    expect((await mock(page)).events.filter((e) => e.what === 'delete').map((e) => e.url)).toEqual([
      TARN_PACK,
    ]);

    // Added again: asked how first; then under one title again, and started again from there.
    await readTarn(page);
    await underOneTitle(page);
    await pane.getByTestId('library-more').click();
    await page.getByTestId('library-more-menu').getByTestId('restart-wiki').click();
    const restart = pane.getByTestId('restart-wiki-confirm');
    await expect(restart.getByTestId('restart-wiki-kept')).toHaveText(
      'Your own pages, notes, lists and found marks for this wiki are kept. It stays under the title Valley while it is away, so it shows there again once its pages are read again. The other sources of the title stay.',
    );
    await restart.getByTestId('confirm-restart-wiki').click();
    await expect(flow).toHaveAttribute('data-phase', 'how');
    // Its place under the title is kept while it is away.
    await stored(page, { Valley: [TARN_PACK, 'test-valley'] });
    await flow.getByTestId('add-how-go').click();
    await expect(flow).toHaveAttribute('data-phase', 'choose', { timeout: 30_000 });
    await page
      .getByTestId('add-map-choose-page')
      .filter({ hasText: 'Stones' })
      .getByRole('checkbox')
      .check();
    await page.getByTestId('add-map-choose-confirm').click();
    await expect(flow).toHaveAttribute('data-run', 'finished', { timeout: 30_000 });
    // The steps of adding are a screen of the Import workspace: the Library is one switch away.
    await openLibrary(page);
    const title = library.getByTestId('library-title');
    await expect(title).toHaveCount(1);
    await expect(title).toContainText('Valley');
    await expect(
      library.locator(`[data-testid="library-game"][data-pack="${TARN_PACK}"]`),
    ).toHaveCount(0);
    expect(realErrors(errors)).toEqual([]);
  });
});
