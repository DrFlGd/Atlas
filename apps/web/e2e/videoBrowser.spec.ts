import { mkdir, readFile } from 'node:fs/promises';
import { crc32, deflateSync } from 'node:zlib';
import {
  describePack,
  packDataSchema,
  type GuideEntry,
  type PackData,
  type Picture,
  type Video,
} from '@atlas/schema';
import type { Page, Route } from '@playwright/test';
import { collectErrors } from './helpers';
import { expect, test } from './layout';
import { choosePlace } from './touch';

/**
 * The Videos section (`VideosScreen.tsx`, `videoBrowser.ts`): every video
 * of the game shown and of the sources read with it, in two groups never
 * mixed, "Video guides" (a video guide added by its own link) and "From
 * the pages" (videos the pages of a wiki show, kept or not downloaded).
 * Everything is made up: a made-up video site (Clips, at
 * clips.example.org) and another (Reels, at reels.example.net), a video
 * guide of the demo's isle, and the demo wiki; nothing is read from any
 * site, and a video that was not downloaded is only checked to lead to
 * its own page, never opened.
 *
 * Set ATLAS_VIDEO_BROWSER_SHOTS to a folder to keep screenshots there,
 * light and dark, at twice the size.
 */

const SHOTS = process.env.ATLAS_VIDEO_BROWSER_SHOTS ?? 'test-results/video-browser';
test.use({
  layout: 'standard',
  viewport: { width: 1400, height: 900 },
  deviceScaleFactor: process.env.ATLAS_VIDEO_BROWSER_SHOTS ? 2 : 1,
});

test.beforeAll(async () => {
  await mkdir(SHOTS, { recursive: true });
});

/** Shows the app in a theme, for a screenshot. */
async function inTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.evaluate((theme) => {
    document.documentElement.dataset.theme = theme;
  }, theme);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

async function shoot(page: Page, name: string): Promise<void> {
  for (const theme of ['light', 'dark'] as const) {
    await inTheme(page, theme);
    await page.screenshot({ path: `${SHOTS.replace(/\/$/u, '')}/${name}-${theme}.png` });
  }
}

/** A made-up MP4 that plays (see `videoGuides.spec.ts`). */
const PLAYABLE_MP4 = () => readFile(new URL('fixtures/made-up-clip.mp4', import.meta.url));

/** A PNG picture of `width` by `height`, each pixel's colour given. */
function png(
  width: number,
  height: number,
  colour: (x: number, y: number) => [number, number, number],
): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    for (let x = 0; x < width; x++) raw.set(colour(x, y), row + 1 + x * 3);
  }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Made-up stills, drawn here: hills under a sky in the colours given. */
const still = (sky: [number, number, number], land: [number, number, number]) =>
  png(320, 180, (x, y) => {
    const hill = 110 + 18 * Math.sin(x / 37) + 8 * Math.sin(x / 11);
    if (y > hill) return land;
    const t = y / 110;
    return [
      Math.round(sky[0] * (0.7 + 0.3 * t)),
      Math.round(sky[1] * (0.7 + 0.3 * t)),
      Math.round(sky[2] * (0.7 + 0.3 * t)),
    ];
  });
const STILLS: Record<string, Buffer> = {
  'pictures/crossing-poster.png': still([150, 190, 235], [52, 92, 60]),
  'pictures/warden-poster.png': still([120, 130, 170], [70, 70, 80]),
  'pictures/stream-poster.png': still([235, 190, 140], [92, 70, 52]),
  'pictures/festival-poster.png': still([60, 50, 110], [200, 150, 60]),
};

// ---------------------------------------------------------------------------
// A video guide of the isle, a game of its own on this device

const PACK = 'videos-thornwood';
const GUIDE_CROSSING = `${PACK}:video:crossing`;

