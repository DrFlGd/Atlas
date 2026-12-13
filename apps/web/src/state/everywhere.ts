import { GuideSearch, SearchIndex, type GuideHit, type LoadedPack } from '@atlas/core';
import { create } from 'zustand';
import { guideSearchText } from '../markdown';
import { titleOf, useGameGroups } from './gameGroups';
import { otherGuidesOf, guidesOf } from './guides';
import { packAt } from './guideLinks';
import { useAtlas, type LoadedGame } from './store';

/**
 * One search over everything of a game and of its title (the games shown
 * under one title, see `gameGroups.ts`), for the search of Guides:
 *
 * - the pages of the game and of every wiki and guide read with it (its
 *   own search, `guidesOf(game).search`, grouped by source in Guides);
 * - the locations of its maps, by name;
 * - every other source of its title: the locations of its maps, and its
 *   pages where they are not read with the game already (a source with a
 *   map whose pages have no contents of their own);
 * - the moments of videos whose captions say the words, and the pages of
 *   guidebooks and magazines, as Guides found them before.
 *
 * Nothing is read until the person searches (or puts the cursor in the
 * search field): then the packs of the other sources are read, and the
 * text of every page is read for searching a little at a time between
 * frames ({@link GuideSearch.indexSome}), so the app stays quick with
 * thousands of pages. Once read, each search runs at once. What is read is
 * kept while the game is shown, and forgotten when another is.
 */

/** Another source of the title. */
export interface OtherSource {
  /** Its game's id, as the Library and the title name it. */
  gameId: string;
  title: string;
  pack: LoadedPack;
  /** A search over its pages; null when it has none, or they are read with the game shown. */
  pages: GuideSearch | null;
  /** A search over the locations of its maps; null when it has none. */
  places: SearchIndex | null;
}

export interface EverywhereState {
  /** The game shown (its Library id) the sources are of; null before a search. */
  gameId: string | null;
  status: 'idle' | 'reading' | 'ready';
  others: readonly OtherSource[];
  /** While reading: the pages read for searching, of how many. */
  done: number;
  total: number;
}

export const useEverywhere = create<EverywhereState>()(() => ({
  gameId: null,
  status: 'idle',
  others: [],
  done: 0,
  total: 0,
}));

const get = useEverywhere.getState;
const set = useEverywhere.setState;

/** How long one slice of reading pages may take before the app draws again, in milliseconds. */
const SLICE_MS = 12;

let serial = 0;

/** The games of the title of `gameId` on this device, other than it, by Library id. */
export function titleSourcesOf(gameId: string): string[] {
  const group = titleOf(gameId);
  if (!group) return [];
  const { catalog } = useAtlas.getState();
  return group.members
    .map((member) => member.gameId)
    .filter((id) => id !== gameId && catalog.some((entry) => entry.id === id));
}

/**
 * Makes the search over everything ready for the game shown: reads the
 * other sources' packs and the text of every page. Does nothing when it is
 * ready or being made ready for that game.
 */
export function prepareEverywhere(game: LoadedGame): void {
  const state = get();
  if (state.gameId === game.entry.id && state.status !== 'idle') return;
  const mine = ++serial;
  set({ gameId: game.entry.id, status: 'reading', others: [], done: 0, total: 0 });
  void (async () => {
    const others: OtherSource[] = [];
    const { catalog } = useAtlas.getState();
    // The pages of a source read with the game are found with the game's own.
    const readHere = new Set(otherGuidesOf(game).map((other) => other.gameId));
    for (const id of titleSourcesOf(game.entry.id)) {
      const entry = catalog.find((candidate) => candidate.id === id);
      if (!entry) continue;
      try {
        const pack = await packAt(entry);
        if (mine !== serial) return;
        others.push({
          gameId: id,
          title: pack.manifest.title,
          pack,
          pages:
            pack.data.guides.length > 0 && !readHere.has(id)
              ? new GuideSearch(pack.data.guides, guideSearchText)
              : null,
          places: pack.data.locations.length > 0 ? new SearchIndex(pack) : null,
        });
      } catch {
        // A source that cannot be read now is left out of the search.
      }
    }
    if (mine !== serial) return;
    set({ others });
    await readPages(mine, [
      guidesOf(game).search,
      ...others.flatMap((other) => (other.pages ? [other.pages] : [])),
    ]);
    if (mine === serial) set({ status: 'ready' });
  })();
}

