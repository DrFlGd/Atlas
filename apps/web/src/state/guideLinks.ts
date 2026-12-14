import { loadPack, type LoadedPack, type PackEntry } from '@atlas/core';
import {
  GUIDE_LINKS_VERSION,
  MAX_GUIDES_FROM,
  readGuideLinksFile,
  sameLinkTarget,
  writeGuideLinksFile,
  type GuideLinks,
  type LinkChoice,
  type LinkTarget,
} from '@atlas/schema';
import { create } from 'zustand';
import { desktop } from '../desktop';
import { notify } from './actions';
import { titleOf, useGameGroups } from './gameGroups';
import type { SaveState } from './ownLists';
import { onPackSaved, packSaves } from './packTurns';
import { progressStore, saveWaits } from './services';
import { useAtlas, type LoadedGame } from './store';

/**
 * A person's links between guide pages and the map of the game shown (see
 * `guideLinks.ts` in the schema package), and where they are kept, as own
 * lists are (see `ownLists.ts`):
 *
 * - in the desktop app, a file beside the game's folder in the maps folder
 *   (`<game id>.guide-links.json`), through the shell (`desktop.guideLinks`);
 * - in the Android app and a browser, in the app's own storage, where
 *   progress is kept, as a setting of the game (`guideLinks:<game id>`).
 *
 * Nothing is linked until the person says so; this keeps what they said.
 * A change is saved a moment after it is made, and at once when the page
 * is hidden or closed. A file a newer Atlas wrote is used and not written
 * over; one with choices this app could not read is kept as a copy at the
 * first save.
 *
 * It also loads the guides of the other games the person chose to read
 * with this one (`guidesFrom`): their packs are read as they are, never
 * changed. A game shown under one title with others (see `gameGroups.ts`)
 * shows the pages of the whole title too: those any game of the title
 * reads, and those of every other game of the title that has pages to
 * read, a wiki or guide with no map and a source with a map alike. So the
 * wikis and guides listed for a title are the same whichever of its
 * sources is shown. They are worked out when shown and never written into
 * any game's links.
 */

/** Another game's pack whose guides are read with the game shown. */
export interface OtherGuides {
  gameId: string;
  title: string;
  pack: LoadedPack;
  /**
   * Shown because the game shown is under one title with games that read
   * it, or with it: not chosen for this game, so not stopped from here.
   */
  ofTitle?: boolean;
}

export interface GuideLinksState {
  /** The game the links are of; null before a game is loaded. */
  gameId: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: string | null;
  /** Why the links can be used but not changed here (a newer app wrote them), or null. */
  readOnly: string | null;
  links: GuideLinks;
  save: SaveState;
  saveError: string | null;
  /** The other games' guides, as far as they are loaded, in the order chosen. */
  others: readonly OtherGuides[];
  /** Other games chosen earlier that are not on this device now. */
  othersMissing: readonly string[];
}

const EMPTY: GuideLinks = { guidesFrom: [], choices: {} };

export const useGuideLinks = create<GuideLinksState>()(() => ({
  gameId: null,
  status: 'idle',
  error: null,
  readOnly: null,
  links: EMPTY,
  save: 'saved',
  saveError: null,
  others: [],
  othersMissing: [],
}));

const get = useGuideLinks.getState;
const set = useGuideLinks.setState;

// ---------------------------------------------------------------------------
// Where they are kept

/** The key of a game's guide links among the settings, where the shell has no file for them. */
export const guideLinksSetting = (gameId: string) => `guideLinks:${gameId}`;

interface Backend {
  read(gameId: string): Promise<string | null>;
  write(gameId: string, text: string, keepCopy?: string): Promise<void>;
  remove(gameId: string): Promise<boolean>;
}

