import { describe, expect, it } from 'vitest';
import { companionStart, isCompanion, LEAST_OPACITY, parseOpacity } from './companion';

describe('the small window that stays on top', () => {
  it('is the app with companion=1 in its address', () => {
    expect(isCompanion('?companion=1')).toBe(true);
    expect(isCompanion('?companion=0')).toBe(false);
    expect(isCompanion('')).toBe(false);
  });

  it('opens at the view and page asked for, at the map for anything else', () => {
    expect(companionStart('?companion=1&view=guides&page=demo%3Aguide%3Aa')).toEqual({
      view: 'guides',
      page: 'demo:guide:a',
    });
    expect(companionStart('?companion=1&view=lists')).toEqual({ view: 'lists', page: null });
    expect(companionStart('?companion=1&view=settings')).toEqual({ view: 'map', page: null });
    expect(companionStart(`?view=guides&page=${'x'.repeat(401)}`).page).toBeNull();
  });

  it('is never fully see-through', () => {
    expect(parseOpacity(undefined)).toBe(1);
    expect(parseOpacity(0)).toBe(LEAST_OPACITY);
    expect(parseOpacity(0.456)).toBe(0.46);
    expect(parseOpacity(4)).toBe(1);
    expect(parseOpacity(Number.NaN)).toBe(1);
  });
});
