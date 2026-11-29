import { describe, expect, it } from 'vitest';
import {
  FOUND_LINKS_READER,
  findAddressFor,
  findReadingWay,
  fixedFoundEntries,
  foundLinksOf,
  foundLinksReader,
  foundLinksSpec,
  guessedEntries,
  isListAddress,
  isSearchAddress,
  readFoundLinks,
  writtenName,
  type FoundLinks,
} from './findRules';
import { MAX_FOUND_NAME_CHARS, MAX_FOUND_OTHER_NAMES, nameMatch } from './finding';
import {
  MAX_SITE_OTHER_NAMES,
  MAX_SITE_OTHER_NAME_CHARS,
  checkSiteRules,
  type FindWay,
  type SiteFile,
} from './siteRules';

const HOSTS = ['guides.example.org'];

/** Runs a reader of no arguments in a made-up window, as the app's window would. */
function run(reader: string, window: Record<string, unknown>): unknown {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const read = new Function('window', `return (${reader})();`) as (w: unknown) => unknown;
  return read(window);
}

const SEARCH: FindWay = {
  from: 'search',
  address: '/search?q={name}',
  holds: 'guide',
  links: 'ol.results a',
  name: '.title',
  include: ['/*/walkthrough'],
};

const LIST: FindWay = {
  from: 'list',
  address: '/all-guides',
  holds: 'guide',
  links: 'ul.guide-list a',
  next: "a[rel='next']",
  pages: 3,
};

describe('a name written as an address holds it', () => {
  it('is the whole name as typed, written for an address, without written', () => {
    expect(writtenName('  Lantern  Quest ')).toBe('Lantern%20Quest');
    expect(writtenName('Harbour & Coast')).toBe('Harbour%20%26%20Coast');
    expect(writtenName(' !! ')).toBeNull();
  });

  it('takes accents off, drops the signs named, cuts into words, and joins them', () => {
    const written = { lower: true, join: '-' as const, drop: "'’" };
    expect(writtenName('Lantern Quest: Harbour’s Édge', written)).toBe(
      'lantern-quest-harbours-edge',
    );
    expect(writtenName('Lantern Quest: Harbour’s Edge', { join: '' as const })).toBe(
      'LanternQuestHarboursEdge',
    );
    expect(writtenName('Lantern Quest', { join: '%20' as const })).toBe('Lantern%20Quest');
    expect(writtenName('Lantern Quest', { join: '+' as const, lower: true })).toBe('lantern+quest');
  });

  it('leaves out the words named, unless none would be left', () => {
    const written = { lower: true, join: '' as const, leaveOut: ['the'] };
    expect(writtenName('The Lantern of the Coast', written)).toBe('lanternofcoast');
    expect(writtenName('The', written)).toBe('the');
  });

  it('writes a letter of no Latin alphabet as an address writes it', () => {
    expect(writtenName('灯台 Quest', { join: '-' as const })).toBe('%E7%81%AF%E5%8F%B0-Quest');
  });
});

describe('an address made from a name', () => {
  it('is a full https address, a path read on the site’s first host', () => {
    expect(
      findAddressFor(
        '/{name}/walkthrough',
        'Lantern Quest',
        { lower: true, join: '-' },
        'guides.example.org',
      ),
    ).toBe('https://guides.example.org/lantern-quest/walkthrough');
    expect(findAddressFor('/all-guides', 'whatever', undefined, 'guides.example.org')).toBe(
      'https://guides.example.org/all-guides',
    );
  });

  it('makes a host only of a name that can be one', () => {
    const written = { lower: true, join: '' as const };
    expect(findAddressFor('https://{name}.wikis.example.net/', 'Lantern Quest', written, 'x')).toBe(
      'https://lanternquest.wikis.example.net/',
    );
    expect(findAddressFor('https://{name}.wikis.example.net/', 'Pokémon Snap', written, 'x')).toBe(
      'https://pokemonsnap.wikis.example.net/',
    );
    expect(findAddressFor('https://{name}.wikis.example.net/', '灯台', written, 'x')).toBeNull();
    expect(findAddressFor('https://{name}.wikis.example.net/', '!!', written, 'x')).toBeNull();
  });

  it('makes guesses only of the ways from the name, as the importer keeps them', () => {
    const find = {
      ways: [
        SEARCH,
        {
          from: 'name' as const,
          address: '/{name}/walkthrough',
          holds: 'guide' as const,
          written: { lower: true, join: '-' as const },
        },
        {
          from: 'name' as const,
          address: '/wiki/{name}',
          holds: 'wiki' as const,
          written: { join: '_' as const },
        },
      ],
    };
    expect(guessedEntries(find, ' Lantern Quest ', 'guides.example.org')).toEqual([
      {
        name: 'Lantern Quest',
        address: 'https://guides.example.org/lantern-quest/walkthrough',
        holds: 'guide',
      },
      {
        name: 'Lantern Quest',
        address: 'https://guides.example.org/wiki/Lantern_Quest',
        holds: 'wiki',
      },
    ]);
    expect(
      guessedEntries(find, 'Lantern Quest', 'guides.example.org', (_, way) => way.holds === 'wiki'),
    ).toHaveLength(1);
    expect(guessedEntries(find, ' ', 'guides.example.org')).toEqual([]);
    expect(guessedEntries(undefined, 'Lantern', 'guides.example.org')).toEqual([]);
  });
});

