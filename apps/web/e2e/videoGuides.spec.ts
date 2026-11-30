import { mkdir } from 'node:fs/promises';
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
import { DOWNLOADS_BUILD, mock, setUp } from './fakeShell';
import { collectErrors } from './helpers';
import { expect, test } from './layout';
import { choosePlace } from './touch';

/**
 * Video guides, from made-up videos of a made-up site (Clips, at
 * clips.example.org); nothing is read from any real site. A list of
 * videos read with the demo's map: its page shows the video with its
 * chapters, and a tile for one whose file was not kept; a moment of it
 * linked to a location, shown on the location's card; a link to a moment
 * written in the page editor. And the Importer: getting the video tools,
 * reading a list, choosing a quality for this import, downloading, and a
 * session the site stops by asking whether the reader is a person.
 *
 * Set ATLAS_VIDEO_SHOTS to a folder to keep screenshots, light and dark,
 * at twice the size.
 */

const SHOTS = process.env.ATLAS_VIDEO_SHOTS ?? 'test-results/video-guides';
if (process.env.ATLAS_VIDEO_SHOTS) test.use({ deviceScaleFactor: 2 });
test.use({ layout: 'standard' });

test.beforeAll(async () => {
  await mkdir(SHOTS, { recursive: true });
});

const FORMATS = (scale: number) => [
  {
    format_id: 'v360',
    ext: 'mp4',
    vcodec: 'avc1.4d401e',
    acodec: 'none',
    height: 360,
    filesize: 6_000_000 * scale,
  },
  {
    format_id: 'v720',
    ext: 'mp4',
    vcodec: 'avc1.4d401f',
    acodec: 'none',
    height: 720,
    filesize: 18_000_000 * scale,
  },
  {
    format_id: 'v1080',
    ext: 'mp4',
    vcodec: 'avc1.640028',
    acodec: 'none',
    height: 1080,
    filesize: 41_000_000 * scale,
  },
  { format_id: 'a', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', filesize: 3_000_000 * scale },
];

/** A made-up video, in the shape yt-dlp gives one. */
const CROSSING = {
  _type: 'video',
  id: 'crossing',
  title: 'Crossing the Thornwood',
  duration: 754,
  webpage_url: 'https://clips.example.org/watch/crossing',
  uploader: 'Made-up Maker',
  uploader_url: 'https://clips.example.org/maker',
  upload_date: '20261101',
  description:
    'A walk through the Thornwood, from the waystone to the old bridge.\nThe route on a map: https://clips.example.org/more/thornwood\n\nNo music, no talking.',
  chapters: [
    { title: 'The waystone', start_time: 0, end_time: 95 },
    { title: 'The bridge', start_time: 95, end_time: 370 },
    { title: 'The warden', start_time: 370, end_time: 754 },
  ],
  width: 1280,
  height: 720,
  formats: FORMATS(1),
};

const WARDEN = {
  ...CROSSING,
  id: 'warden',
  title: 'The stone warden, slowly',
  duration: 1312,
  webpage_url: 'https://clips.example.org/watch/warden',
  description: 'Every stone warden of the isle, one by one.',
  chapters: [],
  formats: FORMATS(2),
};

const FORD = {
  ...CROSSING,
  id: 'ford',
  title: 'The ford at night',
  duration: 300,
  webpage_url: 'https://clips.example.org/watch/ford',
  description: 'The ford, after dark.',
  chapters: [],
};

const LIST_URL = 'https://clips.example.org/list/thornwood';
const LIST = {
  _type: 'playlist',
  id: 'thornwood',
  title: 'Thornwood on foot',
  uploader: 'Made-up Maker',
  webpage_url: LIST_URL,
  entries: [CROSSING, WARDEN, FORD].map((one) => ({
    id: one.id,
    title: one.title,
    url: one.webpage_url,
    duration: one.duration,
  })),
};

const PACK = 'videos-thornwood';
const CROSSING_ID = `${PACK}:video:crossing`;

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

/** A made-up poster: a sky, hills and a wood, drawn here. */
const POSTER = png(320, 180, (x, y) => {
  const hill = 110 + 18 * Math.sin(x / 37) + 8 * Math.sin(x / 11);
  const wood = 135 + 6 * Math.sin(x / 5);
  if (y > wood) return [34, 62, 40];
  if (y > hill) return [74, 112, 70];
  const t = y / 110;
  return [Math.round(120 + 90 * t), Math.round(150 + 70 * t), Math.round(200 + 40 * t)];
});

/** Bytes standing in for an MP4 (the test's browser plays none). */
const FAKE_MP4 = Buffer.from('made-up bytes standing in for a video');

/** The video guide "Thornwood on foot", as the Importer would save it: one video kept, one not. */
function thornwoodPack(): Record<string, string | Buffer> {
  const readAt = '2026-11-30T09:00:00Z';
  const source = (video: typeof CROSSING): Video['source'] => ({
    url: video.webpage_url,
    site: 'Clips',
    credit: video.uploader,
    creditUrl: video.uploader_url,
    publishedOn: '2026-11-01',
    readAt,
  });
  const chapters = CROSSING.chapters.map((c) => ({
    title: c.title,
    start: c.start_time,
    end: c.end_time,
  }));
  const videos: Video[] = [
    {
      id: CROSSING_ID,
      title: CROSSING.title,
      file: 'videos/crossing.mp4',
      bytes: FAKE_MP4.length,
      duration: CROSSING.duration,
      width: 1280,
      height: 720,
      poster: `${PACK}:picture:crossing-poster`,
      chapters,
      source: source(CROSSING),
    },
    {
      id: `${PACK}:video:warden`,
      title: WARDEN.title,
      duration: WARDEN.duration,
      source: source(WARDEN),
      notKept: 'tooLarge',
      notKeptReason: 'It is larger than the 100 MB this import keeps.',
    },
  ];
  const guides: GuideEntry[] = [
    {
      id: `${PACK}:guide:crossing`,
      title: CROSSING.title,
      body: 'A walk through the Thornwood, from the waystone to the old bridge.  \nThe route on a map: <https://clips.example.org/more/thornwood>\n\nNo music, no talking.',
      locationIds: [],
      order: 0,
      video: CROSSING_ID,
    },
    {
      id: `${PACK}:guide:warden`,
      title: WARDEN.title,
      body: WARDEN.description,
      locationIds: [],
      order: 1,
      video: `${PACK}:video:warden`,
    },
  ];
  const pictures: Picture[] = [
    {
      id: `${PACK}:picture:crossing-poster`,
      file: 'pictures/crossing-poster.png',
      caption: CROSSING.title,
      credit: CROSSING.uploader,
      source: CROSSING.webpage_url,
      shareable: false,
    },
  ];
  const parts = { guides, videos, pictures };
  const pack: PackData = {
    manifest: {
      schemaVersion: 2,
      gameId: PACK,
      title: 'Thornwood on foot',
      packVersion: '1.0.0',
      gamePatch: 'any',
      attribution: [{ name: 'Clips', url: LIST_URL }],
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
      pages: [{ url: LIST_URL, importedAt: readAt }],
      site: 'Clips',
    },
  });
  packDataSchema.parse({ ...pack, manifest });
  return {
    'manifest.json': JSON.stringify(manifest),
    'guides.json': JSON.stringify(parts.guides),
    'videos.json': JSON.stringify(parts.videos),
    'pictures.json': JSON.stringify(parts.pictures),
    'videos/crossing.mp4': FAKE_MP4,
    'pictures/crossing-poster.png': POSTER,
  };
}

