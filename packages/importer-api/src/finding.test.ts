import { describe, expect, it } from 'vitest';
import {
  MAX_FINDERS,
  MAX_FOUND_OTHER_NAMES,
  MAX_FOUND_SEARCH_CHARS,
  MAX_GUESSES,
  MAX_LIST_PAGES,
  checkFoundPage,
  findName,
  findersOf,
  foundEntriesOf,
  foundEntryOf,
  guessesOf,
  isFoundAddress,
  listPagesOf,
  matchingEntries,
  nameKey,
  nameMatch,
  searchAddressOf,
  type FinderPage,
  type SiteFinder,
} from './finding';

const ENTRY = {
  name: 'Lantern Quest',
  address: 'https://guides.example.org/lantern-quest',
  holds: 'guide',
};

const page = (extra: Partial<FinderPage> = {}): FinderPage => ({
  matches: (url) => url.startsWith('https://guides.example.org/'),
  fetch: { addresses: (url) => [url] },
  convert: () => ({ ok: true, entries: [] }),
  ...extra,
});

describe('a found entry', () => {
  it('takes a full https address without a user name, and nothing else', () => {
    expect(isFoundAddress('https://guides.example.org/a')).toBe(true);
    expect(isFoundAddress('http://guides.example.org/a')).toBe(false);
    expect(isFoundAddress('https://me:pw@guides.example.org/a')).toBe(false);
    expect(isFoundAddress('/a')).toBe(false);
    expect(isFoundAddress(`https://guides.example.org/${'a'.repeat(2100)}`)).toBe(false);
  });

  it('keeps only its own fields, trimmed, and refuses a bad one', () => {
    expect(
      foundEntryOf({ ...ENTRY, name: '  Lantern Quest ', extra: 1, system: ' Desk ' }),
    ).toEqual({
      ...ENTRY,
      system: 'Desk',
    });
    expect(foundEntryOf({ ...ENTRY, holds: 'forum' })).toBeNull();
    expect(foundEntryOf({ ...ENTRY, name: ' ' })).toBeNull();
    expect(foundEntryOf({ ...ENTRY, title: '' })).toBeNull();
    expect(foundEntryOf([ENTRY])).toBeNull();
    // Only a true `unchecked` is kept.
    expect(foundEntryOf({ ...ENTRY, unchecked: true })).toEqual({ ...ENTRY, unchecked: true });
    expect(foundEntryOf({ ...ENTRY, unchecked: 'yes' })).toEqual(ENTRY);
  });

  it('keeps the other names of its game that are names, trimmed, each once, at most 200', () => {
    expect(
      foundEntryOf({
        ...ENTRY,
        otherNames: [' Lantern Quest II ', '', 'Lantern Quest II', 7, 'x'.repeat(201), 'Emberfall'],
      }),
    ).toEqual({ ...ENTRY, otherNames: ['Lantern Quest II', 'Emberfall'] });
    expect(foundEntryOf({ ...ENTRY, otherNames: [' '] })).toEqual(ENTRY);
    expect(foundEntryOf({ ...ENTRY, otherNames: 'Emberfall' })).toBeNull();
    const many = Array.from({ length: 250 }, (_, i) => `Lantern Quest ${i}`);
    expect(foundEntryOf({ ...ENTRY, otherNames: many })?.otherNames).toEqual(
      many.slice(0, MAX_FOUND_OTHER_NAMES),
    );
    // Other words longer than the limit make no entry; other names never count towards it.
    expect(foundEntryOf({ ...ENTRY, search: 'a'.repeat(MAX_FOUND_SEARCH_CHARS + 1) })).toBeNull();
  });

  it('lists each address and type once, at most as many as asked', () => {
    const list = [
      ENTRY,
      { ...ENTRY, name: 'Again' },
      { ...ENTRY, holds: 'wiki' },
      'nothing',
      { ...ENTRY, address: 'https://guides.example.org/b' },
    ];
    expect(foundEntriesOf(list).map((e) => `${e.holds} ${e.address}`)).toEqual([
      'guide https://guides.example.org/lantern-quest',
      'wiki https://guides.example.org/lantern-quest',
      'guide https://guides.example.org/b',
    ]);
    expect(foundEntriesOf(list, 1)).toHaveLength(1);
    expect(foundEntriesOf('no list')).toEqual([]);
  });
});

