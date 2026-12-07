import { create } from 'zustand';
import { desktop } from '../desktop';
import { notify, switchGame } from './actions';
import { openGuide } from './checklists';
import { refreshLibrary } from './library';
import type { AtlasState } from './store';
import { useAtlas } from './store';

/**
 * The Library: where the desktop app lists its games, adds maps and wikis,
 * and downloads what a game needs (see `library/` for the screens). In the
 * standard layout it is a section of its own; in the classic layout the
 * folder button opens it over the whole window. Android and the browser
 * have no Library: they keep the Games screen.
 */

/** What the right side of the Library shows. */
export type LibraryPane = 'game' | 'add' | 'settings';

/**
 * The two workspaces of an app that adds from sites (see
 * {@link workspacesOffered}): Import, where sites come in (Add, Imports,
 * Downloads, Site rules), and Library, the games on this computer, as the
 * viewer shows them. A switch at the top goes from one to the other.
 */
export type Workspace = 'import' | 'library';

/** The screens of the Import workspace, as its rail lists them. */
export type ImportPane = 'add' | 'imports' | 'downloads' | 'siterules';

/** The tabs of one import (see `importer/ImportView.tsx`). */
export type ImportTab = 'overview' | 'pages' | 'pictures' | 'site' | 'activity';

export interface LibraryViewState {
  /** Classic layout: the Library fills the window. */
  windowOpen: boolean;
  /** The game open on the right; null for the one shown. */
  gameId: string | null;
  pane: LibraryPane;
  /** The More menu of the open game. */
  more: boolean;
  /** The Downloads panel. */
  downloads: boolean;
  /** Increases when the address box should take the focus. */
  addFocus: number;
  /** The workspace shown, or shown last (Settings belongs to both). */
  workspace: Workspace;
  /** The screen of the Import workspace. */
  importPane: ImportPane;
  /** The import open in Imports; null for the first listed. */
  importId: string | null;
  importTab: ImportTab;
  /** The host whose rules file Site rules brings into view; null for none. */
  siteFocus: string | null;
}

export const useLibrary = create<LibraryViewState>()(() => ({
  windowOpen: false,
  gameId: null,
  pane: 'game',
  more: false,
  downloads: false,
  addFocus: 0,
  workspace: 'library',
  importPane: 'add',
  importId: null,
  importTab: 'overview',
  siteFocus: null,
}));

const set = useLibrary.setState;
const get = useLibrary.getState;

/**
 * Whether this app has the Library: the desktop app, not the Android app
 * (which keeps its Games screen) and not a browser (no shell at all).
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

/**
 * Whether the app has the Import workspace beside the Library: an app with
 * the Library whose build has importers and may open web pages. The viewer
 * (no importers) is the Library alone, with no switch.
 */
export function workspacesOffered(state: Pick<AtlasState, 'app' | 'config'>): boolean {
  return (
    libraryOffered(state) &&
    (state.config?.importers.length ?? 0) > 0 &&
    state.app?.imports !== false
  );
}

const workspaces = () => workspacesOffered(useAtlas.getState());

/** How the layout shows the Library and leaves it: set by the standard layout while it is shown. */
export interface LibraryHost {
  /** Shows the Library section. */
  show(): void;
  /** Shows the Import workspace. */
  import?(): void;
  /** Leaves the Library for the game shown (its map, or its guides). */
  leave(): void;
  /** Shows the settings. */
  settings(): void;
}

let host: LibraryHost | null = null;

/** Whether the Library is a section of the standard layout (which has the page editor). */
export function hasLibraryHost(): boolean {
  return host !== null;
}

