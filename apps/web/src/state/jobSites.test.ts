import { describe, expect, it } from 'vitest';
import { jobText, keptJobs, type ImportJob, type JobWhat } from './importJobs';
import type { JobPage } from './importing';
import { givenName, shownJobName, sitesOfPages } from './jobSites';
import { siteLabel, sitesInWords, sitesList, type JobSite } from './jobWords';

/** Made-up sites: one of guides for many games, two wikis, and a map site. */
const GUIDES = 'https://guides.example.org';
const FENMOOR = 'https://fenmoor.wiki.example.net';
const TIDES = 'https://tides.wiki.example.net';
const MAPS = 'https://maps.example.org';

const named = (host: string) =>
  (
    ({
      'guides.example.org': { name: 'Guide Hall', game: null },
      'fenmoor.wiki.example.net': { name: 'Fenmoor Wiki', game: 'Fenmoor' },
      'maps.example.org': { name: 'Demo map site', game: null },
    }) as Record<string, { name: string; game: string | null }>
  )[host] ?? null;

const page = (url: string, extra: Partial<JobPage> = {}): JobPage => ({
  url,
  title: url.split('/').pop() ?? url,
  importerId: 'wikis',
  ...extra,
});

const pagesJob = (pages: JobPage[], site = 'Wikis', name?: string): ImportJob => ({
  id: 'job-1',
  name: name ?? `${site}: ${pages.length} ${pages.length === 1 ? 'page' : 'pages'}`,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  what: { kind: 'pages', site, pages },
});

