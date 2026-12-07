import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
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
 * The map with its filters, found marks, search, profiles and progress
 * files, on a computer: what a person does most, whatever else changes.
 */

const HERB = 'demo:cat:herb';
const RELIC = 'demo:cat:relic';

const panel = (page: Page) => page.locator('.touch-panel');
const typeSwitch = (page: Page, id: string) =>
  panel(page).locator(`[data-testid="kind-switch"][data-category="${id}"]`);
/** The count on a type's row of the filters, such as "0 / 896". */
const typeCount = (page: Page, id: string) => typeSwitch(page, id).locator('.touch-figure');
const markerCount = (page: Page) => page.getByTestId('marker-count');
const foundButton = (page: Page) => page.getByTestId('place-sheet').getByTestId('mark-found');

/** Opens Profiles from the rail. */
async function openProfiles(page: Page) {
  await page.locator('.touch-rail-profile').click();
  const dialog = page.getByTestId('profile-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

const expectProfile = (page: Page, name: string) =>
  expect(page.locator('.touch-rail-profile')).toHaveAttribute('aria-label', `Profile: ${name}`);

test('types and groups switch off and on, a preset of the pack and one of your own, and Reset filters', async ({
  page,
  request,
}) => {
  const errors = collectErrors(page);
  const surface = (await demoLocations(request)).filter((l) => l.mapId === 'demo:map:world');
  const herbs = surface.filter((l) => l.categoryId === HERB).length;
  await openMap(page);

  await typeSwitch(page, HERB).click();
  await expect(typeSwitch(page, HERB)).toHaveAttribute('aria-checked', 'false');
  await expect(markerCount(page)).toHaveText((5000 - herbs).toLocaleString('en'));

  // A group's switch is on only with every type of it; it puts them all back, or takes them all off.
  const collectibles = panel(page).getByRole('switch', { name: 'All of Collectibles' });
  await expect(collectibles).toHaveAttribute('aria-checked', 'false');
  await collectibles.click();
  await expect(collectibles).toHaveAttribute('aria-checked', 'true');
  await expect(markerCount(page)).toHaveText('5,000');
  await collectibles.click();
  const collectibleCount = surface.filter((l) =>
    ['herb', 'relic', 'chest', 'tablet', 'key'].some((c) => l.categoryId === `demo:cat:${c}`),
  ).length;
  await expect(markerCount(page)).toHaveText((5000 - collectibleCount).toLocaleString('en'));

  // A preset of the pack shows its types alone; "Reset filters" is the pack's own choice again.
  const hunter = panel(page).getByRole('button', { name: 'Hunter', exact: true });
  await hunter.click();
  await expect(hunter).toHaveAttribute('aria-pressed', 'true');
  await expect(typeSwitch(page, RELIC)).toHaveAttribute('aria-checked', 'false');
  await panel(page).getByTestId('reset-filters').click();
  await expect(markerCount(page)).toHaveText('5,000');

  // A preset of one's own is saved, applied and deleted.
  await typeSwitch(page, HERB).click();
  await panel(page).getByRole('button', { name: 'Save current as preset…' }).click();
  await panel(page).getByLabel('Preset name').fill('No herbs');
  await panel(page).getByRole('button', { name: 'Save', exact: true }).click();
  const noHerbs = panel(page).getByRole('button', { name: 'No herbs', exact: true });
  await expect(noHerbs).toHaveAttribute('aria-pressed', 'true');
  await panel(page).getByTestId('reset-filters').click();
  await expect(noHerbs).toHaveAttribute('aria-pressed', 'false');
  await noHerbs.click();
  await expect(markerCount(page)).toHaveText((5000 - herbs).toLocaleString('en'));
  await panel(page).getByRole('button', { name: 'Delete preset No herbs' }).click();
  await expect(noHerbs).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('F marks a location found and Z takes it back; the counts follow, and Hide found hides it once it is closed', async ({
  page,
  request,
}) => {
  const errors = collectErrors(page);
  const relic = (await demoLocations(request)).find(
    (l) => l.categoryId === RELIC && l.mapId === 'demo:map:world',
  )!;
  await openMap(page);
  await expectOverallFound(page, 0);
  const relicTotal = ((await typeCount(page, RELIC).textContent()) ?? '').split(' / ')[1];
  expect(Number(relicTotal?.replaceAll(',', ''))).toBeGreaterThan(0);

  await selectByName(page, relic.name);
  await expect(foundButton(page)).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('f');
  await expect(foundButton(page)).toHaveAttribute('aria-pressed', 'true');
  await expectOverallFound(page, 1);

  await page.keyboard.press('z');
  await expect(foundButton(page)).toHaveAttribute('aria-pressed', 'false');
  await expectOverallFound(page, 0);

  // The button works too. "Hide found" takes the marker off the map, unless its location is open.
  await foundButton(page).click();
  await expectOverallFound(page, 1);
  await page.getByTestId('section-map').click();
  await expect(typeCount(page, RELIC)).toHaveText(`1 / ${relicTotal}`);
  await panel(page).getByTestId('hide-found-switch').click();
  await expect(panel(page).getByTestId('hide-found-switch')).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(page.getByTestId('place-sheet')).toBeVisible();
  await expect(markerCount(page)).toHaveText('5,000');
  await page.getByTestId('close-place').click();
  await expect(markerCount(page)).toHaveText('4,999');

  // Progress has the same figure for the location's area.
  await page.getByTestId('section-progress').click();
  await expect(page.getByTestId('overall-progress')).toHaveAttribute('data-found', '1');
  expect(errors).toEqual([]);
});

test('a location of a type that is not tracked cannot be marked found', async ({
  page,
  request,
}) => {
  const camp = (await demoLocations(request)).find((l) => l.categoryId === 'demo:cat:camp')!;
  await openMap(page);
  await selectByName(page, camp.name);
  await expect(page.getByTestId('place-sheet').getByTestId('mark-found')).toHaveCount(0);
  await page.keyboard.press('f');
  await expectOverallFound(page, 0);
  await expect(page.getByTestId('toast')).toContainText('not tracked');
});

test('search covers every map and goes to the result; what a location holds leads to it', async ({
  page,
  request,
}) => {
  const errors = collectErrors(page);
  const all = await demoLocations(request);
  const deep = all.find(
    (l) =>
      l.layerId === 'demo:layer:deep-lower' &&
      l.categoryId === 'demo:cat:key' &&
      all.filter((other) => other.name === l.name).length === 1,
  )!;
  await openMap(page);
  await selectByName(page, deep.name);
  await expect.poll(async () => (await mapStatus(page)).layer).toBe('demo:layer:deep-lower');
  await expect(page.locator('.touch-map-chip-name')).toHaveText(
    'The Hollow Deep · Lower galleries',
  );
  await expect
    .poll(async () => {
      const view = await mapStatus(page);
      return Math.hypot(view.x - deep.x, view.y - deep.y);
    })
    .toBeLessThan(600);

  // What locations hold is found by its name too, and leads to one of them.
  await page.keyboard.press('/');
  await page.getByTestId('search-input').fill('Old key');
  await page
    .locator('[data-testid="search-result"][data-kind="entity"]')
    .first()
    .locator('.touch-row-main')
    .click();
  await expect(page.getByTestId('place-sheet')).toContainText('Old key');
  expect(errors).toEqual([]);
});

test('N goes to the nearest location not found yet; keys do nothing while typing', async ({
  page,
}) => {
  await openMap(page, './#@4096,4096,4');
  await page.keyboard.press('n');
  await expect(page.getByTestId('selected-name')).toBeVisible();
  const first = await page.getByTestId('selected-name').textContent();
  await page.keyboard.press('f');
  await expectOverallFound(page, 1);
  await page.keyboard.press('n');
  await expect(page.getByTestId('selected-name')).not.toHaveText(first!);

  await page.keyboard.press('/');
  await page.keyboard.type('fz');
  await expect(page.getByTestId('search-input')).toHaveValue('fz');
  await expectOverallFound(page, 1);
});

test('profiles keep progress apart, and can be renamed, copied and deleted', async ({
  page,
  request,
}) => {
  const errors = collectErrors(page);
  const [a, b] = (await demoLocations(request)).filter((l) => l.categoryId === RELIC);
  await openMap(page);
  await selectByName(page, a!.name);
  await page.keyboard.press('f');
  await expectOverallFound(page, 1);

  let dialog = await openProfiles(page);
  await dialog.getByLabel('New profile name').fill('Second run');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expectProfile(page, 'Second run');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expectOverallFound(page, 0);

  await selectByName(page, b!.name);
  await page.keyboard.press('f');
  await selectByName(page, a!.name);
  await expect(foundButton(page)).toHaveAttribute('aria-pressed', 'false');

  dialog = await openProfiles(page);
  await dialog.getByRole('button', { name: 'Playthrough 1', exact: true }).click();
  await expectProfile(page, 'Playthrough 1');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expectOverallFound(page, 1);
  await expect(foundButton(page)).toHaveAttribute('aria-pressed', 'true');

  // Rename, duplicate and delete.
  dialog = await openProfiles(page);
  await dialog.getByRole('button', { name: 'Rename Playthrough 1' }).click();
  await dialog.getByLabel('New name for Playthrough 1').fill('Main run');
  await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
  await expectProfile(page, 'Main run');
  await dialog.getByRole('button', { name: 'Duplicate Main run' }).click();
  await expectProfile(page, 'Main run (copy)');
  await expect(dialog.getByTestId('profile-row')).toHaveCount(3);
  await dialog.getByRole('button', { name: 'Delete Second run' }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog.getByTestId('profile-row')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expectOverallFound(page, 1);
  expect(errors).toEqual([]);
});

test('a progress file brings progress back; joining the same file changes nothing, and a bad file is explained', async ({
  page,
  request,
}) => {
  const errors = collectErrors(page);
  const [a, b] = (await demoLocations(request)).filter((l) => l.categoryId === RELIC);
  await openMap(page);
  for (const location of [a!, b!]) {
    await selectByName(page, location.name);
    await page.keyboard.press('f');
  }
  await expectOverallFound(page, 2);

  let dialog = await openProfiles(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Export all profiles' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^atlas-all-profiles-\d{4}-\d{2}-\d{2}\.json$/);
  const file = await download.path();
  const exported = JSON.parse(await readFile(file, 'utf8')) as {
    format: string;
    progress: unknown[];
  };
  expect(exported.format).toBe('atlas-progress');
  expect(exported.progress).toHaveLength(2);

  // Lose some progress, then bring it back by replacing.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.keyboard.press('f'); // The location still open, b, is not found any more.
  await expectOverallFound(page, 1);
  dialog = await openProfiles(page);
  await dialog.getByTestId('import-file').setInputFiles(file);
  await expect(dialog.getByTestId('import-review')).toContainText('holds 1 profile');
  await dialog.getByRole('radio', { name: /Replace/ }).check();
  await expect(dialog.getByTestId('import-review')).toContainText('Changes 2 progress records');
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog.getByTestId('import-review')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expectOverallFound(page, 2);

  dialog = await openProfiles(page);
  await dialog.getByTestId('import-file').setInputFiles(file);
  await expect(dialog.getByTestId('import-review')).toContainText('Changes 0 progress records');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await dialog.getByTestId('import-file').setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"format":"atlas-progress","version":1}'),
  });
  await expect(dialog.getByRole('alert')).toContainText('not a valid export');
  expect(errors).toEqual([]);
});

test('a reload keeps progress, the filters and the profile', async ({ page, request }) => {
  const relic = (await demoLocations(request)).find((l) => l.categoryId === RELIC)!;
  await openMap(page);
  const dialog = await openProfiles(page);
  await dialog.getByLabel('New profile name').fill('Second run');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expectProfile(page, 'Second run');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await selectByName(page, relic.name);
  await page.keyboard.press('f');
  await expectOverallFound(page, 1);
  await page.getByTestId('close-place').click();
  await page.getByTestId('section-map').click();
  await typeSwitch(page, HERB).click();
  await expect(typeSwitch(page, HERB)).toHaveAttribute('aria-checked', 'false');

  await reloadSaved(page);
  await expectOverallFound(page, 1);
  await expectProfile(page, 'Second run');
  await expect(typeSwitch(page, HERB)).toHaveAttribute('aria-checked', 'false');
  await selectByName(page, relic.name);
  await expect(foundButton(page)).toHaveAttribute('aria-pressed', 'true');
});
