import { groupOf, type SourceLabel } from '@atlas/core';
import { parseId } from '@atlas/schema';
import { useEffect } from 'react';
import { GameCover } from '../components/GameCover';
import { UiIcon } from '../components/icons';
import { showMap } from '../state/actions';
import { openChecklist } from '../state/checklists';
import { numberFormat } from '../state/derived';
import { labelsOfSources, loadSourceFacts, useGameGroups, useTitleOf } from '../state/gameGroups';
import { loadGuideLinks } from '../state/guideLinks';
import { guidesOf } from '../state/guides';
import { latestPlace, useRecentGames, type RecentGame } from '../state/recentGames';
import { useAtlas } from '../state/store';
import { openHome, showInTitle } from '../touch/gameSwitching';
import { TitleGuidesButton } from '../touch/GuideSwitcher';
import { percentOf } from '../touch/listText';
import { openPlace } from '../touch/reader';
import { showSection } from '../touch/state';
import { Meter } from '../touch/widgets';
import '../styles/gameHome.css';

/**
 * What the Library shows of its games besides their names: a cover for
 * each (see `GameCover.tsx`), how much of a game is found, and "Carry
 * on", the games shown lately, each one press away from where the person
 * was in it (see `recentGames.ts`). A game shown under one title with
 * others (see `state/gameGroups.ts`) has one card under "Carry on", for
 * the source used last, with that source named in its line. Used by the Library of the desktop
 * app (`LibraryScreen.tsx`) and of the browser and Android builds
 * (`touch/GamesScreen.tsx`).
 */

/** Games under "Carry on" at most. */
const CARRY_ON = 3;

/**
 * Shows a game where the person was in it last. A wiki or guide of a title
 * is read with the title's map source: the game does not become the wiki
 * (see `showInTitle`).
 */
async function carryOn(game: RecentGame): Promise<void> {
  const place = latestPlace(game);
  if (await showInTitle(game.id, place?.kind === 'page' ? place.id : null)) return;
  const shown = useAtlas.getState().game;
  if (shown?.entry.id !== game.id) return;
  // A page of another wiki or guide read with the game is there once the game's links are read.
  if (place?.kind === 'page') await loadGuideLinks(shown).catch(() => undefined);
  if (useAtlas.getState().game !== shown) return;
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
  const groups = useGameGroups((s) => s.groups);
  const facts = useGameGroups((s) => s.facts);
  const here = new Set(catalog.map((entry) => entry.id));
  // One card for each title: the source of it used last stands for it.
  const titles = new Set<string>();
  const games = recent
    .filter((game) => {
      if (!here.has(game.id) || !latestPlace(game)) return false;
      const title = groupOf(groups, game.id)?.id ?? game.id;
      if (titles.has(title)) return false;
      titles.add(title);
      return true;
    })
    .slice(0, CARRY_ON);
  // The sources of the titles listed are named in their lines.
  const titled = games.flatMap((game) => groupOf(groups, game.id)?.members ?? []);
  const wanted = titled
    .map((member) => member.gameId)
    .filter((id) => here.has(id) && !facts[id])
    .join('\n');
  useEffect(() => {
    if (wanted === '') return;
    const ids = new Set(wanted.split('\n'));
    void loadSourceFacts(catalog.filter((entry) => ids.has(entry.id)));
  }, [wanted, catalog]);
  /**
   * The source a place is of, as its title's sources are named; null for a game under no
   * title. Said only where it names a site: the game's own title is on the card already.
   */
  const sourceOf = (game: RecentGame): SourceLabel | null => {
    const group = groupOf(groups, game.id);
    const place = latestPlace(game);
    if (!group || !place) return null;
    const of = place.kind === 'page' ? (parseId(place.id)?.gameId ?? game.id) : game.id;
    return labelsOfSources(group, catalog, facts).get(of) ?? null;
  };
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
          const group = groupOf(groups, game.id);
          const source = sourceOf(game);
          const title = group?.title ?? game.title;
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
                <GameCover id={game.id} title={title} className="carry-on-cover" />
                <span className="carry-on-words">
                  <span className="carry-on-name">{title}</span>
                  <span className="carry-on-place">
                    {PLACE_WORD[place.kind]}: {place.name}
                    {found}
                    {source?.named ? (
                      <span data-testid="carry-on-source"> · {source.name}</span>
                    ) : null}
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

/**
 * "Open": a game's home page, from its cover in the desktop app's Library.
 * A title with wikis and guides has "Wikis and guides" under it, which
 * lists them (see `GuideSwitcher.tsx`).
 */
export function OpenHomeButton({ id, title }: { id: string; title: string }) {
  const group = useTitleOf(id);
  return (
    <>
      <OpenButton id={id} title={title} />
      {group ? <TitleGuidesButton group={group} className="cover-open cover-guides" words /> : null}
    </>
  );
}

function OpenButton({ id, title }: { id: string; title: string }) {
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
