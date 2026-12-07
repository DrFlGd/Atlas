import type { PackEntry } from '@atlas/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { GameCover } from '../components/GameCover';
import { UiIcon } from '../components/icons';
import { showMap, switchGame } from '../state/actions';
import { openChecklist } from '../state/checklists';
import { numberFormat, useSummary } from '../state/derived';
import { cardWords, loadGameCards, useGameCards } from '../state/gameCards';
import { useGameName } from '../state/gameGroups';
import { nameFold } from '../state/gameTags';
import {
  chooseGuideSource,
  guideSourcesOf,
  isReadInOrder,
  sourcePages,
  useGuideSources,
} from '../state/guideSources';
import { useGuideLinks } from '../state/guideLinks';
import { libraryOffered } from '../state/libraryView';
import { useOwnLists } from '../state/ownLists';
import { useOwnPages } from '../state/ownPages';
import { useRecentGames } from '../state/recentGames';
import { useAtlas, type LoadedGame } from '../state/store';
import { goToGame } from './gameSwitching';
import { openPlace } from './reader';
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
  | { kind: 'game'; key: string; entry: PackEntry; words: string }
  | { kind: 'map'; key: string; gameId: string; mapId: string; name: string; of: string }
  | { kind: 'source'; key: string; sourceId: string; name: string; type: string }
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
  // The pages of other games, and the person's own, change the sources.
  useGuideLinks((s) => s.others);
  const ownPages = useOwnPages();
  const sourcesState = useGuideSources();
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
  const sources = guideSourcesOf(game);
  const sourceName = (source: (typeof sources)[number]) => (source.own ? name : source.title);
  const lists = [
    ...game.checklists.checklists.map((entry) => entry.checklist),
    ...ownLists.map((list) => list.checklist),
  ];
  const others = useMemo(() => {
    const here = new Map(catalog.map((entry) => [entry.id, entry]));
    const lately = recent.flatMap((seen) => {
      const entry = seen.id === gameId ? undefined : here.get(seen.id);
      return entry ? [entry] : [];
    });
    // Before any other game was shown: the first of the Library.
    const rest = catalog.filter((entry) => entry.id !== gameId && !lately.includes(entry));
    return { entries: [...lately, ...rest].slice(0, OTHER_GAMES), lately: lately.length > 0 };
  }, [catalog, recent, gameId]);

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
    for (const source of sources) {
      const words = source.own ? name : source.title;
      if (fits(words)) {
        results.push({
          kind: 'source',
          key: `source ${source.gameId}`,
          sourceId: source.gameId,
          name: words,
          type: isReadInOrder(source, sourcesState, ownPages) ? 'Guide' : 'Wiki',
        });
      }
    }
    for (const list of lists) {
      if (fits(list.name)) {
        results.push({ kind: 'list', key: `list ${list.id}`, listId: list.id, name: list.name });
      }
    }
    for (const entry of catalog) {
      if (entry.id !== gameId && fits(entry.title)) {
        results.push({
          kind: 'game',
          key: `game ${entry.id}`,
          entry,
          words: cardWords(cards[entry.id]),
        });
      }
    }
    for (const entry of catalog) {
      if (entry.id === gameId) continue;
      for (const map of cards[entry.id]?.maps ?? []) {
        if (fits(map.name)) {
          results.push({
            kind: 'map',
            key: `map ${entry.id} ${map.id}`,
            gameId: entry.id,
            mapId: map.id,
            name: map.name,
            of: entry.title,
          });
        }
      }
    }
    return results.slice(0, MOST_FOUND);
    // The lists are worked out from the game and the person's own lists.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed, game, catalog, cards, name, ownLists, sourcesState, ownPages]);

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
        chooseGuideSource(game.pack.manifest.gameId, result.sourceId);
        showSection('guides');
        openPlace({ kind: 'home', source: result.sourceId });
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

  const facts = [
    maps.length > 0 ? `${maps.length} ${maps.length === 1 ? 'map' : 'maps'}` : null,
    ...countWords(
      sources.map((source) => (isReadInOrder(source, sourcesState, ownPages) ? 'guide' : 'wiki')),
    ),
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
                {facts.length > 0 ? `${facts.join(', ')}. ` : ''}Home page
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
                    <h3 className="touch-group-title">Maps of {name}</h3>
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
                  </div>
                ) : null}
                {sources.length > 0 || lists.length > 0 ? (
                  <div>
                    <h3 className="touch-group-title">
                      {sources.length > 0 ? `Wikis and guides of ${name}` : `Lists of ${name}`}
                    </h3>
                    <ul className="touch-plain-list">
                      {sources.map((source) => {
                        const pages = sourcePages(game, source).length;
                        return (
                          <li key={source.gameId}>
                            <button
                              type="button"
                              className="game-switcher-row"
                              data-switcher-row
                              data-testid="game-switcher-source"
                              data-source={source.gameId}
                              onClick={() => {
                                choose({
                                  kind: 'source',
                                  key: '',
                                  sourceId: source.gameId,
                                  name: '',
                                  type: '',
                                });
                              }}
                            >
                              <UiIcon name="book" size={18} />
                              <span className="game-switcher-row-name">{sourceName(source)}</span>
                              <span className="game-switcher-tag">
                                {isReadInOrder(source, sourcesState, ownPages) ? 'Guide' : 'Wiki'}
                              </span>
                              <span className="touch-figure">
                                {numberFormat.format(pages)} {pages === 1 ? 'page' : 'pages'}
                              </span>
                            </button>
                          </li>
                        );
                      })}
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
                        ? `All ${numberFormat.format(catalog.length)} games in the Library`
                        : `All ${numberFormat.format(catalog.length)}`}
                    </button>
                  </div>
                  <ul className="touch-plain-list game-switcher-others">
                    {others.entries.map((entry) => (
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
                            title={entry.title}
                            className="game-switcher-other-cover"
                          />
                          <span className="game-switcher-other-words">
                            <span className="game-switcher-other-name">{entry.title}</span>
                            <span className="game-switcher-facts">
                              {cardWords(cards[entry.id])}
                            </span>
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
            title={result.entry.title}
            className="game-switcher-row-cover"
          />
          <span className="game-switcher-row-name">{result.entry.title}</span>
          <span className="game-switcher-facts">{result.words || 'Game'}</span>
        </>
      );
    case 'map':
      return (
        <>
          <UiIcon name="layers" size={18} />
          <span className="game-switcher-row-name">{result.name}</span>
          <span className="game-switcher-facts">Map of {result.of}</span>
        </>
      );
    case 'source':
      return (
        <>
          <UiIcon name="book" size={18} />
          <span className="game-switcher-row-name">{result.name}</span>
          <span className="game-switcher-tag">{result.type}</span>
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
