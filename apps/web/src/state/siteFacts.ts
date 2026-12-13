import {
  cataloguesOf,
  findReader,
  findersOf,
  refusalFor,
  siteInfoOf,
  type AtlasImporter,
  type FoundHolds,
  type ReaderKind,
  type ReadingWay,
} from '@atlas/importer-api';
import { useEffect, useState } from 'react';
import { sitesOffered } from '../features';
import { loadImporters, readsInAWindow, sitePaceOf } from './importing';
import { RUN_PAUSE_MS } from './importRun';
import {
  loadSites,
  rulesSiteFor,
  rulesShowVideos,
  rulesTypesFor,
  useSites,
  type SiteEntry,
} from './siteRules';
import { useAtlas } from './store';

/**
 * A site's limits as its rules file sets them, for the screens that show
 * them as three numbers: how its pages are read, how many at a time, and
 * the pause between them. Read from the importers and the site rules files
 * in force; nothing is asked of the site.
 */
export interface SiteFacts {
  /** Its host, without `www.`. */
  host: string;
  /** Its name as its importer or rules file gives it. */
  title: string;
  /**
   * Its own name, to tell it from other sites: its rules file's, its
   * importer's for an importer of one site, else its host (an importer of
   * many sites, such as one of wikis, names none of them).
   */
  name: string;
  /** The game its rules file is for, when the file is for one game. */
  game: string | null;
  /** How its pages are read now. */
  way: ReadingWay;
  /** Pages (or windows) read at a time. */
  atOnce: number;
  /** The pause between pages, in milliseconds. */
  pauseMs: number;
  /** The site's key, as its importer gives it. */
  key: string | null;
  /** A rules file that is on names the site; else its importer reads it by its own rules. */
  fromFile: boolean;
}

/** An address's host, without `www.`; the address itself when it is none. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./u, '');
  } catch {
    return url;
  }
}

const known = new Map<string, Promise<SiteFacts | null>>();

/** The limits of the site of an address; null when no importer of this app reads it. */
export function siteFactsOf(url: string): Promise<SiteFacts | null> {
  const host = hostOf(url);
  let facts = known.get(host);
  if (!facts) {
    facts = (async (): Promise<SiteFacts | null> => {
      const importers = await loadImporters().catch(() => []);
      const reader = findReader(importers, url);
      if (!reader) return null;
      const { importer } = reader;
      let key: string | null = null;
      try {
        key = siteInfoOf(importer, url).key;
      } catch {
        // An importer that describes no site.
      }
      const inWindow = await readsInAWindow(importer, url).catch(() => false);
      // The site's own name, where a rules file names it; its importer's name otherwise.
      if (sitesOffered(useAtlas.getState()) && useSites.getState().phase === 'idle') {
        await loadSites(importers).catch(() => undefined);
      }
      const file = rulesFileFor(host, useSites.getState().entries);
      // As its rules file sets them; one page at a time and the app's own pause where none does.
      const pace = sitePaceOf(importer, url);
      // A file names the site: for an importer without files of its own, only when it sets the pace.
      const fromFile = importer.sites ? file?.on === true : pace.fromRulesFile !== null;
      const fileTitle = fromFile && file?.on ? file.title : null;
      const rules = rulesSiteFor(url);
      return {
        host,
        title: fileTitle ?? importer.title,
        name: importer.sites ? (fileTitle ?? rules?.name ?? host) : (fileTitle ?? importer.title),
        game: rules?.game ?? null,
        way: inWindow ? 'window' : 'fetch',
        atOnce: Math.max(1, pace.concurrency ?? 1),
        pauseMs: pace.pauseMs ?? RUN_PAUSE_MS,
        key,
        fromFile,
      };
    })();
    known.set(host, facts);
  }
  return facts;
}

/** Forgets what was read of the sites: their rules files changed. */
export function forgetSiteFacts(): void {
  known.clear();
}

/** The limits of the site of an address, once read (see {@link siteFactsOf}). */
export function useSiteFacts(url: string | null): SiteFacts | null {
  const [facts, setFacts] = useState<SiteFacts | null>(null);
  useEffect(() => {
    if (!url) {
      setFacts(null);
      return;
    }
    let live = true;
    void siteFactsOf(url).then((found) => {
      if (live) setFacts(found);
    });
    return () => {
      live = false;
    };
  }, [url]);
  return facts;
}

/** "By itself", "In a window", "As I browse". */
export const WAY_WORDS: Record<ReadingWay, string> = {
  fetch: 'By itself',
  window: 'In a window',
  browse: 'As I browse',
};

/** "2 pages at a time", "3 windows at a time". */
export function atOnceWords(facts: Pick<SiteFacts, 'way' | 'atOnce'>): string {
  const noun = facts.way === 'window' ? 'window' : 'page';
  return `${facts.atOnce} ${facts.atOnce === 1 ? noun : `${noun}s`} at a time`;
}

/** "2,000 ms between pages". */
export const pauseWords = (pauseMs: number): string =>
  `${pauseMs.toLocaleString('en')} ms between pages`;

/**
 * The rules file in force for a host: a file of the person's that is on
 * and names it, else the shipped file that does. Null when no file names it.
 */
