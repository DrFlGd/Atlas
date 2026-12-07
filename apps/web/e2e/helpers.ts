import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';

export interface PackLocation {
  id: string;
  name: string;
  x: number;
  y: number;
  mapId: string;
  layerId: string;
  categoryId: string;
}

/** Collects uncaught page errors and console errors for the lifetime of the page. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  return errors;
}

/**
 * A setting of this device as it is stored now. The app saves settings
 * without waiting, so a test that restarts the app waits for this first: a
 * reload while the page is busy would drop a save that has not finished.
 */
export function storedSetting(page: Page, key: string): Promise<unknown> {
  return page.evaluate(
    (settingKey) =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open('atlas');
        open.onerror = () => {
          reject(open.error ?? new Error('The settings could not be opened'));
        };
        open.onsuccess = () => {
          const db = open.result;
          const get = db.transaction('settings').objectStore('settings').get(settingKey);
          get.onsuccess = () => {
            db.close();
            resolve((get.result as { value?: unknown } | undefined)?.value);
          };
          get.onerror = () => {
            db.close();
            reject(get.error ?? new Error('The setting could not be read'));
          };
        };
      }),
    key,
  );
}

/** Opens the app and waits until the demo pack is loaded and the surface map has drawn. */
export async function openMap(page: Page, path = './', markers = '5,000'): Promise<void> {
  await page.goto(path);
  await expect(page.getByTestId('marker-count')).toHaveText(markers);
  await expect(page.locator('.atlas-marker-canvas')).toHaveAttribute('data-draw-ms', /\d/);
  await waitForTiles(page);
}

/** Waits until the visible tiles have loaded and decoded. */
export async function waitForTiles(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page
        .locator('.atlas-tiles img.leaflet-tile-loaded')
        .evaluateAll(
          (images) =>
            (images as HTMLImageElement[]).filter((img) => img.complete && img.naturalWidth > 0)
              .length,
        ),
    )
    .toBeGreaterThan(3);
}

export interface MapStatus {
  zoom: number;
  x: number;
  y: number;
  layer: string;
}

/** The current view and layer, as reported by the app. */
export async function mapStatus(page: Page): Promise<MapStatus> {
  const status = page.getByTestId('map-status');
  const [zoom, x, y, layer] = await Promise.all([
    status.getAttribute('data-zoom'),
    status.getAttribute('data-center-x'),
    status.getAttribute('data-center-y'),
    status.getAttribute('data-layer'),
  ]);
  return { zoom: Number(zoom), x: Number(x), y: Number(y), layer: layer ?? '' };
}

/** Number of marker canvas pixels that are not fully transparent. */
export async function paintedMarkerPixels(page: Page): Promise<number> {
  return page.locator('.atlas-marker-canvas').evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return 0;
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let painted = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) painted++;
    return painted;
  });
}

/** The demo pack's locations, read from the server the tests run against. */
export async function demoLocations(request: APIRequestContext): Promise<PackLocation[]> {
  const response = await request.get('./packs/demo/locations.json');
  return (await response.json()) as PackLocation[];
}

export interface PackRegion {
  id: string;
  mapId: string;
  parentId: string | null;
  name: string;
  polygon?: [number, number][];
  center?: [number, number];
}

/** The demo pack's regions, read from the server the tests run against. */
export async function demoRegions(request: APIRequestContext): Promise<PackRegion[]> {
  const response = await request.get('./packs/demo/regions.json');
  return (await response.json()) as PackRegion[];
}

/** Overall found and total, from the top bar. */
export async function overall(page: Page): Promise<{ found: number; total: number }> {
  const element = page.getByTestId('overall-progress');
  return {
    found: Number(await element.getAttribute('data-found')),
    total: Number(await element.getAttribute('data-total')),
  };
}

/**
 * Reloads the page once nothing is being saved. The app saves without
 * waiting and says so on its root element (`data-saving`); a reload while a
 * save is under way would drop it.
 */
export async function reloadSaved(page: Page): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('data-saving', 'false');
  await page.reload();
}

export async function expectOverallFound(page: Page, found: number): Promise<void> {
  await expect(page.getByTestId('overall-progress')).toHaveAttribute('data-found', String(found));
}

/** Searches for a name and chooses the first result. */
export async function searchAndChoose(page: Page, query: string): Promise<void> {
  await page.keyboard.press('/');
  const input = page.getByRole('combobox', { name: 'Search locations' });
  await expect(input).toBeFocused();
  await input.fill(query);
  await expect(
    page.getByRole('listbox', { name: 'Search results' }).getByRole('option').first(),
  ).toBeVisible();
  await input.press('Enter');
}

