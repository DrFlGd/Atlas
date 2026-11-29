/**
 * Finding a game's sources by its name (see {@link AtlasImporter.finders}):
 * what an importer says about how a game is found on each site it reads,
 * and the plain functions the app matches a typed name with.
 *
 * A {@link SiteFinder} answers in up to four ways, each optional:
 *
 * - `entries`: what the site holds, known without any request (a site that
 *   is about one game, say);
 * - `list`: a page that lists everything the site holds. The app reads it
 *   only when the person asks, keeps what it lists on this computer, and
 *   searches what it kept from then on without touching the site;
 * - `search`: the site's own search, at an address made from the name. The
 *   app reads that one page only when the person asks this site;
 * - `guess`: addresses made from the name alone, with no request. They are
 *   not checked: the app shows them as such, and whether a game is there
 *   shows when the person adds it.
 *
 * A list or search page is read exactly as a site's list of games is
 * ({@link SiteCatalogue}): by itself with `fetch`, or in the app's window
 * with `pageReader`, with the same limits, pause and refusals. Nothing in
 * a page is pressed, and nothing of a page's own requests is read.
 *
 * An importer's lists of games ({@link cataloguesOf}) need no finder: the
 * app searches the lists it kept of them too, as maps.
 */

import type { PageFetch } from './fetching';
import type { AtlasImporter, ListingContext, ListingOutcome } from './index';

/** What a found entry is, in the app's words: a map, a wiki or a guide for a game. */
export type FoundHolds = 'map' | 'wiki' | 'guide';

export const FOUND_HOLDS: readonly FoundHolds[] = ['map', 'wiki', 'guide'];

/** Finders one importer may offer at most. */
export const MAX_FINDERS = 200;
/** Entries one finder may give at most: fixed ones, a page of a list, or a search's results. */
export const MAX_FOUND_ENTRIES = 5000;
/** Guesses one finder may make for one name. */
export const MAX_GUESSES = 6;
/** Pages of one list the app follows at most (`next` of a {@link FoundPage}), whatever a finder asks. */
export const MAX_LIST_PAGES = 40;
/** The longest name the app looks for, and the longest an entry may carry. */
export const MAX_FOUND_NAME_CHARS = 200;
/** Other names of an entry's game ({@link FoundEntry.otherNames}) the app keeps at most. */
export const MAX_FOUND_OTHER_NAMES = 200;
/** The longest other words of an entry ({@link FoundEntry.search}): an entry with longer ones is not one. */
export const MAX_FOUND_SEARCH_CHARS = 1000;
/** The longest address of an entry, a list or a search. */
export const MAX_FOUND_ADDRESS_CHARS = 2048;
/** A finder's id: lowercase letters, digits and dashes. */
export const FINDER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}$/;

/** One thing a site holds for a game. */
export interface FoundEntry {
  /** The game's name, as the site gives it; for a guess, as the person typed it. */
  name: string;
  /**
   * The address the app adds it from, a full `https:` address the
   * importer reads: a map page, a game's page, or the start page of a wiki
   * or a guide.
   */
  address: string;
  holds: FoundHolds;
  /** The entry's own name, when it is not the game's (a guide's title, say). */
  title?: string;
  /** Other words it is found by, such as short names. */
  search?: string;
  /**
   * Other names of the game it is found by as by its name, such as the
   * games of a series a wiki is about: each at most
   * {@link MAX_FOUND_NAME_CHARS}, at most {@link MAX_FOUND_OTHER_NAMES}.
   * The entry is still shown by `name`.
   */
  otherNames?: string[];
  /** The system the game is for, such as a console, when the site says so. */
  system?: string;
  /**
   * True when the site listed the game but not this address: the address
   * was made from the one it listed (a file's `append`), and whether it is
   * there shows when the person adds it. The app says so.
   */
  unchecked?: true;
}

/** What one page of a list, or of a search's results, holds. */
export interface FoundPage {
  entries: FoundEntry[];
  /**
   * The address of the list's next page, when it has one, on the same
   * site: the app reads it after the pause, up to the finder's `maxPages`.
   */
  next?: string;
}

