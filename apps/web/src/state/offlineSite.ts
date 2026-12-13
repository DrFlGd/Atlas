/**
 * An offline copy of a site, kept while its pages are read in the app's
 * window, when the site's rules file asks for it (`SiteInfo.offline`, see
 * `siteRules.ts` in `@atlas/importer-api`). Only a build with downloads
 * keeps one, and only its shell on Windows: elsewhere nothing here asks
 * the shell for anything.
 *
 * - Each page window of such a site is opened with the hosts whose answers
 *   it keeps ({@link offlineAskOf}).
 * - Once a page read in it is kept in a game, what the window held goes
 *   into that game's copy ({@link keepOffline}).
 * - Once per game in a go read in the window, the site's tool pages are
 *   opened in the same window with the site's pause, and kept the same way
 *   ({@link toolsDue}); they are never read as pages.
 * - After a session read in the window that kept a game's copy, where the
 *   site's rules file names pictures its data files list
 *   (`offline.dataPictures`), the pictures the copy does not hold yet are
 *   fetched into it, once per game, as a download job of the shell
 *   ({@link fetchOfflinePictures}).
 */
import {
  MAX_DATA_PICTURES,
  dataPictureAddresses,
  isPictureData,
  siteInfoOf,
  type AtlasImporter,
  type DataPictures,
} from '@atlas/importer-api';
import type { DesktopBridge, OfflineAsk } from '../desktop';

/**
 * The reader of a tool page: data once the page has loaded, so the window
 * lets go of it. It reads nothing of the page.
 */
export const TOOL_READER = "() => (document.readyState === 'complete' ? { tool: true } : null)";
/** How long a tool page may take to load. */
export const TOOL_WAIT_SECONDS = 60;

/** What a window reading `url` keeps for an offline copy of its site, in a build with downloads. */
export function offlineAskOf(importer: AtlasImporter, url: string): OfflineAsk | undefined {
  if (!__ATLAS_DOWNLOADS__) return undefined;
  const offline = siteInfoOf(importer, url).offline;
  return offline ? { hosts: [...offline.hosts], hide: [...offline.hide] } : undefined;
}

/** The games whose tool pages were opened, by go. */
const toolsOpened = new Set<string>();

/**
 * The tool pages to open now for game `packId`, in go `go`: the site's, once
 * per game a go; none once they were opened, or for a site without them.
 */
export function toolsDue(
  go: number,
  packId: string,
  importer: AtlasImporter,
  url: string,
): string[] {
  if (!__ATLAS_DOWNLOADS__) return [];
  const tools = siteInfoOf(importer, url).offline?.tools ?? [];
  const key = `${go}\n${packId}`;
  if (tools.length === 0 || toolsOpened.has(key)) return [];
  toolsOpened.add(key);
  return [...tools];
}

/**
 * Keeps what the window of `slot` held for an offline copy in game
 * `packId`: whether it held anything. Never fails: a copy that cannot be
 * kept is said in the log.
 */
export async function keepOffline(
  shell: DesktopBridge,
  packId: string,
  slot?: number,
): Promise<boolean> {
  if (!__ATLAS_DOWNLOADS__) return false;
  const kept = await shell.importWindow.keepOffline(packId, slot).catch(() => null);
  return kept !== null;
}

/** Data files of one entry read at most: a planner's list of items, kept at an address or two. */
const MAX_DATA_FILES_READ = 5;

/** By game: the entries of pictures of data files its copy was kept with in this session. */
const picturesWanted = new Map<string, DataPictures[]>();
/** By game: the addresses last asked for, for "Try again" in Downloads. */
const picturesAsked = new Map<string, string[]>();

/**
 * Notes that game `packId` kept answers for its offline copy from a page
 * of `url` read in the window: where the site's rules file names pictures
 * its data files list, they are fetched once the session ends
 * ({@link fetchOfflinePictures}).
 */
export function noteOfflinePictures(importer: AtlasImporter, url: string, packId: string): void {
  if (!__ATLAS_DOWNLOADS__) return;
  const pictures = siteInfoOf(importer, url).offline?.pictures ?? [];
  if (pictures.length === 0) return;
  const known = picturesWanted.get(packId) ?? [];
  const key = (entry: DataPictures) => JSON.stringify(entry);
  const seen = new Set(known.map(key));
  picturesWanted.set(packId, [...known, ...pictures.filter((entry) => !seen.has(key(entry)))]);
}

/** The bridge calls the pictures of data files need. */
type PicturesBridge = Pick<
  DesktopBridge['importWindow'],
  'offlineKept' | 'offlineData' | 'offlinePictures'
>;

/**
 * The addresses of the pictures the data files the copy of game `packId`
 * holds name, by `entries`, that the copy does not hold: each once, at most
 * {@link MAX_DATA_PICTURES}. A data file that is not JSON names none.
 */
export async function offlinePictureAddresses(
  bridge: PicturesBridge,
  packId: string,
  entries: readonly DataPictures[],
): Promise<string[]> {
  if (!bridge.offlineKept || !bridge.offlineData) return [];
  const kept = await bridge.offlineKept(packId);
  const held = new Set(kept);
  const found = new Set<string>();
  for (const entry of entries) {
    const files = kept.filter((url) => isPictureData(entry, url)).slice(0, MAX_DATA_FILES_READ);
    for (const file of files) {
      const text = await bridge.offlineData(packId, file).catch(() => null);
      if (text === null) continue;
      let data: unknown;
      try {
        data = JSON.parse(text) as unknown;
      } catch {
        continue;
      }
      for (const address of dataPictureAddresses(entry, data, MAX_DATA_PICTURES)) {
        if (found.size >= MAX_DATA_PICTURES) break;
        if (!held.has(address)) found.add(address);
      }
    }
  }
  return [...found];
}

/**
 * Once a session has ended: for each game noted ({@link noteOfflinePictures}),
 * fetches the pictures its copy's data files name that the copy does not
 * hold yet, as a download job of the shell (one picture at a time, the
 * pace and rules of the pictures of pages, shown in Downloads). Each game
 * once; a game with none to fetch starts nothing. Never fails.
 */
export async function fetchOfflinePictures(bridge: PicturesBridge): Promise<void> {
  if (!__ATLAS_DOWNLOADS__ || !bridge.offlinePictures) return;
  const games = [...picturesWanted.entries()];
  picturesWanted.clear();
  for (const [packId, entries] of games) {
    try {
      const addresses = await offlinePictureAddresses(bridge, packId, entries);
      if (addresses.length === 0) continue;
      picturesAsked.set(packId, addresses);
      await bridge.offlinePictures(packId, addresses);
    } catch {
      // None left to fetch, or a job of them under way: the shell's log says so.
    }
  }
}

/** "Try again" in Downloads: the pictures last asked for of game `packId`, those not kept yet. */
export async function retryOfflinePictures(bridge: PicturesBridge, packId: string): Promise<void> {
  const addresses = picturesAsked.get(packId);
  if (!__ATLAS_DOWNLOADS__ || !bridge.offlinePictures || !addresses) {
    throw new Error('Read a page of the game in a session again to fetch these pictures.');
  }
  await bridge.offlinePictures(packId, addresses);
}
