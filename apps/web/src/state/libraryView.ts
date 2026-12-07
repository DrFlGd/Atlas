import { create } from 'zustand';
import { desktop } from '../desktop';
import { notify, switchGame } from './actions';
import { refreshLibrary } from './library';
import type { AtlasState } from './store';
import { useAtlas } from './store';

/**
 * The Library: where the desktop app lists its games, adds maps and wikis,
 * and downloads what a game needs (see `library/` for the screens). It is
 * a section of the layout. The Android app and a browser list their games
 * in their own Library section (`touch/GamesScreen.tsx`), without adding
 * or downloading.
 */

/** What the right side of the Library shows. */
export type LibraryPane = 'game' | 'add';

export interface LibraryViewState {
  /** The game open on the right; null for the one shown. */
  gameId: string | null;
  pane: LibraryPane;
  /** The More menu of the open game. */
  more: boolean;
  /** The Downloads panel. */
  downloads: boolean;
  /** Increases when the address box should take the focus. */
  addFocus: number;
}

export const useLibrary = create<LibraryViewState>()(() => ({
  gameId: null,
  pane: 'game',
  more: false,
  downloads: false,
  addFocus: 0,
}));

const set = useLibrary.setState;
const get = useLibrary.getState;

/**
 * Whether this app has the desktop app's Library: not the Android app
 * (which lists its games without adding) and not a browser (no shell at all).
 */
export function libraryOffered(state: Pick<AtlasState, 'app'>): boolean {
  const app = state.app;
  return (
    desktop !== null &&
    app !== null &&
    app.platform !== 'android' &&
    app.maps !== false &&
    app.folders !== false
  );
}

/** How the layout shows the Library and leaves it: set by the layout while it is shown. */
export interface LibraryHost {
  /** Shows the Library section. */
  show(): void;
  /** Leaves the Library for the game shown (its map, or its guides). */
  leave(): void;
  /** Shows the settings. */
  settings(): void;
}

let host: LibraryHost | null = null;

/**
 * Whether the layout is shown, with its Library section and its page
 * editor: always, once the app has loaded.
 */
export function hasLibraryHost(): boolean {
  return host !== null;
}

/** The layout registers how it shows the Library; null when it goes. */
export function setLibraryHost(next: LibraryHost | null): void {
  host = next;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Opens the Library section. */
export function openLibrary(patch: Partial<LibraryViewState> = {}): void {
  set({ more: false, ...patch });
  host?.show();
  refreshLibrary().catch((error: unknown) => {
    notify(errorText(error), 'error');
  });
}

/** Leaves the Library for the game shown. */
export function leaveLibrary(): void {
  set({ more: false, downloads: false });
  host?.leave();
}

/** "Add a map, wiki or guide for a game": the steps of adding, on the right. */
export function showLibraryAdd(): void {
  openLibrary({ pane: 'add' });
}

/** Puts the focus in the address box, with the steps of adding on the right. */
export function focusAddBox(): void {
  openLibrary({ pane: 'add', addFocus: get().addFocus + 1 });
}

/** Opens a game on the right. */
export function openLibraryGame(gameId: string): void {
  set({ gameId, pane: 'game', more: false });
}

/** The settings: a section of their own. */
export function openSettings(): void {
  host?.settings();
}

/** Back to the open game from adding or the settings. */
export function showLibraryGame(): void {
  set({ pane: 'game', more: false });
}

export function setMoreOpen(more: boolean): void {
  set({ more });
}

export function setDownloadsOpen(downloads: boolean): void {
  set({ downloads, more: false });
}

/** "Show": shows a game and leaves the Library for it. */
export async function showGame(gameId: string): Promise<void> {
  if (useAtlas.getState().game?.entry.id !== gameId) await switchGame(gameId);
  leaveLibrary();
}

/**
 * "Edit" on a page of a wiki: shows its game (when `gameId` is another
 * game than the one shown), leaves the Library for Guides, opens the page
 * there and its editor.
 */
export async function openPageForEditing(guideId: string, gameId?: string): Promise<void> {
  if (gameId && useAtlas.getState().game?.entry.id !== gameId) await switchGame(gameId);
  set({ more: false, downloads: false });
  const [{ openPlace }, { showSection }, { openPageEditor }] = await Promise.all([
    import('../touch/reader'),
    import('../touch/state'),
    import('../touch/pages/pageEditorState'),
  ]);
  host?.leave();
  showSection('guides');
  openPlace({ kind: 'page', guideId });
  openPageEditor(guideId);
}

/** The game open in the Library: the one chosen, else the one shown. */
export function useOpenGameId(): string | null {
  const chosen = useLibrary((s) => s.gameId);
  const catalog = useAtlas((s) => s.catalog);
  const shown = useAtlas((s) => s.game?.entry.id ?? null);
  if (chosen && catalog.some((entry) => entry.id === chosen)) return chosen;
  return shown;
}
