import { describe, expect, it } from 'vitest';
import {
  checkSiteRules,
  limitsOf,
  moreFetchAddresses,
  problemText,
  readingWidenings,
  siteInfoOf,
  videoOfAddress,
  type FetchedPage,
  type SiteRules,
} from './index';

/**
 * Limits and choices a site rules file holds rather than the code: the
 * pace of pictures and the same picture at other sizes, the wait for a
 * page, when a session stops, how far links are followed, pages left out,
 * a list of sitemaps, and the stills and frames of a video site.
 */

const site = {
  id: 'example-wiki',
  name: 'Example Wiki',
  game: 'Example Game',
  hosts: ['wiki.example.org'],
};

const file = (part: Record<string, unknown>) => ({
  format: 'atlas-site-rules',
  version: 1,
  site,
  parts: [part],
});

const RULES_WIKI = {
  type: 'wiki',
  reader: 'rules',
  start: '/',
  pages: { include: ['/**'] },
  contents: { from: 'sitemap' },
  article: { content: 'main article' },
  reading: { ways: ['fetch', 'window', 'browse'] },
};

const ok = (value: unknown): SiteRules => {
  const result = checkSiteRules(value);
  if (!result.ok) throw new Error(result.problems.map(problemText).join('\n'));
  return result.rules;
};

const said = (value: unknown): string[] => {
  const result = checkSiteRules(value);
  return result.ok ? [] : result.problems.map(problemText);
};

