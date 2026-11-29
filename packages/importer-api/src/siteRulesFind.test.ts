/**
 * The checker for the `find` section of a site rules file: how a game is
 * found by its name. Made-up sites only.
 */

import { describe, expect, it } from 'vitest';
import { checkSiteRules, problemText, siteRulesHosts, siteRulesJsonSchema } from './siteRules';
import { siteTrialOf } from './siteTrial';

const GUIDE = {
  type: 'guide',
  reader: 'rules',
  start: '/{game}/walkthrough',
  pages: { include: ['/{game}/*'] },
  contents: { from: 'menu', links: 'nav a' },
  order: { from: 'menu' },
  article: { content: 'main article' },
  reading: { ways: ['fetch', 'window', 'browse'], pause: 3 },
};

const SEARCH = {
  from: 'search',
  address: '/search?q={name}',
  holds: 'guide',
  links: 'ol.results a',
};

const NAME = {
  from: 'name',
  address: '/{name}/walkthrough',
  holds: 'guide',
  written: { lower: true, join: '-' },
};

const site = (find: unknown, parts: unknown[] = [GUIDE], game?: string) => ({
  format: 'atlas-site-rules',
  version: 1,
  site: {
    id: 'lantern-guides',
    name: 'Lantern Guides',
    ...(game ? { game } : {}),
    hosts: ['guides.example.org'],
  },
  parts,
  find,
});

const defaults = (find: unknown) => ({
  format: 'atlas-site-rules',
  version: 1,
  readerDefaults: { reader: 'example-engine', reading: { ways: ['fetch', 'browse'] } },
  find,
});

/** The problems of a file, by field, in the words the person reads. */
function problems(value: unknown): Record<string, string> {
  const result = checkSiteRules(value);
  if (result.ok) return {};
  return Object.fromEntries(result.problems.map((p) => [p.field, problemText(p)]));
}

