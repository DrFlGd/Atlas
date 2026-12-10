import { checklistTally, type ChecklistEntry } from '@atlas/core';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { GameCover } from '../components/GameCover';
import { GlyphBadge, UiIcon } from '../components/icons';
import { showMap } from '../state/actions';
import { openChecklist } from '../state/checklists';
import { numberFormat, useSummary } from '../state/derived';
import { loadGameCards, loadMapThumbs, mapThumbKey, useGameCards } from '../state/gameCards';
import { useGameName } from '../state/gameGroups';
import { guideSource } from '../state/guideSources';
import { libraryOffered } from '../state/libraryView';
import { useOwnLists } from '../state/ownLists';
import { useRecentGames } from '../state/recentGames';
import { useAtlas, type LoadedGame } from '../state/store';
import { readSource } from './gameSwitching';
import { SourceRows } from './GuideSwitcher';
import {
  closeGuideSwitcher,
  openGuideSwitcher,
  typeCounts,
  useGuideSwitcherOpen,
  useShownSourceRows,
} from './guideSwitcherState';
import { ofText, percentOf } from './listText';
import { everythingOf, listById } from './listViews';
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
 * the map shown last, the wiki or guide read last and the list opened last
 * (see `recentGames.ts`) are one press away.
 *
 * Its wikis and guides are the one list the app shows everywhere (see
 * `GuideSwitcher.tsx`): the chips at the top count them by type and lead
 * to the list, the button "Read" opens the one read last, and the arrow
 * beside it opens the list to choose another. The list stands above the
 * maps, which show two rows until "All maps" is pressed, so a game with
 * many maps does not push its guides out of sight.
 */

/** Lists and types shown at most; the rest is one press away. */
const LISTS_SHOWN = 5;
const TYPES_SHOWN = 6;
/** Rows of maps shown until "All maps" is pressed. */
const MAP_ROWS = 2;

/**
 * How many columns a grid lays its children in, kept up to date as it is
 * resized: for a list that shows whole rows only.
 */