/** The standard layout registers how it shows the Library; null when it goes. */
export function setLibraryHost(next: LibraryHost | null): void {
  host = next;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Opens the Library: its section, or the whole window in the classic layout. */
export function openLibrary(patch: Partial<Omit<LibraryViewState, 'windowOpen'>> = {}): void {
  set({ more: false, workspace: 'library', ...patch });
  if (host) host.show();
  else set({ windowOpen: true });
  refreshLibrary().catch((error: unknown) => {
    notify(errorText(error), 'error');
  });
}

/** Closes the Library window of the classic layout. */
export function closeLibraryWindow(): void {
  set({ windowOpen: false, more: false, downloads: false });
}

/** Leaves the Library for the game shown. */
export function leaveLibrary(): void {
  set({ more: false, downloads: false });
  if (host) host.leave();
  else closeLibraryWindow();
}

/**
 * Shows a screen of the Import workspace: its section in the standard
 * layout, or the window of the classic one.
 */
export function showImportPane(
  importPane: ImportPane,
  patch: Partial<Omit<LibraryViewState, 'windowOpen'>> = {},
): void {
  set({ more: false, workspace: 'import', importPane, ...patch });
  if (host?.import) host.import();
  else if (!host) set({ windowOpen: true });
}

/** The switch at the top: the Import workspace where it was left, or the Library. */
export function showWorkspace(workspace: Workspace): void {
  if (workspace === 'import') showImportPane(get().importPane);
  else openLibrary();
}

/** Opens one import in Imports, on a tab (Overview unless another is asked for). */
export function openImport(importId: string, importTab: ImportTab = 'overview'): void {
  showImportPane('imports', { importId, importTab });
}

/** Site rules, with the rules file of `host` brought into view when one is given. */
export function openSiteRules(host: string | null = null): void {
  showImportPane('siterules', { siteFocus: host });
}

/** Shows a tab of the import open. */
export function showImportTab(importTab: ImportTab): void {
  set({ importTab, more: false });
}

/** "Add a map, wiki or guide for a game": the steps of adding (the Add screen of the Import workspace). */
export function showLibraryAdd(): void {
  if (workspaces()) showImportPane('add');
  else openLibrary({ pane: 'add' });
}

/** Puts the focus in the address box, with the steps of adding shown. */
export function focusAddBox(): void {
  if (workspaces()) showImportPane('add', { addFocus: get().addFocus + 1 });
  else openLibrary({ pane: 'add', addFocus: get().addFocus + 1 });
}

/** Opens a game on the right of the Library. */
export function openLibraryGame(gameId: string): void {
  set({ gameId, pane: 'game', more: false });
}

/** The settings: their own section in the standard layout, the Library's right side in the classic one. */
export function openSettings(): void {
  if (host) host.settings();
  else openLibrary({ pane: 'settings' });
}

/**
 * Back from adding: to the open game of the Library, or, with the Import
 * workspace, to Imports, on the import just added when there is one.
 */
export function showLibraryGame(importId?: string | null): void {
  if (workspaces() && get().workspace === 'import') {
    set({
      importPane: 'imports',
      more: false,
      ...(importId ? { importId, importTab: 'overview' as const } : {}),
    });
    return;
  }
  set({ pane: 'game', more: false });
}

export function setMoreOpen(more: boolean): void {
  set({ more });
}

/** Downloads: its screen in the Import workspace, or the panel over the Library without it. */
export function setDownloadsOpen(downloads: boolean): void {
  if (workspaces()) {
    if (downloads) showImportPane('downloads');
    return;
  }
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
 * there and its editor. The page editor is in the standard layout; the
 * classic layout opens the page to read.
 */
export async function openPageForEditing(guideId: string, gameId?: string): Promise<void> {
  if (gameId && useAtlas.getState().game?.entry.id !== gameId) await switchGame(gameId);
  set({ more: false, downloads: false });
  if (host) {
    const [{ openPlace }, { showSection }, { openPageEditor }] = await Promise.all([
      import('../touch/reader'),
      import('../touch/state'),
      import('../touch/pages/pageEditorState'),
    ]);
    host.leave();
    showSection('guides');
    openPlace({ kind: 'page', guideId });
    openPageEditor(guideId);
  } else {
    closeLibraryWindow();
    openGuide(guideId);
  }
}

/** The game open in the Library: the one chosen, else the one shown. */
export function useOpenGameId(): string | null {
  const chosen = useLibrary((s) => s.gameId);
  const catalog = useAtlas((s) => s.catalog);
  const shown = useAtlas((s) => s.game?.entry.id ?? null);
  if (chosen && catalog.some((entry) => entry.id === chosen)) return chosen;
  return shown;
}
