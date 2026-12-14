import {
  MAX_REVISION_PAGES,
  fetchAddresses,
  pageKey,
  readRevisions,
  revisionsAddress,
  statusText,
  type AtlasImporter,
  type ListedPage,
  type ReadingWay,
  type RevisionAnswer,
} from '@atlas/importer-api';
import { create } from 'zustand';
import type { FetchConditions, ShellFetchedPage, StoredPage } from '../desktop';
import type { RunState } from './importRun';
import { pageHash, type PageMark } from './pageValidators';
import { SETTINGS, progressStore } from './services';

/**
 * "Check for changes" on an import (item 9 of the list for 1.0): reads
 * again only what changed on the site since a wiki or guide was read.
 *
 * 1. **Ask which pages changed.** A MediaWiki wiki read through its API
 *    (an importer with `fetch.revisions`, where its rules file offers the
 *    way `fetch`) is asked for the revision ids of its pages, 50 in one
 *    request ({@link MAX_REVISION_PAGES}); a page whose revision is not the
 *    one read last time (or, read before revisions were kept, one changed
 *    after it was read) has changed. Any other site read by itself is
 *    asked for each page again with what it said of the page last time
 *    (`If-None-Match`, `If-Modified-Since`, see `pageValidators.ts`, unless its
 *    rules file says `reading.conditionalRequests: false`): a 304 is
 *    unchanged, and nothing is read; a full answer is compared with the
 *    page kept (a hash of its text) and is used as it is when it changed.
 *    A site read in a window can only be checked by reading every page
 *    again, and comparing them; the person is told so before it starts.
 * 2. **Find the new pages** the usual way: its contents read again (the
 *    menu, the categories, as its rules file says), and the links of the
 *    pages read again, as far as the person chose to follow links.
 * 3. **Find the pages gone:** those the site answers 404 or 410, or that
 *    its API says it does not have. Nothing is left out without asking:
 *    the Overview offers "Leave out the pages gone".
 * 4. **Read the changed and new pages** in one session, as any session
 *    reads them (the pace, `robots.txt`, the rules of answers, the person
 *    checks), which writes them into the game as it always does.
 *
 * Every request goes through the app's one way of asking a site
 * (`changesAsker` in `importing.ts`): the site's rules file, its
 * `robots.txt`, the pause (a 304 counts for it too), the name
 * `Atlas/<version>` and nothing else. The check runs as a job of
 * Downloads, one for each site, in the job queue.
 *
 * What a check found is kept on this device by game (`importChanges:<id>`):
 * the Overview and Activity of the import show it, and the job's row in
 * Downloads says it in a line.
 */

/** How a game's pages were asked about. */
export type ChangesWay =
  /** The revision ids of its pages, in batches (MediaWiki's API). */
  | 'revisions'
  /** Each page asked for with what the site said of it last time. */
  | 'conditional'
  /** Each page read again in full and compared. */
  | 'every-page';

/** A page named in what a check found. */
export interface ChangedPage {
  url: string;
  title: string;
}

/** A page that could not be checked, or read again, with why. */
export interface UncheckedPage extends ChangedPage {
  message: string;
}

/** What one check of a game found. */
export interface ChangesFound {
  packId: string;
  /** When it ended (ISO time). */
  at: string;
  way: ChangesWay;
  changed: ChangedPage[];
  /** New pages, read now (found in the contents or by the links of the pages read). */
  new: ChangedPage[];
  /** Pages the site no longer has: kept as they are until the person leaves them out. */
  gone: ChangedPage[];
  unchanged: number;
  /** Pages that could not be checked, or not read again. */
  failed: UncheckedPage[];
  /** Why it stopped before it was done, when it did. */
  stopped?: string;
}

/** Pages named in one list of what a check found, at most; the counts are always whole. */
export const MAX_LISTED_CHANGES = 2000;

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

