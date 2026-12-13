import { describe, expect, it } from 'vitest';
import {
  MAX_OFFLINE_SITE_HOSTS,
  checkSiteRules,
  siteInfoOf,
  siteOfflineFor,
  siteOfflineOf,
  withWww,
  type AtlasImporter,
  type SiteRulesProblem,
} from './index';

const GUIDE = {
  type: 'guide',
  reader: 'rules',
  start: '/{game}',
  pages: { include: ['/{game}', '/{game}/guides/*'] },
  contents: { from: 'links' },
  order: { from: 'menu' },
  article: { content: '#guide-text', title: 'h1' },
  reading: { ways: ['window', 'browse'] },
};

/** A file of one guide part with `offline` as given, and `change` made to the part. */
function fileWith(offline: unknown, change?: (part: Record<string, unknown>) => void) {
  const part: Record<string, unknown> = { ...structuredClone(GUIDE), offline };
  change?.(part);
  return {
    format: 'atlas-site-rules',
    version: 1,
    // 1.1: a host may be written `*.` and a domain.
    minor: 1,
    site: { id: 'example-builds', name: 'Example Builds', hosts: ['builds.example.org'] },
    parts: [part],
  };
}

function problems(value: unknown): SiteRulesProblem[] {
  const result = checkSiteRules(value);
  return result.ok ? [] : result.problems;
}

const fields = (value: unknown) => problems(value).map((problem) => problem.field);

describe('the offline section of a wiki or guide part', () => {
  it('takes scripts, other hosts, tool pages and selectors to hide', () => {
    const file = fileWith({
      scripts: true,
      hosts: ['files.example.org', 'data.example.net'],
      tools: ['/{game}/planner', 'https://builds.example.org/{game}/database'],
      hide: ['#adblock-notice', "[class*='AdNotice']"],
    });
    expect(problems(file)).toEqual([]);
    expect(problems(fileWith({ scripts: true }))).toEqual([]);
  });

  it('needs scripts to be true', () => {
    expect(fields(fileWith({}))).toEqual(['parts[0].offline.scripts']);
    expect(fields(fileWith({ scripts: false }))).toEqual(['parts[0].offline.scripts']);
  });

  it('takes no field it does not name, such as a cookie or a header', () => {
    expect(fields(fileWith({ scripts: true, cookies: ['a=b'] }))).toEqual([
      'parts[0].offline.cookies',
    ]);
  });

  it('names each host in full or every host under a domain: no address, no host of site.hosts, each once', () => {
    expect(
      fields(fileWith({ scripts: true, hosts: ['*.example.org', '*.cdn.example.net'] })),
    ).toEqual([]);
    for (const wrong of [
      '*',
      '*.org',
      '*.co.uk',
      'img*.example.org',
      '*.*.example.org',
      '*example.org',
    ]) {
      expect(fields(fileWith({ scripts: true, hosts: [wrong] })), wrong).toEqual([
        'parts[0].offline.hosts[0]',
      ]);
    }
    expect(problems(fileWith({ scripts: true, hosts: ['*.co.uk'] }))[0]!.message).toMatch(
      /every site under co\.uk/u,
    );
    expect(fields(fileWith({ scripts: true, hosts: ['https://files.example.org/'] }))).toEqual([
      'parts[0].offline.hosts[0]',
    ]);
    expect(fields(fileWith({ scripts: true, hosts: ['builds.example.org'] }))).toEqual([
      'parts[0].offline.hosts[0]',
    ]);
    expect(
      fields(fileWith({ scripts: true, hosts: ['files.example.org', 'files.example.org'] })),
    ).toEqual(['parts[0].offline.hosts[1]']);
    expect(fields(fileWith({ scripts: true, hosts: [] }))).toEqual(['parts[0].offline.hosts']);
  });

  it('opens tool pages on the site only, with the pieces of the start, without *', () => {
    expect(
      fields(fileWith({ scripts: true, tools: ['https://other.example.net/planner'] })),
    ).toEqual(['parts[0].offline.tools[0]']);
    expect(fields(fileWith({ scripts: true, tools: ['/{game}/builds/*'] }))).toEqual([
      'parts[0].offline.tools[0]',
    ]);
    const guide = problems(fileWith({ scripts: true, tools: ['/{guide}/planner'] }));
    expect(guide.map((p) => p.field)).toEqual(['parts[0].offline.tools[0]']);
    expect(guide[0]!.message).toMatch(/\{guide\}/u);
    expect(fields(fileWith({ scripts: true, tools: ['planner'] }))).toEqual([
      'parts[0].offline.tools[0]',
    ]);
  });

  it('hides elements by one selector each', () => {
    expect(fields(fileWith({ scripts: true, hide: ['a { color: red }'] }))).toEqual([
      'parts[0].offline.hide[0]',
    ]);
  });

  it('is for a part read in the window or as the person browses', () => {
    const fetched = fileWith({ scripts: true }, (part) => {
      part.reading = { ways: ['fetch'] };
    });
    expect(fields(fetched)).toEqual(['parts[0].offline']);
  });

  it('keeps every page of the game when everyPage says so, a field of version 1.2', () => {
    const every = fileWith({ scripts: true, everyPage: true });
    // A file of 1.1 that uses it says it needs 1.2, in one problem.
    expect(problems(every)).toEqual([
      {
        field: 'parts[0].offline.everyPage',
        message:
          'is a field of version 1.2 of the format: the file says so with "minor": 2 (keep every page)',
      },
    ]);
    expect(problems({ ...every, minor: 2 })).toEqual([]);
    expect(problems({ ...fileWith({ scripts: true, everyPage: false }), minor: 2 })).toEqual([]);
    expect(fields({ ...fileWith({ scripts: true, everyPage: 'yes' }), minor: 2 })).toEqual([
      'parts[0].offline.everyPage',
    ]);
  });

  it('takes the words of a page not found, a field of version 1.2', () => {
    const words = fileWith({ scripts: true }, (part) => {
      part.article = { content: '#guide-text', missingWords: ['Page not found'] };
    });
    expect(fields(words)).toEqual(['parts[0].article.missingWords']);
    expect(problems({ ...words, minor: 2 })).toEqual([]);
    const many = fileWith({ scripts: true }, (part) => {
      part.article = {
        content: '#guide-text',
        missingWords: Array.from({ length: 11 }, (_, n) => `Not here ${n}`),
      };
    });
    expect(fields({ ...many, minor: 2 })).toEqual(['parts[0].article.missingWords']);
  });

  it('is only for a wiki or guide part', () => {
    const file = {
      format: 'atlas-site-rules',
      version: 1,
      site: {
        id: 'example-maps',
        name: 'Example Maps',
        game: 'Example',
        hosts: ['maps.example.org'],
      },
      parts: [{ type: 'map', reader: 'example-engine', start: '/', offline: { scripts: true } }],
    };
    expect(fields(file)).toEqual(['parts[0].offline']);
  });
});

