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

async function choose(page: Page, look: 'wiki' | 'atlas' | 'original'): Promise<void> {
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
      // No original pages here: none is offered.
      await expect(menu.locator('[data-testid^="guides-look-"]')).toHaveText([
        /^Atlas look/u,
        /^Wiki’s look/u,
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

/**
 * The original pages (`look/originals.json`, see `originalPages.ts` in the
 * schema package and `OriginalPage.tsx`): a made-up page of the demo wiki
 * as a made-up site showed it, with a made-up style sheet, a picture the
 * sheet shows, and things that must never run or load.
 */
const ORIGINAL_PAGE = {
  version: 1,
  url: 'https://wiki.example.org/wiki/Portal:Isle',
  html: `<!doctype html><html class="skin-moss"><head><link rel="stylesheet" href="https://wiki.example.org/load.css"></head>
<body class="page-portal"><div class="panel"><h2 id="tides">Tides</h2>
<p class="rare">Bring a lantern.</p>
<p><a href="https://wiki.example.org/wiki/Waystones" data-link-target="demo:guide:wiki-waystones">The waystones</a>
<a href="#tides">Up</a></p>
<p>Gather <a href="https://wiki.example.org/wiki/Saltleaf" data-link-target="demo:loc:0001">Saltleaf</a> and other <a href="https://wiki.example.org/wiki/Herbs" data-link-target="demo:guide:herbs">herbs</a>.</p>
<p class="faked"><button data-atlas-press="map" data-atlas-ids="demo:loc:0002">Not the app’s</button></p>
<img data-picture="demo:picture:wiki-waystone" alt="A waystone" width="40" height="40">
<script>window.parent.document.title = 'ran';</script>
<div class="box" onclick="window.parent.document.title = 'ran'" style="color: rgb(1, 2, 3); background-image: url(https://wiki.example.org/far.png)">Held</div>
<iframe src="https://wiki.example.org/ad"></iframe></div></body></html>`,
  sheets: [{ address: 'https://wiki.example.org/load.css' }],
};
const ORIGINAL_SHEET = `body { margin: 0; background: rgb(40, 60, 40); }
.skin-moss .panel { background: url(bg.png) rgb(220, 230, 200); color: rgb(30, 50, 30); padding: 12px; }
.rare { color: rgb(58, 123, 213); }
@import url(https://wiki.example.org/more.css);`;
const ORIGINALS = {
  version: 1,
  pages: { 'demo:guide:wiki-portal': 'look/o-portal.json' },
  sheets: [{ address: 'https://wiki.example.org/load.css', file: 'look/s-load.css' }],
  files: [{ remote: 'https://wiki.example.org/bg.png', file: 'look/p-bg.png' }],
};

test.describe('the original page', () => {
  test('is shown in a closed frame with the wiki’s sheet, and its links open in the app', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    const asked: string[] = [];
    page.on('request', (request) => {
      if (
        !request.url().startsWith('http://127.0.0.1') &&
        !request.url().startsWith('http://localhost')
      ) {
        asked.push(request.url());
      }
    });
    await serveLook(page, 'dark');
    await page.route('**/packs/demo/look/originals.json', (route) =>
      route.fulfill({ json: ORIGINALS }),
    );
    await page.route('**/packs/demo/look/o-portal.json', (route) =>
      route.fulfill({ json: ORIGINAL_PAGE }),
    );
    await page.route('**/packs/demo/look/s-load.css', (route) =>
      route.fulfill({ body: ORIGINAL_SHEET, contentType: 'text/css' }),
    );
    await page.route('**/packs/demo/look/p-bg.png', (route) =>
      route.fulfill({ body: PAPER, contentType: 'image/png' }),
    );
    await page.goto('./');
    await openPage(page, 'Basics', 'Isle portal');

    // The original page, by default where the pack keeps it.
    const button = page.getByTestId('guides-look');
    await expect(button).toHaveAttribute('data-look', 'original');
    const frame = page.getByTestId('original-page');
    await expect(frame).toHaveAttribute('data-state', 'shown');
    await expect(frame).toHaveAttribute('sandbox', 'allow-same-origin');
    const inside = page.frameLocator('[data-testid="original-page"]');
    await expect(inside.locator('.rare')).toHaveText('Bring a lantern.');
    // The wiki's sheet, its picture from the pack; the page's own style without its address.
    await expect(inside.locator('.rare')).toHaveCSS('color', 'rgb(58, 123, 213)');
    await expect(inside.locator('.panel')).toHaveCSS('background-color', 'rgb(220, 230, 200)');
    await expect(inside.locator('.panel')).toHaveCSS('background-image', /look\/p-bg\.png/u);
    await expect(inside.locator('.box')).toHaveCSS('color', 'rgb(1, 2, 3)');
    await expect(inside.locator('.box')).toHaveCSS('background-image', 'none');
    // The pack's picture in place of the site's.
    await expect(inside.locator('img')).toHaveAttribute('src', /pictures\/wiki-waystone\.png/u);
    // Nothing of the site that runs or loads, and no handler.
    await expect(inside.locator('script, iframe, link')).toHaveCount(0);
    await expect(inside.locator('[onclick]')).toHaveCount(0);
    await inside.locator('.box').click();
    expect(await page.title()).not.toBe('ran');
    // The frame is as tall as the page in it: nothing scrolls inside it.
    expect(
      await frame.evaluate(
        (el) =>
          (el as HTMLIFrameElement).contentDocument!.documentElement.scrollHeight <=
          el.getBoundingClientRect().height + 1,
      ),
    ).toBe(true);
    // The menu: the three looks, the original page checked.
    await button.click();
    const menu = page.getByRole('menu', { name: 'Look and layout of the pages' });
    await expect(menu.locator('[data-testid^="guides-look-"]')).toHaveText([
      /^Atlas look/u,
      /^Wiki’s look/u,
      /^Original page/u,
    ]);
    await expect(menu.getByRole('menuitemradio', { name: /^Original page/u })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await page.keyboard.press('Escape');

    // The app's own marks: on the map, and found, after each link to a location.
    const marks = inside.locator('.atlas-marks');
    await expect(marks).toHaveCount(2);
    // A page's own element that says it is the app's is not: its marks are taken out.
    await expect(inside.locator('.faked button')).not.toHaveAttribute('data-atlas-press');
    const tick = inside.getByRole('checkbox', { name: 'Found: Saltleaf 1' });
    await expect(tick).not.toBeChecked();
    await tick.check();
    await expect(tick).toBeChecked();
    await expect.poll(() => page.evaluate(() => document.title)).not.toBe('ran');
    // Shown found where the app shows it: in the marks written again.
    await expect(inside.getByRole('checkbox', { name: 'Found: Saltleaf 1' })).toBeChecked();
    await expect(inside.getByRole('button', { name: 'Show herbs on the map' })).toBeVisible();

    // A link the importer marked opens the app's page.
    await inside.getByText('The waystones').click();
    await expect(page.getByTestId('guides-page').locator('h1')).toHaveText('Waystones');
    // A page the pack keeps no original of: in the wiki's look.
    await expect(page.getByTestId('original-page')).toHaveCount(0);
    await expect(area(page)).toHaveClass(/guide-look/u);

    // The wiki's look and Atlas's, by choice.
    await openPage(page, 'Basics', 'Isle portal');
    await choose(page, 'wiki');
    await expect(page.getByTestId('original-page')).toHaveCount(0);
    await choose(page, 'atlas');
    await expect(area(page)).not.toHaveClass(/guide-look/u);
    await page.getByTestId('guides-look').click();
    await page.getByTestId('guides-look-original').click();
    await expect(page.getByTestId('original-page')).toHaveAttribute('data-state', 'shown');

    // The tick, from the app's record of what was found, once the page is shown again.
    await expect(inside.getByRole('checkbox', { name: 'Found: Saltleaf 1' })).toBeChecked();
    // A mark shows its location on the map.
    await inside.getByRole('button', { name: 'Show Saltleaf 1 on the map' }).click();
    await expect(page.getByTestId('guides-screen')).toBeHidden();

    // Nothing was asked of any site.
    expect(asked).toEqual([]);
    expect(errors.filter((error) => !error.includes('Failed to load resource'))).toEqual([]);
  });
});

/** A made-up page with tabs and folding sections of the common types, as a saved page has them. */
const TABS_PAGE = {
  version: 1,
  url: 'https://wiki.example.org/wiki/Portal:Isle',
  html: `<!doctype html><html><head></head><body><div class="content">
<div class="wds-tabber"><div class="wds-tabs__wrapper"><ul class="wds-tabs">
<li class="wds-tabs__tab wds-is-current"><div class="wds-tabs__tab-label"><a href="#">Day</a></div></li>
<li class="wds-tabs__tab"><div class="wds-tabs__tab-label"><a href="#">Night</a></div></li></ul></div>
<div class="wds-tab__content wds-is-current"><p>Sunny shore</p></div><div class="wds-tab__content"><p>Dark shore</p></div></div>
<div class="tabber"><div class="tabbertab" title="Spring"><p>Blossoms</p></div><div class="tabbertab" title="Winter"><p>Snow</p></div></div>
<div class="tabber tabber--live"><header class="tabber__header"><nav class="tabber__tabs">
<a class="tabber__tab" href="#tabber-a" aria-selected="true">Coast</a><a class="tabber__tab" href="#tabber-b" aria-selected="false">Hills</a></nav></header>
<section class="tabber__section"><article class="tabber__panel" id="tabber-a"><p>Waves</p></article><article class="tabber__panel" id="tabber-b"><p>Sheep</p></article></section></div>
<table class="wikitable mw-collapsible mw-collapsed"><tr><th>Drops</th></tr><tr><td>Silver key</td></tr></table>
<div class="mw-collapsible"><div class="mw-collapsible-content"><p>Long story</p></div></div>
<div class="tides" role="tablist" data-tab-on="tide-on" data-tab-off="tide-off"><div class="tide-names"><span class="tide-on" role="tab" aria-controls="tide-high" aria-selected="true">High tide</span>
<span class="tide-off" role="tab" aria-controls="tide-low" aria-selected="false">Low tide</span></div>
<div class="tide tide-shown" id="tide-high" role="tabpanel"><p>Boats float</p></div><div class="tide" id="tide-low" role="tabpanel"><p>Crabs walk</p></div></div>
<ul class="folds"><li><h3><span class="fold-row" aria-expanded="false" aria-controls="fold-gear">Gear <svg width="8" height="8"></svg></span></h3>
<div id="fold-gear" hidden><p>A lantern and a rope</p></div></li></ul>
</div></body></html>`,
  sheets: [
    {
      text: '.wds-tab__content { display: none; } .wds-tab__content.wds-is-current { display: block; } .tide { display: none; } .tide.tide-shown { display: block; } .fold-row { display: flex; }',
    },
  ],
};

test.describe('tabs and folding sections of the original page', () => {
  test('are switched by the app', async ({ page }) => {
    const errors = collectErrors(page);
    await serveLook(page, 'light');
    await page.route('**/packs/demo/look/originals.json', (route) =>
      route.fulfill({
        json: {
          version: 1,
          pages: { 'demo:guide:wiki-portal': 'look/o-tabs.json' },
          sheets: [],
          files: [],
        },
      }),
    );
    await page.route('**/packs/demo/look/o-tabs.json', (route) =>
      route.fulfill({ json: TABS_PAGE }),
    );
    await page.goto('./');
    await openPage(page, 'Basics', 'Isle portal');
    await expect(page.getByTestId('original-page')).toHaveAttribute('data-state', 'shown');
    const inside = page.frameLocator('[data-testid="original-page"]');

    // Fandom's tabs.
    await expect(inside.getByText('Sunny shore')).toBeVisible();
    await expect(inside.getByText('Dark shore')).toBeHidden();
    await inside.getByText('Night').click();
    await expect(inside.getByText('Dark shore')).toBeVisible();
    await expect(inside.getByText('Sunny shore')).toBeHidden();

    // The older Tabber: the app writes its row of tabs.
    await expect(inside.locator('.tabbernav a')).toHaveText(['Spring', 'Winter']);
    await expect(inside.getByText('Snow')).toBeHidden();
    await inside.locator('.tabbernav a', { hasText: 'Winter' }).click();
    await expect(inside.getByText('Snow')).toBeVisible();
    await expect(inside.getByText('Blossoms')).toBeHidden();

    // TabberNeue.
    await expect(inside.getByText('Sheep')).toBeHidden();
    await inside.getByText('Hills').click();
    await expect(inside.getByText('Sheep')).toBeVisible();
    await expect(inside.getByText('Waves')).toBeHidden();

    // Folding sections: folded as the page says, with the app's button where the page has none.
    await expect(inside.getByText('Silver key')).toBeHidden();
    const table = inside.locator('table.mw-collapsible');
    await table.getByRole('button', { name: 'show' }).click();
    await expect(inside.getByText('Silver key')).toBeVisible();
    await expect(table.getByRole('button', { name: 'hide' })).toBeVisible();
    await expect(inside.getByText('Long story')).toBeVisible();
    await inside.locator('div.mw-collapsible').getByRole('button', { name: 'hide' }).click();
    await expect(inside.getByText('Long story')).toBeHidden();

    // Tabs and a folding part marked as the web marks them, as a page's reader may keep them.
    await expect(inside.getByText('Boats float')).toBeVisible();
    await expect(inside.getByText('Crabs walk')).toBeHidden();
    await inside.getByRole('tab', { name: 'Low tide' }).click();
    await expect(inside.getByText('Crabs walk')).toBeVisible();
    await expect(inside.getByText('Boats float')).toBeHidden();
    await expect(inside.getByRole('tab', { name: 'Low tide' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // The classes the reader named move with the tab shown.
    await expect(inside.getByRole('tab', { name: 'Low tide' })).toHaveClass('tide-on');
    await expect(inside.getByRole('tab', { name: 'High tide' })).toHaveClass('tide-off');
    await expect(inside.getByText('A lantern and a rope')).toBeHidden();
    await inside.getByText('Gear').click();
    await expect(inside.getByText('A lantern and a rope')).toBeVisible();
    await expect(inside.locator('.fold-row')).toHaveAttribute('aria-expanded', 'true');
    await inside.getByText('Gear').click();
    await expect(inside.getByText('A lantern and a rope')).toBeHidden();

    // Still the same page: nothing opened.
    await expect(page.getByTestId('guides-page').locator('h1')).toHaveText('Isle portal');
    expect(errors.filter((error) => !error.includes('Failed to load resource'))).toEqual([]);
  });
});