function useGridColumns(): [React.RefObject<HTMLUListElement | null>, number] {
  const grid = useRef<HTMLUListElement>(null);
  const [columns, setColumns] = useState(3);
  useEffect(() => {
    const element = grid.current;
    if (!element) return;
    const measure = () => {
      const count = getComputedStyle(element).gridTemplateColumns.split(' ').filter(Boolean).length;
      if (count > 0) setColumns(count);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return [grid, columns];
}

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
  // The game's wikis and guides, as the list of them shows each (see `GuideSwitcher.tsx`).
  const sources = useShownSourceRows(game);
  const ownLists = useOwnLists((s) => s.lists);
  const gameId = game.entry.id;
  const maps = game.pack.data.maps;
  const [allMaps, setAllMaps] = useState(false);
  const [mapsGrid, mapColumns] = useGridColumns();
  const switcherFrom = useId();
  const mapsListId = useId();
  const switcherOpen = useGuideSwitcherOpen(switcherFrom);

  useEffect(() => {
    void loadGameCards(catalog);
  }, [catalog]);
  useEffect(() => {
    void loadMapThumbs(game);
  }, [game]);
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
  const lastList = recent?.list ? listById(game, recent.list.id) : undefined;
  // What it holds, each a way to its card: "Maps 3", "Wikis 2", "Guides 1", "Lists 6".
  const chips = [
    maps.length > 0
      ? { words: `Maps ${numberFormat.format(maps.length)}`, card: 'game-home-maps' }
      : null,
    ...typeCounts(sources).map((words) => ({ words, card: 'game-home-sources' })),
    lists.length > 0
      ? { words: `Lists ${numberFormat.format(lists.length)}`, card: 'game-home-lists' }
      : null,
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
  // The wiki or guide "Read" opens: the one remembered for the game, else one read, else the first.
  const toRead = sources.find((source) => source.current) ?? sources[0];
  const toReadNamed = toRead ? (guideSource(game, toRead.id)?.label.named ?? true) : false;
  const toCard = (id: string) => {
    const card = document.getElementById(id)?.closest<HTMLElement>('.game-home-card');
    if (!card) return;
    card.scrollIntoView({ block: 'start', behavior: 'auto' });
    card.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  };
  // Whole rows of maps, the map shown last among them.
  const mapsShown = (() => {
    const most = Math.max(1, mapColumns) * MAP_ROWS;
    if (allMaps || maps.length <= most) return maps;
    const first = maps.slice(0, most);
    if (lastMap && !first.includes(lastMap)) first[most - 1] = lastMap;
    return first;
  })();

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
                  <li key={chip.words}>
                    <button
                      type="button"
                      className="game-home-chip"
                      data-testid="game-home-chip"
                      data-card={chip.card}
                      title="Shows it below"
                      onClick={() => {
                        toCard(chip.card);
                      }}
                    >
                      {chip.words}
                    </button>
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
            {toRead ? (
              <div
                className={`game-home-read${lastMap ? '' : ' game-home-read-primary'}`}
                data-testid="game-home-read-group"
              >
                <button
                  type="button"
                  className={lastMap ? 'touch-button' : 'touch-button touch-button-primary'}
                  data-testid="game-home-read"
                  data-source={toRead.id}
                  title={
                    [
                      toRead.host ? `${toRead.name} · ${toRead.host}` : null,
                      toRead.lastRead
                        ? `Opens at the page you last read: ${toRead.lastRead.title}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join('. ') || undefined
                  }
                  onClick={() => {
                    readSource(toRead.id, toRead.lastRead?.id);
                  }}
                >
                  <UiIcon name={toRead.type === 'Video guide' ? 'video' : 'book'} size={18} />
                  <span className="game-home-action-text">
                    {toReadNamed ? `Read: ${toRead.name}` : `Read the ${toRead.type.toLowerCase()}`}
                  </span>
                </button>
                {sources.length > 1 ? (
                  <button
                    type="button"
                    className={
                      lastMap
                        ? 'touch-button game-home-read-more'
                        : 'touch-button touch-button-primary game-home-read-more'
                    }
                    aria-haspopup="dialog"
                    aria-expanded={switcherOpen}
                    aria-label={`Choose another wiki or guide for ${name}`}
                    title="Choose another wiki or guide"
                    data-testid="game-home-sources-open"
                    onClick={(event) => {
                      if (switcherOpen) closeGuideSwitcher();
                      else {
                        // Under the whole of the button, not its arrow alone.
                        openGuideSwitcher(event.currentTarget, {
                          from: switcherFrom,
                          resume: true,
                          anchor: event.currentTarget.closest('.game-home-read'),
                        });
                      }
                    }}
                  >
                    <UiIcon name="chevronDown" size={16} strokeWidth={2} />
                  </button>
                ) : null}
              </div>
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
            {sources.length > 0 ? (
              <section className="game-home-card" aria-labelledby="game-home-sources">
                <div className="game-home-card-head">
                  <UiIcon name="book" size={16} />
                  <h2 className="touch-group-title" id="game-home-sources">
                    Wikis and guides for {name}
                  </h2>
                </div>
                <div className="source-rows-inset">
                  <SourceRows
                    rows={sources}
                    testId="game-home-source"
                    go
                    onChoose={(source) => {
                      readSource(source.id, source.lastRead?.id);
                    }}
                  />
                </div>
              </section>
            ) : null}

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
                <ul
                  ref={mapsGrid}
                  className="touch-plain-list game-home-maps"
                  id={mapsListId}
                  data-all={allMaps || mapsShown.length === maps.length ? 'true' : 'false'}
                >
                  {mapsShown.map((map) => {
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
                {maps.length > mapsShown.length || allMaps ? (
                  <button
                    type="button"
                    className="touch-text-button game-home-all-maps"
                    aria-expanded={allMaps}
                    aria-controls={mapsListId}
                    data-testid="game-home-all-maps"
                    onClick={() => {
                      setAllMaps(!allMaps);
                    }}
                  >
                    <UiIcon
                      name={allMaps ? 'chevronUp' : 'chevronDown'}
                      size={16}
                      strokeWidth={2}
                    />
                    {allMaps ? 'Fewer maps' : `All ${numberFormat.format(maps.length)} maps`}
                  </button>
                ) : null}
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
