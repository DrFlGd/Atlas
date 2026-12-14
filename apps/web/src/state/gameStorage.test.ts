import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GameStorage } from '../desktop';

/** How the stand-in shell measures each game; a game not listed fails. */
const sizes = vi.hoisted(() => new Map<string, number>());

vi.mock('../desktop', () => ({
  desktop: {
    safety: {
      measure: (packId: string) =>
        sizes.has(packId)
          ? Promise.resolve(figures(sizes.get(packId) ?? 0))
          : Promise.reject(new Error('That game is not in the maps folder.')),
      cancelMeasure: () => Promise.resolve(),
    },
  },
}));

function figures(total: number): GameStorage {
  return {
    pages: total / 2,
    pictures: total / 4,
    mapImages: total / 4,
    videos: 0,
    offline: 0,
    look: 0,
    previous: 0,
    other: 0,
    total,
    files: 3,
    stopped: false,
  };
}

const { leftoverWords, measureGame, measureLibrary, resetGameStorage, shareOf, useGameStorage } =
  await import('./gameStorage');

afterEach(() => {
  resetGameStorage();
  sizes.clear();
});

describe('shareOf', () => {
  it('gives a part’s share of the whole, 0 when nothing is kept', () => {
    expect(shareOf(figures(400), 'pages')).toBe(0.5);
    expect(shareOf(figures(400), 'videos')).toBe(0);
    expect(shareOf(figures(0), 'pages')).toBe(0);
  });
});

describe('measuring', () => {
  it('keeps each game’s figures, and what failed', async () => {
    sizes.set('quay', 800);
    await measureGame('quay');
    await measureGame('gone');
    const { byId } = useGameStorage.getState();
    expect(byId.quay).toEqual({ kind: 'done', figures: figures(800) });
    expect(byId.gone).toEqual({ kind: 'failed', message: 'That game is not in the maps folder.' });
  });

  it('adds up the Library, leaving out a game that could not be measured', async () => {
    sizes.set('quay', 800);
    sizes.set('boats', 200);
    await measureLibrary(['quay', 'gone', 'boats']);
    expect(useGameStorage.getState().total).toEqual({
      kind: 'done',
      bytes: 1000,
      games: 2,
      stopped: false,
    });
  });
});

describe('leftoverWords', () => {
  it('says what each thing no game uses is', () => {
    expect(leftoverWords({ kind: 'previousCopies', name: '.previous-copies/old-game' })).toContain(
      '(old-game)',
    );
    expect(leftoverWords({ kind: 'removing', name: '.deleting-1' })).toBe(
      'A game whose removal did not finish',
    );
    expect(leftoverWords({ kind: 'unfinished', name: '.importing-scene-builds/x' })).toContain(
      'did not finish',
    );
    expect(leftoverWords({ kind: 'part', name: 'a.atlaspack.part' })).toContain('not written');
  });
});
