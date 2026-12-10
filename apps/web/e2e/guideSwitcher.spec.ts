import type { Page, Route } from '@playwright/test';
import {
  collectErrors,
  openGuidesSection,
  putSetting,
  reloadSaved,
  storedSetting,
} from './helpers';
import { expect, test } from './layout';
import { back } from './touch';

/**
 * "Wikis and guides for <game>": the one list of a game's wikis and guides,
 * and the one way to switch between them. From a game's home page (the
 * chips, "Read: <site>" and its arrow), from the chip at the top of Guides
 * and from a title's cover in the Library; under the control pressed in a
 * wide window, a sheet from the foot of the screen on a phone. The choice
 * is remembered for the title, whichever of its sources is shown, and
 * switching never changes the map shown.
 *
 * Every game here is the made-up demo world, copied under other ids: two
 * wikis, a guide read in order and a second map source, all under one
 * title with the demo world. Their sites are made-up hosts.
 */

test.use({ layout: 'standard' });

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

interface Copy {
  id: string;
  /** The title of the importer that made it: its site's name. */
  importer: string;
  /** The web page its manifest records it was made from. */
  from: string;
  /** A game of pages: the demo's wiki pages only, without its maps. */
  wiki?: boolean;
  /** Its pages are a guide, read in order. */
  inOrder?: boolean;
  /** Its own title, when it is another game than the demo world. */
  title?: string;
}

const TITLE = 'Atlas demo world';
const GROUP = 'title-isle';

const COPIES: Copy[] = [
  {
    id: 'wiki-a',
    importer: 'Example Wiki',
    from: 'https://wiki.example.org/wiki/Main',
    wiki: true,
  },
  {
    id: 'wiki-b',
    importer: 'Other wikis',
    from: 'https://isle.otherwiki.example/Main',
    wiki: true,
  },
  {
    id: 'guide-c',
    importer: 'Example Wiki',
    from: 'https://guides.example.net/isle/walkthrough',
    wiki: true,
    inOrder: true,
  },
  { id: 'map-two', importer: 'Second map site', from: 'https://maps.second.example/isle' },
];

const MEMBERS = ['demo', ...COPIES.map((copy) => copy.id)];

const importedBy = (title: string, from: string) => ({
  importer: { id: title.toLowerCase().replaceAll(' ', '-'), title },
  pages: [{ url: from, importedAt: '2026-01-05T10:00:00.000Z' }],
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
        title: copy.title ?? TITLE,
        idMigrations: {},
        ...(copy.inOrder ? { pagesInOrder: true } : {}),
        source: importedBy(copy.importer, copy.from),
      },
    });
  }
  if (copy.wiki && name === 'guides.json') {
    const all = value as { id: string }[];
    return route.fulfill({ json: all.filter((g) => g.id.startsWith(`${copy.id}:guide:wiki-`)) });
  }
  return route.fulfill({ json: value });
}

/** Another game of the Library, under no title: the demo world's files under ids and a name of its own. */
const OTHER_GAME = {
  id: 'lantern-deep',
  title: 'Lantern Deep',
  importer: 'Lantern maps',
  from: 'https://maps.lantern.example/deep',
} satisfies Copy;

/**
 * The demo world and its copies, all under one title; the app opens on the
 * demo's map. With `another`, the Library has one more game, under no title.
 */
