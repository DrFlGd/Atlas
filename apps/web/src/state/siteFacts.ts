import { findReader, siteInfoOf, type ReadingWay } from '@atlas/importer-api';
import { useEffect, useState } from 'react';
import { sitesOffered } from '../features';
import { loadImporters, readsInAWindow, sitePauseMs } from './importing';
import { loadSites, useSites, type SiteEntry } from './siteRules';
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
      let atOnce = 1;
      try {
        const info = siteInfoOf(importer, url);
        key = info.key;
        atOnce = info.concurrency ?? 1;
      } catch {
        // An importer that describes no site: one page at a time.
      }
      const inWindow = await readsInAWindow(importer, url).catch(() => false);
      // The site's own name, where a rules file names it; its importer's name otherwise.
      if (sitesOffered(useAtlas.getState()) && useSites.getState().phase === 'idle') {
        await loadSites(importers).catch(() => undefined);
      }
      const file = rulesFileFor(host, useSites.getState().entries);
      return {
        host,
        title: file?.on ? file.title : importer.title,
        way: inWindow ? 'window' : 'fetch',
        atOnce: Math.max(1, atOnce),
        pauseMs: sitePauseMs(importer, url),
        key,
        fromFile: file?.on === true,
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
