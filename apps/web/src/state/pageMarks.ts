import { MAX_PAGE_BOOKMARKS, type PageBookmark } from '@atlas/schema';
import { create } from 'zustand';
import { saveSetting } from './actions';
import { canChangeOwnPages, changeOwnPages, ownPagesOf, useOwnPages } from './ownPages';
import { SETTINGS, progressStore } from './services';

/**
 * Two ways back to pages in Guides, besides the contents and search:
 *
 * - **Bookmarks**: a star on a page keeps it, for the game the page is
 *   read with. They are the person's own data, kept with their own pages
 *   (`bookmarks` of the own pages file, see `ownPages.ts` in the schema
 *   package), never in a pack, so building the game again or updating its
 *   pack keeps them, and they travel in a pack file with the person's own
 *   things when asked.
 * - **Recently read**: the last {@link RECENT_PAGES} pages read in the
 *   game, the latest first. Kept on this device only, as a setting of the
 *   game; nothing is read from anywhere but the app itself.
 */

/** Pages remembered as read lately, at most, per game. */
export const RECENT_PAGES = 20;

/** The pages with a bookmark of a game, the latest first. */
export function bookmarksOf(gameId: string): readonly PageBookmark[] {
  return ownPagesOf(gameId).bookmarks ?? NONE;
}

const NONE: readonly PageBookmark[] = [];

/** The bookmarks of a game, kept up to date. */
export function useBookmarks(gameId: string): readonly PageBookmark[] {
  return useOwnPages((s) => (s.gameId === gameId ? (s.own.bookmarks ?? NONE) : NONE));
}

/** Whether a page has a bookmark in a game. */
export function useBookmarked(gameId: string, guideId: string): boolean {
  return useOwnPages(
    (s) => s.gameId === gameId && (s.own.bookmarks ?? NONE).some((mark) => mark.id === guideId),
  );
}

/** Whether bookmarks can be set or taken off now (the person's own pages can be changed). */
export function useCanBookmark(): boolean {
  return useOwnPages((s) => canChangeOwnPages(s));
}

/**
 * Sets a bookmark on a page (`on`), or takes it off. The newest goes first;
 * past {@link MAX_PAGE_BOOKMARKS} the oldest goes. False when the person's
 * own pages cannot be changed here, or nothing changed.
 */
export function setBookmark(guideId: string, on: boolean, now = new Date()): boolean {
  return changeOwnPages((own) => {
    const marks = own.bookmarks ?? [];
    const has = marks.some((mark) => mark.id === guideId);
    if (has === on) return own;
    const next = on
      ? [{ id: guideId, at: now.toISOString() }, ...marks].slice(0, MAX_PAGE_BOOKMARKS)
      : marks.filter((mark) => mark.id !== guideId);
    const { bookmarks: _old, ...rest } = own;
    return next.length > 0 ? { ...rest, bookmarks: next } : rest;
  });
}

// ---------------------------------------------------------------------------
// Recently read

interface RecentPagesState {
  /** The game the pages are of. */
  gameId: string | null;
  /** Page ids, the latest first. */
  pages: readonly string[];
}

export const useRecentPages = create<RecentPagesState>()(() => ({ gameId: null, pages: [] }));

/** The pages kept, read tolerantly: ids only, each once, at most {@link RECENT_PAGES}. */
export function parseRecentPages(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids = value.filter(
    (id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 400,
  );
  return [...new Set(ids)].slice(0, RECENT_PAGES);
}

/** A page put first in a list of recent pages: once, the oldest going past the most. */
export function withRecentPage(pages: readonly string[], guideId: string): string[] {
  return [guideId, ...pages.filter((id) => id !== guideId)].slice(0, RECENT_PAGES);
}

let loadingFor: string | null = null;

/** Reads the pages read lately in a game on this device. */
export async function loadRecentPages(gameId: string): Promise<void> {
  if (useRecentPages.getState().gameId === gameId || loadingFor === gameId) return;
  loadingFor = gameId;
  useRecentPages.setState({ gameId, pages: [] });
  let saved: unknown;
  try {
    saved = await progressStore().getSetting(SETTINGS.recentPages(gameId));
  } catch {
    saved = null;
  }
  if (loadingFor !== gameId) return;
  loadingFor = null;
  const read = parseRecentPages(saved);
  const now = useRecentPages.getState();
  if (now.gameId !== gameId) return;
  // A page read while the list was being read goes first, and the whole list is kept.
  if (now.pages.length === 0) {
    useRecentPages.setState({ pages: read });
    return;
  }
  const pages = [...now.pages, ...read.filter((id) => !now.pages.includes(id))].slice(
    0,
    RECENT_PAGES,
  );
  useRecentPages.setState({ pages });
  saveSetting(SETTINGS.recentPages(gameId), pages);
}

/** Notes a page read in a game, and keeps the list on this device. */
export function notePageReadRecently(gameId: string, guideId: string): void {
  const state = useRecentPages.getState();
  const before = state.gameId === gameId ? state.pages : [];
  if (before[0] === guideId) return;
  const pages = withRecentPage(before, guideId);
  useRecentPages.setState({ gameId, pages });
  saveSetting(SETTINGS.recentPages(gameId), pages);
}

/** Forgets the pages read lately in a game, on this device. */
export function forgetRecentPages(gameId: string): void {
  useRecentPages.setState({ gameId, pages: [] });
  saveSetting(SETTINGS.recentPages(gameId), []);
}
