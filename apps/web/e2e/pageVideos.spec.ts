import { mkdir, readFile } from 'node:fs/promises';
import type { Page, Route } from '@playwright/test';
import { DOWNLOADS_BUILD, mock, realErrors, setUp } from './fakeShell';
import {
  collectErrors,
  openAdd,
  openGuidesSection,
  openLibraryGame,
  showImportPane,
} from './helpers';
import { expect, test } from './layout';

/**
 * Videos a guide's pages show from a video site, downloaded after the
 * session and played in the page where its link was (`pageVideos.ts`,
 * `MarkdownOptions.pageVideo`, `PageVideo.tsx`). Everything is made up:
 * a made-up video site (Clips, at clips.example.org), a made-up guide site
 * (guides.example.net), and the demo wiki; nothing is read from any real
 * site. The video tools answer from the fake shell.
 *
 * Set ATLAS_PAGE_VIDEO_SHOTS to a folder to keep screenshots there.
 */

const SHOTS = process.env.ATLAS_PAGE_VIDEO_SHOTS ?? 'test-results/page-videos';
test.use({ layout: 'standard', viewport: { width: 1400, height: 900 } });

test.beforeAll(async () => {
  await mkdir(SHOTS, { recursive: true });
});

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS.replace(/\/$/u, '')}/${name}.png` });

const CROSSING_URL = 'https://clips.example.org/watch/crossing';
const FORD_URL = 'https://clips.example.org/watch/ford';

/** A made-up MP4 that plays (see `videoGuides.spec.ts`). */
const PLAYABLE_MP4 = () => readFile(new URL('fixtures/made-up-clip.mp4', import.meta.url));

const CAPTIONS = `WEBVTT

00:00:02.000 --> 00:00:06.000
We start at the waystone, under the old oaks.
`;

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

// ---------------------------------------------------------------------------
// A page of the demo wiki that shows a video kept, in each look

const PORTAL = 'demo:guide:wiki-portal';
const VIDEO_LINES = `

### On foot

*Video:* [Crossing the Thornwood](${CROSSING_URL})

*Video:* [The ford at night](${FORD_URL})
`;

const DEMO_VIDEOS = [
  {
    id: 'demo:video:crossing',
    title: 'Crossing the Thornwood',
    file: 'videos/crossing.mp4',
    duration: 754,
    width: 1280,
    height: 720,
    chapters: [
      { title: 'The waystone', start: 0, end: 95 },
      { title: 'The bridge', start: 95, end: 754 },
    ],
    subtitles: [{ file: 'videos/crossing.en.vtt', language: 'en' }],
    source: {
      url: CROSSING_URL,
      site: 'Clips',
      credit: 'Made-up Maker',
      readAt: '2026-12-10T09:00:00Z',
    },
    pageLinks: [CROSSING_URL],
  },
];

const ORIGINAL = {
  version: 1,
  url: 'https://wiki.example.org/wiki/Portal:Isle',
  html: `<!doctype html><html><head></head><body><div class="panel"><h2>On foot</h2>
