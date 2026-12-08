import { checklistTally, type ChecklistEntry } from '@atlas/core';
import { useEffect, useMemo } from 'react';
import { GameCover } from '../components/GameCover';
import { GlyphBadge, UiIcon } from '../components/icons';
import { showMap } from '../state/actions';
import { openChecklist } from '../state/checklists';
import { numberFormat, useSummary } from '../state/derived';
import { loadGameCards, loadMapThumbs, mapThumbKey, useGameCards } from '../state/gameCards';
import { useGameName } from '../state/gameGroups';
import { guidesOf } from '../state/guides';
import {
  chooseGuideSource,
  guideSourcesOf,
  isReadInOrder,
  loadReadLast,
  sourcePages,
  useGuideSources,
  type GuideSource,
} from '../state/guideSources';
import { useGuideLinks } from '../state/guideLinks';
import { libraryOffered } from '../state/libraryView';
import { useOwnLists } from '../state/ownLists';
import { useOwnPages } from '../state/ownPages';
import { useRecentGames } from '../state/recentGames';
import { useAtlas, type LoadedGame } from '../state/store';
import { ofText, percentOf } from './listText';
import { everythingOf, listById } from './listViews';
import { openPlace } from './reader';
import { showSection } from './state';
import { Meter, ProgressRing } from './widgets';
import '../styles/gameHome.css';

/**
 * A game's home page: its cover, its maps, its wikis and guides, its
 * lists and its progress on one screen, between the Library and the map.
 * Pressing a game in the Library opens it; so does the game's name at the
 * head of the switcher (see `GameSwitcher.tsx`). Everything on it opens
 * the section it belongs to.
 *
 * It shows what the game holds on this device and where the person was:
 * the map shown last, the page read last and the list opened last (see
 * `recentGames.ts`) are one press away.
 */

/** Lists and types shown at most; the rest is one press away. */
const LISTS_SHOWN = 5;
const TYPES_SHOWN = 6;

export function GameHome() {
  const game = useAtlas((s) => s.game);
  if (!game) return <NoGame />;
  return <Home game={game} />;
}

function NoGame() {
  const library = useAtlas(libraryOffered);
  return (
    <div className="touch-page game-home" data-testid="game-home">
      <div className="touch-scroll touch-page-body game-home-body" data-scroll-root>
        <p className="touch-note">No game is shown. Choose one in the Library.</p>
        <button
          type="button"
          className="touch-button"
          onClick={() => {
            showSection(library ? 'library' : 'games');
          }}
        >
          <UiIcon name="library" size={18} />
          Library
        </button>
      </div>
    </div>
  );
}

