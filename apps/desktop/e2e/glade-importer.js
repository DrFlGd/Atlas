// @ts-check
/**
 * A made-up importer of a made-up guide page that the desktop Importer test
 * (`importer.js`) serves on this computer (`demoSite.js`,
 * `http://127.0.0.1:4432/glade/<page>.html`): its one page becomes a guide
 * that shows two videos of a made-up video site (Clips, at
 * clips.example.org), as a line "Video:" with a link to each. It comes with
 * the site rules file of Clips, so the videos are read by the app's video
 * reader, which the test answers with a stand-in for yt-dlp
 * (`fake-yt-dlp.rs`): nothing asks clips.example.org for anything.
 *
 * The same importer as the web tests' `apps/web/e2e/gladeImporter.ts`, read
 * by the app fetching the page instead of from a fake shell. It is a single
 * plain ES module with no imports, as every importer module must be.
 */

const SITE = 'http://127.0.0.1:4432/glade/';

const CLIPS = {
  format: 'atlas-site-rules',
  version: 1,
  site: { id: 'clips', name: 'Clips', hosts: ['clips.example.org'] },
  parts: [
    {
      type: 'video',
      reader: 'video',
      video: { pause: 1, quality: 720, subtitles: ['en'], autoSubtitles: false },
    },
  ],
};

/** The videos the page shows. */
const VIDEOS = [
  { url: 'https://clips.example.org/watch/crossing', words: 'Crossing the Thornwood' },
  { url: 'https://clips.example.org/watch/members', words: 'For members only' },
];

/** @type {import('../../../packages/importer-api/src/index').AtlasImporter} */
const importer = {
  apiVersion: 1,
  id: 'glade-guides',
  title: 'Glade guides',
  description:
    'Reads the made-up guide page of the glade that the Atlas tests serve on this computer.',
  version: '1.0.0',
  example: `${SITE}walk.html`,
  pageVideos: true,
  matches: (url) => url.startsWith(SITE) && /^[a-z]+\.html$/.test(url.slice(SITE.length)),
  fetch: { addresses: (url) => [url] },
  convert(pageData, context) {
    const fetched = /** @type {any} */ (pageData)?.fetched?.[0];
    const text = fetched?.status === 200 ? fetched.text : null;
    if (!text) return { ok: false, message: 'The page could not be read.' };
    const body =
      'Walk from the gate to the ford.\n\n' +
      VIDEOS.map((video) => `*Video:* [${video.words}](${video.url})`).join('\n\n');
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
      guides: [{ id: 'glade:guide:walk', title: 'The walk', body, locationIds: [], order: 0 }],
    };
    return /** @type {any} */ ({
      ok: true,
      packId: 'glade',
      sourceKey: 'walk',
      guideId: 'glade:guide:walk',
      pack,
      summary: {
        game: 'Glade guide',
        map: 'The walk',
        maps: 0,
        locations: 0,
        mapLocations: 0,
        categories: 0,
        refreshed: false,
      },
      .../** @type {any} */ (context.pageVideos ? { pageVideos: VIDEOS } : {}),
    });
  },
  sites: /** @type {any} */ ({
    files: [{ name: 'clips.atlas-site.json', rules: CLIPS }],
    readers: [],
    check: () => [],
    apply: (/** @type {unknown[]} */ files) => files.map(() => []),
  }),
};

export default importer;
