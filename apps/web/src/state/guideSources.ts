import {
  entryIdOf,
  madeLanding,
  OTHER_GAME_SECTION,
  readInOrder,
  isMenuWayTo,
  menuWayOf,
  siteOf,
  sourceLabels,
  stepsOfWay,
  withoutLedSteps,
  type ContentsEntry,
  type ContentsStep,
  type GuideContents,
  type LandingGroup,
  type LoadedPack,
  type SourceLabel,
} from '@atlas/core';
import { parseId, readOwnPagesFile, type GuideEntry } from '@atlas/schema';
import { create } from 'zustand';
import { saveSetting } from './actions';
import { loadGameGroups, titleOf, useGameGroups } from './gameGroups';
import { useGuideLinks } from './guideLinks';
import { guidesOf, otherGuidesOf, type GameGuides } from './guides';
import { ownPagesBackend, ownPagesOf, useOwnPages } from './ownPages';
import { packSaysPagesInOrder } from './pagesInOrder';
import { progressStore, SETTINGS } from './services';
import { useAtlas, type LoadedGame } from './store';

/**
 * The sources of pages a game's Guides reads (see `guides.ts`): the game's
 * own pages, and those of each other game read with it (see
 * `guideLinks.ts`), each a part of the one contents that holds them all.
 * Guides shows one source at a time, chosen at its top; search, links
 * between the sources, "From the wiki" and the rest work on all of them
 * together, as before.
 *
 * A source's bar shows its menu: what its pack's menu lists, and what the
 * person placed by hand. Every page of a source, in its menu or not, is
 * in its "All pages" (see `sourcePages`); a source with nothing for the
 * bar has none, and Guides shows "All pages" in its place.
 *
 * A source is a guide, read in order, when its pack says so (see
 * `pagesInOrder.ts`) or the person said so in that game's contents editor
 * (kept with their own pages, see `pagesInOrder` in the schema); else it is
 * a wiki, read as a collection. A guide's pages end with Previous and Next,
 * in the order of its contents, and it offers to continue at the page read
 * last.
 *
 * A source is named by where it came from: its site's name, with the host
 * of its site as a second line (see `sourceLabels` in core), never by the
 * game's own name where anything else is known. Its type is "Wiki",
 * "Guide" or "Video guide" (see {@link sourceType}).
 *
 * Kept on this device, as settings, where other choices of a game are:
 * the source Guides showed last for each game, kept once for all the
 * sources of a title, so it is the same whichever of them is shown
 * (`guidesSource:<title id>`, or `guidesSource:<game id>` for a game under
 * no title), and the page read last in each source
 * (`guideReadLast:<source's game id>`).
 */

/** A source of pages, as Guides shows it. */
export interface GuideSource {
  /** The game the pages are of: the game shown, or another read with it. */
  gameId: string;
  /** The game shown's own pages (the pack's and the person's). */
  own: boolean;
  /** The pack's title. */
  title: string;
  pack: LoadedPack;
  /** The host of the site its pages were read from, where its pack records one. */
  site: string | null;
  /** Its name, and the host of its site as a second line (see `sourceLabels` in core). */
  label: SourceLabel;
  /** The section of the contents that holds its pages; null for the game shown's own. */
  sectionId: string | null;
  /** Its home page, which its landing page shows; null for none. */
  home: GuideEntry | null;
  /** What the top of its part of the contents lists, its home page left out: its menu. */
  top: readonly ContentsEntry[];
  /** Whether it has a menu: anything at its top. Without one Guides shows no bar. */
  menu: boolean;
}

interface Sources {
  list: readonly GuideSource[];
  bySection: ReadonlyMap<string, GuideSource>;
  byGame: ReadonlyMap<string, GuideSource>;
  /** By source, its pages in reading order, worked out when first asked. */
  orders: Map<string, readonly GuideEntry[]>;
  /** By source, every page of it, worked out when first asked (see {@link sourcePages}). */
  pages: Map<string, readonly GuideEntry[]> | null;
}

const known = new WeakMap<GameGuides, Sources>();