function videoGuidePack(): Record<string, string | Buffer> {
  const readAt = '2026-11-30T09:00:00Z';
  const source = (id: string, publishedOn: string): Video['source'] => ({
    url: `https://clips.example.org/watch/${id}`,
    site: 'Clips',
    credit: 'Made-up Maker',
    publishedOn,
    readAt,
  });
  const videos: Video[] = [
    {
      id: GUIDE_CROSSING,
      title: 'Crossing the Thornwood',
      file: 'videos/crossing.mp4',
      duration: 754,
      poster: `${PACK}:picture:crossing-poster`,
      chapters: [
        { title: 'The waystone', start: 0, end: 95 },
        { title: 'The bridge', start: 95, end: 754 },
      ],
      source: source('crossing', '2026-11-01'),
    },
    {
      id: `${PACK}:video:warden`,
      title: 'The stone warden, slowly',
      duration: 1312,
      poster: `${PACK}:picture:warden-poster`,
      source: source('warden', '2026-11-20'),
      notKept: 'notAsked',
    },
    {
      id: `${PACK}:video:stream`,
      title: 'Following the stream',
      file: 'videos/stream.mp4',
      duration: 412,
      poster: `${PACK}:picture:stream-poster`,
      source: source('stream', '2026-10-12'),
    },
  ];
  const guides: GuideEntry[] = videos.map((video, order) => ({
    id: video.id.replace(':video:', ':guide:'),
    title: video.title,
    body: `${video.title}, a made-up video of the isle.`,
    locationIds: [],
    order,
    video: video.id,
  }));
  const pictures: Picture[] = ['crossing', 'warden', 'stream'].map((name) => ({
    id: `${PACK}:picture:${name}-poster`,
    file: `pictures/${name}-poster.png`,
    caption: name,
    source: `https://clips.example.org/watch/${name}`,
    shareable: false,
  }));
  const parts = { guides, videos, pictures };
  const pack: PackData = {
    manifest: {
      schemaVersion: 2,
      gameId: PACK,
      title: 'Thornwood on foot',
      packVersion: '1.0.0',
      gamePatch: 'any',
      attribution: [{ name: 'Clips', url: 'https://clips.example.org/list/thornwood' }],
      idMigrations: {},
      pagesInOrder: true,
    },
    maps: [],
    layers: [],
    regions: [],
    categoryGroups: [],
    categories: [],
    locations: [],
    entities: [],
    checklists: [],
    checklistItems: [],
    links: [],
    presets: [],
    ...parts,
  };
  const manifest = describePack(pack, {
    updated: readAt,
    writtenBy: { name: 'Atlas', version: '0.0.0' },
    source: {
      importer: { id: 'atlas-videos', title: 'Videos' },
      pages: [{ url: 'https://clips.example.org/list/thornwood', importedAt: readAt }],
      site: 'Clips',
    },
  });
  packDataSchema.parse({ ...pack, manifest });
  return {
    'manifest.json': JSON.stringify(manifest),
    'guides.json': JSON.stringify(parts.guides),
    'videos.json': JSON.stringify(parts.videos),
    'pictures.json': JSON.stringify(parts.pictures),
    'pictures/crossing-poster.png': STILLS['pictures/crossing-poster.png']!,
    'pictures/warden-poster.png': STILLS['pictures/warden-poster.png']!,
    'pictures/stream-poster.png': STILLS['pictures/stream-poster.png']!,
  };
}

// ---------------------------------------------------------------------------
// Videos the demo wiki's pages show: two kept, one not downloaded

const PORTAL = 'demo:guide:wiki-portal';
const FOOT_URL = 'https://clips.example.org/watch/on-foot';
const FORD_URL = 'https://clips.example.org/watch/ford';
const FESTIVAL_URL = 'https://reels.example.net/r/lantern-festival';
const VIDEO_LINES = `

### On foot

*Video:* [The isle on foot](${FOOT_URL})

*Video:* [The ford at night](${FORD_URL})

*Video:* [Lantern festival on the isle](${FESTIVAL_URL})
`;