/** Reads the text of the pages of these searches a slice at a time, saying how far it is. */
async function readPages(mine: number, searches: readonly GuideSearch[]): Promise<void> {
  const total = searches.reduce((sum, search) => sum + search.size, 0);
  const done = () => searches.reduce((sum, search) => sum + search.indexed, 0);
  set({ total, done: done() });
  for (const search of searches) {
    for (;;) {
      const until = performance.now() + SLICE_MS;
      const ready = search.indexSome(() => performance.now() < until);
      if (mine !== serial) return;
      set({ done: done() });
      if (ready) break;
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (mine !== serial) return;
    }
  }
}

/** Forgets what was read (another game is shown, or its title changed). */
export function forgetEverywhere(): void {
  serial++;
  set({ gameId: null, status: 'idle', others: [], done: 0, total: 0 });
}

useAtlas.subscribe((state, before) => {
  if (state.game !== before.game && get().gameId !== null) forgetEverywhere();
});
useGameGroups.subscribe((state, before) => {
  if (state.groups !== before.groups && get().gameId !== null) forgetEverywhere();
});

// ---------------------------------------------------------------------------
// Searching

/** A location found by its name. */
export interface PlaceHit {
  id: string;
  name: string;
  /** Its type, area and map, in words. */
  detail: string;
  mapId: string | null;
}

/** What one source of the title holds that has the words. */
export interface SourceHits {
  gameId: string;
  title: string;
  pages: GuideHit[];
  places: PlaceHit[];
  /** Whether it has maps: a source with a map, else a wiki or guide. */
  hasMap: boolean;
}

/** The most of one kind listed for one source. */
export const EVERYWHERE_LIMIT = 50;

/** The locations of a search over a game whose name has the words, at most `limit`. */
export function placesIn(search: SearchIndex, query: string, limit: number): PlaceHit[] {
  return search
    .search(query, limit * 4)
    .filter((hit) => hit.entry.kind === 'location')
    .slice(0, limit)
    .map(({ entry }) => ({
      id: entry.id,
      name: entry.title,
      detail: entry.detail,
      mapId: entry.mapId,
    }));
}

/**
 * The locations of the game shown, and what every other source of its
 * title holds, that have the words; the sources in the order of the
 * title, those with nothing left out. The pages of the game shown and of
 * what is read with it are found by Guides' own search, grouped by source.
 */
export function searchEverywhere(
  game: LoadedGame,
  query: string,
  others: readonly OtherSource[],
): { places: PlaceHit[]; sources: SourceHits[] } {
  if (!query.trim()) return { places: [], sources: [] };
  const places =
    game.pack.data.maps.length > 0 ? placesIn(game.search, query, EVERYWHERE_LIMIT) : [];
  // A source read with the game since it was made ready: its pages are found with the game's.
  const readHere = new Set(otherGuidesOf(game).map((other) => other.gameId));
  const sources = others
    .map((other) => ({
      gameId: other.gameId,
      title: other.title,
      pages:
        other.pages && !readHere.has(other.gameId)
          ? other.pages.search(query, EVERYWHERE_LIMIT)
          : [],
      places: other.places ? placesIn(other.places, query, EVERYWHERE_LIMIT) : [],
      hasMap: other.pack.data.maps.length > 0,
    }))
    .filter((source) => source.pages.length + source.places.length > 0);
  return { places, sources };
}
