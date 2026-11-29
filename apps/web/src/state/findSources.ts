import {
  cataloguesOf,
  findName,
  findersOf,
  foundEntriesOf,
  gameAddressOf,
  guessesOf,
  isFoundAddress,
  listPagesOf,
  nameKey,
  nameMatch,
  pageKey,
  readsInWindow,
  searchAddressOf,
  type AtlasImporter,
  type FinderList,
  type FinderSearch,
  type FoundEntry,
  type FoundHolds,
  type SiteFinder,
} from '@atlas/importer-api';
import { create } from 'zustand';
import type { ListedPack } from '../desktop';
import { loadAddingDefaults, usedAdding } from './addingDefaults';
import {
  forgetKeptCatalogue,
  keptCatalogueOf,
  loadImporters,
  readCatalogueToFind,
  readFinderPages,
  sessionGoing,
  showFind,
  useImport,
  type FinderRead,
} from './importing';
import { SETTINGS, progressStore } from './services';
import { useAtlas } from './store';

/**
 * Finding a game's sources by its name (Atlas issue 76): the person types
 * a game's name where they add, and this app looks on the sites its
 * importers read, as each importer's finders say (`finding.ts` of the
 * contract), and among the lists of games it kept of its importers' sites.
 *
 * At once, with no request to any site: the fixed entries of every finder,
 * every list kept on this computer, and the addresses finders make from the
 * name (shown as not checked). Then, only when the person presses a site's
 * button (or the default settings of adding say to ask every site): a
 * site's list, read and kept on this computer, or its search for the name.
 * Each is read as a site's list of games is (`importing.ts`): one page at
 * a time with the pause, stopping at the first refusal or person check.
 *
 * What is found is grouped by game, each source with a tick box; the
 * ticked sources are added one after another (`foundAdding.ts`).
 */

/** How a source was found. */
export type FoundWay = 'fixed' | 'list' | 'search' | 'guess';

/** One source found for the name: a map, a wiki or a guide on a site. */
export interface FoundSource {
  /** Unique among what was found. */
  key: string;
  importerId: string;
  /** The site's id among the sites looked on ({@link FindSite.id}). */
  siteId: string;
  site: string;
  way: FoundWay;
  entry: FoundEntry;
  /** The game in the Library it is in already, when it is; null when it is not. */
  inLibrary: string | null;
  /** How well it answers the name (see `nameMatch` of the contract); a guess counts as 1. */
  score: number;
}

/** The sources of one game. */
export interface FoundGame {
  /** The game's name as compared (`nameKey`). */
  key: string;
  name: string;
  sources: FoundSource[];
}

/** A site looked on: one finder of an importer, or one of its lists of games. */
export interface FindSite {
  /** `<importer id>:<finder id>`, or `<importer id>:games:<address>` for a list of games. */
  id: string;
  importerId: string;
  importerTitle: string;
  /** The finder's id; null for a list of games without one. */
  finderId: string | null;
  site: string;
  holds: readonly FoundHolds[];
  notice?: string;
  /** Its fixed entries (the finder's `entries`). */
  fixed: readonly FoundEntry[];
  /** It makes addresses from the name (`guess`). */
  guesses: boolean;
  /** Its list of everything it holds, or its list of games: read when the person asks, kept. */
  list: {
    address: string;
    /** Pages of it read at most. */
    pages: number;
    /** It opens in a window of this app (else this app reads it by itself). */
    inWindow: boolean;
    /** It is the importer's list of games (`catalogues`), kept as "Browse games…" keeps it. */
    games: boolean;
  } | null;
  /** It has a search: whether its pages open in a window, when it has one. */
  search: { inWindow: boolean } | null;
}

/**
 * Whether what was typed where the person adds is a game's name rather
 * than addresses: its first piece has no scheme and does not look like a
 * host (`example.org/...`). Everything else is added as today.
 */
