import type { AtlasImporter, FoundEntry } from '@atlas/importer-api';
import { describe, expect, it } from 'vitest';
import {
  findSitesOf,
  foundSources,
  groupByGame,
  isNameTyped,
  keptListOf,
  libraryFinder,
  notAsked,
  type FindInputs,
  type FindSite,
} from './findSources';

/**
 * Finding a game's sources by its name, on made-up sites: what is typed,
 * the sites an importer names, what is found and how it is grouped.
 */

const WIKI = 'https://wiki.example.org';
const MAPS = 'https://maps.example.com/demo-maps';

describe('what was typed', () => {
  it('is a name unless it starts like an address', () => {
    expect(isNameTyped('Test Valley')).toBe(true);
    expect(isNameTyped('  test valley 2 ')).toBe(true);
    expect(isNameTyped('Dr.Mario')).toBe(true);
    expect(isNameTyped(`${MAPS}/test-valley`)).toBe(false);
    expect(isNameTyped('maps.example.com/demo-maps')).toBe(false);
    expect(isNameTyped('www.example.org')).toBe(false);
    expect(isNameTyped('127.0.0.1:4432/demo-maps')).toBe(false);
    expect(isNameTyped('not-an-address')).toBe(true);
    expect(isNameTyped('   ')).toBe(false);
  });
});

const catalogue = {
  address: MAPS,
  label: 'All worlds',
  matches: (url: string) => url === MAPS,
  pageReader: '() => null',
  convert: () => ({ ok: true as const, games: [] }),
};

const importer = (more: Partial<AtlasImporter>) =>
  ({ id: 'demo', title: 'Demo map site', ...more }) as Pick<
    AtlasImporter,
    'id' | 'title' | 'finders' | 'catalogue' | 'catalogues' | 'games'
  >;

describe('the sites an importer names', () => {
  it('takes its list of games as the list of a finder of the same site without one', () => {
    const sites = findSitesOf(
      importer({
        finders: () => [
          {
            id: 'worlds',
            site: 'Demo map site',
            holds: ['map'],
            guess: (name) => [{ name, address: `${MAPS}/x`, holds: 'map' }],
          },
        ],
        catalogue,
      }),
    );
    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({
      id: 'demo:worlds',
      guesses: true,
      list: { address: MAPS, pages: 1, games: true },
      search: null,
    });
  });

  it('gives a list of games of another site a site of its own, holding maps', () => {
    const sites = findSitesOf(
      importer({
        finders: () => [
          {
            id: 'wiki',
            site: 'Example Wiki',
            holds: ['wiki'],
            entries: [{ name: 'Test Valley', address: `${WIKI}/wiki/Contents`, holds: 'wiki' }],
          },
        ],
        catalogue,
      }),
    );
    expect(sites.map((site) => [site.id, site.site, site.holds])).toEqual([
      ['demo:wiki', 'Example Wiki', ['wiki']],
      ['demo:games:https://maps.example.com/demo-maps', 'Demo map site', ['map']],
    ]);
  });

  it('never reads a list of games read only at an address given', () => {
    expect(findSitesOf(importer({ catalogue: { ...catalogue, pastedOnly: true } }))).toEqual([]);
  });
});

describe('a kept list', () => {
  const entries = [{ name: 'Test Valley', address: `${MAPS}/test-valley`, holds: 'map' }];
  it('is used only when it is the list at that address, with a time and entries', () => {
    const readAt = '2026-11-29T10:00:00.000Z';
    expect(keptListOf({ address: `${WIKI}/list`, readAt, entries }, `${WIKI}/list`)).toEqual({
      address: `${WIKI}/list`,
      readAt,
      entries,
    });
    expect(keptListOf({ address: `${WIKI}/list`, readAt, entries }, `${WIKI}/other`)).toBeNull();
    expect(
      keptListOf({ address: `${WIKI}/list`, readAt: 'soon', entries }, `${WIKI}/list`),
    ).toBeNull();
    expect(keptListOf({ address: `${WIKI}/list`, readAt, entries: [] }, `${WIKI}/list`)).toBeNull();
    expect(keptListOf(null, `${WIKI}/list`)).toBeNull();
  });
});

const site = (id: string, more: Partial<FindSite> = {}): FindSite => ({
  id,
  importerId: id.split(':')[0]!,
  importerTitle: id,
  finderId: id.split(':')[1] ?? null,
  site: id,
  holds: ['map'],
  fixed: [],
  guesses: false,
  list: null,
  search: null,
  ...more,
});

const entry = (
  name: string,
  address: string,
  holds: FoundEntry['holds'] = 'map',
  title?: string,
) => ({
  name,
  address,
  holds,
  ...(title ? { title } : {}),
});

const inputs = (more: Partial<FindInputs>): FindInputs => ({
  name: 'Test Valley',
  sites: [],
  kept: {},
  searched: {},
  guessed: {},
  inLibrary: () => null,
  ...more,
});

