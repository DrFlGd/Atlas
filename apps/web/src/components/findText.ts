import type { FoundHolds } from '@atlas/importer-api';
import type { FindSite, FoundSource, KeptList } from '../state/findSources';
import { localDate } from './packFileText';

/**
 * The words of finding a game by its name (`state/findSources.ts`), shared
 * by the steps of adding and Settings, Sites.
 */

/** What a source is, in one word. */
export const HOLDS_WORDS: Record<FoundHolds, string> = { map: 'Map', wiki: 'Wiki', guide: 'Guide' };

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

const NOUNS: Record<FoundHolds, readonly [string, string]> = {
  map: ['map', 'maps'],
  wiki: ['wiki', 'wikis'],
  guide: ['guide', 'guides'],
};

/** Words joined as in a sentence: "a, b and c". */
const joined = (words: readonly string[], last: string) =>
  words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)!}`;

/** What a list holds, in words: "12 games" for a site of maps (each a game's page), else "3 wikis and guides". */
export function listCountText(site: Pick<FindSite, 'holds'>, count: number): string {
  if (site.holds.length === 1 && site.holds[0] === 'map') return plural(count, 'game', 'games');
  const one = count === 1;
  const nouns = site.holds.map((holds) => NOUNS[holds][one ? 0 : 1]);
  return `${count.toLocaleString()} ${joined(nouns, one ? 'or' : 'and')}`;
}

/** How a site's list is read, for the note beside "Read its list". */
export function listNote(list: NonNullable<FindSite['list']>): string {
  if (list.pages === 1) {
    return `Its list is one page, ${list.inWindow ? 'opened in a window of this app' : 'which this app reads by itself'}.`;
  }
  return `Its list is up to ${list.pages} pages, ${list.inWindow ? 'opened one at a time in a window of this app' : 'which this app reads by itself, one at a time'}.`;
}

/** How a site's search is read, for the note beside "Search <site>". */
export function searchNote(
  search: NonNullable<FindSite['search']>,
  what = 'for this name',
): string {
  return search.inWindow
    ? `Its search ${what} opens in a window of this app.`
    : `This app reads its search ${what} by itself.`;
}

/** When a kept list was read and what it holds. */
export function keptText(site: Pick<FindSite, 'holds'>, kept: KeptList): string {
  return `Its list was read on ${localDate(kept.readAt)}: ${listCountText(site, kept.entries.length)}.`;
}

/** How a site is found, in sentences, for Settings, Sites. */
export function howFoundText(site: FindSite, kept: KeptList | undefined): string[] {
  const out: string[] = [];
  if (site.fixed.length > 0) {
    out.push(
      `This app knows ${listCountText(site, site.fixed.length)} on it by name, with no request to the site.`,
    );
  }
  if (site.list) {
    out.push(
      kept
        ? `${keptText(site, kept)} It is searched on this computer, and read again only when you press Update the list.`
        : `Its list is read only when you press Read its list, and then kept on this computer. ${listNote(site.list)}`,
    );
  }
  if (site.search) {
    out.push(
      `It is searched for a game’s name only when you press Search ${site.site}. ${searchNote(site.search, 'for a name')}`,
    );
  }
  if (site.guesses) {
    out.push(
      'This app makes the address of a game’s page from its name, without checking it: a page that is not there fails when it is added.',
    );
  }
  return out;
}

/**
 * What is said under a source found, or null: that it is in the Library
 * already, that its address was made from the name, or that the site
 * listed the game and its address was made from the game's own page.
 */
export function sourceNote(
  source: Pick<FoundSource, 'inLibrary' | 'way' | 'entry'>,
): string | null {
  if (source.inLibrary) return 'Already in the Library.';
  if (source.way === 'guess') return 'Its address was made from the name and was not checked.';
  if (source.entry.unchecked) {
    return `The site lists this game. The address of its ${HOLDS_WORDS[source.entry.holds].toLowerCase()} was made from that and was not checked.`;
  }
  return null;
}
