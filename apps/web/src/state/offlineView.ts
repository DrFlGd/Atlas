import { create } from 'zustand';
import { desktop, type DesktopBridge, type OfflinePlace } from '../desktop';
import { notify } from './actions';

/**
 * "Offline site" in the reader: a game's offline copy of its site, shown
 * by the shell in a view of its own placed over the reader's page area
 * (see `offline/play.rs` in the desktop shell and `OfflineSiteArea.tsx`).
 * The web app says where the area is as it moves and changes size, hides
 * the view while one of its menus or dialogs stands over it, and closes it
 * when the person leaves the page, chooses a look, or presses Back.
 *
 * The view belongs to one visit of the reader: going to another place
 * leaves it, and Back from it shows the same place in the app's look.
 *
 * "Pop out" shows the same view in a window of its own (`offline/out.rs`),
 * one for all games: while it is open ({@link OfflineViewState.out}), the
 * reader's page area says so with "Bring it back", and asking for the
 * offline site of any page (the look menu's "Offline site", "Open in
 * planner", a link to a page the copy holds) shows it in that window.
 * The window closing by itself shows the reader's own page again; "Bring
 * it back" closes it and shows the page it was on in the reader.
 */

export interface OfflineShown {
  /** The pack folder of the game whose copy is shown. */
  packId: string;
  /** The page it opened on, one the copy holds. */
  url: string;
  /** The game shown in Guides when it was opened (its library id). */
  gameId: string;
  /** The visit of the reader it belongs to (`serial`, see `reader.ts`). */
  visit: number;
  /** What the page is called in the app, for the window's title until the page gives its own. */
  title?: string;
}

/** The "Offline site" window of its own, while it is open. */
export interface OfflineOut {
  /** The game whose copy it shows. */
  packId: string;
  /** The page it was asked to show last. */
  url: string;
  /** Which window (the shell's serial); null while it opens. */
  serial: number | null;
}

interface OfflineViewState {
  shown: OfflineShown | null;
  /** Reader page areas on screen that can show the view. */
  areas: number;
  /** The window of its own, while it is open. */
  out: OfflineOut | null;
}

export const useOfflineView = create<OfflineViewState>()(() => ({
  shown: null,
  areas: 0,
  out: null,
}));

const get = useOfflineView.getState;
const set = useOfflineView.setState;

/** The shell's calls for the view and its window, and its events. */
type Shell = Pick<DesktopBridge, 'offlineSite' | 'events'>;

/** Whether the offline site is shown in a window of its own. */
export const isOut = (): boolean => get().out !== null;

/**
 * Shows the offline copy of game `packId` at `url` in the reader, for the
 * visit `visit`; while the window of its own is open, in that window (the
 * reader then says so).
 */
export function showOfflineSite(shown: OfflineShown, shell: Shell | null = desktop): void {
  if (get().out && shell) {
    set({ shown });
    void toWindow(shown, shell);
    return;
  }
  set({ shown });
}

/** Leaves the offline site: the reader shows its place in the app's look again (the window stays). */
export function leaveOfflineSite(): void {
  if (get().shown) set({ shown: null });
}

/** The window's title until the page gives its own. */
const titleOf = (shown: OfflineShown): string => shown.title ?? hostOf(shown.url);

/** The host of an address, or the address. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

let listening: Shell | null = null;

/** Hears the window closing by itself, once for a shell. */
function listenForClose(shell: Shell): void {
  if (listening === shell) return;
  listening = shell;
  void shell.events
    .offlineWindowClosed((closed) => {
      const { out } = get();
      if (!out || (out.serial !== null && out.serial !== closed.serial)) return;
      // The reader shows its own page again.
      set({ out: null, shown: null });
    })
    .catch(() => undefined);
}