/** The id of the section of the contents that holds another game's pages (see `guidesTogether`). */
export const otherGameSection = (gameId: string) => `${gameId}:section:${OTHER_GAME_SECTION}`;

/** What a pack's manifest says of where it came from. */
interface FromFacts {
  source?: {
    pages?: readonly { url?: unknown }[];
    site?: unknown;
    importer?: { id?: unknown; title?: unknown };
  };
  madeInApp?: unknown;
}

/** The site a pack's pages were read from, where its manifest records one. */
function siteOfPack(pack: LoadedPack): string | null {
  const manifest = pack.manifest as FromFacts;
  return siteOf(manifest.source?.pages);
}

/** What a pack says of itself to name it as a source (see `sourceLabels` in core). */
function namingFacts(gameId: string, pack: LoadedPack) {
  const manifest = pack.manifest as FromFacts;
  const siteName = manifest.source?.site;
  const importer = manifest.source?.importer?.title;
  return {
    gameId,
    title: pack.manifest.title,
    siteName: typeof siteName === 'string' ? siteName : null,
    importerTitle: typeof importer === 'string' ? importer : null,
    madeInApp: manifest.madeInApp === true,
    site: siteOfPack(pack),
  };
}

/** The importer a video guide's pack is saved under (see `videoImport.ts`). */
const VIDEO_IMPORTER_ID = 'atlas-videos';

/** Whether a pack is a video guide: made by the reader of videos, or every page of it is a video. */
export function isVideoGuide(pack: LoadedPack): boolean {
  const manifest = pack.manifest as FromFacts;
  if (manifest.source?.importer?.id === VIDEO_IMPORTER_ID) return true;
  const { guides, videos } = pack.data;
  return (videos?.length ?? 0) > 0 && guides.length > 0 && guides.every((guide) => guide.video);
}

function sourcesFor(game: LoadedGame): Sources {
  const guides = guidesOf(game);
  const cached = known.get(guides);
  if (cached) return cached;
  const { contents } = guides;
  const gameId = game.pack.manifest.gameId;
  const others = new Map(
    otherGuidesOf(game).map((other) => [otherGameSection(other.gameId), other]),
  );
  const top = contents.browsable ? contents.top() : [];
  const list: (Omit<GuideSource, 'label'> & { label?: SourceLabel })[] = [];
  const ownTop = top.filter((entry) => !others.has(entryIdOf(entry)));
  const ownHome = contents.homePage();
  const otherGames = new Set([...others.values()].map((other) => other.gameId));
  // The game's own pages outside the menu make it a source too: "All pages" lists them.
  const ownOutside =
    contents.hasPagesOutsideMenu() &&
    contents.pages().some((page) => !otherGames.has(parseId(page.id)?.gameId ?? ''));
  if (ownTop.length > 0 || ownHome || ownOutside) {
    list.push({
      gameId,
      own: true,
      title: game.pack.manifest.title,
      pack: game.pack,
      site: siteOfPack(game.pack),
      sectionId: null,
      home: ownHome,
      top: ownTop,
      menu: ownTop.length > 0,
    });
  }
  for (const entry of top) {
    const sectionId = entryIdOf(entry);
    const other = others.get(sectionId);
    if (!other) continue;
    const items = contents.items(sectionId);
    // Its home page is listed first (see `guidesTogether`); the pages under it are its top.
    const first = items[0];
    const home =
      first?.kind === 'page' && first.guide.id === other.pack.homePage ? first.guide : null;
    const otherTop = home ? [...contents.items(home.id), ...items.slice(1)] : items;
    list.push({
      gameId: other.gameId,
      own: false,
      title: other.title,
      pack: other.pack,
      site: siteOfPack(other.pack),
      sectionId,
      home,
      top: otherTop,
      menu: otherTop.length > 0,
    });
  }
  // Under a title, the sources are listed in the title's own order, so the list is the same
  // whichever source of the title is shown. Sources read with the game from elsewhere follow.
  const members = titleOf(gameId)?.members.map((member) => member.gameId) ?? [];
  if (members.length > 0) {
    const at = (source: { gameId: string }) => {
      const index = members.indexOf(source.gameId);
      return index < 0 ? members.length : index;
    };
    list.sort((a, b) => at(a) - at(b));
  }
  const labels = sourceLabels(list.map((source) => namingFacts(source.gameId, source.pack)));
  for (const source of list) source.label = labels.get(source.gameId)!;
  return keep(guides, list as GuideSource[]);
}