export function isNameTyped(text: string): boolean {
  const first = text.trim().split(/[\s,]+/u)[0] ?? '';
  if (first === '') return false;
  if (/^[a-z][a-z0-9+.-]*:/iu.test(first)) return false;
  if (/^www\./iu.test(first)) return false;
  if (/^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)*\.[a-z]{2,}(?::\d+)?(\/|$)/u.test(first)) return false;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/iu.test(first)) return false;
  return findName(text) !== '';
}

/** A site's list as this app keeps it. */
export interface KeptList {
  address: string;
  /** When it was read, as an ISO time. */
  readAt: string;
  entries: FoundEntry[];
}

const listOfFinder = (list: FinderList) => ({
  address: list.address,
  pages: listPagesOf(list),
  inWindow: !list.fetch || readsInWindow(list.fetch, list.address),
  games: false,
});

const searchOfFinder = (search: FinderSearch) => ({
  // Whether it opens in a window is known only from an address of it: any name tells.
  inWindow: !search.fetch || readsInWindow(search.fetch, search.addressFor('a') ?? ''),
});

/**
 * The sites an importer's finders and lists of games name. A list of games
 * of a site a finder without a list of its own names is that finder's
 * list; any other is a site of its own, holding maps.
 */
export function findSitesOf(
  importer: Pick<AtlasImporter, 'id' | 'title' | 'finders' | 'catalogue' | 'catalogues' | 'games'>,
): FindSite[] {
  const sites: FindSite[] = findersOf(importer).map((finder: SiteFinder) => ({
    id: `${importer.id}:${finder.id}`,
    importerId: importer.id,
    importerTitle: importer.title,
    finderId: finder.id,
    site: finder.site,
    holds: finder.holds,
    ...(finder.notice ? { notice: finder.notice } : {}),
    fixed: finder.entries ?? [],
    guesses: finder.guess !== undefined,
    list: finder.list ? listOfFinder(finder.list) : null,
    search: (() => {
      if (!finder.search) return null;
      try {
        return searchOfFinder(finder.search);
      } catch {
        return { inWindow: !finder.search.fetch };
      }
    })(),
  }));
  for (const catalogue of cataloguesOf(importer)) {
    // A list read only at an address the person gives is never read from here.
    if (catalogue.pastedOnly) continue;
    const site = catalogue.site ?? importer.title;
    const list = {
      address: catalogue.address,
      pages: 1,
      inWindow: !catalogue.fetch || readsInWindow(catalogue.fetch, catalogue.address),
      games: true,
    };
    const same = sites.find((one) => one.site === site && one.list === null);
    if (same) {
      same.list = list;
      if (!same.holds.includes('map')) same.holds = [...same.holds, 'map'];
      continue;
    }
    sites.push({
      id: `${importer.id}:games:${pageKey(catalogue.address)}`,
      importerId: importer.id,
      importerTitle: importer.title,
      finderId: null,
      site,
      holds: ['map'],
      fixed: [],
      guesses: false,
      list,
      search: null,
    });
  }
  return sites;
}

/** A list as this app kept it, if `value` is one of the list at `address`; null otherwise. */
export function keptListOf(value: unknown, address: string): KeptList | null {
  if (!value || typeof value !== 'object') return null;
  const { address: kept, readAt, entries } = value as Record<string, unknown>;
  if (kept !== address || !isFoundAddress(kept)) return null;
  if (typeof readAt !== 'string' || Number.isNaN(Date.parse(readAt))) return null;
  const checked = foundEntriesOf(entries);
  return checked.length > 0 ? { address, readAt, entries: checked } : null;
}

/** The order sources of one game are shown in, among equals: fixed first, guesses last. */
const WAY_ORDER: Record<FoundWay, number> = { fixed: 0, list: 1, search: 2, guess: 3 };

/** The key that tells two sources apart: what they hold, and their address. */
const sourceKey = (entry: FoundEntry) => `${entry.holds}\n${pageKey(entry.address)}`;

