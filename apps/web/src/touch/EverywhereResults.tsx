import type { GuideHit } from '@atlas/core';
import { useEffect, useMemo } from 'react';
import { UiIcon } from '../components/icons';
import { goToLocation, switchGame } from '../state/actions';
import { openGuide } from '../state/checklists';
import {
  prepareEverywhere,
  searchEverywhere,
  useEverywhere,
  type PlaceHit,
  type SourceHits,
} from '../state/everywhere';
import { sourceTypeOf, useSourceFacts, useSourceLabels, useTitleOf } from '../state/gameGroups';
import { guidesOf, hasMap } from '../state/guides';
import { useAtlas, type LoadedGame } from '../state/store';
import { openPlace } from './reader';
import { showSection } from './state';

/**
 * In the search of Guides, after the pages found: what the rest of the
 * game and of its title has with the words (see `state/everywhere.ts`),
 * grouped by source: the locations of the game's own maps, then each
 * other source of its title, its pages and its locations. Pressing a
 * result opens it where it is: a location on its map, a page in Guides or
 * in Lists, in its own game when it is another source of the title.
 */
export function EverywhereResults({ game, query }: { game: LoadedGame; query: string }) {
  const state = useEverywhere();
  const asked = query.trim() !== '';
  useEffect(() => {
    if (asked) prepareEverywhere(game);
  }, [asked, game]);
  const group = useTitleOf(game.entry.id);
  const labels = useSourceLabels(group);
  const facts = useSourceFacts(group);
  const ready = state.status === 'ready' && state.gameId === game.entry.id;
  const found = useMemo(
    () => (ready ? searchEverywhere(game, query, state.others) : null),
    [ready, game, query, state.others],
  );
  if (!asked) return null;
  if (!found) {
    const share = state.total > 0 ? Math.floor((state.done / state.total) * 100) : 0;
    return (
      <p
        className="guides-lead guides-everywhere-reading"
        role="status"
        data-testid="everywhere-reading"
      >
        Reading every page of the game for the search… {share}%
      </p>
    );
  }
  const name = (gameId: string, title: string) => labels.get(gameId)?.name ?? title;
  return (
    <div className="guides-everywhere" data-testid="everywhere-results" data-ready="true">
      {found.places.length > 0 ? (
        <section
          className="guides-results-group"
          aria-label="Locations on the map"
          data-testid="everywhere-group"
          data-source={game.entry.id}
        >
          <h2 className="guides-results-source">
            <span>On the map</span>
            <span className="guides-results-source-count">{countText(0, found.places.length)}</span>
          </h2>
          <PlaceRows
            places={found.places}
            open={(place) => {
              showSection('map');
              goToLocation(place.id);
            }}
          />
        </section>
      ) : null}
      {found.sources.map((source) => (
        <SourceGroup
          key={source.gameId}
          source={source}
          name={name(source.gameId, source.title)}
          host={labels.get(source.gameId)?.host ?? null}
          type={sourceTypeOf(facts[source.gameId]) ?? (source.hasMap ? 'Map' : 'Wiki')}
        />
      ))}
    </div>
  );
}

/** "3 pages, 2 locations". */
function countText(pages: number, places: number): string {
  return [
    pages > 0 ? `${pages} page${pages === 1 ? '' : 's'}` : null,
    places > 0 ? `${places} location${places === 1 ? '' : 's'}` : null,
  ]
    .filter(Boolean)
    .join(', ');
}

/** What another source of the title holds that has the words. */
function SourceGroup({
  source,
  name,
  host,
  type,
}: {
  source: SourceHits;
  name: string;
  host: string | null;
  type: string;
}) {
  return (
    <section
      className="guides-results-group"
      aria-label={`In ${name}`}
      data-testid="everywhere-group"
      data-source={source.gameId}
    >
      <h2 className="guides-results-source">
        <span>{name}</span>
        <span className="guides-results-source-host">{host ? `${type} · ${host}` : type}</span>
        <span className="guides-results-source-count">
          {countText(source.pages.length, source.places.length)} · opens it
        </span>
      </h2>
      {source.pages.length > 0 ? (
        <ul className="touch-plain-list guides-entries">
          {source.pages.map((hit) => (
            <li key={hit.guide.id} className="guides-result-row" data-testid="everywhere-page">
              <button
                type="button"
                className="guides-entry guides-result"
                onClick={() => {
                  void openPageIn(source.gameId, hit);
                }}
              >
                <span className="guides-result-title">{hit.guide.title}</span>
                {hit.snippet ? <HitLine hit={hit} /> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <PlaceRows
        places={source.places}
        open={(place) => {
          void openPlaceIn(source.gameId, place);
        }}
      />
    </section>
  );
}

function PlaceRows({
  places,
  open,
}: {
  places: readonly PlaceHit[];
  open: (place: PlaceHit) => void;
}) {
  if (places.length === 0) return null;
  return (
    <ul className="touch-plain-list guides-entries">
      {places.map((place) => (
        <li key={place.id} className="guides-result-row" data-testid="everywhere-place">
          <button
            type="button"
            className="guides-entry guides-result"
            onClick={() => {
              open(place);
            }}
          >
            <span className="guides-result-title">
              <UiIcon name="pin" size={15} /> {place.name}
            </span>
            {place.detail ? <span className="guides-result-line">{place.detail}</span> : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A line of a page's text, the words marked. */
function HitLine({ hit }: { hit: GuideHit }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  hit.marks.forEach(([start, end], i) => {
    if (start > at) parts.push(hit.snippet.slice(at, start));
    parts.push(<mark key={i}>{hit.snippet.slice(start, end)}</mark>);
    at = end;
  });
  parts.push(hit.snippet.slice(at));
  return <span className="guides-result-line">{parts}</span>;
}

/** Waits until the app has drawn the game just shown, and its sections have started over. */
function afterShown(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        resolve();
      });
    });
  });
}

/** Shows another source of the title, and waits until it is drawn; false when it could not be. */
async function showGame(gameId: string): Promise<LoadedGame | null> {
  if (useAtlas.getState().game?.entry.id !== gameId) {
    await switchGame(gameId);
    await afterShown();
  }
  const game = useAtlas.getState().game;
  return game?.entry.id === gameId ? game : null;
}

/**
 * Opens a page of another source: in its Guides where its contents has it,
 * else as a guide of its lists, else at its first location on the map.
 */
async function openPageIn(gameId: string, hit: GuideHit): Promise<void> {
  const game = await showGame(gameId);
  if (!game) return;
  const id = hit.guide.id;
  const { contents } = guidesOf(game);
  if (contents.browsable && contents.isPage(id)) {
    showSection('guides');
    openPlace({ kind: 'page', guideId: id });
  } else if (game.checklists.isListed(id)) {
    openGuide(id);
  } else if (hit.guide.locationIds[0] && hasMap(game)) {
    showSection('map');
    goToLocation(hit.guide.locationIds[0]);
  }
}

/** Opens a location of another source, on its map. */
async function openPlaceIn(gameId: string, place: PlaceHit): Promise<void> {
  const game = await showGame(gameId);
  if (!game) return;
  showSection('map');
  await afterShown();
  goToLocation(place.id);
}
