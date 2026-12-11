import type { Page } from '@playwright/test';
import { collectErrors, openAdd, showImportPane, showSettingsTopic } from './helpers';
import { expect, test } from './layout';
import { DOWNLOADS_BUILD, EXAMPLE_WIKI, WIKI, mock, realErrors, setUp, url } from './fakeShell';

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

/** The made-up Harbour Wiki, whose rules file comes with the made-up "Other wikis" importer. */
const HARBOUR = {
  headings: [{ title: 'The harbour', pages: ['Quay', 'Boats'] }],
  pages: {
    Quay: {
      title: 'Quay',
      body: 'The quay is made of grey stone.',
      links: ['Boats'],
      licence: 'https://creativecommons.org/licenses/by-sa/3.0/',
    },
    Boats: {
      title: 'Boats',
      body: 'Two oars each.',
      licence: 'https://creativecommons.org/licenses/by-sa/3.0/',
    },
  },
};

/** Adds the Harbour Wiki's page Quay, read by itself, and leaves the steps by Done. */
async function addQuay(page: Page) {
  await openAdd(page);
  await page.getByTestId('add-map-url').fill('https://harbour.example.net/wiki/Contents');
  await page.getByTestId('add-map-url').press('Enter');
  const flow = page.getByTestId('library-flow');
  await expect(flow).toHaveAttribute('data-phase', /^(choose|how)$/, { timeout: 30_000 });
  if ((await flow.getAttribute('data-phase')) === 'how') {
    await flow.getByTestId('add-how-go').click();
    await expect(flow).toHaveAttribute('data-phase', 'choose', { timeout: 30_000 });
  }
  await page
    .getByTestId('add-map-choose-page')
    .filter({ hasText: 'Quay' })
    .getByRole('checkbox')
    .check();
  await page.getByTestId('add-map-choose-confirm').click();
  await expect(flow).toHaveAttribute('data-run', 'finished', { timeout: 30_000 });
  await flow.getByTestId('library-flow-close').click();
  await expect(view(page)).toHaveAttribute('data-pack', /harbour/);
}

/**
 * The choices of the form's selects that do not fit in their select, as
 * "field: words": a select shows its choice on one line, cut at its edge.
 */
const cutChoices = (page: Page) =>
  page.getByTestId('rules-form-setting').evaluateAll((settings) => {
    const measure = document.createElement('canvas').getContext('2d')!;
    const cut: string[] = [];
    for (const setting of settings) {
      const select = setting.querySelector('select');
      if (!select) continue;
      const style = getComputedStyle(select);
      measure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const room =
        select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      for (const option of select.options) {
        if (measure.measureText(option.text).width > room) {
          cut.push(`${(setting as HTMLElement).dataset.field ?? ''}: ${option.text}`);
        }
      }
    }
    return cut;
  });

/** The width of each setting's control in the form, by its field. */
const controlWidths = (page: Page) =>
  page.getByTestId('rules-form-setting').evaluateAll((settings) =>
    settings.map((setting) => {
      const control = setting.querySelector(
        'select, textarea, input:not([type="radio"]):not([type="checkbox"]), .rules-form-ticks, .follow-links-options',
      );
      return {
        field: (setting as HTMLElement).dataset.field ?? '',
        width: control ? control.getBoundingClientRect().width : 0,
      };
    }),
  );

