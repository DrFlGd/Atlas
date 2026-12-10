import type { PackEntry } from '@atlas/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { GameCover } from '../components/GameCover';
import { UiIcon } from '../components/icons';
import { showMap, switchGame } from '../state/actions';
import { openChecklist } from '../state/checklists';
import { numberFormat, useSummary } from '../state/derived';
import { cardWords, loadGameCards, useGameCards } from '../state/gameCards';
import {
  presentMembers,
  showSource,
  sourceToOpenNow,
  useGameName,
  useSourceFacts,
  useSourceLabels,
  useTitleOf,
  useTitleRows,
} from '../state/gameGroups';
import { nameFold } from '../state/gameTags';
import { libraryOffered } from '../state/libraryView';
import { useOwnLists } from '../state/ownLists';
import { useRecentGames } from '../state/recentGames';
import { useAtlas, type LoadedGame } from '../state/store';
import { goToGame, readSource } from './gameSwitching';
import { SourceRows, SourceTypeTag } from './GuideSwitcher';
import { useShownSourceRows } from './guideSwitcherState';
import type { SourceType } from '../state/guideSources';
import { setGamePanelOpen, showSection, useKeyHints, useTouch } from './state';
import '../styles/switcher.css';

/**
 * Switching game, map, wiki or guide from where the person is, without
 * going back to the Library.
 *
 * - The chip at the top of the map and of Guides has two parts. The first
 *   is the game, and opens the switcher; the second is the map shown (it
 *   opens the maps and levels, see `TouchShell.tsx`) or, in Guides, the
 *   wiki or guide shown (it opens the game's sources, see
 *   `GuideSources.tsx`), where there is more than one to choose from.
 * - The switcher is one panel: the game's maps, its wikis and guides, its
 *   lists, and the other games shown lately, with a field that finds any
 *   of them, and any other game or map of the Library, by its name. A
 *   wide window opens it under the chip; a phone as a sheet from the foot.
 *   Ctrl K (Cmd K) opens it from anywhere.
 * - A game shown under one title with others (see `state/gameGroups.ts`)
 *   is one game here: the maps of each of its map sources are listed
 *   under that source's name, its wikis and guides are the one list of
 *   them (see `GuideSwitcher.tsx`), and its sources are never listed as
 *   "other games". Every other title counts as one game.
 * - Choosing another game keeps the section where that game has one: from
 *   a map to its map, from Guides to the page read last there.
 *
 * It reads the games' own files on this device only (see `gameCards.ts`).
 * Going to another game, and what is remembered of each, is in
 * `gameSwitching.ts`.
 */

// ---------------------------------------------------------------------------
// The chip's first part

/** The game shown, as the first part of the chip: it opens the switcher under itself. */
export function GameChip({ className = '' }: { className?: string }) {
  const game = useAtlas((s) => s.game);
  const open = useTouch((s) => s.gamePanel);
  const hints = useKeyHints();
  const name = useGameName(game ?? NO_GAME);
  if (!game) return null;
  return (
    <button
      type="button"
      className={`game-chip ${className}`.trim()}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={`Game: ${name}. Switch game, map, wiki or guide`}
      title={hints ? 'Switch game, map, wiki or guide (Ctrl K)' : undefined}
      aria-keyshortcuts={hints ? 'Control+K' : undefined}
      data-testid="game-chip"
      onClick={(event) => {
        if (open) {
          setGamePanelOpen(false);
          return;
        }
        const box = event.currentTarget.closest('.game-duo') ?? event.currentTarget;
        const rect = box.getBoundingClientRect();
        setGamePanelOpen(true, { left: rect.left, top: rect.bottom + 8 });
      }}
    >
      <GameCover id={game.entry.id} title={name} className="game-chip-cover" />
      <span className="game-chip-name">{name}</span>
      <UiIcon name="chevronDown" size={14} strokeWidth={2} />
    </button>
  );
}

const NO_GAME = { pack: { manifest: { gameId: '', title: '' } } };

// ---------------------------------------------------------------------------
// The switcher

type Found =
  | { kind: 'game'; key: string; entry: PackEntry; title: string; words: string }
  | { kind: 'map'; key: string; gameId: string; mapId: string; name: string; of: string }
  | {
      kind: 'source';
      key: string;
      sourceId: string;
      name: string;
      host: string | null;
      type: SourceType;
    }
  | { kind: 'list'; key: string; listId: string; name: string };

/** What the field finds at most. */
const MOST_FOUND = 30;
/** Other games shown under "Other games, lately shown". */
const OTHER_GAMES = 4;