/** Searches for an exact location name and waits until it is selected. */
export async function selectByName(page: Page, name: string): Promise<void> {
  await searchAndChoose(page, name);
  await expect(page.getByTestId('selected-name')).toHaveText(name);
}

/** The count shown on a category row, such as "0/896". */
export async function categoryCount(page: Page, categoryId: string): Promise<string> {
  return (await page.getByTestId(`category-${categoryId}`).locator('.count').textContent()) ?? '';
}

/** One's own files of the demo game, as a pack file would give them back. */
const ownAt = '2026-11-12T09:00:00.000Z';
export const ownLocationsText = JSON.stringify({
  format: 'atlas-own-locations',
  version: 1,
  gameId: 'demo',
  updatedAt: ownAt,
  categoryGroups: [{ id: 'demo:catgroup:own.mine', name: 'My types', order: 100 }],
  categories: [
    {
      id: 'demo:cat:own.well',
      groupId: 'demo:catgroup:own.mine',
      name: 'Well',
      icon: 'pin',
      color: '#2f80ed',
      trackable: true,
      defaultVisible: true,
    },
  ],
  regions: [],
  locations: [
    ['own.a', 'Old well', 1200],
    ['own.b', 'Stone well', 1400],
  ].map(([local, name, x]) => ({
    id: `demo:loc:${local}`,
    mapId: 'demo:map:world',
    layerId: 'demo:layer:surface',
    x,
    y: 900,
    categoryId: 'demo:cat:own.well',
    regionId: null,
    name,
    createdAt: ownAt,
    updatedAt: ownAt,
  })),
});
export const ownListsText = JSON.stringify({
  format: 'atlas-own-lists',
  version: 1,
  gameId: 'demo',
  updatedAt: ownAt,
  lists: [
    {
      checklist: { id: 'demo:checklist:own.wells', name: 'Wells to visit', order: 0 },
      items: [
        {
          id: 'demo:checkitem:own.first',
          checklistId: 'demo:checklist:own.wells',
          name: 'Old well',
          order: 0,
          locationIds: ['demo:loc:own.a'],
          entityIds: [],
        },
      ],
      headings: [],
      createdAt: ownAt,
      updatedAt: ownAt,
    },
  ],
});

/** From the Import workspace to the Library one, by the switch at the top; nothing where the Library is shown. */
export async function showLibraryWorkspace(page: Page): Promise<void> {
  const shown = page.getByTestId('workspace-switch');
  if ((await shown.count()) > 0 && (await shown.getAttribute('data-value')) === 'import') {
    await page.getByTestId('workspace-library').click();
    await expect(shown).toHaveAttribute('data-value', 'library');
  }
}

/**
 * Shows the Library's list of games: from the Import workspace by the switch
 * at the top; else by the Library section (standard layout) or the folder
 * button (classic layout), unless the list is shown.
 */
export async function openLibraryList(page: Page): Promise<void> {
  await showLibraryWorkspace(page);
  if (!(await page.getByTestId('library-game').first().isVisible())) {
    const section = page.getByTestId('section-library');
    if ((await section.count()) > 0) await section.click();
    else await page.getByTestId('maps-button').click();
  }
}

/**
 * Opens a game in the Library: the folder button (classic layout) or the
 * Library section (standard layout) first, unless the Library is open; from
 * the Import workspace, by the switch at the top.
 */
export async function openLibraryGame(page: Page, packId: string) {
  await openLibraryList(page);
  await page.locator(`[data-testid="library-game"][data-pack="${packId}"]`).click();
  await expect(page.getByTestId('library-game-pane')).toHaveAttribute('data-pack', packId);
}

/** One row of the open game's More menu. */
export async function libraryMore(page: Page, action: string) {
  await page.getByTestId('library-more').click();
  await page.getByTestId('library-more-menu').getByTestId(action).click();
}

/**
 * Opens a section of the guides shown, from wherever the reader is (the
 * guides open on their landing page, which lists no sections): from the
 * contents in the page when they show it, else from the contents beside
 * the page (wide), else from the list the "Contents" button opens.
 */
