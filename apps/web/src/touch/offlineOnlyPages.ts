import type { GuideContents } from '@atlas/core';
import type { GuideEntry } from '@atlas/schema';

/**
 * Pages kept only in a game's offline copy of its site (a guide's
 * `offlineOnly`, see `entities.ts` in `@atlas/schema`); the reader shows
 * them with `OfflineOnly.tsx`.
 */

/** Whether a page is kept only in the offline copy of its site. */
export const isOfflineOnly = (guide: GuideEntry | null | undefined): boolean =>
  guide?.offlineOnly === true;

/** Whether an entry of the contents is such a page, or a section led by one. */
export function entryOfflineOnly(
  contents: GuideContents,
  entry: { kind: 'page'; guide: GuideEntry } | { kind: 'section'; section: { id: string } },
): boolean {
  return entry.kind === 'page'
    ? isOfflineOnly(entry.guide)
    : isOfflineOnly(contents.leadPage(entry.section.id));
}
