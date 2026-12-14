import { createClock, createMemoryStore, type ProgressStore, type WriteBatch } from '@atlas/core';
import { createDexieStore } from '@atlas/core/dexie';

/** `updatedAt` values for records written in this session. */
export const clock = createClock();

let store: ProgressStore | null = null;
let persistent = true;

/** Saves that have started and not finished. */
let saving = 0;

/** The parts of the app holding changes they save after a short wait (see {@link saveWaits}). */
const waits = new Set<string>();

/**
 * Says on the page whether a save is under way (`data-saving` on the root
 * element), or waits a moment to start: the app saves without waiting, and
 * the person's own lists, locations, notes, pages, routes and links are
 * saved a moment after a change. So whatever is about to reload the page,
 * the browser tests above all, can wait for "false" first: a reload drops a
 * save that has not finished, or not begun.
 */
function showSaving(): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.saving = saving > 0 || waits.size > 0 ? 'true' : 'false';
}

/**
 * Says that `who` holds changes it saves after a short wait (true), or that
 * it holds none it can save now (false, once its save is written or has
 * failed): until then, a save is under way.
 */
export function saveWaits(who: string, waiting: boolean): void {
  const was = waits.has(who);
  if (waiting) waits.add(who);
  else waits.delete(who);
  showSaving();
  // A save of `who` ended: another window of the app reads it again (see `windowSync.ts`).
  if (was && !waiting) for (const watcher of watchers) watcher(who);
}

/** Who is told of each write of records (see {@link onProgressWrite}). */
const writeListeners = new Set<(batch: WriteBatch) => void>();

/**
 * Calls `listener` after each write of profiles, progress or presets has
 * been stored (the progress file of a game is written after them, see
 * `progressFile.ts`). Returns a function that stops it.
 */
export function onProgressWrite(listener: (batch: WriteBatch) => void): () => void {
  writeListeners.add(listener);
  return () => {
    writeListeners.delete(listener);
  };
}

/** Whether `who` holds changes not saved yet (see {@link saveWaits}). */
export function savePending(who: string): boolean {
  return waits.has(who);
}

const watchers = new Set<(who: string) => void>();

/** Who is told when a part of the app ends a save (see {@link saveWaits}); `add` returns a way to stop. */
export const saveWatchers = {
  add(watcher: (who: string) => void): () => void {
    watchers.add(watcher);
    return () => {
      watchers.delete(watcher);
    };
  },
};

/** `inner`, with its saves counted while they run (see {@link showSaving}). */
function counted(inner: ProgressStore): ProgressStore {
  const track = async <T>(work: Promise<T>): Promise<T> => {
    saving += 1;
    showSaving();
    try {
      return await work;
    } finally {
      saving -= 1;
      showSaving();
    }
  };
  return {
    ...inner,
    putSetting: (key, value) => track(inner.putSetting(key, value)),
    putSettings: (entries) => track(inner.putSettings(entries)),
    write: (batch) =>
      track(inner.write(batch)).then(() => {
        for (const listener of writeListeners) listener(batch);
      }),
  };
}

/**
 * Opens the progress store: IndexedDB when the browser allows it, otherwise
 * an in-memory store (progress then lasts until the page closes).
 */
export async function openProgressStore(): Promise<{ store: ProgressStore; persistent: boolean }> {
  if (store) return { store, persistent };
  try {
    const dexie = createDexieStore();
    await dexie.listProfiles();
    store = counted(dexie);
  } catch {
    store = counted(createMemoryStore());
    persistent = false;
  }
  showSaving();
  return { store, persistent };
}

/** The store opened by {@link openProgressStore}. */
export function progressStore(): ProgressStore {
  if (!store) throw new Error('The progress store is not open yet');
  return store;
}

