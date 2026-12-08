import { devices, type Page } from '@playwright/test';
import { collectErrors } from './helpers';
import { expect, test } from './layout';
import { back } from './touch';

/**
 * Switching game, map, wiki or guide from where the person is (the chip at
 * the top of the map and of Guides, its panel, Ctrl K), a game's home page,
 * and the Library with covers. Every game here is made up: the demo world,
 * listed under other names too.
 */

const OTHERS = ['Lantern Deep', 'Moss Keep', 'Salt Road'];
const idOf = (title: string) => title.toLowerCase().replaceAll(' ', '-');

async function listGames(page: Page): Promise<void> {
  await page.route('**/packs/index.json', (route) =>
    route.fulfill({
      json: {
        packs: [
          { id: 'demo', url: 'packs/demo/', title: 'Atlas demo world' },
          ...OTHERS.map((title) => ({ id: idOf(title), url: 'packs/demo/', title })),
        ],
      },
    }),
  );
}

async function open(page: Page, address = './'): Promise<void> {
  await listGames(page);
  await page.goto(address);
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');
}

test.describe('in a wide window', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('the chip over the map has the game and the map, and its panel switches map, pages and game', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await open(page);
    const duo = page.getByTestId('game-duo');
    await expect(duo.getByTestId('game-chip')).toContainText('Atlas demo world');
    await expect(duo.getByTestId('map-chip')).toContainText('The Sundered Isle');
    // The first part shows a piece of the game's own map.
    await expect(duo.locator('.game-cover')).toHaveAttribute('data-cover', 'picture');

    // The second part still opens the maps and levels.
    await duo.getByTestId('map-chip').click();
    await expect(page.getByTestId('maps-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('maps-menu')).toBeHidden();

    // The first part opens the switcher under the chip.
    await duo.getByTestId('game-chip').click();
    const panel = page.getByTestId('game-switcher');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('game-switcher-field')).toBeFocused();
    await expect(panel.getByTestId('game-switcher-map')).toHaveText([
      /The Sundered Isle/,
      /The Hollow Deep/,
      /Mossgate Keep/,
    ]);
    await expect(panel.getByTestId('game-switcher-map').first()).toHaveAttribute(
      'aria-current',
      'true',
    );
    await expect(panel.getByTestId('game-switcher-source')).toContainText(['Wiki']);
    await expect(panel.getByTestId('game-switcher-game')).toHaveCount(3);

    // Another map of the game, without leaving the map.
    await panel.getByTestId('game-switcher-map').nth(1).click();
    await expect(panel).toBeHidden();
    await expect(duo.getByTestId('map-chip')).toContainText('The Hollow Deep');

    // Its wiki: Guides opens, with the chip at the top of it.
    await duo.getByTestId('game-chip').click();
    await panel.getByTestId('game-switcher-source').first().click();
    const guides = page.getByTestId('guides-screen');
    await expect(guides).toBeVisible();
    await expect(guides.getByTestId('game-chip')).toContainText('Atlas demo world');

    // Another game from Guides: Atlas stays in Guides.
    await guides.getByTestId('game-chip').click();
    await expect(panel).toContainText('Atlas stays in Guides');
    await panel.locator('[data-testid="game-switcher-game"][data-pack="moss-keep"]').click();
    await expect(panel).toBeHidden();
    await expect(page.getByTestId('guides-screen')).toBeVisible();
    await expect(page.getByTestId('section-guides')).toHaveAttribute('aria-current', 'page');
    expect(errors).toEqual([]);
  });

  test('Ctrl K opens the switcher from anywhere, and its field finds maps, lists and games by name', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await open(page);
    await page.getByTestId('section-progress').click();
    await page.keyboard.press('Control+k');
    const panel = page.getByTestId('game-switcher');
    await expect(panel).toBeVisible();
    const field = panel.getByTestId('game-switcher-field');
    await expect(field).toBeFocused();

    await field.fill('hollow');
    const results = panel.getByTestId('game-switcher-result');
    await expect(results.first()).toContainText('The Hollow Deep');
    await expect(results.first()).toHaveAttribute('data-kind', 'map');
    await field.fill('zzz nothing');
    await expect(panel.getByTestId('game-switcher-none')).toContainText('zzz nothing');

    // A game by its name; the arrow keys reach the rows, Enter chooses.
    await field.fill('lantern');
    await expect(results).toHaveCount(1);
    await expect(results.first()).toHaveAttribute('data-kind', 'game');
    await page.keyboard.press('ArrowDown');
    await expect(results.first()).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(field).toBeFocused();

    // Escape closes it; Ctrl K again opens and closes it.
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await page.keyboard.press('Control+k');
    await expect(panel).toBeVisible();
    await page.keyboard.press('Control+k');
    await expect(panel).toBeHidden();

    // A map found by name is shown, from Progress too.
    await page.keyboard.press('Control+k');
    await field.fill('mossgate');
    await page.keyboard.press('Enter');
    await expect(panel).toBeHidden();
    await expect(page.getByTestId('map-chip')).toContainText('Mossgate Keep');
    await expect(page.getByTestId('section-map')).toHaveAttribute('aria-current', 'page');
    expect(errors).toEqual([]);
  });

  test('a game’s home page has its maps, pages, lists and progress, each one press away', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await open(page);
    await page.getByTestId('game-chip').click();
    await page.getByTestId('game-switcher-home').click();
    const home = page.getByTestId('game-home');
    await expect(home).toBeVisible();
    await expect(home.getByTestId('game-home-title')).toHaveText('Atlas demo world');
    // The Library stays lit: the home page is a step in from it.
    await expect(page.getByTestId('section-games')).toHaveAttribute('aria-current', 'page');
    await expect(home.getByTestId('game-home-found')).toHaveAttribute('data-total', '5070');
    await expect(home.getByTestId('game-home-map-card')).toHaveCount(3);
    // Levels counted as the Library counts them: 2 of The Hollow Deep and 3 of Mossgate Keep.
    await expect(home.getByTestId('game-home-maps-figure')).toHaveText('3 maps, 5 levels');
    await expect(home.getByTestId('game-home-map-card').first()).toHaveAttribute(
      'aria-current',
      'true',
    );
    await expect(home.getByTestId('game-home-source')).toContainText(['Wiki']);
    await expect(home.getByTestId('game-home-list-row').first()).toBeVisible();
    await expect(home.getByTestId('game-home-all-progress')).toBeVisible();
    // Each map has a small picture of its own tiles.
    await expect(
      home.getByTestId('game-home-map-card').first().locator('.game-home-map-picture'),
    ).toHaveAttribute('data-picture', 'yes');

    // A map card shows that map.
    await home.getByTestId('game-home-map-card').nth(1).click();
    await expect(home).toBeHidden();
    await expect(page.getByTestId('map-chip')).toContainText('The Hollow Deep');

    // Back on the home page, the map shown last leads; a list opens in Lists.
    await page.getByTestId('game-chip').click();
    await page.getByTestId('game-switcher-home').click();
    await expect(home.getByTestId('game-home-map')).toContainText('Carry on: The Hollow Deep');
    await home.getByTestId('game-home-list-row').first().click();
    await expect(page.getByTestId('section-lists')).toHaveAttribute('aria-current', 'page');

    // The wiki opens in Guides; the path goes back to the Library.
    await page.getByTestId('game-chip').click();
    await page.getByTestId('game-switcher-home').click();
    await home.getByTestId('game-home-source').first().click();
    await expect(page.getByTestId('guides-screen')).toBeVisible();
    await page.getByTestId('guides-screen').getByTestId('game-chip').click();
    await page.getByTestId('game-switcher-home').click();
    await home.getByTestId('game-home-library').click();
    await expect(page.getByTestId('games-screen')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('the Library shows the games with their covers, and a cover opens the game’s home page', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await open(page);
    await page.getByTestId('section-games').click();
    const library = page.getByTestId('games-screen');
    await expect(library.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible();
    const list = library.getByTestId('touch-games');
    await expect(list).toHaveAttribute('data-view', 'covers');
    await expect(library.getByTestId('games-view-covers')).toHaveAttribute('aria-pressed', 'true');
    const shown = list.locator('[data-testid="game-row"][data-pack="demo"]');
    await expect(shown).toHaveAttribute('data-current', 'true');
    await expect(shown.locator('.game-cover')).toHaveAttribute('data-cover', 'picture');
    await expect(shown).toContainText('3 maps');
    await expect(shown.getByTestId('cover-found')).toContainText('0% found');

    // Another game's cover opens that game's home page.
    await list
      .locator('[data-testid="game-row"][data-pack="salt-road"]')
      .getByTestId('game-cover-open')
      .click();
    const home = page.getByTestId('game-home');
    await expect(home).toBeVisible();
    await expect(home).toHaveAttribute('data-game', 'salt-road');

    // "Carry on" lists the games shown lately, each where the person was.
    await home.getByTestId('game-home-map-card').nth(2).click();
    await expect(page.getByTestId('map-chip')).toContainText('Mossgate Keep');
    await page.getByTestId('section-games').click();
    const carry = library.getByTestId('carry-on-game');
    await expect(carry.first()).toHaveAttribute('data-pack', 'salt-road');
    await expect(carry.first()).toContainText('Map: Mossgate Keep');
    await expect(carry.nth(1)).toHaveAttribute('data-pack', 'demo');
    await carry.nth(1).click();
    await expect(page.getByTestId('game-chip')).toContainText('Atlas demo world');
    await expect(page.getByTestId('section-map')).toHaveAttribute('aria-current', 'page');

    // More, under a cover, has what a card offers; the other views are as before.
    await page.getByTestId('section-games').click();
    await shown.getByTestId('game-cover-more').click();
    await expect(shown.getByTestId('game-tags-open')).toBeVisible();
    await library.getByTestId('games-view-cards').click();
    await expect(list).toHaveAttribute('data-view', 'cards');
    await expect(library.getByTestId('carry-on')).toHaveCount(0);
    await library.getByTestId('games-view-covers').click();
    await expect(library.getByTestId('carry-on')).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe('on a phone', () => {
  const { defaultBrowserType: _browser, ...pixel } = devices['Pixel 7'];
  test.use({ ...pixel, viewport: { width: 390, height: 844 }, layout: null });

  test('the chip opens the switcher as a sheet, Back closes it, and a game’s home page stacks', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await open(page, './?ui=touch');
    await expect(page.getByTestId('section-games')).toHaveText('Library');
    await page.getByTestId('game-chip').tap();
    const panel = page.getByTestId('game-switcher');
    await expect(panel).toBeVisible();
    await expect(panel).toHaveClass(/touch-sheet/);
    const box = (await panel.boundingBox())!;
    expect(box.width).toBeGreaterThan(380);
    expect(box.y + box.height).toBeGreaterThan(700);
    // No key hint on a phone.
    await expect(panel.locator('.game-switcher-kbd')).toHaveCount(0);

    // Back closes the sheet before anything else.
    expect(await back(page)).toBe(true);
    await expect(panel).toBeHidden();
    await expect(page.getByTestId('game-chip')).toBeVisible();

    await page.getByTestId('game-chip').tap();
    await panel.getByTestId('game-switcher-home').tap();
    const home = page.getByTestId('game-home');
    await expect(home).toBeVisible();
    await expect(page.getByTestId('section-games')).toHaveAttribute('aria-current', 'page');
    // One column: nothing is wider than the screen.
    const width = await home.evaluate((node) => node.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);
    for (const id of ['game-home-map', 'game-home-read', 'game-home-library']) {
      expect((await home.getByTestId(id).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    // Back from the home page is the Library, then the map.
    expect(await back(page)).toBe(true);
    await expect(page.getByTestId('games-screen')).toBeVisible();
    expect(await back(page)).toBe(true);
    await expect(page.getByTestId('games-screen')).toBeHidden();

    // In Guides the chip is at the top.
    await page.getByTestId('section-guides').tap();
    await expect(page.getByTestId('guides-screen').getByTestId('game-chip')).toBeVisible();
    expect(errors).toEqual([]);
  });
});