describe('the sites a job reads', () => {
  it('names a site with its game, once when the site’s name holds it', () => {
    expect(siteLabel({ game: 'Ashen Crown', site: 'Guide Hall' })).toBe('Ashen Crown · Guide Hall');
    expect(siteLabel({ game: 'Fenmoor', site: 'Fenmoor Wiki' })).toBe('Fenmoor Wiki');
    expect(siteLabel({ game: null, site: 'Guide Hall' })).toBe('Guide Hall');
    expect(siteLabel({ game: '  ', site: 'Guide Hall' })).toBe('Guide Hall');
  });

  it('lists a few sites and counts the rest', () => {
    const site = (name: string): JobSite => ({ game: null, site: name, pages: 1 });
    expect(sitesInWords([])).toBe('its site');
    expect(sitesInWords([site('A')])).toBe('A');
    expect(sitesInWords([site('A'), site('B')])).toBe('A and B');
    expect(sitesInWords([site('A'), site('B'), site('C')])).toBe('A, B and C');
    expect(sitesInWords([site('A'), site('B'), site('C'), site('D'), site('E')])).toBe(
      'A, B and 3 more',
    );
    expect(sitesList([{ game: 'Ashen Crown', site: 'Guide Hall', pages: 1 }])).toEqual([
      'Ashen Crown · Guide Hall: 1 page',
    ]);
  });

  it('finds each game on each site, the most pages first, from what the pages were kept with', () => {
    const sites = sitesOfPages(
      [
        page(`${FENMOOR}/wiki/Harbour`),
        page(`${GUIDES}/ashen-crown/start`, { game: 'Ashen Crown' }),
        page(`${GUIDES}/ashen-crown/bosses`, { game: 'Ashen Crown' }),
        page(`${GUIDES}/glass-tide/start`, { game: 'Glass Tide' }),
      ],
      named,
    );
    expect(sites).toEqual([
      { game: 'Ashen Crown', site: 'Guide Hall', pages: 2 },
      { game: 'Fenmoor', site: 'Fenmoor Wiki', pages: 1 },
      { game: 'Glass Tide', site: 'Guide Hall', pages: 1 },
    ]);
  });

  it('names the sites of a job saved before games were kept: by its pack, its rules file, else its host', () => {
    const packOf = (url: string) => (url.includes('/ashen-crown/') ? 'Ashen Crown' : null);
    const sites = sitesOfPages(
      [
        page(`${GUIDES}/ashen-crown/start`),
        page(`${GUIDES}/other/start`),
        page(`${FENMOOR}/wiki/Harbour`),
        page(`${TIDES}/wiki/Shore`),
        // A game that is not a string, from a list kept by hand: not used.
        { ...page(`${TIDES}/wiki/Reef`), game: 42 as unknown as string },
      ],
      named,
      packOf,
    );
    expect(sites).toEqual([
      { game: null, site: 'tides.wiki.example.net', pages: 2 },
      { game: 'Ashen Crown', site: 'Guide Hall', pages: 1 },
      { game: null, site: 'Guide Hall', pages: 1 },
      { game: 'Fenmoor', site: 'Fenmoor Wiki', pages: 1 },
    ]);
  });

  it('shows a job by its sites and games, unless the person named it', () => {
    const pages = Array.from({ length: 120 }, (_, n) =>
      page(`${GUIDES}/ashen-crown/${n}`, { game: 'Ashen Crown' }),
    );
    const job = pagesJob(pages);
    const sites = sitesOfPages(pages, named);
    // As saved jobs read before: "Wikis: 120 pages", "Reads 120 pages on Wikis."
    expect(givenName(job)).toBe(true);
    expect(shownJobName(job, sites)).toBe('Ashen Crown · Guide Hall: 120 pages');
    expect(jobText(job.what, sites)).toBe('Reads 120 pages on Ashen Crown · Guide Hall.');
    // Before the sites are known, and for a job the person named: as it is.
    expect(shownJobName(job, null)).toBe('Wikis: 120 pages');
    const own = { ...job, name: 'Bosses first' };
    expect(givenName(own)).toBe(false);
    expect(shownJobName(own, sites)).toBe('Bosses first');
    // Changed since it was saved: the count it shows is the one now.
    expect(shownJobName({ ...job, name: 'Wikis: 1,200 pages' }, sites)).toBe(
      'Ashen Crown · Guide Hall: 120 pages',
    );
    // Names the app gave pages of several sites, or of a site not known, before.
    expect(givenName(pagesJob(pages, 'several sites'))).toBe(true);
    expect(givenName(pagesJob(pages, 'its site'))).toBe(true);
  });

  it('names several sites in short, with every one in the list', () => {
    const pages = [
      ...Array.from({ length: 3 }, (_, n) => page(`${GUIDES}/a/${n}`, { game: 'Ashen Crown' })),
      page(`${GUIDES}/g/1`, { game: 'Glass Tide' }),
      page(`${FENMOOR}/wiki/Harbour`),
      page(`${TIDES}/wiki/Shore`),
    ];
    const job = pagesJob(pages, 'several sites');
    const sites = sitesOfPages(pages, named);
    expect(shownJobName(job, sites)).toBe(
      'Ashen Crown · Guide Hall, Glass Tide · Guide Hall and 2 more: 6 pages',
    );
    expect(jobText(job.what, sites)).toBe(
      'Reads 6 pages on Ashen Crown · Guide Hall, Glass Tide · Guide Hall and 2 more.',
    );
    expect(sitesList(sites)).toEqual([
      'Ashen Crown · Guide Hall: 3 pages',
      'Glass Tide · Guide Hall: 1 page',
      'Fenmoor Wiki: 1 page',
      'tides.wiki.example.net: 1 page',
    ]);
  });

  it('leaves a job of a site’s games as it is', () => {
    const games: JobWhat = {
      kind: 'games',
      importerId: 'demo',
      importerTitle: 'Demo',
      site: 'Demo map site',
      catalogue: `${MAPS}/games`,
      system: '',
      games: [{ id: 'a', name: 'A', address: `${MAPS}/a`, direct: true }],
    };
    const job = { ...pagesJob([]), name: 'Demo map site: 1 game', what: games };
    expect(givenName(job)).toBe(false);
    expect(shownJobName(job, null)).toBe('Demo map site: 1 game');
  });

  it('reads jobs kept with the game of each page, and those kept before without it', () => {
    const kept = keptJobs([
      pagesJob([page(`${GUIDES}/a/1`, { game: 'Ashen Crown' })]),
      pagesJob([page(`${FENMOOR}/wiki/Harbour`)]),
    ]);
    expect(kept).toHaveLength(2);
    expect(kept[0]!.what).toMatchObject({ pages: [{ game: 'Ashen Crown' }] });
    expect(kept[1]!.what.kind === 'pages' && kept[1]!.what.pages[0]!.game).toBeUndefined();
  });
});
