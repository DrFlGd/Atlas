import { pageKey } from '@atlas/importer-api';
import { describe, expect, it } from 'vitest';
import {
  FOLLOW_CHOICES,
  followsFrom,
  followsMenuFrom,
  isFollowLinks,
  pagesToFollow,
  type FollowLinks,
} from './followLinks';
import {
  ImportRun,
  foundByLinks,
  foundText,
  runSummary,
  type PageOutcome,
  type RunState,
} from './importRun';

/**
 * Following the links of a made-up wiki's pages during a go: which pages
 * are added, how far, and that the go keeps its rules.
 */

const SITE = 'https://wiki.example.org';
const at = (slug: string) => `${SITE}/wiki/${slug}`;
const wiki = {
  matches: (url: string) => url.startsWith(`${SITE}/wiki/`) && !url.endsWith('/Contents'),
  refuses: (url: string) => (url.includes('Forbidden') ? 'That page is not read.' : null),
};
const keys = (...slugs: string[]) => new Set(slugs.map((slug) => pageKey(at(slug))));

const follow = (options: Partial<Parameters<typeof pagesToFollow>[0]> = {}) =>
  pagesToFollow({
    follow: 'linked',
    depth: 0,
    links: [],
    importer: wiki,
    inGo: new Set(),
    read: new Set(),
    leftOut: new Set(),
    ...options,
  });

describe('the choice', () => {
  it('has three options, the middle one first chosen, each with a sentence', () => {
    expect(FOLLOW_CHOICES.map((choice) => choice.label)).toEqual([
      'Only the pages ticked',
      'And the pages they link to',
      'And every page those lead to',
    ]);
    for (const choice of FOLLOW_CHOICES) expect(choice.sentence).toMatch(/^[A-Z].+\.$/u);
    expect(isFollowLinks('linked')).toBe(true);
    expect(isFollowLinks('deep')).toBe(false);
    expect(isFollowLinks(undefined)).toBe(false);
  });

  it('follows the links of the pages ticked, or of every page, or none', () => {
    expect([0, 1, 2].map((depth) => followsFrom('ticked', depth))).toEqual([false, false, false]);
    expect([0, 1, 2].map((depth) => followsFrom('linked', depth))).toEqual([true, false, false]);
    expect([0, 1, 2].map((depth) => followsFrom('all', depth))).toEqual([true, true, true]);
  });
});

describe('the pages a go adds', () => {
  it('adds pages of the same importer, each once, in the order linked', () => {
    const { add } = follow({
      links: [
        at('Bells'),
        `${at('Bells')}/`,
        'https://elsewhere.example.com/wiki/Gates',
        at('Contents'),
        at('Forbidden_room'),
        at('Gates'),
      ],
    });
    expect(add).toEqual([at('Bells'), at('Gates')]);
  });

  it('never adds a page left out, read before or in the go already', () => {
    const { add } = follow({
      links: [at('Left'), at('Read'), at('Failed'), at('Next'), at('New')],
      leftOut: keys('Left'),
      read: keys('Read'),
      // A page that could not be read in this go is still one of its pages.
      inGo: keys('Failed', 'Next'),
    });
    expect(add).toEqual([at('New')]);
  });

  it('never adds a page read before under another spelling of its address', () => {
    const { add } = follow({
      links: [at('Bang%21'), at("Miller's_Cart"), at('Half_Mole_%ce%b4'), at('New')],
      read: keys('Bang!', 'Miller%27s_Cart', 'Half_Mole_δ'),
    });
    expect(add).toEqual([at('New')]);
  });

  it('adds every page found: a go has no page limit', () => {
    const many = Array.from({ length: 5000 }, (_, i) => at(`Page_${i}`));
    expect(
      follow({ links: many, inGo: keys(...Array.from({ length: 3000 }, (_, i) => `Other_${i}`)) })
        .add,
    ).toEqual(many);
  });

  it('adds nothing beyond the depth the choice allows', () => {
    expect(follow({ follow: 'ticked', links: [at('A')] }).add).toEqual([]);
    expect(follow({ follow: 'linked', depth: 1, links: [at('A')] }).add).toEqual([]);
    expect(follow({ follow: 'all', depth: 5, links: [at('A')] }).add).toEqual([at('A')]);
  });
});

