/**
 * Finding a game's sources by its name from a site rules file (its `find`
 * section, see `siteRules.ts` and the guide): the site-neutral pieces an
 * importer builds its finders from (`SiteFinder` of `finding.ts`). Nothing
 * in a file is ever run.
 *
 * - {@link writtenName} writes a typed name as an address of the file holds
 *   it (`written`), and {@link findAddressFor} puts it in the address.
 * - {@link fixedFoundEntries} are what a file whose `site.game` names its
 *   game holds, known without any request: the start of each of its parts.
 * - {@link guessedEntries} are the addresses its ways `from: "name"` make.
 * - A search or list page read in the app's window is read by
 *   {@link FOUND_LINKS_READER}, a fixed reader given the way's selectors:
 *   the links `links` finds once the page has loaded, each with its address
 *   as the browser resolves it and its words, and the address of the link
 *   `next` finds. An importer that reads the page by itself hands over the
 *   same {@link FoundLinks}, read with its own HTML parser.
 * - {@link readFoundLinks} turns what either hands over into found entries:
 *   the links on the site's hosts whose path fits `include`, once each.
 */

import {
  MAX_FOUND_ENTRIES,
  MAX_FOUND_NAME_CHARS,
  MAX_FOUND_OTHER_NAMES,
  MAX_GUESSES,
  findName,
  foundEntryOf,
  type FoundEntry,
  type FoundHolds,
} from './finding';
import { patternMatches, piecesOf, selectorProblem } from './sitePatterns';
import {
  FIND_NAME_MARK,
  type FindWay,
  type FindWritten,
  type SiteFile,
  type SiteFind,
} from './siteRules';
import type { ReadingWay } from './fetching';

/** The mark of what a reader of a search or list page hands over (`FoundLinks.atlasFoundLinks`). */
export const FOUND_LINKS_FORMAT = 1;
/** Links the reader of a search or list page takes at most. */
export const MAX_FOUND_LINKS = 2000;
/** The longest address it takes. */
export const MAX_FOUND_LINK_CHARS = 2048;
/** The most characters of a link's words it takes. */
export const MAX_FOUND_LINK_WORDS = 200;
/** How long the reader waits for a link once the page has loaded, in milliseconds of the page's clock. */
export const FOUND_LINKS_EMPTY_WAIT_MS = 15_000;

/** One link of a search or list page, as a reader hands it over. */
export interface FoundLink {
  /** Its address, as the browser resolves it (or the page's address resolves it). */
  href: string;
  /** Its words, or those of the element `name` finds inside it. */
  words: string;
}

/** What a reader of a search or list page hands over. */
export interface FoundLinks {
  atlasFoundLinks: typeof FOUND_LINKS_FORMAT;
  links: FoundLink[];
  /** The address of the link `next` finds, when the way names one and the page has it. */
  next: string | null;
}

/** What the reader of a search or list page is given: the selectors of the way. */
export interface FoundLinksSpec {
  links: string;
  name?: string;
  next?: string;
}

/**
 * The reader of a search or list page, as the source of a function of one
 * argument (the spec): run in the page, it returns {@link FoundLinks}, or
 * null while the page is loading, or has no link `links` finds and has not
 * been open for {@link FOUND_LINKS_EMPTY_WAIT_MS} since it loaded (a page
 * whose search found nothing hands over no links then). It changes nothing
 * in the page, presses nothing and makes no request. Plain JavaScript,
 * exactly as the page receives it.
 */
export const FOUND_LINKS_READER = String.raw`(spec) => {
  const win = window;
  const doc = win.document;
  if (!doc || doc.readyState === 'loading') return null;
  const clock = win.performance;
  const settled =
    doc.readyState === 'complete' &&
    (!clock || typeof clock.now !== 'function' || clock.now() >= ${FOUND_LINKS_EMPTY_WAIT_MS});
  const words = (el) =>
    String((el && el.textContent) || '').replace(/\s+/g, ' ').trim().slice(0, ${MAX_FOUND_LINK_WORDS});
  const address = (value) =>
    typeof value === 'string' && value.length > 0 && value.length <= ${MAX_FOUND_LINK_CHARS} ? value : null;
  const links = [];
  for (const link of Array.from(doc.querySelectorAll(spec.links)).slice(0, ${MAX_FOUND_LINKS})) {
    const href = address(link.href);
    if (!href) continue;
    const named = spec.name ? link.querySelector(spec.name) : null;
    links.push({ href, words: words(named || link) });
  }
  const after = spec.next ? doc.querySelector(spec.next) : null;
  const next = after ? address(after.href) : null;
  if (links.length === 0 && !settled) return null;
  return { atlasFoundLinks: 1, links, next };
}`;