describe('the find section of a site file', () => {
  it('takes a search, a list and an address made from the name', () => {
    const list = {
      from: 'list',
      address: 'https://guides.example.org/all',
      holds: 'guide',
      links: 'ul a',
      name: 'span',
      include: ['/*/walkthrough'],
      next: "a[rel='next']",
      pages: 4,
    };
    expect(problems(site({ ways: [SEARCH, list, NAME] }))).toEqual({});
    expect(
      problems(site({ name: 'Lantern', ways: [{ ...SEARCH, written: { join: '+' } }] })),
    ).toEqual({});
  });

  it('refuses a find in a file whose site.game names its game, which is found by that name', () => {
    const plain = { ...GUIDE, start: '/walkthrough', pages: { include: ['/*'] } };
    expect(problems(site({ ways: [NAME] }, [plain], 'Lantern Quest')).find).toMatch(
      /^find: is not needed: site\.game names the game/u,
    );
  });

  it('names the fields each form of a way needs, and those it does not take', () => {
    const found = problems(
      site({
        ways: [
          {
            from: 'name',
            address: '/{name}',
            holds: 'guide',
            links: 'a',
            include: ['/x'],
            append: 'walkthrough',
          },
          { from: 'search', address: '/search?q={name}', holds: 'guide', next: 'a.next' },
          {
            from: 'list',
            address: '/all',
            holds: 'guide',
            links: 'a',
            written: { join: '-' },
            next: 'a.n',
          },
          { from: 'list', address: '/all2', holds: 'guide', links: 'a', pages: 2 },
        ],
      }),
    );
    expect(found['find.ways[0].written']).toMatch(/is needed with "from": "name"/u);
    expect(found['find.ways[0].links']).toMatch(/is only for "from": "search" or "list"/u);
    expect(found['find.ways[0].include']).toMatch(/is only for/u);
    expect(found['find.ways[0].append']).toMatch(/is only for "from": "search" or "list"/u);
    expect(found['find.ways[1].links']).toMatch(/is needed with "from": "search"/u);
    expect(found['find.ways[1].next']).toMatch(/is only for "from": "list"/u);
    expect(found['find.ways[2].written']).toMatch(/is only for "from": "name" or "search"/u);
    expect(found['find.ways[2].pages']).toMatch(/is needed with next/u);
    expect(found['find.ways[3].from']).toMatch(/second "list"/u);
    expect(found['find.ways[3].pages']).toMatch(/is only with next/u);
  });

  it('takes a path to add to each link found, and refuses one that is no plain path', () => {
    const withAppend = (append: unknown) =>
      problems(site({ ways: [{ ...SEARCH, include: ['/*'], append }] }));
    expect(withAppend('walkthrough')).toEqual({});
    expect(withAppend('guide/start_here-1.html')).toEqual({});
    for (const wrong of [
      '/walkthrough',
      'walkthrough/',
      '../x',
      'a/./b',
      'a?b=1',
      'a#b',
      '{name}',
      'a b',
      '',
    ]) {
      expect(Object.keys(withAppend(wrong)), wrong).toEqual(['find.ways[0].append']);
    }
  });

  it('checks each address: {name} once, where it may stand, on the site’s hosts', () => {
    const at = (address: string, from = 'search') =>
      problems(site({ ways: [{ ...SEARCH, from, address }] }))['find.ways[0].address'];
    expect(at('/search')).toMatch(/must hold \{name\}/u);
    expect(at('/search?q={name}&n={name}')).toMatch(/more than once/u);
    expect(at('/search?q={game}')).toMatch(/only as \{name\}/u);
    expect(at('/all?q={name}', 'list')).toMatch(/without \{name\}/u);
    expect(at('https://{name}.example.org/')).toMatch(/otherwise in its path or query only/u);
    expect(at('https://other.example.net/search?q={name}')).toMatch(/not one of the hosts/u);
    expect(at('/search?q= {name}')).toMatch(/without spaces/u);
    expect(at('https://www.guides.example.org/search?q={name}')).toBeUndefined();
  });

  it('takes {name} as the first part of a host that site.hosts writes with {game}.', () => {
    const wiki = {
      type: 'wiki',
      reader: 'rules',
      start: '/',
      pages: { include: ['/*'] },
      contents: { from: 'menu', links: 'nav a' },
      article: { content: 'main article' },
      reading: { ways: ['window', 'browse'], pause: 5 },
    };
    const perGame = (way: unknown) => ({
      format: 'atlas-site-rules',
      version: 1,
      site: { id: 'lantern-wikis', name: 'Lantern Wikis', hosts: ['{game}.wikis.example.org'] },
      parts: [wiki],
      find: { ways: [way] },
    });
    const way = {
      from: 'name',
      address: 'https://{name}.wikis.example.org/',
      holds: 'wiki',
      written: { lower: true, join: '' },
    };
    expect(problems(perGame(way))).toEqual({});
    expect(
      problems(perGame({ ...way, address: 'https://{name}.other.example.org/' }))[
        'find.ways[0].address'
      ],
    ).toMatch(/only where site\.hosts names that host/u);
    expect(
      problems(perGame({ ...way, written: { lower: true, join: '_' } }))[
        'find.ways[0].written.join'
      ],
    ).toMatch(/must be "" or "-"/u);
    expect(
      problems(perGame({ ...way, from: 'search', links: 'ol a' }))['find.ways[0].address'],
    ).toMatch(/only in an address made from the name/u);
    expect(problems(perGame({ ...way, address: '/{name}' }))['find.ways[0].address']).toMatch(
      /found only by an address made from the name/u,
    );
  });

  it('needs a part of the type a way holds, which reads a page in a way a search can be read in', () => {
    expect(problems(site({ ways: [{ ...NAME, holds: 'map' }] }))['find.ways[0].holds']).toMatch(
      /no map part/u,
    );
    const browsed = { ...GUIDE, reading: { ways: ['browse'] } };
    expect(problems(site({ ways: [SEARCH] }, [browsed]))['find.ways[0].from']).toMatch(
      /neither "fetch" nor "window"/u,
    );
    // An address made from the name asks for nothing, so any part's reading will do.
    expect(problems(site({ ways: [NAME] }, [browsed]))).toEqual({});
  });

  it('refuses a pattern of include with a piece, a drop with a letter, and a word to leave out in capitals', () => {
    const found = problems(
      site({
        ways: [
          NAME,
          { ...NAME, written: { join: '-', drop: 'a:' } },
          { ...NAME, written: { join: '-', leaveOut: ['The'] } },
          { ...NAME, written: { join: '*' } },
        ],
      }),
    );
    // A pattern with a piece is a problem of the whole file, found once the forms are right.
    expect(
      problems(site({ ways: [{ ...SEARCH, include: ['/{game}/walkthrough'] }] }))[
        'find.ways[0].include[0]'
      ],
    ).toMatch(/without \{ or \}/u);
    expect(found['find.ways[1].written.drop']).toMatch(/only signs/u);
    expect(found['find.ways[2].written.leaveOut[0]']).toMatch(/lower case/u);
    expect(found['find.ways[3].written.join']).toMatch(/must be one of/u);
  });

  it('refuses a field the format does not name, and more than six ways', () => {
    expect(problems(site({ ways: [{ ...NAME, script: 'x' }] }))['find.ways[0].script']).toMatch(
      /not a field of this format/u,
    );
    expect(problems(site({ ways: Array.from({ length: 7 }, () => NAME) }))['find.ways']).toMatch(
      /at most 6 entries/u,
    );
    expect(problems(site({ ways: [] }))['find.ways']).toMatch(/at least 1 entry/u);
  });
});