/**
 * A made-up wiki: each page's links. Harbour leads to Boats, and Boats to
 * Oars, which no contents list; Dock is left out and Welcome was read.
 */
const LINKS: Record<string, string[]> = {
  Harbour: ['Boats', 'Welcome', 'Dock'],
  Boats: ['Oars', 'Harbour', 'Sails'],
  Oars: ['Boats', 'Paint'],
  Sails: [],
  Paint: ['Oars'],
  Lanterns: ['Wicks', 'Oil'],
  Wicks: [],
  Oil: [],
};

/**
 * The pages of the wiki's own menu each page names besides its text (as a
 * page's script holds the menu): Boats names Lanterns and Wicks, and
 * Lanterns names Wicks again.
 */
const MENU: Record<string, string[]> = {
  Boats: ['Lanterns', 'Wicks'],
  Lanterns: ['Wicks'],
};

/** A go over `ticked`, following links as `mode` says, the way `importing.ts` does. */
async function go(
  mode: FollowLinks,
  ticked: string[],
  {
    outcome,
    onPage,
    withMenu = false,
  }: {
    outcome?: (slug: string) => PageOutcome | null;
    onPage?: (slug: string, run: ImportRun) => void;
    /** The pages name the pages of the site's menu ({@link MENU}). */
    withMenu?: boolean;
  } = {},
): Promise<{ read: string[]; final: RunState }> {
  const read: string[] = [];
  const depths = ticked.map(() => 0);
  const inGo = keys(...ticked);
  const run: ImportRun = new ImportRun(
    ticked.map(at),
    0,
    {
      sleep: () => Promise.resolve(),
      onChange: () => undefined,
      importPage(index, url) {
        const slug = url.split('/').pop()!;
        read.push(slug);
        onPage?.(slug, run);
        const given = outcome?.(slug);
        if (given) return Promise.resolve(given);
        const depth = depths[index]!;
        const menu = withMenu ? (MENU[slug] ?? []).map(at) : [];
        const asked = { importer: wiki, inGo, read: keys('Welcome'), leftOut: keys('Dock') };
        const links = pagesToFollow({
          ...asked,
          follow: mode,
          depth,
          links: [...(LINKS[slug] ?? []).map(at), ...menu],
        }).add;
        const byMenu =
          followsMenuFrom(mode, depth) && !followsFrom(mode, depth)
            ? pagesToFollow({ ...asked, follow: mode, depth: 0, links: menu }).add
            : [];
        const add = [...links, ...byMenu];
        if (!run.state.stopRequested) {
          for (const found of add) {
            depths.push(byMenu.includes(found) ? 1 : depth + 1);
            inGo.add(pageKey(found));
          }
          run.add(add.map((found) => ({ url: found, foundOn: url })));
        }
        return Promise.resolve<PageOutcome>({
          kind: 'added',
          game: 'Example wiki',
          map: slug,
          packId: 'example-wiki',
          refreshed: false,
          guide: true,
        });
      },
    },
    0,
  );
  return { read, final: await run.run() };
}

