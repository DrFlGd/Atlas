import { pageKey } from '@atlas/importer-api';
import { useEffect, useMemo, useState } from 'react';
import type { ListedPack } from '../desktop';
import type { ImportJob, JobWhat } from './importJobs';
import type { JobPage } from './importing';
import { sitesInWords, type JobSite } from './jobWords';
import { hostOf, siteFactsOf, type SiteFacts } from './siteFacts';
import { useAtlas } from './store';

/**
 * Which sites, and which games, a job of pages reads, for Downloads to tell
 * one job from another (a job of a site of many wikis would otherwise read
 * only "Wikis: 120 pages"). Found from what the job keeps: each page's game
 * as the list it was ticked in named it; for a job saved before that was
 * kept, the game whose pack holds the page, else the game its site's rules
 * file is for; and each site's name as its rules file or importer gives it,
 * else its host. Nothing is asked of any site.
 */

/** What is known of a site, by its host: its name, and the game of its rules file. */
type Named = Pick<SiteFacts, 'name' | 'game'>;

const plural = (value: number, one: string, many: string) =>
  `${value.toLocaleString('en')} ${value === 1 ? one : many}`;

/** The game a page was kept with: a string with something in it, else null (an older job). */
function keptGame(page: JobPage): string | null {
  const game = (page as { game?: unknown }).game;
  return typeof game === 'string' && game.trim() !== '' ? game.trim() : null;
}

/**
 * The sites and games of pages, the most pages first (then as they come):
 * one entry for each game on each site. `named` gives what is known of a
 * host (its host for its name while nothing is); `packOf` the title of the
 * game whose pack holds a page, when one does.
 */
export function sitesOfPages(
  pages: readonly JobPage[],
  named: (host: string) => Named | null,
  packOf: (url: string) => string | null = () => null,
): JobSite[] {
  const sites = new Map<string, JobSite>();
  for (const page of pages) {
    const host = hostOf(typeof page.url === 'string' ? page.url : '');
    const known = named(host);
    const site = known?.name ?? host;
    const game = keptGame(page) ?? packOf(page.url) ?? known?.game ?? null;
    const key = `${game ?? ''}\u0000${site}`;
    const found = sites.get(key);
    if (found) found.pages += 1;
    else sites.set(key, { game, site, pages: 1 });
  }
  return [...sites.values()]
    .map((one, index) => ({ one, index }))
    .sort((a, b) => b.one.pages - a.one.pages || a.index - b.index)
    .map(({ one }) => one);
}

/**
 * Whether a job's name is the one it was given when it was saved (its
 * site and how many pages), so that Downloads may say better: one the
 * person gave it is always shown as it is.
 */
export function givenName(job: Pick<ImportJob, 'name' | 'what'>): boolean {
  if (job.what.kind !== 'pages') return false;
  const start = `${job.what.site}: `;
  return job.name.startsWith(start) && /^\d[\d,]* pages?$/u.test(job.name.slice(start.length));
}

/**
 * The name a job is shown with: its sites (and games) and its pages,
 * "Path of Exile · Maxroll: 120 pages", unless the person named it.
 */
export function shownJobName(
  job: Pick<ImportJob, 'name' | 'what'>,
  sites: readonly JobSite[] | null,
): string {
  if (!sites || sites.length === 0 || !givenName(job) || job.what.kind !== 'pages') return job.name;
  return `${sitesInWords(sites)}: ${plural(job.what.pages.length, 'page', 'pages')}`;
}

/** The packs {@link packTitles} last looked through, and what it found: one lookup for every job. */
let titlesOf: { packs: readonly ListedPack[] | undefined; byKey: Map<string, string> } | null =
  null;

/** The title of the game whose pack holds a page, by the pages each pack was made from. */
function packTitles(packs: readonly ListedPack[] | undefined): (url: string) => string | null {
  if (titlesOf?.packs !== packs) {
    const found = new Map<string, string>();
    for (const pack of packs ?? []) {
      for (const page of pack.pages ?? []) found.set(pageKey(page.url), pack.title);
    }
    titlesOf = { packs, byKey: found };
  }
  const byKey = titlesOf?.byKey ?? new Map<string, string>();
  return (url) => {
    try {
      return byKey.get(pageKey(url)) ?? null;
    } catch {
      return null;
    }
  };
}

/** One address of each host of pages. */
function hostAddresses(pages: readonly JobPage[]): Map<string, string> {
  const byHost = new Map<string, string>();
  for (const page of pages) {
    if (typeof page.url !== 'string') continue;
    const host = hostOf(page.url);
    if (!byHost.has(host)) byHost.set(host, page.url);
  }
  return byHost;
}

/** What is known of the sites of addresses, by host (see {@link siteFactsOf}); null for none. */
async function namedHosts(byHost: ReadonlyMap<string, string>): Promise<Map<string, Named>> {
  const found = new Map<string, Named>();
  await Promise.all(
    [...byHost].map(async ([host, url]) => {
      const facts = await siteFactsOf(url).catch(() => null);
      if (facts) found.set(host, { name: facts.name, game: facts.game });
    }),
  );
  return found;
}

/** The sites of a job, as {@link sitesOfPages} finds them; null for a job of a site's games. */
export async function jobSitesOf(what: JobWhat): Promise<JobSite[] | null> {
  if (what.kind !== 'pages') return null;
  const named = await namedHosts(hostAddresses(what.pages));
  return sitesOfPages(
    what.pages,
    (host) => named.get(host) ?? null,
    packTitles(useAtlas.getState().library?.packs),
  );
}

/** The name a job is shown with, once its sites are known: for the messages about it. */
export async function jobShownName(job: Pick<ImportJob, 'name' | 'what'>): Promise<string> {
  if (!givenName(job)) return job.name;
  return shownJobName(job, await jobSitesOf(job.what).catch(() => null));
}

/**
 * The sites of a job, for Downloads: at once by the hosts of its pages and
 * what they were kept with, then by their names once those are read.
 * Null for a job of a site's games, whose site is its name already.
 */
export function useJobSites(what: JobWhat): JobSite[] | null {
  const packs = useAtlas((s) => s.library?.packs);
  const pages = what.kind === 'pages' ? what.pages : null;
  const [named, setNamed] = useState<ReadonlyMap<string, Named>>(new Map());
  useEffect(() => {
    if (!pages) return;
    let live = true;
    void namedHosts(hostAddresses(pages)).then((found) => {
      if (live) setNamed(found);
    });
    return () => {
      live = false;
    };
  }, [pages]);
  return useMemo(
    () =>
      pages ? sitesOfPages(pages, (host) => named.get(host) ?? null, packTitles(packs)) : null,
    [pages, named, packs],
  );
}