test('Site settings gives every setting room for its control, at a laptop’s window sizes and narrower', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1600, height: 930 });
  await setUp(page, true, { others: { 'harbour.example.net': HARBOUR } });
  await addQuay(page);
  await page.getByTestId('import-tab-site').click();
  const form = page.getByTestId('rules-form');
  await expect(form).toHaveClass(/rules-form-rows/);
  const licence = form.locator('[data-testid="rules-form-setting"][data-field="site.licence"]');
  const name = licence.locator('legend');
  const choices = licence.locator('.follow-links-options');
  await expect(choices.locator('.follow-links-option')).toHaveCount(6);

  for (const [width, height] of [
    [1600, 930],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    // The licence's choices read in lines, not a word to a line (they were about 100 pixels wide).
    const options = await choices
      .locator('.follow-links-option')
      .evaluateAll((all) => all.map((one) => one.getBoundingClientRect().width));
    expect(Math.min(...options), `licence choices at ${width}`).toBeGreaterThan(320);
    // Its name at the left of its choices, on the line of the first.
    const nameBox = (await name.boundingBox())!;
    const choicesBox = (await choices.boundingBox())!;
    expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(choicesBox.x);
    expect(Math.abs(nameBox.y - choicesBox.y)).toBeLessThan(12);
    // Every other setting too: a number box is the narrowest, at 9 characters or so.
    for (const { field, width: wide } of await controlWidths(page)) {
      expect(wide, `${field} at ${width}`).toBeGreaterThan(140);
    }
    // Every choice of a select shows whole, not cut at its edge.
    expect(await cutChoices(page), `choices cut at ${width}`).toEqual([]);
  }

  // Too narrow for names beside the controls: each name goes above its control, at full width.
  await page.setViewportSize({ width: 1040, height: 760 });
  const nameBox = (await name.boundingBox())!;
  const choicesBox = (await choices.boundingBox())!;
  expect(nameBox.y + nameBox.height).toBeLessThanOrEqual(choicesBox.y + 1);
  expect(Math.abs(nameBox.x - choicesBox.x)).toBeLessThan(2);
  for (const { field, width: wide } of await controlWidths(page)) {
    expect(wide, `${field} at 1040`).toBeGreaterThan(140);
  }
  expect(await cutChoices(page), 'choices cut at 1040').toEqual([]);
  expect(realErrors(errors)).toEqual([]);
});

test('More on an import opens its menu there: the Import workspace stays, and Esc closes it', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.setViewportSize({ width: 1600, height: 930 });
  await setUp(page, true, { others: { 'harbour.example.net': HARBOUR } });
  await addQuay(page);
  const shown = page.getByTestId('workspace-switch');
  const more = view(page).getByTestId('import-more');
  const menu = view(page).getByTestId('library-more-menu');
  await expect(more).toHaveAttribute('aria-expanded', 'false');

  // More opens its menu under the button, in the import: nothing goes to the Library.
  await more.click();
  await expect(menu).toBeVisible();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await expect(shown).toHaveAttribute('data-value', 'import');
  await expect(page.getByTestId('import-workspace')).toHaveAttribute('data-pane', 'imports');
  await expect(page.getByTestId('library')).toHaveCount(0);
  await expect(menu.getByTestId('game-tags')).toBeVisible();
  await expect(menu.getByTestId('delete-pack')).toBeVisible();
  const moreBox = (await more.boundingBox())!;
  const menuBox = (await menu.boundingBox())!;
  expect(menuBox.y).toBeGreaterThanOrEqual(moreBox.y + moreBox.height - 8);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(moreBox.x + moreBox.width + 1);

  // Esc closes it; More again opens it, and pressing More once more closes it.
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await more.click();
  await expect(menu).toBeVisible();
  await more.click();
  await expect(menu).toHaveCount(0);

  // A row that asks first asks here, under the head; Cancel leaves the import as it was.
  await more.click();
  await menu.getByTestId('delete-pack').click();
  await expect(menu).toHaveCount(0);
  const confirm = view(page).getByTestId('import-confirm');
  await expect(confirm).toContainText('Delete the wiki');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);

  // Tags open their dialog over the import.
  await more.click();
  await menu.getByTestId('game-tags').click();
  await expect(page.getByRole('dialog')).toContainText('Tags of');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(shown).toHaveAttribute('data-value', 'import');
  await expect(view(page)).toHaveAttribute('data-pack', /harbour/);

  // A tab closes the menu.
  await more.click();
  await page.getByTestId('import-tab-activity').click();
  await expect(menu).toHaveCount(0);

  // Checking a wiki for changes speaks of its pages, not of maps, here and on Add.
  await more.click();
  const check = menu.getByTestId('update-pack');
  await expect(check).toContainText('lists its pages to refresh or add');
  await check.click();
  await expect(page.getByTestId('import-workspace')).toHaveAttribute('data-pane', 'add');
  await expect(page.getByTestId('add-map-choose')).toContainText(
    'Choose the pages to refresh or add.',
    { timeout: 30_000 },
  );
  // The steps say the address was read: the address box shows which one.
  await expect(page.getByTestId('add-stages').locator('li').first()).toContainText(
    'Done: the address was read.',
  );
  await expect(page.getByTestId('add-map-url')).toHaveValue(/^https:\/\/harbour\.example\.net\//);
  expect(realErrors(errors)).toEqual([]);
});