describe('limits in a rules file', () => {
  it('takes the wait, the stop and the kept window’s pause in reading', () => {
    ok(
      file({
        type: 'wiki',
        reader: 'example-engine',
        reading: { ways: ['window'], waitSeconds: 120, stopAfterNoData: 4, windowPauseMs: 500 },
      }),
    );
    expect(
      said(
        file({
          type: 'wiki',
          reader: 'example-engine',
          reading: { ways: ['window'], waitSeconds: 5 },
        }),
      ),
    ).toEqual(['Part 1, reading.waitSeconds: must be at least 30.']);
    expect(
      said(
        file({
          type: 'wiki',
          reader: 'example-engine',
          reading: { ways: ['window'], stopAfterNoData: 0 },
        }),
      ),
    ).toEqual(['Part 1, reading.stopAfterNoData: must be at least 1.']);
  });

  it('takes the pace of pictures and the same picture at other sizes', () => {
    ok(
      file({
        type: 'guide',
        reader: 'example-engine',
        pictures: {
          hosts: ['img.example.net'],
          pauseMs: 250,
          concurrency: 3,
          sameAs: [
            {
              host: 'img.example.net',
              path: '/files/',
              dropQuery: ['width', 'dpr', 'quality'],
              width: 'width',
              scale: 'dpr',
            },
          ],
        },
      }),
    );
    expect(
      said(
        file({
          type: 'guide',
          reader: 'example-engine',
          pictures: {
            sameAs: [
              { host: 'img.example.net', path: '/files/', dropQuery: ['w'], width: 'width' },
            ],
          },
        }),
      ),
    ).toEqual([
      'Part 1, pictures.sameAs, entry 1.host: must be one of the site’s hosts or of pictures.hosts.',
      'Part 1, pictures.sameAs, entry 1.width: must be one of dropQuery: a copy of another size is the same picture.',
    ]);
    expect(
      said(file({ type: 'guide', reader: 'example-engine', pictures: { concurrency: 64 } })),
    ).toEqual(['Part 1, pictures.concurrency: must be at most 32.']);
  });

  it('lets a built-in reader’s part narrow its pages, cap a session and leave pages out', () => {
    ok(
      file({
        type: 'wiki',
        reader: 'example-engine',
        pages: {
          include: ['/wiki/**'],
          exclude: ['/wiki/Special:**'],
          limits: { linksAway: 2, pagesPerSession: 500, linksPerPage: 200 },
        },
        contents: { follow: 'linked' },
        article: {
          leaveOut: [{ when: '#disambig', why: 'a page that lists pages of the same name' }],
          minWords: 40,
        },
      }),
    );
    // A built-in reader finds its own contents: only how far links are followed is the file's.
    expect(
      said(file({ type: 'wiki', reader: 'example-engine', contents: { from: 'sitemap' } })),
    ).toHaveLength(1);
  });

  it('lets a part read by rules list several sitemaps, and follow links one step', () => {
    ok(
      file({
        ...RULES_WIKI,
        contents: {
          from: 'sitemap',
          address: ['/sitemap-1.xml', '/sitemap-2.xml.gz'],
          follow: 'linked',
        },
        article: { content: 'main', minWords: 20, leaveOut: [{ when: '.stub', why: 'a stub' }] },
        pages: { include: ['/**'], limits: { pagesPerSession: 50 } },
      }),
    );
    expect(
      said(
        file({
          ...RULES_WIKI,
          contents: { from: 'menu', links: 'nav a', address: ['/a', '/b'] },
        }),
      ),
    ).toEqual(['Part 1, contents.address: may be a list only with "from": "sitemap".']);
    expect(
      said(
        file({
          ...RULES_WIKI,
          contents: { from: 'sitemap', address: ['https://other.example.net/s.xml'] },
        }),
      ),
    ).toHaveLength(1);
  });

  it('reads how far links are followed, and what each limit is without a value', () => {
    expect(limitsOf({})).toEqual({
      picturePauseMs: null,
      pictureConcurrency: 1,
      stopAfterNoData: 2,
      windowPauseMs: 1000,
      linksAway: Infinity,
      pagesPerSession: Infinity,
      linksPerPage: 1000,
    });
    expect(limitsOf({ contents: { follow: false } }).linksAway).toBe(0);
    expect(limitsOf({ contents: { follow: 'linked' } }).linksAway).toBe(1);
    expect(limitsOf({ pages: { limits: { linksAway: 3 } } }).linksAway).toBe(3);
    // The part's value over its reader's defaults'.
    expect(
      limitsOf({ pictures: { concurrency: 2 } }, { pictures: { concurrency: 4, pauseMs: 100 } }),
    ).toMatchObject({ pictureConcurrency: 2, picturePauseMs: 100 });
  });

  it('names what a file of the person’s widens against a shipped file', () => {
    const shipped = [
      {
        name: 'example-wiki.atlas-site.json',
        rules: ok(
          file({
            type: 'wiki',
            reader: 'example-engine',
            reading: { ways: ['fetch'], stopAfterNoData: 2 },
            pictures: { pauseMs: 1000, concurrency: 1 },
            pages: { limits: { linksAway: 1, pagesPerSession: 100 } },
          }),
        ),
      },
    ];
    const own = ok(
      file({
        type: 'wiki',
        reader: 'example-engine',
        reading: { ways: ['fetch'], stopAfterNoData: 5 },
        pictures: { pauseMs: 200, concurrency: 4 },
        pages: { limits: { linksAway: 3 } },
      }),
    );
    expect(readingWidenings(own, shipped).map(problemText)).toEqual([
      'Part 1, pictures.pauseMs: waits 200 milliseconds after each picture, where the shipped file “example-wiki.atlas-site.json” asks for 1000 milliseconds, for the pictures of wiki.example.org.',
      'Part 1, pictures.concurrency: downloads 4 pictures at once, where the shipped file “example-wiki.atlas-site.json” allows 1, for the pictures of wiki.example.org.',
      'Part 1, reading.stopAfterNoData: reads on after 5 pages in a row without their data, where the shipped file “example-wiki.atlas-site.json” stops after 2, for the pages of wiki.example.org.',
      'Part 1, pages.limits.linksAway: follows links 3 steps, where the shipped file “example-wiki.atlas-site.json” follows 1 steps, for the pages of wiki.example.org.',
      'Part 1, pages.limits.pagesPerSession: reads no limit of pages in a session, where the shipped file “example-wiki.atlas-site.json” allows 100, for the pages of wiki.example.org.',
    ]);
    // The same limits, or narrower: nothing is widened.
    expect(readingWidenings(shipped[0]!.rules, shipped)).toEqual([]);
  });
});