/** The spec of a search or list way, or null for a way without links or whose selectors do not pass the checker. */
export function foundLinksSpec(way: FindWay): FoundLinksSpec | null {
  if (way.from === 'name' || way.links === undefined) return null;
  const next = way.from === 'list' ? way.next : undefined;
  if (
    [way.links, way.name, next].some((one) => one !== undefined && selectorProblem(one) !== null)
  ) {
    return null;
  }
  return {
    links: way.links,
    ...(way.name ? { name: way.name } : {}),
    ...(next ? { next } : {}),
  };
}

/** The window reader of a search or list way: {@link FOUND_LINKS_READER} with its spec, or null. */
export function foundLinksReader(way: FindWay): string | null {
  const spec = foundLinksSpec(way);
  if (!spec) return null;
  const text = JSON.stringify(spec).replace(/</gu, '\\u003c').replace(/>/gu, '\\u003e');
  return `() => (${FOUND_LINKS_READER})(${text})`;
}

const linkWords = (value: unknown): string =>
  typeof value === 'string'
    ? value.replace(/\s+/gu, ' ').trim().slice(0, MAX_FOUND_LINK_WORDS)
    : '';

/** What a reader of a search or list page handed over, checked; null when it is not that. */
export function foundLinksOf(value: unknown): FoundLinks | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.atlasFoundLinks !== FOUND_LINKS_FORMAT || !Array.isArray(record.links)) return null;
  const links: FoundLink[] = [];
  for (const one of record.links.slice(0, MAX_FOUND_LINKS) as unknown[]) {
    if (typeof one !== 'object' || one === null) continue;
    const { href, words } = one as Record<string, unknown>;
    if (typeof href !== 'string' || href === '' || href.length > MAX_FOUND_LINK_CHARS) continue;
    links.push({ href, words: linkWords(words) });
  }
  const next =
    typeof record.next === 'string' &&
    record.next !== '' &&
    record.next.length <= MAX_FOUND_LINK_CHARS
      ? record.next
      : null;
  return { atlasFoundLinks: FOUND_LINKS_FORMAT, links, next };
}

// ---------------------------------------------------------------------------
// Names in addresses

/**
 * A typed name as an address holds it (see `written` in the guide): the
 * name trimmed, its accents taken off, the signs of `drop` taken out, cut
 * into words at every other character that is no letter or digit, the
 * words of `leaveOut` left out (unless that leaves none), lower case with
 * `lower`, each word written as an address writes it and the words joined
 * by `join`. Without `written`, the whole name as an address writes it (a
 * space as `%20`). Null for a name with no letter or digit, or one longer
 * than {@link MAX_FOUND_NAME_CHARS} once written.
 */
export function writtenName(typed: string, written?: FindWritten): string | null {
  const name = findName(typed);
  if (!/[\p{L}\p{N}]/u.test(name)) return null;
  if (!written) {
    const whole = encodeURIComponent(name);
    return whole.length <= MAX_FOUND_NAME_CHARS * 3 ? whole : null;
  }
  let plain = name.normalize('NFKD').replace(/\p{M}+/gu, '');
  for (const sign of written.drop ?? '') plain = plain.split(sign).join('');
  const words = plain.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '');
  const leave = new Set(written.leaveOut ?? []);
  const kept = words.filter((word) => !leave.has(word.toLocaleLowerCase('en')));
  const chosen = (kept.length > 0 ? kept : words).map((word) =>
    encodeURIComponent(written.lower ? word.toLocaleLowerCase('en') : word),
  );
  if (chosen.length === 0) return null;
  const text = chosen.join(written.join);
  return text.length <= MAX_FOUND_NAME_CHARS * 3 ? text : null;
}

/** A host name's first part as a name may make it: letters, digits and inner dashes. */
const HOST_LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/u;

/**
 * The full `https:` address an address of `find` makes for a typed name
 * (`written` as {@link writtenName} takes it), a path read on `host`, the
 * site's first host; null when the name cannot be written so, or makes no
 * address (a name in a host that is no host name, say). An address
 * without `{name}` (a list page's) is the address itself.
 */
