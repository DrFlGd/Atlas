import { pageKey, type FetchedPage, type ListedPage, type PageFetch } from '@atlas/importer-api';
import { describe, expect, it } from 'vitest';
import type { FetchConditions, ShellFetchedPage, StoredPage } from '../desktop';
import {
  answerVerdict,
  batches,
  changesLine,
  changesWayFor,
  checkGame,
  conditionsOf,
  keptChanges,
  newListedPages,
  revisionVerdict,
  type CheckAnswer,
  type CheckDeps,
  type CheckGame,
  type PageToRead,
} from './importChanges';
import type { RunState } from './importRun';
import { comparedText, pageHash, type PageMark } from './pageValidators';

const WIKI = 'https://wiki.example.org';
const page = (slug: string) => `${WIKI}/wiki/${slug}`;
const api = (titles: readonly string[]) =>
  `${WIKI}/api.php?action=query&prop=info%7Crevisions&titles=${titles.map(encodeURIComponent).join('%7C')}`;
const slugOf = (url: string) => url.slice(`${WIKI}/wiki/`.length);

/**
 * A made-up MediaWiki API: `query` with `prop=info|revisions` answers, for
 * each title, its latest revision and when it was made, or `missing`.
 */
function madeUpApi(revisions: Record<string, { id: number; at: string } | 'missing'>) {
  return (address: string): ShellFetchedPage => {
    const titles = new URL(address).searchParams.get('titles')?.split('|') ?? [];
    const pages = titles.map((title) => {
      const said = revisions[title];
      return said === undefined || said === 'missing'
        ? { title, missing: true }
        : { title, lastrevid: said.id, revisions: [{ revid: said.id, timestamp: said.at }] };
    });
    return {
      url: address,
      finalUrl: address,
      status: 200,
      contentType: 'application/json',
      text: JSON.stringify({ batchcomplete: true, query: { pages } }),
      retryAfter: null,
    };
  };
}

/** The importer of the made-up wiki: its pages by their own address, and revisions through its API. */
const fetchByRevisions: PageFetch = {
  addresses: (url) => [url],
  revisions: {
    address: (urls) => api(urls.map(slugOf)),
    read(answer: FetchedPage, urls) {
      const data = JSON.parse(answer.text) as {
        query: {
          pages: {
            title: string;
            missing?: true;
            revisions?: { revid: number; timestamp: string }[];
          }[];
        };
      };
      const said: Record<string, { revision: string; changedAt: string } | 'gone'> = {};
      for (const url of urls) {
        const one = data.query.pages.find((p) => p.title === slugOf(url));
        if (!one) continue;
        const latest = one.revisions?.[0];
        said[url] = one.missing
          ? 'gone'
          : { revision: String(latest!.revid), changedAt: latest!.timestamp };
      }
      return said;
    },
  },
};

const stored = (slug: string, importedAt = '2026-12-01T10:00:00.000Z'): StoredPage => ({
  key: slug.toLowerCase(),
  url: page(slug),
  importedAt,
  mapId: null,
});

function game(over: Partial<CheckGame>): CheckGame {
  return {
    packId: 'lantern-wiki',
    importer: { id: 'example-wiki', fetch: { addresses: (url) => [url] }, matches: () => true },
    way: 'conditional',
    conditional: true,
    known: [],
    titles: new Map(),
    leftOut: new Set(),
    marks: new Map(),
    contents: null,
    listedBefore: new Set(),
    ...over,
  };
}

/** A run in which every page read was added. */
const runOf = (pages: readonly PageToRead[], extra: string[] = []): RunState => ({
  pages: [...pages.map((p) => p.url), ...extra].map((url) => ({
    url,
    state: { kind: 'added', game: 'Lantern', map: '', packId: 'lantern-wiki', refreshed: true },
  })),
  leftOut: 0,
  status: 'finished',
  stopRequested: false,
  pausing: false,
  stopReason: null,
});

interface Heard {
  asked: { address: string; conditions?: FetchConditions }[];
  read: PageToRead[];
  prefetched: string[];
  kept: PageMark[];
}

function deps(
  answer: (address: string, conditions?: FetchConditions) => CheckAnswer,
  over: Partial<CheckDeps> = {},
): { deps: CheckDeps; heard: Heard } {
  const heard: Heard = { asked: [], read: [], prefetched: [], kept: [] };
  return {
    heard,
    deps: {
      ask: (address, conditions) => {
        heard.asked.push({ address, ...(conditions ? { conditions } : {}) });
        return Promise.resolve(answer(address, conditions));
      },
      storedHash: () => Promise.resolve(null),
      readContents: () => Promise.resolve({ pages: [] }),
      readPages: (pages, prefetched) => {
        heard.read.push(...pages);
        heard.prefetched.push(...prefetched.keys());
        return Promise.resolve(runOf(pages));
      },
      keepMark: (mark) => {
        heard.kept.push(mark);
      },
      stopped: () => false,
      progress: () => undefined,
      ...over,
    },
  };
}