/**
 * Tells whether an address of an importer is in the Library, and in which
 * game: a page a game was made from, or the game address (a game's page,
 * a wiki's contents) of one, as the importer gives it.
 */
export function libraryFinder(
  importers: readonly Pick<AtlasImporter, 'id' | 'games'>[],
  packs: readonly Pick<ListedPack, 'id' | 'imported' | 'pages'>[],
): (importerId: string, address: string, packId?: string) => string | null {
  const known = new Map<string, string>();
  const ids = new Set(packs.map((pack) => pack.id));
  for (const pack of packs) {
    const importerId = pack.imported?.importerId;
    if (!importerId) continue;
    const importer = importers.find((one) => one.id === importerId);
    for (const page of pack.pages ?? []) {
      known.set(`${importerId}\n${pageKey(page.url)}`, pack.id);
      const game = importer ? gameAddressOf(importer, page.url) : null;
      if (game) known.set(`${importerId}\n${pageKey(game)}`, pack.id);
    }
  }
  return (importerId, address, packId) =>
    known.get(`${importerId}\n${pageKey(address)}`) ??
    (packId !== undefined && ids.has(packId) ? packId : null);
}

/** What is known for a name: the sites, their kept lists and what their searches found. */
export interface FindInputs {
  name: string;
  sites: readonly FindSite[];
  /** Kept lists, by site id. */
  kept: Readonly<Record<string, KeptList>>;
  /** What a site's search found for this name, by site id. */
  searched: Readonly<Record<string, readonly FoundEntry[]>>;
  /** The guesses of a site for the name, by site id (made with no request). */
  guessed: Readonly<Record<string, readonly FoundEntry[]>>;
  /** The game id of a list of games' entry, by the entry's address (pack ids are the list's game ids). */
  packIds?: Readonly<Record<string, string>>;
  inLibrary: (importerId: string, address: string, packId?: string) => string | null;
}

/**
 * The sources that answer the name, best first: fixed entries, kept lists
 * and search results that match it (see `nameMatch`), and the guesses;
 * each source once (a guess of an address found otherwise is that source).
 */
export function foundSources(inputs: FindInputs): FoundSource[] {
  const name = findName(inputs.name);
  if (name === '') return [];
  const out: FoundSource[] = [];
  const seen = new Map<string, FoundSource>();
  const add = (site: FindSite, way: FoundWay, entry: FoundEntry, score: number) => {
    const key = `${site.importerId}\n${sourceKey(entry)}`;
    const before = seen.get(key);
    if (before) {
      if (score > before.score) before.score = score;
      return;
    }
    const source: FoundSource = {
      key,
      importerId: site.importerId,
      siteId: site.id,
      site: site.site,
      way,
      entry,
      inLibrary: inputs.inLibrary(site.importerId, entry.address, inputs.packIds?.[entry.address]),
      score,
    };
    seen.set(key, source);
    out.push(source);
  };
  for (const site of inputs.sites) {
    for (const entry of site.fixed) {
      const score = nameMatch(entry, name);
      if (score > 0) add(site, 'fixed', entry, score);
    }
  }
  for (const site of inputs.sites) {
    for (const entry of inputs.kept[site.id]?.entries ?? []) {
      const score = nameMatch(entry, name);
      if (score > 0) add(site, 'list', entry, score);
    }
  }
  for (const site of inputs.sites) {
    // A site's own search found these for the name: shown even where the names differ a little.
    for (const entry of inputs.searched[site.id] ?? []) {
      add(site, 'search', entry, Math.max(nameMatch(entry, name), 0.5));
    }
  }
  for (const site of inputs.sites) {
    for (const entry of inputs.guessed[site.id] ?? []) add(site, 'guess', entry, 1);
  }
  return out.sort(
    (a, b) =>
      b.score - a.score || WAY_ORDER[a.way] - WAY_ORDER[b.way] || out.indexOf(a) - out.indexOf(b),
  );
}

