import {
  desktop,
  type Detail,
  type PackDetails,
  type PackFileExported,
  type PackFileImported,
  type PackFileInfo,
  type PackFileOptions,
  type PackFileProgress,
} from '../desktop';
import { exportProgress, loadGame, notify } from './actions';
import { addImportedGuideLinks, flushGuideLinks } from './guideLinks';
import { addImportedOwnNotes, flushOwnNotes } from './ownNotes';
import { addImportedOwnRoutes } from './ownRoutes';
import { addImportedGameGroup } from './gameGroups';
import { addImportedOwnPages, flushOwnPages } from './ownPages';
import { applyListing } from './library';
import { addImportedOwnLists, flushOwnLists } from './ownLists';
import { addImportedOwnLocations, flushOwnLocations } from './ownLocations';
import { keepPictureFiles } from './ownPictures';
import { notePackSaved } from './packTurns';
import { useAtlas } from './store';

/**
 * Pack files (`.atlaspack`), in the desktop app: one game with the map
 * images chosen, in one file, to take to another computer or to Atlas for
 * Android. The Android app imports them too, after copying the file the
 * system's picker gave into the app. The shell writes and reads the files; this module opens the
 * dialog, runs its commands and shows the imported game. Personal data
 * never goes into a pack file: progress is saved beside it, in a file of
 * its own, only when asked for.
 */

const get = useAtlas.getState;
const set = useAtlas.setState;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function openExport(packId: string, title: string): void {
  set({ packFileDialog: { kind: 'export', packId, title } });
}

/**
 * The copy of a picked file the Android app made for the import dialog
 * shown now, if any. It is deleted once the import has finished, or when
 * the dialog closes (after a failed or cancelled import, or none), so a
 * failed import can be tried again without copying the file again.
 */
let pickedCopy: string | null = null;

function discardPickedCopy(): void {
  const path = pickedCopy;
  if (path === null) return;
  pickedCopy = null;
  desktop!.packFiles.discardCopy(path).catch((error: unknown) => {
    console.error(error);
  });
}

export function closePackFileDialog(): void {
  set({ packFileDialog: null });
  discardPickedCopy();
}

/**
 * Asks for a pack file and shows what importing it would do; in the desktop
 * app without downloads, what adding it to the packs folder would do.
 */
export async function pickPackFile(): Promise<void> {
  try {
    const file = await desktop!.packFiles.pick();
    if (file) set({ packFileDialog: { kind: 'import', file } });
  } catch (error) {
    notify(errorText(error), 'error');
  }
}

/**
 * Shows what importing the pack file at `path` would do: for a file the
 * app has a path for without asking, such as one the Android app copied
 * from the system's picker.
 */
export async function openPackFileAt(path: string): Promise<void> {
  try {
    set({ packFileDialog: { kind: 'import', file: await desktop!.packFiles.inspect(path) } });
  } catch (error) {
    notify(errorText(error), 'error');
  }
}

/**
 * "Import a pack file…" in the Android app: asks for a file with the
 * system's picker, copies it into the app (the picker gives no path; the
 * dialog shows how far the copy is, with Cancel), then shows what
 * importing it would do. The copy is deleted when the import is over.
 */
export async function importPickedPackFile(): Promise<void> {
  let path: string;
  try {
    const picked = await desktop!.packFiles.pickCopy();
    if (!picked) return;
    discardPickedCopy();
    set({ packFileDialog: { kind: 'copy', picked } });
    path = await desktop!.packFiles.copyPicked();
    pickedCopy = path;
  } catch (error) {
    if (get().packFileDialog?.kind === 'copy') closePackFileDialog();
    notify(errorText(error), 'error');
    return;
  }
  // Still copying when the dialog closed: the copy is not wanted.
  if (get().packFileDialog?.kind !== 'copy') {
    discardPickedCopy();
    return;
  }
  await openPackFileAt(path);
  // The copy could not be read (openPackFileAt said why).
  if (get().packFileDialog?.kind !== 'import') closePackFileDialog();
}

export function loadExportOptions(packId: string): Promise<PackFileOptions> {
  return desktop!.packFiles.options(packId);
}

export function loadPackDetails(packId: string): Promise<PackDetails> {
  return desktop!.packFiles.details(packId);
}

/**
 * Asks where to save and writes the pack file. With `withProgress`, the
 * progress of every game and profile is saved beside it, exactly as
 * "Export all profiles" saves it: that export cannot be limited to one
 * game. Null when the person closed the save dialog; throws the shell's
 * plain-words error.
 */
export async function exportPackFile(
  packId: string,
  detail: Detail,
  withProgress: boolean,
  /** The person's own lists, locations and types of the game go in the file. */
  withMine = false,
  /** The pictures downloaded for the person's own use go in the file. */
  withPhotos = false,
  /** "Pictures in the file: Smaller": the pictures in the file are made smaller. */
  smallerPictures = false,
  /** "Include this map's icons": the pictures of the pack's types go in the file. */
  withTypePictures = false,
  /** "Include videos": the files of the pack's videos go in the file. */
  withVideos = false,
  /** "Include the wiki's own look": the pack's `look.json` and its pictures and fonts go in the file. */
  withLook = false,
  /** "Include audio": the files of the pack's media other than videos (`media.json`) go in the file. */
  withMedia = false,
): Promise<PackFileExported | null> {
  const progress = withProgress
    ? `${JSON.stringify(await exportProgress({ scope: 'all' }), null, 2)}\n`
    : undefined;
  // The shell reads them from their files: what was changed last is saved first.
  if (withMine) {
    await Promise.all([
      flushOwnLists(),
      flushOwnLocations(),
      flushGuideLinks(),
      flushOwnPages(),
      flushOwnNotes(),
    ]);
  }
  return desktop!.packFiles.export(
    packId,
    detail,
    progress,
    withMine,
    withPhotos,
    smallerPictures,
    withTypePictures,
    withVideos,
    withLook,
    withMedia,
    localDay(),
  );
}