test('while steps of adding are shown, the other ways say to press Done first; a map added says Done', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await setUp(page, true, { wiki: EXAMPLE_WIKI, others: { 'harbour.example.net': HARBOUR } });
  await openAdd(page);
  const flow = page.getByTestId('library-flow');
  const several = page.getByTestId('add-way-several');
  await expect(several).toBeEnabled();

  // A site's limits say where they come from: its rules file, or its importer when none names it.
  const from = page.getByTestId('add-limits-from');
  await page.getByTestId('add-map-url').fill('https://harbour.example.net/wiki/Quay');
  await expect(from).toHaveText('From the rules file for Harbour Wiki.');
  // Its link says where it goes: the file in Site rules (nothing of the site is imported yet,
  // so there is no import with a Site settings tab to go to).
  const rules = page.getByTestId('add-site-settings');
  await expect(rules).toHaveText('Open in Site rules');
  await rules.click();
  await expect(page.getByTestId('import-workspace')).toHaveAttribute('data-pane', 'siterules');
  await expect(page.locator('[data-testid="site-row"][data-focused="true"]')).toContainText(
    'harbour.example.net',
  );
  await openAdd(page);
  // A map site read one window at a time: "1 window", not "1 windows".
  await page.getByTestId('add-map-url').fill(url('test-valley', 'east-field'));
  await expect(page.getByTestId('add-limit-at-once')).toHaveText(/^1\s*window at a time$/);
  await expect(from).toHaveText(
    'Set by the importer Demo map site: no rules file names this site.',
  );

  // Added: the steps say it is done, without a count of pages a map does not have.
  await page.getByTestId('add-map-url').press('Enter');
  await expect(flow).toHaveAttribute('data-phase', 'done', { timeout: 30_000 });
  const read = page.getByTestId('add-stages').locator('li').nth(1);
  await expect(read).toContainText('Done.');
  await expect(read).not.toContainText('0 pages');

  // The other ways cannot be chosen until Done, and say so.
  for (const way of ['several', 'list', 'file']) {
    const tab = page.getByTestId(`add-way-${way}`);
    await expect(tab).toBeDisabled();
    await expect(tab).toHaveAttribute('title', 'Press Done first to add another way');
  }
  // Done leaves the steps, for the map's import. Its Overview and its Pictures agree: this
  // stand-in shell lists no layer with a remote source, so it has no map images to download.
  await flow.getByTestId('library-flow-close').click();
  await expect(view(page)).toHaveAttribute('data-tab', 'overview');
  await expect(view(page).getByTestId('import-kind')).toHaveText('Maps');
  await expect(page.getByTestId('import-stages').locator('[data-stage="pictures"]')).toContainText(
    'None to download',
  );
  await page.getByTestId('import-tab-pictures').click();
  await expect(page.getByTestId('import-no-pictures')).toBeVisible();
  // Back on Add, every way can be chosen again.
  await openAdd(page);
  await expect(several).toBeEnabled();
  await several.click();
  await expect(flow).toHaveAttribute('data-way', 'several');
  expect(realErrors(errors)).toEqual([]);
});

test('a wiki’s pages read are counted alike in the Library and in Imports', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await setUp(page, true, { wiki: EXAMPLE_WIKI });
  // Welcome and the pages it links to: two of them are in no contents.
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
  await flow.getByTestId('follow-links-linked').click();
  await page.getByTestId('add-map-choose-confirm').click();
  await expect(flow).toHaveAttribute('data-run', 'finished', { timeout: 30_000 });
  await flow.getByTestId('library-flow-close').click();

  await showImportPane(page, 'imports');
  const line = page
    .locator('[data-testid="import-row"][data-pack="example-wiki"]')
    .getByTestId('import-row-state');
  await expect(line).toContainText('5 of 8 pages read');
  await page.getByTestId('workspace-library').click();
  await expect(
    page
      .locator('[data-testid="library-game"][data-pack="example-wiki"]')
      .getByTestId('library-status'),
  ).toHaveText('5 of 8 pages read');
  expect(realErrors(errors)).toEqual([]);
});

