import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListedPack } from '../desktop';

/** What the stand-in shell was asked, in order. */
const asked = vi.hoisted(() => [] as string[]);

vi.mock('../desktop', () => ({
  desktop: {
    packFiles: {
      details: (id: string) => {
        asked.push(`details ${id}`);
        return Promise.resolve({ contents: { maps: 0, locations: 0, guides: 1 }, layers: [] });
      },
    },
    tiles: {
      photosPlan: (id: string) => {
        asked.push(`photos ${id}`);
        return Promise.resolve(null);
      },
      plan: (id: string) => {
        asked.push(`images ${id}`);
        return Promise.resolve(null);
      },
    },
  },
}));

const { FACTS_REFRESH_MS, refreshChangedGames, resetGameFactsRefresh } = await import(
  './gameFacts'
);
const { notePackSaved } = await import('./packTurns');

const pack = (id: string, pages: number): ListedPack =>
  ({
    id,
    title: id,
    url: `http://atlas-pack.localhost/${id}/`,
    packVersion: '1.0.0',
    pages: Array.from({ length: pages }, (_, i) => ({
      url: `https://wiki.example.org/${i}`,
      mapId: null,
    })),
  }) as unknown as ListedPack;

describe('the facts of games while a job writes to them', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    asked.length = 0;
    resetGameFactsRefresh();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads nothing for a game seen for the first time, or one whose pack did not change', () => {
    refreshChangedGames([pack('isle', 1), pack('glade', 2)]);
    refreshChangedGames([pack('isle', 1), pack('glade', 2)]);
    expect(asked).toEqual([]);
  });

  it('reads only the details of a game that changed, at most every few seconds, and once after the last change', async () => {
    refreshChangedGames([pack('isle', 1), pack('glade', 2)]);
    // A page saved: the game's details at once, never its pictures' or map images' plans.
    refreshChangedGames([pack('isle', 2), pack('glade', 2)]);
    expect(asked).toEqual(['details isle']);
    // Ten more pages saved within the next seconds: one more read, after the pause.
    for (let page = 3; page < 13; page++) {
      await vi.advanceTimersByTimeAsync(300);
      refreshChangedGames([pack('isle', page), pack('glade', 2)]);
    }
    expect(asked).toEqual(['details isle']);
    await vi.advanceTimersByTimeAsync(FACTS_REFRESH_MS);
    expect(asked).toEqual(['details isle', 'details isle']);
    await vi.advanceTimersByTimeAsync(FACTS_REFRESH_MS * 3);
    expect(asked).toEqual(['details isle', 'details isle']);
  });

  it('counts a save of this app as a change, even when the pages it was made from stay the same', () => {
    refreshChangedGames([pack('isle', 1)]);
    notePackSaved('isle');
    refreshChangedGames([pack('isle', 1)]);
    expect(asked).toEqual(['details isle']);
  });

  it('looks at one game only when asked for one', () => {
    refreshChangedGames([pack('isle', 1), pack('glade', 1)], 'isle');
    refreshChangedGames([pack('isle', 2), pack('glade', 2)], 'isle');
    expect(asked).toEqual(['details isle']);
  });
});
