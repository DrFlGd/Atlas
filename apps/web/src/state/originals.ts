import type { OriginalsIndex } from '@atlas/schema';
import { create } from 'zustand';
import { readOriginalsAt } from '../originalView/keepOriginals';
import { lookOf, useOwnPages } from './ownPages';
import type { LoadedGame } from './store';

/**
 * The original pages of the game shown (see `originalPages.ts` in
 * `@atlas/schema`): the list of them, read from its pack when the game is
 * opened in Guides and again once more pages are kept.
 */
interface OriginalsState {
  /** The pack whose list is read. */
  packId: string | null;
  /** Its list; null for a pack without one. */
  index: OriginalsIndex | null;
  /** Counts each time the list was read again. */
  revision: number;
}

export const useOriginals = create<OriginalsState>()(() => ({
  packId: null,
  index: null,
  revision: 0,
}));

/** Reads again the list of the original pages of pack `packId`, served at `packUrl`. */
export async function refreshOriginals(packId: string, packUrl: string): Promise<void> {
  const index = await readOriginalsAt(packUrl);
  useOriginals.setState((s) => ({ packId, index, revision: s.revision + 1 }));
}

/**
 * The file of the original of page `guideId` of the game, when the person
 * shows the original pages (`lookOf`) and the pack keeps one; else null.
 */
export function useOriginalFile(game: LoadedGame, guideId: string | undefined): string | null {
  const choice = lookOf(game, useOwnPages());
  const originals = useOriginals();
  if (choice.look !== 'original' || !guideId) return null;
  if (originals.packId !== game.entry.id) return null;
  return originals.index?.pages[guideId] ?? null;
}