/** "12 changed, 3 new, 1 gone, 840 unchanged", and what could not be checked. */
export function changesLine(
  found: Pick<ChangesFound, 'changed' | 'new' | 'gone' | 'unchanged' | 'failed'>,
): string {
  const line = `${found.changed.length.toLocaleString('en')} changed, ${found.new.length.toLocaleString('en')} new, ${found.gone.length.toLocaleString('en')} gone, ${found.unchanged.toLocaleString('en')} unchanged`;
  return found.failed.length > 0
    ? `${line}, ${plural(found.failed.length, 'page', 'pages')} not checked`
    : line;
}

/** How a check asks, for the person. */
export function wayWords(way: ChangesWay): string {
  switch (way) {
    case 'revisions':
      return 'Asked the wiki for the revision of each page, 50 pages at a time.';
    case 'conditional':
      return 'Asked the site for each page only if it changed.';
    case 'every-page':
      return 'Read every page again and compared it: this site can only be checked that way.';
  }
}

/** The sentence said before a check of a site that can only be checked by reading every page. */
export const EVERY_PAGE_WARNING =
  'This site is read in a window, so Atlas can only check it by reading every page again. That takes as long as reading it the first time.';

/** Why a game cannot be checked for changes, for the person. */
export const BROWSE_ONLY_CHECK =
  'You chose to read this site only as you browse it, so Atlas never opens its pages by itself and cannot check it for changes.';

// ---------------------------------------------------------------------------
// Deciding

/** What a page's answer to a check says. */
export type PageVerdict = 'changed' | 'unchanged' | 'gone' | 'failed';

/** What a check says to a site of a page it has: what the site said of it last time, unless that is off. */
export function conditionsOf(
  mark: PageMark | undefined,
  allowed: boolean,
): FetchConditions | undefined {
  if (!allowed || !mark) return undefined;
  const conditions: FetchConditions = {
    ...(mark.etag ? { ifNoneMatch: mark.etag } : {}),
    ...(mark.lastModified ? { ifModifiedSince: mark.lastModified } : {}),
  };
  return Object.keys(conditions).length > 0 ? conditions : undefined;
}

/**
 * What a site's answer about a page's revision says: gone when it has no
 * such page; changed when its revision is not the one kept, or, with none
 * kept, when it was made after the page was read (`readAt`); unchanged
 * otherwise. A page the answer leaves out is read again.
 */
export function revisionVerdict(
  said: RevisionAnswer | undefined,
  mark: PageMark | undefined,
  readAt: string,
): Exclude<PageVerdict, 'failed'> {
  if (said === undefined) return 'changed';
  if (said === 'gone') return 'gone';
  if (mark?.revision) return mark.revision === said.revision ? 'unchanged' : 'changed';
  const read = Date.parse(readAt);
  const made = said.changedAt ? Date.parse(said.changedAt) : Number.NaN;
  if (Number.isNaN(read) || Number.isNaN(made)) return 'changed';
  return made > read ? 'changed' : 'unchanged';
}

/**
 * What a page's answer to a conditional request says: 304 unchanged; 404
 * and 410 gone; a success changed unless its text is the one kept
 * (`before`, a hash, see `pageHash`); anything else not checked.
 */
export function answerVerdict(
  answer: Pick<ShellFetchedPage, 'status'>,
  before: string | null,
  now: string | null,
): PageVerdict {
  if (answer.status === 304) return 'unchanged';
  if (answer.status === 404 || answer.status === 410) return 'gone';
  if (answer.status >= 200 && answer.status < 300) {
    return before !== null && now !== null && before === now ? 'unchanged' : 'changed';
  }
  return 'failed';
}

/**
 * The pages a wiki's contents list now that they did not list before
 * (`before`), that the game does not have yet, nor the person left out.
 * With nothing known of what they listed before, none is new.
 */
export function newListedPages(
  listed: readonly ListedPage[],
  known: ReadonlySet<string>,
  leftOut: ReadonlySet<string>,
  reads: (url: string) => boolean,
  before: ReadonlySet<string>,
): ChangedPage[] {
  if (before.size === 0) return [];
  const seen = new Set<string>();
  return listed.flatMap((page): ChangedPage[] => {
    const key = pageKey(page.url);
    if (
      known.has(key) ||
      before.has(key) ||
      leftOut.has(key) ||
      seen.has(key) ||
      !reads(page.url)
    ) {
      return [];
    }
    seen.add(key);
    return [{ url: page.url, title: page.title }];
  });
}