function keep(guides: GameGuides, list: GuideSource[]): Sources {
  const sources: Sources = {
    list,
    bySection: new Map(list.flatMap((s) => (s.sectionId ? [[s.sectionId, s] as const] : []))),
    byGame: new Map(list.map((s) => [s.gameId, s])),
    orders: new Map(),
    pages: null,
  };
  known.set(guides, sources);
  return sources;
}

/**
 * The sources of pages a game's Guides shows: the game's own first, or, for a game under a
 * title, in the title's order (the same whichever of its sources is shown); none without pages.
 */
export function guideSourcesOf(game: LoadedGame): readonly GuideSource[] {
  return sourcesFor(game).list;
}

/** A source of a game's Guides, by the game id of its pages. */
export function guideSource(game: LoadedGame, gameId: string | null): GuideSource | undefined {
  return gameId ? sourcesFor(game).byGame.get(gameId) : undefined;
}

/**
 * The source an entry of the contents (a page or a section) is shown in:
 * the source whose part of the menu holds it, or, for a page outside the
 * menu, the one its id is of. Undefined when it is of none.
 */
export function sourceOfEntry(game: LoadedGame, id: string): GuideSource | undefined {
  const sources = sourcesFor(game);
  const { contents } = guidesOf(game);
  const section = sources.bySection.get(id);
  if (section) return section;
  const trail = contents.trail(id);
  for (const step of trail) {
    if (step.kind !== 'section') continue;
    const found = sources.bySection.get(step.section.id);
    if (found) return found;
  }
  const ownSource = sources.list.find((source) => source.own);
  if (contents.parentOf(id) !== undefined || contents.isHomePage(id)) return ownSource;
  const of = parseId(id.split('#')[0] ?? id)?.gameId;
  return of ? sources.byGame.get(of) : undefined;
}

/**
 * Every page of a source, in its menu or not, its home page too, each
 * once: what its "All pages" lists. The pages of the contents are split by
 * the game their ids are of; a page of the game shown's own (or of none
 * read with it) is of its own source.
 */
export function sourcePages(game: LoadedGame, source: GuideSource): readonly GuideEntry[] {
  const sources = sourcesFor(game);
  if (!sources.pages) {
    const byGame = new Map<string, GuideEntry[]>(sources.list.map((s) => [s.gameId, []]));
    const own = sources.list.find((s) => s.own);
    for (const page of guidesOf(game).contents.pages()) {
      const of = parseId(page.id)?.gameId;
      const found = of !== undefined && !sources.byGame.get(of)?.own ? byGame.get(of) : undefined;
      (found ?? (own ? byGame.get(own.gameId) : undefined))?.push(page);
    }
    sources.pages = byGame;
  }
  return sources.pages.get(source.gameId) ?? [];
}

/** Whether a page is the home page of a source: the one its landing page shows. */
export function isSourceHome(game: LoadedGame, guideId: string): boolean {
  if (guidesOf(game).contents.isHomePage(guideId)) return true;
  return sourcesFor(game).list.some((source) => source.home?.id === guideId);
}

/**
 * The way from the top of a source's part of the contents down to an
 * entry: as the contents gives it, without the section that holds the
 * source and its home page.
 */
export function trailIn(game: LoadedGame, source: GuideSource | undefined, id: string) {
  let trail: ContentsStep[] = guidesOf(game).contents.trail(id);
  if (source?.sectionId && trail[0]?.kind === 'section') {
    if (trail[0].section.id === source.sectionId) trail = trail.slice(1);
  }
  if (source?.home && trail[0]?.kind === 'page' && trail[0].guide.id === source.home.id) {
    trail = trail.slice(1);
  }
  return trail;
}

