import { describe, expect, it } from 'vitest';
import type { FindSite } from '../state/findSources';
import { howFoundText, listCountText, listNote, searchNote, sourceNote } from './findText';

/** How finding a game by its name is put in words, in the steps of adding and in Settings. */

const site = (more: Partial<FindSite>): FindSite => ({
  id: 'farm:farm',
  importerId: 'farm',
  importerTitle: 'Wiki farm',
  finderId: 'farm',
  site: 'Wiki farm',
  holds: ['wiki'],
  fixed: [],
  guesses: false,
  list: null,
  search: null,
  ...more,
});

describe('the words of finding', () => {
  it('counts what a list holds by what the site holds', () => {
    expect(listCountText({ holds: ['map'] }, 3)).toBe('3 games');
    expect(listCountText({ holds: ['map'] }, 1)).toBe('1 game');
    expect(listCountText({ holds: ['wiki', 'guide'] }, 2)).toBe('2 wikis and guides');
    expect(listCountText({ holds: ['map', 'wiki', 'guide'] }, 1)).toBe('1 map, wiki or guide');
  });

  it('says how a list and a search are read', () => {
    expect(listNote({ address: 'https://x.example/', pages: 1, inWindow: true, games: true })).toBe(
      'Its list is one page, opened in a window of this app.',
    );
    expect(
      listNote({ address: 'https://x.example/', pages: 3, inWindow: false, games: false }),
    ).toBe('Its list is up to 3 pages, which this app reads by itself, one at a time.');
    expect(searchNote({ inWindow: true })).toBe(
      'Its search for this name opens in a window of this app.',
    );
  });

  it('says every way a site is found, for Settings', () => {
    const all = site({
      fixed: [{ name: 'Test Valley', address: 'https://x.example/a', holds: 'wiki' }],
      list: { address: 'https://x.example/', pages: 2, inWindow: false, games: false },
      search: { inWindow: false },
      guesses: true,
    });
    expect(howFoundText(all, undefined)).toEqual([
      'This app knows 1 wiki on it by name, with no request to the site.',
      'Its list is read only when you press Read its list, and then kept on this computer. Its list is up to 2 pages, which this app reads by itself, one at a time.',
      'It is searched for a game’s name only when you press Search Wiki farm. This app reads its search for a name by itself.',
      'This app makes the address of a game’s page from its name, without checking it: a page that is not there fails when it is added.',
    ]);
    const kept = howFoundText(all, {
      address: 'https://x.example/',
      readAt: '2026-11-29T10:00:00.000Z',
      entries: [{ name: 'Test Valley', address: 'https://x.example/a', holds: 'wiki' }],
    });
    expect(kept[1]).toMatch(
      /^Its list was read on .+: 1 wiki\. It is searched on this computer, and read again only when you press Update the list\.$/u,
    );
  });

  it('says under a source that it is in the Library, or that its address was not checked', () => {
    const entry = {
      name: 'Lantern Quest',
      address: 'https://guides.example.org/a',
      holds: 'guide' as const,
    };
    expect(sourceNote({ inLibrary: null, way: 'search', entry })).toBeNull();
    expect(sourceNote({ inLibrary: null, way: 'guess', entry })).toBe(
      'Its address was made from the name and was not checked.',
    );
    expect(
      sourceNote({ inLibrary: null, way: 'search', entry: { ...entry, unchecked: true } }),
    ).toBe(
      'The site lists this game. The address of its guide was made from that and was not checked.',
    );
    expect(sourceNote({ inLibrary: 'lantern', way: 'guess', entry })).toBe(
      'Already in the Library.',
    );
  });
});