async function start(page: Page, another = false): Promise<void> {
  await page.route('**/packs/index.json', (route) =>
    route.fulfill({
      json: {
        packs: [
          { id: 'demo', url: 'packs/demo/', title: TITLE },
          ...COPIES.map((copy) => ({ id: copy.id, url: `packs/${copy.id}/`, title: TITLE })),
          ...(another
            ? [{ id: OTHER_GAME.id, url: `packs/${OTHER_GAME.id}/`, title: OTHER_GAME.title }]
            : []),
        ],
      },
    }),
  );
  await page.route('**/packs/demo/manifest.json', async (route) => {
    const response = await route.fetch();
    const manifest = (await response.json()) as Record<string, unknown>;
    await route.fulfill({
      json: {
        ...manifest,
        source: importedBy('Demo map site', 'https://maps.example.com/demo-maps/isle'),
      },
    });
  });
  for (const copy of another ? [...COPIES, OTHER_GAME] : COPIES) {
    await page.route(`**/packs/${copy.id}/**`, (route) => serveCopy(route, copy));
  }
  await page.goto('./');
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');
  await putSetting(
    page,
    'gameGroups',
    JSON.stringify({
      format: 'atlas-game-groups',
      version: 1,
      updatedAt: '2026-12-01T10:00:00.000Z',
      groups: [{ id: GROUP, title: TITLE, members: MEMBERS.map((gameId) => ({ gameId })) }],
    }),
  );
  await page.reload();
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');
}

/** Gives the demo world eighteen more maps, stand-ins of its second (`demo:map:deep`). */
async function manyMaps(page: Page): Promise<void> {
  await page.route('**/packs/demo/maps.json', async (route) => {
    const response = await route.fetch();
    const maps = (await response.json()) as { id: string; name: string }[];
    const more = Array.from({ length: 18 }, (_, i) => ({
      ...maps[1]!,
      id: `demo:map:extra-${i + 1}`,
      name: `Stand-in map ${i + 4}`,
    }));
    await route.fulfill({ json: [...maps, ...more] });
  });
  await page.route('**/packs/demo/layers.json', async (route) => {
    const response = await route.fetch();
    const layers = (await response.json()) as { id: string; mapId: string }[];
    const deep = layers.filter((layer) => layer.mapId === 'demo:map:deep');
    const more = Array.from({ length: 18 }, (_, i) =>
      deep.map((layer) => ({
        ...layer,
        id: `${layer.id}-x${i + 1}`,
        mapId: `demo:map:extra-${i + 1}`,
      })),
    ).flat();
    await route.fulfill({ json: [...layers, ...more] });
  });
}

async function openHome(page: Page): Promise<void> {
  await page.keyboard.press('Control+k');
  await page.getByTestId('game-switcher-home').click();
  await expect(page.getByTestId('game-home')).toBeVisible();
}

const menu = (page: Page) => page.getByTestId('guides-sources-menu');
const chip = (page: Page) => page.getByTestId('guides-source-chip');
const row = (page: Page, source: string) =>
  menu(page).locator(`[data-testid="guides-source"][data-source="${source}"]`);

/** The names, hosts and types the list shows, in the title's order. */
async function expectTheList(page: Page): Promise<void> {
  await expect(menu(page).getByTestId('guides-sources-title')).toHaveText(
    `Wikis and guides for ${TITLE}`,
  );
  const rows = menu(page).getByTestId('guides-source');
  await expect(rows).toHaveCount(5);
  // The site's name, never the game's own title; two of one name told apart by their hosts.
  await expect(rows.locator('.source-row-name-text')).toHaveText([
    'Demo map site',
    'Example Wiki',
    'Other wikis',
    'Example Wiki',
    'Second map site',
  ]);
  await expect(menu(page).getByTestId('guides-source-site')).toHaveText([
    'maps.example.com',
    'wiki.example.org',
    'isle.otherwiki.example',
    'guides.example.net',
    'maps.second.example',
  ]);
  await expect(menu(page).getByTestId('guides-source-type')).toHaveText([
    'Wiki',
    'Wiki',
    'Wiki',
    'Guide',
    'Wiki',
  ]);
  await expect(rows.first().getByTestId('guides-source-facts')).toHaveText(/^\d+ pages$/);
}

