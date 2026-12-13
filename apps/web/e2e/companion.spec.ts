import { mkdir } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import {
  collectErrors,
  demoLocations,
  expectOverallFound,
  openGuidesSection,
  selectByName,
} from './helpers';
import { expect, test } from './layout';
import { DOWNLOADS_BUILD, emitShellEvent, mock, realErrors, setUp } from './fakeShell';

/**
 * "Keep on top": the small window over the game, with the map, a list or a
 * guide page. The window itself (on top, see-through, presses going
 * through it) is the shell's, and only seen in the real app on Windows;
 * here, the small window is the app at `?companion=1` in a second page of
 * the same browser, which shares the app's data with the first, and the
 * stand-in shell of `fakeShell.ts` answers the commands. With
 * ATLAS_VIEWER_SHOTS set to a folder, the tests also keep screenshots
 * there, dark and light.
 */

test.use({ layout: 'standard', viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 });

const SHOTS = process.env.ATLAS_VIEWER_SHOTS;
const RELIC = 'demo:cat:relic';
const PORTAL = 'demo:guide:wiki-portal';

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

test.describe('two windows of the app', () => {
  test('show the same progress and bookmarks, each change in one shown in the other', async ({
    page,
    context,
    request,
  }) => {
    const errors = collectErrors(page);
    await page.goto('./');
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');

    const small = await context.newPage();
    const smallErrors = collectErrors(small);
    await small.setViewportSize({ width: 420, height: 640 });
    await small.goto(`./?companion=1&view=guides&page=${encodeURIComponent(PORTAL)}`);
    await expect(small.getByTestId('companion-bar')).toBeVisible();
    await expect(small.getByTestId('guides-page').locator('h1')).toHaveText('Isle portal');
    // No shell in a browser: nothing of the shell's window is offered.
    await expect(small.getByTestId('companion-opacity')).toHaveCount(0);
    await expect(small.getByTestId('companion-click-through')).toHaveCount(0);
    await expect(page.getByTestId('companion-button')).toHaveCount(0);

    // A bookmark set in the small window is in the app's window.
    const star = small.getByTestId('guides-bookmark').first();
    await expect(star).toHaveAttribute('aria-pressed', 'false');
    await star.click();
    await expect(star).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('section-guides').click();
    await openGuidesSection(page, 'Basics');
    await page
      .getByTestId('guides-body')
      .getByTestId('guides-page-link')
      .filter({ hasText: 'Isle portal' })
      .first()
      .click();
    await expect(page.getByTestId('guides-page').locator('h1')).toHaveText('Isle portal');
    await expect(page.getByTestId('guides-bookmark').first()).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // A location found in the app's window is found in the small one.
    await small.getByTestId('section-map').click();
    await expectOverallFound(small, 0);
    await page.getByTestId('section-map').click();
    const relic = (await demoLocations(request)).find(
      (l) => l.categoryId === RELIC && l.mapId === 'demo:map:world',
    )!;
    await selectByName(page, relic.name);
    await page.keyboard.press('f');
    await expectOverallFound(page, 1);
    await expectOverallFound(small, 1);

    // And the other way: not found in the small window, nor in the app's.
    await selectByName(small, relic.name);
    await small.keyboard.press('f');
    await expectOverallFound(small, 0);
    await expectOverallFound(page, 0);

    expect(errors).toEqual([]);
    expect(smallErrors).toEqual([]);
  });

  test('the small window follows the game of the app window when it opens', async ({
    page,
    context,
  }) => {
    await page.goto('./');
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');
    const small = await context.newPage();
    await small.setViewportSize({ width: 420, height: 640 });
    await small.goto('./?companion=1&view=lists');
    await expect(small.getByTestId('companion-bar')).toBeVisible();
    await expect(small.locator('html')).toHaveAttribute('data-companion', '');
    await expect(small.getByTestId('section-lists')).toHaveAttribute('aria-current', /.+/);
  });
});

