import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

/** What the stand-in shell was asked to keep. */
const asked = vi.hoisted(() => [] as { packId: string; why: string; keep: number }[]);

vi.mock('../desktop', () => ({
  desktop: {
    safety: {
      keepCopy: (packId: string, why: string, keep: number) => {
        asked.push({ packId, why, keep });
        return Promise.resolve(null);
      },
    },
  },
}));

const { openProgressStore } = await import('./services');
const {
  DEFAULT_KEEP,
  changesInWords,
  countChanges,
  keepBeforeWrite,
  keepOf,
  resetPreviousCopies,
  setCopiesKeep,
  whyInWords,
} = await import('./previousCopies');

beforeAll(async () => {
  await openProgressStore();
});

afterEach(() => {
  resetPreviousCopies();
  asked.length = 0;
});

const counts = (pages: number, pictures: number, locations = 10, maps = 1) => ({
  pages,
  pictures,
  locations,
  maps,
});

describe('keepOf', () => {
  it('takes a whole number from 0 to 10, else the default', () => {
    expect(keepOf(0)).toBe(0);
    expect(keepOf(3)).toBe(3);
    expect(keepOf(10)).toBe(10);
    for (const wrong of [11, -1, 1.5, '2', null, undefined])
      expect(keepOf(wrong)).toBe(DEFAULT_KEEP);
  });
});

describe('what differs', () => {
  it('lists every part, changed or not', () => {
    expect(countChanges(counts(3, 12), counts(5, 12)).map((one) => one.what)).toEqual([
      'Pages',
      'Pictures',
      'Locations',
      'Maps',
    ]);
  });

  it('says the changes in one sentence', () => {
    expect(changesInWords(counts(3, 12), counts(5, 20))).toBe(
      '2 pages more and 8 pictures more than now.',
    );
    expect(changesInWords(counts(120, 12, 41), counts(100, 12, 40))).toBe(
      '20 pages fewer and 1 location fewer than now.',
    );
    expect(changesInWords(counts(1, 1), counts(1, 1))).toBe(
      'The same numbers of pages, pictures, locations and maps as now.',
    );
  });

  it('says why a copy was kept', () => {
    expect(whyInWords({ why: 'session' })).toBe('Kept before a session');
    expect(whyInWords({ why: 'rebuild' })).toBe('Kept before Build again from saved pages');
    expect(whyInWords({ why: 'back' })).toBe('The game before you went back to a copy');
  });
});

describe('keepBeforeWrite', () => {
  it('keeps one copy for each session and game, with the setting', async () => {
    await keepBeforeWrite('quay', 'session', 'go:1');
    await keepBeforeWrite('quay', 'session', 'go:1');
    await keepBeforeWrite('boats', 'session', 'go:1');
    await keepBeforeWrite('quay', 'rebuild', 'rebuild:1');
    expect(asked).toEqual([
      { packId: 'quay', why: 'session', keep: 1 },
      { packId: 'boats', why: 'session', keep: 1 },
      { packId: 'quay', why: 'rebuild', keep: 1 },
    ]);
  });

  it('keeps none when the setting is 0', async () => {
    await setCopiesKeep(0);
    await keepBeforeWrite('quay', 'session', 'go:2');
    expect(asked).toEqual([]);
    await setCopiesKeep(3);
    await keepBeforeWrite('quay', 'session', 'go:3');
    expect(asked).toEqual([{ packId: 'quay', why: 'session', keep: 3 }]);
  });
});