const PAGE_VIDEOS: Video[] = [
  {
    id: 'demo:video:on-foot',
    title: 'The isle on foot',
    file: 'videos/on-foot.mp4',
    duration: 754,
    source: {
      url: FOOT_URL,
      site: 'Clips',
      credit: 'Another Made-up Maker',
      publishedOn: '2026-09-02',
      readAt: '2026-12-10T09:00:00Z',
    },
    pageLinks: [FOOT_URL],
  },
  {
    id: 'demo:video:festival',
    title: 'Lantern festival on the isle',
    file: 'videos/festival.mp4',
    duration: 95,
    poster: 'demo:picture:festival-poster',
    source: {
      url: FESTIVAL_URL,
      site: 'Reels',
      credit: 'Festival Friends',
      publishedOn: '2026-12-01',
      readAt: '2026-12-10T09:00:00Z',
    },
    pageLinks: [FESTIVAL_URL],
  },
];

/** Serves a video file in parts, as the pack protocol does, so it can start anywhere. */
function serveVideo(route: Route, file: Buffer): Promise<void> {
  const range = /^bytes=(\d+)-(\d*)$/u.exec(route.request().headers().range ?? '');
  const headers = { 'access-control-allow-origin': '*', 'accept-ranges': 'bytes' };
  if (!range) return route.fulfill({ headers, contentType: 'video/mp4', body: file });
  const start = Number(range[1]);
  const end = range[2] ? Math.min(Number(range[2]), file.length - 1) : file.length - 1;
  return route.fulfill({
    status: 206,
    contentType: 'video/mp4',
    headers: { ...headers, 'content-range': `bytes ${start}-${end}/${file.length}` },
    body: file.subarray(start, end + 1),
  });
}

/** Serves the demo with videos its pages show, and the video guide, a game of its own. */
async function serveVideos(page: Page): Promise<void> {
  const clip = await PLAYABLE_MP4();
  const files = videoGuidePack();
  await page.route('**/config.json', async (route) => {
    const config = (await (await route.fetch()).json()) as Record<string, unknown>;
    return route.fulfill({
      json: {
        ...config,
        packs: [
          { id: 'demo', url: 'packs/demo/', title: 'Atlas demo world' },
          { id: PACK, url: `packs/${PACK}/`, title: 'Thornwood on foot' },
        ],
      },
    });
  });
  await page.route('**/packs/demo/manifest.json', async (route) => {
    const manifest = (await (await route.fetch()).json()) as Record<string, unknown>;
    return route.fulfill({ json: { ...manifest, pageVideos: true } });
  });
  await page.route('**/packs/demo/guides.json', async (route) => {
    const guides = (await (await route.fetch()).json()) as { id: string; body: string }[];
    return route.fulfill({
      json: guides.map((guide) =>
        guide.id === PORTAL ? { ...guide, body: `${guide.body}${VIDEO_LINES}` } : guide,
      ),
    });
  });
  await page.route('**/packs/demo/pictures.json', async (route) => {
    const pictures = (await (await route.fetch()).json()) as unknown[];
    return route.fulfill({
      json: [
        ...pictures,
        {
          id: 'demo:picture:festival-poster',
          file: 'pictures/festival-poster.png',
          caption: 'Lantern festival',
          shareable: false,
        },
      ],
    });
  });
  await page.route('**/packs/demo/pictures/festival-poster.png', (route) =>
    route.fulfill({ contentType: 'image/png', body: STILLS['pictures/festival-poster.png']! }),
  );
  await page.route('**/packs/demo/videos.json', (route) => route.fulfill({ json: PAGE_VIDEOS }));
  await page.route('**/packs/demo/videos/*.mp4', (route) => serveVideo(route, clip));
  await page.route(`**/packs/${PACK}/**`, (route: Route) => {
    const name = new URL(route.request().url()).pathname.split(`/packs/${PACK}/`)[1] ?? '';
    if (name.endsWith('.mp4')) return serveVideo(route, clip);
    const file = files[name];
    if (file === undefined) return route.fulfill({ status: 404, body: 'not found' });
    if (typeof file === 'string')
      return route.fulfill({ contentType: 'application/json', body: file });
    return route.fulfill({ contentType: 'image/png', body: file });
  });
}