export function findAddressFor(
  address: string,
  typed: string,
  written: FindWritten | undefined,
  host: string,
): string | null {
  let filled = address;
  if (address.includes(FIND_NAME_MARK)) {
    const name = writtenName(typed, written);
    if (name === null) return null;
    if (address.startsWith(`https://${FIND_NAME_MARK}.`) && !HOST_LABEL.test(name)) return null;
    filled = address.replace(FIND_NAME_MARK, name);
  }
  try {
    const url = new URL(filled, `https://${host}/`);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** A host without `www.`, of an https address without a name, password or port; null for anything else. */
function hostOf(text: string): string | null {
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    return url.hostname.toLowerCase().replace(/^www\./u, '');
  } catch {
    return null;
  }
}

/** A regular expression's text for `text` as it stands. */
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/**
 * Whether `url` is an address a search way makes: its `address`, with any
 * name in place of `{name}`, its path and query as the address writes
 * them, on one of `hosts` (on its own host for a full address). A
 * fragment is ignored. Never throws.
 */
export function isSearchAddress(address: string, url: string, hosts: readonly string[]): boolean {
  const host = hostOf(url);
  if (host === null || !hosts.includes(host)) return false;
  const mark = 'atlasfoundnamemark';
  let template: URL;
  let given: URL;
  try {
    template = new URL(address.replace(FIND_NAME_MARK, mark), `https://${hosts[0] ?? host}/`);
    given = new URL(url);
  } catch {
    return false;
  }
  // A path is the search of every host of the site; a full address, of its own host.
  const templateHost = template.hostname.toLowerCase().replace(/^www\./u, '');
  if (!address.startsWith('/') && templateHost !== host) return false;
  const [before, after] = `${template.pathname}${template.search}`.split(mark);
  if (after === undefined) return false;
  const pattern = new RegExp(`^${escaped(before!)}[^/?#&]+${escaped(after)}$`, 'u');
  return pattern.test(`${given.pathname}${given.search}`);
}

/**
 * Whether `url` is an address of a list way: its first page (`address`,
 * on any of `hosts` for a path, on its own host for a full address), or,
 * for a list that follows its next page, any address on one of `hosts`.
 * A fragment is ignored. Never throws.
 */
export function isListAddress(way: FindWay, url: string, hosts: readonly string[]): boolean {
  const host = hostOf(url);
  if (host === null || !hosts.includes(host)) return false;
  if (way.from === 'list' && way.next !== undefined) return true;
  try {
    const first = new URL(way.address, `https://${hosts[0] ?? host}/`);
    const given = new URL(url);
    return (
      (way.address.startsWith('/') || hostOf(first.href) === host) &&
      first.pathname === given.pathname &&
      first.search === given.search
    );
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Entries

/** Whether a part's start holds no piece, so that it is one address. */
const isOneAddress = (start: string) => piecesOf(start).pieces.length === 0 && !/[{}]/u.test(start);

/**
 * What a site file whose `site.game` names its game holds, known without
 * any request: one entry for each of its parts whose start is one address
 * (a path read on the site's first host; `/` for a part with no start),
 * named by the game, of the part's type, and titled by the part's name or
 * the site's. Each is found by the file's other names of the game too
 * (`site.otherNames`, as {@link FoundEntry.otherNames}: kept apart from
 * `search`, whose length is limited, so a long list never costs an entry).
 * `usable` says which parts count (the importer's own say: a part it
 * reads), by index. None for a file that names no game.
 */
export function fixedFoundEntries(
  file: SiteFile,
  usable: (index: number) => boolean = () => true,
): FoundEntry[] {
  const game = file.site.game;
  if (game === undefined) return [];
  const otherNames = file.site.otherNames?.slice(0, MAX_FOUND_OTHER_NAMES);
  const out: FoundEntry[] = [];
  const seen = new Set<string>();
  file.parts.forEach((part, index) => {
    const start = part.start ?? '/';
    if (!usable(index) || !isOneAddress(start)) return;
    let address: string;
    try {
      address = new URL(start, `https://${file.site.hosts[0]!}/`).href;
    } catch {
      return;
    }
    const entry = foundEntryOf({
      name: game,
      address,
      holds: part.type,
      title: part.name ?? file.site.name,
      ...(otherNames && otherNames.length > 0 ? { otherNames } : {}),
    });
    const key = entry ? `${entry.holds}\n${entry.address}` : '';
    if (!entry || seen.has(key)) return;
    seen.add(key);
    out.push(entry);
  });
  return out;
}

/** The ways of a `find` section that make an address from the name, in order. */
export const nameWays = (find: SiteFind | undefined): FindWay[] =>
  (find?.ways ?? []).filter((way) => way.from === 'name');

/**
 * The addresses the ways `from: "name"` of a `find` section make for a
 * typed name, in the section's order, each named as typed: none is asked
 * for. A path is read on `host`. `keep` says which the importer reads (an
 * address of a host its reader reads, say). At most {@link MAX_GUESSES}.
 */
export function guessedEntries(
  find: SiteFind | undefined,
  typed: string,
  host: string,
  keep: (address: string, way: FindWay) => boolean = () => true,
): FoundEntry[] {
  const name = findName(typed);
  if (name === '') return [];
  const out: FoundEntry[] = [];
  for (const way of nameWays(find)) {
    if (out.length >= MAX_GUESSES) break;
    const address = findAddressFor(way.address, name, way.written, host);
    if (address === null || !keep(address, way)) continue;
    const entry = foundEntryOf({ name, address, holds: way.holds });
    if (entry && !out.some((one) => one.address === entry.address && one.holds === entry.holds)) {
      out.push(entry);
    }
  }
  return out;
}

/** What a search or list page held: its entries, its next page, and the links left out. */
export interface FoundLinksRead {
  entries: FoundEntry[];
  next?: string;
  /** Links on another host, whose path fits no pattern of `include`, the importer does not read, or without words. */
  other: number;
}

/**
 * The entries of a search or list page, from what its reader handed over:
 * each link on one of `hosts` whose path fits a pattern of the way's
 * `include` (any path without it) and that `keep` takes, at its address
 * without a fragment, named by its words, holding what the way holds,
 * once each; at most {@link MAX_FOUND_ENTRIES}. With the way's `append`,
 * the address is the link's without its query, that path added to its
 * own, and the entry says it is not checked. For a list that follows its
 * next page, `next` is the address of the link `next` found, on one of
 * `hosts` and not this page (`pageUrl`).
 */
export function readFoundLinks(
  way: FindWay,
  given: FoundLinks,
  hosts: readonly string[],
  pageUrl: string,
  keep: (address: string) => boolean = () => true,
): FoundLinksRead {
  const read: FoundLinksRead = { entries: [], other: 0 };
  const seen = new Set<string>();
  const holds: FoundHolds = way.holds;
  const append = way.from === 'name' ? undefined : way.append;
  for (const link of given.links) {
    if (read.entries.length >= MAX_FOUND_ENTRIES) break;
    let url: URL;
    try {
      url = new URL(link.href, pageUrl);
    } catch {
      read.other++;
      continue;
    }
    url.hash = '';
    const host = hostOf(url.href);
    const fits =
      host !== null &&
      hosts.includes(host) &&
      (way.include === undefined || way.include.some((p) => patternMatches(p, url.pathname)));
    if (fits && append !== undefined) {
      url.search = '';
      url.pathname = `${url.pathname.replace(/\/+$/u, '')}/${append}`;
    }
    const entry =
      fits && keep(url.href)
        ? foundEntryOf({
            name: link.words,
            address: url.href,
            holds,
            ...(append === undefined ? {} : { unchecked: true }),
          })
        : null;
    if (!entry) {
      read.other++;
      continue;
    }
    if (seen.has(entry.address)) continue;
    seen.add(entry.address);
    read.entries.push(entry);
  }
  if (way.from === 'list' && way.next !== undefined && given.next) {
    try {
      const next = new URL(given.next, pageUrl);
      next.hash = '';
      const host = hostOf(next.href);
      if (host !== null && hosts.includes(host) && next.href !== new URL(pageUrl).href) {
        read.next = next.href;
      }
    } catch {
      // No next page.
    }
  }
  return read;
}

/**
 * The way of reading a search or list page of a file follows, from the
 * ways its part reads the site in, the first first: `fetch` (by itself) or
 * `window`; null when it offers neither (only "As I browse", which reads
 * no page on its own).
 */
export function findReadingWay(ways: readonly ReadingWay[]): 'fetch' | 'window' | null {
  return ways.find((way): way is 'fetch' | 'window' => way === 'fetch' || way === 'window') ?? null;
}