test.describe('in the desktop app', () => {
  test('is not offered where the shell does not offer it', async ({ page }) => {
    const errors = collectErrors(page);
    await setUp(page, DOWNLOADS_BUILD);
    await expect(page.getByTestId('section-map')).toBeVisible();
    await expect(page.getByTestId('companion-button')).toHaveCount(0);
    // Asking how the small window is, at most: never opening it.
    expect(
      (await mock(page)).companion.calls.filter((call) => call.command !== 'companion_state'),
    ).toEqual([]);
    expect(realErrors(errors)).toEqual([]);
  });

  test('"Keep on top" opens the small window at the section and page shown', async ({ page }) => {
    const errors = collectErrors(page);
    await setUp(page, DOWNLOADS_BUILD, { companion: true });
    const button = page.getByTestId('companion-button');
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');

    // Closed by the button, then opened again at a guide page.
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await page.getByTestId('section-guides').click();
    await openGuidesSection(page, 'Basics');
    await page
      .getByTestId('guides-body')
      .getByTestId('guides-page-link')
      .filter({ hasText: 'Isle portal' })
      .first()
      .click();
    await expect(page.getByTestId('guides-page').locator('h1')).toHaveText('Isle portal');
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    const calls = (await mock(page)).companion.calls.filter(
      (call) => call.command === 'companion_open',
    );
    expect(calls.map((call) => call.args)).toEqual([
      { view: 'map', page: null },
      { view: 'guides', page: PORTAL },
    ]);

    // Presses going through the small window: said in the app's window, with how to stop.
    await emitShellEvent(page, 'companion-changed', { open: true, clickThrough: true });
    const note = page.getByTestId('click-through-note');
    await expect(note).toBeVisible();
    await expect(note).toContainText('Press Ctrl+Alt+T to stop.');
    await shots(page, 'keep-on-top-click-through');
    await note.getByTestId('click-through-stop').click();
    await expect(note).toHaveCount(0);
    expect((await mock(page)).companion.calls.at(-1)).toEqual({
      command: 'companion_click_through',
      args: { on: false },
    });

    // The small window closed by the person: the button says so.
    await emitShellEvent(page, 'companion-changed', { open: false, clickThrough: false });
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(realErrors(errors)).toEqual([]);
  });

  test('the small window has see-through, click-through and close, and says why not', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await setUp(page, DOWNLOADS_BUILD, { companion: true });
    await page.setViewportSize({ width: 420, height: 640 });
    await page.goto('./?companion=1&view=map');
    const bar = page.getByTestId('companion-bar');
    await expect(bar).toBeVisible();
    await expect(page.getByTestId('companion-button')).toHaveCount(0);

    // See-through, kept on this device; never fully gone.
    const slider = page.getByTestId('companion-opacity');
    await expect(slider).toHaveAttribute('min', '30');
    await slider.fill('60');
    await expect(page.locator('html')).toHaveAttribute('style', /--companion-opacity: 0\.6/);
    await shots(page, 'keep-on-top-window');

    // Presses going through: asked of the shell; refused with why.
    await page.evaluate(() => {
      (
        window as unknown as { __mockShell: { companion: { refuse: string | null } } }
      ).__mockShell.companion.refuse = 'Ctrl+Alt+T is taken by another program.';
    });
    await page.getByTestId('companion-click-through').click();
    await expect(page.getByText('Ctrl+Alt+T is taken by another program.')).toBeVisible();
    await expect(page.getByTestId('companion-click-through')).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    await page.getByTestId('companion-close').click();
    expect((await mock(page)).companion.calls.map((call) => call.command)).toContain(
      'companion_close',
    );
    expect(realErrors(errors)).toEqual([]);
  });

  test('where presses cannot go through, the small window hides it and says why', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await setUp(page, DOWNLOADS_BUILD, { companion: 'linux' });
    await page.setViewportSize({ width: 420, height: 640 });
    await page.goto('./?companion=1&view=map');
    await expect(page.getByTestId('companion-bar')).toBeVisible();
    await expect(page.getByTestId('companion-opacity')).toBeVisible();
    await expect(page.getByTestId('companion-click-through')).toHaveCount(0);
    await page.getByTestId('companion-why-not').click();
    await expect(
      page.getByText('Only on Windows can presses go through the small window'),
    ).toBeVisible();
    expect(realErrors(errors)).toEqual([]);
  });
});
