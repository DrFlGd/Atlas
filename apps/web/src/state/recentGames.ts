import { create } from 'zustand';
import { saveSetting } from './actions';
import { SETTINGS, progressStore } from './services';

/**
 * The games shown lately on this device, the latest first, and where the
 * person was in each: the map shown last, the page read last and the list
 * opened last. The switcher of games lists them ("Other games, lately
 * shown"), the Library offers to carry on with them, and a game's home
 * page leads back to each. Kept on this device, as a setting; nothing here
 * is progress, and nothing is read from anywhere but the app itself.
 */

/** Where the person was in one game. */
export interface RecentGame {
  /** The game's id in the Library (its pack's). */
  id: string;
  title: string;
  /** When it was shown last, in milliseconds since 1970. */
  at: number;
  /** What it held when it was shown: maps, pages to read and lists. */
  maps: number;
  pages: number;
  /** Its pages are a guide, read in order; else a wiki. */
  inOrder: boolean;
  lists: number;
  /** How much of it was found then. */
  found: number;
  total: number;
  map?: { id: string; name: string; at: number };
  page?: { id: string; title: string; at: number };
  list?: { id: string; title: string; at: number };
}

/** Games remembered at most. */
export const RECENT_GAMES = 24;

export const useRecentGames = create<{ games: readonly RecentGame[]; loaded: boolean }>()(() => ({
  games: [],
  loaded: false,
}));

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value !== '' && value.length <= max ? value : null;
const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;

function parsePlace(value: unknown): { id: string; name: string; at: number } | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { id, name, title, at } = value as Record<string, unknown>;
  const key = text(id, 400);
  const words = text(name ?? title, 400);
  return key && words ? { id: key, name: words, at: count(at) } : undefined;
}

/** What was kept, read leniently: anything that cannot be read is left out. */
export function parseRecentGames(value: unknown): RecentGame[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const games: RecentGame[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const raw = entry as Record<string, unknown>;
    const id = text(raw.id, 400);
    const title = text(raw.title, 400);
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);
    const map = parsePlace(raw.map);
    const page = parsePlace(raw.page);
    const list = parsePlace(raw.list);
    games.push({
      id,
      title,
      at: count(raw.at),
      maps: count(raw.maps),
      pages: count(raw.pages),
      inOrder: raw.inOrder === true,
      lists: count(raw.lists),
      found: count(raw.found),
      total: count(raw.total),
      ...(map ? { map } : {}),
      ...(page ? { page: { id: page.id, title: page.name, at: page.at } } : {}),
      ...(list ? { list: { id: list.id, title: list.name, at: list.at } } : {}),
    });
    if (games.length >= RECENT_GAMES) break;
  }
  return games;
}

/** The games with one of them changed and moved to the front (`touch`), or changed in its place. */
export function withRecentGame(
  games: readonly RecentGame[],
  id: string,
  change: (before: RecentGame | undefined) => RecentGame | null,
  touch: boolean,
): readonly RecentGame[] {
  const before = games.find((game) => game.id === id);
  const next = change(before);
  if (!next) return games;
  if (!touch && before) return games.map((game) => (game.id === id ? next : game));
  return [next, ...games.filter((game) => game.id !== id)].slice(0, RECENT_GAMES);
}

/** Reads the games shown lately, once. */
export async function loadRecentGames(): Promise<void> {
  if (useRecentGames.getState().loaded) return;
  let games: RecentGame[] = [];
  try {
    games = parseRecentGames(await progressStore().getSetting(SETTINGS.recentGames));
  } catch {
    // None are known, then.
  }
  // What was noted while they were read stays in front.
  const noted = useRecentGames.getState().games;
  const ids = new Set(noted.map((game) => game.id));
  useRecentGames.setState({
    games: [...noted, ...games.filter((game) => !ids.has(game.id))].slice(0, RECENT_GAMES),
    loaded: true,
  });
}

function keep(games: readonly RecentGame[]): void {
  if (games === useRecentGames.getState().games) return;
  useRecentGames.setState({ games });
  if (useRecentGames.getState().loaded) saveSetting(SETTINGS.recentGames, games);
}

/** What a game holds and how much of it is found, as it is shown. */
export type ShownGameFacts = Pick<
  RecentGame,
  'id' | 'title' | 'maps' | 'pages' | 'inOrder' | 'lists' | 'found' | 'total'
>;

/** A game is shown: it is the latest now (`touch`), or what it holds changed. */
export function noteGameShown(facts: ShownGameFacts, touch: boolean, now = Date.now()): void {
  keep(
    withRecentGame(
      useRecentGames.getState().games,
      facts.id,
      (before) => {
        if (
          before &&
          !touch &&
          (Object.keys(facts) as (keyof ShownGameFacts)[]).every(
            (key) => before[key] === facts[key],
          )
        ) {
          return null;
        }
        return { ...before, ...facts, at: touch || !before ? now : before.at };
      },
      touch,
    ),
  );
}

function notePlace(
  gameId: string,
  key: 'map' | 'page' | 'list',
  place: { id: string; name: string },
  now: number,
): void {
  keep(
    withRecentGame(
      useRecentGames.getState().games,
      gameId,
      (before) => {
        if (!before) return null;
        const was = key === 'map' ? before.map?.name : before[key]?.title;
        if (before[key]?.id === place.id && was === place.name) return null;
        return {
          ...before,
          [key]:
            key === 'map'
              ? { id: place.id, name: place.name, at: now }
              : { id: place.id, title: place.name, at: now },
        };
      },
      false,
    ),
  );
}

/** The map shown in a game. */
export function noteMapShown(gameId: string, map: { id: string; name: string }, now = Date.now()) {
  notePlace(gameId, 'map', map, now);
}

/** A page read in a game. */
export function notePageRead(
  gameId: string,
  page: { id: string; title: string },
  now = Date.now(),
) {
  notePlace(gameId, 'page', { id: page.id, name: page.title }, now);
}

/** A list opened in a game. */
export function noteListOpened(
  gameId: string,
  list: { id: string; title: string },
  now = Date.now(),
) {
  notePlace(gameId, 'list', { id: list.id, name: list.title }, now);
}

/** A game that is gone from the Library is forgotten here too. */
export function forgetRecentGame(id: string): void {
  const games = useRecentGames.getState().games;
  if (games.some((game) => game.id === id)) keep(games.filter((game) => game.id !== id));
}

/** The place of a game to carry on with: the latest of its map, page and list. */
export function latestPlace(
  game: RecentGame,
): { kind: 'map' | 'page' | 'list'; id: string; name: string; at: number } | null {
  const places = [
    game.map
      ? { kind: 'map' as const, id: game.map.id, name: game.map.name, at: game.map.at }
      : null,
    game.page
      ? { kind: 'page' as const, id: game.page.id, name: game.page.title, at: game.page.at }
      : null,
    game.list
      ? { kind: 'list' as const, id: game.list.id, name: game.list.title, at: game.list.at }
      : null,
  ].filter((place) => place !== null);
  return places.reduce<(typeof places)[number] | null>(
    (latest, place) => (!latest || place.at > latest.at ? place : latest),
    null,
  );
}