/** Serves the demo and the video guide, a game of its own on this device. */
async function serveVideoGuide(page: Page): Promise<void> {
  const files = thornwoodPack();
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
  await page.route(`**/packs/${PACK}/**`, (route: Route) => {
    const name = new URL(route.request().url()).pathname.split(`/packs/${PACK}/`)[1] ?? '';
    const file = files[name];
    if (file === undefined) return route.fulfill({ status: 404, body: 'not found' });
    if (typeof file === 'string')
      return route.fulfill({ contentType: 'application/json', body: file });
    return route.fulfill({
      contentType: name.endsWith('.png') ? 'image/png' : 'video/mp4',
      body: file,
    });
  });
}

/** Opens the demo with the video guide read with it. */
async function withTheVideoGuide(page: Page): Promise<void> {
  await serveVideoGuide(page);
  await page.goto('./');
  await expect(page.getByTestId('marker-count')).toHaveText('5,000');
  await page.getByTestId('section-guides').click();
  await page.getByTestId('add-guides-from').click();
  const choice = page.getByTestId('guides-from-choice').filter({ hasText: 'Thornwood on foot' });
  await expect(choice.getByTestId('guide-type-video')).toHaveText('A video guide');
  await choice.click();
  await expect(page.getByTestId('guides-from-game')).toHaveText(/Thornwood on foot/);
}

