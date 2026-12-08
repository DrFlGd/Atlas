import type { FacetCount } from '@atlas/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { goToLocation } from '../state/actions';
import { numberFormat } from '../state/derived';
import { useAtlas, type LoadedGame } from '../state/store';
import { MarkdownBody } from './MarkdownBody';

/**
 * Parts of the lists and guides that Lists shows (see `touch/ListsScreen.tsx`):
 * the boxes that narrow a list by region or type, a note under an item, and
 * a guide page with the locations it names.
 */

/** Notes longer than this are shown a few lines at a time. */
const NOTE_CLAMP_CHARS = 220;
/** Places of a guide listed before "Show all". */
const PLACES_SHOWN = 30;

const noneSet: ReadonlySet<string> = new Set();

/** Moves focus to a page's heading when the page replaced what had focus. */
function useFocusOnOpen(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
    // Only when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** Regions or categories of a checklist, each a checkbox with its found/total count. */
export function FacetGroup({
  legend,
  counts,
  hidden,
  name,
  group,
  onChange,
}: {
  legend: string;
  counts: readonly FacetCount[];
  hidden: ReadonlySet<string>;
  name: (key: string) => string;
  /** A heading the entry is listed under, such as its map. */
  group?: (key: string) => string;
  onChange: (hidden: ReadonlySet<string>) => void;
}) {
  return (
    <fieldset className="facet-group">
      <legend className="section-title">{legend}</legend>
      <div className="row-actions">
        <button
          type="button"
          className="link-button"
          onClick={() => {
            onChange(noneSet);
          }}
          aria-label={`Select all ${legend.toLowerCase()}`}
        >
          Select all
        </button>
        <button
          type="button"
          className="link-button"
          onClick={() => {
            onChange(new Set(counts.map((c) => c.key)));
          }}
          aria-label={`Deselect all ${legend.toLowerCase()}`}
        >
          Deselect all
        </button>
      </div>
      <ul className="plain-list">
        {counts.map((count, index) => {
          const complete = count.found === count.total;
          const heading = group?.(count.key) ?? null;
          const previous = index > 0 ? (group?.(counts[index - 1]!.key) ?? null) : null;
          const newGroup = heading !== null && heading !== previous;
          return (
            <li key={count.key}>
              {newGroup ? <p className="facet-heading">{heading}</p> : null}
              <label className="tree-row tree-label" data-testid="facet">
                <input
                  type="checkbox"
                  checked={!hidden.has(count.key)}
                  onChange={(event) => {
                    const next = new Set(hidden);
                    if (event.target.checked) next.delete(count.key);
                    else next.add(count.key);
                    onChange(next);
                  }}
                />
                <span className="tree-name">{name(count.key)}</span>
                <span
                  className={complete ? 'count count-complete' : 'count'}
                  title={`${count.found} of ${count.total} found or done`}
                >
                  {numberFormat.format(count.found)}/{numberFormat.format(count.total)}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

/** A note under an item: a few lines, with the rest a click away. */
export function NoteText({ source }: { source: string }) {
  const [open, setOpen] = useState(false);
  const long = source.length > NOTE_CLAMP_CHARS;
  return (
    <div className="check-item-note">
      <MarkdownBody
        source={source}
        className={long && !open ? 'guide-body note-clamped' : 'guide-body'}
      />
      {long ? (
        <button
          type="button"
          className="link-button"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {open ? 'Show less' : 'Show the whole note'}
        </button>
      ) : null}
    </div>
  );
}

/** A button that shows one location on the map, naming its map when that is not the one shown. */
function PlaceButton({
  game,
  locationId,
  onGo,
}: {
  game: LoadedGame;
  locationId: string;
  onGo: () => void;
}) {
  const found = useAtlas((s) => s.found.has(locationId));
  const mapId = useAtlas((s) => s.mapId);
  const location = game.pack.locations.get(locationId);
  if (!location) return null;
  const map = location.mapId !== mapId ? game.pack.maps.get(location.mapId) : undefined;
  return (
    <button
      type="button"
      className="place-button"
      aria-label={`Show ${location.name} on the map${map ? `, on ${map.name}` : ''}${found ? ', found' : ''}`}
      onClick={onGo}
    >
      <span className="place-name">{location.name}</span>
      {map ? <span className="muted"> · {map.name}</span> : null}
      {found ? <span className="found-tag">found</span> : null}
    </button>
  );
}

// ---------------------------------------------------------------------------
// One guide

/** One guide page, under the header of the screen that shows it. */
export function GuideView({ game, id }: { game: LoadedGame; id: string }) {
  const guide = game.checklists.guide(id);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [allPlaces, setAllPlaces] = useState(false);
  useFocusOnOpen(headingRef);
  const places = useMemo(
    () => [...new Set(guide?.locationIds ?? [])].filter((l) => game.pack.locations.has(l)),
    [game, guide],
  );
  if (!guide) {
    return <p className="muted">This guide is not in the pack.</p>;
  }
  const shown = allPlaces ? places : places.slice(0, PLACES_SHOWN);
  return (
    <article className="guide-page" aria-labelledby="guide-page-title" data-testid="guide-page">
      <h2 className="checklist-title" id="guide-page-title" tabIndex={-1} ref={headingRef}>
        {guide.title}
      </h2>
      <MarkdownBody source={guide.body} className="guide-body" page />
      {places.length > 0 ? (
        <section className="section guide-places" aria-labelledby="guide-places-heading">
          <h3 className="section-title" id="guide-places-heading">
            Locations in this guide
          </h3>
          <ul className="place-list">
            {shown.map((locationId) => (
              <li key={locationId}>
                <PlaceButton
                  game={game}
                  locationId={locationId}
                  onGo={() => {
                    goToLocation(locationId);
                  }}
                />
              </li>
            ))}
          </ul>
          {shown.length < places.length ? (
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setAllPlaces(true);
              }}
            >
              Show all {numberFormat.format(places.length)} locations
            </button>
          ) : null}
        </section>
      ) : null}
    </article>
  );
}
