import { mkdir } from 'node:fs/promises';
import { devices, type Page } from '@playwright/test';
import { collectErrors, openGuidesSection, storedSetting } from './helpers';
import { expect, test } from './layout';

/**
 * Reading comfort in Guides, on the demo wiki's made-up pages: the text
 * size and line spacing of the pages (kept on this device, on a phone
 * too), bookmarks on pages (kept with the person's own pages, never in the
 * pack) and the pages read lately, in "Bookmarks and recent pages". With
 * ATLAS_VIEWER_SHOTS set to a folder, the tests also keep screenshots
 * there, dark and light.
 */

test.use({ layout: 'standard', viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 });

const SHOTS = process.env.ATLAS_VIEWER_SHOTS;
const { defaultBrowserType: _browser, ...pixel } = devices['Pixel 7'];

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

const shownPage = (page: Page) => page.getByTestId('guides-page');

/** Opens a page of the demo wiki in Guides. */
async function openPage(page: Page, section: string, name: string): Promise<void> {
  await page.getByTestId('section-guides').click();
  await expect(page.getByTestId('guides-screen')).toBeVisible();
  await openGuidesSection(page, section);
  await page
    .getByTestId('guides-body')
    .getByTestId('guides-page-link')
    .filter({ hasText: name })
    .first()
    .click();
  await expect(shownPage(page).locator('h1')).toHaveText(name);
}

/** The size of the text of the page shown, as drawn (its zoom taken in). */
const drawnTextHeight = (page: Page) =>
  shownPage(page)
    .locator('.guides-page-body p')
    .first()
    .evaluate((element) => element.getBoundingClientRect().height);

