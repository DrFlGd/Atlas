import { LOOK_FILE_ID, type LookFile, type WikiLook } from '@atlas/schema';
import { create } from 'zustand';
import { desktop } from '../desktop';
import { lookTokens, type LookContext, type LookTokens } from '../guideLook';
import { lookOf, useOwnPages } from './ownPages';
import type { LoadedGame } from './store';

/**
 * The wiki's own look of the game shown, as Guides shows it (see
 * `guideLook.ts`): which of its files are here, the fonts loaded from them
 * (with the FontFace API, each under a family of the app's own, so a font
 * of a wiki never stands in for one the app or another game uses), and
 * whether the person shows the wiki's look or the app's (`lookOf`).
 */

interface LookHereState {
  /** The pack whose files are known. */
  packId: string | null;
  /** The files of its look that are here; null where the app cannot tell (every file is tried). */
  files: ReadonlySet<string> | null;
  /** Counts each time the files were read again. */
  revision: number;
}

export const useLookHere = create<LookHereState>()(() => ({
  packId: null,
  files: null,
  revision: 0,
}));

/** Reads again which files of a pack's look are here: after the game is opened, and once more are fetched. */
export async function refreshLookHere(packId: string): Promise<void> {
  const shell = desktop;
  if (!shell) {
    useLookHere.setState((s) => ({ packId, files: null, revision: s.revision + 1 }));
    return;
  }
  const here = await shell.library.look(packId).catch(() => null);
  useLookHere.setState((s) => ({
    packId,
    files: here ? new Set(here.files.map((file) => file.file)) : null,
    revision: s.revision + 1,
  }));
}

/** Fonts added to the page, by the pack whose look they are of. */
let loaded: { key: string; faces: FontFace[] } | null = null;

/** The family a font file of a pack's look is loaded as: the app's own name. */
const familyOf = (packId: string, file: LookFile) =>
  `atlas look ${packId.replace(/[^a-z0-9-]/giu, '')} ${file.id}`;

/**
 * Loads the font files of a pack's look that are here, and takes off
 * those of another pack loaded before. By a family the look names, in
 * lower case: the family its file is loaded as (the first file of a
 * family; the others of the family, its weights and styles, under it too).
 */
function loadFonts(
  packId: string,
  look: WikiLook,
  here: ReadonlySet<string> | null,
  address: (file: LookFile) => string,
): Map<string, string> {
  const families = new Map<string, string>();
  const fonts = (look.files ?? []).filter(
    (file) => file.type === 'font' && file.family && (here === null || here.has(file.file)),
  );
  const key = `${packId} ${fonts.map((file) => file.file).join(' ')}`;
  for (const file of fonts) {
    const family = file.family!.toLowerCase();
    if (!families.has(family)) families.set(family, familyOf(packId, file));
  }
  if (loaded?.key === key) return families;
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') return families;
  for (const face of loaded?.faces ?? []) document.fonts.delete(face);
  const faces: FontFace[] = [];
  for (const file of fonts) {
    try {
      const face = new FontFace(
        families.get(file.family!.toLowerCase())!,
        `url(${JSON.stringify(address(file))})`,
        {
          ...(file.weight ? { weight: String(file.weight) } : {}),
          style: file.italic ? 'italic' : 'normal',
          ...(file.range ? { unicodeRange: file.range } : {}),
          display: 'swap',
        },
      );
      document.fonts.add(face);
      // A font that does not load leaves the next one in the stack; nothing to say.
      void face.load().catch(() => undefined);
      faces.push(face);
    } catch {
      // A font the browser refuses: its words are shown in the next font.
    }
  }
  loaded = { key, faces };
  return families;
}

/** The look of a game as Guides shows it, when it shows the wiki's or the original pages. */
export interface ShownLook {
  look: WikiLook;
  context: LookContext;
  tokens: LookTokens;
}

const shownCache = new WeakMap<WikiLook, { key: string; shown: ShownLook }>();

/**
 * The wiki's look of the game, when the person shows it (else null):
 * its values, how it reaches its files, and the look of the page area.
 */
export function useShownLook(game: LoadedGame): ShownLook | null {
  const choice = lookOf(game, useOwnPages());
  const here = useLookHere();
  const look = game.pack.data.look;
  // The original page is shown in the wiki's look where the pack keeps no original of it.
  if (!look || choice.look === 'atlas') return null;
  const packId = game.entry.id;
  const files = here.packId === packId ? here.files : null;
  const key = `${packId} ${here.packId === packId ? here.revision : -1}`;
  const cached = shownCache.get(look);
  if (cached?.key === key) return cached.shown;
  const address = (file: LookFile) => game.pack.resolveUrl(file.file);
  const pictures = new Map(
    (look.files ?? [])
      .filter((file) => file.type === 'picture' && (files === null || files.has(file.file)))
      .map((file) => [file.id, address(file)]),
  );
  const families = loadFonts(packId, look, files, address);
  const context: LookContext = {
    picture: (id) => (LOOK_FILE_ID.test(id) ? (pictures.get(id) ?? null) : null),
    families,
  };
  const shown = { look, context, tokens: lookTokens(look, context) };
  shownCache.set(look, { key, shown });
  return shown;
}