export function rulesFileFor(host: string, entries: readonly SiteEntry[]): SiteEntry | null {
  const names = (entry: SiteEntry) =>
    entry.refusal === null &&
    !entry.defaults &&
    entry.hosts.some((named) => {
      const plain = named.replace(/^www\./u, '');
      return plain === host || host.endsWith(`.${plain}`);
    });
  return (
    entries.find((entry) => entry.own && entry.on && names(entry)) ??
    entries.find((entry) => !entry.own && entry.on && names(entry)) ??
    entries.find(names) ??
    null
  );
}

/**
 * What an address is, before anything is read from it: how Atlas reads it
 * and what it adds, for the steps of adding to say "map", "wiki" or
 * "guide" only where that is what it is.
 */
export interface AddressWhat {
  url: string;
  /** One page, read as it is; a game's page or a wiki's contents, which lists pages to tick; or a site's list of games. */
  reads: ReaderKind;
  /** What it adds: a map, a wiki or a guide; null when that is not known before it is read. */
  holds: FoundHolds | null;
  /** The importer that reads it. */
  importer: string;
  /** The pictures of its pages come with them as they are read (`picturesWithPages`). */
  picturesWithPages: boolean;
  /**
   * Its pages may show videos from video sites, which can be downloaded
   * after the session: its site's rules file names them (`article.videos`),
   * or its importer says its pages may (`pageVideos`).
   */
  pageVideos: boolean;
}

const hostOrNull = (url: string): string | null => {
  try {
    return new URL(url).hostname.replace(/^www\./u, '');
  } catch {
    return null;
  }
};

/**
 * What an address of `importer` adds, from what is known without reading
 * it: the types of the parts of the site rules file in force that names
 * its site, when that is one type; else what the importer's finders say
 * its site holds (the entry of that address, or the entries and lists of
 * that host), when that is one; else, for an importer with lists of games
 * and no site rules files (a map site's), a map, as the contract counts a
 * list of games. Null when none of these says one thing.
 */
export function holdsOf(importer: AtlasImporter, url: string): FoundHolds | null {
  const types = rulesTypesFor(url);
  if (types.length > 0) return types.length === 1 ? types[0]! : null;
  const host = hostOrNull(url);
  const held = new Set<FoundHolds>();
  for (const finder of findersOf(importer)) {
    const exact = finder.entries?.find((entry) => entry.address === url.trim());
    if (exact) return exact.holds;
    const addresses = [
      ...(finder.list ? [finder.list.address] : []),
      ...(finder.entries ?? []).map((entry) => entry.address),
    ];
    const onHost = addresses.some((address) => hostOrNull(address) === host);
    if (onHost) finder.holds.forEach((one) => held.add(one));
  }
  if (held.size > 0) return held.size === 1 ? [...held][0]! : null;
  return !importer.sites && cataloguesOf(importer).length > 0 ? 'map' : null;
}

/** What each address is (see {@link AddressWhat}); an address no importer reads is left out. */
export async function whatAddressesAre(urls: readonly string[]): Promise<AddressWhat[]> {
  const importers = await loadImporters().catch(() => []);
  return urls.flatMap((url) => {
    const reader = findReader(importers, url);
    if (!reader) return [];
    return [
      {
        url,
        reads: reader.kind,
        holds: holdsOf(reader.importer, url),
        importer: reader.importer.title,
        picturesWithPages: reader.importer.picturesWithPages === true,
        pageVideos: reader.importer.pageVideos === true || rulesShowVideos(url),
      },
    ];
  });
}

/** What the addresses typed are, once looked up (see {@link whatAddressesAre}); null meanwhile. */
export function useAddressesWhat(urls: readonly string[]): AddressWhat[] | null {
  const key = urls.join('\n');
  const [found, setFound] = useState<{ key: string; what: AddressWhat[] } | null>(null);
  useEffect(() => {
    if (key === '') return;
    let live = true;
    void whatAddressesAre(key.split('\n')).then((what) => {
      if (live) setFound({ key, what });
    });
    return () => {
      live = false;
    };
  }, [key]);
  if (key === '') return [];
  return found?.key === key ? found.what : null;
}

/**
 * Why the app does not read each address an importer refuses (`refuses`: a
 * site it never reads, an address a site's rules file keeps it off, a tool
 * of a site that is no page), by address: what Add would say, said before.
 */
export async function refusalsOf(urls: readonly string[]): Promise<Record<string, string>> {
  const importers = await loadImporters().catch(() => []);
  const found: Record<string, string> = {};
  for (const url of urls) {
    const refusal = refusalFor(importers, url);
    if (refusal) found[url] = refusal;
  }
  return found;
}

/** Why the addresses typed are not read, once looked up (see {@link refusalsOf}); empty meanwhile. */
export function useAddressRefusals(urls: readonly string[]): Readonly<Record<string, string>> {
  const key = urls.join('\n');
  const [found, setFound] = useState<{ key: string; refusals: Record<string, string> } | null>(
    null,
  );
  useEffect(() => {
    if (key === '') return;
    let live = true;
    void refusalsOf(key.split('\n')).then((refusals) => {
      if (live) setFound({ key, refusals });
    });
    return () => {
      live = false;
    };
  }, [key]);
  return found?.key === key ? found.refusals : NO_REFUSALS;
}

const NO_REFUSALS: Readonly<Record<string, string>> = Object.freeze({});

/** What all of `what` hold, when they hold one thing; null when not known or mixed. */
export function holdsOfAll(what: readonly AddressWhat[] | null): FoundHolds | null {
  if (!what || what.length === 0) return null;
  const first = what[0]!.holds;
  return what.every((one) => one.holds === first) ? first : null;
}