export async function openGuidesSection(page: Page, name: string): Promise<void> {
  const body = page.getByTestId('guides-body');
  const inBody = body.getByTestId('guides-section').filter({ hasText: name }).first();
  const side = page.locator('.guides-side .guides-tree-section').filter({ hasText: name }).first();
  const button = page.getByTestId('guides-contents-button');
  /** The way to the section the reader shows now, once it shows one. */
  const wayNow = async (): Promise<'body' | 'side' | 'button' | null> => {
    if (await inBody.isVisible()) return 'body';
    if (await side.isVisible()) return 'side';
    return (await button.isVisible()) ? 'button' : null;
  };
  await expect.poll(wayNow).not.toBeNull();
  const way = await wayNow();
  if (way === 'body') await inBody.click();
  else if (way === 'side') await side.click();
  else {
    await button.click();
    await body.getByTestId('guides-section').filter({ hasText: name }).first().click();
  }
}

/** Puts a setting as it is kept on this device, without reloading: the app reads it again when it needs it. */
export async function putSetting(page: Page, key: string, value: unknown): Promise<void> {
  await page.evaluate(
    async ([settingKey, settingValue]) => {
      const open = indexedDB.open('atlas');
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onsuccess = () => {
          resolve(open.result);
        };
        open.onerror = () => {
          reject(new Error(String(open.error)));
        };
      });
      const tx = db.transaction('settings', 'readwrite');
      tx.objectStore('settings').put({
        key: settingKey,
        value: settingValue,
        updatedAt: Date.now(),
      });
      await new Promise((resolve) => {
        tx.oncomplete = resolve;
      });
      db.close();
    },
    [key, value] as const,
  );
}

/** Opens an Advanced part of the steps of adding, by its test id, if it is folded. */
export async function openAdvanced(page: Page, testId: string): Promise<void> {
  const part = page.getByTestId(testId);
  if ((await part.getAttribute('data-open')) !== 'true') {
    await part.getByTestId(`${testId}-toggle`).click();
  }
  await expect(part).toHaveAttribute('data-open', 'true');
}

/** The ways to add, as the tabs of the Add screen name them. */
export type AddWay = 'one' | 'several' | 'list' | 'file';

/** Shows a way to add on the Add screen: one address, several, a site's whole list, or a file. */
export async function showAddWay(page: Page, way: AddWay): Promise<void> {
  await page.getByTestId(`add-way-${way}`).click();
  await expect(page.getByTestId('library-flow')).toHaveAttribute('data-way', way);
}

/** Shows a topic of Settings from its menu at the side (Settings must be open). */
export async function showSettingsTopic(page: Page, topic: string): Promise<void> {
  await page.getByTestId(`settings-menu-${topic}`).click();
  await expect(page.getByTestId('settings-screen')).toHaveAttribute('data-topic', topic);
}

/** The screens of the Import workspace, as its rail names them. */
export type ImportPane = 'add' | 'imports' | 'downloads' | 'siterules';

/**
 * Shows a screen of the Import workspace from its rail: after the switch at
 * the top where the Library is shown, or after the Library is opened from
 * the bar above the map (classic layout).
 */
export async function showImportPane(page: Page, pane: ImportPane): Promise<void> {
  const rail = page.getByTestId(`section-${pane}`);
  if (!(await rail.isVisible())) {
    const toImport = page.getByTestId('workspace-import');
    if (!(await toImport.isVisible())) await page.getByTestId('maps-button').click();
    await toImport.click();
  }
  await rail.click();
  await expect(page.getByTestId('import-workspace')).toHaveAttribute('data-pane', pane);
}

/** Shows Site rules, in the Import workspace, and gives its screen. */
export async function openSiteRules(page: Page): Promise<Locator> {
  await showImportPane(page, 'siterules');
  const sites = page.getByTestId('settings-sites');
  await expect(sites).toBeVisible();
  return sites;
}

/** Shows the Add screen of the Import workspace, with its address box. */
export async function openAdd(page: Page): Promise<void> {
  const box = page.getByTestId('add-map-url');
  if (await box.isVisible()) return;
  await showImportPane(page, 'add');
  await expect(page.getByTestId('library-flow')).toBeVisible();
  if (!(await box.isVisible())) await page.getByTestId('add-way-one').click();
  await expect(box).toBeVisible();
}

/** The tabs of an import, as its screen names them. */
export type ImportTab = 'overview' | 'pages' | 'pictures' | 'site' | 'activity';

/** Opens an import in Imports, in the Import workspace, on a tab of it (Overview unless given). */
export async function openImport(
  page: Page,
  packId: string,
  tab: ImportTab = 'overview',
): Promise<Locator> {
  await showImportPane(page, 'imports');
  const view = page.getByTestId('import-view');
  await page.locator(`[data-testid="import-row"][data-pack="${packId}"]`).click();
  await expect(view).toHaveAttribute('data-pack', packId);
  await page.getByTestId(`import-tab-${tab}`).click();
  await expect(view).toHaveAttribute('data-tab', tab);
  return view;
}