describe('a go that follows links', () => {
  it('reads only the pages ticked', async () => {
    const { read, final } = await go('ticked', ['Harbour']);
    expect(read).toEqual(['Harbour']);
    expect(foundText(final)).toBeNull();
  });

  it('reads the pages the ticked pages link to, and not further', async () => {
    const { read, final } = await go('linked', ['Harbour']);
    expect(read).toEqual(['Harbour', 'Boats']);
    expect(final.pages.map((page) => page.foundOn ?? null)).toEqual([null, at('Harbour')]);
    expect(final.status).toBe('finished');
    expect(foundText(final)).toBe('1 found by links');
    expect(runSummary(final)).toBe('2 pages added');
  });

  it('reads the pages of the site’s menu a page names, at any step, unless only the ticked', async () => {
    // Boats, one step away, names Lanterns and Wicks in the site's menu: read, though its own
    // links (Oars, Sails) are not. Lanterns' links (Oil) are not followed either.
    const withMenu = { withMenu: true };
    const { read } = await go('linked', ['Harbour'], withMenu);
    expect(read).toEqual(['Harbour', 'Boats', 'Lanterns', 'Wicks']);
    expect((await go('ticked', ['Harbour'], withMenu)).read).toEqual(['Harbour']);
    // Ticked, Boats' menu pages are links like any other.
    expect((await go('linked', ['Boats'], withMenu)).read).toEqual([
      'Boats',
      'Oars',
      'Harbour',
      'Sails',
      'Lanterns',
      'Wicks',
    ]);
    expect(followsMenuFrom('linked', 0)).toBe(false);
    expect(followsMenuFrom('linked', 2)).toBe(true);
    expect(followsMenuFrom('all', 1, 1)).toBe(true);
    expect(followsMenuFrom('linked', 1, 0)).toBe(false);
    expect(followsMenuFrom('ticked', 1)).toBe(false);
  });

  it('follows every page those lead to, each once, until no new page is found', async () => {
    const { read, final } = await go('all', ['Harbour']);
    expect(read).toEqual(['Harbour', 'Boats', 'Oars', 'Sails', 'Paint']);
    expect(foundByLinks(final)).toBe(4);
    // With the site's menu, every page of it too.
    expect((await go('all', ['Harbour'], { withMenu: true })).read).toEqual([
      'Harbour',
      'Boats',
      'Oars',
      'Sails',
      'Lanterns',
      'Wicks',
      'Paint',
      'Oil',
    ]);
  });

  it('a page ticked and linked to is read once, as ticked', async () => {
    const { read, final } = await go('all', ['Harbour', 'Oars']);
    expect(read).toEqual(['Harbour', 'Oars', 'Boats', 'Paint', 'Sails']);
    expect(final.pages.filter((page) => page.foundOn).map((page) => page.url)).toEqual([
      at('Boats'),
      at('Paint'),
      at('Sails'),
    ]);
  });

  it('has no page limit: it goes on until no new page is found', async () => {
    const { read, final } = await go('all', ['Harbour']);
    expect(final.status).toBe('finished');
    expect(final.pages).toHaveLength(read.length);
    expect(new Set(read).size).toBe(read.length);
  });

  it('a page that could not be read is not tried again in the same go', async () => {
    const { read } = await go('all', ['Harbour'], {
      outcome: (slug) =>
        slug === 'Boats' ? { kind: 'failed', message: 'The wiki has no such page.' } : null,
    });
    // Boats failed, so Oars, found only through it, was never found.
    expect(read).toEqual(['Harbour', 'Boats']);
  });

  it('stops at once on a refusal, with the pages found not read', async () => {
    const { read, final } = await go('all', ['Harbour'], {
      outcome: (slug) =>
        slug === 'Boats'
          ? { kind: 'refused', message: 'The site asked this app to slow down.' }
          : null,
    });
    expect(read).toEqual(['Harbour', 'Boats']);
    expect(final.stopReason).toBe('refused');
  });

  it('Stop ends it after the page open now, and adds nothing more', async () => {
    const { read, final } = await go('all', ['Harbour'], {
      onPage: (slug, run) => {
        if (slug === 'Boats') run.stop();
      },
    });
    expect(read).toEqual(['Harbour', 'Boats']);
    expect(final.stopReason).toBeNull();
    expect(final.status).toBe('finished');
    expect(final.pages).toHaveLength(2);
  });
});