/**
 * Today on this computer as `YYYY-MM-DD`, for the name of a pack file
 * (`<Game> - <Site> - 2026-12-07.atlaspack`): it sorts by date and is a
 * safe file name on Windows.
 */
export function localDay(now: Date = new Date()): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** What adding the person's own records from a pack file did. */
export interface MineRestored {
  lists: number;
  locations: number;
  types: number;
  areas: number;
  photos: number;
  /** Whether links between guide pages and the map were added. */
  guideLinks: boolean;
  /** Own guide pages and changed pages, and own sections, added. */
  pages: number;
  sections: number;
  /** Notes on the game's locations added. */
  notes: number;
  /** Own routes added. */
  routes: number;
  /** The title the game is shown under with other games now, from the file. */
  title: string | null;
  /** Why some could not be added, in plain words. */
  problem: string | null;
}

/** Adds the own lists, locations, types, photos and guide links a file carried to the person's, where they keep them. */
export async function restoreMine(imported: PackFileImported): Promise<MineRestored | null> {
  const pictures = imported.ownPictures ?? [];
  if (
    !imported.ownLists &&
    !imported.ownLocations &&
    !imported.guideLinks &&
    !imported.ownPages &&
    !imported.ownNotes &&
    !imported.ownRoutes &&
    !imported.gameGroup &&
    pictures.length === 0
  ) {
    return null;
  }
  const restored: MineRestored = {
    lists: 0,
    locations: 0,
    types: 0,
    areas: 0,
    photos: 0,
    guideLinks: false,
    pages: 0,
    sections: 0,
    notes: 0,
    routes: 0,
    title: null,
    problem: null,
  };
  const problems: string[] = [];
  // The photos first, so the lists and locations that show them never name a file not there.
  if (pictures.length > 0) {
    try {
      restored.photos = await keepPictureFiles(
        imported.packId,
        pictures.map(({ file, data }) => ({ file: `pictures/${file}`, data })),
      );
    } catch (error) {
      problems.push(`Your photos from the file could not be added: ${errorText(error)}`);
    }
  }
  if (imported.ownLists) {
    try {
      restored.lists = await addImportedOwnLists(imported.packId, imported.ownLists);
    } catch (error) {
      problems.push(`Your lists from the file could not be added: ${errorText(error)}`);
    }
  }
  if (imported.ownLocations) {
    try {
      const added = await addImportedOwnLocations(imported.packId, imported.ownLocations);
      restored.locations = added.locations;
      restored.types = added.types;
      restored.areas = added.areas;
    } catch (error) {
      problems.push(
        `Your locations and types from the file could not be added: ${errorText(error)}`,
      );
    }
  }
  if (imported.guideLinks) {
    try {
      await addImportedGuideLinks(imported.packId, imported.guideLinks);
      restored.guideLinks = true;
    } catch (error) {
      problems.push(
        `Your links between guide pages and the map could not be added: ${errorText(error)}`,
      );
    }
  }
  if (imported.ownPages) {
    try {
      const added = await addImportedOwnPages(imported.packId, imported.ownPages);
      restored.pages = added.pages;
      restored.sections = added.sections;
    } catch (error) {
      problems.push(`Your pages from the file could not be added: ${errorText(error)}`);
    }
  }
  if (imported.ownNotes) {
    try {
      restored.notes = await addImportedOwnNotes(imported.packId, imported.ownNotes);
    } catch (error) {
      problems.push(`Your notes from the file could not be added: ${errorText(error)}`);
    }
  }
  if (imported.ownRoutes) {
    try {
      restored.routes = await addImportedOwnRoutes(imported.packId, imported.ownRoutes);
    } catch (error) {
      problems.push(`Your routes from the file could not be added: ${errorText(error)}`);
    }
  }
  if (imported.gameGroup) {
    try {
      restored.title = await addImportedGameGroup(imported.packId, imported.gameGroup);
    } catch (error) {
      problems.push(`The title from the file could not be added: ${errorText(error)}`);
    }
  }
  restored.problem = problems.length > 0 ? problems.join(' ') : null;
  return restored;
}

/**
 * Imports a pack file (in the desktop app without downloads: copies it into
 * the packs folder, where it stays a file), takes in the person's own
 * records it carries, then lists the packs again and shows the game: from
 * its new files, when it replaced the game shown.
 */
export async function importPackFile(
  file: PackFileInfo,
  replace: boolean,
): Promise<PackFileImported & { mine: MineRestored | null }> {
  const imported = await desktop!.packFiles.import(file.path, replace);
  // The game is in the maps folder: Android's copy of the file is not needed.
  if (pickedCopy === file.path) discardPickedCopy();
  // Kept where the person keeps them before the game opens, so it opens with them.
  const mine = await restoreMine(imported);
  // A copy of the game kept in memory, as another game's pages or maps, is not the game any more.
  notePackSaved(imported.packId);
  applyListing(imported.listing);
  const entry = get().catalog.find((pack) => pack.id === imported.packId);
  if (entry) {
    set({ tileRevision: get().tileRevision + 1 });
    await loadGame(entry);
  }
  return { ...imported, mine };
}

export function packFileProgress(): Promise<PackFileProgress | null> {
  return desktop!.packFiles.progress();
}

export function cancelPackFile(): Promise<void> {
  return desktop!.packFiles.cancel();
}
