import { mkdir } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { DOWNLOADS_BUILD, EXAMPLE_WIKI, WIKI, realErrors, setUp } from './fakeShell';
import { GLADE_IMPORTER, GUIDE_PAGE } from './gladeImporter';
import { collectErrors, openAdd, showImportPane } from './helpers';
import { expect, test } from './layout';

/**
 * The frame of the Importer stays where it is (`touch.css`, `.imp-switch`
 * in `importer.css`), and a job in Downloads keeps one row for each of its
 * windows from start to end, its title opening its import
 * (`DownloadsScreen.tsx`, `windowRows.ts`). Made-up sites only.
 *
 * Set ATLAS_IMPORTER_SHOTS to a folder to keep screenshots there.
 */

const SHOTS = process.env.ATLAS_IMPORTER_SHOTS ?? 'test-results/importer-frame';
test.use({ layout: 'standard', deviceScaleFactor: 2 });
test.describe.configure({ timeout: 180_000 });
test.skip(!DOWNLOADS_BUILD, 'the Importer is in a build with ATLAS_ENABLE_DOWNLOADS=1');

test.beforeAll(async () => {
  await mkdir(SHOTS, { recursive: true });
});

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS.replace(/\/$/u, '')}/${name}.png` });

/** The frame of the app: never scrolled, nothing in it reaching below the window. */
async function expectFrameStill(page: Page, where: string): Promise<void> {
  const frame = await page.evaluate(() => {
    const touch = document.querySelector<HTMLElement>('.touch')!;
    return {
      top: touch.scrollTop,
      left: touch.scrollLeft,
      height: touch.scrollHeight,
      shown: touch.clientHeight,
    };
  });
  expect(frame.top, `${where}: the frame scrolled`).toBe(0);
  expect(frame.left, `${where}: the frame scrolled`).toBe(0);
  expect(frame.height, `${where}: something reaches below the window`).toBeLessThanOrEqual(
    frame.shown,
  );
}

test('the frame stays in place on Add, Imports and Downloads, whatever switch is pressed with the page scrolled', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1790, height: 560 });
  const errors = collectErrors(page);
  await setUp(page, true, {
    pages: { [GUIDE_PAGE]: '<!doctype html><html><body><h1>The walk</h1></body></html>' },
    importers: [{ id: 'glade-guides', title: 'Glade guides', source: GLADE_IMPORTER }],
  });
  await openAdd(page);
  await page.getByTestId('add-map-url').fill(GUIDE_PAGE);
  const after = page.getByTestId('add-step-after');
  const switches = after.locator('.imp-switch');
  const count = await switches.count();
  expect(count).toBeGreaterThanOrEqual(3);
  for (let at = 0; at < count; at++) {
    // The page scrolled to its end, as far as it goes, then the switch pressed; twice, back as it was.
    for (let time = 0; time < 2; time++) {
      await page.evaluate(() => {
        const body = document.querySelector<HTMLElement>('.page-body')!;
        body.scrollTop = body.scrollHeight;
      });
      await switches.nth(at).click();
      await expectFrameStill(page, `Add, switch ${at + 1}`);
    }
    // By the keyboard too: the tick box focused, then pressed with the space bar.
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('.page-body')!.scrollTop = 0;
    });
    await switches.nth(at).locator('input').focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('Space');
    await expectFrameStill(page, `Add, switch ${at + 1} by the keyboard`);
  }
  await after.getByTestId('this-time-page-videos').scrollIntoViewIfNeeded();
  await shot(page, '1-add-step-3-after-switches');
  await showImportPane(page, 'imports');
  await expectFrameStill(page, 'Imports');
  await showImportPane(page, 'downloads');
  await expectFrameStill(page, 'Downloads');
  expect(realErrors(errors)).toEqual([]);
});

/** The Example Wiki, with more pages to read than a few seconds take. */
const LONGER_WIKI = {
  ...EXAMPLE_WIKI,
  headings: [
    { title: 'Basics', pages: ['Welcome', 'Bells', 'Gates'] },
    { title: 'Items', pages: Array.from({ length: 12 }, (_, i) => `Item_${i}`) },
  ],
  pages: {
    ...EXAMPLE_WIKI.pages,
    ...Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [
        `Item_${i}`,
        { title: `Item ${i}`, body: `Item ${i} is a made-up thing.` },
      ]),
    ),
  },
};

test('a running job keeps a row for each of its windows from start to end, in a group that folds, and its title opens its import', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await setUp(page, true, { wiki: LONGER_WIKI });
  await openAdd(page);
  await page.getByTestId('add-map-url').fill(`${WIKI}/Contents`);
  await page.getByTestId('add-map-url').press('Enter');
  const flow = page.getByTestId('library-flow');
  await expect(flow).toHaveAttribute('data-phase', 'choose', { timeout: 30_000 });
  await flow.getByTestId('add-map-choose-select').getByRole('button', { name: 'Tick all' }).click();
  await page.getByTestId('add-map-choose-confirm').click();
  await expect(flow).toHaveAttribute('data-run', 'running', { timeout: 30_000 });

  await showImportPane(page, 'downloads');
  const job = page.getByTestId('downloads-panel').getByTestId('saved-job').first();
  await expect(job).toHaveAttribute('data-state', /running|needs-you/u, { timeout: 30_000 });
  const group = job.getByTestId('downloads-readers');
  await expect(group).toBeVisible();
  await expect(group.getByTestId('downloads-readers-fold')).toHaveText('Readers (1)');
  // Over a few pages, the rows stay, open or between pages, and the card keeps its height.
  const seen = new Set<string>();
  const heights = new Set<number>();
  const buttons = new Set<string>();
  for (let look = 0; look < 30; look++) {
    if ((await job.getAttribute('data-state')) !== 'running') break;
    const rows = group.getByTestId('downloads-reader');
    expect(await rows.count()).toBe(1);
    const state = (await rows.first().getAttribute('data-state')) ?? '';
    seen.add(state);
    if (state === 'free') {
      // Between two pages (a page read by itself is open a moment only): the site's pause.
      const words = await rows.first().getByTestId('downloads-reader-free').textContent();
      expect(words).toMatch(/^(Waits \d+\.\d s \(the site’s pause\)|Idle)$/u);
      if (words?.startsWith('Waits')) seen.add('pause');
    }
    heights.add(Math.round((await job.boundingBox())!.height));
    const more = await job.getByTestId('saved-job-more').boundingBox();
    buttons.add(`${Math.round(more!.x)},${Math.round(more!.y)}`);
    if (look === 5) await shot(page, '2-downloads-job-between-pages');
    await page.waitForTimeout(250);
  }
  // Shown between pages too (before, the row went away and the card shrank).
  expect(seen.has('free')).toBe(true);
  expect(seen.has('pause')).toBe(true);
  expect([...heights]).toHaveLength(1);
  expect([...buttons]).toHaveLength(1);

  // Folded, it stays folded for this job.
  await group.getByTestId('downloads-readers-fold').click();
  await expect(group).not.toHaveAttribute('open', '');
  await showImportPane(page, 'imports');
  await showImportPane(page, 'downloads');
  if ((await job.getAttribute('data-state')) === 'running') {
    await expect(job.getByTestId('downloads-readers')).not.toHaveAttribute('open', '');
  }

  // Its title opens its import.
  await job.getByTestId('saved-job-name').click();
  await expect(page.getByTestId('import-view')).toHaveAttribute('data-pack', 'example-wiki');
  expect(realErrors(errors)).toEqual([]);
});