/** Opens the demo with the video guide read with it. */
async function withVideos(page: Page): Promise<void> {
  await serveVideos(page);
  await page.goto('./');
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');
  await page.getByTestId('section-guides').click();
  await page.getByTestId('add-guides-from').click();
  await page.getByTestId('guides-from-choice').filter({ hasText: 'Thornwood on foot' }).click();
  await expect(page.getByTestId('guides-from-game')).toHaveText(/Thornwood on foot/);
}

const cards = (page: Page) => page.getByTestId('videos-grid').getByTestId('videos-card');
const titles = (page: Page) => cards(page).locator('.videos-card-title');
const noise = (errors: string[]) =>
  errors.filter((e) => !e.includes('404') && !/media|video|MEDIA_ERR|NotSupported/iu.test(e));

test.describe('the Videos section', () => {
  test('lists video guides and the pages’ videos apart, newest first, and plays one', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    const asked: string[] = [];
    page.on('request', (request) => {
      if (!/^http:\/\/(127\.0\.0\.1|localhost)/u.test(request.url())) asked.push(request.url());
    });
    await withVideos(page);

    // A moment of a video guide's video linked to a location, from the location's card.
    await page.getByTestId('section-map').click();
    await choosePlace(page, 'Thornwood waystone 1');
    await page.getByTestId('video-moments').getByTestId('add-video-moment').click();
    const form = page.getByTestId('video-moment-form');
    await form.getByTestId('video-moment-video').selectOption(GUIDE_CROSSING);
    await form.getByTestId('video-moment-chapter').selectOption({ label: '1:35 The bridge' });
    await form.getByTestId('video-moment-save').click();
    await expect(form).toHaveCount(0);

    // The section is on the rail, after Guides.
    const rail = page.locator('.touch-rail [data-testid^="section-"]');
    const order = await rail.evaluateAll((all) => all.map((one) => one.dataset.testid));
    expect(order.indexOf('section-videos')).toBe(order.indexOf('section-guides') + 1);
    await page.getByTestId('section-videos').click();
    await expect(page.getByTestId('videos-screen')).toBeVisible();
    // The note of the link made goes by itself.
    await expect(page.locator('.touch-toast')).toHaveCount(0, { timeout: 10_000 });

    // Video guides first: newest first, the one not downloaded marked so and leading to its page.
    await expect(page.getByTestId('videos-tab-guides')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('videos-tab-guides')).toContainText('3');
    await expect(page.getByTestId('videos-tab-pages')).toContainText('3');
    await expect(titles(page)).toHaveText([
      'The stone warden, slowly',
      'Crossing the Thornwood',
      'Following the stream',
    ]);
    await expect(cards(page).first()).toContainText('Clips · Made-up Maker');
    await expect(cards(page).first().getByTestId('videos-not-downloaded')).toHaveText(
      'Not downloaded',
    );
    await expect(cards(page).first()).toHaveAttribute(
      'href',
      'https://clips.example.org/watch/warden',
    );
    await expect(cards(page).nth(1)).toContainText('12:34');
    await expect(cards(page).nth(1).locator('img')).toHaveAttribute('src', /crossing-poster/u);
    await shoot(page, '1-video-guides');

    // From the pages: the kept ones and the one not downloaded, never the video guides'.
    await page.getByTestId('videos-tab-pages').click();
    await expect(titles(page)).toHaveText([
      'Lantern festival on the isle',
      'The isle on foot',
      'The ford at night',
    ]);
    const ford = cards(page).filter({ hasText: 'The ford at night' });
    await expect(ford.getByTestId('videos-not-downloaded')).toHaveText('Not downloaded');
    await expect(ford).toHaveAttribute('href', FORD_URL);
    await expect(ford).toHaveAttribute('target', '_blank');
    // Its site is named as the site of the videos kept from its host.
    await expect(ford).toContainText('Clips');
    await shoot(page, '2-from-the-pages');

    // A site, and a search.
    const site = page.getByTestId('videos-site');
    await expect(site.locator('option')).toHaveText(['All sites', 'Clips', 'Reels']);
    await site.selectOption('Reels');
    await expect(titles(page)).toHaveText(['Lantern festival on the isle']);
    await site.selectOption('');
    await page.getByTestId('videos-search').fill('ford');
    await expect(titles(page)).toHaveText(['The ford at night']);
    await page.getByTestId('videos-search').fill('nothing like it');
    await expect(page.getByTestId('videos-empty')).toHaveText('No videos match.');
    await page.getByTestId('videos-search').fill('');

    // Playing one: the player, and the page that shows it, which leads there.
    await cards(page).filter({ hasText: 'The isle on foot' }).click();
    const open = page.getByTestId('videos-open');
    await expect(open.getByTestId('video-element')).toHaveAttribute('src', /on-foot\.mp4$/u);
    await expect(open.getByTestId('videos-page')).toHaveText(['Isle portal']);
    await open.getByTestId('videos-page').click();
    await expect(page.getByTestId('guides-page').locator('h1')).toHaveText('Isle portal');

    // A video guide's video: its chapters, its page, and the location linked to a moment of it.
    await page.getByTestId('section-videos').click();
    await open.getByTestId('videos-back').click();
    await page.getByTestId('videos-tab-guides').click();
    await cards(page).filter({ hasText: 'Crossing the Thornwood' }).click();
    await expect(open.getByTestId('video-chapter')).toHaveCount(2);
    await expect(open.getByTestId('videos-page')).toHaveText(['Crossing the Thornwood']);
    await expect(open.getByTestId('videos-place')).toHaveText([
      /Thornwood waystone 1\s*Seen at 1:35 — The bridge/u,
    ]);
    await open.getByTestId('videos-place-play').click();
    await expect
      .poll(() =>
        open
          .getByTestId('video-element')
          .evaluate((video) => Math.round((video as HTMLVideoElement).currentTime)),
      )
      .toBeGreaterThanOrEqual(95);
    await open.getByTestId('video-element').evaluate((video) => {
      (video as HTMLVideoElement).pause();
    });
    await open.evaluate((element) => {
      element.scrollTop = 0;
    });
    await shoot(page, '3-playing');

    // Escape goes back to all of them; pressing the location goes to it on the map.
    await page.keyboard.press('Escape');
    await expect(open).toHaveCount(0);
    await cards(page).filter({ hasText: 'Crossing the Thornwood' }).click();
    await open.getByTestId('videos-place').click();
    await expect(page.getByTestId('selected-name')).toHaveText('Thornwood waystone 1');

    expect(asked).toEqual([]);
    expect(noise(errors)).toEqual([]);
  });

  test('on a phone, it is in the bar of sections, as a grid that plays a video', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await withVideos(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('section-videos').click();
    await expect(page.locator('.touch-bar').getByTestId('section-videos')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(titles(page)).toHaveCount(3);
    await shoot(page, '4-phone-grid');
    await cards(page).filter({ hasText: 'Crossing the Thornwood' }).click();
    await expect(page.getByTestId('videos-open').getByTestId('video-element')).toBeVisible();
    await shoot(page, '5-phone-playing');
    expect(noise(errors)).toEqual([]);
  });

  test('a game without videos has no Videos section', async ({ page }) => {
    await page.goto('./');
    await expect(page.getByTestId('marker-count')).toHaveText('5,000');
    await expect(page.getByTestId('section-guides')).toBeVisible();
    await expect(page.getByTestId('section-videos')).toHaveCount(0);
    // A page that shows a video not downloaded is enough.
    await page.route('**/packs/demo/guides.json', async (route) => {
      const guides = (await (await route.fetch()).json()) as { id: string; body: string }[];
      return route.fulfill({
        json: guides.map((guide) =>
          guide.id === PORTAL
            ? { ...guide, body: `${guide.body}\n\n*Video:* [The ford at night](${FORD_URL})\n` }
            : guide,
        ),
      });
    });
    await page.reload();
    await expect(page.getByTestId('section-videos')).toBeVisible();
    await page.getByTestId('section-videos').click();
    await page.getByTestId('videos-tab-guides').click();
    await expect(page.getByTestId('videos-empty')).toContainText('No video guide');
    await page.getByTestId('videos-tab-pages').click();
    await expect(titles(page)).toHaveText(['The ford at night']);
  });
});
