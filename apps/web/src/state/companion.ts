import { create } from 'zustand';
import { desktop, type CompanionOffer, type CompanionState } from '../desktop';
import { notify, saveSetting } from './actions';
import { SETTINGS, progressStore } from './services';
import type { AtlasState } from './store';

/**
 * "Keep on top": a small second window of the app that stays above other
 * windows, over the game, showing the game shown's map, a list or a guide
 * page (see the shell's `companion` module). It is this app in a window of
 * its own, with `?companion=1` in its address: it shows the phone's
 * layout, with a bar at its top for how see-through it is and whether
 * presses go through it; it follows the game and profile of the app's
 * window, and both show the same progress and own things (see
 * `windowSync.ts`).
 *
 * Offered in the desktop app (the shell says which parts this system has,
 * `DesktopInfo.companion`). In a browser and in the Android app there is
 * no window that stays on top, so nothing of it is shown.
 */

/** The views the small window opens at. */
export type CompanionView = 'map' | 'lists' | 'guides';

/** Whether this window is the small window on top. */
export const isCompanion = (search: string = location.search): boolean =>
  new URLSearchParams(search).get('companion') === '1';

/** Where the small window was asked to open: its view, and a guide page in Guides. */
export function companionStart(search: string = location.search): {
  view: CompanionView;
  page: string | null;
} {
  const params = new URLSearchParams(search);
  const asked = params.get('view');
  const view: CompanionView = asked === 'lists' || asked === 'guides' ? asked : 'map';
  const page = params.get('page');
  return { view, page: page && page.length <= 400 ? page : null };
}

/** What the small window offers in this app, or null where it is not offered. */
export function companionOffer(state: Pick<AtlasState, 'app'>): CompanionOffer | null {
  return desktop && state.app?.platform !== 'android' ? (state.app?.companion ?? null) : null;
}

/** How see-through the small window may be made, at most: never fully gone. */
export const LEAST_OPACITY = 0.3;

export interface CompanionShown extends CompanionState {
  /** How opaque the small window is shown, from {@link LEAST_OPACITY} to 1. */
  opacity: number;
  /** A change asked of the shell is under way. */
  busy: boolean;
}

export const useCompanion = create<CompanionShown>()(() => ({
  open: false,
  clickThrough: false,
  opacity: 1,
  busy: false,
}));

/** An opacity kept, read tolerantly. */
export function parseOpacity(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(1, Math.max(LEAST_OPACITY, Math.round(value * 100) / 100))
    : 1;
}

/** Reads the opacity kept on this device, and how the small window is now. */
export async function loadCompanion(): Promise<void> {
  try {
    const saved = await progressStore().getSetting(SETTINGS.companionOpacity);
    useCompanion.setState({ opacity: parseOpacity(saved) });
  } catch {
    // As opaque as any window.
  }
  if (!desktop) return;
  try {
    const now = await desktop.companion.state();
    useCompanion.setState(now);
  } catch {
    // An older shell, or none here.
  }
}

/** Follows what the shell says of the small window. Returns a function that stops it. */
export function followCompanion(): () => void {
  if (!desktop) return () => undefined;
  let stop: (() => void) | null = null;
  let stopped = false;
  void desktop.events
    .companionChanged((state) => {
      useCompanion.setState(state);
    })
    .then((unlisten) => {
      if (stopped) unlisten();
      else stop = unlisten;
    });
  return () => {
    stopped = true;
    stop?.();
  };
}

/** Asks the shell for a change, and shows what it answers, or why not. */
async function ask(change: () => Promise<CompanionState>): Promise<boolean> {
  useCompanion.setState({ busy: true });
  try {
    useCompanion.setState(await change());
    return true;
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error), 'error');
    return false;
  } finally {
    useCompanion.setState({ busy: false });
  }
}

/** Opens the small window at a view (and a guide page), or brings it forward. */
export function openCompanion(view: CompanionView, page?: string): Promise<boolean> {
  const bridge = desktop;
  if (!bridge) return Promise.resolve(false);
  return ask(() => bridge.companion.open(view, page));
}

/** Closes the small window. */
export function closeCompanion(): Promise<boolean> {
  const bridge = desktop;
  if (!bridge) return Promise.resolve(false);
  return ask(() => bridge.companion.close());
}

/** Lets presses go through the small window, or stops it. */
export function setClickThrough(on: boolean): Promise<boolean> {
  const bridge = desktop;
  if (!bridge) return Promise.resolve(false);
  return ask(() => bridge.companion.clickThrough(on));
}

/** Sets how see-through the small window is, and keeps it on this device. */
export function setCompanionOpacity(opacity: number): void {
  const value = parseOpacity(opacity);
  useCompanion.setState({ opacity: value });
  saveSetting(SETTINGS.companionOpacity, value);
}