const ok = (address: string, text: string, extra: Partial<ShellFetchedPage> = {}): CheckAnswer => ({
  kind: 'answer',
  skipped: null,
  answer: {
    url: address,
    finalUrl: address,
    status: 200,
    contentType: 'application/json',
    text,
    retryAfter: null,
    ...extra,
  },
});
const status = (address: string, code: number, skipped: string | null = null): CheckAnswer => ({
  kind: 'answer',
  skipped,
  answer: {
    url: address,
    finalUrl: address,
    status: code,
    contentType: '',
    text: '',
    retryAfter: null,
  },
});

describe('deciding what changed', () => {
  it('sends back only what the site said, and nothing when its rules file says not to', () => {
    const mark: PageMark = {
      url: page('Bells'),
      at: 'x',
      etag: '"v1"',
      lastModified: 'Tue, 01 Dec 2026 10:00:00 GMT',
    };
    expect(conditionsOf(mark, true)).toEqual({
      ifNoneMatch: '"v1"',
      ifModifiedSince: 'Tue, 01 Dec 2026 10:00:00 GMT',
    });
    expect(conditionsOf(mark, false)).toBeUndefined();
    expect(conditionsOf({ url: page('Bells'), at: 'x', hash: 'h' }, true)).toBeUndefined();
    expect(conditionsOf(undefined, true)).toBeUndefined();
  });

  it('compares revisions, or when a page was read before revisions were kept', () => {
    const read = '2026-12-01T10:00:00.000Z';
    const kept: PageMark = { url: page('Bells'), at: read, revision: '41' };
    expect(revisionVerdict({ revision: '41' }, kept, read)).toBe('unchanged');
    expect(revisionVerdict({ revision: '42' }, kept, read)).toBe('changed');
    expect(revisionVerdict('gone', kept, read)).toBe('gone');
    expect(revisionVerdict(undefined, kept, read)).toBe('changed');
    expect(
      revisionVerdict({ revision: '7', changedAt: '2026-11-20T00:00:00Z' }, undefined, read),
    ).toBe('unchanged');
    expect(
      revisionVerdict({ revision: '8', changedAt: '2026-12-05T00:00:00Z' }, undefined, read),
    ).toBe('changed');
    expect(revisionVerdict({ revision: '9' }, undefined, read)).toBe('changed');
  });

  it('reads 304 as unchanged, 404 and 410 as gone, and compares the text of a full answer', () => {
    expect(answerVerdict({ status: 304 }, null, null)).toBe('unchanged');
    expect(answerVerdict({ status: 404 }, 'a', 'a')).toBe('gone');
    expect(answerVerdict({ status: 410 }, null, null)).toBe('gone');
    expect(answerVerdict({ status: 200 }, 'a', 'a')).toBe('unchanged');
    expect(answerVerdict({ status: 200 }, 'a', 'b')).toBe('changed');
    expect(answerVerdict({ status: 200 }, null, 'b')).toBe('changed');
    expect(answerVerdict({ status: 500 }, null, null)).toBe('failed');
  });

  it('compares text without the parser’s comments and the spacing', async () => {
    const a = '<p>Ring  every\nbell.</p><!-- NewPP limit report\nCached time: 20261201 -->';
    const b = '<p>Ring every bell.</p><!-- NewPP limit report\nCached time: 20261213 -->';
    expect(comparedText(a)).toBe('<p>Ring every bell.</p>');
    expect(await pageHash(a)).toBe(await pageHash(b));
    expect(await pageHash(a)).not.toBe(await pageHash('<p>Ring no bell.</p>'));
  });

  it('lists new pages once, never those it has or the person left out', () => {
    const listed: ListedPage[] = [
      { url: page('Bells'), title: 'Bells', kind: 'guide' },
      { url: page('Docks'), title: 'Docks', kind: 'guide' },
      { url: page('Docks'), title: 'Docks', kind: 'guide' },
      { url: page('Old_gate'), title: 'Old gate', kind: 'guide' },
      { url: 'https://elsewhere.example.net/x', title: 'Elsewhere', kind: 'guide' },
    ] as ListedPage[];
    expect(
      newListedPages(
        listed,
        new Set([pageKey(page('Bells'))]),
        new Set([pageKey(page('Old_gate'))]),
        (url) => url.startsWith(WIKI),
        new Set([pageKey(page('Harbour'))]),
      ).map((one) => one.title),
    ).toEqual(['Docks']);
    // Listed before and never read: the person chose not to read it, so it is not new.
    expect(
      newListedPages(
        [{ url: page('Harbour'), title: 'Harbour', kind: 'guide' }] as ListedPage[],
        new Set(),
        new Set(),
        () => true,
        new Set([pageKey(page('Harbour'))]),
      ),
    ).toEqual([]);
    // Nothing known of what was listed: nothing is taken for new.
    expect(newListedPages(listed, new Set(), new Set(), () => true, new Set())).toEqual([]);
  });

  it('asks by revisions only where the importer can and the site may be read by itself', () => {
    const plain = { fetch: { addresses: (url: string) => [url] } };
    const revisions = { fetch: fetchByRevisions };
    expect(changesWayFor(revisions, 'fetch', ['fetch'], page('Bells'))).toBe('revisions');
    expect(changesWayFor(revisions, 'window', ['fetch', 'window'], page('Bells'))).toBe(
      'revisions',
    );
    expect(changesWayFor(revisions, 'window', ['window'], page('Bells'))).toBe('every-page');
    expect(changesWayFor(plain, 'fetch', ['fetch'], page('Bells'))).toBe('conditional');
    expect(changesWayFor(plain, 'window', ['window'], page('Bells'))).toBe('every-page');
    expect(changesWayFor(revisions, 'browse', ['browse'], page('Bells'))).toBe('browse');
  });

  it('asks about 50 pages at most at once', () => {
    expect(batches([...Array(120).keys()], 50).map((part) => part.length)).toEqual([50, 50, 20]);
  });
});