const browserBackend: Backend = {
  async read(gameId) {
    const value = await progressStore().getSetting(guideLinksSetting(gameId));
    return typeof value === 'string' ? value : null;
  },
  async write(gameId, text, keepCopy) {
    const store = progressStore();
    if (keepCopy) {
      const before = await store.getSetting(guideLinksSetting(gameId));
      if (typeof before === 'string') {
        await store.putSetting(`${guideLinksSetting(gameId)}:copy:${keepCopy}`, before);
      }
    }
    await store.putSetting(guideLinksSetting(gameId), text);
  },
  async remove(gameId) {
    const store = progressStore();
    const before = await store.getSetting(guideLinksSetting(gameId));
    await store.putSetting(guideLinksSetting(gameId), null);
    return typeof before === 'string';
  },
};

function backend(): Backend {
  const { app } = useAtlas.getState();
  if (desktop && app?.ownListFiles === true) {
    const bridge = desktop;
    return {
      read: (gameId) => bridge.guideLinks.read(gameId),
      write: async (gameId, text, keepCopy) => {
        await bridge.guideLinks.write(gameId, text, keepCopy);
      },
      remove: (gameId) => bridge.guideLinks.delete(gameId),
    };
  }
  return browserBackend;
}

// ---------------------------------------------------------------------------
// Reading

let loadingFor: string | null = null;
let loading: Promise<void> | null = null;

