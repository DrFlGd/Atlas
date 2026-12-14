import type { Page } from '@playwright/test';
import { collectErrors, openAdd, putSetting, showImportPane, showSettingsTopic } from './helpers';
import { expect, test } from './layout';
import { DOWNLOADS_BUILD, EXAMPLE_WIKI, WIKI, mock, realErrors, setUp } from './fakeShell';

/**
 * The safety net: a part that stops working alone ("This part stopped
 * working", Reload it), errors written to the activity log with their
 * screen, "Save a problem report…", the earlier copy of an import and the
 * room games take (Storage).
 */
test.use({ layout: 'standard' });

/** Errors of the page other than the made-up ones these tests cause. */
const otherErrors = (errors: string[]) =>
  realErrors(errors).filter((e) => !/Made-up error|made-up rejection/u.test(e));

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
  await expect(page.getByTestId('import-view')).toHaveAttribute('data-pack', 'example-wiki');
}

/** Sets part of the fake shell's safety state. */
async function patchSafety(page: Page, patch: Record<string, unknown>) {
  await page.evaluate((change) => {
    const shell = (window as unknown as { __mockShell: { safety: Record<string, unknown> } })
      .__mockShell;
    Object.assign(shell.safety, change);
  }, patch);
}

test('a part that stops working shows Reload it while the rest keeps working', async ({ page }) => {
  const errors = collectErrors(page);
  await setUp(page, DOWNLOADS_BUILD);
  await page.evaluate(() => {
    sessionStorage.setItem('atlas:break-part', 'Lists');
  });
  await page.getByTestId('section-lists').click();
  const stopped = page.getByTestId('section-stopped');
  await expect(stopped).toBeVisible();
  await expect(stopped).toHaveAttribute('data-part', 'Lists');
  await expect(stopped).toContainText('This part stopped working');
  await expect(stopped.getByTestId('section-reload')).toHaveText('Reload it');
  await expect(stopped.getByTestId('problem-report')).toHaveText('Save a problem report…');

  // The error is in the activity log, with the part it came from.
  await expect
    .poll(async () => (await mock(page)).safety.logged.map((one) => one.screen))
    .toContain('Lists');
  const logged = (await mock(page)).safety.logged.find((one) => one.screen === 'Lists');
  expect(logged?.message).toContain('Made-up error in Lists');

  // The rest keeps working: the map is still there, and Progress opens.
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');
  await page.getByTestId('section-progress').click();
  await expect(page.getByTestId('section-stopped')).toHaveCount(0);

  // Back on Lists, once the error is gone, Reload it draws it afresh.
  await page.getByTestId('section-lists').click();
  await expect(page.getByTestId('section-stopped')).toBeVisible();
  await page.evaluate(() => {
    sessionStorage.removeItem('atlas:break-part');
  });
  await page.getByTestId('section-reload').click();
  await expect(page.getByTestId('section-stopped')).toHaveCount(0);

  expect(otherErrors(errors)).toEqual([]);
});

test('errors nothing caught are written to the activity log with their screen, once', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await setUp(page, DOWNLOADS_BUILD);
  await page.getByTestId('section-progress').click();
  // Thrown from a script of the page, as the app's own would be (in microtasks: the clock is held).
  await page.addScriptTag({
    content: `for (let n = 0; n < 5; n += 1) {
      queueMicrotask(() => { throw new Error('Made-up error nothing caught'); });
    }
    void Promise.reject(new Error('A made-up rejection'));`,
  });
  await expect
    .poll(async () => (await mock(page)).safety.logged.length, { timeout: 10_000 })
    .toBe(2);
  const logged = (await mock(page)).safety.logged;
  expect(logged.map((one) => one.screen)).toEqual(['Progress', 'Progress']);
  expect(logged.some((one) => one.message.includes('Made-up error nothing caught'))).toBe(true);
  expect(logged.some((one) => one.message.includes('made-up rejection'))).toBe(true);
  expect(otherErrors(errors)).toEqual([]);
});

