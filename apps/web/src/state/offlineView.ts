import { create } from 'zustand';
import { desktop, type DesktopBridge, type OfflinePlace } from '../desktop';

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
}

interface OfflineViewState {
  shown: OfflineShown | null;
  /** Reader page areas on screen that can show the view. */
  areas: number;
}

export const useOfflineView = create<OfflineViewState>()(() => ({ shown: null, areas: 0 }));

/** Shows the offline copy of game `packId` at `url` in the reader, for the visit `visit`. */
export function showOfflineSite(shown: OfflineShown): void {
  useOfflineView.setState({ shown });
}

/** Leaves the offline site: the reader shows its place in the app's look again. */
export function leaveOfflineSite(): void {
  if (useOfflineView.getState().shown) useOfflineView.setState({ shown: null });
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
