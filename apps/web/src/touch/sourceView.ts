import type { GuideEntry } from '@atlas/schema';
import { useEffect } from 'react';
import { useGameName, useTitleOf } from '../state/gameGroups';
import { useGuideLinks } from '../state/guideLinks';
import {
  chooseGuideSource,
  guideSource,
  guideSourcesOf,
  isReadInOrder,
  isSourceHome,
  loadGuideSourcePrefs,
  loadReadLast,
  neighbours,
  noteReadInGuide,
  readingOrder,
  sourceOfEntry,
  sourceToRead,
  sourceType,
  useGuideSources,
  type GuideSource,
  type SourceType,
} from '../state/guideSources';
import { useOwnPages } from '../state/ownPages';
import { useRecentGames } from '../state/recentGames';
import type { LoadedGame } from '../state/store';
import { currentPlace, stampSource, useReader, type ReaderPlace } from './reader';

/**
 * What Guides shows of the sources of a game's pages (see
 * `state/guideSources.ts`, and `GuideSources.tsx` for the switcher): the
 * source shown, its name, whether it is a guide, and the place shown
 * followed, so the source of a page opened by a link or a search is the
 * one chosen from then on.
 */

/** What Guides shows of its sources now. */
export interface SourceView {
  sources: readonly GuideSource[];
  /** The source shown: the one of the place shown, else the one chosen; none without pages. */
  shown: GuideSource | undefined;
  /** The name of the source shown, as the landing page and the way above a page name it. */
  name: string;
  /** Each source's name, by its game id: its site's name (see `sourceLabels` in core). */
  names: ReadonlyMap<string, string>;
  /** Whether the source shown is a guide, read in order. */
  inOrder: boolean;
  /** The type of the source shown; "Wiki" with none. */
  type: SourceType;
}

/** The source a place is of, where it says. */
function sourceOfPlace(game: LoadedGame, place: ReaderPlace): GuideSource | undefined {
  switch (place.kind) {
    case 'page':
      return sourceOfEntry(game, place.guideId);
    case 'contents':
      return place.sectionId
        ? sourceOfEntry(game, place.sectionId)
        : guideSource(game, place.source ?? null);
    case 'home':
    case 'all':
      return guideSource(game, place.source ?? null);
    default:
      return undefined;
  }
}

/** What Guides shows of its sources, kept up to date. */
export function useSourceView(game: LoadedGame): SourceView {
  const gameId = game.pack.manifest.gameId;
  // The pages of other games, and the person's own, change the sources.
  useGuideLinks((s) => s.others);
  const own = useOwnPages();
  const state = useGuideSources();
  const place = useReader(currentPlace);
  const gameName = useGameName(game);
  const titled = useTitleOf(gameId) !== undefined;
  const lastPage = useRecentGames((s) => s.games.find((seen) => seen.id === game.entry.id)?.page);
  const sources = guideSourcesOf(game);
  const shown = sourceOfPlace(game, place) ?? sourceToRead(game, state, lastPage?.id);
  const names = new Map(sources.map((source) => [source.gameId, source.label.name]));
  // A game with one source of its own goes by its own name; among several, each by its site's.
  const alone = sources.length < 2 && !titled;
  return {
    sources,
    shown,
    name: shown && !alone ? shown.label.name : gameName,
    names,
    inOrder: shown ? isReadInOrder(shown, state, own) : false,
    type: shown ? sourceType(shown, state, own) : 'Wiki',
  };
}

/** Which wiki or guide each page of a game is of, for a list of pages of several. */
export interface PageSources {
  /** Whether the game has two wikis or guides or more: only then does a list name them. */
  several: boolean;
  /** The wiki or guide Guides shows, or would open: its pages are listed first. */
  chosen: GuideSource | undefined;
  /** The wiki or guide a page is of. */
  of: (guideId: string) => GuideSource | undefined;
  /** Pages in the order a list shows them: those of the one chosen first, the rest as they were. */
  chosenFirst: <T>(pages: readonly T[], guideId: (page: T) => string) => T[];
}

/**
 * Which wiki or guide each page of a game is of, kept up to date: for the
 * lists of pages outside Guides (a location's card, "Link pages to the
 * map"), which name the source of each page and list the pages of the
 * wiki or guide chosen first.
 */
export function usePageSources(game: LoadedGame): PageSources {
  useGuideLinks((s) => s.others);
  useOwnPages();
  const state = useGuideSources();
  const lastPage = useRecentGames((s) => s.games.find((seen) => seen.id === game.entry.id)?.page);
  const sources = guideSourcesOf(game);
  const chosen = sourceToRead(game, state, lastPage?.id);
  const of = (guideId: string) => sourceOfEntry(game, guideId);
  return {
    several: sources.length > 1,
    chosen,
    of,
    chosenFirst: (pages, guideId) => {
      if (sources.length < 2 || !chosen) return [...pages];
      const first = pages.filter((page) => of(guideId(page)) === chosen);
      return [...first, ...pages.filter((page) => !first.includes(page))];
    },
  };
}

/**
 * Follows the place shown: its source is the one chosen from now on, and
 * kept for the next time; a page of a guide is kept as the one read last.
 * Used once, by Guides.
 */
export function useFollowSource(game: LoadedGame, view: SourceView): void {
  const gameId = game.pack.manifest.gameId;
  const place = useReader(currentPlace);
  const ready = useGuideSources((s) => s.gameId === gameId && s.ready);
  const chosen = useGuideSources((s) => (s.gameId === gameId ? s.chosen : null));
  const { shown, inOrder, sources } = view;
  const placeSource = sourceOfPlace(game, place);
  useEffect(() => {
    void loadGuideSourcePrefs(gameId);
  }, [gameId]);
  // The page read last in each source: a guide continues at it, and the list of sources says it.
  const sourceKey = sources.map((source) => source.gameId).join('\n');
  useEffect(() => {
    if (sourceKey) void loadReadLast(sourceKey.split('\n'));
  }, [sourceKey]);
  // The source kept is known, and here (its pages may still be read).
  const settled = ready && (chosen === null || sources.some((source) => source.gameId === chosen));
  useEffect(() => {
    // The landing page shown first is of the source shown, for Back to return to it.
    if (settled && shown) stampSource(shown.gameId);
  }, [settled, shown, place]);
  useEffect(() => {
    if (placeSource && placeSource.gameId !== chosen) chooseGuideSource(gameId, placeSource.gameId);
  }, [placeSource, chosen, gameId]);
  // Only a page of the guide's order is read in it: a page outside its menu has no place there.
  // Any page of a wiki is read in it.
  const readId =
    place.kind === 'page' &&
    shown &&
    placeSource === shown &&
    !isSourceHome(game, place.guideId) &&
    (!inOrder || readingOrder(game, shown).some((page) => page.id === place.guideId))
      ? place.guideId
      : null;
  useEffect(() => {
    if (readId && shown) noteReadInGuide(shown.gameId, readId);
  }, [readId, shown]);
}

/**
 * The pages before and after a page in the order of the guide shown (with
 * none, `guideId` null: the landing page made from the contents, before
 * the first page); null for a wiki. A page outside the guide's menu is in
 * no order: it has neither.
 */
export function sequenceOf(
  game: LoadedGame,
  view: SourceView,
  guideId: string | null,
): { previous: GuideEntry | null; next: GuideEntry | null } | null {
  const { shown, inOrder } = view;
  if (!shown || !inOrder) return null;
  if (guideId === null) return { previous: null, next: readingOrder(game, shown)[0] ?? null };
  return neighbours(game, shown, guideId);
}
