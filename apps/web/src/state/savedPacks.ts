import { MANIFEST_FILE, packReadSchemas, type PackData } from '@atlas/schema';
import { packSaves } from './packTurns';

/**
 * The pack a page just saved, kept in memory for the next page of the same
 * game (S2 of the review): a large wiki's pack is no longer opened from
 * disk for every page. It is used only while nothing else saved the game
 * since (`packTurns.ts` counts every save), and with its manifest read from
 * disk again, since downloads record their map images there. It is taken
 * when used, so an importer that changes the pack it is given never
 * changes the kept one, and forgotten after a while unused.
 */

/** The most games whose pack is kept at once. */
export const MAX_KEPT_PACKS = 2;
/** How long a pack is kept unused (ms). */
export const KEPT_PACK_MS = 2 * 60 * 1000;

const kept = new Map<
  string,
  { saves: number; data: PackData; timer: ReturnType<typeof setTimeout> }
>();

const drop = (packId: string) => {
  const one = kept.get(packId);
  if (!one) return;
  clearTimeout(one.timer);
  kept.delete(packId);
};

/** Keeps the pack `data` just saved as the game `packId` (after its save was noted). */
export function keepSavedPack(packId: string, data: PackData): void {
  drop(packId);
  const timer = setTimeout(() => {
    drop(packId);
  }, KEPT_PACK_MS);
  kept.set(packId, { saves: packSaves(packId), data, timer });
  for (const id of kept.keys()) {
    if (kept.size <= MAX_KEPT_PACKS) break;
    drop(id);
  }
}

/** Forgets every pack kept. */
export function forgetSavedPacks(): void {
  for (const id of [...kept.keys()]) drop(id);
}

/** Whether a pack is kept for the game `packId` now. */
export const keepsSavedPack = (packId: string): boolean => kept.has(packId);

/**
 * The pack last saved as the game `packId`, with its manifest as it is on
 * disk at `packUrl` now; null when none is kept, the game was saved since
 * by anything else, or its manifest cannot be read (the caller opens the
 * pack then).
 */
export async function takeSavedPack(
  packId: string,
  packUrl: string,
  doFetch: typeof fetch = (input, init) => fetch(input, init),
): Promise<PackData | null> {
  const one = kept.get(packId);
  drop(packId);
  if (one?.saves !== packSaves(packId)) return null;
  try {
    const base = new URL(packUrl);
    if (!base.pathname.endsWith('/')) base.pathname += '/';
    const response = await doFetch(new URL(MANIFEST_FILE, base));
    if (!response.ok) return null;
    const manifest = packReadSchemas.manifestSchema.safeParse(await response.json());
    // Saved since by anything else while it was read: the pack is opened instead.
    if (!manifest.success || one.saves !== packSaves(packId)) return null;
    return { ...one.data, manifest: manifest.data };
  } catch {
    return null;
  }
}