/** Reads the guide links of a game, once per game, then the other games' guides it names. */
export function loadGuideLinks(game: LoadedGame, again = false): Promise<void> {
  const gameId = game.pack.manifest.gameId;
  // `again`: read once more, as another window of the app saved them (see `windowSync.ts`).
  if (!again && loadingFor === gameId && loading) return loading;
  void flushGuideLinks();
  loadingFor = gameId;
  keepCopyNext = false;
  set({
    gameId,
    status: 'loading',
    error: null,
    readOnly: null,
    links: EMPTY,
    save: 'saved',
    saveError: null,
    others: [],
    othersMissing: [],
  });
  loading = (async () => {
    try {
      const text = await backend().read(gameId);
      if (loadingFor !== gameId) return;
      if (text !== null) {
        let value: unknown = null;
        try {
          value = JSON.parse(text);
        } catch {
          // Not JSON: said below.
        }
        const read = readGuideLinksFile(value);
        if (!read.ok || read.file.gameId !== gameId) {
          set({
            status: 'error',
            error:
              'Your links between pages and the map could not be read, so they were left as they are. Nothing will be written over them.',
          });
          return;
        }
        const { file } = read;
        const newer = file.version > GUIDE_LINKS_VERSION;
        set({
          links: { guidesFrom: file.guidesFrom, choices: file.choices },
          readOnly: newer
            ? 'These links were saved by a newer version of Atlas, so they can be used here but changed only there.'
            : null,
        });
        if (file.skipped > 0 && !newer) {
          keepCopyNext = true;
          notify(
            `${file.skipped === 1 ? 'One of your links' : `${file.skipped} of your links`} between pages and the map could not be read and ${file.skipped === 1 ? 'is' : 'are'} left out. A copy of the file as it was is kept when you next change a link.`,
            'error',
          );
        }
      }
      set({ status: 'ready' });
      await loadOthers(gameId);
    } catch (error) {
      if (loadingFor !== gameId) return;
      set({
        status: 'error',
        error: `Your links between pages and the map could not be read: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  })();
  return loading;
}

/**
 * Packs of other games read in this session, by address, each as it was
 * after a count of saves (see `packTurns.ts`): a pack saved since it was
 * read (a session, "Build again from saved pages", a check for changes, a
 * pack file) is read again, never shown as it was before.
 */
const otherPacks = new Map<string, { saves: number; pack: Promise<LoadedPack> }>();

/** Another game's pack, read once in this session for as long as its files stay as they are (see `mapLinks.ts` too). */
export function packAt(entry: PackEntry): Promise<LoadedPack> {
  const saves = packSaves(entry.id);
  const kept = otherPacks.get(entry.url);
  if (kept?.saves === saves) return kept.pack;
  const pack = loadPack(entry.url);
  const mine = { saves, pack };
  otherPacks.set(entry.url, mine);
  pack.catch(() => {
    if (otherPacks.get(entry.url) === mine) otherPacks.delete(entry.url);
  });
  return pack;
}

/** The pages of another game are read again this long after the last save of its pack. */
export const OTHERS_SETTLE_MS = 2_000;
/** While its pack is saved over and over (a session), they are read again at most this often. */
export const OTHERS_EVERY_MS = 60_000;

let othersTimer: ReturnType<typeof setTimeout> | null = null;
let othersReadAt = 0;

// A pack whose pages are shown with the game shown was saved: they are read
// again once the saving settles, so the pages shown are the pages kept.
onPackSaved((packId) => {
  const { gameId, status, others } = get();
  if (!gameId || status !== 'ready' || !others.some((other) => other.gameId === packId)) return;
  if (othersTimer) clearTimeout(othersTimer);
  const wait = Math.max(OTHERS_SETTLE_MS, othersReadAt + OTHERS_EVERY_MS - Date.now());
  othersTimer = setTimeout(() => {
    othersTimer = null;
    const now = get();
    if (now.gameId !== gameId || now.status !== 'ready') return;
    othersReadAt = Date.now();
    void loadOthers(gameId);
  }, wait);
});

/**
 * Loads the guides of the other games named in the links, those on this
 * device, then those of the game's title (see {@link titleWikis}).
 */
async function loadOthers(gameId: string): Promise<void> {
  const { catalog } = useAtlas.getState();
  const others: OtherGuides[] = [];
  const missing: string[] = [];
  const chosen = get().links.guidesFrom;
  const titled = (await titleWikis(gameId)).filter((id) => !chosen.includes(id));
  for (const id of [...chosen, ...titled]) {
    const ofTitle = !chosen.includes(id);
    const entry = catalog.find((p) => p.id === id);
    if (!entry) {
      if (!ofTitle) missing.push(id);
      continue;
    }
    try {
      const pack = await packAt(entry);
      if (pack.manifest.gameId !== id) {
        if (!ofTitle) missing.push(id);
        continue;
      }
      // A source with a map has pages to read only where it has a contents (as when it is shown).
      if (ofTitle && pack.data.maps.length > 0 && (pack.data.sections?.length ?? 0) === 0) continue;
      others.push({
        gameId: id,
        title: pack.manifest.title,
        pack,
        ...(ofTitle ? { ofTitle } : {}),
      });
    } catch {
      if (!ofTitle) missing.push(id);
    }
  }
  if (get().gameId !== gameId) return;
  set({ others, othersMissing: missing });
}

/**
 * The wikis and guides of the title a game is shown under, other than the
 * game: every other game of the title that has pages, with a map or
 * without, and the games every other game of the title reads its pages
 * with ("Add guides from another game"). Worked out each time; nothing is
 * written.
 */
async function titleWikis(gameId: string): Promise<string[]> {
  const group = titleOf(gameId);
  if (!group) return [];
  const { catalog } = useAtlas.getState();
  const ids: string[] = [];
  for (const { gameId: member } of group.members) {
    const entry = catalog.find((p) => p.id === member);
    if (member === gameId || !entry) continue;
    if (await pagesGameAt(entry)) ids.push(member);
    const text = await backend()
      .read(member)
      .catch(() => null);
    if (text === null) continue;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      continue;
    }
    const read = readGuideLinksFile(value);
    if (read.ok && read.file.gameId === member) ids.push(...read.file.guidesFrom);
  }
  return [...new Set(ids)].filter((id) => id !== gameId).slice(0, MAX_GUIDES_FROM);
}

// The title of the game shown changed: its wikis are worked out again.
useGameGroups.subscribe((state, before) => {
  if (state.groups === before.groups) return;
  const { gameId, status } = get();
  if (gameId && status === 'ready') void loadOthers(gameId);
});

/** Whether the links can be changed now. */
export function canChangeGuideLinks(state: GuideLinksState = get()): boolean {
  return state.status === 'ready' && state.readOnly === null;
}

/** What the person said about a page, if anything. */
export function choiceOf(guideId: string): LinkChoice | undefined {
  return get().links.choices[guideId];
}

// ---------------------------------------------------------------------------
// Changing them

const SAVE_DELAY_MS = 500;
let timer: number | undefined;
let writing: Promise<void> = Promise.resolve();
let dirty = false;

let keepCopyNext = false;

/** Says no change waits to be saved once the writes asked for are done, unless more came meanwhile. */
function waitUntilWritten(): void {
  void writing.then(() => {
    if (timer === undefined) saveWaits('guideLinks', false);
  });
}

function changed(links: GuideLinks): void {
  set({ links, save: 'unsaved', saveError: null });
  dirty = true;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    void flushGuideLinks();
  }, SAVE_DELAY_MS);
  saveWaits('guideLinks', true);
}

/** Saves what has changed now, after any save under way. */
export function flushGuideLinks(): Promise<void> {
  window.clearTimeout(timer);
  timer = undefined;
  if (!dirty) {
    waitUntilWritten();
    return writing;
  }
  const { gameId, links } = get();
  if (!gameId || !canChangeGuideLinks()) {
    waitUntilWritten();
    return writing;
  }
  dirty = false;
  let text: string;
  try {
    text = writeGuideLinksFile(gameId, links, new Date());
  } catch (error) {
    set({ save: 'failed', saveError: 'Your links could not be saved: they are not valid.' });
    console.error(error);
    waitUntilWritten();
    return writing;
  }
  const keepCopy = keepCopyNext ? new Date().toISOString() : undefined;
  keepCopyNext = false;
  set({ save: 'saving' });
  writing = writing
    .then(() => backend().write(gameId, text, keepCopy))
    .then(
      () => {
        if (get().gameId === gameId && !dirty) set({ save: 'saved', saveError: null });
      },
      (error: unknown) => {
        if (get().gameId !== gameId) return;
        dirty = true;
        const message = error instanceof Error ? error.message : String(error);
        set({ save: 'failed', saveError: message });
        notify(`Your links between pages and the map could not be saved: ${message}`, 'error');
      },
    );
  waitUntilWritten();
  return writing;
}

function setChoices(change: (choices: Record<string, LinkChoice>) => void): boolean {
  if (!canChangeGuideLinks()) return false;
  const { links } = get();
  const choices = { ...links.choices };
  change(choices);
  changed({ ...links, choices });
  return true;
}

/** Links a page to these targets (replacing what it was linked to). */
export function linkPage(guideId: string, targets: readonly LinkTarget[]): boolean {
  if (targets.length === 0) return false;
  const unique = targets.filter((t, i) => targets.findIndex((u) => sameLinkTarget(t, u)) === i);
  return setChoices((choices) => {
    choices[guideId] = { state: 'linked', targets: unique };
  });
}

/** Links several pages at once, each to its targets ("Confirm all sure"). */
export function linkPages(links: readonly { guideId: string; target: LinkTarget }[]): boolean {
  if (links.length === 0) return false;
  return setChoices((choices) => {
    for (const { guideId, target } of links)
      choices[guideId] = { state: 'linked', targets: [target] };
  });
}

/** Leaves a page unlinked, and says so, so it is not offered again. */
export function skipPage(guideId: string): boolean {
  return setChoices((choices) => {
    choices[guideId] = { state: 'skipped' };
  });
}

/** Puts back what was said about a page (`undefined`: nothing), as Undo does. */
export function restoreChoice(guideId: string, choice: LinkChoice | undefined): boolean {
  if (!choice) return forgetChoice(guideId);
  return setChoices((choices) => {
    choices[guideId] = choice;
  });
}

/** Forgets what was said about a page: it is offered again, unlinked. */
export function forgetChoice(guideId: string): boolean {
  if (!canChangeGuideLinks()) return false;
  const { links } = get();
  const choices = Object.fromEntries(
    Object.entries(links.choices).filter(([id]) => id !== guideId),
  );
  changed({ ...links, choices });
  return true;
}

/** Reads another game's guides with this game's, and remembers that. */
export async function addGuidesFrom(gameId: string): Promise<void> {
  const { links, gameId: shown } = get();
  if (!shown || gameId === shown || links.guidesFrom.includes(gameId) || !canChangeGuideLinks()) {
    return;
  }
  changed({ ...links, guidesFrom: [...links.guidesFrom, gameId] });
  await loadOthers(shown);
}

/** Stops reading another game's guides with this game's. What was linked is kept. */
export function removeGuidesFrom(gameId: string): void {
  const { links, others, othersMissing } = get();
  if (!canChangeGuideLinks()) return;
  changed({ ...links, guidesFrom: links.guidesFrom.filter((id) => id !== gameId) });
  set({
    others: others.filter((other) => other.gameId !== gameId),
    othersMissing: othersMissing.filter((id) => id !== gameId),
  });
}

// ---------------------------------------------------------------------------
// Other games that have guides to read with this one

/** A game on this device with pages and no map, offered to read with the game shown. */
export interface GuideGame {
  id: string;
  title: string;
  /** Its number of guides, when its manifest says. */
  guides: number | null;
  /** A video guide: its pages are videos (read with the app's own reader of videos). */
  video?: boolean;
}

const kinds = new Map<string, Promise<(GuideGame & { maps: boolean }) | null>>();

/** The importer a video guide's pack is saved under (see `videoImport.ts`). */
const VIDEO_IMPORTER_ID = 'atlas-videos';

/** A game of the catalogue with guides and no map, from its manifest (or its files); else null. */
async function guideGameAt(entry: PackEntry): Promise<GuideGame | null> {
  const game = await pagesGameAt(entry);
  if (!game || game.maps) return null;
  const { maps: _maps, ...rest } = game;
  return rest;
}

/** A game of the catalogue with guides, and whether it has a map too, from its manifest (or its files); else null. */
function pagesGameAt(entry: PackEntry): Promise<(GuideGame & { maps: boolean }) | null> {
  let known = kinds.get(entry.url);
  if (!known) {
    known = (async () => {
      const json = async (name: string): Promise<unknown> => {
        const response = await fetch(new URL(name, entry.url));
        return response.ok ? ((await response.json()) as unknown) : null;
      };
      try {
        const manifest = (await json('manifest.json')) as {
          title?: unknown;
          contents?: { counts?: { maps?: unknown; guides?: unknown } };
          source?: { importer?: { id?: unknown } };
        } | null;
        const title = typeof manifest?.title === 'string' ? manifest.title : entry.title;
        const counts = manifest?.contents?.counts;
        const video = manifest?.source?.importer?.id === VIDEO_IMPORTER_ID;
        if (typeof counts?.maps === 'number' && typeof counts.guides === 'number') {
          return counts.guides > 0
            ? {
                id: entry.id,
                title,
                guides: counts.guides,
                maps: counts.maps > 0,
                ...(video ? { video } : {}),
              }
            : null;
        }
        // An older manifest: its files say.
        const maps = await json('maps.json').catch(() => null);
        // With a map, its pages are not counted here: its pack says once it is read.
        if (Array.isArray(maps) && maps.length > 0) {
          return { id: entry.id, title, guides: null, maps: true };
        }
        const guides = await json('guides.json').catch(() => null);
        return Array.isArray(guides) && guides.length > 0
          ? { id: entry.id, title, guides: guides.length, maps: false }
          : null;
      } catch {
        return null;
      }
    })();
    kinds.set(entry.url, known);
  }
  return known;
}

/** The games on this device, other than `gameId`, that have pages and no map. */
export async function guideGames(gameId: string): Promise<GuideGame[]> {
  const { catalog } = useAtlas.getState();
  const found = await Promise.all(
    catalog.filter((entry) => entry.id !== gameId).map((entry) => guideGameAt(entry)),
  );
  return found.filter((game): game is GuideGame => game !== null);
}

/** Whether any other game on this device has pages and no map (so Guides offers to add them). */
export const useGuideGamesOffered = create<{ gameId: string | null; offered: boolean }>()(() => ({
  gameId: null,
  offered: false,
}));

/** Looks for such games once per game shown. */
export async function lookForGuideGames(game: LoadedGame): Promise<void> {
  const gameId = game.pack.manifest.gameId;
  if (useGuideGamesOffered.getState().gameId === gameId) return;
  useGuideGamesOffered.setState({ gameId, offered: false });
  if (game.pack.data.maps.length === 0) return;
  const games = await guideGames(gameId);
  if (useGuideGamesOffered.getState().gameId === gameId) {
    useGuideGamesOffered.setState({ offered: games.length > 0 });
  }
}

// ---------------------------------------------------------------------------
// Saving when the page goes

if (typeof window !== 'undefined') {
  const flush = () => {
    void flushGuideLinks();
  };
  window.addEventListener('pagehide', flush);
  window.addEventListener('beforeunload', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}

// ---------------------------------------------------------------------------
// With the game: deleted, or carried in a pack file

/** Deletes a game's guide links, when the person asks for it as they delete the game. */
export async function deleteGuideLinksOf(gameId: string): Promise<boolean> {
  if (get().gameId === gameId) {
    window.clearTimeout(timer);
    dirty = false;
    await writing;
    set({ links: EMPTY, save: 'saved' });
  }
  return backend().remove(gameId);
}

/** The guide links of one file added to another's: the file's choice wins for a page. */
function mergeLinks(here: GuideLinks, incoming: GuideLinks): GuideLinks {
  const guidesFrom = [...here.guidesFrom];
  for (const id of incoming.guidesFrom) {
    if (!guidesFrom.includes(id) && guidesFrom.length < MAX_GUIDES_FROM) guidesFrom.push(id);
  }
  return { guidesFrom, choices: { ...here.choices, ...incoming.choices } };
}

/**
 * Adds the guide links a pack file carried to the person's of that
 * game: a page's choice in the file replaces theirs. Returns how many
 * choices the file had.
 */
export async function addImportedGuideLinks(gameId: string, text: string): Promise<number> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = null;
  }
  const read = readGuideLinksFile(value);
  if (!read.ok || read.file.gameId !== gameId) {
    throw new Error('The links in the file could not be read.');
  }
  const incoming = { guidesFrom: read.file.guidesFrom, choices: read.file.choices };
  const count = Object.keys(incoming.choices).length;
  if (get().gameId === gameId && get().status === 'ready') {
    if (!canChangeGuideLinks()) throw new Error(get().readOnly ?? 'They cannot be changed now.');
    changed(mergeLinks(get().links, incoming));
    await flushGuideLinks();
    return count;
  }
  const store = backend();
  const before = await store.read(gameId);
  let here: GuideLinks = EMPTY;
  if (before !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(before);
    } catch {
      parsed = null;
    }
    const was = readGuideLinksFile(parsed);
    if (!was.ok || was.file.version > GUIDE_LINKS_VERSION) {
      throw new Error('The links you have for this game could not be read.');
    }
    here = { guidesFrom: was.file.guidesFrom, choices: was.file.choices };
  }
  await store.write(
    gameId,
    writeGuideLinksFile(gameId, mergeLinks(here, incoming), new Date()),
    before !== null ? new Date().toISOString() : undefined,
  );
  return count;
}
