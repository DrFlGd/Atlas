import { mkdir } from 'node:fs/promises';
import { expect, test } from './layout';
import {
  DOWNLOADS_BUILD,
  SITE as PASTED,
  emitShellEvent,
  mock,
  openedPages,
  realErrors,
  setMock,
  setUp,
  url,
} from './fakeShell';
import { collectErrors, openAdd, storedSetting, showAddWay } from './helpers';

/**
 * Jobs (`src/state/importJobs.ts`, `src/components/ImportJobs.tsx`):
 * imports saved to run later, listed in Downloads, against the stand-in
 * shell of `fakeShell.ts` and the made-up demo importer.
 */

const SHOTS = 'test-results/import-jobs';
const SITE = 'http://127.0.0.1:4432/demo-maps';

test.describe.configure({ timeout: 180_000 });
test.use({ deviceScaleFactor: 2 });
test.skip(!DOWNLOADS_BUILD, 'Jobs are listed in Downloads, in an app that downloads.');

test.beforeAll(async () => {
  await mkdir(SHOTS, { recursive: true });
});

test('saves imports as jobs, lists them in Downloads, changes them and runs those of one site one after another', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await setUp(page);
  await openAdd(page);

  // Map pages pasted: Save as a job reads nothing.
  await page
    .getByTestId('add-map-url')
    .fill([url('test-valley', 'east-field'), url('test-valley', 'west-ridge')].join('\n'));
  await page.getByTestId('add-map-save-job').click();
  await expect(page.getByText('Saved as a job: Demo map site: 2 pages.')).toBeVisible();
  // Checked as "Several addresses" checks them: a list of games is read to tick its games.
  await page.getByTestId('add-map-url').fill(PASTED);
  await page.getByTestId('add-map-save-job').click();
  await expect(page.getByText('This is a list of games: read it under')).toBeVisible();
  await page.getByTestId('add-map-url').fill('');

  // The games of the list, to add one at a time.
  await showAddWay(page, 'list');
  await page.getByTestId('add-map-browse-games').click();
  await expect(page.getByTestId('library-flow')).toHaveAttribute('data-phase', 'catalogue', {
    timeout: 30_000,
  });
  await page
    .getByTestId('add-map-catalogue-select')
    .getByRole('button', { name: 'Tick all' })
    .click();
  await page.getByTestId('add-map-catalogue-session').click();
  await page.getByTestId('games-plan-save-job').click();
  await expect(page.getByText('Saved as a job: Demo map site: 3 games.')).toBeVisible();
  await page.getByTestId('games-plan-back').click();
  const listOpened = (await openedPages(page)).length;

  await page.getByTestId('all-downloads').click();
  const panel = page.getByTestId('downloads-panel');
  const jobs = panel.getByTestId('saved-job');
  await expect(jobs).toHaveCount(2);
  await expect(jobs.nth(0).getByTestId('saved-job-text')).toHaveText(
    'Reads 2 pages on Demo map site.',
  );
  await expect(jobs.nth(1).getByTestId('saved-job-text')).toContainText(
    'Adds 3 games from Demo map site, one at a time',
  );
  await expect(jobs.nth(1).getByTestId('saved-job-text')).toContainText(
    'Files them under Demo console.',
  );

  // Rename, and change what it reads.
  // Rename, Change and Remove are behind More, with what its last session did.
  const pagesJob = jobs.nth(0);
  await pagesJob.getByTestId('saved-job-more').click();
  await pagesJob.getByTestId('saved-job-rename').click();
  await pagesJob.getByTestId('saved-job-name-input').fill('East Field only');
  await pagesJob.getByTestId('saved-job-name-save').click();
  await expect(pagesJob.getByTestId('saved-job-name')).toHaveText('East Field only');
  await pagesJob.getByTestId('saved-job-change').click();
  // On the host of the site's list, so that both jobs are of one site.
  await pagesJob.getByTestId('saved-job-pages').fill(`${SITE}/test-valley/east-field`);
  await pagesJob.getByTestId('saved-job-change-save').click();
  await expect(pagesJob.getByTestId('saved-job-text')).toHaveText('Reads 1 page on Demo map site.');
  const gamesJob = jobs.nth(1);
  await gamesJob.getByTestId('saved-job-more').click();
  await gamesJob.getByTestId('saved-job-change').click();
  await gamesJob.getByTestId('saved-job-game').filter({ hasText: 'Demo again' }).click();
  await gamesJob.getByTestId('saved-job-change-save').click();
  await expect(gamesJob.getByTestId('saved-job-text')).toContainText('Adds 2 games');
  await panel.screenshot({ path: `${SHOTS}/1-jobs.png` });

  // Kept on this device, as settings: what each reads, never the pages.
  const kept = (await storedSetting(page, 'importJobs')) as { name: string }[];
  expect(kept.map((job) => job.name)).toEqual(['East Field only', 'Demo map site: 3 games']);

  // Started together: one site, so one after another, the second waiting its turn. Jobs
  // started are listed first, in the order of the queue.
  const gamesRow = jobs.filter({ hasText: 'Demo map site: 3 games' });
  const pagesRow = jobs.filter({ hasText: 'East Field only' });
  await gamesRow.getByTestId('saved-job-start').click();
  await expect(gamesRow).toHaveAttribute('data-state', 'running');
  await pagesRow.getByTestId('saved-job-start').click();
  await expect(pagesRow).toHaveAttribute('data-state', 'queued');
  await expect(pagesRow.getByTestId('saved-job-now')).toContainText('Waits for 1 job');
  await expect(pagesRow).toHaveAttribute('data-state', 'done', { timeout: 150_000 });
  await expect(gamesRow.getByTestId('saved-job-last')).toContainText('2 games added.');
  // East Field was added by the games just before: it is read again, as a refresh.
  await expect(pagesRow.getByTestId('saved-job-last')).toContainText('refreshed');
  await panel.screenshot({ path: `${SHOTS}/2-jobs-ran.png` });
  // One page at a time with the pause between them, the games first (`openedPages` checks the pause).
  expect((await openedPages(page)).slice(listOpened)).toEqual([
    `${SITE}/test-valley`,
    `${SITE}/test-valley/east-field`,
    `${SITE}/test-valley/west-ridge`,
    `${SITE}/test-valley/checklists/beacons`,
    `${SITE}/test-hills/high-pass`,
    `${SITE}/test-valley/east-field`,
  ]);

  // Removed after asking, from Not started; what it added stays.
  await pagesRow.getByTestId('saved-job-unqueue').click();
  await pagesRow.getByTestId('saved-job-more').click();
  await pagesRow.getByTestId('saved-job-remove').click();
  await pagesRow.getByTestId('saved-job-remove-confirm').click();
  await expect(jobs).toHaveCount(1);
  expect(realErrors(errors)).toEqual([]);
});

