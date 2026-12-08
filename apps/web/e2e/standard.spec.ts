import type { Page } from '@playwright/test';
import {
  collectErrors,
  demoLocations,
  mapStatus,
  openMap,
  reloadSaved,
  type PackLocation,
} from './helpers';
import { expect, test } from './layout';
import { choosePlace, expectFound, mapSettled, screenPoint } from './touch';

/**
 * The layout on a computer, in the desktop app and a browser: made for a
 * mouse and keyboard. (On a touch screen and in the Android app it is made
 * for fingers: see touch.spec.ts and android.spec.ts.)
 */

// The setting decides, as for a person who has never asked for a layout.
test.use({ layout: null });

const root = (page: Page) => page.locator('.touch');

async function surfacePlace(page: Page, kind = 'demo:cat:waystone'): Promise<PackLocation> {
  const places = await demoLocations(page.request);
  return places.find((l) => l.mapId === 'demo:map:world' && l.categoryId === kind)!;
}

/** Opens a place from search and closes it again, so the map is left on it. */
async function goToPlace(page: Page, place: PackLocation): Promise<{ x: number; y: number }> {
  await choosePlace(page, place.name);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('place-sheet')).toHaveCount(0);
  await mapSettled(page);
  return screenPoint(page, place);
}

test('opens made for a mouse; the address can ask for fingers, and an earlier layout’s name still opens the app', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openMap(page);
  await expect(root(page)).toHaveAttribute('data-input', 'mouse');
  await expect(root(page)).toHaveAttribute('data-arrangement', 'wide');
  // One layout: the Library's settings offer the theme and the controls, and no layout.
  await page.getByTestId('section-games').click();
  await expect(page.getByTestId('games-screen')).toBeVisible();
  await expect(page.getByTestId('layout-setting')).toHaveCount(0);

  // ?ui=touch is the Android app's interface, made for fingers, for the rest of the session.
  await openMap(page, './?ui=touch');
  await expect(root(page)).toHaveAttribute('data-input', 'touch');
  await openMap(page, './');
  await expect(root(page)).toHaveAttribute('data-input', 'touch');
  await openMap(page, './?ui=standard');
  await expect(root(page)).toHaveAttribute('data-input', 'mouse');
  // An address kept from when there was a second layout shows the app as ?ui=standard does.
  for (const name of ['classic', 'desktop']) {
    await openMap(page, `./?ui=${name}`);
    await expect(root(page)).toHaveAttribute('data-input', 'mouse');
    await expect(root(page)).toHaveAttribute('data-arrangement', 'wide');
  }
  expect(errors).toEqual([]);
});

/** A tiny second pack, served by the test, whose tiles were never downloaded. */
function tinyPack(): Record<string, unknown> {
  const id = (kind: string, local: string) => `tiny:${kind}:${local}`;
  return {
    'manifest.json': {
      schemaVersion: 1,
      gameId: 'tiny',
      title: 'Tiny test pack',
      packVersion: '1.0.0',
      gamePatch: '1',
      attribution: [],
      idMigrations: {},
    },
    'maps.json': [{ id: id('map', 'm'), name: 'Small map', width: 512, height: 512 }],
    'layers.json': [
      {
        id: id('layer', 'l'),
        mapId: id('map', 'm'),
        name: 'Ground',
        tiles: { type: 'xyz', url: 'tiles/{z}/{x}/{y}.webp' },
        minZoom: 0,
        maxZoom: 1,
        tileSize: 256,
      },
    ],
    'categoryGroups.json': [{ id: id('catgroup', 'g'), name: 'Things', order: 0 }],
    'categories.json': [
      {
        id: id('cat', 'c'),
        groupId: id('catgroup', 'g'),
        name: 'Thing',
        icon: 'crown',
        color: '#c080ff',
        trackable: true,
        defaultVisible: true,
      },
    ],
    'locations.json': Array.from({ length: 12 }, (_, i) => ({
      id: id('loc', String(i + 1)),
      mapId: id('map', 'm'),
      layerId: id('layer', 'l'),
      x: 40 + (i % 4) * 120,
      y: 60 + Math.floor(i / 4) * 150,
      categoryId: id('cat', 'c'),
      regionId: null,
      name: `Tiny thing ${i + 1}`,
      entityIds: [],
      guideId: null,
      since: '1.0.0',
    })),
    // Optional files are present but empty, so the only 404 is the tile probe.
    ...Object.fromEntries(
      [
        'regions',
        'entities',
        'checklists',
        'checklistItems',
        'guides',
        'links',
        'presets',
        'routes',
      ].map((name) => [`${name}.json`, []]),
    ),
  };
}

