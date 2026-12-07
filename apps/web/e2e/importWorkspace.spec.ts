import type { Page } from '@playwright/test';
import { collectErrors, openAdd, showImportPane, showSettingsTopic } from './helpers';
import { expect, test } from './layout';
import { DOWNLOADS_BUILD, EXAMPLE_WIKI, WIKI, mock, realErrors, setUp } from './fakeShell';

/**
 * The Import workspace of the Importer: the switch at the top with a rail
 * for each workspace, the status chip, Imports with an import's five tabs,
 * and Settings with its menu at the side and its search.
 */
test.use({ layout: 'standard' });
test.skip(
  !DOWNLOADS_BUILD,
  'The Import workspace has these screens only in a build with downloads.',
);

const view = (page: Page) => page.getByTestId('import-view');

/** Adds the wiki's page Welcome, following no links, and leaves the steps by Done. */
async function addWelcome(page: Page) {
  await openAdd(page);
  await page.getByTestId('add-map-url').fill(`${WIKI}/Contents`);
  await page.getByTestId('add-map-url').press('Enter');
  const flow = page.getByTestId('library-flow');
  await expect(flow).toHaveAttribute('data-phase', 'choose', { timeout: 30_000 });
  await page
    .getByTestId('add-map-choose-page')
    .filter({ hasText: 'Welcome' })
    .getByRole('checkbox')
    .check();
  await flow.getByTestId('follow-links-ticked').click();
  await page.getByTestId('add-map-choose-confirm').click();
  await expect(flow).toHaveAttribute('data-run', 'finished', { timeout: 30_000 });
  await flow.getByTestId('library-flow-close').click();
}

test('the switch at the top shows the Import workspace or the Library, each with its rail', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await setUp(page, true, { wiki: EXAMPLE_WIKI });
  const shown = page.getByTestId('workspace-switch');
  await expect(shown).toHaveAttribute('data-value', 'library');
  await expect(page.getByTestId('section-guides')).toBeVisible();
  await expect(page.getByTestId('section-add')).toHaveCount(0);

  // Import: its rail lists Add, Imports, Downloads and Site rules, and not the Library's sections.
  await page.getByTestId('workspace-import').click();
  await expect(shown).toHaveAttribute('data-value', 'import');
  for (const pane of ['add', 'imports', 'downloads', 'siterules']) {
    await expect(page.getByTestId(`section-${pane}`)).toBeVisible();
  }
  await expect(page.getByTestId('section-guides')).toHaveCount(0);
  await expect(page.getByTestId('section-settings')).toBeVisible();
  await expect(page.getByTestId('import-workspace')).toHaveAttribute('data-pane', 'add');

  // The status chip says nothing is read, and opens Downloads.
  const chip = page.getByTestId('all-downloads');
  await expect(chip).toContainText('Nothing is being read');
  await expect(chip).toHaveAttribute('data-reading', '0');
  await chip.click();
  await expect(page.getByTestId('import-workspace')).toHaveAttribute('data-pane', 'downloads');
  await expect(page.getByTestId('downloads-empty')).toBeVisible();

  // The Library and back: the Import workspace is where it was left.
  await page.getByTestId('workspace-library').click();
  await expect(shown).toHaveAttribute('data-value', 'library');
  await expect(page.getByTestId('section-add')).toHaveCount(0);
  await page.getByTestId('workspace-import').click();
  await expect(page.getByTestId('import-workspace')).toHaveAttribute('data-pane', 'downloads');

  // Nothing was asked of any site by looking around.
  expect((await mock(page)).events.filter((e) => e.what === 'fetch' || e.what === 'open')).toEqual(
    [],
  );
  expect(realErrors(errors)).toEqual([]);
});

test('an import opens on Overview, with five tabs; its site chip opens Site settings', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await setUp(page, true, { wiki: EXAMPLE_WIKI });
  await addWelcome(page);

  // Done leads to Imports, on the import just added, on Overview.
  await expect(page.getByTestId('import-workspace')).toHaveAttribute('data-pane', 'imports');
  await expect(view(page)).toHaveAttribute('data-pack', 'example-wiki');
  await expect(view(page)).toHaveAttribute('data-tab', 'overview');
  await expect(view(page).getByTestId('import-kind')).toHaveText('Wiki');
  await expect(page.getByTestId('import-stages')).toBeVisible();
  await expect(page.getByTestId('import-pages-card')).toContainText('Read');
  for (const tab of ['overview', 'pages', 'pictures', 'site', 'activity']) {
    await expect(page.getByTestId(`import-tab-${tab}`)).toBeVisible();
  }

  // The list of imports, with its filters.
  const rows = page.getByTestId('import-row');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveAttribute('data-pack', 'example-wiki');
  await page.getByTestId('imports-filter-reading').click();
  await expect(rows).toHaveCount(0);
  await expect(page.getByTestId('imports-none')).toBeVisible();
  await page.getByTestId('imports-filter-all').click();
  await expect(rows).toHaveCount(1);

  // Pages: the wiki's pages to tick, with "Also read" in one row above them.
  await page.getByTestId('import-tab-pages').click();
  await expect(view(page)).toHaveAttribute('data-tab', 'pages');
  await expect(view(page).getByTestId('wiki-screen')).toBeVisible();
  const also = view(page).getByTestId('follow-links');
  await expect(also).toContainText('Also read');
  expect((await also.boundingBox())!.height).toBeLessThan(80);

  // The site chip under the title is the shortcut to its site's settings.
  await page.getByTestId('import-site-chip').click();
  await expect(view(page)).toHaveAttribute('data-tab', 'site');
  await expect(page.getByTestId('import-panel-site')).toBeVisible();

  // The other screens of the rail leave the import as it is.
  await showImportPane(page, 'downloads');
  await showImportPane(page, 'imports');
  await expect(view(page)).toHaveAttribute('data-pack', 'example-wiki');
  expect(realErrors(errors)).toEqual([]);
});

test('Settings lists its topics in a menu at the side, and finds a setting by its words', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await setUp(page, true, { wiki: EXAMPLE_WIKI });
  await page.getByTestId('workspace-import').click();
  await page.getByTestId('section-settings').click();
  const settings = page.getByTestId('settings-screen');
  await expect(settings).toBeVisible();

  // One topic at a time.
  await showSettingsTopic(page, 'adding');
  await expect(page.getByTestId('settings-topic-adding')).toBeVisible();
  await expect(page.getByTestId('settings-topic-look')).toBeHidden();
  await showSettingsTopic(page, 'answers');
  await expect(page.getByTestId('settings-topic-answers')).toBeVisible();
  await expect(page.getByTestId('settings-topic-adding')).toBeHidden();

  // The search keeps the topics that hold the words, and says when none does.
  const find = page.getByTestId('settings-find');
  await find.fill('refus');
  await expect(page.getByTestId('settings-menu-answers')).toBeVisible();
  await expect(page.getByTestId('settings-menu-look')).toHaveCount(0);
  await find.fill('no such setting anywhere');
  await expect(page.getByTestId('settings-none')).toBeVisible();
  await find.fill('');
  await expect(page.getByTestId('settings-menu-look')).toBeVisible();

  // Site rules has its own screen in the Import workspace: the menu leads there.
  await page.getByTestId('settings-menu-sites').click();
  await expect(page.getByTestId('import-workspace')).toHaveAttribute('data-pane', 'siterules');
  await expect(page.getByTestId('settings-sites')).toBeVisible();
  expect(realErrors(errors)).toEqual([]);
});