async function chooseSource(page: Page, source: string): Promise<void> {
  await page.getByTestId('guides-source-chip').click();
  await page
    .getByTestId('guides-sources-menu')
    .locator(`[data-testid="guides-source"][data-source="${source}"]`)
    .click();
  await expect(page.getByTestId('guides-source-chip')).toHaveAttribute('data-source', source);
}

/** Shows the page in a theme, for a screenshot. */
async function inTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.evaluate((theme) => {
    document.documentElement.dataset.theme = theme;
  }, theme);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
}

async function shoot(page: Page, name: string): Promise<void> {
  for (const theme of ['light', 'dark'] as const) {
    await inTheme(page, theme);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png` });
  }
}

const shownPage = (page: Page) => page.getByTestId('guides-page');
const notFound = (errors: string[]) =>
  errors.filter((e) => !e.includes('404') && !/media|video|MEDIA_ERR|NotSupported/iu.test(e));

test.describe('a video guide read with a map', () => {
  test('shows its video with its chapters, and a tile for a video not kept', async ({ page }) => {
    const errors = collectErrors(page);
    await withTheVideoGuide(page);
    await chooseSource(page, PACK);
    await expect(
      page.getByTestId('guides-source-chip').getByTestId('guides-source-type'),
    ).toHaveText('Guide');
    // Its videos read in order: the first is next.
    await expect(page.getByTestId('guides-next')).toContainText('Crossing the Thornwood');
    await page.getByTestId('guides-next').click();
    await expect(shownPage(page).locator('h1')).toHaveText('Crossing the Thornwood');

    // The player, its chapters, its credit; its description as text, its address a link.
    const player = shownPage(page).getByTestId('video-player');
    await expect(player).toBeVisible();
    await expect(player.getByTestId('video-element')).toHaveAttribute('src', /crossing\.mp4$/u);
    await expect(player.getByTestId('video-element')).toHaveAttribute('poster', /crossing-poster/u);
    await expect(player.getByTestId('video-chapter')).toHaveText([
      /0:00\s*The waystone/u,
      /1:35\s*The bridge/u,
      /6:10\s*The warden/u,
    ]);
    await expect(shownPage(page).getByTestId('video-credit')).toContainText('Made-up Maker');
    await expect(shownPage(page).getByTestId('video-open-web')).toHaveAttribute(
      'href',
      CROSSING.webpage_url,
    );
    await expect(
      shownPage(page).locator('a[href="https://clips.example.org/more/thornwood"]'),
    ).toHaveCount(1);
    await shoot(page, '1-video-guide-page');

    // The next video was not kept: a tile, with why, that opens it on the web.
    await page.getByTestId('guides-next').click();
    await expect(shownPage(page).locator('h1')).toHaveText('The stone warden, slowly');
    await expect(shownPage(page).getByTestId('video-player')).toHaveCount(0);
    await expect(shownPage(page).getByTestId('video-tile-why')).toContainText('larger than');
    await expect(shownPage(page).getByTestId('video-tile-open')).toHaveAttribute(
      'href',
      WARDEN.webpage_url,
    );
    expect(notFound(errors)).toEqual([]);
  });

  test('a moment of a video is linked to a location, and its card plays it from there', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await withTheVideoGuide(page);
    await page.getByTestId('section-map').click();
    await choosePlace(page, 'Thornwood waystone 1');
    const moments = page.getByTestId('video-moments');
    await expect(moments.getByTestId('video-moment')).toHaveCount(0);
    await moments.getByTestId('add-video-moment').click();
    const form = page.getByTestId('video-moment-form');
    await expect(form.getByTestId('video-moment-video')).toHaveValue(CROSSING_ID);
    // A time written wrong is said so.
    await form.getByTestId('video-moment-time').fill('99:99');
    await form.getByTestId('video-moment-save').click();
    await expect(form.getByRole('alert')).toContainText('minutes and seconds');
    // A chapter.
    await form.getByTestId('video-moment-chapter').selectOption({ label: '1:35 The bridge' });
    await form.getByTestId('video-moment-save').click();
    await expect(form).toHaveCount(0);
    await expect(moments.getByTestId('video-moment')).toHaveText([
      /Watch at 1:35 — The bridge\s*Crossing the Thornwood/u,
    ]);
    await shoot(page, '2-location-card-moment');

    // Watching opens the video's page.
    await moments.getByTestId('video-moment').click();
    await expect(shownPage(page).locator('h1')).toHaveText('Crossing the Thornwood');
    await expect(shownPage(page).getByTestId('video-player')).toBeVisible();
    expect(notFound(errors)).toEqual([]);
  });

  test('the page editor links to a moment of a video, which plays it from there', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await withTheVideoGuide(page);
    await chooseSource(page, 'demo');
    await page.getByTestId('guides-search').first().fill('waystones');
    await page.getByTestId('guides-result').filter({ hasText: 'Waystones' }).first().click();
    await expect(shownPage(page).locator('h1')).toHaveText('Waystones');
    await page.getByTestId('edit-page').click();
    await expect(page.getByTestId('page-editor')).toBeVisible();
    await page.getByTestId('paragraph-field').first().click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' Seen on the way: ');
    await page.getByTestId('tool-more').click();
    await page.getByTestId('tool-video-link').click();
    const dialog = page.getByTestId('video-link-dialog');
    await expect(dialog.getByTestId('video-link-video')).toHaveValue(CROSSING_ID);
    await dialog.getByTestId('video-link-from').selectOption('chapter');
    await dialog.getByTestId('video-link-chapter').selectOption({ label: '1:35 The bridge' });
    await shoot(page, '3-page-editor-video-link');
    await dialog.getByTestId('video-link-save').click();
    await expect(dialog).toHaveCount(0);
    await page.getByTestId('save-page').click();
    await expect(page.getByTestId('page-editor')).toHaveCount(0);

    // The link reads as its chapter, and plays the video from there.
    const link = shownPage(page).locator('.app-link[data-atlas-moment]');
    await expect(link).toHaveText('The bridge');
    await link.click();
    await expect(shownPage(page).locator('h1')).toHaveText('Crossing the Thornwood');
    await expect(shownPage(page).getByTestId('video-player')).toBeVisible();
    expect(notFound(errors)).toEqual([]);
  });
});

/** A made-up importer that comes with the site rules file of Clips, a made-up video site. */
const CLIPS_IMPORTER = `
const CLIPS = {
  format: 'atlas-site-rules',
  version: 1,
  site: { id: 'clips', name: 'Clips', hosts: ['clips.example.org'] },
  parts: [{ type: 'video', reader: 'video', video: { pause: 1, quality: 1080 } }],
};
export default {
  apiVersion: 1,
  id: 'clips-videos',
  title: 'Clips videos',
  description: 'Comes with the rules file of a made-up video site.',
  version: '1.0.0',
  matches: () => false,
  fetch: { addresses: () => [] },
  convert: async () => ({ ok: false, message: 'Not a page.' }),
  sites: {
    files: [{ name: 'clips.atlas-site.json', rules: CLIPS }],
    readers: [],
    check: () => [],
    apply: (files) => files.map(() => []),
  },
};
`;

/** What yt-dlp answers for each address, and what downloading each gives. */
async function videoSite(page: Page, refuseAt: string | null = null): Promise<void> {
  await page.evaluate(
    ({ list, videos, refuseAt }) => {
      const shell = (
        window as unknown as {
          __mockShell: {
            videos: {
              inspect: Record<string, unknown>;
              download: Record<string, unknown>;
              ms: number;
            };
          };
        }
      ).__mockShell.videos;
      shell.inspect[list.webpage_url] = JSON.stringify(list);
      for (const video of videos) {
        shell.download[video.webpage_url] =
          video.webpage_url === refuseAt
            ? {
                trouble: 'refused',
                reason:
                  'The site asked whether the reader is a person, which this app never answers.',
                said: 'Clips: please show you are a person to go on watching.',
              }
            : { info: JSON.stringify(video), bytes: 21_000_000 };
      }
      shell.ms = 200;
    },
    { list: LIST, videos: [CROSSING, WARDEN, FORD], refuseAt },
  );
}

async function addAddress(page: Page, address: string): Promise<void> {
  await page.getByTestId('add-map-button').click();
  await page.getByTestId('add-map-url').fill(address);
  await page.getByTestId('add-map-start').click();
}

test.describe('the Importer', () => {
  test.use({ layout: 'classic' });
  test.skip(!DOWNLOADS_BUILD, 'only a build with ATLAS_ENABLE_DOWNLOADS=1 reads videos');

  test('gets the video tools, reads a list, keeps the quality chosen for this import, and saves a video guide', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await setUp(page, true, {
      importers: [{ id: 'clips-videos', title: 'Clips videos', source: CLIPS_IMPORTER }],
    });
    await videoSite(page);
    await addAddress(page, LIST_URL);

    // The tools are not here yet: getting them is one press.
    const flow = page.getByTestId('video-flow');
    await expect(flow).toHaveAttribute('data-step', 'tools');
    await expect(flow.getByTestId('video-tools-step')).toContainText('yt-dlp');
    await flow.getByTestId('video-get-tools').click();

    // The list, each video ticked, at the quality of the settings (720p).
    await expect(flow).toHaveAttribute('data-step', 'choose');
    await expect(flow.getByTestId('videos-found')).toHaveAttribute('data-kind', 'list');
    await expect(flow.getByTestId('videos-summary')).toContainText('A list of 3 videos on Clips');
    await expect(flow.getByTestId('videos-row')).toHaveCount(3);
    const quality = flow.getByTestId('videos-quality');
    await expect(quality).toHaveValue('720');
    // The site's file keeps at most 1080p: no more is offered.
    await expect(quality.locator('option')).toHaveText(['360p', '480p', '720p', '1080p']);
    const at720 = await flow.getByTestId('videos-total').innerText();
    expect(at720).toContain('3 videos, about');
    await expect(flow.getByTestId('videos-read-with')).toBeChecked();
    await shoot(page, '4-importer-found-videos');

    // A higher quality for this import: the sizes say so.
    await quality.selectOption('1080');
    await expect(flow.getByTestId('videos-total')).not.toHaveText(at720);
    await expect(flow.getByTestId('videos-total')).toContainText('at most 1080p');
    // The last is left out.
    await flow.getByTestId('videos-row').nth(2).getByRole('checkbox').uncheck();
    await expect(flow.getByTestId('videos-go')).toHaveText('Download the ticked (2)');
    await flow.getByTestId('videos-go').click();

    await expect(flow.getByTestId('videos-done')).toBeVisible({ timeout: 20_000 });
    await expect(flow.getByTestId('videos-done')).toContainText(
      'Added the video guide “Thornwood on foot”',
    );
    const shell = (await mock(page)).videos;
    expect(shell.downloaded).toEqual([CROSSING.webpage_url, WARDEN.webpage_url]);
    expect(shell.kept.map((one) => one.to)).toEqual(['videos/crossing.mp4', 'videos/warden.mp4']);
    expect(errors).toEqual([]);
  });

  test('stops the session when the site asks whether the reader is a person, and says so', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await setUp(page, true, {
      importers: [{ id: 'clips-videos', title: 'Clips videos', source: CLIPS_IMPORTER }],
    });
    await page.evaluate(() => {
      (
        window as unknown as { __mockShell: { videos: { ready: boolean } } }
      ).__mockShell.videos.ready = true;
    });
    await videoSite(page, WARDEN.webpage_url);
    await addAddress(page, LIST_URL);
    const flow = page.getByTestId('video-flow');
    await expect(flow).toHaveAttribute('data-step', 'choose');
    await flow.getByTestId('videos-go').click();

    await expect(flow.getByTestId('videos-done')).toBeVisible({ timeout: 20_000 });
    await expect(flow.getByTestId('videos-stopped')).toContainText(
      'Clips stopped this session: The site asked whether the reader is a person',
    );
    await expect(flow.getByTestId('videos-said')).toContainText('please show you are a person');
    // Nothing more was read after it; the video before it is kept.
    const shell = (await mock(page)).videos;
    expect(shell.downloaded).toEqual([CROSSING.webpage_url, WARDEN.webpage_url]);
    expect(shell.kept.map((one) => one.to)).toEqual(['videos/crossing.mp4']);
    await expect(flow.getByTestId('videos-not-kept')).toContainText('The stone warden, slowly');
    expect(errors).toEqual([]);
  });
});
