import { describe, expect, it } from 'vitest';
import { cardWords } from './gameCards';

describe('what a game holds, in a few words', () => {
  const map = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `m${i}`, name: `Map ${i}` }));

  it('names its pages before its maps', () => {
    expect(cardWords({ maps: map(2), pages: 45, inOrder: false })).toBe('Wiki, 2 maps');
    expect(cardWords({ maps: map(1), pages: 12, inOrder: true })).toBe('Guide, 1 map');
    expect(cardWords({ maps: map(3), pages: 0, inOrder: false })).toBe('3 maps');
  });

  it('counts a game with no map as pages when its manifest does not count them', () => {
    expect(cardWords({ maps: [], pages: null, inOrder: false })).toBe('Wiki');
    expect(cardWords({ maps: map(1), pages: null, inOrder: false })).toBe('1 map');
  });

  it('says a pack of videos is a video guide, whether one video or a list of them', () => {
    expect(cardWords({ maps: [], pages: 1, inOrder: false, video: true })).toBe('Video guide');
    expect(cardWords({ maps: [], pages: 9, inOrder: true, video: true })).toBe('Video guide');
  });

  it('says nothing of a game not read yet', () => {
    expect(cardWords(undefined)).toBe('');
  });
});