/** The sources grouped by game (their names as compared), the game with the best source first. */
export function groupByGame(sources: readonly FoundSource[]): FoundGame[] {
  const games = new Map<string, FoundGame>();
  for (const source of sources) {
    const key = nameKey(source.entry.name) || source.entry.name.toLocaleLowerCase('en');
    const game = games.get(key);
    if (game) game.sources.push(source);
    else games.set(key, { key, name: source.entry.name, sources: [source] });
  }
  return [...games.values()];
}

/** The guesses of every site for a name: made from the name alone, no request. */
export function guessesFor(
  importers: readonly AtlasImporter[],
  sites: readonly FindSite[],
  name: string,
): Record<string, FoundEntry[]> {
  const out: Record<string, FoundEntry[]> = {};
  for (const site of sites) {
    if (!site.guesses || !site.finderId) continue;
    const importer = importers.find((one) => one.id === site.importerId);
    const finder = importer ? findersOf(importer).find((one) => one.id === site.finderId) : null;
    if (finder) out[site.id] = guessesOf(finder, name);
  }
  return out;
}

/** What is still to be asked of a site for a name: its list (not kept yet), its search (not asked yet). */
export function notAsked(
  site: FindSite,
  state: Pick<FindState, 'kept' | 'searched'>,
): { list: boolean; search: boolean } {
  return {
    list: site.list !== null && state.kept[site.id] === undefined,
    search: site.search !== null && state.searched[site.id] === undefined,
  };
}

// ---------------------------------------------------------------------------
// The state

export interface FindState {
  /** The name as typed. */
  name: string;
  sites: FindSite[];
  kept: Record<string, KeptList>;
  searched: Record<string, FoundEntry[]>;
  guessed: Record<string, FoundEntry[]>;
  /** The game ids of the entries of lists of games, by address. */
  packIds: Record<string, string>;
  /** Why a site's list or search could not be read, by site id. */
  failed: Record<string, string>;
  /** The keys of the sources ticked. */
  ticked: string[];
  /** The site being asked now, and what of it. */
  asking: { siteId: string; what: 'list' | 'search' } | null;
  /** Asking every site, one after another (a default setting of adding). */
  askingAll: boolean;
  /** The sites are read for Settings. */
  loaded: boolean;
  /** When the Library was last looked at for what is in it already. */
  checkedAt: number;
}

export const useFind = create<FindState>()(() => ({
  name: '',
  sites: [],
  kept: {},
  searched: {},
  guessed: {},
  packIds: {},
  failed: {},
  ticked: [],
  asking: null,
  askingAll: false,
  loaded: false,
  checkedAt: 0,
}));

const get = useFind.getState;

/** `record` without `key`. */
const without = <T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([one]) => one !== key));
const set = useFind.setState;

/** How the Library tells what is in it, for the importers of this app. */
async function libraryTest(): Promise<FindInputs['inLibrary']> {
  const importers = await loadImporters();
  return libraryFinder(importers, useAtlas.getState().library?.packs ?? []);
}

let inLibraryNow: FindInputs['inLibrary'] = () => null;

/** What was found for the name, grouped by game. */
export function foundGames(state: FindState = get()): FoundGame[] {
  return groupByGame(foundSources({ ...state, inLibrary: inLibraryNow }));
}