test('another game with no map images opens from the switcher; each game keeps its own found marks, also after a reload', async ({
  page,
}) => {
  const errors = collectErrors(page);
  const files = tinyPack();
  await page.route('**/packs/index.json', (route) =>
    route.fulfill({
      json: {
        packs: [
          { id: 'demo', url: 'packs/demo/', title: 'Atlas demo world' },
          { id: 'tiny', url: 'packs/tiny/', title: 'Tiny test pack' },
        ],
      },
    }),
  );
  await page.route('**/packs/tiny/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/packs/tiny/')[1] ?? '';
    const body = files[name];
    return body === undefined
      ? route.fulfill({ status: 404, body: 'not found' })
      : route.fulfill({ json: body });
  });
  /** Goes to a game by its name, with Ctrl K. */
  const goTo = async (name: string) => {
    await page.keyboard.press('Control+k');
    await page.getByTestId('game-switcher-field').fill(name);
    await page
      .locator('[data-testid="game-switcher-result"][data-kind="game"]')
      .filter({ hasText: name })
      .first()
      .click();
    await expect(page.getByTestId('game-switcher')).toBeHidden();
  };

  await openMap(page);
  await goTo('Tiny test pack');
  await expect(page.getByTestId('marker-count')).toHaveText('12');
  await expect(page.getByTestId('tile-notice')).toBeVisible();
  await expect(page.locator('.atlas-tiles')).toHaveCount(0);
  await expect(page.locator('.atlas-marker-canvas')).not.toHaveAttribute('data-drawn-markers', '0');
  await choosePlace(page, 'Tiny thing 3');
  await page.keyboard.press('f');
  await expectFound(page, 1);
  await page.keyboard.press('Escape');

  // Each game has its own progress.
  await goTo('Atlas demo world');
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');
  await expectFound(page, 0);
  // A filter of this game, to find again after the reload.
  await page.locator('.touch-panel').getByTestId('hide-all-kinds').click();
  await expect(page.getByTestId('marker-count')).toHaveText('0');
  await goTo('Tiny test pack');
  await expectFound(page, 1);

  // A reload opens the game shown last, with its found mark; the other game kept its filters.
  await reloadSaved(page);
  await expect(page.getByTestId('marker-count')).toHaveText('12');
  await expectFound(page, 1);
  await goTo('Atlas demo world');
  await expect(page.getByTestId('marker-count')).toHaveText('0');

  // Only the probe for the missing map images may show up, as a failed resource load.
  expect(errors.filter((e) => !/Failed to load resource.*404/.test(e))).toEqual([]);
});

test('a place shows its name on hover; a right click marks it found, with Undo', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openMap(page);
  const place = await surfacePlace(page);
  const point = await goToPlace(page, place);

  await page.mouse.move(point.x, point.y);
  await expect(page.locator('.marker-tooltip')).toHaveText(place.name);
  await page.mouse.move(point.x + 200, point.y + 120);
  await expect(page.locator('.marker-tooltip')).toHaveCount(0);

  // A right click marks it at once, as holding it does on a touch screen.
  await page.mouse.click(point.x, point.y, { button: 'right' });
  await expectFound(page, 1);
  const toast = page.getByTestId('toast');
  await expect(toast).toContainText('Marked found');
  await expect(page.getByTestId('place-sheet')).toHaveCount(0);
  await expect(toast.getByTestId('toast-undo')).toHaveAttribute('title', 'Undo (Z)');
  await toast.getByTestId('toast-undo').click();
  await expectFound(page, 0);
  // Again marks it found, and again takes it back.
  await page.mouse.click(point.x, point.y, { button: 'right' });
  await expectFound(page, 1);
  await page.mouse.click(point.x, point.y, { button: 'right' });
  await expectFound(page, 0);
  await expect(toast).toContainText('Marked not found');

  // A click shows the place.
  await page.mouse.click(point.x, point.y);
  await expect(page.getByTestId('selected-name')).toHaveText(place.name);
  expect(errors).toEqual([]);
});