/** Splits a list into parts of at most `size`. */
export function batches<T>(list: readonly T[], size: number): T[][] {
  const parts: T[][] = [];
  for (let at = 0; at < list.length; at += size) parts.push(list.slice(at, at + size));
  return parts;
}

/** How a game's pages are asked about, from how its site is read and what its importer offers. */
export function changesWayFor(
  importer: Pick<AtlasImporter, 'fetch'>,
  way: ReadingWay,
  ways: readonly ReadingWay[],
  sample: string | undefined,
): ChangesWay | 'browse' {
  if (way === 'browse') return 'browse';
  // The revisions are fetched as any page read by itself: only where the rules file offers that.
  if (
    sample !== undefined &&
    (way === 'fetch' || ways.includes('fetch')) &&
    revisionsAddress(importer.fetch, [sample]) !== null
  ) {
    return 'revisions';
  }
  return way === 'fetch' ? 'conditional' : 'every-page';
}

// ---------------------------------------------------------------------------
// Checking one game

/** How one ask of a check ended (see `ChangesAnswer` in `importing.ts`). */
export type CheckAnswer =
  | { kind: 'answer'; answer: ShellFetchedPage; skipped: string | null }
  | { kind: 'failed'; message: string }
  | { kind: 'stopped'; message: string }
  | { kind: 'cancelled' };

/** A page to read again, as the session takes it. */
export interface PageToRead {
  url: string;
  title: string;
}

/** What checking one game needs of the app: kept apart so that it can be tried with a made-up site. */
export interface CheckDeps {
  ask(address: string, conditions?: FetchConditions): Promise<CheckAnswer>;
  /** The hash of the page kept with the game, as a check compares it; null when it cannot be read. */
  storedHash(page: StoredPage, way: ChangesWay): Promise<string | null>;
  /** The pages the wiki's contents list now. */
  readContents(
    address: string,
  ): Promise<{ pages: ListedPage[] } | { problem: string; stopped?: boolean }>;
  /** Reads pages in one session; hears what the site said of each page saved. */
  readPages(
    pages: readonly PageToRead[],
    prefetched: ReadonlyMap<string, ShellFetchedPage>,
    onMark: (url: string, mark: PageMark) => void,
  ): Promise<RunState | null>;
  /** Keeps what the site says of a page that did not change (its revision, a new `ETag`). */
  keepMark(mark: PageMark): void;
  /** The job was paused or removed: ask nothing more. */
  stopped(): boolean;
  /** Says how far it got, in a sentence. */
  progress(text: string): void;
}

/** What one game holds and how it is read, for its check. */
export interface CheckGame {
  packId: string;
  importer: Pick<AtlasImporter, 'id' | 'fetch' | 'matches'>;
  way: ChangesWay;
  /** Whether its rules file lets a check ask with what the site said last time. */
  conditional: boolean;
  /** The pages the game was read from. */
  known: readonly StoredPage[];
  /** The titles of its pages, by page key, where known. */
  titles: ReadonlyMap<string, string>;
  /** Page keys the person left out: never checked nor read. */
  leftOut: ReadonlySet<string>;
  marks: ReadonlyMap<string, PageMark>;
  /** The address of its contents, to find new pages; null when its importer gives none. */
  contents: string | null;
  /**
   * The page keys its contents listed when they were last read: a page
   * listed now that was not then is new. Pages listed then that the person
   * chose not to read are not.
   */
  listedBefore: ReadonlySet<string>;
}

const titleOf = (game: CheckGame, url: string) =>
  game.titles.get(pageKey(url)) ??
  decodeURIComponent(
    (() => {
      try {
        return new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? url;
      } catch {
        return url;
      }
    })(),
  ).replaceAll('_', ' ');