test('Settings saves a problem report of the app, with no import in it', async ({ page }) => {
  const errors = collectErrors(page);
  await setUp(page, DOWNLOADS_BUILD);
  await page.getByTestId('section-settings').click();
  await showSettingsTopic(page, 'log');
  const card = page.getByTestId('settings-problem-report');
  await expect(card).toContainText('Nothing is sent anywhere');

  // The dialog closed: nothing is said.
  await patchSafety(page, { reportDialog: 'closed' });
  await card.getByTestId('settings-problem-report-save').click();
  await expect(card.getByTestId('settings-problem-report-save')).toHaveText(
    'Save a problem report…',
  );
  await expect(card.getByTestId('settings-problem-report-save-saved')).toHaveCount(0);

  // The shell fails: its sentence is shown.
  await patchSafety(page, { reportDialog: 'fails' });
  await card.getByTestId('settings-problem-report-save').click();
  await expect(card.getByTestId('settings-problem-report-save-failed')).toContainText(
    'the disk is full',
  );

  await patchSafety(page, { reportDialog: null });
  await card.getByTestId('settings-problem-report-save').click();
  await expect(card.getByTestId('settings-problem-report-save-saved')).toContainText(
    /Saved the problem report [a-z-]+-problem-report-\d{4}-\d{2}-\d{2}\.zip/u,
  );
  const report = (await mock(page)).safety.reports.at(-1)!;
  expect(report.suggestedName).toMatch(/^[a-z-]+-problem-report-\d{4}-\d{2}-\d{2}\.zip$/u);
  expect(report.ask.screen).toBe('Settings');
  expect(report.ask.import ?? null).toBeNull();
  expect(Array.isArray(report.ask.errors)).toBe(true);
  expect(otherErrors(errors)).toEqual([]);
});

