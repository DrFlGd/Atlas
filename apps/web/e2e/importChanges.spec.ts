import type { Page } from '@playwright/test';
import { collectErrors, openAdd, openImport, showImportPane } from './helpers';
import { expect, test } from './layout';
import { DOWNLOADS_BUILD, EXAMPLE_WIKI, WIKI, mock, realErrors, setMock, setUp } from './fakeShell';

/**
 * "Check for changes" on an import (item 9 for 1.0): the made-up Example
 * Wiki answers its pages with an `ETag`, and a 304 when the app sends it
 * back; the check asks each page only if it changed, reads only the page
 * that changed and the new one, and asks before it leaves out a page gone.
 */
test.use({ layout: 'standard' });
test.skip(!DOWNLOADS_BUILD, 'Only a build with downloads reads sites, and so checks them.');

/** Adds the wiki's pages Welcome, Bells and Gates, following no links, and leaves the steps by Done. */
async function addBasics(page: Page) {
  await openAdd(page);
  await page.getByTestId('add-map-url').fill(`${WIKI}/Contents`);
  await page.getByTestId('add-map-url').press('Enter');
  const flow = page.getByTestId('library-flow');
  await expect(flow).toHaveAttribute('data-phase', 'choose', { timeout: 30_000 });
  for (const title of ['Welcome', 'Bells', 'Gates']) {
    await page
      .getByTestId('add-map-choose-page')
      .filter({ has: page.getByText(title, { exact: true }) })
      .getByRole('checkbox')
      .check();
  }
  await flow.getByTestId('follow-links-ticked').click();
  await page.getByTestId('add-map-choose-confirm').click();
  await expect(flow).toHaveAttribute('data-run', 'finished', { timeout: 60_000 });
  await flow.getByTestId('library-flow-close').click();
}

const fetchesOf = async (page: Page, from: number, slug: string) =>
  (await mock(page)).events
    .slice(from)
    .filter((event) => event.what === 'fetch' && event.url === `${WIKI}/${slug}`).length;

test('Check for changes asks each page only if it changed, reads only what changed, and asks before leaving out a page gone', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await setUp(page, true, { wiki: EXAMPLE_WIKI });
  await addBasics(page);
  const view = await openImport(page, 'example-wiki');
  const card = view.getByTestId('import-changes');
  await expect(card).toContainText('Not checked yet');
  await expect(card.getByTestId('import-changes-note')).toContainText('reads only those');

  // The site changes: one page is edited, one is gone, one is new in its contents.
  await setMock(page, {
    wikiEdits: {
      Bells: { body: 'Ring every bell twice.' },
      Gates: 'gone',
      Docks: { title: 'Docks', body: 'Boats tie up here.', listUnder: 'Basics' },
    },
  });
  const from = (await mock(page)).events.length;
  await card.getByTestId('import-check-changes').click();
  await expect(card.getByTestId('import-changes-line')).toHaveText(
    '1 changed, 1 new, 1 gone, 1 unchanged',
    { timeout: 90_000 },
  );
  await expect(card).toContainText('Asked the site for each page only if it changed.');

  // Each page read before was asked with the ETag the wiki gave it; Welcome answered 304.
  const shell = await mock(page);
  expect(shell.conditional.map((one) => one.url).sort()).toEqual(
    [`${WIKI}/Bells`, `${WIKI}/Gates`, `${WIKI}/Welcome`].sort(),
  );
  expect(shell.conditional.every((one) => one.ifNoneMatch?.startsWith('"'))).toBe(true);
  // Welcome was not read again; Bells was asked once and its answer used as it came; Docks was read.
  expect(await fetchesOf(page, from, 'Welcome')).toBe(1);
  expect(await fetchesOf(page, from, 'Bells')).toBe(1);
  expect(await fetchesOf(page, from, 'Docks')).toBe(1);
  // Pages listed before and never read are not new: they were not read.
  expect(await fetchesOf(page, from, 'Harbour')).toBe(0);

  // The lists, by title.
  await card.getByTestId('import-changes-changed').locator('summary').click();
  await expect(card.getByTestId('import-changes-changed')).toContainText('Bells');
  await card.getByTestId('import-changes-new').locator('summary').click();
  await expect(card.getByTestId('import-changes-new')).toContainText('Docks');
  await expect(card.getByTestId('import-changes-gone')).toContainText('Gates');

  // The activity log keeps the counts.
  expect(shell.reports.some((report) => report.outcome === 'changes-checked')).toBe(true);

  // The page gone stays until the person says to leave it out.
  await card.getByTestId('import-changes-gone-leave').click();
  await expect(card.getByTestId('import-changes-gone-ask')).toContainText(
    'Leave out 1 page the site no longer has?',
  );
  await card.getByTestId('import-changes-gone-confirm').click();
  await expect(card.getByTestId('import-changes-gone')).toHaveCount(0);

  // Downloads keeps the check as a job of the site, with what it found.
  await showImportPane(page, 'downloads');
  const job = page.getByTestId('saved-job').filter({ hasText: 'check for changes' });
  await expect(job.getByTestId('saved-job-last')).toContainText(
    '1 changed, 1 new, 1 gone, 1 unchanged',
  );
  expect(realErrors(errors)).toEqual([]);
});

test('Check all my games starts one check for each site, from Downloads', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await setUp(page, true, { wiki: EXAMPLE_WIKI });
  await addBasics(page);
  await showImportPane(page, 'downloads');
  await page.getByTestId('check-all-games').click();
  const job = page.getByTestId('saved-job').filter({ hasText: 'check for changes' });
  await expect(job).toHaveCount(1);
  // Nothing changed: every page answered 304, and nothing was read again.
  await expect(job.getByTestId('saved-job-last')).toContainText(
    '0 changed, 0 new, 0 gone, 3 unchanged',
    { timeout: 90_000 },
  );
  expect(realErrors(errors)).toEqual([]);
});