/** The ids at the top of a source's menu, as the bar shows them. */
function menuTopOf(game: LoadedGame, source: GuideSource | undefined): string[] {
  return (source ? source.top : guidesOf(game).contents.top()).map(entryIdOf);
}

/**
 * The way down a source's menu to an entry, as the rows of the bar (see
 * `menuWayOf` in core): `remembered`, the way to the row it was opened
 * from, while the menu still shows it and it leads there (see
 * `isMenuWayTo`); else the way to its first place (see {@link trailIn}).
 * Null for an entry outside the menu.
 */
export function menuWayIn(
  game: LoadedGame,
  source: GuideSource | undefined,
  id: string,
  remembered?: readonly string[],
): readonly string[] | null {
  const { contents } = guidesOf(game);
  if (remembered && isMenuWayTo(contents, menuTopOf(game, source), remembered, id)) {
    return remembered;
  }
  return contents.isInMenu(id) ? menuWayOf(contents, trailIn(game, source, id), id) : null;
}

/**
 * The way the line above a page names to it: for a page in the menu, the
 * way from the top of the source's menu: the way to the row of the bar it
 * was opened from (`menuWay`) while the bar shows it, else to its first
 * place (see {@link trailIn}). For a page outside it, the pages the source
 * files it under, from the outermost (see `outsideTrail` in core), cut
 * after the source's home page, which the line starts with. A section led
 * by its own page is that page, as in the menu: it is not named before it
 * (see `withoutLedSteps` in core). Only the line above a page reads it:
 * the bar never shows a page outside the menu.
 */
export function pathIn(
  game: LoadedGame,
  source: GuideSource | undefined,
  id: string,
  menuWay?: readonly string[],
) {
  const { contents } = guidesOf(game);
  if (menuWay && isMenuWayTo(contents, menuTopOf(game, source), menuWay, id)) {
    return withoutLedSteps(contents, stepsOfWay(contents, menuWay.slice(0, -1)), id);
  }
  if (contents.isInMenu(id) || !contents.guide(id)) {
    return withoutLedSteps(contents, trailIn(game, source, id), id);
  }
  const trail: ContentsStep[] = contents.outsideTrail(id);
  const home = source?.home?.id;
  const at = home ? trail.findLastIndex((step) => entryIdOf(step) === home) : -1;
  return at < 0 ? trail : trail.slice(at + 1);
}

/**
 * A source's pages in reading order: its home page, then its contents top
 * to bottom, each page followed by the pages under it (depth first), each
 * page once, at its first place. Hidden pages are not in the contents, so
 * they are never read in order.
 */
export function readingOrder(game: LoadedGame, source: GuideSource): readonly GuideEntry[] {
  const sources = sourcesFor(game);
  const kept = sources.orders.get(source.gameId);
  if (kept) return kept;
  const { contents } = guidesOf(game);
  const hidden = new Set(
    source.own
      ? ownPagesOf(source.gameId)
          .pages.filter((page) => page.hidden)
          .map((page) => page.id)
      : [],
  );
  const order: GuideEntry[] = [];
  const seen = new Set<string>();
  if (source.home) {
    seen.add(source.home.id);
    order.push(source.home);
  }
  // Depth first, without recursion: a contents may be thousands deep.
  const stack: (readonly ContentsEntry[])[] = [];
  const at: number[] = [];
  stack.push(source.top);
  at.push(0);
  while (stack.length > 0) {
    const level = stack.length - 1;
    const entries = stack[level]!;
    const index = at[level]!;
    if (index >= entries.length) {
      stack.pop();
      at.pop();
      continue;
    }
    at[level] = index + 1;
    const entry = entries[index]!;
    const id = entryIdOf(entry);
    if (seen.has(id)) continue;
    seen.add(id);
    if (entry.kind === 'page' && !hidden.has(id)) order.push(entry.guide);
    const items = contents.items(id);
    if (items.length > 0) {
      stack.push(items);
      at.push(0);
    }
  }
  sources.orders.set(source.gameId, order);
  return order;
}

/**
 * The landing page made for a source with no home page: made as for a
 * whole contents (see `landing.ts` in core), from the top of the source's
 * part of it, which is all it reads of the contents.
 */
