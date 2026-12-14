import { create } from 'zustand';
import { desktop, type CopyCounts, type PreviousCopy, type WentBack } from '../desktop';
import { SETTINGS, progressStore } from './services';

/**
 * "Go back to the copy before a session" (the Importer): before a session
 * or "Build again from saved pages" writes a game, the shell keeps the game
 * as it was (`previous.rs`), once for each session and game. The import's
 * Overview offers to go back to it, with what differs, and asks first.
 *
 * How many copies a game keeps is the person's setting (Settings, Adding),
 * one by default, 0 to keep none; it is kept in the app's own settings.
 */

export const DEFAULT_KEEP = 1;
export const MAX_KEEP = 10;
/** The choices of the setting. */
export const KEEP_CHOICES: readonly number[] = [0, 1, 2, 3, 5, 10];

interface CopiesSetting {
  keep: number;
  loaded: boolean;
}

export const useCopiesSetting = create<CopiesSetting>()(() => ({
  keep: DEFAULT_KEEP,
  loaded: false,
}));

/** The setting as stored: a whole number from 0 to {@link MAX_KEEP}, else the default. */
export function keepOf(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_KEEP
    ? value
    : DEFAULT_KEEP;
}

/** Reads the setting (once; then as kept here). */
export async function loadCopiesSetting(): Promise<number> {
  const state = useCopiesSetting.getState();
  if (state.loaded) return state.keep;
  try {
    const keep = keepOf(await progressStore().getSetting(SETTINGS.previousCopies));
    useCopiesSetting.setState({ keep, loaded: true });
    return keep;
  } catch {
    useCopiesSetting.setState({ loaded: true });
    return useCopiesSetting.getState().keep;
  }
}

/** Changes how many copies a game keeps, and keeps the choice. */
export async function setCopiesKeep(keep: number): Promise<void> {
  const value = keepOf(keep);
  useCopiesSetting.setState({ keep: value, loaded: true });
  try {
    await progressStore().putSetting(SETTINGS.previousCopies, value);
  } catch {
    // Kept until the app closes.
  }
}

/** The sessions and games a copy was kept for already, by `<session>\n<game>`. */
const kept = new Set<string>();
const MAX_REMEMBERED = 2000;

/**
 * Keeps a copy of the game `packId` before session `session` (a session,
 * or one build again) first writes it; later writes of the same session
 * keep none. Never throws, and never stops the session: a copy that could
 * not be kept is said in the activity log by the shell.
 */
export async function keepBeforeWrite(
  packId: string,
  why: 'session' | 'rebuild',
  session: string,
): Promise<PreviousCopy | null> {
  const keepCopy = desktop?.safety?.keepCopy;
  if (!__ATLAS_DOWNLOADS__ || !keepCopy) return null;
  const key = `${session}\n${packId}`;
  if (kept.has(key)) return null;
  if (kept.size >= MAX_REMEMBERED) kept.clear();
  kept.add(key);
  const keep = await loadCopiesSetting();
  if (keep === 0) return null;
  return keepCopy(packId, why, keep).catch(() => null);
}

/** For tests: as when the app starts. */
export function resetPreviousCopies(): void {
  kept.clear();
  useCopiesSetting.setState({ keep: DEFAULT_KEEP, loaded: false });
}

/** "7 Dec 2026, 14:05", from an ISO time. */
export function copyDate(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return `${at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, ${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

/** One line of what differs: "Pages: 120 now, 100 in the copy". */
export interface CountChange {
  what: 'Pages' | 'Pictures' | 'Locations' | 'Maps';
  now: number;
  copy: number;
}

/** What differs between the game now and a copy, part by part (each part, changed or not). */
export function countChanges(now: CopyCounts, copy: CopyCounts): CountChange[] {
  return [
    { what: 'Pages', now: now.pages, copy: copy.pages },
    { what: 'Pictures', now: now.pictures, copy: copy.pictures },
    { what: 'Locations', now: now.locations, copy: copy.locations },
    { what: 'Maps', now: now.maps, copy: copy.maps },
  ];
}

/** What differs, in one sentence: "50 pages fewer and 3 pictures more than now", or that nothing does. */
export function changesInWords(now: CopyCounts, copy: CopyCounts): string {
  const parts = countChanges(now, copy)
    .filter((one) => one.now !== one.copy)
    .map((one) => {
      const by = Math.abs(one.copy - one.now);
      const noun = by === 1 ? one.what.toLowerCase().replace(/s$/u, '') : one.what.toLowerCase();
      return `${by.toLocaleString('en')} ${noun} ${one.copy > one.now ? 'more' : 'fewer'}`;
    });
  if (parts.length === 0) return 'The same numbers of pages, pictures, locations and maps as now.';
  const last = parts.pop();
  return `${parts.length > 0 ? `${parts.join(', ')} and ${last}` : last} than now.`;
}

/** Why a copy was kept, in words. */
export function whyInWords(copy: Pick<PreviousCopy, 'why'>): string {
  switch (copy.why) {
    case 'session':
      return 'Kept before a session';
    case 'rebuild':
      return 'Kept before Build again from saved pages';
    case 'back':
      return 'The game before you went back to a copy';
  }
}

/**
 * Goes back to the copy `name` of the game `packId`: the game as it is
 * now is kept as a copy, to go back again.
 */
export async function goBackToCopy(packId: string, name: string): Promise<WentBack> {
  const goBack = desktop?.safety?.goBack;
  if (!goBack) throw new Error('This app does not keep earlier copies.');
  const keep = await loadCopiesSetting();
  return goBack(packId, name, keep);
}
