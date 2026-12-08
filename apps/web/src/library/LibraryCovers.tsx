import { GameCover } from '../components/GameCover';
import { UiIcon } from '../components/icons';
import { showMap, switchGame } from '../state/actions';
import { openChecklist } from '../state/checklists';
import { numberFormat } from '../state/derived';
import { guidesOf } from '../state/guides';
import { latestPlace, useRecentGames, type RecentGame } from '../state/recentGames';
import { useAtlas } from '../state/store';
import { openHome } from '../touch/gameSwitching';
import { percentOf } from '../touch/listText';
import { openPlace } from '../touch/reader';
import { showSection } from '../touch/state';
import { Meter } from '../touch/widgets';
import '../styles/gameHome.css';

/**
 * What the Library shows of its games besides their names: a cover for
 * each (see `GameCover.tsx`), how much of a game is found, and "Carry
 * on", the games shown lately, each one press away from where the person
 * was in it (see `recentGames.ts`). Used by the Library of the desktop
 * app (`LibraryScreen.tsx`) and of the browser and Android builds
 * (`touch/GamesScreen.tsx`).
 */

/** Games under "Carry on" at most. */
const CARRY_ON = 3;

/** Shows a game where the person was in it last. */
async function carryOn(game: RecentGame): Promise<void> {
  const place = latestPlace(game);
  if (useAtlas.getState().game?.entry.id !== game.id) await switchGame(game.id);
  const shown = useAtlas.getState().game;
  if (shown?.entry.id !== game.id) return;
  if (place?.kind === 'map' && shown.pack.maps.has(place.id)) {
    showMap(place.id);
    showSection('map');
  } else if (place?.kind === 'page' && guidesOf(shown).contents.guide(place.id)) {
    showSection('guides');
    openPlace({ kind: 'page', guideId: place.id });
  } else if (place?.kind === 'list') {
    openChecklist(place.id);
    showSection('lists');
  } else showSection('game');
}

const PLACE_WORD = { map: 'Map', page: 'Page', list: 'List' } as const;
const PLACE_GO = { map: 'Show', page: 'Read', list: 'Open' } as const;
const PLACE_ICON = { map: 'map', page: 'book', list: 'checklist' } as const;

/** "Carry on": the games shown lately that are still here, with where the person was. */
export function CarryOn() {
  const catalog = useAtlas((s) => s.catalog);
  const recent = useRecentGames((s) => s.games);
  const here = new Set(catalog.map((entry) => entry.id));
  const games = recent.filter((game) => here.has(game.id) && latestPlace(game)).slice(0, CARRY_ON);
  // One game only is the game shown: its own sections are one press away already.
  if (games.length === 0 || catalog.length < 2) return null;
  return (
    <section className="carry-on" aria-labelledby="carry-on-heading" data-testid="carry-on">
      <h2 className="touch-group-title" id="carry-on-heading">
        Carry on
      </h2>
      <ul className="touch-plain-list carry-on-list">
        {games.map((game) => {
          const place = latestPlace(game)!;
          const found =
            place.kind === 'map' && game.total > 0
              ? `, ${numberFormat.format(game.found)} of ${numberFormat.format(game.total)} found`
              : '';
          return (
            <li key={game.id}>
              <button
                type="button"
                className="carry-on-card"
                data-testid="carry-on-game"
                data-pack={game.id}
                onClick={() => {
                  void carryOn(game);
                }}
              >
                <GameCover id={game.id} title={game.title} className="carry-on-cover" />
                <span className="carry-on-words">
                  <span className="carry-on-name">{game.title}</span>
                  <span className="carry-on-place">
                    {PLACE_WORD[place.kind]}: {place.name}
                    {found}
                  </span>
                </span>
                <span className="carry-on-go">
                  <UiIcon name={PLACE_ICON[place.kind]} size={16} />
                  {PLACE_GO[place.kind]}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** How much of a game is found, as the app saw it when the game was last shown; nothing before that. */
export function FoundLine({ ids }: { ids: readonly string[] }) {
  const seen = useRecentGames((s) => s.games.find((game) => ids.includes(game.id)));
  if (!seen || seen.total === 0) return null;
  return (
    <span className="cover-found" data-testid="cover-found">
      <Meter found={seen.found} total={seen.total} />
      <span className="touch-figure">{percentOf(seen.found, seen.total)}% found</span>
    </span>
  );
}

/** "Open": a game's home page, from its cover in the desktop app's Library. */
export function OpenHomeButton({ id, title }: { id: string; title: string }) {
  return (
    <button
      type="button"
      className="cover-open"
      aria-label={`Open the home page of ${title}`}
      title="Its home page: maps, wikis, guides, lists and progress"
      data-testid="library-open-home"
      data-pack={id}
      onClick={() => {
        openHome(id);
      }}
    >
      <UiIcon name="home" size={15} />
      Open
    </button>
  );
}