/** Checks one game for changes and reads what changed: what it found. */
export async function checkGame(game: CheckGame, deps: CheckDeps): Promise<ChangesFound> {
  const pages = game.known.filter((page) => !game.leftOut.has(pageKey(page.url)));
  const named = (url: string): ChangedPage => ({ url, title: titleOf(game, url) });
  const changed: string[] = [];
  const gone: string[] = [];
  const failed: UncheckedPage[] = [];
  let unchanged = 0;
  let stopped: string | undefined;
  const prefetched = new Map<string, ShellFetchedPage>();
  const markOf = (url: string) => game.marks.get(pageKey(url));
  const fail = (url: string, message: string) => {
    failed.push({ ...named(url), message });
  };
  const ended = (
    end: CheckAnswer,
  ): end is Extract<CheckAnswer, { kind: 'stopped' } | { kind: 'cancelled' }> => {
    if (end.kind === 'stopped') stopped = end.message;
    else if (end.kind === 'cancelled') stopped ??= 'You stopped it.';
    return end.kind === 'stopped' || end.kind === 'cancelled';
  };

  // 1. Which pages changed.
  if (game.way === 'revisions') {
    const parts = batches(pages, MAX_REVISION_PAGES);
    let asked = 0;
    for (const part of parts) {
      if (deps.stopped()) {
        stopped ??= 'You stopped it.';
        break;
      }
      deps.progress(
        `Asking the wiki which pages changed: ${asked.toLocaleString('en')} of ${pages.length.toLocaleString('en')}.`,
      );
      const urls = part.map((page) => page.url);
      const address = revisionsAddress(game.importer.fetch, urls);
      if (address === null) {
        // Not asked together: read again.
        changed.push(...urls);
        asked += part.length;
        continue;
      }
      const end = await deps.ask(address);
      if (ended(end)) break;
      asked += part.length;
      if (end.kind === 'failed') {
        for (const url of urls) fail(url, end.message);
        continue;
      }
      const { answer, skipped } = end;
      if (skipped || answer.status < 200 || answer.status > 299) {
        const message = skipped ?? `The wiki answered ${statusText(answer.status)}.`;
        for (const url of urls) fail(url, message);
        continue;
      }
      const { retryAfter: _, etag: _etag, lastModified: _modified, ...page } = answer;
      const said = readRevisions(game.importer.fetch, page, urls);
      for (const one of part) {
        const answerOf = said.get(one.url);
        const mark = markOf(one.url);
        const verdict = revisionVerdict(answerOf, mark, mark?.at ?? one.importedAt);
        if (verdict === 'gone') gone.push(one.url);
        else if (verdict === 'changed') changed.push(one.url);
        else {
          unchanged++;
          // Its revision is kept: the next check compares revisions.
          if (answerOf && answerOf !== 'gone') {
            deps.keepMark({ ...(mark ?? { url: one.url, at: one.importedAt }), ...answerOf });
          }
        }
      }
    }
  } else if (game.way === 'conditional') {
    let asked = 0;
    for (const one of pages) {
      if (deps.stopped()) {
        stopped ??= 'You stopped it.';
        break;
      }
      deps.progress(
        `Asking the site which pages changed: ${asked.toLocaleString('en')} of ${pages.length.toLocaleString('en')}.`,
      );
      const addresses = game.importer.fetch ? fetchAddresses(game.importer.fetch, one.url) : null;
      const address = addresses?.ok ? addresses.addresses[0] : undefined;
      if (!address) {
        fail(one.url, 'Its importer no longer reads this page.');
        asked++;
        continue;
      }
      const mark = markOf(one.url);
      const end = await deps.ask(address, conditionsOf(mark, game.conditional));
      if (ended(end)) break;
      asked++;
      if (end.kind === 'failed') {
        fail(one.url, end.message);
        continue;
      }
      const { answer, skipped } = end;
      const ok = answer.status >= 200 && answer.status < 300;
      const now = ok ? await pageHash(answer.text) : null;
      const before = ok ? (mark?.hash ?? (await deps.storedHash(one, game.way))) : null;
      const verdict = answerVerdict(answer, before, now);
      if (verdict === 'gone') gone.push(one.url);
      else if (verdict === 'failed') {
        fail(one.url, skipped ?? `The site answered ${statusText(answer.status)}.`);
      } else if (verdict === 'changed') {
        changed.push(one.url);
        prefetched.set(address, answer);
      } else {
        unchanged++;
        // What the site says of it now, for next time: a 304 keeps what was kept.
        const base: PageMark = mark ?? { url: one.url, at: one.importedAt };
        const fresh = answer.status !== 304;
        const etag = answer.etag ?? (fresh ? undefined : base.etag);
        const lastModified = answer.lastModified ?? (fresh ? undefined : base.lastModified);
        const { etag: _e, lastModified: _l, ...rest } = base;
        deps.keepMark({
          ...rest,
          ...(etag ? { etag } : {}),
          ...(lastModified ? { lastModified } : {}),
          ...(now ? { hash: now } : {}),
        });
      }
    }
  }

  // The hashes of the pages kept, before they are read again, to compare those read every page.
  const before = new Map<string, string | null>();
  if (game.way === 'every-page' && !stopped) {
    let done = 0;
    for (const one of pages) {
      if (deps.stopped()) {
        stopped ??= 'You stopped it.';
        break;
      }
      if (done % 50 === 0) {
        deps.progress(
          `Reading what is kept of its pages to compare: ${done.toLocaleString('en')} of ${pages.length.toLocaleString('en')}.`,
        );
      }
      before.set(pageKey(one.url), markOf(one.url)?.hash ?? (await deps.storedHash(one, game.way)));
      done++;
    }
  }

  // 2. The new pages its contents list.
  const known = new Set(game.known.map((page) => pageKey(page.url)));
  let found: ChangedPage[] = [];
  if (game.contents && !stopped && !deps.stopped()) {
    deps.progress('Reading the contents again for new pages.');
    const contents = await deps.readContents(game.contents);
    if ('pages' in contents) {
      found = newListedPages(
        contents.pages,
        known,
        game.leftOut,
        (url) => {
          try {
            return game.importer.matches(url);
          } catch {
            return false;
          }
        },
        game.listedBefore,
      );
    } else if (contents.stopped) {
      stopped = contents.problem;
    } else {
      fail(
        game.contents,
        `Its contents could not be read, so new pages were not looked for: ${contents.problem}`,
      );
    }
  }

  // 3. Read the changed pages and the new ones: every page, where that is the only way to check.
  const toRead: PageToRead[] = [
    ...(game.way === 'every-page' ? pages.map((page) => page.url) : changed).map(named),
    ...found,
  ];
  const marked = new Map<string, PageMark>();
  let final: RunState | null = null;
  if (toRead.length > 0 && !stopped && !deps.stopped()) {
    deps.progress(`Reading ${plural(toRead.length, 'page', 'pages')} again.`);
    final = await deps.readPages(toRead, prefetched, (url, mark) => {
      marked.set(pageKey(url), mark);
    });
    if (final?.stopReason && final.stopReason !== 'stop') {
      stopped ??= 'The session stopped before every page was read.';
    } else if (final?.stopReason === 'stop') {
      stopped ??= 'You stopped it.';
    }
  }

  // What came of each page read.
  const outcome = new Map<string, RunState['pages'][number]['state']>();
  for (const page of final?.pages ?? []) outcome.set(pageKey(page.url), page.state);
  const readFailed = (url: string): string | null => {
    const state = outcome.get(pageKey(url));
    if (!state) return final ? 'It was not read: the session ended first.' : null;
    if (state.kind === 'failed') return state.message;
    if (state.kind === 'added' || state.kind === 'listed') return null;
    return 'It was not read: the session ended first.';
  };
  const changedNow: ChangedPage[] = [];
  if (game.way === 'every-page') {
    for (const one of pages) {
      const key = pageKey(one.url);
      if (!final) break;
      const why = readFailed(one.url);
      if (why) {
        fail(one.url, why);
        continue;
      }
      const now = marked.get(key)?.hash ?? null;
      const was = before.get(key) ?? null;
      if (now !== null && was !== null && now === was) unchanged++;
      else changedNow.push(named(one.url));
    }
  } else {
    for (const url of changed) {
      const why = final || toRead.length > 0 ? readFailed(url) : null;
      if (why) fail(url, why);
      else changedNow.push(named(url));
    }
  }
  const newNow: ChangedPage[] = [];
  for (const page of found) {
    const why = readFailed(page.url);
    if (why) fail(page.url, why);
    else newNow.push(page);
  }
  // Pages found by the links of those read, as far as the person chose to follow links.
  const listedNew = new Set(found.map((page) => pageKey(page.url)));
  for (const page of final?.pages ?? []) {
    const key = pageKey(page.url);
    if (known.has(key) || listedNew.has(key) || page.state.kind !== 'added') continue;
    newNow.push(named(page.url));
  }
  const cut = <T>(list: T[]) => list.slice(0, MAX_LISTED_CHANGES);
  return {
    packId: game.packId,
    at: new Date().toISOString(),
    way: game.way,
    changed: cut(changedNow),
    new: cut(newNow),
    gone: cut(gone.map(named)),
    unchanged,
    failed: cut(failed),
    ...(stopped ? { stopped } : {}),
  };
}

