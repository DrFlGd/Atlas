/**
 * Reading pages without opening them: for an importer whose site offers
 * its text to programs (an API, a feed, plain pages), the app fetches the
 * addresses the importer names itself, and the importer never sees a
 * browser. This is the polite way to read many pages of a site:
 *
 * - The app asks only when the person asked for the pages, one page at a
 *   time, with a pause between requests ({@link FETCH_PAUSE_MS}) and
 *   between pages. A go reads the pages the person ticked (a section, or
 *   a whole wiki), and the pages they link to when the person chose that,
 *   with no page limit: the person watches the count and stops it.
 * - Every request names the app (`Atlas/<version>`) and carries no cookies
 *   and no sign-in; the app never pretends to be a browser.
 * - The site's `robots.txt` is read first, once per site in a go (and in a
 *   session of games added one at a time), and an address it does not
 *   allow for `Atlas` is never asked for, unless the site's own
 *   permission, recorded in a file of the person's, covers it
 *   (`SiteInfo.permission`, see {@link fetchVerdict}).
 * - An address the site's rules file keeps the app off
 *   (`SiteInfo.keepOff`) is never asked for, nor opened in a window, and
 *   no permission changes that.
 * - An answer with an error code, or no answer, is handled by its rule
 *   (see `answers.ts`): the page is skipped, asked for again after a
 *   wait, the session waits and asks again, or the session stops. Only
 *   429 and 503 stop a session by default, after a few tries; a page
 *   that asks to confirm the reader is a person always stops it, and
 *   nothing is ever tried around it.
 * - A page read at one of its anchors (an address with a fragment, `#…`),
 *   for which the importer names that page without its fragment, is asked
 *   for once in a go, and once in a session of games added one at a time:
 *   its other anchors are read from the answer kept then (the games of a
 *   list page that are each an anchor on it, say). Only an answer that
 *   does not refuse is kept, and only until the go or the session ends.
 *
 * Only an app that downloads map images can fetch pages; an importer that
 * reads this way fails plainly in one that cannot.
 */

import { answerSaid } from './answers';
import { addressBegins } from './sitePatterns';
import type { SiteInfo } from './sites';

/** Addresses one page may need at most. */
export const MAX_PAGE_FETCHES = 4;
/** Addresses one page may need at most after the first ones were fetched (`PageFetch.more`). */
export const MAX_MORE_FETCHES = 20;
/** The pause before each request after the first, and between pages. */
export const FETCH_PAUSE_MS = 2000;
/** Text longer than this is cut off by the app. */
export const MAX_FETCHED_CHARS = 8 * 1024 * 1024;
/** The product token robots.txt rules are matched against. */
export const ROBOTS_AGENT = 'Atlas';

/** How an importer has its pages fetched. */
export interface PageFetch {
  /**
   * The addresses to fetch for the page at `url`, in order: the page
   * itself, or the site's API for it. At most {@link MAX_PAGE_FETCHES}, each
   * a web address on the same site. An empty list means the importer cannot
   * read that page. Must not throw.
   */
  addresses(url: string): string[];
  /**
   * Optional: whether the page at `url` is opened in a window of the app
   * instead, though the importer has its other pages fetched. For a site
   * that asks its readers to confirm they are a person: only the person can
   * do that, in the window, and the app never does it for them. The page is
   * then read there by the `pageReader` beside this `fetch` (which must
   * give what `convert` expects, {@link FetchedPages}), under the limits of
   * pages opened in a window. Must not throw.
   */
  inWindow?(url: string): boolean;
  /**
   * Optional: more addresses to fetch for the page at `url`, once those
   * {@link addresses} named were fetched (`fetched`, every answer in
   * order), such as the sitemaps a sitemap index lists. Asked once; at
   * most {@link MAX_MORE_FETCHES}, each a web address on the same site,
   * fetched one at a time with the pause, as the first ones were, and
   * handed to `convert` after them. None means nothing more. Must not throw.
   */
  more?(url: string, fetched: readonly FetchedPage[]): string[];
  /**
   * Optional: how "Check for changes" asks the site which of its pages
   * changed, many pages in one request, instead of asking for each page
   * (a MediaWiki wiki's revision ids, see {@link PageRevisions}). Without
   * it, each page is asked for again with what the site said of it last
   * time (`If-None-Match`, `If-Modified-Since`), where its rules file
   * allows that, or read again and compared.
   */
  revisions?: PageRevisions;
}

/** Pages one request of {@link PageRevisions} asks about at most (MediaWiki's API takes 50 titles). */
export const MAX_REVISION_PAGES = 50;
/** The longest revision a site's answer may give for a page; a longer one counts as none. */
export const MAX_REVISION_CHARS = 200;