/** Keys of device-local settings. */
export const SETTINGS = {
  activePack: 'activePack',
  theme: 'theme',
  /** What the layout is made for: Automatic, fingers or a mouse (see `touch/controls.ts`). */
  controls: 'controls',
  profile: (gameId: string) => `profile:${gameId}`,
  filters: (gameId: string) => `filters:${gameId}`,
  place: (gameId: string) => `place:${gameId}`,
  /** Search results chosen in the touch layout, latest first. */
  recentSearches: (gameId: string) => `recentSearches:${gameId}`,
  /** The view each list was last shown in, in the standard layout, by list id. */
  listViews: (gameId: string) => `listViews:${gameId}`,
  /** The list last opened in the standard layout, for Lists to offer to continue. */
  lastList: (gameId: string) => `lastList:${gameId}`,
  /** The games shown lately, and where the person was in each (see `recentGames.ts`). */
  recentGames: 'recentGames',
  /** The layout a source's pages are read in, by the game id of its pages (see `pageLayoutChoice.ts`). */
  guidesLayout: (sourceId: string) => `guidesLayout:${sourceId}`,
  /** The source of pages Guides showed last for a game, by its game id (see `guideSources.ts`). */
  guidesSource: (gameId: string) => `guidesSource:${gameId}`,
  /** Whether a video's captions are shown, and in which language, for every video (see `captionChoice.ts`). */
  captions: 'captions',
  /** Whether the contents beside a page in Guides is open (`false`: folded away), for every game (see `touch/guidesBar.ts`). */
  guidesBar: 'guidesBar',
  /** The pages read lately in a game's Guides on this device, the latest first (see `pageMarks.ts`). */
  recentPages: (gameId: string) => `recentPages:${gameId}`,
  /** How large the text of guide pages is and how far apart their lines are, on this device (see `touch/readingComfort.ts`). */
  readingComfort: 'readingComfort',
  /** How opaque the small window that stays on top is shown, on this device (see `companion.ts`). */
  companionOpacity: 'companionOpacity',
  /** The page read last in a guide read in order, by the game id of its pages (see `guideSources.ts`). */
  guideReadLast: (sourceId: string) => `guideReadLast:${sourceId}`,
  /**
   * Whether a game's types are drawn with the icons of the map it was read
   * from, where its pack has them (on unless turned off; see `typePictures.ts`).
   */
  typePictures: (gameId: string) => `typePictures:${gameId}`,
  /** The type last chosen for a new location of the person's own, for the next one. */
  newLocationType: (gameId: string) => `newLocationType:${gameId}`,
  /** Whether an open list is shown alone on the map in the standard layout (on unless turned off). */
  listOnlyOnMap: 'listOnlyOnMap',
  /** "Check for updates when Atlas starts", in the desktop app that updates itself (on unless turned off; see `updates.ts`). */
  updateCheckAtStart: 'updateCheckAtStart',
  /** The version of Atlas whose update notice the person chose to skip (see `updates.ts`). */
  updateSkipped: 'updateSkipped',
  /** Whether the Android app keeps the screen on while it is shown. */
  keepScreenOn: 'keepScreenOn',
  /** The settings of a controller: hints, glyphs, map speed, up and down (see `input/padState.ts`). */
  controller: 'controller',
  /** Whether maps with a 3D model are shown in 3D or in 2D (see `state/scene3d.ts`). */
  sceneView: 'sceneView',
  /** Whether the names of the areas float over the 3D view (see `state/scene3d.ts`). */
  sceneTitles: 'sceneTitles',
  /** Whether the 3D view paints each floor in its own colour (see `state/scene3d.ts`). */
  sceneFloorColours: 'sceneFloorColours',
  /** The look of the 3D view: textured or shaded, the colour, darker walls (see `state/scene3d.ts`). */
  sceneLook: 'sceneLook',
  /** The report of the last 3D trial on this device (see `touch/SceneTrial.tsx`). */
  sceneTrial: 'sceneTrial',
  /** The game save linked to a profile (see `state/saves.ts`). */
  saveLink: (profileId: string) => `saveLink:${profileId}`,
  /** Which map shows which game world, as the person chose. */
  saveWorlds: (gameId: string) => `saveWorlds:${gameId}`,
  /** World-to-map transforms made from saves, by map id. */
  saveCalibration: (gameId: string) => `saveCalibration:${gameId}`,
  /** Spots the person marked on a map that is not lined up yet, by map id. */
  savePoints: (gameId: string) => `savePoints:${gameId}`,
  /**
   * The table of a game's own map pins, read from the game's files in the
   * desktop app, by the save reader's id. It holds data from the game, so
   * it stays on this device: settings are never exported.
   */
  gamePins: (readerId: string) => `gamePins:${readerId}`,
  /**
   * A site's list of games as it was last read, kept so it need not be read each time: by the
   * importer's id for its own list, and with the list's address for each list of a site an
   * importer describes by a file.
   */
  catalogue: (importerId: string, address?: string) =>
    address === undefined ? `catalogue:${importerId}` : `catalogue:${importerId}:${address}`,
  /** Pages chosen to read that a go did not reach (it was stopped, or the site refused), by game, for an importer that keeps them. */
  pageQueue: (importerId: string) => `pageQueue:${importerId}`,
  /** A wiki's contents as last read, by the page key of its address (see `wikiNotes.ts`). */
  wikiContents: (importerId: string) => `wikiContents:${importerId}`,
  /** Pages of a wiki that could not be read, with why. */
  wikiFailed: (importerId: string) => `wikiFailed:${importerId}`,
  /**
   * The pages of the same wiki each page read links to, all in one record:
   * how version 0.6.1 kept them. Read, moved to {@link SETTINGS.wikiPageLinks}
   * and emptied.
   */
  wikiLinks: (importerId: string) => `wikiLinks:${importerId}`,
  /** The pages of the same wiki one page read links to, a record per page, by its page key. */
  wikiPageLinks: (importerId: string, key: string) => `wikiPageLinks:${importerId}:${key}`,
  /** The start of the keys of {@link SETTINGS.wikiPageLinks}, to read them all. */
  wikiPageLinksOf: (importerId: string) => `wikiPageLinks:${importerId}:`,
  /**
   * What a site said of a wiki's page when it was last read, by its page
   * key: its `ETag`, `Last-Modified`, revision and a hash of its text, for
   * "Check for changes" (see `pageValidators.ts`). A record per page.
   */
  wikiPageMarks: (importerId: string, key: string) => `wikiPageMarks:${importerId}:${key}`,
  /** The start of the keys of {@link SETTINGS.wikiPageMarks}, to read them all. */
  wikiPageMarksOf: (importerId: string) => `wikiPageMarks:${importerId}:`,
  /** What the last "Check for changes" of an import found, by its game id (see `importChanges.ts`). */
  importChanges: (packId: string) => `importChanges:${packId}`,
  /** Other names of a wiki's pages read: the page key asked, with the address the page was read from. */
  wikiOtherNames: (importerId: string) => `wikiOtherNames:${importerId}`,
  /** Pages of a wiki the person left out. */
  wikiLeftOut: (importerId: string) => `wikiLeftOut:${importerId}`,
  /** How far a go follows the links of a wiki's pages, as last chosen (see `followLinks.ts`). */
  wikiFollow: (importerId: string) => `wikiFollow:${importerId}`,
  /** The person's choices for each site of an importer's wikis, by its key: how it is read, the licence they confirmed (see `wikiNotes.ts`). */
  wikiSites: (importerId: string) => `wikiSites:${importerId}`,
  /**
   * The games shown under one title, where the shell has no file for them
   * (see `gameGroups.ts`): the text of the file, as the desktop app keeps it.
   */
  gameGroups: 'gameGroups',
  /**
   * How many earlier copies of a game the Importer keeps, kept before a
   * session or a build writes it (see `previousCopies.ts`); 0 keeps none.
   */
  previousCopies: 'previousCopies',
  /** The source last used under each title, by the title's id: this device's own. */
  gameGroupsLast: 'gameGroupsLast',
  /** Games the Importer offered to show with a game of the same title, once each. */
  gameGroupsAsked: 'gameGroupsAsked',
  /**
   * The person's own tags of each game and title, in groups such as System
   * and Genre, and their own groups (see `gameTags.ts`): their own data,
   * kept on this device.
   */
  gameTags: 'gameTags',
  /** How Games and the Library list the games: the view, the group of tags they are grouped by and the headings folded. */
  gamesList: 'gamesList',
  /**
   * Games of a site's list being added one after another, not all added
   * yet: the games, what came of each so far and why it stopped (see
   * `gameSession.ts`), to continue later.
   */
  gameSession: 'gameSession',
  /**
   * Imports saved to run later, as jobs (see `importJobs.ts`): what each
   * reads and how, never the pages read. Kept on this device, with the
   * Importer's other settings.
   */
  importJobs: 'importJobs',
  /**
   * The downloads of the videos games' pages show, each with what is left
   * of it and how each video went (see `pageVideos.ts`). Kept on this
   * device, with the Importer's other settings.
   */
  pageVideoJobs: 'pageVideoJobs',
  /**
   * The default settings of adding in the Importer: how a site's pages are
   * read, pictures, licences, map images and more (see `addingDefaults.ts`).
   */
  addingDefaults: 'addingDefaults',
  /** Which "Advanced" parts of adding are open, by part (see `addingDefaults.ts`). */
  addingAdvanced: 'addingAdvanced',
  /**
   * What this app does when a site answers with an error code or not at
   * all, by code: only the rules changed from the shipped ones (see
   * `answerRules.ts`).
   */
  answerRules: 'answerRules',
  /**
   * What a site's list of everything it holds listed when this app last
   * read it, by the importer's id and the finder's (see `findSources.ts`).
   */
  finderList: (importerId: string, finderId: string) => `finderList:${importerId}:${finderId}`,
} as const;