/** Asks the shell to show `shown` in the window of its own (opening it where it is not). */
async function toWindow(shown: OfflineShown, shell: Shell): Promise<void> {
  listenForClose(shell);
  set({ out: { packId: shown.packId, url: shown.url, serial: get().out?.serial ?? null } });
  try {
    const serial = await inOrder(() =>
      shell.offlineSite.popOut(shown.packId, shown.url, titleOf(shown)),
    );
    const { out } = get();
    if (out?.packId === shown.packId && out.url === shown.url) set({ out: { ...out, serial } });
  } catch (error) {
    const { out } = get();
    if (out?.packId === shown.packId && out.url === shown.url) set({ out: null });
    notify(
      `The offline site’s window could not be opened: ${error instanceof Error ? error.message : String(error)}`,
      'error',
    );
  }
}

/**
 * "Pop out": shows the offline site the reader shows in a window of its
 * own; the reader says it is shown there.
 */
export function popOutOfflineSite(shell: Shell | null = desktop): Promise<void> {
  const { shown } = get();
  if (!shown || !shell) return Promise.resolve();
  return toWindow(shown, shell);
}

/**
 * "Bring it back": closes the window of its own and shows, in the reader,
 * the page it was on (when it is of the game the reader shows).
 */
export async function bringOfflineSiteBack(shell: Shell | null = desktop): Promise<void> {
  if (!shell) {
    set({ out: null });
    return;
  }
  const brought = await inOrder(() => shell.offlineSite.closeWindow()).catch(() => null);
  const { shown } = get();
  const url =
    shown && brought?.url && brought.packId === shown.packId ? brought.url : (shown?.url ?? null);
  set({ out: null, shown: shown && url ? { ...shown, url } : shown });
}

/** Whether a reader is on screen that can show the view (see {@link readerArea}). */
export const canShowInReader = (): boolean => useOfflineView.getState().areas > 0;

/** Counts a reader on screen while it is; the function given back ends that. */
export function readerArea(): () => void {
  useOfflineView.setState((state) => ({ areas: state.areas + 1 }));
  let counted = true;
  return () => {
    if (!counted) return;
    counted = false;
    useOfflineView.setState((state) => ({ areas: Math.max(0, state.areas - 1) }));
  };
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Runs the shell's calls for the view one after another, in the order
 * asked: a place never comes before the view it moves is open, and a view
 * opened again after it was closed comes after the close.
 */
export function inOrder<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next.catch(() => undefined);
  return next;
}

/** A rectangle on screen, in the web app's pixels. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where the view stands over `box` (see `Place` in the shell); null when the area has no room. */
export function placeOf(box: Box, scale: number, shown: boolean): OfflinePlace | null {
  if (!(box.width >= 1 && box.height >= 1) || !(scale > 0)) return null;
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    x: round(box.left),
    y: round(box.top),
    width: round(box.width),
    height: round(box.height),
    scale,
    shown,
  };
}

/**
 * The menus, dialogs and lists of the app that may stand over the reader's
 * page area: the view, which is drawn above the whole app, is hidden while
 * one of them does.
 */
export const OVER_THE_VIEW =
  '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"], [role="tooltip"], [aria-modal="true"], dialog[open], [data-over-offline-site]';

/** Whether any of `boxes` overlaps `area`. */
export function overlaps(area: Box, boxes: readonly Box[]): boolean {
  return boxes.some(
    (box) =>
      box.width > 0 &&
      box.height > 0 &&
      box.left < area.left + area.width &&
      box.left + box.width > area.left &&
      box.top < area.top + area.height &&
      box.top + box.height > area.top,
  );
}

/** Whether a menu or dialog of the app (see {@link OVER_THE_VIEW}) stands over `area`. */
export function coveredByApp(area: Box, root: ParentNode = document): boolean {
  const boxes = [...root.querySelectorAll(OVER_THE_VIEW)].map((element) =>
    element.getBoundingClientRect(),
  );
  return overlaps(area, boxes);
}

/** The shell's calls for the view, or none outside the desktop app. */
export function offlineShell(bridge: DesktopBridge | null = desktop) {
  return bridge?.offlineSite ?? null;
}