test('pages read now from Add are a job of Downloads, and Add stays free beside it', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await setUp(page);
  await openAdd(page);
  const flow = page.getByTestId('library-flow');

  // A game's page lists its maps; East Field holds the session until it is let go.
  await page.getByTestId('add-map-url').fill(`${PASTED}/test-valley`);
  await page.getByTestId('add-map-start').click();
  await expect(flow).toHaveAttribute('data-phase', 'choose', { timeout: 30_000 });
  await setMock(page, { hold: ['east-field'] });
  await page.getByTestId('add-map-choose-confirm').click();

  // Add shows it as it goes, and every other way of adding stays open beside it.
  await expect(flow).toHaveAttribute('data-run', 'running', { timeout: 30_000 });
  await expect(page.getByTestId('add-way-several')).toBeEnabled();
  await expect(page.getByTestId('add-way-list')).toBeEnabled();
  await page.getByTestId('all-downloads').click();
  const job = page.getByTestId('downloads-panel').getByTestId('saved-job');
  await expect(job).toHaveCount(1);
  await expect(job).toHaveAttribute('data-state', /running|needs-you/u);

  // Leaving it for another way lets it go on in Downloads; Add is free at once.
  await openAdd(page);
  await page.getByTestId('add-way-several').click();
  await expect(flow).toHaveAttribute('data-phase', 'idle');
  await expect(flow).toHaveAttribute('data-way', 'several');
  await setMock(page, { hold: [] });

  // Once it is done, it leaves Downloads: what it added stays.
  await page.getByTestId('all-downloads').click();
  await expect(page.getByTestId('downloads-panel').getByTestId('saved-job')).toHaveCount(0, {
    timeout: 60_000,
  });
  expect(realErrors(errors)).toEqual([]);
});