describe('an importer’s finders', () => {
  const finder = (extra: Record<string, unknown> = {}) => ({
    id: 'example-guides',
    site: ' Example Guides ',
    holds: ['guide', 'guide'],
    entries: [ENTRY],
    ...extra,
  });

  it('are none without finders, or when finders throws or gives no list', () => {
    expect(findersOf({})).toEqual([]);
    expect(
      findersOf({
        finders: () => {
          throw new Error('no');
        },
      }),
    ).toEqual([]);
    expect(findersOf({ finders: () => 'no' as unknown as SiteFinder[] })).toEqual([]);
  });

  it('keeps each finder with an id of its own, a site, what it holds and a way to answer', () => {
    const given = [
      finder(),
      finder({ site: 'Again' }),
      finder({ id: 'Bad Id' }),
      finder({ id: 'no-site', site: '' }),
      finder({ id: 'no-holds', holds: [] }),
      finder({ id: 'bad-holds', holds: ['forum'] }),
      finder({ id: 'no-way', entries: [] }),
      finder({
        id: 'list',
        entries: [],
        list: { ...page(), address: 'https://guides.example.org/all' },
      }),
      finder({ id: 'list-no-address', entries: [], list: page() }),
      finder({ id: 'search', entries: [], search: { ...page(), addressFor: () => null } }),
      finder({
        id: 'search-no-reader',
        entries: [],
        search: { matches: () => true, convert: () => null, addressFor: () => null },
      }),
      finder({ id: 'guess', entries: [], guess: () => [] }),
      finder({ id: 'long-notice', notice: 'x'.repeat(601) }),
    ];
    const found = findersOf({ finders: () => given as unknown as SiteFinder[] });
    expect(found.map((f) => f.id)).toEqual(['example-guides', 'list', 'search', 'guess']);
    expect(found[0]).toMatchObject({ site: 'Example Guides', holds: ['guide'], entries: [ENTRY] });
    expect(found[1]!.list?.address).toBe('https://guides.example.org/all');
    expect(found[1]!.entries).toBeUndefined();
  });

  it('keeps at most MAX_FINDERS', () => {
    const many = Array.from({ length: MAX_FINDERS + 5 }, (_, n) => finder({ id: `site-${n}` }));
    expect(findersOf({ finders: () => many as unknown as SiteFinder[] })).toHaveLength(MAX_FINDERS);
  });
});

describe('asking a finder for a name', () => {
  it('looks for the name trimmed, its spaces run together', () => {
    expect(findName('  Lantern \n Quest ')).toBe('Lantern Quest');
    expect(findName('x'.repeat(300))).toHaveLength(200);
  });

  it('checks the guesses, at most MAX_GUESSES, and gives none for an empty name or a guess that throws', () => {
    const guess = (name: string) =>
      Array.from({ length: 10 }, (_, n) => ({
        name,
        address: `https://guides.example.org/${n}`,
        holds: 'guide' as const,
      }));
    expect(guessesOf({ guess }, ' Lantern ')).toHaveLength(MAX_GUESSES);
    expect(guessesOf({ guess }, ' Lantern ')[0]!.name).toBe('Lantern');
    expect(guessesOf({ guess }, '   ')).toEqual([]);
    expect(guessesOf({}, 'Lantern')).toEqual([]);
    expect(
      guessesOf(
        {
          guess: () => {
            throw new Error('no');
          },
        },
        'Lantern',
      ),
    ).toEqual([]);
  });

  it('makes a search address only when it is a full https address the search recognises', () => {
    const search = {
      ...page(),
      addressFor: (name: string) =>
        `https://guides.example.org/search?q=${encodeURIComponent(name)}`,
    };
    expect(searchAddressOf({ search }, ' Lantern Quest ')).toBe(
      'https://guides.example.org/search?q=Lantern%20Quest',
    );
    expect(searchAddressOf({ search: { ...search, matches: () => false } }, 'Lantern')).toBeNull();
    expect(
      searchAddressOf({ search: { ...search, addressFor: () => '/search' } }, 'Lantern'),
    ).toBeNull();
    expect(
      searchAddressOf(
        {
          search: {
            ...search,
            addressFor: () => {
              throw new Error('no');
            },
          },
        },
        'Lantern',
      ),
    ).toBeNull();
    expect(searchAddressOf({ search }, ' ')).toBeNull();
  });

  it('follows a list for 1 page unless it asks for more, never above MAX_LIST_PAGES', () => {
    expect(listPagesOf({})).toBe(1);
    expect(listPagesOf({ maxPages: 0 })).toBe(1);
    expect(listPagesOf({ maxPages: 2.5 })).toBe(1);
    expect(listPagesOf({ maxPages: 5 })).toBe(5);
    expect(listPagesOf({ maxPages: 1000 })).toBe(MAX_LIST_PAGES);
  });
});