/** The switcher of games, where it is open (see the top of this file). */
export function GameSwitcher({ wide }: { wide: boolean }) {
  const open = useTouch((s) => s.gamePanel);
  const game = useAtlas((s) => s.game);
  useCtrlK();
  if (!open || !game) return null;
  return <Panel game={game} wide={wide} />;
}

/** Ctrl K, or Cmd K: the switcher, from anywhere but a dialog. */
function useCtrlK(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey)) return;
      if (event.altKey || event.shiftKey || event.defaultPrevented) return;
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      setGamePanelOpen(!useTouch.getState().gamePanel);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);
}

function Panel({ game, wide }: { game: LoadedGame; wide: boolean }) {
  const at = useTouch((s) => s.gamePanelAt);
  const section = useTouch((s) => s.section);
  const catalog = useAtlas((s) => s.catalog);
  const mapId = useAtlas((s) => s.mapId);
  const library = useAtlas(libraryOffered);
  const summary = useSummary();
  const name = useGameName(game);
  const cards = useGameCards((s) => s.byId);
  const recent = useRecentGames((s) => s.games);
  // The game's wikis and guides, as the list of them shows each (see `GuideSwitcher.tsx`).
  const sources = useShownSourceRows(game);
  // The title the game is shown under: its other sources are this game too.
  const group = useTitleOf(game.entry.id);
  const facts = useSourceFacts(group);
  const labels = useSourceLabels(group);
  const titles = useTitleRows();
  const ownLists = useOwnLists((s) => s.lists);
  const hints = useKeyHints();
  const [query, setQuery] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLElement>(null);
  const gameId = game.entry.id;

  useEffect(() => {
    void loadGameCards(catalog);
  }, [catalog]);
  // A mouse and keyboard type at once; a finger first sees the lists.
  useEffect(() => {
    if (wide) field.current?.focus();
  }, [wide]);

  const close = () => {
    setGamePanelOpen(false);
  };
  const maps = game.pack.data.maps;
  // The other sources of the game's title that have maps: their maps are listed under their names.
  const mapSources = useMemo(
    () =>
      group
        ? presentMembers(group, catalog).flatMap((entry) => {
            const known = entry.id === gameId ? undefined : facts[entry.id];
            return known && known.maps.length > 0
              ? [
                  {
                    id: entry.id,
                    name: labels.get(entry.id)?.name ?? entry.title,
                    maps: known.maps,
                  },
                ]
              : [];
          })
        : [],
    // The labels are worked out from the facts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [group, catalog, facts, gameId],
  );
  // Every other game of the Library, a title as one game: the source it opens stands for it.
  const games = useMemo(
    () =>
      titles.flatMap((row) => {
        if (row.kind === 'game') {
          return row.entry.id === gameId
            ? []
            : [{ entry: row.entry, title: row.entry.title, ids: [row.entry.id] }];
        }
        const ids = row.entries.map((entry) => entry.id);
        if (ids.includes(gameId)) return [];
        const opened = sourceToOpenNow(row.group);
        const entry = row.entries.find((e) => e.id === opened) ?? row.entries[0]!;
        return [{ entry, title: row.group.title, ids }];
      }),
    [titles, gameId],
  );
  const lists = [
    ...game.checklists.checklists.map((entry) => entry.checklist),
    ...ownLists.map((list) => list.checklist),
  ];
  const others = useMemo(() => {
    // The games shown lately, each title once, by whichever of its sources was shown.
    const lately: typeof games = [];
    for (const seen of recent) {
      const other = games.find((candidate) => candidate.ids.includes(seen.id));
      if (other && !lately.includes(other)) lately.push(other);
    }
    // Before any other game was shown: the first of the Library.
    const rest = games.filter((other) => !lately.includes(other));
    return { entries: [...lately, ...rest].slice(0, OTHER_GAMES), lately: lately.length > 0 };
  }, [games, recent]);

  const typed = nameFold(query.trim());
  const found = useMemo<Found[]>(() => {
    if (typed === '') return [];
    const fits = (words: string) => nameFold(words).includes(typed);
    const results: Found[] = [];
    for (const map of maps) {
      if (fits(map.name)) {
        results.push({
          kind: 'map',
          key: `map ${map.id}`,
          gameId,
          mapId: map.id,
          name: map.name,
          of: name,
        });
      }
    }
    for (const source of mapSources) {
      for (const map of source.maps) {
        if (fits(map.name)) {
          results.push({
            kind: 'map',
            key: `map ${source.id} ${map.id}`,
            gameId: source.id,
            mapId: map.id,
            name: map.name,
            of: `${name}, ${source.name}`,
          });
        }
      }
    }
    for (const source of sources) {
      if (fits(source.name) || (source.host !== null && fits(source.host))) {
        results.push({
          kind: 'source',
          key: `source ${source.id}`,
          sourceId: source.id,
          name: source.name,
          host: source.host,
          type: source.type,
        });
      }
    }
    for (const list of lists) {
      if (fits(list.name)) {
        results.push({ kind: 'list', key: `list ${list.id}`, listId: list.id, name: list.name });
      }
    }
    for (const other of games) {
      if (fits(other.title)) {
        results.push({
          kind: 'game',
          key: `game ${other.entry.id}`,
          entry: other.entry,
          title: other.title,
          words: gameWords(other.ids, cards),
        });
      }
    }
    for (const other of games) {
      for (const id of other.ids) {
        for (const map of cards[id]?.maps ?? []) {
          if (fits(map.name)) {
            results.push({
              kind: 'map',
              key: `map ${id} ${map.id}`,
              gameId: id,
              mapId: map.id,
              name: map.name,
              of: other.title,
            });
          }
        }
      }
    }
    return results.slice(0, MOST_FOUND);
    // The lists are worked out from the game and the person's own lists.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed, game, games, mapSources, sources, cards, name, ownLists]);

  const choose = (result: Found) => {
    switch (result.kind) {
      case 'game':
        void goToGame(result.entry.id);
        return;
      case 'map':
        close();
        void (async () => {
          if (result.gameId !== gameId) await switchGame(result.gameId);
          if (useAtlas.getState().game?.entry.id !== result.gameId) return;
          showMap(result.mapId);
          showSection('map');
        })();
        return;
      case 'source':
        close();
        readSource(result.sourceId);
        return;
      case 'list':
        close();
        openChecklist(result.listId);
        showSection('lists');
    }
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...(root.current?.querySelectorAll<HTMLElement>('[data-switcher-row]') ?? [])];
    if (rows.length === 0) return;
    event.preventDefault();
    const index = rows.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'ArrowUp' && index <= 0) field.current?.focus();
    else
      rows[event.key === 'ArrowDown' ? Math.min(index + 1, rows.length - 1) : index - 1]?.focus();
  };

  const mapCount = maps.length + mapSources.reduce((sum, source) => sum + source.maps.length, 0);
  const holds = [
    mapCount > 0 ? `${mapCount} ${mapCount === 1 ? 'map' : 'maps'}` : null,
    ...countWords(sources.map((source) => source.type.toLowerCase())),
  ].filter((part) => part !== null);
  // A wide window opens it under the chip, kept inside the window.
  const style =
    wide && at
      ? {
          left: Math.max(8, Math.min(at.left, window.innerWidth - 736)),
          top: Math.max(8, at.top),
        }
      : undefined;
  return (
    <>
      <div
        className="touch-scrim touch-scrim-light game-switcher-scrim"
        aria-hidden="true"
        onClick={close}
      />
      <section
        ref={root}
        className={
          wide
            ? `game-switcher game-switcher-wide${at ? '' : ' game-switcher-middle'}`
            : 'game-switcher touch-sheet'
        }
        style={style}
        role="dialog"
        aria-label="Switch game, map, wiki or guide"
        data-testid="game-switcher"
        onKeyDown={onKeyDown}
      >
        {wide ? null : <span className="touch-sheet-grip" aria-hidden="true" />}
        <div className="game-switcher-head">
          <button
            type="button"
            className="game-switcher-game"
            data-testid="game-switcher-home"
            title={`The home page of ${name}: its maps, wikis, guides, lists and progress`}
            onClick={() => {
              close();
              showSection('game');
            }}
          >
            <GameCover id={gameId} title={name} className="game-switcher-cover" />
            <span className="game-switcher-game-words">
              <span className="game-switcher-game-name">{name}</span>
              <span className="game-switcher-facts">
                {holds.length > 0 ? `${holds.join(', ')}. ` : ''}Home page
              </span>
            </span>
            <UiIcon name="chevron" size={16} />
          </button>
          <button type="button" className="touch-round-button" aria-label="Close" onClick={close}>
            <UiIcon name="close" size={18} strokeWidth={1.8} />
          </button>
        </div>
        <label className="game-switcher-field">
          <UiIcon name="search" size={18} />
          <input
            ref={field}
            type="search"
            value={query}
            placeholder="Find a game, a map or a guide"
            aria-label="Find a game, a map or a guide"
            autoComplete="off"
            spellCheck={false}
            data-testid="game-switcher-field"
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && found[0]) choose(found[0]);
            }}
          />
          {hints ? <kbd className="game-switcher-kbd">Ctrl K</kbd> : null}
        </label>
        <div className="game-switcher-body touch-scroll" data-scroll-root>
          {typed !== '' ? (
            found.length > 0 ? (
              <ul className="touch-plain-list" data-testid="game-switcher-results">
                {found.map((result) => (
                  <li key={result.key}>
                    <button
                      type="button"
                      className="game-switcher-row"
                      data-switcher-row
                      data-testid="game-switcher-result"
                      data-kind={result.kind}
                      onClick={() => {
                        choose(result);
                      }}
                    >
                      <FoundRow result={result} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="game-switcher-none" data-testid="game-switcher-none">
                No game, map, wiki, guide or list has “{query.trim()}” in its name.
              </p>
            )
          ) : (
            <>
              <div className="game-switcher-columns">
                {maps.length > 0 ? (
                  <div>
                    <h3 className="touch-group-title">Maps for {name}</h3>
                    {mapSources.length > 0 ? (
                      <h4
                        className="game-switcher-source-name wrap-anywhere"
                        data-testid="game-switcher-map-source"
                        data-pack={gameId}
                      >
                        {labels.get(gameId)?.name ?? name} · shown
                      </h4>
                    ) : null}
                    <ul className="touch-plain-list">
                      {maps.map((map) => {
                        const tally = summary?.map(map.id);
                        const current = map.id === mapId;
                        return (
                          <li key={map.id}>
                            <button
                              type="button"
                              className="game-switcher-row"
                              aria-current={current ? 'true' : undefined}
                              data-switcher-row
                              data-testid="game-switcher-map"
                              onClick={() => {
                                close();
                                showMap(map.id);
                                showSection('map');
                              }}
                            >
                              <span className="game-switcher-check">
                                {current ? (
                                  <UiIcon name="check" size={16} strokeWidth={2.2} />
                                ) : null}
                              </span>
                              <span className="game-switcher-row-name">{map.name}</span>
                              {tally && tally.total > 0 ? (
                                <span className="touch-figure">
                                  {numberFormat.format(tally.found)} /{' '}
                                  {numberFormat.format(tally.total)}
                                </span>
                              ) : null}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                    {mapSources.map((source) => (
                      <div key={source.id}>
                        <h4
                          className="game-switcher-source-name wrap-anywhere"
                          data-testid="game-switcher-map-source"
                          data-pack={source.id}
                        >
                          {source.name}
                        </h4>
                        <ul className="touch-plain-list">
                          {source.maps.map((map) => (
                            <li key={map.id}>
                              <button
                                type="button"
                                className="game-switcher-row"
                                data-switcher-row
                                data-testid="game-switcher-map"
                                data-pack={source.id}
                                onClick={() => {
                                  close();
                                  void showSource(source.id, map.id).then(() => {
                                    if (useAtlas.getState().game?.entry.id === source.id) {
                                      showSection('map');
                                    }
                                  });
                                }}
                              >
                                <span className="game-switcher-check" />
                                <span className="game-switcher-row-name">{map.name}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                ) : null}
                {sources.length > 0 || lists.length > 0 ? (
                  <div>
                    <h3 className="touch-group-title">
                      {sources.length > 0 ? `Wikis and guides for ${name}` : `Lists for ${name}`}
                    </h3>
                    {sources.length > 0 ? (
                      <div className="source-rows-inset">
                        <SourceRows
                          rows={sources}
                          testId="game-switcher-source"
                          onChoose={(source) => {
                            close();
                            readSource(source.id, source.lastRead?.id);
                          }}
                        />
                      </div>
                    ) : null}
                    <ul className="touch-plain-list">
                      {lists.length > 0 ? (
                        <li>
                          <button
                            type="button"
                            className="game-switcher-row"
                            data-switcher-row
                            data-testid="game-switcher-lists"
                            onClick={() => {
                              close();
                              useAtlas.setState({ checklistPages: [] });
                              showSection('lists');
                            }}
                          >
                            <UiIcon name="checklist" size={18} />
                            <span className="game-switcher-row-name">Lists</span>
                            <span className="touch-figure">
                              {numberFormat.format(lists.length)}
                            </span>
                          </button>
                        </li>
                      ) : null}
                    </ul>
                  </div>
                ) : null}
              </div>
              {others.entries.length > 0 ? (
                <>
                  <div className="game-switcher-others-head">
                    <h3 className="touch-group-title">
                      {others.lately ? 'Other games, lately shown' : 'Other games'}
                    </h3>
                    <button
                      type="button"
                      className="touch-text-button game-switcher-all"
                      data-switcher-row
                      data-testid="game-switcher-all"
                      onClick={() => {
                        close();
                        showSection(library ? 'library' : 'games');
                      }}
                    >
                      <UiIcon name="library" size={16} />
                      {wide
                        ? `All ${numberFormat.format(titles.length)} games in the Library`
                        : `All ${numberFormat.format(titles.length)}`}
                    </button>
                  </div>
                  <ul className="touch-plain-list game-switcher-others">
                    {others.entries.map(({ entry, title, ids }) => (
                      <li key={entry.id}>
                        <button
                          type="button"
                          className="game-switcher-other"
                          data-switcher-row
                          data-testid="game-switcher-game"
                          data-pack={entry.id}
                          onClick={() => {
                            void goToGame(entry.id);
                          }}
                        >
                          <GameCover
                            id={entry.id}
                            title={title}
                            className="game-switcher-other-cover"
                          />
                          <span className="game-switcher-other-words">
                            <span className="game-switcher-other-name">{title}</span>
                            <span className="game-switcher-facts">{gameWords(ids, cards)}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <p className="game-switcher-note">
                    <span className="game-switcher-info" aria-hidden="true">
                      i
                    </span>
                    {stayWords(section)}
                  </p>
                </>
              ) : null}
            </>
          )}
        </div>
      </section>
    </>
  );
}

/** What stays the same when another game is chosen, for the section shown. */
function stayWords(section: string): string {
  if (section === 'guides') {
    return 'Atlas stays in Guides when the other game has pages: it opens on the page you last read there.';
  }
  if (section === 'lists') return 'Atlas stays in Lists when the other game has lists.';
  if (section === 'map' || section === 'progress') {
    return 'Atlas stays in this section when the other game has one: a map opens on its map.';
  }
  return 'Another game opens on its home page.';
}

/**
 * What another game holds, in a few words, from its sources' cards: "Wiki,
 * 2 maps" for a game alone; for a title, what its sources hold together.
 */
function gameWords(
  ids: readonly string[],
  cards: Readonly<Record<string, Parameters<typeof cardWords>[0]>>,
): string {
  if (ids.length === 1) return cardWords(cards[ids[0]!]);
  const known = ids.flatMap((id) => cards[id] ?? []);
  const maps = known.reduce((sum, card) => sum + card.maps.length, 0);
  const pages = known.filter(
    (card) => card.maps.length === 0 && (card.pages === null || card.pages > 0),
  ).length;
  return [
    maps > 0 ? `${maps} ${maps === 1 ? 'map' : 'maps'}` : null,
    pages > 0 ? (pages === 1 ? '1 wiki or guide' : `${pages} wikis and guides`) : null,
  ]
    .filter((part) => part !== null)
    .join(', ');
}

/** "2 wikis", "1 guide": how many of each word, in the order they first come. */
function countWords(words: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  return [...counts].map(([word, n]) => `${n} ${n === 1 ? word : `${word}s`}`);
}

function FoundRow({ result }: { result: Found }) {
  switch (result.kind) {
    case 'game':
      return (
        <>
          <GameCover
            id={result.entry.id}
            title={result.title}
            className="game-switcher-row-cover"
          />
          <span className="game-switcher-row-name">{result.title}</span>
          <span className="game-switcher-facts">{result.words || 'Game'}</span>
        </>
      );
    case 'map':
      return (
        <>
          <UiIcon name="layers" size={18} />
          <span className="game-switcher-row-name">{result.name}</span>
          <span className="game-switcher-facts">Map for {result.of}</span>
        </>
      );
    case 'source':
      return (
        <>
          <UiIcon name={result.type === 'Video guide' ? 'video' : 'book'} size={18} />
          <span className="game-switcher-row-name">{result.name}</span>
          {result.host ? <span className="game-switcher-facts">{result.host}</span> : null}
          <SourceTypeTag type={result.type} />
        </>
      );
    case 'list':
      return (
        <>
          <UiIcon name="checklist" size={18} />
          <span className="game-switcher-row-name">{result.name}</span>
          <span className="game-switcher-facts">List</span>
        </>
      );
  }
}
