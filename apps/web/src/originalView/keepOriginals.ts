import type { OriginalPage } from '@atlas/importer-api';
import {
  MAX_ORIGINAL_FILES,
  MAX_ORIGINAL_TEXT_CHARS,
  ORIGINALS_FILE,
  emptyOriginals,
  originalPageFile,
  originalSheetFile,
  readOriginalsIndex,
  type OriginalSheetRef,
  type OriginalsIndex,
} from '@atlas/schema';
import { sheetsFor, type KeptSheetText } from '../layoutFrame/frameText';
import { keptOriginal, shownFiles } from './originalDom';
import { withFiles, withPages, withSheet } from './originalText';

/**
 * Keeping a wiki's original pages, for the view "Original page" (see
 * `originalPages.ts` in `@atlas/schema`): once a game is saved, the pages
 * its importer handed over (`ImportContext.keepOriginal`) are made
 * harmless and kept in its `look/` folder, with a copy of each sheet the
 * game keeps, and the list says which pictures and fonts those sheets show
 * on the pages, for the app to fetch as it fetches the look's own (see
 * `lookFiles.ts`). One game at a time, one step after the other.
 */

/** The longest list the app reads, in characters. */
const MAX_LIST_CHARS = 16 * 1024 * 1024;

/** Reads the list of a pack's original pages, from the pack's address; null where it has none. */
export async function readOriginalsAt(packUrl: string): Promise<OriginalsIndex | null> {
  try {
    const answer = await fetch(new URL(ORIGINALS_FILE, packUrl).href, { cache: 'no-store' });
    if (!answer.ok) return null;
    const text = await answer.text();
    if (text.length > MAX_LIST_CHARS) return null;
    return readOriginalsIndex(JSON.parse(text));
  } catch {
    return null;
  }
}

/** How the app keeps the originals of one game. */
export interface OriginalsKeeper {
  /** The pack's address, which its files are read from. */
  packUrl: string;
  /** Keeps a text in the pack's `look/` folder (`import_keep_look_text`). */
  keepText: (file: string, text: string) => Promise<unknown>;
  /** The sheets the game keeps, with their texts (`library_style_texts`). */
  keptSheets: () => Promise<readonly KeptSheetText[]>;
}

/**
 * Keeps `pages` (the last one handed over for each guide) as the
 * originals of a game, with the sheets it keeps, and the list. The list as
 * kept now; null when no page was kept.
 */
export async function keepOriginals(
  keeper: OriginalsKeeper,
  pages: readonly OriginalPage[],
): Promise<OriginalsIndex | null> {
  const kept: { guideId: string; file: string }[] = [];
  const docs: { doc: Document; base: string; sheets: OriginalSheetRef[] }[] = [];
  for (const page of pages) {
    const made = keptOriginal(page.html, page.url);
    if (!made) continue;
    const file = originalPageFile(page.guideId);
    try {
      await keeper.keepText(file, made.text);
    } catch {
      continue;
    }
    kept.push({ guideId: page.guideId, file });
    docs.push({ doc: made.doc, base: page.url, sheets: made.sheets });
  }
  if (kept.length === 0) return null;
  let index = withPages((await readOriginalsAt(keeper.packUrl)) ?? emptyOriginals(), kept);
  const sheets = await keeper.keptSheets().catch((): KeptSheetText[] => []);
  for (const sheet of sheets) {
    if (!sheet.text.trim() || sheet.text.length > MAX_ORIGINAL_TEXT_CHARS) continue;
    const file = originalSheetFile(sheet.text);
    const next = withSheet(index, { ...(sheet.address ? { address: sheet.address } : {}), file });
    if (next === index) continue;
    if (!index.sheets.some((one) => one.file === file)) {
      try {
        await keeper.keepText(file, sheet.text);
      } catch {
        continue;
      }
    }
    index = next;
  }
  // The pictures and fonts the sheets of these pages show on them.
  const read = new Map<string, Set<string>>();
  const used: { text: string; base: string }[] = [];
  for (const { base, sheets: named } of docs) {
    for (const sheet of sheetsFor(named, sheets) ?? []) {
      const at = sheet.address ?? base;
      const bases = read.get(sheet.text) ?? new Set<string>();
      if (bases.has(at)) continue;
      bases.add(at);
      read.set(sheet.text, bases);
      used.push({ text: sheet.text, base: at });
    }
  }
  const room = MAX_ORIGINAL_FILES - index.files.length;
  if (room > 0) index = withFiles(index, shownFiles(used, docs, room));
  await keeper.keepText(ORIGINALS_FILE, JSON.stringify(index));
  return index;
}