/** The revision of a page as its site gives it: an id that changes with every edit, and when. */
export interface PageRevision {
  /** The site's id of the page's latest revision. */
  revision: string;
  /** When that revision was made (ISO time), when the site says. */
  changedAt?: string;
  /** When anything shown on the page last changed (MediaWiki's `touched`), when the site says. */
  touched?: string;
}

/** What a site said of one page asked about: its revision, or that it has no such page. */
export type RevisionAnswer = PageRevision | 'gone';

/**
 * How an importer asks a site for the revisions of many pages at once,
 * for "Check for changes": the app asks the address {@link address}
 * names as it asks for any page (the site's rules file, `robots.txt`,
 * the pause, the app's own name, the rules of its answers), and the
 * importer reads the answer ({@link read}). A page whose revision is not
 * the one read last time changed and is read again; a page the site says
 * it does not have is gone (the app asks the person before it leaves
 * anything out). None of it may throw.
 */
export interface PageRevisions {
  /**
   * The address that asks about these pages (at most
   * {@link MAX_REVISION_PAGES}, each a page address the importer reads),
   * on the same site; null when they cannot be asked about together, or at
   * all (the app then asks for each page).
   */
  address(urls: readonly string[]): string | null;
  /**
   * What the answer to {@link address} says of each page asked about, by
   * the address it was asked under. A page left out is not known: the app
   * asks for it on its own.
   */
  read(answer: FetchedPage, urls: readonly string[]): Record<string, RevisionAnswer>;
  /**
   * Optional: the revision of a page as its answers say, when it was read
   * (MediaWiki's `action=parse` gives its `revid`), kept for the next
   * check. Null when they do not say.
   */
  ofPage?(url: string, fetched: readonly FetchedPage[]): PageRevision | null;
}

/** A revision as an importer gave it, checked; null when it is not one. */
export function pageRevisionOf(value: unknown): PageRevision | null {
  if (typeof value !== 'object' || value === null) return null;
  const { revision, changedAt, touched } = value as Record<string, unknown>;
  const text = typeof revision === 'number' ? String(revision) : revision;
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_REVISION_CHARS) return null;
  const time = (at: unknown) =>
    typeof at === 'string' && at.length <= 40 && !Number.isNaN(Date.parse(at))
      ? new Date(at).toISOString()
      : null;
  const when = time(changedAt);
  const shown = time(touched);
  return {
    revision: text.trim(),
    ...(when ? { changedAt: when } : {}),
    ...(shown ? { touched: shown } : {}),
  };
}

/** The address that asks about the revisions of `urls`, as the importer names it; null when none. */
export function revisionsAddress(
  fetch: PageFetch | undefined,
  urls: readonly string[],
): string | null {
  if (!fetch?.revisions || urls.length === 0 || urls.length > MAX_REVISION_PAGES) return null;
  try {
    const address = fetch.revisions.address(urls);
    return typeof address === 'string' && address.trim() ? address.trim() : null;
  } catch {
    return null;
  }
}

/**
 * What an answer about revisions says of each page asked about, as the
 * importer reads it, checked: only the pages asked about, each a revision
 * or `gone`. Nothing when the importer fails.
 */
export function readRevisions(
  fetch: PageFetch | undefined,
  answer: FetchedPage,
  urls: readonly string[],
): Map<string, RevisionAnswer> {
  const known = new Map<string, RevisionAnswer>();
  if (!fetch?.revisions) return known;
  let read: unknown;
  try {
    read = fetch.revisions.read(answer, urls);
  } catch {
    return known;
  }
  if (typeof read !== 'object' || read === null) return known;
  for (const url of urls) {
    const said: unknown = (read as Record<string, unknown>)[url];
    if (said === 'gone') known.set(url, 'gone');
    else {
      const revision = pageRevisionOf(said);
      if (revision) known.set(url, revision);
    }
  }
  return known;
}

/** The revision of a page read, as its importer reads it from the answers; null when none. */
export function revisionOfPage(
  fetch: PageFetch | undefined,
  url: string,
  fetched: readonly FetchedPage[],
): PageRevision | null {
  if (!fetch?.revisions?.ofPage) return null;
  try {
    return pageRevisionOf(fetch.revisions.ofPage(url, fetched));
  } catch {
    return null;
  }
}

