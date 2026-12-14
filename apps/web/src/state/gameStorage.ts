import { create } from 'zustand';
import { formatBytes } from '../components/downloadFormat';
import { desktop, type GameStorage, type Leftover } from '../desktop';

/**
 * "Storage" (the Importer): how much room each game takes on this
 * computer, measured from its folder by the shell (`storage.rs`), part by
 * part, and the total of the Library; and "Find files no game uses" in the
 * maps folder. Measuring a large folder can be stopped. Nothing here
 * removes anything without the person's word: the screens ask first.
 */

export type MeasureState =
  | { kind: 'measuring' }
  | { kind: 'done'; figures: GameStorage }
  | { kind: 'failed'; message: string };

interface StorageState {
  byId: Record<string, MeasureState>;
  /** The Library's total, while it is measured and once it is. */
  total:
    | { kind: 'measuring'; done: number; of: number; bytes: number }
    | { kind: 'done'; bytes: number; games: number; stopped: boolean }
    | null;
}

export const useGameStorage = create<StorageState>()(() => ({ byId: {}, total: null }));

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The parts of a game's room, in the order shown, with their names. */
export const STORAGE_PARTS = [
  { id: 'pages', label: 'Pages' },
  { id: 'pictures', label: 'Pictures' },
  { id: 'mapImages', label: 'Map images' },
  { id: 'videos', label: 'Videos' },
  { id: 'offline', label: 'Offline copy' },
  { id: 'look', label: 'Look files' },
  { id: 'previous', label: 'Earlier copy' },
  { id: 'other', label: 'Other' },
] as const satisfies readonly { id: keyof GameStorage; label: string }[];

export type StoragePart = (typeof STORAGE_PARTS)[number]['id'];

/** A part's share of the whole, from 0 to 1. */
export function shareOf(figures: GameStorage, part: StoragePart): number {
  return figures.total > 0 ? figures[part] / figures.total : 0;
}

/** Bytes in words: "1.2 GB". */
export function roomWords(bytes: number): string {
  return formatBytes(bytes);
}

/** Measures the room the game `packId` takes. */
export async function measureGame(packId: string): Promise<GameStorage | null> {
  const measure = desktop?.safety?.measure;
  if (!measure) return null;
  useGameStorage.setState((state) => ({
    byId: { ...state.byId, [packId]: { kind: 'measuring' } },
  }));
  try {
    const figures = await measure(packId);
    useGameStorage.setState((state) => ({
      byId: { ...state.byId, [packId]: { kind: 'done', figures } },
    }));
    return figures;
  } catch (error) {
    useGameStorage.setState((state) => ({
      byId: { ...state.byId, [packId]: { kind: 'failed', message: errorText(error) } },
    }));
    return null;
  }
}

/** Stops measuring the game `packId`, or the whole Library (null). */
export function stopMeasuring(packId: string | null): void {
  if (packId === null) stopTotal.asked = true;
  void desktop?.safety?.cancelMeasure?.(packId).catch(() => undefined);
}

/** Whether measuring the Library was asked to stop. */
const stopTotal = { asked: false };
/** Read afresh each time: Stop is pressed while the Library is measured. */
const stopAsked = (): boolean => stopTotal.asked;

/** Measures every game of `packIds`, one at a time, for the Library's total. */
export async function measureLibrary(packIds: readonly string[]): Promise<void> {
  if (!desktop?.safety?.measure) return;
  stopTotal.asked = false;
  let bytes = 0;
  let games = 0;
  let stopped = false;
  useGameStorage.setState({ total: { kind: 'measuring', done: 0, of: packIds.length, bytes: 0 } });
  for (const id of packIds) {
    if (stopAsked()) {
      stopped = true;
      break;
    }
    const figures = await measureGame(id);
    if (figures) {
      bytes += figures.total;
      games += 1;
      if (figures.stopped) stopped = true;
    }
    useGameStorage.setState({
      total: { kind: 'measuring', done: games, of: packIds.length, bytes },
    });
  }
  useGameStorage.setState({ total: { kind: 'done', bytes, games, stopped } });
}

/** What a file or folder no game uses is, in words. */
export function leftoverWords(leftover: Pick<Leftover, 'kind' | 'name'>): string {
  switch (leftover.kind) {
    case 'previousCopies':
      return `Earlier copies of a game that is not in the Library any more (${leftover.name.split('/').pop() ?? ''})`;
    case 'removing':
      return 'A game whose removal did not finish';
    case 'unfinished':
      return 'Left by a session or download that did not finish';
    case 'part':
      return 'A file that was not written to the end';
  }
}

/** For tests: as when the app starts. */
export function resetGameStorage(): void {
  stopTotal.asked = false;
  useGameStorage.setState({ byId: {}, total: null });
}