/** Reads the kept list of each site, if this app kept one. */
async function keptLists(
  importers: readonly AtlasImporter[],
  sites: readonly FindSite[],
): Promise<{ kept: Record<string, KeptList>; packIds: Record<string, string> }> {
  const kept: Record<string, KeptList> = {};
  const packIds: Record<string, string> = {};
  await Promise.all(
    sites.map(async (site) => {
      if (!site.list) return;
      const importer = importers.find((one) => one.id === site.importerId);
      if (!importer) return;
      if (site.list.games) {
        const games = await keptCatalogueOf(importer, site.list.address).catch(() => null);
        if (!games) return;
        kept[site.id] = {
          address: site.list.address,
          readAt: games.readAt,
          entries: games.games.map((game) => {
            packIds[game.address] = game.id;
            return {
              name: game.name,
              address: game.address,
              holds: 'map' as const,
              ...(game.search ? { search: game.search } : {}),
              ...(game.system ? { system: game.system } : {}),
            };
          }),
        };
        return;
      }
      const value = await progressStore()
        .getSetting(SETTINGS.finderList(site.importerId, site.finderId!))
        .catch(() => null);
      const list = keptListOf(value, site.list.address);
      if (list) kept[site.id] = list;
    }),
  );
  return { kept, packIds };
}

/** The sites of every importer of this app, with their kept lists. */
async function readSites(): Promise<{
  importers: AtlasImporter[];
  sites: FindSite[];
  kept: Record<string, KeptList>;
  packIds: Record<string, string>;
}> {
  const importers = await loadImporters();
  const sites = importers.flatMap((importer) => findSitesOf(importer));
  return { importers, sites, ...(await keptLists(importers, sites)) };
}

/** Reads the sites and their kept lists, for Settings. */
export async function loadFindSites(): Promise<void> {
  const { sites, kept, packIds } = await readSites();
  set({ sites, kept, packIds, loaded: true });
}

/**
 * Looks for a game by its name: shows at once what the sites hold without
 * any request (fixed entries, kept lists, guesses), and the sites not asked
 * yet; asks every site one after another only where the default settings
 * of adding say so.
 */
export async function findByName(typed: string): Promise<void> {
  const name = findName(typed);
  if (name === '') return;
  await loadAddingDefaults();
  const [{ importers, sites, kept, packIds }, inLibrary] = await Promise.all([
    readSites(),
    libraryTest(),
  ]);
  inLibraryNow = inLibrary;
  const same = get().name === name;
  set({ checkedAt: Date.now() });
  set({
    name,
    sites,
    kept,
    packIds,
    guessed: guessesFor(importers, sites, name),
    searched: same ? get().searched : {},
    failed: same ? get().failed : {},
    ticked: same ? get().ticked : [],
    asking: null,
    loaded: true,
  });
  showFind();
  if (usedAdding().look === 'every') await askEverySite();
}

/** Ticks or unticks a source found. */
export function toggleFound(key: string): void {
  const { ticked } = get();
  set({ ticked: ticked.includes(key) ? ticked.filter((one) => one !== key) : [...ticked, key] });
}

/** Ticks the sources named, or unticks them. */
export function tickFound(keys: readonly string[], on: boolean): void {
  const named = new Set(keys);
  const { ticked } = get();
  set({
    ticked: on
      ? [...ticked, ...keys.filter((key) => !ticked.includes(key))]
      : ticked.filter((key) => !named.has(key)),
  });
}

/** Whether a site can be asked now: nothing else is being read. */
export const canAskNow = (): boolean =>
  get().asking === null && !sessionGoing(useImport.getState().phase);

/**
 * Reads a site's list (and keeps it) or its search for the name, when the
 * person presses its button; the steps show what was found afterwards
 * unless `quiet` (from Settings). Says whether the site refused.
 */
