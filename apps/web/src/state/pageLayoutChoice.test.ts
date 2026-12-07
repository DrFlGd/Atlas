import { describe, expect, it } from 'vitest';
import { pageLayoutOf } from './pageLayoutChoice';

const source = (pageLayout?: 'wiki' | 'guide') => ({
  gameId: 'example-guides',
  pack: { manifest: pageLayout ? { pageLayout } : {} },
});

describe('the layout a source’s pages are shown in', () => {
  it('is a wiki’s unless the pack says a guide’s', () => {
    expect(pageLayoutOf(undefined, {})).toBe('wiki');
    expect(pageLayoutOf(source(), {})).toBe('wiki');
    expect(pageLayoutOf(source('guide'), {})).toBe('guide');
    // Read, with no choice kept.
    expect(pageLayoutOf(source('guide'), { 'example-guides': null })).toBe('guide');
  });

  it('is the person’s choice for that source, over the pack’s', () => {
    expect(pageLayoutOf(source('guide'), { 'example-guides': 'wiki' })).toBe('wiki');
    expect(pageLayoutOf(source(), { 'example-guides': 'guide' })).toBe('guide');
    expect(pageLayoutOf(source(), { 'another-wiki': 'guide' })).toBe('wiki');
  });
});