// ---------------------------------------------------------------------------
// Kept on this device

interface ChangesState {
  /** What the last check of each game found, by game id, once read. */
  byPack: Record<string, ChangesFound | null>;
}

export const useImportChanges = create<ChangesState>()(() => ({ byPack: {} }));

/** What a check found as it was kept, checked; null when it is not one. */
export function keptChanges(value: unknown): ChangesFound | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Partial<ChangesFound>;
  const pages = (list: unknown): ChangedPage[] =>
    Array.isArray(list)
      ? list
          .filter(
            (one): one is ChangedPage =>
              typeof (one as ChangedPage | null)?.url === 'string' &&
              typeof (one as ChangedPage).title === 'string',
          )
          .slice(0, MAX_LISTED_CHANGES)
          .map(({ url, title }) => ({ url, title }))
      : [];
  if (
    typeof v.packId !== 'string' ||
    typeof v.at !== 'string' ||
    (v.way !== 'revisions' && v.way !== 'conditional' && v.way !== 'every-page') ||
    typeof v.unchanged !== 'number'
  ) {
    return null;
  }
  return {
    packId: v.packId,
    at: v.at,
    way: v.way,
    changed: pages(v.changed),
    new: pages(v.new),
    gone: pages(v.gone),
    unchanged: Math.max(0, Math.floor(v.unchanged)),
    failed: Array.isArray(v.failed)
      ? v.failed
          .filter(
            (one): one is UncheckedPage =>
              typeof (one as Partial<UncheckedPage> | null)?.url === 'string' &&
              typeof (one as Partial<UncheckedPage>).message === 'string',
          )
          .slice(0, MAX_LISTED_CHANGES)
          .map(({ url, title, message }) => ({
            url,
            title: typeof title === 'string' ? title : url,
            message,
          }))
      : [],
    ...(typeof v.stopped === 'string' ? { stopped: v.stopped } : {}),
  };
}

/** Reads what the last check of a game found, once. */
export async function loadChanges(packId: string): Promise<ChangesFound | null> {
  const known = useImportChanges.getState().byPack;
  if (packId in known) return known[packId] ?? null;
  const value = await progressStore()
    .getSetting(SETTINGS.importChanges(packId))
    .catch((): unknown => null);
  const found = keptChanges(value);
  useImportChanges.setState((s) => ({ byPack: { ...s.byPack, [packId]: found } }));
  return found;
}

/** Keeps what a check of a game found, for its Overview and Activity. */
export async function keepChanges(found: ChangesFound): Promise<void> {
  useImportChanges.setState((s) => ({ byPack: { ...s.byPack, [found.packId]: found } }));
  await progressStore()
    .putSetting(SETTINGS.importChanges(found.packId), found)
    .catch(() => undefined);
}

/** Takes the pages left out off the list of pages gone of what a check found, once the person left them out. */
export async function forgetGone(packId: string, urls: readonly string[]): Promise<void> {
  const found = await loadChanges(packId);
  if (!found) return;
  const out = new Set(urls.map(pageKey));
  await keepChanges({ ...found, gone: found.gone.filter((page) => !out.has(pageKey(page.url))) });
}