<p>Walk from the waystone to the bridge.</p>
<p><em>Video:</em> <a href="${CROSSING_URL}">Crossing the Thornwood</a></p>
<p><em>Video:</em> <a href="${FORD_URL}">The ford at night</a></p>
<p>See <a href="${CROSSING_URL}">the crossing</a> in a sentence.</p></div></body></html>`,
  sheets: [],
};

/** Serves the demo wiki with its own look, its portal page showing two videos, one of them kept. */
async function serveDemoVideos(page: Page, originals: boolean): Promise<void> {
  const clip = await PLAYABLE_MP4();
  await page.route('**/packs/demo/manifest.json', async (route) => {
    const manifest = (await (await route.fetch()).json()) as Record<string, unknown>;
    return route.fulfill({ json: { ...manifest, look: true, pageVideos: true } });
  });
  await page.route('**/packs/demo/guides.json', async (route) => {
    const guides = (await (await route.fetch()).json()) as { id: string; body: string }[];
    return route.fulfill({
      json: guides.map((guide) =>
        guide.id === PORTAL ? { ...guide, body: `${guide.body}${VIDEO_LINES}` } : guide,
      ),
    });
  });
  await page.route('**/packs/demo/videos.json', (route) => route.fulfill({ json: DEMO_VIDEOS }));
  await page.route('**/packs/demo/videos/crossing.mp4', (route) => serveVideo(route, clip));
  await page.route('**/packs/demo/videos/crossing.en.vtt', (route) =>
    route.fulfill({ contentType: 'text/vtt', body: CAPTIONS }),
  );
  await page.route('**/packs/demo/look.json', (route) =>
    route.fulfill({
      json: {
        version: 1,
        parts: {
          page: { colour: '#2b2118', background: '#f6efdc', font: ['Georgia', 'serif'] },
          link: { colour: '#1d5f8a', underline: false },
        },
      },
    }),
  );
  if (originals) {
    await page.route('**/packs/demo/look/originals.json', (route) =>
      route.fulfill({
        json: { version: 1, pages: { [PORTAL]: 'look/o-portal.json' }, sheets: [], files: [] },
      }),
    );
    await page.route('**/packs/demo/look/o-portal.json', (route) =>
      route.fulfill({ json: ORIGINAL }),
    );
  }
}

async function openPortal(page: Page): Promise<void> {
  await page.getByTestId('section-guides').click();
  await expect(page.getByTestId('guides-screen')).toBeVisible();
  await openGuidesSection(page, 'Basics');
  await page
    .getByTestId('guides-body')
    .getByTestId('guides-page-link')
    .filter({ hasText: 'Isle portal' })
    .first()
    .click();
  await expect(page.getByTestId('guides-page').locator('h1')).toHaveText('Isle portal');
}

async function choose(page: Page, look: 'wiki' | 'atlas' | 'original'): Promise<void> {
  await page.getByTestId('guides-look').click();
  await page.getByTestId(`guides-look-${look}`).click();
  await expect(page.getByTestId('guides-look')).toHaveAttribute('data-look', look);
}

test.describe('a page that shows a video the game keeps', () => {
  test('plays it in place of its link in each look, and a video not kept stays a link', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    const asked: string[] = [];
    page.on('request', (request) => {
      if (!/^http:\/\/(127\.0\.0\.1|localhost)/u.test(request.url())) asked.push(request.url());
    });
    await serveDemoVideos(page, true);
    await page.goto('./');
    await openPortal(page);
    const shown = page.getByTestId('guides-page');

    // Atlas look: the app's player, with its chapters and captions, where the link was.
    await choose(page, 'atlas');
    const player = shown.getByTestId('page-video');
    await expect(player).toHaveCount(1);
    await expect(player.getByTestId('video-element')).toHaveAttribute('src', /crossing\.mp4$/u);
    await expect(player.getByTestId('video-chapter')).toHaveText([
      /0:00\s*The waystone/u,
      /1:35\s*The bridge/u,
    ]);
    await expect(player.getByTestId('video-captions')).toBeVisible();
    await expect(player.getByTestId('video-credit')).toContainText('Made-up Maker');
    // The link to it is not shown while the player is there; the video not kept stays a link.
    await expect(shown.getByRole('link', { name: 'Crossing the Thornwood' })).toBeHidden();
    await expect(shown.getByRole('link', { name: 'The ford at night' })).toBeVisible();
    await expect(shown.getByRole('link', { name: 'The ford at night' })).toHaveAttribute(
      'href',
      FORD_URL,
    );
    await player.scrollIntoViewIfNeeded();
    await shot(page, '5-page-atlas-look');

    // The wiki's look: the same player, in the app's own look.
    await choose(page, 'wiki');
    await expect(shown.getByTestId('page-video')).toHaveCount(1);
    await expect(shown.getByTestId('page-video').getByTestId('video-element')).toHaveAttribute(
      'src',
      /crossing\.mp4$/u,
    );
    await shown.getByTestId('page-video').scrollIntoViewIfNeeded();
    await shot(page, '6-page-wiki-look');

    // The page as the site showed it: the player in the closed frame, where the link sits.
    await choose(page, 'original');
    const frame = page.getByTestId('original-page');
    await expect(frame).toHaveAttribute('data-state', 'shown');
    const inside = page.frameLocator('[data-testid="original-page"]');
    await expect(inside.getByTestId('page-video')).toHaveCount(1);
    await expect(inside.getByTestId('video-element')).toHaveAttribute('src', /crossing\.mp4$/u);
    await expect(inside.getByTestId('video-chapter')).toHaveCount(2);
    // Its buttons are the app's, though nothing of the page runs: a chapter starts it there.
    await inside.getByTestId('video-chapter').nth(1).click();
    await expect
      .poll(() =>
        inside
          .getByTestId('video-element')
          .evaluate((video) => Math.round((video as HTMLVideoElement).currentTime)),
      )
      .toBeGreaterThanOrEqual(95);
    // The video not kept, and a link to the kept one in a sentence, stay links.
    await expect(inside.getByRole('link', { name: 'The ford at night' })).toBeVisible();
    await expect(inside.getByRole('link', { name: 'the crossing' })).toBeVisible();
    // The frame is as tall as the page with its player.
    expect(
      await frame.evaluate(
        (el) =>
          (el as HTMLIFrameElement).contentDocument!.documentElement.scrollHeight <=
          el.getBoundingClientRect().height + 1,
      ),
    ).toBe(true);
    await frame.scrollIntoViewIfNeeded();
    await shot(page, '7-page-original');

    // Nothing was asked of any site.
    expect(asked).toEqual([]);
    expect(
      errors.filter(
        (error) =>
          !error.includes('Failed to load resource') && !/media|video|MEDIA_ERR/iu.test(error),
      ),
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The Importer: the switch of step 3, the job in Downloads, the page after

const GUIDE_PAGE = 'https://guides.example.net/glade/walk.html';

/**
 * A made-up importer of a made-up guide site, which comes with the site
 * rules file of Clips: its page is one guide page that shows two videos
 * of Clips, as a line "Video:" with a link to each.
 */
const GLADE_IMPORTER = String.raw`
const CLIPS = {
  format: 'atlas-site-rules',
  version: 1,
  site: { id: 'clips', name: 'Clips', hosts: ['clips.example.org'] },
  parts: [
    {
      type: 'video',
      reader: 'video',
      video: { pause: 1, quality: 1080, subtitles: ['en', 'de'], autoSubtitles: true },
    },
  ],
};
const VIDEOS = [
  { url: '${CROSSING_URL}', words: 'Crossing the Thornwood' },
  { url: '${FORD_URL}', words: 'The ford at night' },
];
export default {
  apiVersion: 1,
  id: 'glade-guides',
  title: 'Glade guides',
  description: 'Reads the made-up guide pages of the glade.',
  version: '1.0.0',
  pageVideos: true,
  matches: (url) => /^https:\/\/guides\.example\.net\/glade\/[a-z]+\.html$/.test(url),
  fetch: { addresses: (url) => [url] },
  convert(pageData, context) {
    const text = pageData?.fetched?.[0]?.status === 200 ? pageData.fetched[0].text : null;
    if (!text) return { ok: false, message: 'The page could not be read.' };
    const body = 'Walk from the gate to the ford.\n\n' +
      VIDEOS.map((video) => '*Video:* [' + video.words + '](' + video.url + ')').join('\n\n');
    const pack = {
      manifest: {
        schemaVersion: 1,
        gameId: 'glade',
        title: 'Glade guide',
        packVersion: '1.0.0',
        gamePatch: 'example',
        attribution: [{ name: 'Glade guides (made-up test data)' }],
        idMigrations: {},
      },
      maps: [], layers: [], regions: [], categoryGroups: [], categories: [], locations: [],
      entities: [], checklists: [], checklistItems: [], links: [], presets: [],
      guides: [{ id: 'glade:guide:walk', title: 'The walk', body, locationIds: [], order: 0 }],
    };
    return {
      ok: true,
      packId: 'glade',
      sourceKey: 'walk',
      guideId: 'glade:guide:walk',
      pack,
      summary: { game: 'Glade guide', map: 'The walk', maps: 0, locations: 0, mapLocations: 0, categories: 0, refreshed: false },
      ...(context.pageVideos ? { pageVideos: VIDEOS } : {}),
    };
  },
  sites: {
    files: [{ name: 'clips.atlas-site.json', rules: CLIPS }],
    readers: [],
    check: () => [],
    apply: (files) => files.map(() => []),
  },
};
`;

test.describe('the Importer', () => {
  test.skip(!DOWNLOADS_BUILD, 'only a build with ATLAS_ENABLE_DOWNLOADS=1 downloads videos');
  test.describe.configure({ timeout: 120_000 });

  test('downloads the videos of the pages read after the session, when asked, and the page plays them', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await setUp(page, true, {
      pages: { [GUIDE_PAGE]: '<!doctype html><html><body><h1>The walk</h1></body></html>' },
      importers: [{ id: 'glade-guides', title: 'Glade guides', source: GLADE_IMPORTER }],
    });
    const clip = await PLAYABLE_MP4();
    await page.route('http://atlas-pack.localhost/glade/videos/crossing.mp4', (route) =>
      serveVideo(route, clip),
    );
    await page.route('http://atlas-pack.localhost/glade/videos/crossing.en.vtt', (route) =>
      route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        contentType: 'text/vtt',
        body: CAPTIONS,
      }),
    );
    await page.evaluate(
      ({ crossing, ford }) => {
        const videos = (
          window as unknown as {
            __mockShell: {
              videos: {
                ready: boolean;
                download: Record<string, unknown>;
                ms: number;
              };
            };
          }
        ).__mockShell.videos;
        videos.ready = true;
        videos.ms = 200;
        videos.download[crossing] = {
          bytes: 21_000_000,
          info: JSON.stringify({
            _type: 'video',
            id: 'crossing',
            title: 'Crossing the Thornwood',
            duration: 754,
            webpage_url: crossing,
            uploader: 'Made-up Maker',
            chapters: [
              { title: 'The waystone', start_time: 0, end_time: 95 },
              { title: 'The bridge', start_time: 95, end_time: 754 },
            ],
            width: 1280,
            height: 720,
            subtitles: { en: [{ ext: 'vtt', name: 'English' }] },
          }),
        };
        videos.download[ford] = {
          trouble: 'failed',
          reason: 'Its maker took this video down.',
          said: 'Clips: this video is not available any more.',
        };
      },
      { crossing: CROSSING_URL, ford: FORD_URL },
    );

    // Step 3: the switch for the pages' videos, off at first; on, with the quality beside it.
    await openAdd(page);
    await page.getByTestId('add-map-url').fill(GUIDE_PAGE);
    const after = page.getByTestId('add-step-after');
    const pageVideos = after.getByTestId('this-time-pageVideos');
    await expect(pageVideos).toHaveCount(1);
    await expect(pageVideos).not.toBeChecked();
    await expect(after.getByTestId('this-time-pageVideos-quality')).toHaveCount(0);
    // The switch is pressed where it shows: its track and its words.
    await after.getByTestId('this-time-page-videos').locator('.imp-switch').click();
    await expect(pageVideos).toBeChecked();
    const quality = after.getByTestId('this-time-pageVideos-quality');
    await expect(quality).toHaveValue('720');
    await after.getByTestId('this-time-page-videos').scrollIntoViewIfNeeded();
    await after.screenshot({ path: `${SHOTS.replace(/\/$/u, '')}/1-add-step-3.png` });
    await page.getByTestId('add-map-start').click();

    // After the session: one job in Downloads, which downloads one video and leaves the other a link.
    await showImportPane(page, 'downloads');
    const done = page.getByTestId('downloads-page-videos-done');
    const running = page.getByTestId('downloads-page-videos');
    await expect(done.or(running).first()).toBeVisible({ timeout: 30_000 });
    if (await running.isVisible()) await shot(page, '2-downloads-running');
    await expect(done).toBeVisible({ timeout: 30_000 });
    await expect(done).toContainText('Glade guide');
    await expect(done).toContainText('1 of 2 videos kept, 1 not kept');
    await expect(done).toContainText('Its maker took this video down.');
    // yt-dlp's own words stay with the video not kept, so the reason can be checked.
    await expect(done).toContainText('yt-dlp said: “Clips: this video is not available any more.”');
    await shot(page, '3-downloads-done');

    const shell = await mock(page);
    expect(shell.videos.downloaded).toEqual([CROSSING_URL, FORD_URL]);
    // At the quality chosen, with the captions of the settings: the maker's own, in English.
    expect(shell.videos.limits[0]).toMatchObject({ subtitles: ['en'], autoSubtitles: false });
    expect(shell.videos.kept.map((one) => one.to)).toEqual([
      'videos/crossing.mp4',
      'videos/crossing.en.vtt',
    ]);
    // The activity log: queued, kept, not kept with why, done.
    const lines = shell.reports
      .filter((one) => one.outcome === 'page-videos' || one.outcome === 'page-video-not-kept')
      .map((one) => `${one.outcome}: ${one.message ?? ''}`);
    expect(lines).toEqual([
      'page-videos: Queued 2 videos the pages show, 720p, captions: the maker’s own (en)',
      'page-videos: Kept “Crossing the Thornwood” from clips.example.org, 21 MB',
      expect.stringMatching(
        /^page-video-not-kept: Not kept “.+” \(clips\.example\.org\): Its maker took this video down\. yt-dlp said: “Clips: this video is not available any more\.” It stays a link\.$/u,
      ),
      'page-videos: Done: 1 of 2 videos kept, 1 not kept',
    ]);
    // The game keeps it, with the address its page links to it by; its manifest says so.
    const saved = await page.evaluate(async () => {
      const read = async (name: string) =>
        (await (await fetch(`http://atlas-pack.localhost/glade/${name}`)).json()) as unknown;
      return { videos: await read('videos.json'), manifest: await read('manifest.json') };
    });
    expect(saved.videos).toEqual([
      expect.objectContaining({
        id: 'glade:video:crossing',
        file: 'videos/crossing.mp4',
        pageLinks: [CROSSING_URL],
        subtitles: [{ file: 'videos/crossing.en.vtt', language: 'en' }],
      }),
    ]);
    expect(saved.manifest).toMatchObject({ pageVideos: true });

    // The page plays it where its link was; the video not kept stays a link.
    await openLibraryGame(page, 'glade');
    await page.getByTestId('library-show').click();
    await expect(page.getByTestId('guides-screen')).toBeVisible();
    await page
      .locator(
        '[data-testid="guides-page-link"], [data-testid="guides-tile"], [data-testid="guides-tree-page"]',
      )
      .filter({ hasText: 'The walk' })
      .first()
      .click();
    const shown = page.getByTestId('guides-page');
    await expect(shown.locator('h1')).toHaveText('The walk');
    const player = shown.getByTestId('page-video');
    await expect(player.getByTestId('video-element')).toHaveAttribute('src', /crossing\.mp4$/u);
    await expect(shown.getByRole('link', { name: 'The ford at night' })).toHaveAttribute(
      'href',
      FORD_URL,
    );
    await shot(page, '4-page-plays-the-video');
    expect(realErrors(errors).filter((error) => !/media|video|MEDIA_ERR/iu.test(error))).toEqual(
      [],
    );
  });
});