describe('the addresses of a search and a list', () => {
  it('knows a search address with any name, on any of the site’s hosts for a path', () => {
    const hosts = ['guides.example.org', 'old.example.org'];
    expect(
      isSearchAddress(SEARCH.address, 'https://guides.example.org/search?q=lantern%20quest', hosts),
    ).toBe(true);
    expect(
      isSearchAddress(SEARCH.address, 'https://www.old.example.org/search?q=x#top', hosts),
    ).toBe(true);
    expect(isSearchAddress(SEARCH.address, 'https://guides.example.org/search?q=', hosts)).toBe(
      false,
    );
    expect(
      isSearchAddress(SEARCH.address, 'https://guides.example.org/search?q=a&page=2', hosts),
    ).toBe(false);
    expect(isSearchAddress(SEARCH.address, 'https://other.example.net/search?q=x', hosts)).toBe(
      false,
    );
    expect(
      isSearchAddress(
        'https://old.example.org/find/{name}',
        'https://guides.example.org/find/x',
        hosts,
      ),
    ).toBe(false);
    expect(
      isSearchAddress(
        'https://old.example.org/find/{name}',
        'https://old.example.org/find/x',
        hosts,
      ),
    ).toBe(true);
    expect(isSearchAddress(SEARCH.address, 'not an address', hosts)).toBe(false);
  });

  it('knows a list by its first page, and any page of the site for a list that follows its next page', () => {
    const one: FindWay = { ...LIST, next: undefined, pages: undefined };
    expect(isListAddress(one, 'https://guides.example.org/all-guides', HOSTS)).toBe(true);
    expect(isListAddress(one, 'https://guides.example.org/all-guides?page=2', HOSTS)).toBe(false);
    expect(isListAddress(LIST, 'https://guides.example.org/all-guides?page=2', HOSTS)).toBe(true);
    expect(isListAddress(LIST, 'https://other.example.net/all-guides', HOSTS)).toBe(false);
  });
});

describe('the reader of a search or list page', () => {
  it('is given the way’s selectors only, with < and > written so that the page cannot end the script', () => {
    expect(foundLinksSpec(SEARCH)).toEqual({ links: 'ol.results a', name: '.title' });
    expect(foundLinksSpec(LIST)).toEqual({ links: 'ul.guide-list a', next: "a[rel='next']" });
    expect(foundLinksSpec({ ...SEARCH, from: 'name' })).toBeNull();
    expect(foundLinksSpec({ ...SEARCH, links: 'a:hover' })).toBeNull();
    const reader = foundLinksReader({ ...SEARCH, links: 'ol > a' })!;
    expect(reader).toContain(FOUND_LINKS_READER);
    expect(reader).toContain('ol \\u003e a');
    expect(foundLinksReader({ ...SEARCH, links: undefined })).toBeNull();
  });

  it('hands over the links, their words and the next page, and waits while the page loads', () => {
    const reader = foundLinksReader(LIST)!;
    const link = (href: string | undefined, words: string, title?: string) => ({
      href,
      textContent: words,
      querySelector: () => (title === undefined ? null : { textContent: title }),
    });
    const links = [
      link('https://guides.example.org/lantern/walkthrough', '  Lantern \n Quest '),
      link(undefined, 'Not a link'),
    ];
    const page = (readyState: string, now: number, found: unknown[] = links) => ({
      performance: { now: () => now },
      document: {
        readyState,
        querySelectorAll: (selector: string) => (selector === 'ul.guide-list a' ? found : []),
        querySelector: (selector: string) =>
          selector === "a[rel='next']"
            ? { href: 'https://guides.example.org/all-guides?page=2' }
            : null,
      },
    });
    expect(run(reader, page('loading', 20_000))).toBeNull();
    expect(run(reader, page('complete', 100))).toEqual({
      atlasFoundLinks: 1,
      links: [{ href: 'https://guides.example.org/lantern/walkthrough', words: 'Lantern Quest' }],
      next: 'https://guides.example.org/all-guides?page=2',
    });
    expect(run(reader, page('complete', 100, []))).toBeNull();
    expect(run(reader, page('complete', 20_000, []))).toEqual({
      atlasFoundLinks: 1,
      links: [],
      next: 'https://guides.example.org/all-guides?page=2',
    });
    const named = foundLinksReader(SEARCH)!;
    const titled = {
      performance: { now: () => 20_000 },
      document: {
        readyState: 'complete',
        querySelectorAll: () => [
          link('https://guides.example.org/a/walkthrough', 'A walkthrough', 'A'),
        ],
        querySelector: () => null,
      },
    };
    expect(run(named, titled)).toEqual({
      atlasFoundLinks: 1,
      links: [{ href: 'https://guides.example.org/a/walkthrough', words: 'A' }],
      next: null,
    });
  });

  it('checks what was handed over', () => {
    expect(foundLinksOf(null)).toBeNull();
    expect(foundLinksOf({ atlasFoundLinks: 2, links: [] })).toBeNull();
    expect(
      foundLinksOf({
        atlasFoundLinks: 1,
        links: [{ href: 'https://a.example.org/', words: '  A \n B ' }, { href: '' }, 'x'],
        next: 5,
      }),
    ).toEqual({
      atlasFoundLinks: 1,
      links: [{ href: 'https://a.example.org/', words: 'A B' }],
      next: null,
    });
  });
});

