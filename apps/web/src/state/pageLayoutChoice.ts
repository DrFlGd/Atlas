import { isPageLayout, shownPageLayout, type PageLayout } from '@atlas/schema';
import { create } from 'zustand';
import { saveSetting } from './actions';
import { SETTINGS, progressStore } from './services';

/**
 * The layout the pages of each source are read in (see `pageLayout.ts` in
 * `@atlas/schema`): as a wiki's, with the menu beside the page, or as a
 * guide's, with the menu in a bar across the top. The site's rules file
 * says which (its pack's `pageLayout`); the person can change it for each
 * source, from the page-look button of Guides (`PageLookMenu.tsx`), and
 * that choice is kept on this device, by the game id of the source's
 * pages.
 */

export const usePageLayouts = create<{
  /** The person's choice for each source asked for, by the game id of its pages; null for none. */
  chosen: Readonly<Record<string, PageLayout | null>>;
}>()(() => ({ chosen: {} }));

const asked = new Set<string>();

/** Reads the person's choice for a source, once in a session. */
export async function loadPageLayout(sourceId: string): Promise<void> {
  if (asked.has(sourceId)) return;
  asked.add(sourceId);
  let value: unknown = null;
  try {
    value = await progressStore().getSetting(SETTINGS.guidesLayout(sourceId));
  } catch {
    // As the pack says.
  }
  // One chosen while it was read is newer.
  if (usePageLayouts.getState().chosen[sourceId] !== undefined) return;
  usePageLayouts.setState({
    chosen: { ...usePageLayouts.getState().chosen, [sourceId]: isPageLayout(value) ? value : null },
  });
}

/** Shows a source's pages in a layout from now on, and keeps that for the next time. */
export function choosePageLayout(sourceId: string, layout: PageLayout): void {
  asked.add(sourceId);
  usePageLayouts.setState({ chosen: { ...usePageLayouts.getState().chosen, [sourceId]: layout } });
  saveSetting(SETTINGS.guidesLayout(sourceId), layout);
}

/** What a source's pack says of its layout: what its site's rules file chose, or null. */
export function packPageLayout(source: {
  pack: { manifest: { pageLayout?: PageLayout } };
}): PageLayout | null {
  return source.pack.manifest.pageLayout ?? null;
}

/** The layout a source's pages are shown in: the person's choice, else its pack's, else a wiki's. */
export function pageLayoutOf(
  source: { gameId: string; pack: { manifest: { pageLayout?: PageLayout } } } | undefined,
  chosen: Readonly<Record<string, PageLayout | null>>,
): PageLayout {
  if (!source) return shownPageLayout(null, null);
  return shownPageLayout(chosen[source.gameId], packPageLayout(source));
}