describe('the stills and frames of a video site', () => {
  const video = (limits: Record<string, unknown>) => ({
    format: 'atlas-site-rules',
    version: 1,
    site: { id: 'example-videos', name: 'Example Videos', hosts: ['videos.example.net'] },
    parts: [{ type: 'video', reader: 'video', video: limits }],
  });
  const STILLS = [
    { host: 'stills.example.net', path: '/v/{id}/*' },
    { host: 'stills.example.net', path: '/v_webp/{id}/*' },
  ];
  const FRAMES = [{ host: 'videos.example.net', path: '/embed/{id}' }];
  const WATCH = 'https://videos.example.net/watch?v={id}';

  it('takes stills, frames and the page of a video', () => {
    ok(video({ stills: STILLS, frames: FRAMES, watch: WATCH }));
    expect(
      said(video({ stills: [{ host: 'stills.example.net', path: '/v/*' }], watch: WATCH })),
    ).toEqual([
      'Part 1, video.stills, entry 1.path: must hold {id} once: the part that names the video.',
    ]);
    expect(said(video({ frames: FRAMES }))).toEqual([
      'Part 1, video.watch: is needed with stills or frames: the address of a video’s own page, with {id}.',
    ]);
    expect(said(video({ frames: FRAMES, watch: 'https://other.example.org/{id}' }))).toHaveLength(
      1,
    );
  });

  it('leads a still or a frame to the video’s own page', () => {
    const at = (text: string) => new URL(text);
    expect(
      videoOfAddress(at('https://stills.example.net/v/abc_DEF-12/hq.jpg'), STILLS, WATCH),
    ).toBe('https://videos.example.net/watch?v=abc_DEF-12');
    expect(videoOfAddress(at('https://stills.example.net/v/abc/hq/more.jpg'), STILLS, WATCH)).toBe(
      null,
    );
    expect(videoOfAddress(at('https://www.videos.example.net/embed/xyz123'), FRAMES, WATCH)).toBe(
      'https://videos.example.net/watch?v=xyz123',
    );
    expect(videoOfAddress(at('https://other.example.net/embed/xyz123'), FRAMES, WATCH)).toBe(null);
  });
});

describe('what an importer says of a site', () => {
  it('passes on the limits of its rules file, and leaves out what is out of bounds', () => {
    const importer = {
      fetch: { addresses: (url: string) => [url] },
      siteInfo: () => ({
        key: 'wiki.example.org',
        ways: ['fetch' as const],
        picturePauseMs: 250,
        pictureConcurrency: 2,
        waitSeconds: 60,
        stopAfterNoData: 3,
        windowPauseMs: 0,
        linksAway: 1,
        pagesPerSession: 40,
        linksPerPage: 300,
      }),
    };
    expect(siteInfoOf(importer, 'https://wiki.example.org/a')).toMatchObject({
      picturePauseMs: 250,
      pictureConcurrency: 2,
      waitSeconds: 60,
      stopAfterNoData: 3,
      windowPauseMs: 0,
      linksAway: 1,
      pagesPerSession: 40,
      linksPerPage: 300,
    });
    const odd = {
      fetch: { addresses: (url: string) => [url] },
      siteInfo: () => ({
        key: 'wiki.example.org',
        ways: ['fetch' as const],
        pictureConcurrency: 0,
        waitSeconds: 5,
        stopAfterNoData: 1.5,
        linksPerPage: 1001,
      }),
    };
    const info = siteInfoOf(odd, 'https://wiki.example.org/a');
    expect(info.pictureConcurrency).toBeUndefined();
    expect(info.waitSeconds).toBeUndefined();
    expect(info.stopAfterNoData).toBeUndefined();
    expect(info.linksPerPage).toBeUndefined();
  });
});

describe('more addresses for a page', () => {
  const page = (url: string): FetchedPage => ({
    url,
    finalUrl: url,
    status: 200,
    contentType: 'application/xml',
    text: '',
  });

  it('takes the same site’s addresses, not fetched yet, each once', () => {
    const fetcher = {
      addresses: (url: string) => [url],
      more: () => [
        'https://wiki.example.org/sitemap-2.xml',
        'https://wiki.example.org/sitemap-2.xml',
        'https://wiki.example.org/sitemap.xml',
        'https://other.example.net/sitemap.xml',
        'not an address',
      ],
    };
    expect(
      moreFetchAddresses(fetcher, 'https://wiki.example.org/sitemap.xml', [
        page('https://wiki.example.org/sitemap.xml'),
      ]),
    ).toEqual(['https://wiki.example.org/sitemap-2.xml']);
  });

  it('takes at most twenty, and none from an importer that throws', () => {
    const many = Array.from({ length: 30 }, (_, n) => `https://wiki.example.org/s${n}.xml`);
    expect(
      moreFetchAddresses(
        { addresses: () => [], more: () => many },
        'https://wiki.example.org/sitemap.xml',
        [],
      ),
    ).toHaveLength(20);
    expect(
      moreFetchAddresses(
        {
          addresses: () => [],
          more: () => {
            throw new Error('no');
          },
        },
        'https://wiki.example.org/',
        [],
      ),
    ).toEqual([]);
  });
});
