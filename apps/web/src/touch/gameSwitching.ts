import type { GameGroup } from '@atlas/schema';
import { useEffect } from 'react';
import { switchGame } from '../state/actions';
import { loadGameCards } from '../state/gameCards';
import {
  loadSourceFacts,
  presentMembers,
  sourceToOpenNow,
  titleOf,
  useGameGroups,
} from '../state/gameGroups';
import { loadGuideLinks } from '../state/guideLinks';
import { guidesOf, hasGuidePages, hasListsSection, hasMap } from '../state/guides';
import {
  chooseGuideSource,
  guideSourcesOf,
  isReadInOrder,
  sourcePages,
} from '../state/guideSources';
import { useOwnLists } from '../state/ownLists';
import {
  loadRecentGames,
  noteGameShown,
  noteListOpened,
  noteMapShown,
  notePageRead,
  useRecentGames,
} from '../state/recentGames';
import { notePageReadRecently } from '../state/pageMarks';
import { useAtlas, type LoadedGame } from '../state/store';
import { listById, useLists } from './listViews';
import { currentPlace, openPlace, useReader } from './reader';
import { setGamePanelOpen, showSection, useTouch } from './state';

/**
 * Going from one game to another without losing the place: what is
 * remembered of the games shown lately (see `recentGames.ts`), and where
 * another game opens. The switcher of games (`GameSwitcher.tsx`), the
 * Library's covers (`library/LibraryCovers.tsx`) and a game's home page
 * (`GameHome.tsx`) use it.
 */

// ---------------------------------------------------------------------------
// Remembering where the person was

/** What the game shown holds, as the switcher and the Library say it. */
function shownFacts(game: LoadedGame, found: ReadonlyMap<string, unknown>) {
  const sources = guideSourcesOf(game);
  const own = sources.find((source) => source.own);
  const tally = game.counter.summarize(found.keys()).pack;
  return {
    id: game.entry.id,
    title: game.pack.manifest.title,
    maps: game.pack.data.maps.length,
    pages: own ? sourcePages(game, own).length : 0,
    inOrder: own ? isReadInOrder(own) : false,
    lists: game.checklists.checklists.length + useOwnLists.getState().lists.length,
    found: tally.found,
    total: tally.total,
  };
}

/**
 * Follows the game shown, its map, the page read and the list opened, and
 * keeps them with the games shown lately (see `recentGames.ts`). Used
 * once, by the layout.
 */
export function useFollowRecentGames(): void {
  useEffect(() => {
    void loadRecentGames();
    const note = (touch: boolean) => {
      const { game, found, mapId } = useAtlas.getState();
      if (!game) return;
      // Its cover, for the chip.
      if (touch) void loadGameCards([game.entry]);
      noteGameShown(shownFacts(game, found), touch);
      const map = mapId ? game.pack.maps.get(mapId) : undefined;
      if (map) noteMapShown(game.entry.id, { id: map.id, name: map.name });
    };
    note(true);
    const stopAtlas = useAtlas.subscribe((state, before) => {
      if (state.game?.entry.id !== before.game?.entry.id) note(true);
      else if (
        state.game !== before.game ||
        state.found !== before.found ||
        state.mapId !== before.mapId
      ) {
        note(false);
      }
    });
    const stopReader = useReader.subscribe((state, before) => {
      const place = currentPlace(state);
      const game = useAtlas.getState().game;
      if (!game || place.kind !== 'page' || place === currentPlace(before)) return;
      const guide = guidesOf(game).contents.guide(place.guideId);
      if (guide) {
        notePageRead(game.entry.id, { id: guide.id, title: guide.title });
        notePageReadRecently(game.pack.manifest.gameId, guide.id);
      }
    });
    const stopLists = useLists.subscribe((state, before) => {
      const game = useAtlas.getState().game;
      if (!game || !state.lastListId || state.lastListId === before.lastListId) return;
      const list = listById(game, state.lastListId);
      if (list) {
        noteListOpened(game.entry.id, { id: list.checklist.id, title: list.checklist.name });
      }
    });
    return () => {
      stopAtlas();
      stopReader();
      stopLists();
    };
  }, []);
}

// ---------------------------------------------------------------------------
// Going to another game

/**
 * Shows another game, and stays in the section the person is in where
 * that game has one: its map from a map, the page read last there from
 * Guides, its lists from Lists, its home page from the Library or a home
 * page. A game without that section opens where it has something to show.
 */