describe('what is found for a name', () => {
  const wiki = site('wiki:wiki', {
    holds: ['wiki', 'guide'],
    fixed: [
      entry('Test Valley', `${WIKI}/wiki/Contents`, 'wiki', 'Example Wiki'),
      entry('Test Hills', `${WIKI}/wiki/Hills`, 'wiki'),
      entry('Test Valley Deluxe', `${WIKI}/wiki/Deluxe`, 'guide'),
    ],
  });
  const maps = site('demo:worlds', {
    guesses: true,
    list: { address: MAPS, pages: 1, inWindow: true, games: true },
  });

  it('shows the names known, the kept lists, the searches and the guesses, the best first', () => {
    const found = foundSources(
      inputs({
        sites: [wiki, maps],
        kept: {
          'demo:worlds': {
            address: MAPS,
            readAt: '2026-11-29T10:00:00.000Z',
            entries: [entry('Test Valley', `${MAPS}/test-valley`), entry('Other', `${MAPS}/other`)],
          },
        },
        searched: { 'wiki:wiki': [entry('Valley of Tests', `${WIKI}/wiki/Search`, 'guide')] },
        guessed: { 'demo:worlds': [entry('Test Valley', `${MAPS}/guess`)] },
      }),
    );
    expect(found.map((one) => [one.way, one.entry.address, one.score])).toEqual([
      ['fixed', `${WIKI}/wiki/Contents`, 3],
      ['list', `${MAPS}/test-valley`, 3],
      ['fixed', `${WIKI}/wiki/Deluxe`, 2],
      // A site's own search found it for the name, though the names differ.
      ['search', `${WIKI}/wiki/Search`, 1],
      ['guess', `${MAPS}/guess`, 1],
    ]);
  });

  it('shows each source once: a guess of an address found otherwise is that source', () => {
    const found = foundSources(
      inputs({
        sites: [maps],
        kept: {
          'demo:worlds': {
            address: MAPS,
            readAt: '2026-11-29T10:00:00.000Z',
            entries: [entry('Test Valley', `${MAPS}/test-valley`)],
          },
        },
        guessed: { 'demo:worlds': [entry('Test Valley', `${MAPS}/test-valley/`)] },
      }),
    );
    expect(found.map((one) => one.way)).toEqual(['list']);
  });

  it('says which game of the Library a source is in already', () => {
    const found = foundSources(
      inputs({
        sites: [wiki],
        inLibrary: (importerId, address) =>
          importerId === 'wiki' && address.endsWith('/Contents') ? 'example-wiki' : null,
      }),
    );
    expect(found.map((one) => one.inLibrary)).toEqual(['example-wiki', null]);
  });

  it('finds nothing for a name of no words', () => {
    expect(foundSources(inputs({ name: ' ', sites: [wiki] }))).toEqual([]);
  });

  it('groups the sources by game, as their names are compared', () => {
    const found = foundSources(
      inputs({
        name: 'test',
        sites: [wiki],
        guessed: {},
      }),
    );
    const games = groupByGame(found);
    expect(games.map((game) => [game.name, game.sources.length])).toEqual([
      ['Test Valley', 1],
      ['Test Hills', 1],
      ['Test Valley Deluxe', 1],
    ]);
    const twice = groupByGame([
      ...found,
      { ...found[0]!, key: 'other', entry: { ...found[0]!.entry, name: 'test  valley!' } },
    ]);
    expect(twice[0]!.sources).toHaveLength(2);
  });
});

describe('what is still to be asked of a site', () => {
  const both = site('farm:farm', {
    list: { address: `${WIKI}/wikis`, pages: 3, inWindow: false, games: false },
    search: { inWindow: false },
  });
  it('is its list until it is kept, and its search until it is asked', () => {
    expect(notAsked(both, { kept: {}, searched: {} })).toEqual({ list: true, search: true });
    expect(
      notAsked(both, {
        kept: {
          'farm:farm': { address: `${WIKI}/wikis`, readAt: '2026-11-29T10:00:00Z', entries: [] },
        },
        searched: { 'farm:farm': [] },
      }),
    ).toEqual({ list: false, search: false });
    expect(notAsked(site('x:y'), { kept: {}, searched: {} })).toEqual({
      list: false,
      search: false,
    });
  });
});

describe('what is in the Library', () => {
  it('knows a page a game was made from, and its game address', () => {
    const inLibrary = libraryFinder(
      [
        {
          id: 'demo',
          games: {
            matches: () => true,
            convert: () => ({ ok: true as const, game: '', pages: [] }),
            gameAddress: (url: string) => url.replace(/\/[^/]+$/, ''),
          },
        },
      ],
      [
        {
          id: 'test-valley',
          imported: { importerId: 'demo' } as never,
          pages: [{ url: `${MAPS}/test-valley/east-field` }] as never,
        },
      ],
    );
    expect(inLibrary('demo', `${MAPS}/test-valley/east-field`)).toBe('test-valley');
    expect(inLibrary('demo', `${MAPS}/test-valley`)).toBe('test-valley');
    expect(inLibrary('other', `${MAPS}/test-valley`)).toBeNull();
    expect(inLibrary('demo', `${MAPS}/test-hills`, 'test-valley')).toBe('test-valley');
    expect(inLibrary('demo', `${MAPS}/test-hills`, 'gone')).toBeNull();
  });
});
