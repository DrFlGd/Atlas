import { describe, expect, it } from 'vitest';
import { DEFAULT_COMFORT, isUsualComfort, parseComfort, stepSize } from './readingComfort';

describe('the text size and line spacing of guide pages', () => {
  it('are read tolerantly, the usual ones for anything else', () => {
    expect(parseComfort(undefined)).toEqual(DEFAULT_COMFORT);
    expect(parseComfort({ size: 125, spacing: 'more' })).toEqual({ size: 125, spacing: 'more' });
    expect(parseComfort({ size: 300, spacing: 'wide' })).toEqual(DEFAULT_COMFORT);
    expect(parseComfort({ size: '125' })).toEqual(DEFAULT_COMFORT);
  });

  it('step between the sizes offered, from 90% to 150%', () => {
    expect(stepSize(100, 1)).toBe(110);
    expect(stepSize(100, -1)).toBe(90);
    expect(stepSize(150, 1)).toBe(150);
    expect(stepSize(90, -1)).toBe(90);
  });

  it('say whether they are the usual ones', () => {
    expect(isUsualComfort(DEFAULT_COMFORT)).toBe(true);
    expect(isUsualComfort({ size: 100, spacing: 'less' })).toBe(false);
  });
});
