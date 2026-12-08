import { devices, type Page } from '@playwright/test';
import { collectErrors } from './helpers';
import { expect, test } from './layout';

/**
 * The Guide layout of Guides: the source's menu in a bar across the top,
 * the page's headings beside the page, a section's pages as tiles; shown
 * where the pack says so (as its site's rules file does with `menu.from:
 * top`), and changed for a source from the page-look button. And Atlas's
 * own term colours for the coloured words of a page. The pages are the
 * demo world's made-up wiki.
 */

/** The demo pack as an importer builds one for a site whose menu is a bar across the top. */
async function asGuide(page: Page): Promise<void> {
  await page.route('**/packs/demo/manifest.json', async (route) => {
    const response = await route.fetch();
    const manifest = (await response.json()) as Record<string, unknown>;
    await route.fulfill({ json: { ...manifest, pageLayout: 'guide' } });
  });
}

async function openGuides(page: Page, address = './'): Promise<void> {
  await page.goto(address);
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');
  await page.getByTestId('section-guides').click();
  await expect(page.getByTestId('guides-screen')).toBeVisible();
}

test.describe('in a wide window', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('a pack that says so shows its menu in a bar across the top, its headings beside the page', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await asGuide(page);
    await openGuides(page);
    const guides = page.getByTestId('guides-screen');
    await expect(guides).toHaveAttribute('data-layout', 'guide');
    const bar = guides.getByTestId('guide-bar');
    await expect(bar).toBeVisible();
    // No bar beside the page; the game leads the bar across the top.
    await expect(guides.getByTestId('guides-bar')).toHaveCount(0);
    await expect(bar.getByTestId('game-chip')).toContainText('Atlas demo world');
    await expect(bar.getByTestId('guide-bar-entry')).toHaveText(['Basics', 'The isle', 'Gear']);
    await expect(bar.getByTestId('guides-search')).toBeVisible();

    // A section of the bar opens its pages, a section in it with its own.
    await bar.getByTestId('guide-bar-entry').nth(1).click();
    const menu = bar.getByTestId('guide-bar-menu');
    await expect(menu.getByTestId('guide-bar-row-lead')).toContainText('The isle');
    await expect(menu.getByTestId('guide-bar-row')).toHaveText([
      'Regions',
      'Waystones',
      /Foes/,
      'Stone wardens',
      'Wolves',
    ]);
    // Escape closes it, and the focus is back on its button.
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(bar.getByTestId('guide-bar-entry').nth(1)).toBeFocused();

    // A page: its section is marked in the bar, its headings stand beside it, numbered.
    await bar.getByTestId('guide-bar-entry').first().click();
    await menu.getByTestId('guide-bar-row').filter({ hasText: 'Getting around' }).click();
    const article = guides.getByTestId('guides-page');
    await expect(article).toHaveAttribute('data-guide', 'demo:guide:wiki-travel');
    await expect(bar.getByTestId('guide-bar-entry').first()).toHaveAttribute(
      'aria-current',
      'true',
    );
    const aside = article.getByTestId('guide-aside');
    await expect(aside.getByTestId('on-this-page-entry')).toHaveText([
      /1\s*On foot/,
      'At night',
      /2\s*By boat/,
      /3\s*By waystone/,
    ]);
    const asideBox = (await aside.boundingBox())!;
    const title = (await article.locator('.guides-title').boundingBox())!;
    expect(asideBox.x + asideBox.width).toBeLessThanOrEqual(title.x);
    // The title block: the title, when the page was read, and one row of what can be done with it.
    const block = article.getByTestId('guide-title-block');
    await expect(block.locator('h1')).toHaveText('Getting around');
    await expect(block.getByTestId('guide-title-dates')).toHaveText(/^Read \d+ \w+ \d{4} · /);
    await expect(block.getByTestId('edit-page')).toBeVisible();
    await expect(block.getByTestId('guides-on-map')).toBeVisible();
    await expect(block.getByTestId('guide-title-site')).toHaveAttribute('target', '_blank');
    // Nothing of it stands between the block and the text.
    await expect(article.getByTestId('edit-page')).toHaveCount(1);
    await expect(article.getByTestId('guides-on-map')).toHaveCount(1);
    // The other pages of its section, this one marked.
    await expect(aside.getByTestId('guide-aside-page')).toHaveText([
      'Welcome to the Sundered Isle',
      'Getting around',
      'Isle portal',
    ]);
    await expect(aside.getByTestId('guide-aside-page').nth(1)).toHaveAttribute(
      'aria-current',
      'page',
    );
    // A heading beside the page goes to it, and is marked as the one read.
    await aside.getByTestId('on-this-page-entry').nth(2).click();
    await expect(aside.getByTestId('on-this-page-entry').nth(2)).toHaveAttribute(
      'aria-current',
      'location',
    );

    // "More" has "All pages".
    await bar.getByTestId('guide-bar-more').click();
    await bar.getByTestId('guide-bar-all-pages').click();
    await expect(guides.getByTestId('guides-all')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('a page’s contents leave out unlisted headings, a tool of the site is a button, and a list shows each page’s own credit', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await page.route('**/packs/demo/manifest.json', async (route) => {
      const response = await route.fetch();
      const manifest = (await response.json()) as Record<string, unknown>;
      await route.fulfill({
        json: {
          ...manifest,
          pageLayout: 'guide',
          toolLinks: [{ hosts: ['wiki.example.org'], address: '/tools/planner/*' }],
        },
      });
    });
    const credits: Record<string, string> = {
      'demo:guide:wiki-blades': 'Ada Reed · Updated March 3, 2026',
      'demo:guide:wiki-stonebreaker-maul': 'Bo Fen · Updated May 9, 2026',
    };
    await page.route('**/packs/demo/guides.json', async (route) => {
      const response = await route.fetch();
      interface Guide {
        id: string;
        body: string;
        source?: Record<string, unknown>;
      }
      const all = (await response.json()) as Guide[];
      await route.fulfill({
        response,
        json: all.map((guide): Guide => {
          if (guide.id === 'demo:guide:wiki-travel') {
            return {
              ...guide,
              body: guide.body
                .replace('### At night', '### At night {.unlisted}')
                .replace(
                  '## By boat',
                  '[Open in planner](https://wiki.example.org/tools/planner/ab12#x9)\n\n## By boat',
                ),
            };
          }
          const credit = credits[guide.id];
          return credit && guide.source ? { ...guide, source: { ...guide.source, credit } } : guide;
        }),
      });
    });
    await openGuides(page);
    const guides = page.getByTestId('guides-screen');
    const bar = guides.getByTestId('guide-bar');
    await bar.getByTestId('guide-bar-entry').first().click();
    await bar
      .getByTestId('guide-bar-menu')
      .getByTestId('guide-bar-row')
      .filter({ hasText: 'Getting around' })
      .click();
    const article = guides.getByTestId('guides-page');
    // The heading stays in the text, without its mark, and off the list.
    await expect(article.locator('.guides-page-body h3')).toHaveText('At night');
    await expect(article.getByTestId('guide-aside').getByTestId('on-this-page-entry')).toHaveText([
      /1\s*On foot/,
      /2\s*By boat/,
      /3\s*By waystone/,
    ]);
    const tool = article.locator('.guides-page-body a.tool-link');
    await expect(tool).toHaveText('Open in planner');
    await expect(tool).toHaveAttribute('data-atlas-tool-link', '');
    await expect(tool).toHaveAttribute('href', 'https://wiki.example.org/tools/planner/ab12#x9');
    await expect(tool).toHaveCSS('border-top-style', 'solid');

    // The pages of a section as a list: each with its own credit, as the pages differ.
    await bar.getByTestId('guide-bar-entry').nth(2).click();
    await bar.getByTestId('guide-bar-row-lead').click();
    const contents = guides.getByTestId('guides-contents');
    await contents.getByTestId('guides-section-view-list').click();
    await expect(contents.getByTestId('guides-page-credit')).toContainText([
      'Ada Reed · Updated March 3, 2026',
      'Bo Fen · Updated May 9, 2026',
    ]);
    expect(errors).toEqual([]);
  });

  test('the page-look button changes the layout of a source, and the choice is kept', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await asGuide(page);
    await openGuides(page);
    const guides = page.getByTestId('guides-screen');
    const look = guides.getByTestId('guides-look');
    await expect(look).toHaveAttribute('data-layout', 'guide');
    await look.click();
    await expect(guides.getByTestId('guides-layout-guide')).toHaveAttribute('aria-checked', 'true');
    await expect(guides.getByTestId('guides-layout-guide')).toContainText(
      'the site’s rules file chose it',
    );
    await guides.getByTestId('guides-layout-wiki').click();
    await expect(guides).toHaveAttribute('data-layout', 'wiki');
    await expect(guides.getByTestId('guide-bar')).toHaveCount(0);
    await expect(guides.getByTestId('guides-bar')).toBeVisible();

    // Kept on the device: the same after the app is opened again.
    await expect(page.locator('html')).toHaveAttribute('data-saving', 'false');
    await page.reload();
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');
    await page.getByTestId('section-guides').click();
    await expect(guides).toHaveAttribute('data-layout', 'wiki');
    await guides.getByTestId('guides-look').click();
    await guides.getByTestId('guides-layout-guide').click();
    await expect(guides.getByTestId('guide-bar')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('a pack that does not say so keeps the wiki layout, and can be shown as a guide', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await openGuides(page);
    const guides = page.getByTestId('guides-screen');
    await expect(guides).toHaveAttribute('data-layout', 'wiki');
    await expect(guides.getByTestId('guides-bar')).toBeVisible();
    await expect(guides.getByTestId('guide-bar')).toHaveCount(0);
    await guides.getByTestId('guides-look').click();
    await expect(guides.getByTestId('guides-layout-wiki')).toHaveAttribute('aria-checked', 'true');
    await expect(guides.getByTestId('guides-layout-guide')).not.toContainText('rules file');
    await guides.getByTestId('guides-layout-guide').click();
    await expect(guides.getByTestId('guide-bar')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('a section’s pages are tiles in the Guide layout and a list in the wiki layout, either way on request', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await asGuide(page);
    await openGuides(page);
    const guides = page.getByTestId('guides-screen');
    const bar = guides.getByTestId('guide-bar');
    await bar.getByTestId('guide-bar-entry').nth(2).click();
    await bar.getByTestId('guide-bar-row-lead').click();
    const contents = guides.getByTestId('guides-contents');
    await expect(contents.locator('.guides-title')).toHaveText('Gear');
    await expect(contents.getByTestId('guides-section-view-tiles')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const tiles = contents.getByTestId('guides-section-tiles').getByTestId('guides-tile');
    await expect(tiles).toHaveCount(4);
    await expect(tiles.first()).toContainText('Blades');

    await contents.getByTestId('guides-section-view-list').click();
    await expect(contents.getByTestId('guides-section-tiles')).toHaveCount(0);
    await expect(contents.getByTestId('guides-page-link')).toHaveCount(4);
    await contents.getByTestId('guides-section-view-tiles').click();
    await tiles.filter({ hasText: 'Stonebreaker maul' }).click();
    await expect(guides.getByTestId('guides-page')).toHaveAttribute(
      'data-guide',
      'demo:guide:wiki-stonebreaker-maul',
    );

    // The wiki layout lists a section's pages at first.
    await guides.getByTestId('guides-look').click();
    await guides.getByTestId('guides-layout-wiki').click();
    await guides.getByTestId('guides-back').click();
    await expect(contents.getByTestId('guides-section-view-list')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(contents.getByTestId('guides-page-link')).toHaveCount(4);
    expect(errors).toEqual([]);
  });

  test('a coloured word is shown in the nearest of Atlas’s five term colours, in both themes', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await page.goto('./');
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');
    await page.getByTestId('section-guides').click();
    const guides = page.getByTestId('guides-screen');
    await guides.getByTestId('guides-search').fill('Stonebreaker maul');
    await guides.getByTestId('guides-result').first().click();
    const word = guides.locator('.text-colour', { hasText: 'gold' });
    // Written #c9a227, a gold: the first term colour, with a dotted line under it.
    await expect(word).toHaveAttribute('data-text-colour', '#c9a227');
    await expect(word).toHaveAttribute('data-term', '1');
    const shown = () =>
      word.evaluate((node) => {
        const style = getComputedStyle(node);
        return { colour: style.color, line: style.textDecorationLine };
      });
    expect(await shown()).toEqual({ colour: 'rgb(230, 195, 106)', line: 'underline' });
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
    });
    expect((await shown()).colour).toBe('rgb(122, 88, 0)');
    expect(errors).toEqual([]);
  });
});

test.describe('on a phone', () => {
  const { defaultBrowserType: _browser, ...pixel } = devices['Pixel 7'];
  test.use({ ...pixel, viewport: { width: 390, height: 844 }, layout: null });

  test('the bar is a row of sections that scrolls, and the headings stay at the top of the page', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await asGuide(page);
    await page.goto('./?ui=touch');
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');
    await page.getByTestId('section-guides').tap();
    const guides = page.getByTestId('guides-screen');
    const bar = guides.getByTestId('guide-bar');
    await expect(bar.getByTestId('guide-bar-entry')).toHaveText(['Basics', 'The isle', 'Gear']);
    for (const entry of await bar.getByTestId('guide-bar-entry').all()) {
      expect((await entry.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    // A section opens its page of tiles: no menu drops down on a phone.
    await bar.getByTestId('guide-bar-entry').first().tap();
    await expect(bar.getByTestId('guide-bar-menu')).toHaveCount(0);
    const contents = guides.getByTestId('guides-contents');
    await expect(contents.locator('.guides-title')).toHaveText('Basics');
    await contents
      .getByTestId('guides-section-tiles')
      .getByTestId('guides-tile')
      .filter({ hasText: 'Getting around' })
      .tap();
    // "On this page" is at the top of the page, as in the wiki layout; nothing stands beside it.
    await expect(guides.getByTestId('guide-aside')).toHaveCount(0);
    await expect(guides.getByTestId('on-this-page-toggle')).toBeVisible();
    const width = await guides.evaluate((node) => node.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);
    expect(errors).toEqual([]);
  });
});
