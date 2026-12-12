import type { ContentCounts, PackDetails, PackFileHeader } from '../desktop';

/**
 * What a game holds, in words, with its pages of a wiki or guide counted
 * apart from the notes of its locations. A pack's `guides.json` holds both:
 * a guide tied to exactly one location is that location's note, shown with
 * the location, never listed as a page (see `checklists.ts` in the core
 * package). `contents.guides` counts every guide, as a pack file's
 * description does, so a game read from a map with a note for each
 * location would seem to hold thousands of guides. The shell counts the
 * pages apart (`PackDetails.pages`).
 */

const numberFormat = new Intl.NumberFormat('en');

const count = (n: number, one: string, many: string) =>
  `${numberFormat.format(n)} ${n === 1 ? one : many}`;

/**
 * The pages of a wiki or guide a game holds: `pages` as the shell counted
 * them, else every guide of a game with no location (none can be a note);
 * null when not known (an older shell, for a game with locations).
 */
export function pagesOf(
  contents: Pick<ContentCounts, 'guides' | 'locations'>,
  pages?: number | null,
): number | null {
  if (typeof pages === 'number') return pages;
  return contents.locations === 0 ? contents.guides : null;
}

/** The pages of a game as its details say (see {@link pagesOf}). */
export const detailsPages = (details: Pick<PackDetails, 'contents' | 'pages'>): number | null =>
  pagesOf(details.contents, details.pages);

/**
 * The pages of a pack file's game: those its description lists for a game
 * with a map (its contents' pages), every guide for one without a map and
 * location; null when not known.
 */
export function headerPages(
  header: Pick<PackFileHeader, 'contents' | 'maps' | 'guides'>,
): number | null {
  if (header.maps && header.maps.length > 0) {
    return (header.guides ?? []).reduce((sum, guide) => sum + guide.pages, 0);
  }
  return pagesOf(header.contents);
}

/**
 * What a game holds, in a few words: "4 maps, 3,387 locations" for a map,
 * "146 pages" for a wiki or guide, "4 maps, 3,387 locations, 146 pages"
 * for both; null for nothing. Pages not known are left out.
 */
export function holdsWordsOf(held: {
  maps: number;
  locations: number;
  pages: number | null;
}): string | null {
  const { maps, locations, pages } = held;
  const parts = [
    maps > 0 ? count(maps, 'map', 'maps') : null,
    maps > 0 || locations > 0 ? count(locations, 'location', 'locations') : null,
    pages !== null && pages > 0 ? count(pages, 'page', 'pages') : null,
  ].filter((part) => part !== null);
  return parts.length > 0 ? parts.join(', ') : null;
}
