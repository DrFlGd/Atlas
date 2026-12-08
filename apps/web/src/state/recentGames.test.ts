import { describe, expect, it } from 'vitest';
import {
  RECENT_GAMES,
  latestPlace,
  parseRecentGames,
  withRecentGame,
  type RecentGame,
} from './recentGames';

const game = (id: string, at: number, more: Partial<RecentGame> = {}): RecentGame => ({
  id,
  title: `Game ${id}`,
  at,
  maps: 1,
  pages: 0,
  inOrder: false,
  lists: 0,
  found: 0,
  total: 10,
  ...more,
});

describe('games shown lately', () => {
  it('moves a game shown to the front, and changes one in its place otherwise', () => {
    const games = [game('a', 3), game('b', 2), game('c', 1)];
    const shown = withRecentGame(games, 'c', (before) => ({ ...before!, at: 9 }), true);
    expect(shown.map((g) => g.id)).toEqual(['c', 'a', 'b']);
    const changed = withRecentGame(games, 'c', (before) => ({ ...before!, found: 4 }), false);
    expect(changed.map((g) => [g.id, g.found])).toEqual([
      ['a', 0],
      ['b', 0],
      ['c', 4],
    ]);
    // Nothing to change: the same list.
    expect(withRecentGame(games, 'c', () => null, true)).toBe(games);
  });

  it('keeps at most as many as it remembers', () => {
    const many = Array.from({ length: RECENT_GAMES }, (_, n) => game(`g${n}`, n));
    const next = withRecentGame(many, 'new', () => game('new', 99), true);
    expect(next).toHaveLength(RECENT_GAMES);
    expect(next[0]?.id).toBe('new');
    expect(next.some((g) => g.id === `g${RECENT_GAMES - 1}`)).toBe(false);
  });

  it('reads what was kept leniently', () => {
    expect(parseRecentGames('no list')).toEqual([]);
    const read = parseRecentGames([
      { id: 'a', title: 'Harbour Isle', at: 5, maps: 3, pages: 45, lists: 4, found: 2, total: 9 },
      { id: 'a', title: 'Twice' },
      { id: '', title: 'No id' },
      { title: 'No id either' },
      42,
      {
        id: 'b',
        title: 'Lantern Deep',
        at: 'soon',
        inOrder: true,
        map: { id: 'b:map:cave', name: 'The cave', at: 3 },
        page: { id: 'b:guide:start', title: 'Getting started', at: 4 },
        list: { id: 'b:checklist:lamps' },
      },
    ]);
    expect(read).toEqual([
      game('a', 5, { title: 'Harbour Isle', maps: 3, pages: 45, lists: 4, found: 2, total: 9 }),
      game('b', 0, {
        title: 'Lantern Deep',
        maps: 0,
        total: 0,
        inOrder: true,
        map: { id: 'b:map:cave', name: 'The cave', at: 3 },
        page: { id: 'b:guide:start', title: 'Getting started', at: 4 },
      }),
    ]);
  });

  it('carries on at the place used last', () => {
    expect(latestPlace(game('a', 1))).toBeNull();
    expect(
      latestPlace(
        game('a', 1, {
          map: { id: 'm', name: 'The isle', at: 5 },
          page: { id: 'p', title: 'Ferries', at: 8 },
          list: { id: 'l', title: 'Waystones', at: 2 },
        }),
      ),
    ).toEqual({ kind: 'page', id: 'p', name: 'Ferries', at: 8 });
  });
});
