import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from './layout';
import {
  collectErrors,
  demoLocations,
  expectOverallFound,
  mapStatus,
  openMap,
  reloadSaved,
  selectByName,
} from './helpers';

/**
 * Lists and the map keep each other's ticks: a tick in a list marks its
 * locations found, a found mark on the map ticks the entry, and Undo takes
 * either back as one change. (How lists are shown is in lists.spec.ts.)
 */

interface Item {
  id: string;
  checklistId: string;
  name: string;
  order: number;
  locationIds: string[];
  entityIds: string[];
}

interface Checklist {
  id: string;
  name: string;
  order: number;
}

async function demoJson<T>(request: APIRequestContext, file: string): Promise<T> {
  return (await (await request.get(`./packs/demo/${file}`)).json()) as T;
}

const itemsOf = async (request: APIRequestContext, checklistId: string) =>
  (await demoJson<Item[]>(request, 'checklistItems.json'))
    .filter((i) => i.checklistId === checklistId)
    .sort((a, b) => a.order - b.order);

const panel = (page: Page) => page.locator('.touch-panel');
const itemRow = (page: Page, id: string) => panel(page).locator(`[data-item-id="${id}"]`);
const itemTick = (page: Page, id: string) => itemRow(page, id).getByTestId('entry-tick');
const done = (page: Page) => panel(page).getByTestId('checklist-done');

/** Opens a list from Lists, with every entry of it by type. */
async function openList(page: Page, name: string) {
  await page.getByTestId('section-lists').click();
  await panel(page).getByTestId('list-link').filter({ hasText: name }).first().click();
  await expect(panel(page).getByTestId('checklist-screen')).toBeVisible();
  const byType = panel(page).getByTestId('view-kind');
  if ((await byType.count()) > 0) await byType.click();
}

/** Types an entry's name in the list's search box: a long list draws only the rows in view, nearest first. */
async function findEntry(page: Page, name: string) {
  await panel(page).getByTestId('list-search').fill(name);
}

/** How many locations are found, read on the map; then Lists again, as it was left. */
async function expectFoundOnMap(page: Page, found: number) {
  await page.getByTestId('section-map').click();
  await expectOverallFound(page, found);
  await page.getByTestId('section-lists').click();
}

test('a tick in a list marks its location found on the map; the count of its type and Hide found follow', async ({
  page,
  request,
}) => {
  const errors = collectErrors(page);
  const [first] = await itemsOf(request, 'demo:checklist:waystones');
  await openMap(page);
  await openList(page, 'Waystones');
  await expect(done(page)).toHaveAttribute('data-done', '0');

  await findEntry(page, first!.name);
  await itemTick(page, first!.id).click();
  await expect(itemRow(page, first!.id)).toHaveAttribute('data-done', 'true');
  await expect(done(page)).toHaveAttribute('data-done', '1');
  await expect(page.getByTestId('toast')).toContainText('One location marked found');

  // "Show" opens the location on the map: it is found there.
  await itemRow(page, first!.id).getByTestId('entry-show').click();
  const sheet = page.getByTestId('place-sheet');
  await expect(sheet.getByTestId('mark-found')).toHaveAttribute('aria-pressed', 'true');

  // The filters count it, and "Hide found" takes its marker off the map once it is closed.
  await page.getByTestId('close-place').click();
  await page.getByTestId('section-map').click();
  await expectOverallFound(page, 1);
  await expect(
    panel(page)
      .locator('[data-testid="kind-switch"][data-category="demo:cat:waystone"]')
      .locator('.touch-figure'),
  ).toHaveText('1 / 120');
  // The list is still open, so the map shows its 120 locations alone.
  await expect(page.getByTestId('marker-count')).toHaveText('120');
  await panel(page).getByTestId('hide-found-switch').click();
  await expect(page.getByTestId('marker-count')).toHaveText('119');
  expect(errors).toEqual([]);
});

