import { mkdir } from 'node:fs/promises';
import type { Page, Route } from '@playwright/test';
import { collectErrors } from './helpers';
import { expect, test } from './layout';

/**
 * One search over everything of a game and of its title, in the search of
 * Guides: the pages of the game (grouped by source, as before), the
 * locations of its maps, and each other source of the title with its
 * pages and locations. The title here is the made-up demo world and a copy
 * of it under another id whose pages have no contents of their own (a
 * source with a map, read as itself). With ATLAS_VIEWER_SHOTS set to a
 * folder, the tests also keep screenshots there, dark and light.
 */

test.use({ layout: 'standard', viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 });

const SHOTS = process.env.ATLAS_VIEWER_SHOTS;

async function shots(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  const folder = SHOTS.replace(/\/$/, '');
  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await page.screenshot({ path: `${folder}/${name}-${theme}.png`, animations: 'disabled' });
  }
  await page.evaluate(() => {
    delete document.documentElement.dataset.theme;
  });
}

const COPY = { id: 'isles-two', title: 'Atlas Demo World!' };

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

/** Serves the demo world and the copy, and keeps both under one title on this device. */
async function serveTitle(page: Page): Promise<void> {
  await page.route('**/packs/index.json', (route) =>
    route.fulfill({
      json: {
        packs: [
          { id: 'demo', url: 'packs/demo/', title: 'Atlas demo world' },
          { id: COPY.id, url: `packs/${COPY.id}/`, title: COPY.title },
        ],
      },
    }),
  );
  await page.route(`**/packs/${COPY.id}/**`, (route) => serveCopy(route));
}

async function serveCopy(route: Route): Promise<void> {
  const name = new URL(route.request().url()).pathname.split(`/packs/${COPY.id}/`)[1] ?? '';
  const response = await route.fetch({
    url: route.request().url().replace(`/packs/${COPY.id}/`, '/packs/demo/'),
  });
  if (!response.ok() || !name.endsWith('.json')) return route.fulfill({ response });
  // Its pages have no contents of their own: it is read as itself, not with the demo world.
  if (name === 'sections.json') return route.fulfill({ json: [] });
  const value = JSON.parse(
    (await response.text())
      .replaceAll('"demo:', `"${COPY.id}:`)
      .replaceAll('(demo:', `(${COPY.id}:`),
  ) as Record<string, unknown>;
  if (name === 'manifest.json') {
    const { homePage: _home, ...manifest } = value;
    return route.fulfill({
      json: { ...manifest, gameId: COPY.id, title: COPY.title, idMigrations: {} },
    });
  }
  return route.fulfill({ json: value });
}

/** Games › the demo world › Show with another game…: the copy, under one title. */
async function showUnderOneTitle(page: Page): Promise<void> {
  await page.getByTestId('section-games').click();
  const cards = page.getByTestId('games-view-cards');
  await expect(page.getByTestId('games-screen')).toBeVisible();
  if (await cards.isVisible()) await cards.click();
  await page
    .locator('[data-testid="game-row"][data-pack="demo"]')
    .getByTestId('show-with-another')
    .click();
  const form = page.getByTestId('title-form');
  await form.getByTestId('title-choice').filter({ hasText: COPY.title }).click();
  await form.getByTestId('title-name').fill('The Sundered Isle');
  await form.getByTestId('title-save').click();
  await expect(page.getByTestId('title-row')).toHaveCount(1);
}

test('finds pages, locations and the other sources of the title, grouped, and opens each where it is', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await serveTitle(page);
  await page.goto('./');
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');
  await showUnderOneTitle(page);

  // The map's search offers to search everything, in Guides.
  await page.getByTestId('section-map').click();
  await page.getByTestId('search-input').fill('waystone');
  const everything = page.getByTestId('search-everywhere');
  await expect(everything).toContainText('Search everything for “waystone”');
  await everything.click();
  await expect(page.getByTestId('guides-results')).toBeVisible();
  await expect(page.getByTestId('guides-search').first()).toHaveValue('waystone');

  // The pages of the game shown, as before.
  const results = page.getByTestId('guides-results');
  await expect(results.getByTestId('guides-result').first()).toContainText('Waystones');
  // Then the rest of everything: the game's own map, and the other source of the title.
  const groups = results.getByTestId('everywhere-group');
  await expect(groups).toHaveCount(2);
  await expect(groups.nth(0)).toHaveAttribute('data-source', 'demo');
  await expect(groups.nth(0).locator('h2')).toContainText('On the map');
  await expect(groups.nth(0).getByTestId('everywhere-place').first()).toContainText('waystone');
  const other = groups.nth(1);
  await expect(other).toHaveAttribute('data-source', COPY.id);
  await expect(other.getByTestId('everywhere-page').first()).toContainText('Waystones');
  await expect(other.getByTestId('everywhere-place').first()).toContainText('waystone');
  await shots(page, 'search-everything');

  // A location of the game shown opens on its map.
  const name = (await groups
    .nth(0)
    .getByTestId('everywhere-place')
    .first()
    .locator('.guides-result-title')
    .textContent())!.trim();
  await groups.nth(0).getByTestId('everywhere-place').first().locator('button').click();
  await expect(page.getByTestId('section-map')).toHaveAttribute('aria-current', /page|true/);
  await expect(
    page.locator('.touch-sheet, .touch-place, [data-testid="place-sheet"]').first(),
  ).toContainText(name);

  // A location of the other source opens that source, on its map.
  await page.getByTestId('section-guides').click();
  await page.getByTestId('guides-search').first().fill('waystone');
  await other.getByTestId('everywhere-place').first().locator('button').click();
  await expect(page.getByTestId('map-chip')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.title + location.hash)).not.toBe('');
  await expect(page.getByTestId('section-map')).toHaveAttribute('aria-current', /page|true/);
  expect(errors.filter((error) => !error.includes('404'))).toEqual([]);
});

test('with no title, it finds the locations of the game too, and says when nothing has the words', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await page.goto('./');
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');
  await page.getByTestId('section-guides').click();
  await page.getByTestId('guides-search').first().fill('bat roost');
  const results = page.getByTestId('guides-results');
  await expect(results.getByTestId('everywhere-results')).toBeVisible();
  await expect(results.getByTestId('everywhere-group')).toHaveCount(1);
  await expect(results.getByTestId('everywhere-place').first()).toContainText('Bat roost');
  await page.getByTestId('guides-search').first().fill('nothing has these words');
  await expect(results.getByTestId('everywhere-results')).toHaveAttribute('data-ready', 'true');
  await expect(results.getByTestId('everywhere-group')).toHaveCount(0);
  await expect(results.locator('.guides-lead').first()).toContainText('No page has');
  expect(errors).toEqual([]);
});