test.describe('in a wide window', () => {
  test('a game’s home page counts its wikis and guides, reads the one remembered and switches to another', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await start(page);
    await openHome(page);
    const home = page.getByTestId('game-home');

    // What the game holds, with counts; a chip leads to its card.
    await expect(home.getByTestId('game-home-chip')).toHaveText([
      'Maps 3',
      'Wikis 4',
      'Guides 1',
      /^Lists \d+$/,
    ]);
    // The card of wikis and guides stands above the maps.
    const cards = home.locator('.game-home-card h2');
    await expect(cards.first()).toHaveText(`Wikis and guides for ${TITLE}`);
    await home.getByTestId('game-home-chip').filter({ hasText: 'Wikis 4' }).click();
    await expect(home.getByTestId('game-home-source').first()).toBeFocused();
    await expect(home.getByTestId('game-home-source')).toHaveCount(5);

    // "Read" names the wiki it opens by its site: the first, with none remembered or read.
    const read = home.getByTestId('game-home-read');
    await expect(read).toHaveText('Read: Demo map site');
    await expect(read).toHaveAttribute('data-source', 'demo');

    // Its arrow opens the list under the button; the keys move in it, Escape gives the focus back.
    const arrow = home.getByTestId('game-home-sources-open');
    await arrow.click();
    await expect(arrow).toHaveAttribute('aria-expanded', 'true');
    await expectTheList(page);
    await expect(menu(page)).not.toHaveClass(/touch-sheet/);
    const under = await home.getByTestId('game-home-read-group').boundingBox();
    const list = await menu(page).boundingBox();
    expect(list?.y ?? 0).toBeGreaterThanOrEqual((under?.y ?? 0) + (under?.height ?? 0));
    await expect(row(page, 'demo')).toHaveAttribute('aria-current', 'true');
    await expect(row(page, 'demo')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'wiki-a')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(row(page, 'demo')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    await expect(arrow).toBeFocused();
    await expect(arrow).toHaveAttribute('aria-expanded', 'false');

    // Another wiki, by the keys: Guides shows it, and the map shown stays as it was.
    await arrow.click();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'wiki-b')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(menu(page)).toHaveCount(0);
    await expect(page.getByTestId('guides-screen')).toBeVisible();
    await expect(chip(page)).toHaveAttribute('data-source', 'wiki-b');
    await expect(chip(page)).toContainText('Other wikis');
    await expect(chip(page).getByTestId('guides-source-chip-host')).toHaveText(
      'isle.otherwiki.example',
    );
    await expect(page.getByTestId('guides-home')).toHaveAttribute('data-source', 'wiki-b');
    // Remembered for the title, not for the source shown.
    await expect.poll(() => storedSetting(page, `guidesSource:${GROUP}`)).toBe('wiki-b');
    expect(await storedSetting(page, 'guidesSource:demo')).toBeUndefined();
    await page.getByTestId('section-map').click();
    await expect(page.getByTestId('map-chip')).toContainText('The Sundered Isle');
    await expect(page.getByTestId('map-chip')).toContainText('Demo map site');
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');

    // A page read in it: the home page says so, and "Read" opens there.
    await page.getByTestId('section-guides').click();
    await openGuidesSection(page, 'Gear');
    await page.getByTestId('guides-page-link').filter({ hasText: 'Ember blade' }).click();
    await expect(page.getByTestId('guides-page')).toHaveAttribute(
      'data-guide',
      'wiki-b:guide:wiki-ember-blade',
    );
    await openHome(page);
    await expect(read).toHaveText('Read: Other wikis');
    await expect(read).toHaveAttribute('data-source', 'wiki-b');
    const chosen = home.locator('[data-testid="game-home-source"][data-source="wiki-b"]');
    await expect(chosen).toHaveAttribute('aria-current', 'true');
    await expect(chosen.getByTestId('guides-source-facts')).toContainText(
      'You last read: Ember blade',
    );
    await expect(chosen).toContainText('Carry on');
    await read.click();
    await expect(page.getByTestId('guides-page')).toHaveAttribute(
      'data-guide',
      'wiki-b:guide:wiki-ember-blade',
    );

    // The other map source of the title: the same list, the same wiki remembered.
    await page.keyboard.press('Control+k');
    await page
      .getByTestId('game-switcher')
      .locator('[data-testid="game-switcher-map"][data-pack="map-two"]')
      .first()
      .click();
    await expect(page.getByTestId('map-chip')).toContainText('Second map site');
    await page.getByTestId('section-guides').click();
    await expect(chip(page)).toHaveAttribute('data-source', 'wiki-b');
    await chip(page).click();
    await expectTheList(page);
    await expect(row(page, 'wiki-b')).toHaveAttribute('aria-current', 'true');
    await page.keyboard.press('Escape');

    // And after a restart.
    await reloadSaved(page);
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');
    await page.getByTestId('section-guides').click();
    await expect(chip(page)).toHaveAttribute('data-source', 'wiki-b');
    expect(errors.filter((e) => !e.includes('404'))).toEqual([]);
  });

  test('a game with many maps shows two rows of them, under its wikis and guides, until All maps is pressed', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await manyMaps(page);
    await start(page);
    await openHome(page);
    const home = page.getByTestId('game-home');
    await expect(home.getByTestId('game-home-chip').first()).toHaveText('Maps 21');
    const cards = home.getByTestId('game-home-map-card');
    const all = home.getByTestId('game-home-all-maps');
    await expect(all).toHaveText('All 21 maps');
    await expect(all).toHaveAttribute('aria-expanded', 'false');
    // Whole rows, two of them, the map shown last among them.
    const rows = () =>
      cards.evaluateAll(
        (list) => new Set(list.map((card) => card.getBoundingClientRect().top)).size,
      );
    expect(await rows()).toBe(2);
    expect(await cards.count()).toBeLessThan(21);
    await expect(cards.first()).toHaveAttribute('aria-current', 'true');
    // The wikis and guides stand above the maps, in view without scrolling past them.
    const sources = await home.locator('#game-home-sources').boundingBox();
    const maps = await home.locator('#game-home-maps').boundingBox();
    expect(sources?.y ?? 0).toBeLessThan(maps?.y ?? 0);
    await all.click();
    await expect(cards).toHaveCount(21);
    await expect(all).toHaveText('Fewer maps');
    await all.click();
    expect(await rows()).toBe(2);
    expect(errors.filter((e) => !e.includes('404'))).toEqual([]);
  });

  test('a title’s cover in the Library lists its wikis and guides, two presses from one', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await start(page);
    await page.getByTestId('section-games').click();
    const library = page.getByTestId('games-screen');
    const covers = library.getByTestId('games-view-covers');
    if (await covers.isVisible()) await covers.click();
    // What the title holds, in its line.
    await expect(library.getByTestId('game-cover-line').first()).toHaveText(
      '2 map sources, 3 wikis and guides',
    );
    await library.getByTestId('title-guides').first().click();
    await expectTheList(page);
    await row(page, 'guide-c').click();
    await expect(page.getByTestId('guides-screen')).toBeVisible();
    await expect(chip(page)).toHaveAttribute('data-source', 'guide-c');
    await expect(chip(page).getByTestId('guides-source-type')).toHaveText('Guide');
    // The game did not become the guide: its map is a press away.
    await page.getByTestId('section-map').click();
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');
    expect(errors.filter((e) => !e.includes('404'))).toEqual([]);
  });
});