export function madeLandingOf(game: LoadedGame, source: GuideSource): LandingGroup[] {
  const { contents } = guidesOf(game);
  const part: Pick<GuideContents, 'top' | 'items'> = {
    top: () => [...source.top],
    items: (id) => contents.items(id),
  };
  return madeLanding(part as GuideContents);
}

/** The pages before and after a page in a source's reading order, where there are. */
export function neighbours(
  game: LoadedGame,
  source: GuideSource,
  guideId: string,
): { previous: GuideEntry | null; next: GuideEntry | null } {
  const order = readingOrder(game, source);
  const index = order.findIndex((page) => page.id === guideId);
  if (index < 0) return { previous: null, next: null };
  return { previous: order[index - 1] ?? null, next: order[index + 1] ?? null };
}

// ---------------------------------------------------------------------------
// What is kept on this device

export interface GuideSourcesState {
  /** The game the choice below is of; null before one is read. */
  gameId: string | null;
  /** The source Guides showed last for that game, by its game id; null for none kept. */
  chosen: string | null;
  /** Whether what is kept of that game was read (`chosen` is then as kept, or chosen since). */
  ready: boolean;
  /** The page read last in each source, by the game id of its pages. */
  readLast: Readonly<Record<string, string>>;
  /** Other games' own say on reading their pages in order, as their own pages file keeps it. */
  othersSay: Readonly<Record<string, boolean>>;
}

export const useGuideSources = create<GuideSourcesState>()(() => ({
  gameId: null,
  chosen: null,
  ready: false,
  readLast: {},
  othersSay: {},
}));

const get = useGuideSources.getState;
const set = useGuideSources.setState;

/** Reads a setting; nothing when the store is not open or it cannot be read. */
async function setting(key: string): Promise<unknown> {
  try {
    return await progressStore().getSetting(key);
  } catch {
    return undefined;
  }
}

/** The page read last of these sources, read once in a session. */
const readLastAsked = new Set<string>();

/**
 * Where the source chosen for a game is kept: under its title's id where it
 * is shown under one title with other games, so the choice is the same
 * whichever source of the title is shown; else under its own id.
 */
function chosenKey(gameId: string): string {
  return SETTINGS.guidesSource(titleOf(gameId)?.id ?? gameId);
}

/** Reads what is kept of a game's Guides: the source shown last. Once per game. */
export async function loadGuideSourcePrefs(gameId: string): Promise<void> {
  if (get().gameId === gameId) return;
  set({ gameId, chosen: null, ready: false, othersSay: {} });
  // The title the game is under says where its choice is kept.
  if (useGameGroups.getState().status === 'idle') await loadGameGroups().catch(() => undefined);
  if (get().gameId !== gameId) return;
  const key = chosenKey(gameId);
  let value = await setting(key);
  // Kept by game before it was kept by title: read there once more.
  if (typeof value !== 'string' && key !== SETTINGS.guidesSource(gameId)) {
    value = await setting(SETTINGS.guidesSource(gameId));
  }
  if (get().gameId !== gameId) return;
  // One chosen while it was read is newer.
  if (get().chosen === null && typeof value === 'string') set({ chosen: value });
  set({ ready: true });
}

/** Reads the page read last in each of these guides, once each in a session. */
export async function loadReadLast(sourceIds: readonly string[]): Promise<void> {
  const asked = sourceIds.filter((id) => !readLastAsked.has(id));
  if (asked.length === 0) return;
  for (const id of asked) readLastAsked.add(id);
  const values = await Promise.all(asked.map((id) => setting(SETTINGS.guideReadLast(id))));
  const found: Record<string, string> = {};
  asked.forEach((id, i) => {
    const value = values[i];
    // One read since is newer.
    if (typeof value === 'string' && get().readLast[id] === undefined) found[id] = value;
  });
  if (Object.keys(found).length > 0) set({ readLast: { ...get().readLast, ...found } });
}

/**
 * Shows a source in a game's Guides, and keeps that for the next time. For
 * a game whose kept choice was not read yet, this one is the newer, so
 * there is nothing left to read.
 */