describe('what a list or search page gave', () => {
  const url = 'https://guides.example.org/all';

  it('is a failure, with its reason and whether to stop, when it says so or gives nothing usable', () => {
    expect(checkFoundPage(null, url)).toEqual({
      ok: false,
      message: 'The importer did not say what the page lists.',
    });
    expect(checkFoundPage({ ok: false, message: 'Refused.', stop: true }, url)).toEqual({
      ok: false,
      message: 'Refused.',
      stop: true,
    });
    expect(checkFoundPage({ ok: false, message: ' ' }, url)).toEqual({
      ok: false,
      message: 'The page could not be read.',
    });
  });

  it('keeps the entries that are entries, and a next page on the same host that is not this one', () => {
    expect(
      checkFoundPage(
        { ok: true, entries: [ENTRY, 'x'], next: 'https://guides.example.org/all?page=2' },
        url,
      ),
    ).toEqual({ ok: true, entries: [ENTRY], next: 'https://guides.example.org/all?page=2' });
    expect(checkFoundPage({ ok: true, entries: [], next: url }, url)).toEqual({
      ok: true,
      entries: [],
    });
    expect(
      checkFoundPage({ ok: true, entries: [], next: 'https://other.example.net/all?page=2' }, url),
    ).toEqual({ ok: true, entries: [] });
  });
});

describe('matching a typed name', () => {
  it('compares names without case, accents, punctuation and small words', () => {
    expect(nameKey('The Legend of Zelda: Breath of the Wild')).toBe('legend zelda breath wild');
    expect(nameKey('Pokémon Snap')).toBe('pokemon snap');
    expect(nameKey('Ratchet & Clank')).toBe('ratchet clank');
    expect(nameKey('Baldur’s Gate')).toBe('baldurs gate');
    expect(nameKey('The')).toBe('the');
  });

  it('scores the same name 3, a name that begins with the words 2, and one that holds them 1', () => {
    const entry = { name: 'Lantern Quest: Harbour Edge', search: 'lq' };
    expect(nameMatch({ name: 'The Lantern Quest' }, 'lantern quest')).toBe(3);
    expect(nameMatch(entry, 'Lantern Quest')).toBe(2);
    expect(nameMatch(entry, 'harbour')).toBe(1);
    expect(nameMatch(entry, 'lq')).toBe(1);
    expect(nameMatch({ name: 'Other', title: 'Lantern guide' }, 'lantern')).toBe(1);
    expect(nameMatch(entry, 'storm')).toBe(0);
    expect(nameMatch(entry, ' ')).toBe(0);
  });

  it('scores an other name of the game as its name: the same 3, one that begins with the words 2', () => {
    const saga = {
      name: 'The Lantern Saga',
      title: 'Saga Wiki',
      otherNames: ['Lantern Quest II: Emberfall', 'Emberfall', 'Lantern Tactics'],
    };
    expect(nameMatch(saga, 'emberfall')).toBe(3);
    expect(nameMatch(saga, 'Lantern Quest II: Emberfall')).toBe(3);
    expect(nameMatch(saga, 'Lantern Quest II')).toBe(2);
    expect(nameMatch(saga, 'lantern saga')).toBe(3);
    expect(nameMatch(saga, 'tactics')).toBe(1);
    expect(nameMatch(saga, 'Storm Coast')).toBe(0);
    expect(nameMatch(saga, 'Emberfall Remade')).toBe(0);
    // Found by an other name, it ranks with an entry named so, above one whose name only begins so.
    const entries = [{ name: 'Emberfall guide', title: 'x' }, { name: 'Emberfall' }, saga];
    expect(matchingEntries(entries, 'emberfall').map((e) => e.name)).toEqual([
      'Emberfall',
      'The Lantern Saga',
      'Emberfall guide',
    ]);
  });

  it('lists the entries that answer, the best first, the order given kept among equals', () => {
    const entries = [
      { name: 'Lantern Quest II' },
      { name: 'Storm Coast' },
      { name: 'Lantern Quest' },
      { name: 'Old Lantern Quest' },
      { name: 'Lantern Quest Remade' },
    ];
    expect(matchingEntries(entries, 'lantern quest').map((e) => e.name)).toEqual([
      'Lantern Quest',
      'Lantern Quest II',
      'Lantern Quest Remade',
      'Old Lantern Quest',
    ]);
  });
});