describe('turning links into entries', () => {
  const url = 'https://guides.example.org/search?q=lantern';
  const given: FoundLinks = {
    atlasFoundLinks: 1,
    links: [
      { href: '/lantern-quest/walkthrough#top', words: 'Lantern Quest' },
      { href: 'https://www.guides.example.org/lantern-quest/walkthrough', words: 'Again' },
      { href: '/forum/lantern', words: 'Talk' },
      { href: 'https://other.example.net/storm/walkthrough', words: 'Storm' },
      { href: '/storm-coast/walkthrough', words: '' },
      { href: '/harbour/walkthrough', words: 'Harbour' },
    ],
    next: null,
  };

  it('keeps each link on the site’s hosts whose path fits include, once, without its fragment', () => {
    const read = readFoundLinks(SEARCH, given, HOSTS, url);
    expect(read.entries).toEqual([
      {
        name: 'Lantern Quest',
        address: 'https://guides.example.org/lantern-quest/walkthrough',
        holds: 'guide',
      },
      {
        name: 'Again',
        address: 'https://www.guides.example.org/lantern-quest/walkthrough',
        holds: 'guide',
      },
      {
        name: 'Harbour',
        address: 'https://guides.example.org/harbour/walkthrough',
        holds: 'guide',
      },
    ]);
    expect(read.other).toBe(3);
    expect(read.next).toBeUndefined();
  });

  it('leaves out what the importer does not read', () => {
    const read = readFoundLinks(
      SEARCH,
      given,
      HOSTS,
      url,
      (address) => !address.includes('harbour'),
    );
    expect(read.entries.map((entry) => entry.name)).toEqual(['Lantern Quest', 'Again']);
  });

  it('adds the path of append to each kept link, without its query, and says the entry is not checked', () => {
    const games: FoundLinks = {
      atlasFoundLinks: 1,
      links: [
        { href: '/lantern-quest/?from=search#top', words: 'Lantern Quest' },
        { href: '/lantern-quest', words: 'Lantern Quest (another system)' },
        { href: '/forum/lantern/', words: 'Talk' },
        { href: '/harbour/', words: 'Harbour' },
      ],
      next: null,
    };
    const way = { ...SEARCH, include: ['/*'], append: 'walkthrough' };
    const read = readFoundLinks(
      way,
      games,
      HOSTS,
      url,
      (address) => address.endsWith('/walkthrough') && !address.includes('harbour'),
    );
    expect(read.entries).toEqual([
      {
        name: 'Lantern Quest',
        address: 'https://guides.example.org/lantern-quest/walkthrough',
        holds: 'guide',
        unchecked: true,
      },
    ]);
    // The forum's link fits no pattern of include, and the importer does not read Harbour's.
    expect(read.other).toBe(2);
    // Without append the same links are the game's own pages, as the page has them.
    expect(readFoundLinks({ ...SEARCH, include: ['/*'] }, games, HOSTS, url).entries[0]).toEqual({
      name: 'Lantern Quest',
      address: 'https://guides.example.org/lantern-quest/?from=search',
      holds: 'guide',
    });
  });

  it('follows a list’s next page on the site’s hosts, never this page again', () => {
    const page = 'https://guides.example.org/all-guides';
    const at = (next: string) => readFoundLinks(LIST, { ...given, next }, HOSTS, page).next;
    expect(at('/all-guides?page=2')).toBe('https://guides.example.org/all-guides?page=2');
    expect(at('/all-guides#top')).toBeUndefined();
    expect(at('https://other.example.net/all-guides?page=2')).toBeUndefined();
    expect(readFoundLinks(SEARCH, { ...given, next: '/x' }, HOSTS, page).next).toBeUndefined();
  });
});