test.describe('a title that is not the game shown', () => {
  test('lists its wikis and guides from its cover, and reads one with the title’s map', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await start(page, true);
    // Another game is shown.
    await page.keyboard.press('Control+k');
    await page
      .getByTestId('game-switcher')
      .locator(`[data-testid="game-switcher-game"][data-pack="${OTHER_GAME.id}"]`)
      .click();
    await expect(page.getByTestId('game-chip')).toContainText(OTHER_GAME.title);
    // The switcher of games counts the title as one game, never its sources as other games.
    await page.keyboard.press('Control+k');
    const games = page.getByTestId('game-switcher').getByTestId('game-switcher-game');
    await expect(games).toHaveCount(1);
    await expect(games).toContainText(TITLE);
    await expect(games).toContainText('wikis and guides');
    await page.keyboard.press('Escape');

    await page.getByTestId('section-games').click();
    const library = page.getByTestId('games-screen');
    const covers = library.getByTestId('games-view-covers');
    if (await covers.isVisible()) await covers.click();
    await library.locator(`[data-testid="title-guides"][data-group="${GROUP}"]`).click();
    // From the files of its games alone: no game is shown for it.
    await expect(menu(page).getByTestId('guides-sources-title')).toHaveText(
      `Wikis and guides for ${TITLE}`,
    );
    await expect(
      menu(page).getByTestId('guides-source').locator('.source-row-name-text'),
    ).toHaveText([
      'Demo map site',
      'Example Wiki',
      'Other wikis',
      'Example Wiki',
      'Second map site',
    ]);
    await expect(menu(page).getByTestId('guides-source-type')).toHaveText([
      'Wiki',
      'Wiki',
      'Wiki',
      'Guide',
      'Wiki',
    ]);
    await expect(page.getByTestId('game-chip')).toContainText(OTHER_GAME.title);

    // One press: the title's map source is shown, with Guides on the wiki chosen.
    await row(page, 'wiki-b').click();
    await expect(page.getByTestId('guides-screen')).toBeVisible();
    await expect(chip(page)).toHaveAttribute('data-source', 'wiki-b');
    await expect(page.getByTestId('guides-home')).toHaveAttribute('data-source', 'wiki-b');
    await page.getByTestId('section-map').click();
    await expect(page.getByTestId('map-chip')).toContainText('Demo map site');
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');
    expect(errors.filter((e) => !e.includes('404'))).toEqual([]);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the list is a sheet from the foot of the screen, as wide as the screen', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await start(page);
    await page.getByTestId('section-guides').click();
    // The chip names the wiki shown on two lines, its host whole.
    await expect(chip(page)).toContainText('Demo map site');
    await expect(chip(page).getByTestId('guides-source-chip-host')).toHaveText('maps.example.com');
    await chip(page).click();
    await expectTheList(page);
    await expect(menu(page)).toHaveClass(/touch-sheet/);
    const sheet = await menu(page).boundingBox();
    expect(sheet?.width ?? 0).toBeGreaterThanOrEqual(388);
    expect(Math.round((sheet?.y ?? 0) + (sheet?.height ?? 0))).toBeGreaterThanOrEqual(842);
    // Every name and host is whole: nothing is cut off, nothing goes sideways.
    for (const words of await menu(page).locator('.source-row-name-text, .source-row-host').all()) {
      expect(await words.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    // Back closes it.
    expect(await back(page)).toBe(true);
    await expect(menu(page)).toHaveCount(0);

    // A row is a press: the guide is shown, and the chip says so.
    await chip(page).click();
    await row(page, 'guide-c').click();
    await expect(menu(page)).toHaveCount(0);
    await expect(chip(page)).toHaveAttribute('data-source', 'guide-c');
    await expect(chip(page).getByTestId('guides-source-type')).toHaveText('Guide');
    await expect(chip(page).getByTestId('guides-source-chip-host')).toHaveText(
      'guides.example.net',
    );

    // From the game's home page: the same sheet, from the arrow beside "Read".
    await openHome(page);
    const home = page.getByTestId('game-home');
    await expect(home.getByTestId('game-home-read')).toHaveText('Read: Example Wiki');
    await home.getByTestId('game-home-sources-open').click();
    await expect(menu(page)).toHaveClass(/touch-sheet/);
    await expect(row(page, 'guide-c')).toHaveAttribute('aria-current', 'true');
    await row(page, 'wiki-a').click();
    await expect(page.getByTestId('guides-screen')).toBeVisible();
    await expect(chip(page)).toHaveAttribute('data-source', 'wiki-a');
    expect(errors.filter((e) => !e.includes('404'))).toEqual([]);
  });
});