/**
 * How the pages of a site are read, as the person chose for it among the
 * ways its importer offers (see `SiteInfo` in the contract):
 *
 * - `fetch`, "By itself": the app fetches the addresses `fetch.addresses`
 *   names, as described above.
 * - `window`, "In a window of this app": each page is opened in the app's
 *   visible window, kept for a go, and read there by the importer's
 *   `pageReader`, for a site that shows its pages only to a person.
 * - `browse`, "As I browse" ("browse and keep"): the app opens one page in
 *   its window and the person browses the site there themselves; the app
 *   keeps each page they open that the importer's `browseReader` reads
 *   (an article page), once, and never opens or fetches a page by itself.
 *   There is no go and no pause: the person goes from page to page.
 */
export type ReadingWay = 'fetch' | 'window' | 'browse';

/** Every way of reading, in the order the app offers them. */
export const READING_WAYS: readonly ReadingWay[] = ['fetch', 'window', 'browse'];

export const isReadingWay = (value: unknown): value is ReadingWay =>
  typeof value === 'string' && (READING_WAYS as readonly string[]).includes(value);

/** Whether a part of an importer that fetches its pages has the page at `url` opened in a window instead. */
export function readsInWindow(fetch: PageFetch | undefined, url: string): boolean {
  if (!fetch?.inWindow) return false;
  try {
    return fetch.inWindow(url);
  } catch {
    return false;
  }
}

/** One answer, as the app hands it to `convert`. */
export interface FetchedPage {
  /** The address asked for. */
  url: string;
  /** Where the answer came from, after redirects on the same site. */
  finalUrl: string;
  status: number;
  /** The `Content-Type`, lowercase, without parameters; empty when absent. */
  contentType: string;
  /** The body as text (UTF-8), cut at {@link MAX_FETCHED_CHARS}. */
  text: string;
}

/** The page data of a page read by fetching: every answer, in order. */
export interface FetchedPages {
  fetched: FetchedPage[];
}

/** Whether `value` has the shape of {@link FetchedPages}. */
export function isFetchedPages(value: unknown): value is FetchedPages {
  if (typeof value !== 'object' || value === null) return false;
  const fetched = (value as { fetched?: unknown }).fetched;
  return (
    Array.isArray(fetched) &&
    fetched.every(
      (page: unknown) =>
        typeof page === 'object' &&
        page !== null &&
        typeof (page as FetchedPage).url === 'string' &&
        typeof (page as FetchedPage).finalUrl === 'string' &&
        typeof (page as FetchedPage).status === 'number' &&
        typeof (page as FetchedPage).contentType === 'string' &&
        typeof (page as FetchedPage).text === 'string',
    )
  );
}

/**
 * What an answer that asks to slow down (429) or says the site is not
 * serving (503) says, with its code; null for any other answer. A
 * `Retry-After` header on any other answer (a 200, say) says nothing
 * here. What the app does after such an answer, and after any other error
 * code, is the answer's rule (see `answers.ts`): by default it pauses the
 * session and asks again, and stops after a few tries.
 */
export function refusalOf(status: number, _retryAfter: string | null = null): string | null {
  if (status === 429 || status === 503) {
    return `${answerSaid({ status, retryAfter: null, personCheck: false, networkError: null })}.`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// robots.txt (RFC 9309)

interface Group {
  agents: string[];
  rules: Rule[];
  crawlDelay: number | null;
}

interface Rule {
  allow: boolean;
  /** The path pattern, with `*` and a final `$`. */
  path: string;
}

/** The rules of a robots.txt that apply to one agent. */
export interface RobotsRules {
  rules: Rule[];
  /** The site's `Crawl-delay` for the agent, in seconds, if it gives one. */
  crawlDelay: number | null;
}

/** Nothing disallowed: no robots.txt, or one that says nothing to this agent. */
export const ALLOW_ALL: RobotsRules = { rules: [], crawlDelay: null };
/** Everything disallowed. */
export const DISALLOW_ALL: RobotsRules = {
  rules: [{ allow: false, path: '/' }],
  crawlDelay: null,
};

/**
 * The rules of a robots.txt for `agent` (case-insensitive): the groups that
 * name it, or else the `*` groups. Groups that name the agent are merged.
 */
export function robotsRules(text: string, agent: string = ROBOTS_AGENT): RobotsRules {
  const wanted = agent.toLowerCase();
  const groups: Group[] = [];
  let current: Group | null = null;
  let inRules = false;
  for (const raw of text.split(/\r\n|\r|\n/u)) {
    const line = raw.replace(/#.*$/u, '').trim();
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === 'user-agent') {
      if (!current || inRules) {
        current = { agents: [], rules: [], crawlDelay: null };
        groups.push(current);
        inRules = false;
      }
      current.agents.push(value.toLowerCase());
    } else if (current && (key === 'allow' || key === 'disallow')) {
      inRules = true;
      // An empty Disallow allows everything; it adds no rule.
      if (value) current.rules.push({ allow: key === 'allow', path: value });
    } else if (current && key === 'crawl-delay') {
      inRules = true;
      const delay = Number(value);
      if (Number.isFinite(delay) && delay >= 0) current.crawlDelay = delay;
    }
  }
  const named = groups.filter((g) => g.agents.includes(wanted));
  const chosen = named.length > 0 ? named : groups.filter((g) => g.agents.includes('*'));
  return {
    rules: chosen.flatMap((g) => g.rules),
    crawlDelay: chosen.reduce<number | null>(
      (most, g) => (g.crawlDelay === null ? most : Math.max(most ?? 0, g.crawlDelay)),
      null,
    ),
  };
}

const patternMatches = (pattern: string, path: string): boolean => {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const regex = body
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/gu, '\\$&'))
    .join('.*');
  return new RegExp(`^${regex}${anchored ? '$' : ''}`, 'u').test(path);
};