function Home({ game }: { game: LoadedGame }) {
  const library = useAtlas(libraryOffered);
  const catalog = useAtlas((s) => s.catalog);
  const mapId = useAtlas((s) => s.mapId);
  const found = useAtlas((s) => s.found);
  const profile = useAtlas((s) => s.profiles.find((p) => p.id === s.profileId)?.name);
  const summary = useSummary();
  const name = useGameName(game);
  const thumbs = useGameCards((s) => s.mapThumbs);
  const recent = useRecentGames((s) => s.games.find((seen) => seen.id === game.entry.id));
  // The pages of other games, and the person's own, change the sources.
  useGuideLinks((s) => s.others);
  const ownPages = useOwnPages();
  const sourcesState = useGuideSources();
  const ownLists = useOwnLists((s) => s.lists);
  const gameId = game.entry.id;
  const maps = game.pack.data.maps;
  const sources = guideSourcesOf(game);
  const sourceIds = sources.map((source) => source.gameId).join('\n');

  useEffect(() => {
    void loadGameCards(catalog);
  }, [catalog]);
  useEffect(() => {
    void loadMapThumbs(game);
  }, [game]);
  useEffect(() => {
    void loadReadLast(sourceIds === '' ? [] : sourceIds.split('\n'));
  }, [sourceIds]);

  const lists = useMemo(() => {
    const everything = everythingOf(game);
    const own = ownLists.flatMap((list) => listById(game, list.checklist.id) ?? []);
    const all: ChecklistEntry[] = [
      ...game.checklists.checklists,
      ...own.filter((entry) => !game.checklists.checklists.includes(entry)),
    ];
    // A game with no list of its own still has every location of its maps.
    return all.length === 0 && everything.items.length > 0 ? [everything] : all;
  }, [game, ownLists]);
  const listTallies = useMemo(
    () => lists.map((entry) => checklistTally(entry, (id) => found.has(id))),
    [lists, found],
  );
  const types = useMemo(() => {
    if (!summary) return [];
    return game.pack.data.categories
      .filter((category) => category.trackable)
      .map((category) => ({ category, tally: summary.category(category.id) }))
      .filter((row) => row.tally.total > 0)
      .sort((a, b) => b.tally.total - a.tally.total);
  }, [game, summary]);

  const tally = summary?.pack ?? { found: 0, total: 0 };
  const value = percentOf(tally.found, tally.total);
  const lastMap = maps.find((map) => map.id === (recent?.map?.id ?? mapId)) ?? maps[0];
  const contents = guidesOf(game).contents;
  const lastPage = recent?.page ? contents.guide(recent.page.id) : undefined;
  const lastList = recent?.list ? listById(game, recent.list.id) : undefined;
  const typeOf = (source: GuideSource) =>
    isReadInOrder(source, sourcesState, ownPages) ? 'Guide' : 'Wiki';
  const sourceName = (source: GuideSource) => (source.own ? name : source.title);
  const chips = [
    maps.length > 0 ? `Maps ${numberFormat.format(maps.length)}` : null,
    ...new Set(sources.map(typeOf)),
    lists.length > 0 ? `Lists ${numberFormat.format(lists.length)}` : null,
  ].filter((chip) => chip !== null);
  const manifest = game.pack.manifest;
  const site = manifest.schemaVersion === 2 ? manifest.source?.site : undefined;
  // Levels as the Library counts them: those of a map that has more than one.
  const levels = maps.reduce((sum, map) => {
    const count = game.pack.layersOf(map.id).length;
    return sum + (count > 1 ? count : 0);
  }, 0);

  const openMap = (id: string) => {
    showMap(id);
    showSection('map');
  };
  const openSource = (source: GuideSource, pageId?: string) => {
    chooseGuideSource(game.pack.manifest.gameId, source.gameId);
    showSection('guides');
    if (pageId && contents.guide(pageId)) openPlace({ kind: 'page', guideId: pageId });
    else openPlace({ kind: 'home', source: source.gameId });
  };
  const firstSource = sources[0];

  return (
    <div className="touch-page game-home" data-testid="game-home" data-game={gameId}>
      <nav className="game-home-path" aria-label="Where this is">
        <button
          type="button"
          className="touch-text-button"
          data-testid="game-home-library"
          onClick={() => {
            showSection(library ? 'library' : 'games');
          }}
        >
          <UiIcon name="back" size={16} />
          Library
        </button>
        <span aria-hidden="true">/</span>
        <span className="game-home-path-here" aria-current="page">
          {name}
        </span>
      </nav>
      <div className="touch-scroll touch-page-body game-home-body" data-scroll-root>
        <section className="game-home-hero" aria-label={name}>
          <GameCover id={gameId} title={name} className="game-home-cover" />
          <div className="game-home-about">
            <h1 className="game-home-title wrap-anywhere" data-testid="game-home-title">
              {name}
            </h1>
            {chips.length > 0 ? (
              <ul className="touch-plain-list game-home-chips" aria-label="What it holds">
                {chips.map((chip) => (
                  <li key={chip} className="game-home-chip">
                    {chip}
                  </li>
                ))}
              </ul>
            ) : null}
            {site ? <p className="game-home-from wrap-anywhere">Added from {site}</p> : null}
            {tally.total > 0 ? (
              <div className="game-home-progress">
                <span className="game-home-ring">
                  <ProgressRing value={value} size={84} stroke={4} />
                  <span className="game-home-percent" aria-hidden="true">
                    {value}%
                  </span>
                </span>
                <div>
                  <p
                    className="game-home-found"
                    data-testid="game-home-found"
                    data-found={tally.found}
                    data-total={tally.total}
                  >
                    {ofText(tally.found, tally.total)} found
                    <span className="visually-hidden">, {value} percent</span>
                  </p>
                  {profile ? <p className="game-home-profile">Profile: {profile}</p> : null}
                </div>
              </div>
            ) : null}
          </div>
          <div className="game-home-actions">
            {lastMap ? (
              <button
                type="button"
                className="touch-button touch-button-primary"
                data-testid="game-home-map"
                onClick={() => {
                  openMap(lastMap.id);
                }}
              >
                <UiIcon name="map" size={18} />
                <span className="game-home-action-text">
                  {recent?.map ? 'Carry on' : 'Open the map'}: {lastMap.name}
                </span>
              </button>
            ) : null}
            {firstSource ? (
              <button
                type="button"
                className={lastMap ? 'touch-button' : 'touch-button touch-button-primary'}
                data-testid="game-home-read"
                onClick={() => {
                  if (lastPage) {
                    showSection('guides');
                    openPlace({ kind: 'page', guideId: lastPage.id });
                  } else openSource(firstSource);
                }}
              >
                <UiIcon name="book" size={18} />
                <span className="game-home-action-text">
                  {lastPage
                    ? `Read on: ${lastPage.title}`
                    : `Read the ${typeOf(firstSource).toLowerCase()}`}
                </span>
              </button>
            ) : null}
            {lastList ? (
              <button
                type="button"
                className="touch-button"
                data-testid="game-home-list"
                onClick={() => {
                  openChecklist(lastList.checklist.id);
                  showSection('lists');
                }}
              >
                <UiIcon name="checklist" size={18} />
                <span className="game-home-action-text">
                  Open the list: {lastList.checklist.name}
                </span>
              </button>
            ) : null}
          </div>
        </section>

        <div className="game-home-columns">
          <div className="game-home-column">
            {maps.length > 0 ? (
              <section className="game-home-card" aria-labelledby="game-home-maps">
                <div className="game-home-card-head">
                  <UiIcon name="map" size={16} />
                  <h2 className="touch-group-title" id="game-home-maps">
                    Maps
                  </h2>
                  <span className="touch-figure" data-testid="game-home-maps-figure">
                    {maps.length === 1 ? '1 map' : `${numberFormat.format(maps.length)} maps`}
                    {levels > 0 ? `, ${numberFormat.format(levels)} levels` : ''}
                  </span>
                </div>
                <ul className="touch-plain-list game-home-maps">
                  {maps.map((map) => {
                    const mapTally = summary?.map(map.id);
                    const layers = game.pack.layersOf(map.id);
                    const thumb = thumbs[mapThumbKey(gameId, map.id)];
                    const last = map.id === lastMap?.id && maps.length > 1;
                    const facts = [
                      last ? 'Shown last' : null,
                      layers.length > 1 ? `${layers.length} levels` : null,
                    ].filter(Boolean);
                    return (
                      <li key={map.id}>
                        <button
                          type="button"
                          className="game-home-map"
                          aria-current={last ? 'true' : undefined}
                          data-testid="game-home-map-card"
                          data-map={map.id}
                          onClick={() => {
                            openMap(map.id);
                          }}
                        >
                          <span
                            className="game-home-map-picture"
                            aria-hidden="true"
                            data-picture={thumb ? 'yes' : 'no'}
                            style={thumb ? { backgroundImage: `url("${thumb}")` } : undefined}
                          >
                            {thumb ? null : <UiIcon name="map" size={28} strokeWidth={1.4} />}
                          </span>
                          <span className="game-home-map-name">{map.name}</span>
                          <span className="game-home-map-facts">{facts.join(', ') || ' '}</span>
                          {mapTally && mapTally.total > 0 ? (
                            <span className="game-home-bar">
                              <Meter found={mapTally.found} total={mapTally.total} />
                              <span className="touch-figure">
                                {numberFormat.format(mapTally.found)} /{' '}
                                {numberFormat.format(mapTally.total)}
                              </span>
                            </span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}

            {sources.length > 0 ? (
              <section className="game-home-card" aria-labelledby="game-home-sources">
                <div className="game-home-card-head">
                  <UiIcon name="book" size={16} />
                  <h2 className="touch-group-title" id="game-home-sources">
                    Wikis and guides
                  </h2>
                </div>
                <ul className="touch-plain-list game-home-rows">
                  {sources.map((source) => {
                    const pages = sourcePages(game, source);
                    const readId = sourcesState.readLast[source.gameId];
                    const read =
                      (readId ? pages.find((page) => page.id === readId) : undefined) ??
                      (lastPage && pages.some((page) => page.id === lastPage.id)
                        ? lastPage
                        : undefined);
                    const inOrder = typeOf(source) === 'Guide';
                    const at = read ? pages.findIndex((page) => page.id === read.id) + 1 : 0;
                    const words = [
                      `${numberFormat.format(pages.length)} ${pages.length === 1 ? 'page' : 'pages'}.`,
                      read
                        ? inOrder
                          ? `Part ${numberFormat.format(at)} of ${numberFormat.format(pages.length)}: ${read.title}`
                          : `You last read: ${read.title}`
                        : source.site
                          ? `From ${source.site}`
                          : null,
                    ].filter(Boolean);
                    return (
                      <li key={source.gameId}>
                        <button
                          type="button"
                          className="game-home-row"
                          data-testid="game-home-source"
                          data-source={source.gameId}
                          onClick={() => {
                            openSource(source, read?.id);
                          }}
                        >
                          <span className="game-home-row-icon" aria-hidden="true">
                            <UiIcon name="book" size={18} />
                          </span>
                          <span className="game-home-row-words">
                            <span className="game-home-row-name">
                              {sourceName(source)}
                              <span className="game-switcher-tag">{typeOf(source)}</span>
                            </span>
                            <span className="game-home-row-note">{words.join(' ')}</span>
                          </span>
                          <span className="game-home-row-go">{read ? 'Carry on' : 'Read'}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
          </div>

          <div className="game-home-column">
            {lists.length > 0 ? (
              <section className="game-home-card" aria-labelledby="game-home-lists">
                <div className="game-home-card-head">
                  <UiIcon name="checklist" size={16} />
                  <h2 className="touch-group-title" id="game-home-lists">
                    Lists
                  </h2>
                  <button
                    type="button"
                    className="touch-text-button game-home-more"
                    data-testid="game-home-all-lists"
                    onClick={() => {
                      useAtlas.setState({ checklistPages: [] });
                      showSection('lists');
                    }}
                  >
                    {lists.length === 1
                      ? 'Lists'
                      : `All ${numberFormat.format(lists.length)} lists`}
                  </button>
                </div>
                <ul className="touch-plain-list game-home-rows">
                  {lists.slice(0, LISTS_SHOWN).map((entry, n) => {
                    const listTally = listTallies[n]!;
                    return (
                      <li key={entry.checklist.id}>
                        <button
                          type="button"
                          className="game-home-row"
                          data-testid="game-home-list-row"
                          onClick={() => {
                            openChecklist(entry.checklist.id);
                            showSection('lists');
                          }}
                        >
                          <span className="game-home-row-icon" aria-hidden="true">
                            <UiIcon name="checklist" size={18} />
                          </span>
                          <span className="game-home-row-words">
                            <span className="game-home-row-name">{entry.checklist.name}</span>
                            <span className="game-home-bar">
                              <Meter found={listTally.done} total={listTally.total} />
                              <span className="touch-figure">
                                {ofText(listTally.done, listTally.total)}
                              </span>
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}

            {types.length > 0 ? (
              <section className="game-home-card" aria-labelledby="game-home-types">
                <div className="game-home-card-head">
                  <UiIcon name="bars" size={16} />
                  <h2 className="touch-group-title" id="game-home-types">
                    Progress by type
                  </h2>
                  <button
                    type="button"
                    className="touch-text-button game-home-more"
                    data-testid="game-home-all-progress"
                    onClick={() => {
                      showSection('progress');
                    }}
                  >
                    All progress
                  </button>
                </div>
                <ul className="touch-plain-list game-home-types">
                  {types.slice(0, TYPES_SHOWN).map(({ category, tally: typeTally }) => (
                    <li key={category.id} className="game-home-type">
                      <GlyphBadge
                        icon={category.icon}
                        color={category.color}
                        typeId={category.id}
                        size={24}
                      />
                      <span className="game-home-type-name">{category.name}</span>
                      <Meter found={typeTally.found} total={typeTally.total} />
                      <span className="touch-figure">
                        {numberFormat.format(typeTally.found)} /{' '}
                        {numberFormat.format(typeTally.total)}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