describe('checking a game', () => {
  it('asks a made-up MediaWiki API for revisions in batches and reads only what changed and what is new', async () => {
    const slugs = [...Array(53).keys()].map((n) => `Page_${n}`);
    const known = slugs.map((slug) => stored(slug));
    const revisions: Record<string, { id: number; at: string } | 'missing'> = {};
    const marks = new Map<string, PageMark>();
    for (const [n, slug] of slugs.entries()) {
      revisions[slug] = { id: 100 + n, at: '2026-11-01T00:00:00Z' };
      marks.set(pageKey(page(slug)), {
        url: page(slug),
        at: '2026-12-01T10:00:00Z',
        revision: String(100 + n),
      });
    }
    revisions.Page_3 = { id: 999, at: '2026-12-10T00:00:00Z' };
    revisions.Page_51 = 'missing';
    const answer = madeUpApi(revisions);
    const { deps: d, heard } = deps(
      (address) => ({ kind: 'answer', skipped: null, answer: answer(address) }),
      {
        readContents: () =>
          Promise.resolve({
            pages: [
              { url: page('Page_1'), title: 'Page 1', kind: 'guide' },
              { url: page('Docks'), title: 'Docks', kind: 'guide' },
            ] as ListedPage[],
          }),
      },
    );
    const found = await checkGame(
      game({
        way: 'revisions',
        importer: { id: 'example-wiki', fetch: fetchByRevisions, matches: () => true },
        known,
        marks,
        contents: `${WIKI}/`,
        listedBefore: new Set(known.map((one) => pageKey(one.url))),
      }),
      d,
    );
    // Two requests for 53 pages, never one for each page.
    expect(
      heard.asked.map((one) => new URL(one.address).searchParams.get('titles')!.split('|').length),
    ).toEqual([50, 3]);
    expect(found.changed.map((one) => one.url)).toEqual([page('Page_3')]);
    expect(found.gone.map((one) => one.title)).toEqual(['Page 51']);
    expect(found.new.map((one) => one.title)).toEqual(['Docks']);
    expect(found.unchanged).toBe(51);
    expect(heard.read.map((one) => one.url)).toEqual([page('Page_3'), page('Docks')]);
    expect(changesLine(found)).toBe('1 changed, 1 new, 1 gone, 51 unchanged');
  });

  it('asks a made-up site with ETags each page only if it changed, and uses a changed answer as it is', async () => {
    const before = await pageHash('{"title":"Gates","body":"Gates open at dusk."}');
    const marks = new Map<string, PageMark>([
      [pageKey(page('Bells')), { url: page('Bells'), at: 'x', etag: '"bells-1"' }],
      [pageKey(page('Gates')), { url: page('Gates'), at: 'x', hash: before }],
      [pageKey(page('Lamp')), { url: page('Lamp'), at: 'x', etag: '"lamp-1"' }],
    ]);
    // The made-up server: a 304 when the ETag sent is its own; the gate's text unchanged; the lamp new.
    const server = (address: string, conditions?: FetchConditions): CheckAnswer => {
      switch (slugOf(address)) {
        case 'Bells':
          return conditions?.ifNoneMatch === '"bells-1"'
            ? status(address, 304)
            : ok(address, 'bells', { etag: '"bells-1"' });
        case 'Gates':
          return ok(address, '{"title":"Gates","body":"Gates open at dusk."}', {
            etag: '"gates-2"',
          });
        case 'Lamp':
          return conditions?.ifNoneMatch === '"lamp-2"'
            ? status(address, 304)
            : ok(address, '{"title":"Lamp","body":"It burns gas now."}', { etag: '"lamp-2"' });
        case 'Old_bell':
          return status(address, 410, 'The site answered 410 Gone.');
        default:
          return status(address, 500, 'The site answered 500.');
      }
    };
    const { deps: d, heard } = deps(server);
    const found = await checkGame(
      game({
        known: ['Bells', 'Gates', 'Lamp', 'Old_bell', 'Broken'].map((slug) => stored(slug)),
        marks,
      }),
      d,
    );
    expect(heard.asked.find((one) => one.address === page('Bells'))?.conditions).toEqual({
      ifNoneMatch: '"bells-1"',
    });
    expect(found.changed.map((one) => one.title)).toEqual(['Lamp']);
    expect(found.gone.map((one) => one.title)).toEqual(['Old bell']);
    expect(found.unchanged).toBe(2);
    expect(found.failed.map((one) => one.title)).toEqual(['Broken']);
    // The lamp's answer is read as it came: it is not asked for again.
    expect(heard.prefetched).toEqual([page('Lamp')]);
    // What the site says now is kept for the pages that did not change.
    expect(heard.kept.find((mark) => mark.url === page('Gates'))?.etag).toBe('"gates-2"');
    expect(heard.kept.find((mark) => mark.url === page('Bells'))?.etag).toBe('"bells-1"');
  });

  it('sends nothing back when the rules file turns that off, and compares the text with the page kept', async () => {
    const text = '{"title":"Bells","body":"Ring every bell once."}';
    const { deps: d, heard } = deps((address) => ok(address, text), {
      storedHash: () => pageHash(text),
    });
    const found = await checkGame(
      game({
        conditional: false,
        known: [stored('Bells')],
        marks: new Map([[pageKey(page('Bells')), { url: page('Bells'), at: 'x', etag: '"v1"' }]]),
      }),
      d,
    );
    expect(heard.asked).toEqual([{ address: page('Bells') }]);
    expect(found.unchanged).toBe(1);
    expect(heard.read).toEqual([]);
  });

  it('reads every page of a site read in a window and compares them', async () => {
    const hashes: Record<string, string> = { bells: 'same', gates: 'old' };
    const { deps: d, heard } = deps(() => ({ kind: 'failed', message: 'never asked' }), {
      storedHash: (one) => Promise.resolve(hashes[one.key] ?? null),
      readPages: (pages, _prefetched, onMark) => {
        heard.read.push(...pages);
        for (const one of pages) {
          onMark(one.url, {
            url: one.url,
            at: 'now',
            hash: slugOf(one.url) === 'Bells' ? 'same' : 'new',
          });
        }
        return Promise.resolve(runOf(pages, [page('Keeper')]));
      },
    });
    const found = await checkGame(
      game({ way: 'every-page', known: [stored('Bells'), stored('Gates')] }),
      d,
    );
    expect(heard.asked).toEqual([]);
    expect(heard.read.map((one) => one.title)).toEqual(['Bells', 'Gates']);
    expect(found.unchanged).toBe(1);
    expect(found.changed.map((one) => one.title)).toEqual(['Gates']);
    // A page found by the links of those read is new.
    expect(found.new.map((one) => one.title)).toEqual(['Keeper']);
  });

  it('stops where a session stops, and reads nothing after', async () => {
    const { deps: d, heard } = deps(() => ({
      kind: 'stopped',
      message: 'The site asked to slow down (429).',
    }));
    const found = await checkGame(game({ known: [stored('Bells'), stored('Gates')] }), d);
    expect(heard.asked).toHaveLength(1);
    expect(found.stopped).toBe('The site asked to slow down (429).');
    expect(heard.read).toEqual([]);
  });

  it('keeps what a check found as it was written, and nothing else', () => {
    expect(keptChanges(null)).toBeNull();
    expect(keptChanges({ packId: 'x', at: 'y', way: 'fax', unchanged: 1 })).toBeNull();
    expect(
      keptChanges({
        packId: 'x',
        at: '2026-12-13T00:00:00Z',
        way: 'conditional',
        changed: [{ url: page('Bells'), title: 'Bells', extra: 1 }, { url: 3 }],
        unchanged: 4,
        failed: [{ url: page('Gates'), message: 'No.' }],
      }),
    ).toEqual({
      packId: 'x',
      at: '2026-12-13T00:00:00Z',
      way: 'conditional',
      changed: [{ url: page('Bells'), title: 'Bells' }],
      new: [],
      gone: [],
      unchanged: 4,
      failed: [{ url: page('Gates'), title: page('Gates'), message: 'No.' }],
    });
  });
});