export async function goToGame(id: string): Promise<void> {
  const from = useTouch.getState().section;
  setGamePanelOpen(false);
  if (useAtlas.getState().game?.entry.id === id) {
    if (from === 'library' || from === 'games' || from === 'settings') showSection('game');
    return;
  }
  const page = useRecentGames.getState().games.find((game) => game.id === id)?.page;
  await switchGame(id);
  const game = useAtlas.getState().game;
  if (game?.entry.id !== id) return;
  if (from === 'guides' && hasGuidePages(game)) {
    showSection('guides');
    if (page && guidesOf(game).contents.guide(page.id)) {
      openPlace({ kind: 'page', guideId: page.id });
    }
  } else if (from === 'lists' && hasListsSection(game)) showSection('lists');
  else if (from === 'progress' && hasMap(game)) showSection('progress');
  else if (from === 'map' || from === 'guides' || from === 'lists' || from === 'progress') {
    showSection(hasMap(game) ? 'map' : 'guides');
  } else showSection('game');
}

// ---------------------------------------------------------------------------
// Reading a wiki or guide of a game

/**
 * Reads a wiki or guide of the game shown in Guides: at `pageId` where it
 * is a page of the game's Guides, else at the source's landing page. The
 * choice is remembered for the game; the map shown stays as it is.
 */
export function readSource(sourceId: string, pageId?: string | null): void {
  const game = useAtlas.getState().game;
  if (!game) return;
  chooseGuideSource(game.pack.manifest.gameId, sourceId);
  showSection('guides');
  if (pageId && guidesOf(game).contents.guide(pageId)) {
    openPlace({ kind: 'page', guideId: pageId });
  } else openPlace({ kind: 'home', source: sourceId });
}

/**
 * The source of a title to show so that one of its wikis or guides is read
 * with a map: the source shown when it is of the title and has a map, else
 * the source with a map the title opens (the one last used). Null when no
 * source of the title here has a map.
 */
function mapSourceOf(group: GameGroup): string | null {
  const { facts } = useGameGroups.getState();
  const withMap = (id: string | null | undefined): id is string =>
    typeof id === 'string' && (facts[id]?.maps.length ?? 0) > 0;
  const shown = useAtlas.getState().game?.entry.id;
  if (withMap(shown) && group.members.some((member) => member.gameId === shown)) return shown;
  const opened = sourceToOpenNow(group);
  return withMap(opened) ? opened : null;
}

/**
 * Reads a wiki or guide of a title, without turning the game into that
 * wiki: the title's map source stays shown (or is shown: the one last
 * used), with Guides on the wiki or guide chosen, so the map, the lists
 * and what a page offers for the map stay where they are. A title with no
 * map shows the wiki or guide itself.
 */
export async function readTitleSource(
  group: GameGroup,
  sourceId: string,
  pageId?: string | null,
): Promise<void> {
  setGamePanelOpen(false);
  await loadSourceFacts(presentMembers(group));
  const hostId = mapSourceOf(group) ?? sourceId;
  if (useAtlas.getState().game?.entry.id !== hostId) await switchGame(hostId);
  const game = useAtlas.getState().game;
  if (game?.entry.id !== hostId) return;
  // The pages of the title's other sources are read with the game's links.
  if (hostId !== sourceId) await loadGuideLinks(game).catch(() => undefined);
  if (useAtlas.getState().game !== game) return;
  readSource(sourceId, pageId);
}

/**
 * Shows a game from a list of games. A wiki or guide with no map that is
 * under one title with a map source is read with that source (see
 * {@link readTitleSource}); any other game is shown as itself. Returns
 * whether it was read with its title's map.
 */
export async function showInTitle(gameId: string, pageId?: string | null): Promise<boolean> {
  const group = titleOf(gameId);
  if (group) {
    await loadSourceFacts(presentMembers(group));
    const own = useGameGroups.getState().facts[gameId];
    if (own?.maps.length === 0 && mapSourceOf(group) !== null) {
      await readTitleSource(group, gameId, pageId);
      return true;
    }
  }
  if (useAtlas.getState().game?.entry.id !== gameId) await switchGame(gameId);
  return false;
}

/** Opens a game's home page (see `GameHome.tsx`), showing the game first when another is shown. */
export function openHome(id: string): void {
  void (async () => {
    await goToGame(id);
    if (useAtlas.getState().game?.entry.id === id) showSection('game');
  })();
}

/** Reads the covers of the games listed, and the games shown lately: for the Library. */
export function useLibraryCovers(): void {
  const catalog = useAtlas((s) => s.catalog);
  useEffect(() => {
    void loadRecentGames();
    void loadGameCards(catalog);
  }, [catalog]);
}
