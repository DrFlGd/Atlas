import { describe, expect, it } from 'vitest';
import {
  MAX_REVISION_PAGES,
  asImporter,
  checkSiteRules,
  pageRevisionOf,
  readRevisions,
  revisionOfPage,
  revisionsAddress,
  type FetchedPage,
  type PageFetch,
} from './index';

/**
 * "Check for changes": how an importer asks a made-up site for the
 * revisions of many pages at once, checked by the contract, and the rules
 * file's `reading.conditionalRequests` (version 1.3).
 */

const API = 'https://wiki.example.org/api?revisions=';

const fetch: PageFetch = {
  addresses: (url) => [url],
  revisions: {
    address: (urls) => API + urls.map((url) => url.split('/').pop()).join(','),
    read: (answer, urls) => {
      const said = JSON.parse(answer.text) as Record<string, number | 'gone'>;
      return Object.fromEntries(
        urls.flatMap((url) => {
          const one = said[url.split('/').pop()!];
          if (one === undefined) return [];
          return [[url, one === 'gone' ? 'gone' : { revision: String(one) }]];
        }),
      );
    },
    ofPage: (_url, fetched) => ({ revision: fetched[0]!.text, changedAt: '2026-12-01T09:00:00Z' }),
  },
};

const answer = (body: unknown): FetchedPage => ({
  url: API,
  finalUrl: API,
  status: 200,
  contentType: 'application/json',
  text: JSON.stringify(body),
});

const page = (title: string) => `https://wiki.example.org/wiki/${title}`;

describe('asking a site for the revisions of many pages', () => {
  it('asks at most 50 pages at once, and none when the importer cannot', () => {
    expect(MAX_REVISION_PAGES).toBe(50);
    expect(revisionsAddress(fetch, [page('Bells'), page('Gates')])).toBe(`${API}Bells,Gates`);
    const many = Array.from({ length: MAX_REVISION_PAGES + 1 }, (_, i) => page(`P${i}`));
    expect(revisionsAddress(fetch, many)).toBeNull();
    expect(revisionsAddress(fetch, [])).toBeNull();
    expect(revisionsAddress({ addresses: (url) => [url] }, [page('Bells')])).toBeNull();
    const throwing: PageFetch = {
      ...fetch,
      revisions: {
        ...fetch.revisions!,
        address: () => {
          throw new Error('no');
        },
      },
    };
    expect(revisionsAddress(throwing, [page('Bells')])).toBeNull();
  });

  it('keeps only what it said of the pages asked about', () => {
    const urls = [page('Bells'), page('Gates'), page('Docks')];
    const known = readRevisions(fetch, answer({ Bells: 12, Gates: 'gone', Other: 3 }), urls);
    expect([...known]).toEqual([
      [page('Bells'), { revision: '12' }],
      [page('Gates'), 'gone'],
    ]);
    // An importer that throws, or says something else, says nothing.
    expect(readRevisions(fetch, { ...answer({}), text: 'not json' }, urls).size).toBe(0);
  });

  it('checks a revision an importer gives', () => {
    expect(pageRevisionOf({ revision: 812 })).toEqual({ revision: '812' });
    expect(pageRevisionOf({ revision: ' r9 ', touched: '2026-12-01T09:00:00Z' })).toEqual({
      revision: 'r9',
      touched: '2026-12-01T09:00:00.000Z',
    });
    expect(pageRevisionOf({ revision: 'r9', changedAt: 'not a time' })).toEqual({ revision: 'r9' });
    expect(pageRevisionOf({ revision: '' })).toBeNull();
    expect(pageRevisionOf({ revision: 'x'.repeat(201) })).toBeNull();
    expect(pageRevisionOf('r9')).toBeNull();
  });

  it('keeps the revision of a page read', () => {
    expect(revisionOfPage(fetch, page('Bells'), [answer({})])).toEqual({
      revision: '{}',
      changedAt: '2026-12-01T09:00:00.000Z',
    });
    expect(revisionOfPage({ addresses: (url) => [url] }, page('Bells'), [answer({})])).toBeNull();
  });

  it('is part of the contract an importer is checked against', () => {
    const importer = asImporter({
      apiVersion: 1,
      id: 'example-revisions',
      title: 'Example revisions',
      description: 'Reads pages of a made-up site.',
      version: '1.0.0',
      matches: (url: string) => url.startsWith('https://wiki.example.org/'),
      fetch,
      convert: () => ({ ok: false, message: 'Not used here.' }),
    });
    expect(importer.fetch?.revisions).toBeDefined();
    expect(() =>
      asImporter({
        apiVersion: 1,
        id: 'example-revisions',
        title: 'Example revisions',
        description: 'Reads pages of a made-up site.',
        version: '1.0.0',
        matches: () => true,
        fetch: { addresses: (url: string) => [url], revisions: { address: 'no' } },
        convert: () => ({ ok: false, message: 'Not used here.' }),
      }),
    ).toThrow();
  });
});

describe('asking pages again only if they changed, in a rules file', () => {
  const file = (reading: Record<string, unknown>, minor?: number) => ({
    format: 'atlas-site-rules',
    version: 1,
    ...(minor === undefined ? {} : { minor }),
    site: {
      id: 'example-wiki',
      name: 'Example Wiki',
      game: 'Example Game',
      hosts: ['wiki.example.org'],
    },
    parts: [
      {
        type: 'wiki',
        reader: 'rules',
        start: '/',
        pages: { include: ['/**'] },
        contents: { from: 'sitemap' },
        article: { content: 'main article' },
        reading: { ways: ['fetch'], ...reading },
      },
    ],
  });

  it('is a field of version 1.3, true or false', () => {
    const off = checkSiteRules(file({ conditionalRequests: false }));
    expect(off.ok ? [] : off.problems).toEqual([
      {
        field: 'parts[0].reading.conditionalRequests',
        message:
          'is a field of version 1.3 of the format: the file says so with "minor": 3 (asking pages again only if they changed)',
      },
    ]);
    expect(checkSiteRules(file({ conditionalRequests: false }, 3)).ok).toBe(true);
    expect(checkSiteRules(file({ conditionalRequests: true }, 3)).ok).toBe(true);
    expect(checkSiteRules(file({ conditionalRequests: 'no' }, 3)).ok).toBe(false);
    expect(checkSiteRules(file({}, 3)).ok).toBe(true);
  });
});