test.describe('the Importer', () => {
  test.skip(!DOWNLOADS_BUILD, 'Earlier copies and Storage are in a build with downloads only.');

  test('an import page saves a problem report with its rules file and job', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await setUp(page, true, { wiki: EXAMPLE_WIKI });
    await addWelcome(page);
    const card = page.getByTestId('import-problem-card');
    await expect(card).toBeVisible();
    await card.getByTestId('import-problem-report').click();
    await expect(card.getByTestId('import-problem-report-saved')).toContainText('example-wiki');
    const report = (await mock(page)).safety.reports.at(-1)!;
    expect(report.suggestedName).toMatch(/^example-wiki-problem-report-\d{4}-\d{2}-\d{2}\.zip$/u);
    expect(report.ask.screen).toBe('Import page');
    const asked = report.ask.import as Record<string, unknown>;
    expect(asked.packId).toBe('example-wiki');
    expect(asked.title).toBeTruthy();
    expect(otherErrors(errors)).toEqual([]);
  });

  test('the earlier copy shows what differs, asks first, and goes back', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await setUp(page, true, { wiki: EXAMPLE_WIKI });
    await patchSafety(page, {
      copies: {
        'example-wiki': [
          {
            name: '20261210T091500000Z',
            keptAt: '2026-12-10T09:15:00Z',
            why: 'session',
            counts: { pages: 5, pictures: 20, locations: 40, maps: 1 },
            bytes: 80_000_000,
            extraBytes: 2_500_000,
            linked: true,
          },
        ],
      },
    });
    await addWelcome(page);
    const card = page.getByTestId('import-previous-card');
    await expect(card.getByTestId('import-previous-line')).toContainText('Kept before a session');
    await expect(card.getByTestId('import-previous-line')).toContainText(
      '2 pages more and 8 pictures more than now',
    );
    const counts = card.getByTestId('import-previous-counts');
    await expect(counts.locator('tr[data-changed]')).toHaveCount(2);

    // Asks first; Cancel leaves it.
    await card.getByTestId('import-previous-go').click();
    const confirm = card.getByTestId('import-previous-confirm');
    await expect(confirm).toContainText('Go back to the copy of');
    await confirm.getByTestId('import-previous-cancel').click();
    await expect(confirm).toHaveCount(0);
    expect(
      (await mock(page)).safety.calls.filter((one) => one.command === 'previous_copy_restore'),
    ).toEqual([]);

    // Go back: the game as it was a moment ago is the new earlier copy.
    await card.getByTestId('import-previous-go').click();
    await card.getByTestId('import-previous-confirm-go').click();
    await expect(page.getByText(/is back as it was on/u)).toBeVisible();
    await expect(card.getByTestId('import-previous-line')).toContainText(
      'The game before you went back to a copy',
    );
    const restored = (await mock(page)).safety.calls.find(
      (one) => one.command === 'previous_copy_restore',
    );
    expect(restored?.args).toMatchObject({
      packId: 'example-wiki',
      name: '20261210T091500000Z',
      keep: 1,
    });

    // Remove the copy: none is left.
    await card.getByTestId('import-previous-remove').click();
    await expect(card.getByTestId('import-previous-none')).toBeVisible();
    expect(otherErrors(errors)).toEqual([]);
  });

  test('Settings sets how many earlier copies are kept', async ({ page }) => {
    const errors = collectErrors(page);
    await setUp(page, true);
    await page.getByTestId('section-settings').click();
    await showSettingsTopic(page, 'adding');
    const choice = page.getByTestId('settings-previous-copies-keep');
    await expect(choice).toHaveValue('1');
    await choice.selectOption('0');
    await expect(choice).toHaveValue('0');
    await page.reload();
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');
    await page.getByTestId('section-settings').click();
    await showSettingsTopic(page, 'adding');
    await expect(page.getByTestId('settings-previous-copies-keep')).toHaveValue('0');
    expect(otherErrors(errors)).toEqual([]);
  });

  test('Storage shows the room each part takes and removes what is asked', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await setUp(page, true, { wiki: EXAMPLE_WIKI });
    await addWelcome(page);
    const card = page.getByTestId('import-storage-card');
    const parts = card.getByTestId('import-storage-parts');
    await expect(parts.locator('li')).toHaveCount(8);
    await expect(parts.locator('li[data-part="videos"]')).toContainText('120 MB');
    await expect(card).toContainText('203 MB on this computer');

    // Remove the offline copy: asks first, then measures again.
    await card.getByTestId('import-storage-remove-offline').click();
    const confirm = card.getByTestId('import-storage-confirm');
    await expect(confirm).toContainText('Remove the offline copy of its site?');
    await confirm.getByTestId('import-storage-cancel').click();
    await expect(confirm).toHaveCount(0);
    await card.getByTestId('import-storage-remove-offline').click();
    await card.getByTestId('import-storage-confirm-go').click();
    await expect(page.getByText(/Removed the offline copy of/u)).toBeVisible();
    await expect(parts.locator('li[data-part="offline"]')).toHaveCount(0);

    // Lower quality leads to the Videos tab.
    await card.getByTestId('import-storage-videos-quality').click();
    await expect(page.getByTestId('import-view')).toHaveAttribute('data-tab', 'videos');
    expect(otherErrors(errors)).toEqual([]);
  });

  test('the Library measures all games and removes files no game uses, after asking', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await setUp(page, true, { wiki: EXAMPLE_WIKI });
    await addWelcome(page);
    await patchSafety(page, {
      leftovers: [
        { name: '.previous-copies/old-game', kind: 'previousCopies', bytes: 30_000_000 },
        { name: '.deleting-1765000000', kind: 'removing', bytes: 4_000_000 },
        { name: 'quay.atlaspack.part', kind: 'part', bytes: 1_000_000 },
      ],
    });
    await page.getByTestId('workspace-library').click();
    await page.getByTestId('section-library').click();
    const storage = page.getByTestId('library-storage');
    await storage.getByTestId('library-storage-measure').click();
    await expect(storage.getByTestId('library-storage-total')).toContainText('203 MB for 1 game');

    await storage.getByTestId('library-storage-find').click();
    const found = storage.getByTestId('library-storage-leftovers');
    await expect(found).toContainText('3 things no game uses, 35 MB');
    await expect(found.locator('li')).toHaveCount(3);
    await storage.getByTestId('library-storage-remove').click();
    await expect(storage.getByTestId('library-storage-confirm')).toContainText('cannot be undone');
    await storage.getByTestId('library-storage-confirm-go').click();
    await expect(page.getByText(/Removed what no game uses: 35 MB freed/u)).toBeVisible();
    await expect(storage.getByTestId('library-storage-none')).toBeVisible();
    const removed = (await mock(page)).safety.calls.find(
      (one) => one.command === 'storage_remove_leftovers',
    );
    expect(removed?.args.names).toHaveLength(3);
    expect(otherErrors(errors)).toEqual([]);
  });

  test('a job that stopped short offers a problem report in Downloads', async ({ page }) => {
    const errors = collectErrors(page);
    await setUp(page, true);
    await putSetting(page, 'importJobs', [
      {
        id: 'job-quay',
        name: 'Harbour Wiki: 2 pages',
        createdAt: '2026-12-10T09:00:00.000Z',
        updatedAt: '2026-12-10T09:30:00.000Z',
        what: {
          kind: 'pages',
          site: 'Harbour Wiki',
          pages: [
            {
              url: 'https://harbour.example.net/wiki/Quay',
              title: 'Quay',
              importerId: 'other-wikis',
            },
            {
              url: 'https://harbour.example.net/wiki/Boats',
              title: 'Boats',
              importerId: 'other-wikis',
            },
          ],
        },
        last: { at: '2026-12-10T09:30:00.000Z', text: 'Stopped after 1 page: the site refused.' },
        left: ['https://harbour.example.net/wiki/Boats'],
      },
    ]);
    await page.reload();
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');
    await showImportPane(page, 'downloads');
    const row = page.locator('[data-testid="saved-job"][data-id="job-quay"]');
    await row.getByTestId('saved-job-problem-report').click();
    await expect(row.getByTestId('saved-job-problem-report-saved')).toBeVisible();
    const report = (await mock(page)).safety.reports.at(-1)!;
    expect(report.ask.screen).toBe('Downloads');
    expect(otherErrors(errors)).toEqual([]);
  });
});