test('zooms with the wheel and with the zoom buttons', async ({ page }) => {
  const errors = collectErrors(page);
  await openMap(page, './#@4096,4096,2');
  const zoomIn = page.locator('.leaflet-control-zoom-in');
  await expect(zoomIn).toBeVisible();
  // Clear of the map's own controls at the top.
  const top = (await page.locator('.touch-map-top').boundingBox())!;
  const buttons = (await page.locator('.leaflet-control-zoom').boundingBox())!;
  expect(buttons.y).toBeGreaterThanOrEqual(top.y + top.height);

  const start = (await mapStatus(page)).zoom;
  await zoomIn.click();
  await expect.poll(async () => (await mapStatus(page)).zoom).toBeGreaterThan(start);
  await mapSettled(page);
  const afterButton = (await mapStatus(page)).zoom;
  await page.locator('.leaflet-control-zoom-out').click();
  await expect.poll(async () => (await mapStatus(page)).zoom).toBeLessThan(afterButton);
  await mapSettled(page);

  const box = (await page.getByTestId('map').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const beforeWheel = (await mapStatus(page)).zoom;
  await page.mouse.wheel(0, -400);
  await expect.poll(async () => (await mapStatus(page)).zoom).toBeGreaterThan(beforeWheel);
  expect(errors).toEqual([]);
});

test('the keys work and are shown, and Esc closes what is on top', async ({ page }) => {
  const errors = collectErrors(page);
  await openMap(page);
  const input = page.getByTestId('search-input');
  await expect(input).toHaveAttribute('placeholder', /\( \/ \)$/);

  // `/` goes to search, Esc empties it and then closes it.
  await page.keyboard.press('/');
  await expect(input).toBeFocused();
  await input.fill('Waystone');
  await expect(page.getByTestId('search-result').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(input).toHaveValue('');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('filters-panel')).toBeVisible();
  await input.blur();

  // N: the nearest place not yet found, with its keys on the card.
  await page.keyboard.press('n');
  const card = page.getByTestId('place-sheet');
  await expect(card).toBeVisible();
  await expect(card.getByTestId('mark-found').locator('kbd')).toHaveText('F');
  await expect(card.getByTestId('next-nearest').locator('kbd')).toHaveText('N');
  await expect(page.getByTestId('nearest-unfound').locator('kbd')).toHaveText('N');

  // F marks it, Z undoes.
  await page.keyboard.press('f');
  await expectFound(page, 1);
  await expect(card.getByTestId('mark-found')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('z');
  await expectFound(page, 0);
  await page.keyboard.press('Control+z');
  await expectFound(page, 0);

  // C: the lists, and back.
  await expect(page.getByTestId('section-lists')).toHaveAttribute('title', 'Lists (C)');
  await page.keyboard.press('c');
  await expect(root(page)).toHaveAttribute('data-section', 'lists');
  await page.keyboard.press('c');
  await expect(root(page)).toHaveAttribute('data-section', 'map');

  // Esc: the list of maps, then the place, one at a time.
  await page.getByTestId('map-chip').click();
  await expect(page.getByTestId('maps-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('maps-menu')).toHaveCount(0);
  await expect(card).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  // A list page, then the section.
  await page.keyboard.press('c');
  await page.getByTestId('list-link').filter({ hasText: 'Waystones' }).click();
  await expect(page.getByTestId('checklist-screen')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('checklist-screen')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(root(page)).toHaveAttribute('data-section', 'map');

  // ?: the list of keys, from the key or the rail; Esc closes it.
  await page.keyboard.press('?');
  const keys = page.getByTestId('keys-dialog');
  await expect(keys).toBeVisible();
  // Each context with its keys (and its controller buttons, see controller.spec.ts).
  await expect(keys.locator('kbd')).toHaveText([
    ...['W', 'A', 'S', 'D', '-', '+', 'Enter', 'F', 'N', '0', 'L'],
    ...[',', '.', 'Page Down', 'Page Up', 'V'],
    ...['[', ']', 'H', 'B'],
    ...['N', 'F'],
    ...['\u2191', '\u2193', '\u2190', '\u2192', 'Enter', 'Page Up', 'Page Down'],
    ...['Esc', 'Q', 'E', '/', 'Ctrl K', 'Z', 'C', '?'],
  ]);
  await expect(keys).toContainText('Right-click a location');
  await page.keyboard.press('Escape');
  await expect(keys).toBeHidden();
  await page.getByTestId('keys-button').click();
  await expect(keys).toBeVisible();
  await keys.getByRole('button', { name: 'Close' }).click();
  await expect(keys).toBeHidden();
  // Keys do nothing while a dialog is open or while typing.
  await page.getByTestId('section-games').click();
  await page.getByTestId('open-keys').click();
  await expect(keys).toBeVisible();
  await page.keyboard.press('n');
  await expect(card).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('follows the window from a large screen to a narrow one', async ({ page }) => {
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openMap(page);
  const noSideways = () =>
    page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  for (const [width, height] of [
    [1920, 1080],
    [1366, 768],
    [1024, 700],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(root(page)).toHaveAttribute('data-arrangement', 'wide');
    await expect(page.locator('.touch-rail')).toBeVisible();
    const panel = (await page.locator('.touch-panel').boundingBox())!;
    expect(panel.width).toBe(360);
    const map = (await page.getByTestId('map').boundingBox())!;
    expect(map.x).toBeGreaterThanOrEqual(panel.x + panel.width - 1);
    expect(map.width).toBeGreaterThan(500);
    await expect(page.locator('.leaflet-control-zoom')).toBeVisible();
    expect(await noSideways()).toBe(true);
  }

  // A small window: the map fills it, with a bar of sections at the bottom.
  await page.setViewportSize({ width: 700, height: 760 });
  await expect(root(page)).toHaveAttribute('data-arrangement', 'compact');
  await expect(page.locator('.touch-bar')).toBeVisible();
  await expect(page.locator('.touch-rail')).toHaveCount(0);
  await expect(page.getByTestId('open-search')).toBeVisible();
  await expect(page.locator('.leaflet-control-zoom')).toBeVisible();
  expect(await noSideways()).toBe(true);
  // A short one too: not a phone on its side, so still compact.
  await page.setViewportSize({ width: 700, height: 500 });
  await expect(root(page)).toHaveAttribute('data-arrangement', 'compact');

  // Search and the place work there as well.
  await page.setViewportSize({ width: 700, height: 760 });
  const place = await surfacePlace(page);
  await choosePlace(page, place.name);
  await expect(page.getByTestId('place-sheet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('place-sheet')).toHaveCount(0);
  await page.keyboard.press('/');
  await expect(page.getByTestId('search-input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('search-input')).toHaveCount(0);

  // Wide again: the rail and panel come back.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(root(page)).toHaveAttribute('data-arrangement', 'wide');
  await expect(page.getByTestId('filters-panel')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the filters and lists: hide all, reset, a long list searched and filtered', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openMap(page);
  const panel = page.locator('.touch-panel');

  // Hide all, then Reset filters (back to the pack's own choice).
  await panel.getByTestId('hide-all-kinds').click();
  await expect(page.getByTestId('marker-count')).toHaveText('0');
  await panel.getByTestId('reset-filters').click();
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');

  // A long list can be searched and filtered by region and category.
  await page.getByTestId('section-lists').click();
  await panel.getByTestId('list-link').filter({ hasText: 'Waystones' }).click();
  // A collection opens by area; search and the filters are with all of it, by kind.
  await panel.getByTestId('view-kind').click();
  const items = panel.getByTestId('check-item');
  await panel.getByTestId('list-search').fill('Thornwood waystone 1');
  await expect(items.first()).toContainText('Attune Thornwood waystone 1');
  await panel.getByTestId('list-search').fill('no such waystone');
  await expect(panel).toContainText('No entries match the filters.');
  await panel.getByTestId('list-search').fill('');
  await panel.getByTestId('list-facets-toggle').click();
  const facets = panel.getByTestId('checklist-facets');
  await facets.getByRole('button', { name: 'Deselect all regions' }).click();
  await expect(panel).toContainText('No entries match the filters.');
  await expect(panel.getByTestId('list-facets-toggle')).toContainText(/\(\d+ off\)/);
  await facets.getByRole('button', { name: 'Select all regions', exact: true }).click();
  await expect(items.first()).toBeVisible();

  // An entry's note, and an entry's several places, open under it.
  await page.keyboard.press('Escape');
  await panel.getByTestId('list-link').filter({ hasText: 'The Sundered Isle story' }).click();
  const story = items.filter({ hasText: 'Wake on the shore' });
  await story.getByTestId('entry-more').click();
  await expect(story.getByTestId('entry-more-body')).toContainText('Start near');
  // Its link to a place shows the place.
  await story.getByTestId('entry-more-body').getByText('the first waystone').click();
  await expect(page.getByTestId('selected-name')).toHaveText('Thornwood waystone 1');

  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await panel.getByTestId('list-link').filter({ hasText: 'Lore of the isle' }).click();
  await panel.getByTestId('view-kind').click();
  await panel.getByTestId('list-search').fill('Defeat 3 elite foes in Emberfall Vale');
  const lore = items.filter({ hasText: 'Defeat 3 elite foes in Emberfall Vale' });
  await lore.getByTestId('entry-more').click();
  const places = lore.locator('.touch-entry-places button');
  await expect(places).toHaveCount(3);
  await places.nth(1).click();
  await expect(page.getByTestId('place-sheet')).toBeVisible();
  expect(errors).toEqual([]);
});

test('profiles, and progress export and import, from the rail', async ({ page }) => {
  const errors = collectErrors(page);
  await openMap(page);
  await page.keyboard.press('n');
  await page.keyboard.press('f');
  await expectFound(page, 1);

  await page.locator('.touch-rail-profile').click();
  const dialog = page.getByTestId('profile-dialog');
  await expect(dialog).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Export all profiles' }).click(),
  ]);
  const file = await download.path();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.keyboard.press('f');
  await expectFound(page, 0);
  // Also from Games, where a narrow window has no rail.
  await page.getByTestId('section-games').click();
  await page.getByTestId('profiles-row').click();
  await dialog.getByTestId('import-file').setInputFiles(file);
  await dialog.getByRole('radio', { name: /Replace/ }).check();
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog.getByTestId('import-review')).toHaveCount(0);
  // The ring stands on the Map section only.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.getByTestId('section-map').click();
  await expectFound(page, 1);
  expect(errors).toEqual([]);
});
