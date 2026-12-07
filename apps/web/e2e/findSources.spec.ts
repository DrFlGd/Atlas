import type { Page } from '@playwright/test';
import { expect, test } from './layout';
import { DOWNLOADS_BUILD, EXAMPLE_WIKI, SITE, mock, realErrors, setUp } from './fakeShell';
import { collectErrors, putSetting, storedSetting } from './helpers';

/**
 * Finding a game's maps, wikis and guides by its name where the person adds
 * (Atlas issue 76), and the default settings of adding with the Advanced
 * parts, against the stand-in shell of `fakeShell.ts` and the made-up
 * importers of the contract's demo folder: the demo map site's list of
 * worlds (read in a window) and its addresses made from the name, and the
 * Example Wiki's names it knows. Nothing here fetches a page, so these
 * tests run in both builds; `wiki.spec.ts` and `sites.spec.ts` have the
 * ones that read wikis and Settings.
 */

/** The demo importer's list of worlds; the fake shell answers for it. */
const CATALOGUE = 'http://127.0.0.1:4432/demo-maps';

test.describe.configure({ timeout: 120_000 });

const flow = (page: Page) => page.getByTestId('library-flow');
const sources = (page: Page) => page.getByTestId('find-source');
const source = (page: Page, way: string, holds: string) =>
  page.locator(`[data-testid="find-source"][data-way="${way}"][data-holds="${holds}"]`);

/** Types in the box where the person adds, opening the Library on it first if it is not shown. */
async function type(page: Page, text: string) {
  const box = page.getByTestId('add-map-url');
  if (!(await box.isVisible())) await page.getByTestId('section-library').click();
  await box.fill(text);
}

/** Types a name where the person adds and presses Find. */
async function find(page: Page, name: string) {
  await type(page, name);
  await expect(page.getByTestId('library-add-box')).toHaveAttribute('data-typed', 'name');
  await expect(page.getByTestId('add-map-start')).toHaveText('Find');
  await page.getByTestId('add-map-start').click();
  await expect(flow(page)).toHaveAttribute('data-phase', 'find');
}

test('a game’s name shows at once the names known, the kept lists and the guesses, and reads a list on press', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await setUp(page, DOWNLOADS_BUILD, { wiki: EXAMPLE_WIKI });

  // An address is still an address.
  await type(page, `${SITE}/test-valley`);
  await expect(page.getByTestId('library-add-box')).toHaveAttribute('data-typed', 'address');
  await expect(page.getByTestId('add-map-start')).toHaveText('Add');

  await find(page, 'test valley');
  // No site was asked: the Example Wiki's names, and the demo site's address made from the name.
  expect((await mock(page)).events).toEqual([]);
  const results = page.getByTestId('find-results');
  await expect(results.getByTestId('find-game')).toHaveCount(1);
  await expect(results.getByTestId('find-game')).toContainText('Test Valley');
  await expect(source(page, 'fixed', 'wiki')).toContainText('Example Wiki');
  await expect(source(page, 'fixed', 'wiki').getByTestId('find-source-holds')).toHaveText('Wiki');
  await expect(source(page, 'fixed', 'guide')).toContainText('Welcome to the isle');
  await expect(source(page, 'fixed', 'guide').getByTestId('find-source-holds')).toHaveText('Guide');
  const guess = source(page, 'guess', 'map');
  await expect(guess).toHaveAttribute('data-address', `${SITE}/test-valley`);
  await expect(guess.getByTestId('find-source-note')).toHaveText(
    'Its address was made from the name and was not checked.',
  );
  await expect(sources(page)).toHaveCount(3);

  // The demo site's list is not kept yet: its button says how it is read.
  const site = page.locator('[data-testid="find-site"][data-site="demo-maps:worlds"]');
  await expect(page.getByTestId('find-sites')).toContainText('Sites not asked yet');
  await expect(site.getByTestId('find-site-list-note')).toHaveText(
    'Its list is one page, opened in a window of this app.',
  );
  await site.getByTestId('find-site-list').click();
  await expect(flow(page)).toHaveAttribute('data-phase', 'find', { timeout: 30_000 });
  const opened = (await mock(page)).events.filter((e) => e.what === 'open');
  expect(opened.map((e) => e.url)).toEqual([CATALOGUE]);
  // Found in the list: its game page, beside the guess of another address.
  const listed = source(page, 'list', 'map');
  await expect(listed).toHaveAttribute('data-address', `${CATALOGUE}/test-valley`);
  await expect(site.getByTestId('find-site-update')).toHaveText('Update the list');
  await expect(site.getByTestId('find-site-list-note')).toContainText('Its list was read on');
  await expect(site.getByTestId('find-site-list-note')).toContainText(': 3 games.');

  // Kept: found again after a restart, with no request.
  await page.reload();
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');
  const before = (await mock(page)).events.length;
  await find(page, 'Valley');
  await expect(source(page, 'list', 'map')).toHaveAttribute(
    'data-address',
    `${CATALOGUE}/test-valley`,
  );
  // "Valley" is a part of the name: guesses are made from what was typed.
  await expect(source(page, 'guess', 'map')).toHaveAttribute('data-address', `${SITE}/valley`);
  expect((await mock(page)).events.length).toBe(before);
  expect(realErrors(errors)).toEqual([]);
});