test('a job running when Atlas closes asks first, then waits with Resume; its failed pages can be read again', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await setUp(page);
  await openAdd(page);
  await page
    .getByTestId('add-map-url')
    .fill([url('test-valley', 'east-field'), url('test-valley', 'west-ridge')].join('\n'));
  await page.getByTestId('add-map-save-job').click();
  await expect(page.getByText('Saved as a job: Demo map site: 2 pages.')).toBeVisible();
  await page.getByTestId('all-downloads').click();
  const job = page.getByTestId('downloads-panel').getByTestId('saved-job');

  // East Field holds the job while it runs.
  await setMock(page, { hold: ['east-field'] });
  await job.getByTestId('saved-job-start').click();
  await expect(job).toHaveAttribute('data-state', /running|needs-you/u);
  // The shell knows a job runs: closing the window asks first, and Keep Atlas open keeps it going.
  await expect.poll(async () => (await mock(page)).jobsGoing).toBe(1);
  await emitShellEvent(page, 'close-asked', 1);
  const ask = page.getByTestId('close-ask-dialog');
  await expect(ask).toContainText('A job in Downloads has not finished.');
  await page.getByTestId('close-ask-stay').click();
  await expect(ask).toHaveCount(0);
  await expect(job).toHaveAttribute('data-state', /running|needs-you/u);
  const kept = (await storedSetting(page, 'importJobs')) as { going?: number }[];
  expect(kept[0]?.going).toBe(0);

  // Atlas ends while it reads (here: the app is loaded again): the job is interrupted, with Resume.
  await page.reload();
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');
  await openAdd(page);
  await page.getByTestId('all-downloads').click();
  const interrupted = page.getByTestId('downloads-interrupted');
  await expect(interrupted.getByTestId('saved-job-interrupted')).toContainText(
    'Atlas closed before it was done.',
  );
  await expect(interrupted.getByTestId('saved-job-start')).toHaveText('Resume');

  // Resumed, it reads its pages; the person closes West Ridge's window, so that one fails.
  await setMock(page, { close: ['west-ridge'] });
  await interrupted.getByTestId('saved-job-start').click();
  await expect(interrupted).toHaveCount(0);
  await expect(job).toHaveAttribute('data-state', /done|stopped/u, { timeout: 60_000 });
  const again = job.getByTestId('saved-job-read-failed');
  await expect(again).toHaveText('Read the failed pages again (1)');

  // Read again, it reads only that page.
  await setMock(page, { close: [] });
  // (Its window was closed by the person, so the pages opened are counted from the shell's events.)
  const openedNow = async () =>
    (await mock(page)).events.flatMap((event) => (event.what === 'open' ? [event.url] : []));
  const opened = (await openedNow()).length;
  await again.click();
  await expect(job).toHaveAttribute('data-state', 'done', { timeout: 60_000 });
  await expect(job.getByTestId('saved-job-read-failed')).toHaveCount(0);
  expect((await openedNow()).slice(opened)).toEqual([url('test-valley', 'west-ridge')]);

  // Close Atlas, when asked, ends it.
  await emitShellEvent(page, 'close-asked', 2);
  await expect(ask).toContainText('2 jobs in Downloads have not finished.');
  await page.getByTestId('close-ask-close').click();
  await expect
    .poll(async () => (await mock(page)).background.calls.map((call) => call.command))
    .toContain('app_exit');
  expect(realErrors(errors)).toEqual([]);
});