describe('a file whose site.game names its game', () => {
  const file = (): SiteFile => {
    const checked = checkSiteRules({
      format: 'atlas-site-rules',
      version: 1,
      site: {
        id: 'lantern-wiki',
        name: 'Lantern Wiki',
        game: 'Lantern Quest',
        hosts: ['wiki.example.org'],
      },
      parts: [
        { type: 'wiki', reader: 'example-engine' },
        { type: 'guide', reader: 'example-engine', start: '/guide', name: 'Lantern Guide' },
        { type: 'wiki', reader: 'example-engine', start: '/' },
      ],
    });
    if (!checked.ok || !('site' in checked.rules)) throw new Error(JSON.stringify(checked));
    return checked.rules;
  };

  it('is found at the start of each part, by its game, of the part’s type, each once', () => {
    expect(fixedFoundEntries(file())).toEqual([
      {
        name: 'Lantern Quest',
        address: 'https://wiki.example.org/',
        holds: 'wiki',
        title: 'Lantern Wiki',
      },
      {
        name: 'Lantern Quest',
        address: 'https://wiki.example.org/guide',
        holds: 'guide',
        title: 'Lantern Guide',
      },
    ]);
    expect(fixedFoundEntries(file(), (index) => index === 1)).toHaveLength(1);
  });

  it('is found by the file’s other names of the game too, still named by the game', () => {
    const named = file();
    const saga = {
      ...named,
      site: { ...named.site, otherNames: ['Lantern Quest II', 'Emberfall'] },
    };
    const entries = fixedFoundEntries(saga);
    expect(entries.map((entry) => [entry.name, entry.otherNames])).toEqual([
      ['Lantern Quest', ['Lantern Quest II', 'Emberfall']],
      ['Lantern Quest', ['Lantern Quest II', 'Emberfall']],
    ]);
    expect(entries.map((entry) => nameMatch(entry, 'Emberfall'))).toEqual([3, 3]);
    expect(entries.map((entry) => nameMatch(entry, 'Storm Coast'))).toEqual([0, 0]);
  });

  it('keeps every entry with the longest list of other names the format takes', () => {
    const named = file();
    const otherNames = Array.from({ length: MAX_SITE_OTHER_NAMES }, (_, i) =>
      `Lantern Quest ${i} ${'x'.repeat(MAX_SITE_OTHER_NAME_CHARS)}`.slice(
        0,
        MAX_SITE_OTHER_NAME_CHARS,
      ),
    );
    const checked = checkSiteRules({ ...named, site: { ...named.site, otherNames } });
    if (!checked.ok || !('site' in checked.rules)) throw new Error(JSON.stringify(checked));
    const entries = fixedFoundEntries(checked.rules);
    expect(entries).toHaveLength(2);
    expect(entries[0]!.otherNames).toEqual(otherNames);
    expect(entries[0]!.search).toBeUndefined();
    expect(MAX_SITE_OTHER_NAMES).toBeLessThanOrEqual(MAX_FOUND_OTHER_NAMES);
    expect(MAX_SITE_OTHER_NAME_CHARS).toBeLessThanOrEqual(MAX_FOUND_NAME_CHARS);
    expect(nameMatch(entries[0]!, otherNames[199]!)).toBe(3);
  });

  it('gives nothing when the file names no game', () => {
    const named = file();
    expect(fixedFoundEntries({ ...named, site: { ...named.site, game: undefined } })).toEqual([]);
  });
});

describe('the way a search or list page is read', () => {
  it('is the first of the part’s ways that reads a page', () => {
    expect(findReadingWay(['browse', 'window', 'fetch'])).toBe('window');
    expect(findReadingWay(['fetch', 'window'])).toBe('fetch');
    expect(findReadingWay(['browse'])).toBeNull();
  });
});
