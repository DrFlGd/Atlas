import { describe, expect, it } from 'vitest';
import { parseRecentPages, RECENT_PAGES, withRecentPage } from './pageMarks';

describe('the pages read lately', () => {
  it('are read tolerantly: page ids only, once each, at most the last ones', () => {
    expect(parseRecentPages(undefined)).toEqual([]);
    expect(parseRecentPages({ pages: ['a'] })).toEqual([]);
    expect(parseRecentPages(['a', 3, '', 'b', 'a', 'x'.repeat(401)])).toEqual(['a', 'b']);
    const many = Array.from({ length: 30 }, (_, i) => `page-${i}`);
    expect(parseRecentPages(many)).toEqual(many.slice(0, RECENT_PAGES));
  });

  it('put the page read first, once, and keep only the last ones', () => {
    expect(withRecentPage([], 'a')).toEqual(['a']);
    expect(withRecentPage(['b', 'a', 'c'], 'a')).toEqual(['a', 'b', 'c']);
    const full = Array.from({ length: RECENT_PAGES }, (_, i) => `page-${i}`);
    const next = withRecentPage(full, 'new');
    expect(next).toHaveLength(RECENT_PAGES);
    expect(next[0]).toBe('new');
    expect(next).not.toContain(`page-${RECENT_PAGES - 1}`);
  });
});