/** Reading a list or search page: as {@link SiteCatalogue} is read. */
export interface FinderPage {
  /** Whether `url` is an address of this page (one of the list's pages, or of a search). Must not throw. */
  matches(url: string): boolean;
  /** Like {@link AtlasImporter.pageReader}; not needed with `fetch`. */
  pageReader?: string;
  /** Like {@link AtlasImporter.fetch}; then `pageReader` is not needed. */
  fetch?: PageFetch;
  waitSeconds?: number;
  /** Turns what was read into entries. Must not throw for bad data; return a failure instead. */
  convert(
    pageData: unknown,
    context: ListingContext,
  ): Promise<ListingOutcome<FoundPage>> | ListingOutcome<FoundPage>;
}

/** A site's list of everything it holds. */
export interface FinderList extends FinderPage {
  /** The address of the list's first page. */
  address: string;
  /** How many pages of it the app may follow, 1 when absent, never above {@link MAX_LIST_PAGES}. */
  maxPages?: number;
}

/** A site's own search. */
export interface FinderSearch extends FinderPage {
  /** The search address for a name, or null for a name it cannot be made from. Must not throw. */
  addressFor(name: string): string | null;
}

/** How a game is found on one site an importer reads. */
export interface SiteFinder {
  /** Stable within the importer ({@link FINDER_ID_PATTERN}): the app keeps the site's list under it. */
  id: string;
  /** The site's name, as the app says "on <site>". */
  site: string;
  /** What the site holds, each once: shown before anything is found. */
  holds: readonly FoundHolds[];
  /** One sentence about looking on this site, shown with it (what its terms say, for example). */
  notice?: string;
  entries?: readonly FoundEntry[];
  list?: FinderList;
  search?: FinderSearch;
  /** Addresses made from `name` alone, at most {@link MAX_GUESSES}. Must not throw, must make no request. */
  guess?(name: string): readonly FoundEntry[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isFunction = (value: unknown): value is (...args: never[]) => unknown =>
  typeof value === 'function';

const optionalText = (value: unknown, max: number): value is string | undefined =>
  value === undefined || (typeof value === 'string' && value.trim() !== '' && value.length <= max);

/** Whether `text` is a full `https:` address without a user name, short enough to keep. */
export function isFoundAddress(text: unknown): text is string {
  if (typeof text !== 'string' || text.length > MAX_FOUND_ADDRESS_CHARS) return false;
  try {
    const url = new URL(text);
    return url.protocol === 'https:' && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

/**
 * The other names of an entry ({@link FoundEntry.otherNames}): each text
 * trimmed, once, those empty or too long left out, at most
 * {@link MAX_FOUND_OTHER_NAMES}. Null when `value` is not a list.
 */
function otherNamesOf(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const one of value as unknown[]) {
    if (out.length >= MAX_FOUND_OTHER_NAMES) break;
    if (typeof one !== 'string') continue;
    const name = one.trim();
    if (name === '' || name.length > MAX_FOUND_NAME_CHARS || out.includes(name)) continue;
    out.push(name);
  }
  return out;
}

/**
 * `value` as a found entry, with only the fields of {@link FoundEntry};
 * null when it is not one. Of its other names, those that are not names
 * are left out; `otherNames` that is not a list makes it none.
 */
export function foundEntryOf(value: unknown): FoundEntry | null {
  if (!isObject(value)) return null;
  const { name, address, holds, title, search, otherNames, system, unchecked } = value;
  if (typeof name !== 'string' || name.trim() === '' || name.length > MAX_FOUND_NAME_CHARS) {
    return null;
  }
  if (!isFoundAddress(address)) return null;
  if (!FOUND_HOLDS.includes(holds as FoundHolds)) return null;
  if (!optionalText(title, MAX_FOUND_NAME_CHARS)) return null;
  if (!optionalText(search, MAX_FOUND_SEARCH_CHARS)) return null;
  if (!optionalText(system, 80)) return null;
  const others = otherNames === undefined ? [] : otherNamesOf(otherNames);
  if (others === null) return null;
  return {
    name: name.trim(),
    address,
    holds: holds as FoundHolds,
    ...(title === undefined ? {} : { title: title.trim() }),
    ...(search === undefined ? {} : { search }),
    ...(others.length > 0 ? { otherNames: others } : {}),
    ...(system === undefined ? {} : { system: system.trim() }),
    ...(unchecked === true ? { unchecked: true as const } : {}),
  };
}

/** The entries among `values` that are entries, each address and kind once, at most `max`. */
export function foundEntriesOf(values: unknown, max: number = MAX_FOUND_ENTRIES): FoundEntry[] {
  if (!Array.isArray(values)) return [];
  const out: FoundEntry[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (out.length >= max) break;
    const entry = foundEntryOf(value);
    if (!entry) continue;
    const key = `${entry.holds}\n${entry.address}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out;
}

const pageOf = (value: unknown): value is FinderPage =>
  isObject(value) &&
  isFunction(value.matches) &&
  isFunction(value.convert) &&
  (typeof value.pageReader === 'string' || isObject(value.fetch));

/**
 * An importer's finders, each checked: an id of its own, a site, what it
 * holds, and at least one way to answer. One the app cannot use, or a
 * `finders` that throws, is left out. Fixed entries are checked here; what
 * `guess`, a list or a search give is checked when asked
 * ({@link guessesOf}, {@link checkFoundPage}). Never throws.
 */
export function findersOf(importer: Pick<AtlasImporter, 'finders'>): SiteFinder[] {
  if (typeof importer.finders !== 'function') return [];
  let given: unknown;
  try {
    given = importer.finders();
  } catch {
    return [];
  }
  if (!Array.isArray(given)) return [];
  const out: SiteFinder[] = [];
  const ids = new Set<string>();
  for (const one of given as unknown[]) {
    if (out.length >= MAX_FINDERS) break;
    if (!isObject(one)) continue;
    const { id, site, holds, notice, entries, list, search, guess } = one;
    if (typeof id !== 'string' || !FINDER_ID_PATTERN.test(id) || ids.has(id)) continue;
    if (typeof site !== 'string' || site.trim() === '' || site.length > 100) continue;
    if (!Array.isArray(holds) || holds.length === 0) continue;
    if (!holds.every((held) => FOUND_HOLDS.includes(held as FoundHolds))) continue;
    if (!optionalText(notice, 600)) continue;
    const usableList =
      pageOf(list) && isFoundAddress((list as unknown as FinderList).address)
        ? (list as unknown as FinderList)
        : undefined;
    const usableSearch =
      pageOf(search) && isFunction((search as unknown as Record<string, unknown>).addressFor)
        ? (search as unknown as FinderSearch)
        : undefined;
    const fixed = foundEntriesOf(entries);
    const usableGuess = isFunction(guess) ? (guess as SiteFinder['guess']) : undefined;
    if (fixed.length === 0 && !usableList && !usableSearch && !usableGuess) continue;
    ids.add(id);
    out.push({
      id,
      site: site.trim(),
      holds: [...new Set(holds as FoundHolds[])],
      ...(notice === undefined ? {} : { notice }),
      ...(fixed.length > 0 ? { entries: fixed } : {}),
      ...(usableList ? { list: usableList } : {}),
      ...(usableSearch ? { search: usableSearch } : {}),
      ...(usableGuess ? { guess: usableGuess } : {}),
    });
  }
  return out;
}

/** The name the app looks for: trimmed, spaces run together, cut to {@link MAX_FOUND_NAME_CHARS}. */
export function findName(typed: string): string {
  return typed.replace(/\s+/gu, ' ').trim().slice(0, MAX_FOUND_NAME_CHARS);
}

/** A finder's guesses for a name, checked; none for an empty name or a `guess` that throws. */
export function guessesOf(finder: Pick<SiteFinder, 'guess'>, typed: string): FoundEntry[] {
  const name = findName(typed);
  if (!finder.guess || name === '') return [];
  try {
    return foundEntriesOf(finder.guess(name), MAX_GUESSES);
  } catch {
    return [];
  }
}

/** A finder's search address for a name, when it is a full `https:` address its search recognises. */
export function searchAddressOf(finder: Pick<SiteFinder, 'search'>, typed: string): string | null {
  const name = findName(typed);
  if (!finder.search || name === '') return null;
  try {
    const address = finder.search.addressFor(name);
    return isFoundAddress(address) && finder.search.matches(address) ? address : null;
  } catch {
    return null;
  }
}

/** How many pages of a finder's list the app follows. */
export function listPagesOf(list: Pick<FinderList, 'maxPages'>): number {
  const asked = list.maxPages;
  if (typeof asked !== 'number' || !Number.isInteger(asked) || asked < 1) return 1;
  return Math.min(asked, MAX_LIST_PAGES);
}

const sameHost = (a: string, b: string): boolean => {
  try {
    return new URL(a).host === new URL(b).host;
  } catch {
    return false;
  }
};

/**
 * Checks what a list's or a search's `convert` returned for the page at
 * `pageUrl`: a failure with its reason, or the entries that are entries
 * and, for a list, a `next` on the same host that is not this page. A
 * value that is neither is a failure. Never throws.
 */
export function checkFoundPage(value: unknown, pageUrl: string): ListingOutcome<FoundPage> {
  if (!isObject(value) || typeof value.ok !== 'boolean') {
    return { ok: false, message: 'The importer did not say what the page lists.' };
  }
  if (!value.ok) {
    const message =
      typeof value.message === 'string' && value.message.trim() !== '' ? value.message : '';
    return {
      ok: false,
      message: message.slice(0, 600) || 'The page could not be read.',
      ...(value.stop === true ? { stop: true } : {}),
    };
  }
  const entries = foundEntriesOf(value.entries);
  const next =
    isFoundAddress(value.next) && value.next !== pageUrl && sameHost(value.next, pageUrl)
      ? value.next
      : undefined;
  return { ok: true, entries, ...(next ? { next } : {}) };
}

/** Small words left out when names are compared. */
const SMALL_WORDS = new Set(['the', 'a', 'an', 'of', 'and']);

/**
 * A name as it is compared: lower case, accents and punctuation dropped,
 * "&" read as "and", small words left out, words joined by one space.
 * "The Legend of Zelda: Breath of the Wild" and "legend zelda breath wild"
 * give the same.
 */
export function nameKey(name: string): string {
  const plain = name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLocaleLowerCase('en')
    .replace(/&/gu, ' and ')
    .replace(/['’`]/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  const words = plain.split(' ').filter((word) => word !== '' && !SMALL_WORDS.has(word));
  return (words.length > 0 ? words : plain.split(' ').filter(Boolean)).join(' ');
}

/** What {@link nameMatch} reads of an entry. */
export type NamedEntry = Pick<FoundEntry, 'name' | 'title' | 'search' | 'otherNames'>;

/**
 * How well an entry answers a typed name, 0 for not at all: 3 when the
 * names are the same once compared ({@link nameKey}), 2 when the entry's
 * name begins with every word typed in order, 1 when its name, title or
 * other words hold every word typed. Each of its other names
 * (`otherNames`) counts as its name does: "Lantern Quest II", the other
 * name of an entry named "The Lantern Chronicles", scores 3 for "lantern
 * quest ii" and 2 for "lantern quest". The app shows the higher first.
 */
export function nameMatch(entry: NamedEntry, typed: string): 0 | 1 | 2 | 3 {
  const asked = nameKey(typed);
  if (asked === '') return 0;
  const names = [entry.name, ...(entry.otherNames ?? [])].map(nameKey);
  if (names.includes(asked)) return 3;
  if (names.some((name) => name.startsWith(`${asked} `))) return 2;
  const all = ` ${names.join(' ')} ${nameKey(entry.title ?? '')} ${nameKey(entry.search ?? '')} `;
  return asked.split(' ').every((word) => all.includes(` ${word}`)) ? 1 : 0;
}

/** The entries that answer a typed name, the best first, the order given kept among equals. */
export function matchingEntries<T extends NamedEntry>(entries: readonly T[], typed: string): T[] {
  return entries
    .map((entry, index) => ({ entry, index, score: nameMatch(entry, typed) }))
    .filter((one) => one.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((one) => one.entry);
}
