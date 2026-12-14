import { progressRow } from '@atlas/core';
import { describe, expect, it } from 'vitest';
import { changedRows, mergeRows, readMessage } from './windowSync';

const PROFILE = 'profile-1';
const row = (target: string, found: boolean, at: number) =>
  progressRow(PROFILE, `demo:loc:${target}`, found, at);

describe('two windows of the app', () => {
  it('take only messages of a form the app knows', () => {
    expect(readMessage(null)).toBeNull();
    expect(readMessage('game')).toBeNull();
    expect(readMessage({ from: 'a', role: 'other', message: { kind: 'hello' } })).toBeNull();
    expect(readMessage({ from: 'a', role: 'main', message: { kind: 'unknown' } })).toBeNull();
    expect(readMessage({ from: 'a', role: 'main', message: { kind: 'game' } })).toBeNull();
    expect(
      readMessage({ from: 'a', role: 'main', message: { kind: 'game', packId: 'demo' } }),
    ).toEqual({ from: 'a', role: 'main', message: { kind: 'game', packId: 'demo' } });
    expect(
      readMessage({ from: 'a', role: 'companion', message: { kind: 'saved', part: 'ownPages' } }),
    ).toBeNull();
  });

  it('keep the progress rows of the profile named, and drop the others', () => {
    const read = readMessage({
      from: 'a',
      role: 'companion',
      message: {
        kind: 'progress',
        gameId: 'demo',
        profileId: PROFILE,
        rows: [
          row('a', true, 5),
          progressRow('profile-2', 'demo:loc:b', true, 5),
          { targetId: 'c' },
        ],
      },
    });
    expect(read?.message).toEqual({
      kind: 'progress',
      gameId: 'demo',
      profileId: PROFILE,
      rows: [row('a', true, 5)],
    });
  });

  it('lay newer rows over the rows shown, and keep the rows shown when none is newer', () => {
    const shown = new Map([
      ['demo:loc:a', row('a', true, 10)],
      ['demo:loc:b', row('b', true, 10)],
    ]);
    expect(mergeRows(shown, [row('a', false, 9), row('b', false, 10)])).toBe(shown);
    const merged = mergeRows(shown, [row('a', false, 11), row('c', true, 1)]);
    expect([...merged.values()]).toEqual([
      row('a', false, 11),
      row('b', true, 10),
      row('c', true, 1),
    ]);
    expect(shown.get('demo:loc:a')?.deleted).toBe(false);
  });

  it('tell the rows written in this window', () => {
    const before = new Map([['demo:loc:a', row('a', true, 10)]]);
    const after = new Map(before);
    expect(changedRows(before, after)).toEqual([]);
    after.set('demo:loc:b', row('b', true, 11));
    after.set('demo:loc:a', row('a', false, 11));
    expect(changedRows(before, after)).toEqual([row('a', false, 11), row('b', true, 11)]);
  });
});
