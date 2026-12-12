/**
 * A made-up guide site whose page shows two videos of a made-up video site
 * (Clips, at clips.example.org), for the tests of the pages' videos in the
 * Importer (`pageVideos.spec.ts`, `importerFrame.spec.ts`). Nothing here
 * names or reads a real site.
 */

export const CROSSING_URL = 'https://clips.example.org/watch/crossing';
export const FORD_URL = 'https://clips.example.org/watch/ford';

export const GUIDE_PAGE = 'https://guides.example.net/glade/walk.html';

/**
 * A made-up importer of a made-up guide site, which comes with the site
 * rules file of Clips: its page is one guide page that shows two videos
 * of Clips, as a line "Video:" with a link to each.
 */
export const GLADE_IMPORTER = String.raw`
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
