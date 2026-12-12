import { mkdir, readFile } from 'node:fs/promises';
import type { Page, Route } from '@playwright/test';
import { DOWNLOADS_BUILD, mock, realErrors, setUp } from './fakeShell';
import { CROSSING_URL, FORD_URL, GLADE_IMPORTER, GUIDE_PAGE } from './gladeImporter';
import {
  collectErrors,
  openAdd,
  openGuidesSection,
  openImport,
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
      'page-videos: Kept “Crossing the Thornwood” from clips.example.org at 720p, 21 MB',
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

/** What the fake video tools answer for the two videos of the glade: `crossing` at `height`, `ford` not kept. */
async function answerVideos(page: Page, height: number, ms: number): Promise<void> {
  await page.evaluate(
    ({ crossing, ford, height, ms }) => {
      const videos = (
        window as unknown as {
          __mockShell: {
            videos: { ready: boolean; download: Record<string, unknown>; ms: number };
          };
        }
      ).__mockShell.videos;
      videos.ready = true;
      videos.ms = ms;
      videos.download[crossing] = {
        bytes: height >= 1080 ? 64_000_000 : 21_000_000,
        info: JSON.stringify({
          _type: 'video',
          id: 'crossing',
          title: 'Crossing the Thornwood',
          duration: 754,
          webpage_url: crossing,
          uploader: 'Made-up Maker',
          width: Math.round((height * 16) / 9),
          height,
        }),
      };
      videos.download[ford] = {
        trouble: 'failed',
        reason: 'Its maker took this video down.',
        said: 'Clips: this video is not available any more.',
      };
    },
    { crossing: CROSSING_URL, ford: FORD_URL, height, ms },
  );
}

test.describe('the Videos tab of an import', () => {
  test.skip(!DOWNLOADS_BUILD, 'only a build with ATLAS_ENABLE_DOWNLOADS=1 downloads videos');
  test.describe.configure({ timeout: 180_000 });
  test.use({ deviceScaleFactor: 2 });

  test('lists the videos the pages show, downloads them, gets a stopped job going again and changes a video’s quality', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await setUp(page, true, {
      pages: { [GUIDE_PAGE]: '<!doctype html><html><body><h1>The walk</h1></body></html>' },
      importers: [{ id: 'glade-guides', title: 'Glade guides', source: GLADE_IMPORTER }],
    });
    await answerVideos(page, 720, 2500);

    // The page read with "The pages' videos" off: nothing is downloaded.
    await openAdd(page);
    await page.getByTestId('add-map-url').fill(GUIDE_PAGE);
    await expect(
      page.getByTestId('add-step-after').getByTestId('this-time-pageVideos'),
    ).not.toBeChecked();
    await page.getByTestId('add-map-start').click();
    await expect(page.getByTestId('library-flow')).toHaveAttribute('data-phase', 'done', {
      timeout: 30_000,
    });
    expect((await mock(page)).videos.downloaded).toEqual([]);

    // Its Videos tab lists them from its pages alone, after Pictures.
    const view = await openImport(page, 'glade', 'videos');
    const tabs = page.getByRole('tab');
    await expect(tabs).toContainText(['Overview', 'Pages', 'Pictures', 'Videos', 'Site settings']);
    await expect(page.getByTestId('import-tab-videos')).toContainText('0 of 2');
    const counts = view.getByTestId('import-video-counts');
    await expect(counts).toContainText('Kept 0');
    await expect(counts).toContainText('Not kept 0');
    await expect(counts).toContainText('Not downloaded yet 2');
    const rows = view.getByTestId('import-video');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Crossing the Thornwood');
    await expect(rows.nth(0).getByTestId('import-video-facts')).toContainText('clips.example.org');
    await expect(rows.nth(0)).toHaveAttribute('data-state', 'notYet');
    await shot(page, '8-videos-tab-none-yet');

    // Download the videos, at a quality chosen there; stopped while the first downloads.
    await view.getByTestId('import-videos-quality').selectOption('480');
    await view.getByTestId('import-videos-download').click();
    await expect(view.getByTestId('import-videos-download')).toBeDisabled();
    await showImportPane(page, 'downloads');
    const job = page.getByTestId('downloads-page-videos');
    await expect(job).toHaveAttribute('data-state', 'running', { timeout: 30_000 });
    await job.getByTestId('page-videos-stop').click();
    await job.getByTestId('page-videos-stop-confirm').click();
    // It stays listed, says how far it got, and can download the rest.
    await expect(job).toHaveAttribute('data-state', 'done');
    await expect(job.getByTestId('page-videos-state')).toHaveText('Stopped: 0 of 2 kept');
    await expect(job.getByTestId('page-videos-rest')).toBeVisible();
    await shot(page, '9-downloads-stopped');
    await answerVideos(page, 720, 200);
    await job.getByTestId('page-videos-rest').click();
    const done = page.getByTestId('downloads-page-videos-done');
    await expect(done).toBeVisible({ timeout: 30_000 });
    await expect(done).toContainText('1 of 2 videos kept, 1 not kept');
    let shell = await mock(page);
    // Each at the quality chosen in the tab (the one stopped, if it had started, asked again).
    expect(shell.videos.downloaded.slice(-2)).toEqual([CROSSING_URL, FORD_URL]);
    expect(
      new Set(shell.videos.limits.map((one) => (one as { quality?: number }).quality)),
    ).toEqual(new Set([480]));

    // Its title opens the import's Videos tab: one kept, at its quality, and one not kept, with why.
    await done.getByTestId('page-videos-title').click();
    await expect(view).toHaveAttribute('data-tab', 'videos');
    await expect(page.getByTestId('import-tab-videos')).toContainText('1 of 2');
    await expect(rows.nth(0)).toHaveAttribute('data-state', 'kept');
    await expect(rows.nth(0).getByTestId('import-video-facts')).toContainText('720p, 21 MB');
    await expect(rows.nth(1)).toHaveAttribute('data-state', 'notKept');
    await expect(rows.nth(1).getByTestId('import-video-why')).toContainText(
      'Its maker took this video down.',
    );
    await expect(rows.nth(1).getByTestId('import-video-said')).toContainText(
      'Clips: this video is not available any more.',
    );
    await expect(rows.nth(1).getByTestId('import-video-action')).toHaveText('Try again');

    // Another quality for the one kept: downloaded again, in place of the one kept.
    await answerVideos(page, 1080, 200);
    await view.getByTestId('import-videos-quality').selectOption('1080');
    await expect(rows.nth(0).getByTestId('import-video-action')).toHaveText(
      'Download again at 1080p',
    );
    await rows.nth(0).getByTestId('import-video-choose').check();
    await expect(view.getByTestId('import-videos-again')).toHaveText('Download again at 1080p');
    await shot(page, '10-videos-tab-change-quality');
    await view.getByTestId('import-videos-again').click();
    await expect(rows.nth(0).getByTestId('import-video-facts')).toContainText('1080p, 64 MB', {
      timeout: 30_000,
    });
    await expect(rows.nth(0)).toHaveAttribute('data-state', 'kept');
    shell = await mock(page);
    expect(shell.videos.downloaded.at(-1)).toBe(CROSSING_URL);
    expect((shell.videos.limits.at(-1) as { quality?: number }).quality).toBe(1080);
    // The files of the one kept before go once the new one is kept; its id stays.
    expect(shell.videos.removed).toEqual(['videos/crossing.mp4', 'videos/crossing.en.vtt']);
    const videos = await page.evaluate(
      async () =>
        (await (await fetch('http://atlas-pack.localhost/glade/videos.json')).json()) as {
          id: string;
          file: string;
          height: number;
        }[],
    );
    expect(videos).toEqual([
      expect.objectContaining({
        id: 'glade:video:crossing',
        file: 'videos/crossing-2.mp4',
        height: 1080,
      }),
    ]);
    await shot(page, '11-videos-tab-kept-again');
    expect(realErrors(errors).filter((error) => !/media|video|MEDIA_ERR/iu.test(error))).toEqual(
      [],
    );
  });
});