describe('the offline copy for one address', () => {
  const rules = {
    scripts: true as const,
    hosts: ['files.example.org'],
    tools: ['/{game}/planner', '/{game}/database'],
    hide: ['#adblock-notice'],
  };

  it('has the host of the address first, the tool pages in full and the selectors', () => {
    expect(
      siteOfflineFor(rules, ['builds.example.org'], 'https://builds.example.org/lq/guides/a', {
        game: 'lq',
      }),
    ).toEqual({
      // Each host also with www., as a host of a file includes it: a build embedded from
      // www.builds.example.org is kept and answered too.
      hosts: [
        'builds.example.org',
        'files.example.org',
        'www.builds.example.org',
        'www.files.example.org',
      ],
      tools: ['https://builds.example.org/lq/planner', 'https://builds.example.org/lq/database'],
      hide: ['#adblock-notice'],
    });
  });

  it('keeps each host with and without www., those written first, up to the most', () => {
    expect(withWww(['www.builds.example.org', 'Files.example.org', 'files.example.org'])).toEqual([
      'www.builds.example.org',
      'files.example.org',
      'builds.example.org',
      'www.files.example.org',
    ]);
    const many = Array.from({ length: 30 }, (_, n) => `h${n}.example.org`);
    const kept = withWww(many);
    expect(kept).toHaveLength(MAX_OFFLINE_SITE_HOSTS);
    expect(kept.slice(0, 30)).toEqual(many);
  });

  it('keeps every host under a domain named with *. as it is, without www.', () => {
    expect(
      siteOfflineFor(
        { scripts: true, hosts: ['*.files.example.org'] },
        ['builds.example.org'],
        'https://builds.example.org/lq',
        { game: 'lq' },
      )?.hosts,
    ).toEqual(['builds.example.org', '*.files.example.org', 'www.builds.example.org']);
    expect(siteOfflineOf({ hosts: ['builds.example.org', '*.example.net'] })?.hosts).toEqual([
      'builds.example.org',
      '*.example.net',
    ]);
    expect(siteOfflineOf({ hosts: ['builds.example.org', '*.net'] })).toBe(null);
  });

  it('leaves out a tool page whose pieces the address does not fill', () => {
    expect(
      siteOfflineFor(rules, ['builds.example.org'], 'https://builds.example.org/', {})?.tools,
    ).toEqual([]);
  });

  it('is nothing for an address that is not https', () => {
    expect(siteOfflineFor(rules, ['builds.example.org'], 'http://builds.example.org/', {})).toBe(
      null,
    );
  });

  it('is checked when an importer gives it', () => {
    expect(siteOfflineOf({ hosts: ['*'], tools: [], hide: [] })).toBe(null);
    expect(siteOfflineOf({ hosts: [] })).toBe(null);
    expect(
      siteOfflineOf({
        hosts: ['builds.example.org'],
        tools: [
          'https://other.example.net/x',
          'http://builds.example.org/x',
          'https://builds.example.org/x#a',
        ],
        hide: ['a{}', '@import x', '</style>', '#ok > p'],
      }),
    ).toEqual({
      hosts: ['builds.example.org'],
      tools: ['https://builds.example.org/x'],
      hide: ['#ok > p'],
    });
    const importer = {
      id: 'example',
      title: 'Example',
      pageReader: '() => null',
      siteInfo: () => ({
        key: 'builds.example.org',
        ways: ['window'],
        offline: { hosts: ['builds.example.org'], tools: [], hide: [] },
      }),
    } as unknown as AtlasImporter;
    expect(siteInfoOf(importer, 'https://builds.example.org/lq').offline).toEqual({
      hosts: ['builds.example.org'],
      tools: [],
      hide: [],
    });
  });
});