/**
 * Whether the rules allow `url`: the longest matching rule wins, and Allow
 * wins a tie. The path is matched with its query, as the RFC says.
 */
export function robotsAllows(rules: RobotsRules, url: string): boolean {
  let path: string;
  try {
    const parsed = new URL(url);
    path = `${parsed.pathname}${parsed.search}`;
  } catch {
    return false;
  }
  if (path === '/robots.txt') return true;
  let best: Rule | null = null;
  for (const rule of rules.rules) {
    if (!patternMatches(rule.path, path)) continue;
    if (
      !best ||
      rule.path.length > best.path.length ||
      (rule.path.length === best.path.length && rule.allow)
    ) {
      best = rule;
    }
  }
  return best?.allow ?? true;
}

/**
 * The rules to follow after asking for a site's robots.txt: its rules when
 * it answered, none when it has none (404, 410 and other 4xx answers, as
 * the RFC says), and everything disallowed when it could not be read (5xx,
 * or no answer). A refusal ({@link refusalOf}) stops the go before that.
 */
export function rulesFromAnswer(
  answer: { status: number; text: string } | null,
  agent: string = ROBOTS_AGENT,
): RobotsRules {
  if (!answer || answer.status >= 500) return DISALLOW_ALL;
  if (answer.status >= 400) return ALLOW_ALL;
  if (answer.status >= 200 && answer.status < 300) return robotsRules(answer.text, agent);
  return DISALLOW_ALL;
}

// ---------------------------------------------------------------------------
// What a site's rules file says of the addresses the app opens on its own

/** What a site's rules file says of the addresses this app opens on its own (see `SiteInfo`). */
export type SiteLimits = Pick<
  SiteInfo,
  'keepOff' | 'permission' | 'pauseMs' | 'answers' | 'conditionalRequests'
>;

/**
 * Whether the site's rules file keeps this app off `address`: it never
 * opens it on its own, by fetching it or in its window. Matched as a
 * `Disallow` line of a `robots.txt` matches, on its path and query (see
 * `addressBegins`).
 */
export function keptOff(limits: SiteLimits | null | undefined, address: string): boolean {
  return addressBegins(limits?.keepOff ?? [], address);
}

/**
 * Whether this app reads `address` by itself (`fetch`), from the site's
 * live `robots.txt` (`robots`) and what its rules file says (`limits`):
 *
 * - `kept-off`: the file keeps the app off it; nothing else counts.
 * - `read`: `robots.txt` allows it.
 * - `permission`: `robots.txt` does not allow it, and the site's
 *   permission the file records covers it, so it is read.
 * - `robots`: `robots.txt` does not allow it, and no permission covers
 *   it (`permission` says whether the file records one at all).
 *
 * Only the reading by itself asks this; nothing here changes who the app
 * says it is, its pause, or what it does when the site answers with an
 * error (`reading.answers`).
 */
export function fetchVerdict(
  robots: RobotsRules,
  limits: SiteLimits | null | undefined,
  address: string,
): { verdict: 'kept-off' | 'read' | 'permission' } | { verdict: 'robots'; permission: boolean } {
  if (keptOff(limits, address)) return { verdict: 'kept-off' };
  if (robotsAllows(robots, address)) return { verdict: 'read' };
  const permission = limits?.permission;
  if (permission && addressBegins(permission.allows, address)) return { verdict: 'permission' };
  return { verdict: 'robots', permission: permission !== undefined };
}