export async function askSite(
  siteId: string,
  what: 'list' | 'search',
  { quiet = false }: { quiet?: boolean } = {},
): Promise<{ refused: boolean; cancelled: boolean }> {
  const site = get().sites.find((one) => one.id === siteId);
  const importer = (await loadImporters()).find((one) => one.id === site?.importerId);
  if (!site || !importer || get().asking) return { refused: false, cancelled: false };
  set({ asking: { siteId, what } });
  let read: FinderRead;
  try {
    read = await readOf(importer, site, what);
  } finally {
    set({ asking: null });
  }
  if (read === null) {
    if (!quiet) showFind();
    return { refused: false, cancelled: true };
  }
  const failed = without(get().failed, siteId);
  if (!read.ok) {
    set({ failed: { ...failed, [siteId]: read.message } });
  } else if (what === 'search') {
    set({ failed, searched: { ...get().searched, [siteId]: read.entries } });
  } else {
    const list: KeptList = {
      address: site.list!.address,
      readAt: new Date().toISOString(),
      entries: read.entries,
    };
    // A list of games is kept by "Browse games…"'s own record; a finder's list here.
    if (!site.list!.games && read.entries.length > 0) {
      await progressStore()
        .putSetting(SETTINGS.finderList(site.importerId, site.finderId!), list)
        .catch(() => undefined);
    }
    const packIds = { ...get().packIds };
    if (site.list!.games) {
      const games = await keptCatalogueOf(importer, site.list!.address).catch(() => null);
      for (const game of games?.games ?? []) packIds[game.address] = game.id;
    }
    set({ failed, kept: { ...get().kept, [siteId]: list }, packIds });
  }
  inLibraryNow = await libraryTest();
  set({ checkedAt: Date.now() });
  if (!quiet) showFind();
  else useImport.setState({ phase: { kind: 'idle' } });
  return { refused: !read.ok && read.refused === true, cancelled: false };
}

async function readOf(
  importer: AtlasImporter,
  site: FindSite,
  what: 'list' | 'search',
): Promise<FinderRead> {
  if (what === 'list' && site.list?.games) return readCatalogueToFind(importer, site.list.address);
  const finder = findersOf(importer).find((one) => one.id === site.finderId);
  if (!finder) return { ok: false, message: 'The importer no longer offers this site.' };
  if (what === 'list') {
    if (!finder.list) return { ok: false, message: 'The site has no list.' };
    return readFinderPages(
      importer,
      finder.list,
      finder.list.address,
      listPagesOf(finder.list),
      'finder-list',
      site.site,
    );
  }
  const address = finder.search ? searchAddressOf(finder, get().name) : null;
  if (!finder.search || !address) {
    return { ok: false, message: `${site.site} cannot be searched for this name.` };
  }
  return readFinderPages(importer, finder.search, address, 1, 'finder-search', site.site);
}

/**
 * "Ask every site as I look": each site's list not kept yet, then each
 * site's search, one at a time with the pause; it stops at the first
 * refusal, and when one is cancelled.
 */
export async function askEverySite(): Promise<void> {
  if (get().askingAll) return;
  set({ askingAll: true });
  try {
    for (const what of ['list', 'search'] as const) {
      for (const site of get().sites) {
        const left = notAsked(site, get());
        if (!(what === 'list' ? left.list : left.search)) continue;
        if (get().failed[site.id]) continue;
        const { refused, cancelled } = await askSite(site.id, what);
        if (refused || cancelled) return;
      }
    }
  } finally {
    set({ askingAll: false });
  }
}

/** Forgets a site's kept list: it is read again only when the person asks. */
export async function forgetList(siteId: string): Promise<void> {
  const site = get().sites.find((one) => one.id === siteId);
  if (!site?.list) return;
  if (site.list.games) {
    const importer = (await loadImporters()).find((one) => one.id === site.importerId);
    if (importer) await forgetKeptCatalogue(importer, site.list.address);
  } else {
    await progressStore()
      .putSetting(SETTINGS.finderList(site.importerId, site.finderId!), null)
      .catch(() => undefined);
  }
  set({ kept: without(get().kept, siteId) });
}

/** Looks again at what the Library holds, for "already in the Library" (after adding). */
export async function refreshInLibrary(): Promise<void> {
  inLibraryNow = await libraryTest();
  set({ checkedAt: Date.now() });
}

/** Back to the address box from what was found: the name is kept, nothing found is forgotten. */
export function leaveFind(): void {
  useImport.setState({ phase: { kind: 'idle' } });
}