export function chooseGuideSource(gameId: string, sourceId: string): void {
  const state = get();
  if (state.gameId === gameId && state.chosen === sourceId) return;
  set(
    state.gameId === gameId
      ? { chosen: sourceId }
      : { gameId, chosen: sourceId, ready: true, othersSay: {} },
  );
  saveSetting(chosenKey(gameId), sourceId);
}

/**
 * The source of a game's Guides to read when the place shown says none:
 * the one chosen last (remembered for the game's title), else the one the
 * page read last is of (`lastPageId`), else one a page of was read, else
 * the first.
 */
export function sourceToRead(
  game: LoadedGame,
  state: GuideSourcesState = get(),
  lastPageId?: string | null,
): GuideSource | undefined {
  const { list, byGame } = sourcesFor(game);
  const gameId = game.pack.manifest.gameId;
  const chosen = state.gameId === gameId && state.chosen ? byGame.get(state.chosen) : undefined;
  if (chosen) return chosen;
  const lately =
    lastPageId && guidesOf(game).contents.guide(lastPageId)
      ? sourceOfEntry(game, lastPageId)
      : undefined;
  if (lately) return lately;
  return list.find((source) => state.readLast[source.gameId] !== undefined) ?? list[0];
}

/** The types a source of pages has, as the app says them. */
export type SourceType = 'Wiki' | 'Guide' | 'Video guide';

/**
 * A source's type: "Video guide" for a pack of videos, "Guide" for pages
 * read in order (see {@link isReadInOrder}), else "Wiki".
 */
export function sourceType(
  source: GuideSource,
  state: GuideSourcesState = get(),
  own = useOwnPages.getState(),
): SourceType {
  if (isVideoGuide(source.pack)) return 'Video guide';
  return isReadInOrder(source, state, own) ? 'Guide' : 'Wiki';
}

/** Keeps the page read last in a source: a guide continues at it, and a list of sources says it. */
export function noteReadInGuide(sourceId: string, guideId: string): void {
  if (get().readLast[sourceId] === guideId) return;
  readLastAsked.add(sourceId);
  set({ readLast: { ...get().readLast, [sourceId]: guideId } });
  saveSetting(SETTINGS.guideReadLast(sourceId), guideId);
}

/**
 * Whether a source is a guide, read in order: the person's say, kept with
 * the own pages of the game its pages are of, else its pack's.
 */
export function isReadInOrder(
  source: GuideSource,
  state: GuideSourcesState = get(),
  own = useOwnPages.getState(),
): boolean {
  const packSays = packSaysPagesInOrder(source.pack);
  if (source.own) return readInOrder(ownPagesOf(source.gameId, own), packSays);
  return state.othersSay[source.gameId] ?? packSays;
}

/**
 * Reads the say of each other game read with the game shown on reading its
 * pages in order, from that game's own pages file (kept as it is; only
 * read). A game whose file cannot be read says nothing.
 */
async function readOthersSay(gameId: string): Promise<void> {
  const others = useGuideLinks.getState().gameId === gameId ? useGuideLinks.getState().others : [];
  const says: Record<string, boolean> = {};
  await Promise.all(
    others.map(async (other) => {
      try {
        const text = await ownPagesBackend().read(other.gameId);
        if (text === null) return;
        const read = readOwnPagesFile(JSON.parse(text) as unknown);
        if (
          read.ok &&
          read.file.gameId === other.gameId &&
          read.file.own.pagesInOrder !== undefined
        ) {
          says[other.gameId] = read.file.own.pagesInOrder;
        }
      } catch {
        // Nothing said.
      }
    }),
  );
  if (get().gameId !== gameId) return;
  set({ othersSay: says });
}

// The other games read with the game shown change: their says are read again.
useGuideLinks.subscribe((state, before) => {
  if (state.others === before.others || !state.gameId) return;
  if (useAtlas.getState().game?.pack.manifest.gameId !== state.gameId) return;
  void loadGuideSourcePrefs(state.gameId).then(() => readOthersSay(state.gameId!));
});
