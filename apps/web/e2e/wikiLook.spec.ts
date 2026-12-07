import { mkdir } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { devices, type Page } from '@playwright/test';
import { collectErrors, openGuidesSection, storedSetting } from './helpers';
import { expect, test } from './layout';

/**
 * A wiki's own look (`look.json`, see `wikiLook.ts` in the schema
 * package and `guideLook.ts`), on the demo wiki's made-up pages with a
 * made-up look, "Parchment": a cream page with a paper picture, dark brown
 * words in a serif, blue links, headings with a rule and a small leaf
 * before them, and cards and tables of its own. Nothing of it comes from
 * a real site. The switch "Atlas look / Wiki's look" in the head of Guides
 * shows one or the other, and keeps the choice with the person's own
 * pages. With ATLAS_LOOK_SHOTS set to a folder, the tests also keep
 * screenshots there.
 */

test.use({ layout: 'standard', viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });

const SHOTS = process.env.ATLAS_LOOK_SHOTS;
const { defaultBrowserType: _browser, ...pixel } = devices['Pixel 7'];

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS.replace(/\/$/u, '')}/${name}.png` });
}

/** A PNG of `width` by `height` pixels, each as `colour` gives it. */
function png(width: number, height: number, colour: (x: number, y: number) => number[]): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = table[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(body));
    return Buffer.concat([head, body, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) rows.set(colour(x, y), y * (width * 4 + 1) + 1 + x * 4);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** A faint paper grain, and a small green leaf. */
const PAPER = png(24, 24, (x, y) => {
  const grain = ((x * 7 + y * 13) % 11) - 5;
  return [246 + grain, 239 + grain, 220 + grain, 255];
});
const LEAF = png(16, 16, (x, y) => {
  const inside = (x - 8) ** 2 / 36 + (y - 8) ** 2 / 16 <= 1 && Math.abs(x - y) < 7;
  return inside ? [70, 130, 60, 255] : [0, 0, 0, 0];
});

const BORDER = '#c9b28a';
const LOOK = {
  version: 1,
  parts: {
    page: {
      colour: '#2b2118',
      background: '#f6efdc',
      picture: 'p-paper',
      pictureRepeat: 'repeat',
      font: ['Georgia', 'Times New Roman', 'serif'],
      fontSize: 16,
      lineHeight: 1.6,
    },
    link: { colour: '#1d5f8a', underline: false },
    h1: {
      colour: '#4a2c0f',
      font: ['Georgia', 'serif'],
      fontWeight: 400,
      borderWidth: [0, 0, 1, 0],
      borderStyle: ['none', 'none', 'solid', 'none'],
      borderColour: [BORDER, BORDER, BORDER, BORDER],
      padding: [0, 0, 4, 0],
    },
    h2: {
      colour: '#4a2c0f',
      font: ['Georgia', 'serif'],
      fontWeight: 700,
      borderWidth: [0, 0, 1, 0],
      borderStyle: ['none', 'none', 'solid', 'none'],
      borderColour: [BORDER, BORDER, BORDER, BORDER],
      icon: { picture: 'p-leaf', width: 16, height: 16 },
    },
    h3: {
      colour: '#4a2c0f',
      font: ['Georgia', 'serif'],
      fontWeight: 700,
      icon: { picture: 'p-leaf', width: 16, height: 16 },
    },
    quote: {
      background: '#efe4c8',
      borderWidth: [0, 0, 0, 4],
      borderStyle: ['none', 'none', 'none', 'solid'],
      borderColour: [BORDER, BORDER, BORDER, '#8a6d3b'],
    },
  },
  forms: {
    card: {
      box: {
        background: '#fffaf0',
        borderWidth: [1, 1, 1, 1],
        borderStyle: ['solid', 'solid', 'solid', 'solid'],
        borderColour: [BORDER, BORDER, BORDER, BORDER],
        radius: [2, 2, 2, 2],
        shadow: { x: 0, y: 1, blur: 3, spread: 0, colour: '#00000026' },
      },
      title: { background: '#e9dcc0', colour: '#4a2c0f' },
    },
    table: {
      box: {
        background: '#fffaf0',
        borderWidth: [1, 1, 1, 1],
        borderStyle: ['solid', 'solid', 'solid', 'solid'],
        borderColour: [BORDER, BORDER, BORDER, BORDER],
      },
      head: { background: '#e9dcc0', colour: '#4a2c0f' },
    },
  },
  files: [
    { id: 'p-paper', type: 'picture', file: 'look/p-paper.png' },
    { id: 'p-leaf', type: 'picture', file: 'look/p-leaf.png' },
  ],
};

/** The demo's manifest says it keeps a wiki's look, as the app writes it when it keeps one. */
async function markLook(page: Page): Promise<void> {
  await page.route('**/packs/demo/manifest.json', async (route) => {
    const manifest = (await (await route.fetch()).json()) as Record<string, unknown>;
    return route.fulfill({ json: { ...manifest, look: true } });
  });
}

/** Serves the demo wiki with the made-up look, in a theme. */
async function serveLook(page: Page, theme: 'dark' | 'light', look: unknown = LOOK): Promise<void> {
  await page.route('**/config.json', async (route) => {
    const config = (await (await route.fetch()).json()) as Record<string, unknown>;
    return route.fulfill({ json: { ...config, theme } });
  });
  await markLook(page);
  await page.route('**/packs/demo/look.json', (route) => route.fulfill({ json: look }));
  await page.route('**/packs/demo/look/p-paper.png', (route) =>
    route.fulfill({ body: PAPER, contentType: 'image/png' }),
  );
  await page.route('**/packs/demo/look/p-leaf.png', (route) =>
    route.fulfill({ body: LEAF, contentType: 'image/png' }),
  );
}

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
  await expect(page.getByTestId('guides-page').locator('h1')).toHaveText(name);
}

const area = (page: Page) => page.getByTestId('guides-body');
const css = (page: Page, selector: string, property: string) =>
  page
    .getByTestId('guides-page')
    .locator(selector)
    .first()
    .evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property);

async function choose(page: Page, look: 'wiki' | 'atlas'): Promise<void> {
  await page.getByTestId('guides-look').click();
  await page.getByTestId(`guides-look-${look}`).click();
  await expect(page.getByTestId('guides-look')).toHaveAttribute('data-look', look);
}

test.describe('on a computer', () => {
  for (const theme of ['dark', 'light'] as const) {
    test(`shows the pages in the wiki’s look, the same in the ${theme} theme, and in Atlas’s by choice`, async ({
      page,
    }) => {
      const errors = collectErrors(page);
      await serveLook(page, theme);
      await page.goto('./');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await openPage(page, 'Basics', 'Isle portal');

      // The wiki's look, by default: its page, words, links and headings.
      const button = page.getByTestId('guides-look');
      await expect(button).toHaveAttribute('data-look', 'wiki');
      await expect(button).toHaveAccessibleName(/^Look of the pages: Wiki’s look/u);
      await expect(area(page)).toHaveClass(/guide-look/u);
      await expect(area(page)).toHaveCSS('background-color', 'rgb(246, 239, 220)');
      await expect(area(page)).toHaveCSS('background-image', /p-paper\.png/u);
      await expect(area(page)).toHaveCSS('color', 'rgb(43, 33, 24)');
      expect(await css(page, '.guides-title', 'font-family')).toMatch(/^Georgia/u);
      expect(await css(page, '.guides-title', 'border-bottom-style')).toBe('solid');
      expect(await css(page, '.guides-page-body h3', 'color')).toBe('rgb(74, 44, 15)');
      expect(await css(page, '.guides-page-body h3', '--look-icon')).toMatch(/p-leaf\.png/u);
      await expect(
        page.getByTestId('guides-page').locator('.guides-page-body h3').first(),
      ).toHaveClass(/look-icon/u);
      // A card in the wiki's look, its title too.
      expect(await css(page, '.guide-card', 'background-color')).toBe('rgb(255, 250, 240)');
      expect(await css(page, '.guide-card-title', 'background-color')).toBe('rgb(233, 220, 192)');
      await shot(page, `wiki-look-desktop-${theme}`);

      // The menu: the two looks, the one shown checked.
      await button.click();
      const menu = page.getByRole('menu', { name: 'Look and layout of the pages' });
      await expect(menu.locator('[data-testid^="guides-look-"]')).toHaveText([
        /^Wiki’s look/u,
        /^Atlas look/u,
      ]);
      await expect(menu.getByRole('menuitemradio', { name: /^Wiki’s look/u })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();

      // Atlas's look: everything the wiki's look set is taken off.
      await choose(page, 'atlas');
      await expect(area(page)).not.toHaveClass(/guide-look/u);
      expect(await css(page, '.guides-page-body h3', 'color')).not.toBe('rgb(74, 44, 15)');
      await expect(page.getByTestId('guides-page').locator('.look-icon')).toHaveCount(0);
      await shot(page, `atlas-look-desktop-${theme}`);

      // Kept with the person's own pages, and after the app is opened again.
      await expect
        .poll(async () => {
          const stored = await storedSetting(page, 'ownPages:demo');
          return typeof stored === 'string' ? (JSON.parse(stored) as { look?: string }) : null;
        })
        .toMatchObject({ look: 'atlas' });
      await page.reload();
      await openPage(page, 'Basics', 'Isle portal');
      await expect(page.getByTestId('guides-look')).toHaveAttribute('data-look', 'atlas');
      await choose(page, 'wiki');
      await expect(area(page)).toHaveClass(/guide-look/u);

      // A page with a table and cards, in the wiki's look; what the app adds still works.
      await openPage(page, 'The isle', 'Waystones');
      const table = page.getByTestId('guides-page').locator('table').first();
      await expect(table).toBeVisible();
      expect(await css(page, 'table th', 'background-color')).toBe('rgb(233, 220, 192)');
      await shot(page, `wiki-look-desktop-${theme}-table`);
      expect(errors.filter((error) => !error.includes('Failed to load resource'))).toEqual([]);
    });
  }

  test('shows Atlas’s look by default where the rules file chose it, and no switch without a look', async ({
    page,
  }) => {
    await serveLook(page, 'dark', { ...LOOK, shown: 'atlas' });
    await page.goto('./');
    await openPage(page, 'Basics', 'Isle portal');
    await expect(page.getByTestId('guides-look')).toHaveAttribute('data-look', 'atlas');
    await expect(area(page)).not.toHaveClass(/guide-look/u);
    // A look that cannot be read is none: no switch, Atlas's look.
    await page.unrouteAll();
    await markLook(page);
    await page.route('**/packs/demo/look.json', (route) => route.fulfill({ json: { version: 9 } }));
    await page.reload();
    await openPage(page, 'Basics', 'Isle portal');
    // The button stays for the layout of the pages, and offers no look.
    await page.getByTestId('guides-look').click();
    await expect(page.getByTestId('guides-layout-wiki')).toBeVisible();
    await expect(page.getByTestId('guides-look-wiki')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(area(page)).not.toHaveClass(/guide-look/u);
  });
});

test.describe('on a phone', () => {
  test.use({ ...pixel, deviceScaleFactor: 2 });

  for (const theme of ['dark', 'light'] as const) {
    test(`offers the switch in the head and shows the wiki’s look in the ${theme} theme`, async ({
      page,
    }) => {
      await serveLook(page, theme);
      await page.goto('./');
      await openPage(page, 'Basics', 'Isle portal');
      await expect(page.getByTestId('guides-width')).toHaveCount(0);
      await expect(page.getByTestId('guides-look')).toBeVisible();
      await expect(area(page)).toHaveCSS('background-color', 'rgb(246, 239, 220)');
      // Nothing scrolls sideways.
      expect(
        await area(page).evaluate((element) => element.scrollWidth <= element.clientWidth),
      ).toBe(true);
      await shot(page, `wiki-look-phone-${theme}`);
      await choose(page, 'atlas');
      await shot(page, `atlas-look-phone-${theme}`);
    });
  }
});