describe('the find section of a reader’s defaults', () => {
  const hostName = {
    from: 'name',
    address: 'https://{name}.wikis.example.net/',
    holds: 'wiki',
    written: { lower: true, join: '' },
  };

  it('takes addresses made from the name, the name a whole first part of the host or in the path', () => {
    expect(problems(defaults({ name: 'Example Wikis', ways: [hostName] }))).toEqual({});
    expect(
      problems(
        defaults({
          name: 'Example Wikis',
          ways: [
            {
              ...hostName,
              address: 'https://wikis.example.net/wiki/{name}',
              written: { join: '_' },
            },
          ],
        }),
      ),
    ).toEqual({});
  });

  it('needs a name, full addresses, and only ways from the name', () => {
    const found = problems(
      defaults({
        ways: [
          { ...hostName, address: '/{name}' },
          { ...SEARCH, address: 'https://wikis.example.net/search?q={name}' },
          { ...hostName, address: 'https://x{name}.wikis.example.net/' },
          { ...hostName, written: { join: '_' } },
        ],
      }),
    );
    expect(found['find.name']).toMatch(/is needed in a reader’s defaults/u);
    expect(found['find.ways[0].address']).toMatch(/full https:\/\/ address/u);
    expect(found['find.ways[1].from']).toMatch(/must be "name" in a reader’s defaults/u);
    expect(found['find.ways[2].address']).toMatch(/whole first part/u);
    expect(found['find.ways[3].written.join']).toMatch(/must be "" or "-"/u);
  });

  it('names the fixed hosts of its addresses among the file’s hosts', () => {
    const result = checkSiteRules(
      defaults({
        name: 'Example Wikis',
        ways: [hostName, { ...hostName, address: 'https://www.wikis.example.net/w/{name}' }],
      }),
    );
    expect(result.ok && siteRulesHosts(result.rules)).toEqual(['wikis.example.net']);
  });
});

describe('the JSON Schema', () => {
  it('describes find in a site file and a reader’s defaults', () => {
    const shapes = (siteRulesJsonSchema() as { anyOf: { properties: Record<string, unknown> }[] })
      .anyOf;
    expect(shapes.filter((shape) => 'find' in shape.properties)).toHaveLength(2);
  });
});

describe('a trial of a saved search or list page', () => {
  it('keeps what the way found, in bounds', () => {
    const trial = siteTrialOf({
      part: 0,
      problems: [],
      finding: {
        way: 1,
        from: 'list',
        count: 1,
        entries: [
          {
            name: 'Lantern Quest',
            address: 'https://guides.example.org/lantern/walkthrough',
            holds: 'guide',
          },
          { name: 'Bad', address: 'http://guides.example.org/x', holds: 'guide' },
        ],
        next: 'https://guides.example.org/all?page=2',
        other: 3,
      },
    });
    expect(trial?.finding).toEqual({
      way: 1,
      from: 'list',
      count: 1,
      entries: [
        {
          name: 'Lantern Quest',
          address: 'https://guides.example.org/lantern/walkthrough',
          holds: 'guide',
        },
      ],
      next: 'https://guides.example.org/all?page=2',
      other: 3,
    });
    expect(
      siteTrialOf({ problems: [], finding: { way: 0, from: 'name' } })?.finding,
    ).toBeUndefined();
    expect(
      siteTrialOf({
        problems: [],
        finding: { way: 0, from: 'search', entries: [], next: 'https://x.example.org/' },
      })?.finding,
    ).toEqual({ way: 0, from: 'search', count: 0, entries: [], other: 0 });
  });
});