test('a found mark on the map ticks the entry at once, and the other way round; the location names its list', async ({
  page,
  request,
}) => {
  const errors = collectErrors(page);
  const [, second] = await itemsOf(request, 'demo:checklist:waystones');
  const locations = await demoLocations(request);
  const place = locations.find((l) => l.id === second!.locationIds[0])!;
  await openMap(page);
  await openList(page, 'Waystones');
  await findEntry(page, second!.name);
  await expect(itemRow(page, second!.id)).toHaveAttribute('data-done', 'false');

  await page.getByTestId('section-map').click();
  await selectByName(page, place.name);
  const sheet = page.getByTestId('place-sheet');
  // The location's card names the list it is on.
  await expect(sheet.getByTestId('place-lists')).toContainText(second!.name);
  await expect(sheet.getByTestId('place-lists')).toContainText('On the checklist Waystones');
  await page.keyboard.press('f');
  await expect(sheet.getByTestId('mark-found')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('section-lists').click();
  await expect(done(page)).toHaveAttribute('data-done', '1');
  // "To find" leaves out what is done; "All" has it, its type folded once all of it is done.
  await expect(panel(page).getByTestId('show-todo')).toContainText('119');
  await panel(page).getByTestId('show-all').click();
  await findEntry(page, second!.name);
  if ((await itemRow(page, second!.id).count()) === 0) {
    await panel(page).getByTestId('kind-group').first().click();
  }
  await expect(itemRow(page, second!.id)).toHaveAttribute('data-done', 'true');

  await itemTick(page, second!.id).click();
  await expect(itemRow(page, second!.id)).toHaveAttribute('data-done', 'false');
  await page.getByTestId('section-map').click();
  await expectOverallFound(page, 0);
  await expect(sheet.getByTestId('mark-found')).toHaveAttribute('aria-pressed', 'false');
  expect(errors).toEqual([]);
});

test('Z takes back a tick that marked several locations, as one change', async ({
  page,
  request,
}) => {
  const errors = collectErrors(page);
  const several = (await itemsOf(request, 'demo:checklist:lore')).find(
    (i) => i.locationIds.length === 3,
  )!;
  await openMap(page);
  await openList(page, 'Lore of the isle');
  await findEntry(page, several.name);
  await itemTick(page, several.id).click();
  await expect(page.getByTestId('toast')).toContainText('3 locations marked found');
  await expect(itemRow(page, several.id)).toHaveAttribute('data-done', 'true');
  await itemTick(page, several.id).click();
  await expect(itemRow(page, several.id)).toHaveAttribute('data-done', 'false');

  // Z, away from the search box, where it would be a letter: the tick is back, with all three.
  await itemTick(page, several.id).focus();
  await page.keyboard.press('z');
  await expect(itemRow(page, several.id)).toHaveAttribute('data-done', 'true');
  await expectFoundOnMap(page, 3);
  // Z again takes the tick itself back.
  await panel(page).getByTestId('lists-back').focus();
  await page.keyboard.press('z');
  await expect(page.getByTestId('toast')).toContainText('is as it was');
  await panel(page).getByTestId('show-all').click();
  await findEntry(page, several.name);
  await expect(itemRow(page, several.id)).toHaveAttribute('data-done', 'false');
  await expectFoundOnMap(page, 0);
  expect(errors).toEqual([]);
});

test('a step with no location keeps its own tick after a reload, and is not counted as found', async ({
  page,
  request,
}) => {
  const errors = collectErrors(page);
  const [step] = await itemsOf(request, 'demo:checklist:story');
  await openMap(page);
  await openList(page, 'The Sundered Isle story');
  await itemTick(page, step!.id).click();
  await expect(itemRow(page, step!.id)).toHaveAttribute('data-done', 'true');
  await expect(done(page)).toHaveAttribute('data-done', '1');
  await expectFoundOnMap(page, 0);

  await reloadSaved(page);
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');
  await expectOverallFound(page, 0);
  await openList(page, 'The Sundered Isle story');
  await expect(done(page)).toHaveAttribute('data-done', '1');
  expect(errors).toEqual([]);
});

test('links in a guide to read go to a location on another map, and to a list and back', async ({
  page,
  request,
}) => {
  const errors = collectErrors(page);
  const locations = await demoLocations(request);
  const door = locations.find((l) => l.id === 'demo:loc:deep-0027')!;
  await openMap(page);
  await page.getByTestId('section-lists').click();
  await panel(page).getByTestId('guide-link').filter({ hasText: 'Into the Hollow Deep' }).click();
  const guide = page.getByTestId('guide-page');
  await expect(guide.getByRole('heading', { name: 'Into the Hollow Deep' })).toBeVisible();
  // Links inside the app are buttons, not web links.
  await expect(guide.locator('.guide-body a')).toHaveCount(0);

  // A link to a list opens it; Back returns to the guide.
  await guide.getByRole('button', { name: 'Lore of the isle' }).click();
  await expect(panel(page).getByTestId('checklist-screen')).toContainText('Lore of the isle');
  await panel(page).getByTestId('lists-back').click();
  await expect(guide).toBeVisible();

  // A link to a location shows it, on its own map.
  await guide.getByRole('button', { name: 'sealed door', exact: true }).click();
  await expect(page.getByTestId('selected-name')).toHaveText(door.name);
  await expect.poll(async () => (await mapStatus(page)).layer).toBe(door.layerId);
  await expect(page.locator('.touch-map-chip-name')).toContainText('The Hollow Deep');
  expect(errors).toEqual([]);
});

test('search finds lists, their entries and guides to read, and opens them', async ({
  page,
  request,
}) => {
  const errors = collectErrors(page);
  const route = await itemsOf(request, 'demo:checklist:route');
  const late = route.at(-1)!;
  await openMap(page);
  const input = page.getByTestId('search-input');
  const result = (kind: string) =>
    page.locator(`[data-testid="search-result"][data-kind="${kind}"]`);

  await page.keyboard.press('/');
  await input.fill(late.name);
  await result('checkitem').first().locator('.touch-row-main').click();
  await expect(panel(page).getByTestId('checklist-screen')).toContainText(
    'Treasure hunter’s route',
  );
  // The entry at the end of a long list is scrolled to.
  await expect(itemRow(page, late.id)).toBeInViewport();

  await page.keyboard.press('/');
  await input.fill('Waystones');
  await result('checklist').first().locator('.touch-row-main').click();
  await expect(panel(page).getByTestId('checklist-screen')).toContainText('Waystones');

  await page.keyboard.press('/');
  await input.fill('arriving on the isle');
  await result('guide').first().locator('.touch-row-main').click();
  await expect(page.getByTestId('guide-page')).toContainText('You wake on the western shore');
  expect(errors).toEqual([]);
});

test('a list filters by type with counts and by text, and hides what is done', async ({
  page,
  request,
}) => {
  const errors = collectErrors(page);
  const route = await itemsOf(request, 'demo:checklist:route');
  const keys = route.filter((i) => i.locationIds.length > 0 && i.name.includes(' key '));
  await openMap(page);
  await openList(page, 'Treasure hunter’s route');
  await panel(page).getByTestId('list-facets-toggle').click();
  const facets = panel(page).getByTestId('checklist-facets');
  const types = facets.getByRole('group', { name: 'Types' });
  await expect(types.getByTestId('facet').filter({ hasText: 'Old key' })).toContainText(
    `0/${keys.length}`,
  );
  // Locations on the second map have no region; they are listed under that map.
  await expect(facets.getByRole('group', { name: 'Regions' })).toContainText('The Hollow Deep');

  await types.getByRole('button', { name: 'Deselect all types' }).click();
  await expect(panel(page)).toContainText('No entries match the filters.');
  await types.getByRole('checkbox', { name: /Old key/ }).check();
  await expect(panel(page).getByTestId('check-item').first()).toContainText('key');
  await panel(page).getByTestId('list-search').fill(keys[0]!.name);
  await expect(panel(page).getByTestId('check-item')).toHaveCount(1);
  await itemTick(page, keys[0]!.id).click();
  await expect(types.getByTestId('facet').filter({ hasText: 'Old key' })).toContainText(
    `1/${keys.length}`,
  );
  // "To find" counts what is left of the types ticked.
  await panel(page).getByTestId('list-search').fill('');
  await expect(panel(page).getByTestId('show-todo')).toContainText(String(keys.length - 1));
  await types.getByRole('button', { name: 'Select all types', exact: true }).click();
  await expect(panel(page).getByTestId('check-item').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('a list of 2,500 entries opens at once and draws only what is in view', async ({ page }) => {
  const errors = collectErrors(page);
  const ids = (await demoLocations(page.request)).map((l) => l.id);
  const big: Item[] = Array.from({ length: 2500 }, (_, i) => ({
    id: `demo:checkitem:big-${i}`,
    checklistId: 'demo:checklist:big',
    name: `Generated location ${i + 1}`,
    order: i,
    locationIds: i % 50 === 0 ? [] : [ids[(i * 7) % ids.length]!],
    entityIds: [],
  }));
  await page.route('**/packs/demo/checklists.json', async (route) => {
    const lists = (await (await route.fetch()).json()) as Checklist[];
    await route.fulfill({
      json: [...lists, { id: 'demo:checklist:big', name: 'Big list', order: 9 }],
    });
  });
  await page.route('**/packs/demo/checklistItems.json', async (route) => {
    const items = (await (await route.fetch()).json()) as Item[];
    await route.fulfill({ json: [...items, ...big] });
  });
  await openMap(page);
  await page.getByTestId('section-lists').click();

  const started = Date.now();
  await panel(page).getByTestId('list-link').filter({ hasText: 'Big list' }).first().click();
  const byType = panel(page).getByTestId('view-kind');
  await byType.click();
  const rows = panel(page).getByTestId('check-items');
  await expect(rows.getByTestId('check-item').first()).toBeVisible();
  const openMs = Date.now() - started;
  const rendered = Number(await rows.getAttribute('data-rendered'));
  expect(rendered).toBeGreaterThan(5);
  expect(rendered).toBeLessThan(80);
  expect(await rows.getByTestId('check-item').count()).toBeLessThan(80);

  // A tick draws the ticked row again, not the list.
  const tickStarted = Date.now();
  await rows.getByTestId('check-item').nth(1).getByTestId('entry-tick').click();
  await expect(done(page)).toHaveAttribute('data-done', '1');
  const tickMs = Date.now() - tickStarted;
  test
    .info()
    .annotations.push({ type: 'timing', description: `open ${openMs} ms, tick ${tickMs} ms` });
  // Generous bounds for slow machines; typical values are far lower.
  expect(openMs).toBeLessThan(3000);
  expect(tickMs).toBeLessThan(1500);
  expect(errors).toEqual([]);
});

test('a pack with no lists and no guides shows its map, and Lists has Everything alone', async ({
  page,
}) => {
  const id = (type: string, local: string) => `tiny:${type}:${local}`;
  const files: Record<string, unknown> = {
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
    'locations.json': [
      {
        id: id('loc', '1'),
        mapId: id('map', 'm'),
        layerId: id('layer', 'l'),
        x: 40,
        y: 60,
        categoryId: id('cat', 'c'),
        regionId: null,
        name: 'Tiny thing',
        entityIds: [],
        guideId: null,
        since: '1.0.0',
      },
    ],
  };
  await page.route('**/config.json', (route) =>
    route.fulfill({ json: { packs: [{ id: 'tiny', url: 'packs/tiny/', title: 'Tiny' }] } }),
  );
  await page.route('**/packs/tiny/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/packs/tiny/')[1] ?? '';
    const body = files[name];
    return body === undefined
      ? route.fulfill({ status: 404, body: 'not found' })
      : route.fulfill({ json: body });
  });
  await page.goto('./');
  await expect(page.getByTestId('marker-count')).toHaveText('1');
  await page.getByTestId('section-lists').click();
  const home = page.getByTestId('lists-home');
  await expect(home).toBeVisible();
  await expect(home.getByTestId('list-link')).toHaveText(/Everything/);
  await expect(home.getByTestId('list-link')).toHaveCount(1);
  await expect(home.getByTestId('guide-link')).toHaveCount(0);
});