test.describe('on a computer', () => {
  test('the text size and line spacing of pages change, and are kept on this device', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await page.goto('./');
    await openPage(page, 'Basics', 'Isle portal');
    const before = await drawnTextHeight(page);
    const button = page.getByTestId('guides-comfort');
    await expect(button).toHaveAttribute('data-size', '100');
    await expect(button).toHaveAccessibleName('Text size and spacing: 100%, normal spacing');
    // Beside "Page width".
    await expect(page.getByTestId('guides-width')).toBeVisible();

    await button.click();
    const menu = page.getByRole('dialog', { name: 'Text size and spacing' });
    await expect(menu.getByRole('button', { pressed: true })).toHaveText(['100%', 'Normal']);
    await expect(page.getByTestId('guides-comfort-usual')).toBeDisabled();
    await page.getByTestId('guides-size-125').click();
    await page.getByTestId('guides-spacing-more').click();
    await expect(button).toHaveAttribute('data-size', '125');
    await expect(button).toHaveAttribute('data-spacing', 'more');
    await expect(page.locator('.guides-column')).toHaveAttribute('data-text-size', '125');
    await expect(page.locator('.guides-column')).toHaveAttribute('data-spacing', 'more');
    // Larger and further apart: the first paragraph takes more room.
    expect(await drawnTextHeight(page)).toBeGreaterThan(before * 1.3);
    const lineHeight = await shownPage(page)
      .locator('.guides-page-body')
      .evaluate((element) => getComputedStyle(element).lineHeight);
    expect(parseFloat(lineHeight) / 15.5).toBeCloseTo(1.9, 1);
    await shots(page, 'reading-comfort-menu');

    // Escape closes it, and the focus goes back to the button.
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(button).toBeFocused();

    // Kept on this device: the same after the app starts again.
    await expect
      .poll(() => storedSetting(page, 'readingComfort'))
      .toEqual({ size: 125, spacing: 'more' });
    await page.reload();
    await openPage(page, 'Basics', 'Isle portal');
    await expect(page.getByTestId('guides-comfort')).toHaveAttribute('data-size', '125');

    // As usual again.
    await page.getByTestId('guides-comfort').click();
    await page.getByTestId('guides-comfort-usual').click();
    await expect(page.locator('.guides-column')).not.toHaveAttribute('data-text-size');
    expect(Math.abs((await drawnTextHeight(page)) - before)).toBeLessThan(1);
    expect(errors).toEqual([]);
  });

  test('a star keeps a page in Bookmarks, with the pages read lately, and the pack is never changed', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    const written: string[] = [];
    page.on('request', (request) => {
      if (request.method() !== 'GET') written.push(request.url());
    });
    await page.goto('./');
    await openPage(page, 'Basics', 'Isle portal');
    const star = shownPage(page).getByTestId('guides-bookmark');
    await expect(star).toHaveAttribute('aria-pressed', 'false');
    await expect(star).toHaveAccessibleName('Bookmark this page');
    await star.click();
    await expect(star).toHaveAttribute('aria-pressed', 'true');
    await expect(star).toHaveAccessibleName('Bookmarked');

    await openPage(page, 'The isle', 'Waystones');
    await shownPage(page).getByTestId('guides-bookmark').click();
    await openPage(page, 'Foes', 'Wolves');

    // In the bar, under the search field: how many bookmarks.
    const row = page.locator('.guides-side').getByTestId('guides-marks');
    await expect(row.getByTestId('guides-marks-count')).toHaveText('2');
    await row.click();
    const place = page.getByTestId('guides-marks-place');
    await expect(place.locator('h1')).toHaveText('Bookmarks and recent pages');
    // The latest first.
    await expect(
      place.getByTestId('guides-bookmark-row').locator('.guides-result-title'),
    ).toHaveText(['Waystones', 'Isle portal']);
    await expect(place.getByTestId('guides-recent-row').locator('.guides-result-title')).toHaveText(
      ['Wolves', 'Waystones', 'Isle portal'],
    );
    await shots(page, 'bookmarks-and-recent');

    // Kept with the person's own pages, and read again when the app starts.
    await expect
      .poll(async () => {
        const text = await storedSetting(page, 'ownPages:demo');
        if (typeof text !== 'string') return null;
        return (JSON.parse(text) as { bookmarks?: { id: string }[] }).bookmarks?.map(
          (mark) => mark.id,
        );
      })
      .toEqual(['demo:guide:wiki-waystones', 'demo:guide:wiki-portal']);
    await expect
      .poll(() => storedSetting(page, 'recentPages:demo'))
      .toEqual(['demo:guide:wiki-wolves', 'demo:guide:wiki-waystones', 'demo:guide:wiki-portal']);
    await page.reload();
    await page.getByTestId('section-guides').click();
    await page.locator('.guides-side').getByTestId('guides-marks').click();
    await expect(place.getByTestId('guides-bookmark-row')).toHaveCount(2);
    await expect(place.getByTestId('guides-recent-row')).toHaveCount(3);

    // A bookmark opens its page; one taken off goes.
    await place
      .getByTestId('guides-bookmark-row')
      .filter({ hasText: 'Isle portal' })
      .locator('.guides-result')
      .click();
    await expect(shownPage(page).locator('h1')).toHaveText('Isle portal');
    await page.getByTestId('guides-back').click();
    await place
      .getByTestId('guides-bookmark-row')
      .filter({ hasText: 'Waystones' })
      .getByTestId('guides-mark-off')
      .click();
    await expect(
      place.getByTestId('guides-bookmark-row').locator('.guides-result-title'),
    ).toHaveText(['Isle portal']);
    // Nothing is ever sent anywhere: no pack is written.
    expect(written).toEqual([]);
    expect(errors).toEqual([]);
  });
});

test.describe('on a phone', () => {
  test.use({ ...pixel, layout: null });

  test('the text size is in the head of a page, and bookmarks under the search', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await page.goto('./');
    await page.getByTestId('section-guides').click();
    // Under the search field of the guides' landing page.
    await expect(page.getByTestId('guides-marks')).toBeVisible();
    await openGuidesSection(page, 'Basics');
    await page
      .getByTestId('guides-body')
      .getByTestId('guides-page-link')
      .filter({ hasText: 'Isle portal' })
      .first()
      .click();
    await expect(shownPage(page).locator('h1')).toHaveText('Isle portal');
    // No "Page width" on a phone, but the text size is there.
    await expect(page.getByTestId('guides-width')).toHaveCount(0);
    await page.getByTestId('guides-comfort').click();
    await page.getByTestId('guides-size-150').click();
    await expect(page.locator('.guides-column')).toHaveAttribute('data-text-size', '150');
    await shots(page, 'reading-comfort-phone');
    await page.keyboard.press('Escape');
    await shownPage(page).getByTestId('guides-bookmark').click();
    await expect(shownPage(page).getByTestId('guides-bookmark')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await shots(page, 'bookmark-phone');
    expect(errors).toEqual([]);
  });
});