test('Refusals and errors shows its whole table, without a hidden part to scroll to', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await setUp(page, true, {});
  await page.getByTestId('workspace-import').click();
  await page.getByTestId('section-settings').click();
  await showSettingsTopic(page, 'answers');
  const wrap = page.locator('.answers-table-wrap');
  for (const [width, height] of [
    [1600, 930],
    [1280, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(wrap).toBeVisible();
    const { shown, whole } = await wrap.evaluate((box) => ({
      shown: box.clientWidth,
      whole: box.scrollWidth,
    }));
    expect(whole, `at ${width}`).toBeLessThanOrEqual(shown + 1);
  }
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

test('an address on a site with no rules file offers the set-up, which asks with drawings', async ({
  page,
}) => {
  const errors = collectErrors(page);
  // The importer that reads sites by rules files is the one that sets a site up.
  await setUp(page, true, {
    others: {
      'harbour.example.net': {
        headings: [{ title: 'The harbour', pages: ['Quay'] }],
        pages: { Quay: { title: 'Quay', body: 'The quay is made of grey stone.' } },
      },
    },
  });
  await openAdd(page);
  await page.getByTestId('add-map-url').fill('https://tides.example.com/guide/start');
  const line = page.getByTestId('add-site-line');
  await expect(line).toHaveAttribute('data-known', 'false');
  await line.getByTestId('add-site-set-up').click();

  // The set-up fills the window: its steps at the left, one question at a time.
  const setup = page.getByTestId('site-setup');
  await expect(setup).toBeVisible();
  await expect(setup).toContainText('tides.example.com');
  await expect(setup.getByTestId('site-setup-at')).toHaveText(/^Step 1 of \d+$/);
  // Nothing is opened by itself: the page is looked at only when asked.
  expect((await mock(page)).events.filter((e) => e.url?.includes('tides.example.com'))).toEqual([]);
  await setup.getByTestId('site-setup-next').click();
  await expect(setup.getByTestId('site-setup-at')).toHaveText(/^Step 2 of \d+$/);

  // What the site is: three choices, each a drawing with its words.
  for (const type of ['wiki', 'guide', 'map']) {
    await expect(setup.getByTestId(`site-setup-type-${type}`).locator('svg')).toBeVisible();
  }
  const guide = setup.getByTestId('site-setup-type-guide');
  await guide.click();
  await expect(guide).toHaveAttribute('data-checked', 'true');
  await expect(guide.getByRole('radio')).toBeChecked();
  await expect(setup.getByTestId('site-setup-type-wiki')).toHaveAttribute('data-checked', 'false');
  // By keyboard too: the arrows move among the choices.
  await guide.getByRole('radio').press('ArrowRight');
  await expect(setup.getByTestId('site-setup-type-map').getByRole('radio')).toBeChecked();

  await setup.getByTestId('site-setup-close').click();
  await expect(setup).toBeHidden();
  expect(realErrors(errors)).toEqual([]);
});

test('a site’s whole list is read from its own tab, which stays shown, and lists its games to tick', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await setUp(page, true, { wiki: EXAMPLE_WIKI });
  await openAdd(page);
  const flow = page.getByTestId('library-flow');
  await page.getByTestId('add-way-list').click();
  await expect(flow).toHaveAttribute('data-way', 'list');
  const list = page.getByTestId('bulk-jobs-sites');
  await expect(list.getByTestId('bulk-jobs-sites-empty')).toBeVisible();

  // Reading the list is no import yet: the tab stays, and says what is being read.
  await list.getByTestId('bulk-jobs-site-read').click();
  await expect(list.getByTestId('bulk-jobs-reading')).toBeVisible();
  await expect(flow).toHaveAttribute('data-way', 'list');
  const tiles = list.getByTestId('bulk-jobs-candidates').locator('.sitelist-tile');
  await expect(tiles.first()).toBeVisible({ timeout: 60_000 });
  await expect(flow).toHaveAttribute('data-way', 'list');
  await expect(list.getByTestId('bulk-jobs-reading')).toHaveCount(0);

  // Nothing is ticked at first; a game ticked is one job.
  await expect(list.getByTestId('bulk-jobs-ticked')).toContainText('0 jobs ticked');
  await tiles.first().click();
  await expect(list.getByTestId('bulk-jobs-ticked')).toContainText('1 job ticked');
  expect(realErrors(errors)).toEqual([]);
});

/** Where the screenshots of the steps of adding go: ATLAS_ADD_SHOTS, or beside the other test results. */
const ADD_SHOTS = process.env.ATLAS_ADD_SHOTS ?? 'test-results/add-steps';

test('step 2 shows what the address typed has, and step 3 speaks of what is added', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors = collectErrors(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await setUp(page, true, { wiki: EXAMPLE_WIKI });
  await openAdd(page);
  const flow = page.getByTestId('library-flow');
  const what = page.getByTestId('add-step-what');
  const after = page.getByTestId('add-step-after');
  await expect(what.getByTestId('add-what-empty')).toBeVisible();

  // A wiki's contents: step 2 says what it is and how its pages are listed, nothing read yet.
  await page.getByTestId('add-map-url').fill(`${WIKI}/Contents`);
  const address = what.getByTestId('add-what-address');
  await expect(address).toHaveAttribute('data-holds', 'wiki');
  await expect(address).toHaveAttribute('data-reads', 'game');
  await expect(address).toContainText('A wiki’s contents, which lists its pages');
  await expect(what.getByTestId('add-what-list-pages')).toHaveText('List what it has');
  // Step 3 speaks of the wiki's pictures, not of a map's images.
  await expect(after.getByTestId('this-time-pictures')).toContainText('The wiki’s pictures');
  await expect(after.getByTestId('this-time-downloadImages')).toHaveCount(0);
  await expect(after).not.toContainText('map’s images');
  await expect(after).not.toContainText('map images');
  await expect(page.getByTestId('add-stages')).toContainText('The wiki’s pictures');
  expect((await mock(page)).events.filter((e) => e.url?.includes('/Contents'))).toEqual([]);
  await what.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${ADD_SHOTS}/1-wiki-steps-2-and-3.png` });
  await what.screenshot({ path: `${ADD_SHOTS}/2-wiki-step-2.png` });
  await after.screenshot({ path: `${ADD_SHOTS}/3-wiki-step-3.png` });

  // A map page: one page, nothing to tick, and the map's images.
  await page.getByTestId('add-map-url').fill(url('test-valley', 'east-field'));
  await expect(address).toHaveAttribute('data-holds', 'map');
  await expect(address).toHaveAttribute('data-reads', 'page');
  await expect(what.getByTestId('add-what-next')).toContainText('nothing to tick');
  await expect(after.getByTestId('this-time-downloadImages')).toHaveCount(1);
  await expect(after).toContainText('Download the map’s images');

  // A tool of the wiki, which its importer refuses: step 2 says why before anything is pressed.
  await page.getByTestId('add-map-url').fill('https://wiki.example.org/tools/planner');
  await expect(address).toHaveAttribute('data-refused', 'true');
  await expect(address.getByTestId('add-what-refused')).toContainText('is a tool of Example Wiki');
  await expect(what.getByTestId('add-what-next')).toHaveCount(0);
  await what.screenshot({ path: `${ADD_SHOTS}/4-tool-step-2.png` });

  // Listing the wiki's pages: they take step 2's place.
  await page.getByTestId('add-map-url').fill(`${WIKI}/Contents`);
  await what.getByTestId('add-what-list-pages').click();
  await expect(flow).toHaveAttribute('data-phase', 'choose', { timeout: 30_000 });
  await expect(what.getByTestId('add-map-choose-page').first()).toBeVisible();
  expect(realErrors(errors)).toEqual([]);
});
