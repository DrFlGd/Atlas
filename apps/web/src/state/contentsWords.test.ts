import { describe, expect, it } from 'vitest';
import { headerPages, holdsWordsOf, pagesOf } from './contentsWords';

describe('what a game holds, in words', () => {
  it('says maps and locations for a map, never its locations’ notes as pages', () => {
    expect(holdsWordsOf({ maps: 4, locations: 3387, pages: 0 })).toBe('4 maps, 3,387 locations');
    expect(holdsWordsOf({ maps: 4, locations: 3387, pages: null })).toBe('4 maps, 3,387 locations');
    expect(holdsWordsOf({ maps: 1, locations: 1, pages: 0 })).toBe('1 map, 1 location');
  });

  it('says pages for a wiki or guide, and all three for a game with both', () => {
    expect(holdsWordsOf({ maps: 0, locations: 0, pages: 146 })).toBe('146 pages');
    expect(holdsWordsOf({ maps: 4, locations: 3387, pages: 146 })).toBe(
      '4 maps, 3,387 locations, 146 pages',
    );
    expect(holdsWordsOf({ maps: 0, locations: 0, pages: 0 })).toBe(null);
  });

  it('takes the pages the shell counted, else every guide of a game without locations', () => {
    expect(pagesOf({ guides: 3500, locations: 3387 }, 146)).toBe(146);
    expect(pagesOf({ guides: 3500, locations: 3387 })).toBe(null);
    expect(pagesOf({ guides: 146, locations: 0 })).toBe(146);
  });

  it('reads a pack file’s pages from its description', () => {
    const contents = {
      maps: 4,
      layers: 4,
      locations: 3387,
      categories: 20,
      regions: 0,
      checklists: 0,
      guides: 3533,
    };
    const map = { name: 'A', locations: 3387 } as never;
    expect(headerPages({ contents, maps: [map], guides: [] })).toBe(0);
    expect(
      headerPages({ contents, maps: [map], guides: [{ title: 'W', type: 'wiki', pages: 146 }] }),
    ).toBe(146);
    expect(headerPages({ contents: { ...contents, maps: 0, locations: 0, guides: 12 } })).toBe(12);
  });
});