test('adds a ticked map from what was found, with the pages found by words', async ({ page }) => {
  const errors = collectErrors(page);
  await setUp(page);
  await find(page, 'Test Valley');
  const guess = source(page, 'guess', 'map');
  await guess.getByTestId('find-source-tick').check();
  await page.getByTestId('find-add').click();
  const bar = page.getByTestId('found-adding');
  await expect(bar).toHaveAttribute('data-going', 'true');
  // Its steps as if its address had been pasted: its game page lists its pages to tick.
  await expect(flow(page)).toHaveAttribute('data-phase', 'choose', { timeout: 30_000 });
  const search = page.getByTestId('add-map-choose-search');
  await search.fill('east');
  await expect(page.getByTestId('add-map-choose-page')).toHaveCount(1);
  await expect(page.getByTestId('add-map-choose-page')).toContainText('East Field');
  // "Select" ticks what the search shows, and nothing else.
  const select = page.getByTestId('add-map-choose-select');
  await expect(select).toContainText('This search shows');
  await page.getByTestId('add-map-choose-select-none').click();
  await search.fill('');
  await expect(
    page.getByTestId('add-map-choose-page').filter({ hasText: 'East Field' }).getByRole('checkbox'),
  ).not.toBeChecked();
  await expect(
    page.getByTestId('add-map-choose-page').filter({ hasText: 'West Ridge' }).getByRole('checkbox'),
  ).toBeChecked();
  await search.fill('nothing like it');
  await expect(page.getByTestId('add-map-choose-none')).toHaveText(
    'No page matches “nothing like it”.',
  );
  await search.fill('');
  await page.getByTestId('add-map-choose-confirm').click();
  await expect(bar).toHaveAttribute('data-done', 'true', { timeout: 60_000 });
  await expect(bar.getByTestId('found-adding-head')).toHaveText('Added 1 of the 1 ticked.');
  await expect(bar.getByTestId('found-adding-row')).toHaveAttribute('data-state', 'added');
  // What was found shows again: the map is in the Library now.
  await expect(flow(page)).toHaveAttribute('data-phase', 'find');
  await expect(source(page, 'guess', 'map')).toHaveAttribute('data-in-library', 'true');
  await expect(source(page, 'guess', 'map').getByTestId('find-source-note')).toContainText(
    'Already in the Library.',
  );
  await bar.getByTestId('found-adding-close').click();
  await expect(bar).toHaveCount(0);
  expect(realErrors(errors)).toEqual([]);
});

test('Advanced folds the rest away and stays as it was left; this time’s settings count until Done', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await setUp(page);
  await type(page, `${SITE}/test-valley`);
  const box = page.getByTestId('library-add-box');
  const advanced = box.getByTestId('add-advanced');
  // Folded: saving as a job, measuring and the sites' lists of games are not shown.
  await expect(advanced).toHaveAttribute('data-open', 'false');
  await expect(box.getByTestId('add-map-save-job')).toHaveCount(0);
  await expect(box.getByTestId('add-map-browse-games')).toHaveCount(0);
  await expect(box.getByTestId('adding-defaults-line-text')).toHaveText(
    'Default settings: each site is read as its file says first, the pages that ticked pages link to are read too, a site that states no licence asks you, and you tick what is added.',
  );
  // "Change them for this time" opens Advanced.
  await box.getByTestId('adding-defaults-line-change').click();
  await expect(advanced).toHaveAttribute('data-open', 'true');
  // Saving as a job is offered where map images are downloaded.
  await expect(box.getByTestId('add-map-save-job')).toHaveCount(DOWNLOADS_BUILD ? 1 : 0);
  await expect(box.getByTestId('add-map-browse-games')).toBeVisible();
  await expect.poll(() => storedSetting(page, 'addingAdvanced')).toEqual({ add: true });

  // Everything listed is added, this time: no step of ticking.
  await box.getByTestId('this-time-take').selectOption('all');
  await expect(box.getByTestId('adding-defaults-line-text')).toHaveText(
    'For this time: everything listed is added.',
  );
  await page.getByTestId('add-map-start').click();
  await expect(flow(page)).toHaveAttribute('data-phase', 'run', { timeout: 30_000 });
  await expect(flow(page)).toHaveAttribute('data-run', 'finished', { timeout: 60_000 });
  await expect(page.getByTestId('add-map-choose')).toHaveCount(0);
  // Done forgets this time's settings; the part stays open after a restart.
  await flow(page).getByTestId('library-flow-close').click();
  await page.reload();
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');
  await type(page, `${SITE}/test-hills`);
  await expect(page.getByTestId('add-advanced')).toHaveAttribute('data-open', 'true');
  await expect(page.getByTestId('this-time-take')).toHaveValue('tick');
  expect(realErrors(errors)).toEqual([]);
});

test('the default settings change what the steps ask: every site as one looks, everything listed', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await setUp(page);
  await putSetting(page, 'addingDefaults', { look: 'every', take: 'all' });
  await find(page, 'Test Hills');
  // Every site is asked as one looks: the demo site's list is read without a press.
  await expect
    .poll(async () => (await mock(page)).events.filter((e) => e.what === 'open').map((e) => e.url))
    .toEqual([CATALOGUE]);
  await expect(flow(page)).toHaveAttribute('data-phase', 'find', { timeout: 30_000 });
  await expect(source(page, 'list', 'map')).toContainText('Test Hills');
  await expect(page.getByTestId('adding-defaults-line-text')).toHaveText(
    'Default settings: every site asked as you look; everything listed is added.',
  );
  // Everything listed is added: the world's one map, with no step of ticking.
  await source(page, 'list', 'map').getByTestId('find-source-tick').check();
  await page.getByTestId('find-add').click();
  const bar = page.getByTestId('found-adding');
  await expect(bar).toHaveAttribute('data-done', 'true', { timeout: 60_000 });
  await expect(bar.getByTestId('found-adding-row')).toHaveAttribute('data-state', 'added');
  expect((await mock(page)).events.filter((e) => e.what === 'open').map((e) => e.url)).toEqual([
    CATALOGUE,
    `${CATALOGUE}/test-hills/high-pass`,
  ]);
  expect(realErrors(errors)).toEqual([]);
});
