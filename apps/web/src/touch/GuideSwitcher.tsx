import type { GameGroup } from '@atlas/schema';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { UiIcon } from '../components/icons';
import { switchGame } from '../state/actions';
import { numberFormat } from '../state/derived';
import {
  presentMembers,
  useGameGroups,
  useGameName,
  useSourceFacts,
  useTitleOf,
} from '../state/gameGroups';
import { hasMap } from '../state/guides';
import type { SourceType } from '../state/guideSources';
import { useAtlas, type LoadedGame } from '../state/store';
import { readSource, readTitleSource } from './gameSwitching';
import { GuidesFromGames } from './GuidesFromGames';
import {
  closeGuideSwitcher,
  openGuideSwitcher,
  useGuideSwitcher,
  useGuideSwitcherOpen,
  useShownSourceRows,
  useTitleSourceRows,
  type SourceRowFacts,
} from './guideSwitcherState';
import { showSection, useTouch } from './state';
import '../styles/guideSources.css';

/**
 * "Wikis and guides for <game>": the one list of a game's wikis, guides
 * and video guides, and the one way to switch between them, wherever the
 * app offers it: the chip at the top of Guides, the button on a game's
 * home page, the switcher of games, a title's cover and its pane in the
 * Library.
 *
 * Each row is a source for the game: the name of its site, the host of its
 * site as a second line, its type ("Wiki", "Guide" or "Video guide"), how
 * many pages it has and the page read last in it, with a check on the one
 * shown. At its foot, a game with a map offers "Add guides from another
 * game".
 *
 * A wide window opens it under the control pressed; a phone as a sheet
 * from the foot of the screen. The arrow keys move through its rows,
 * Escape and Back close it, and a controller moves inside it as inside any
 * sheet (see `controller.ts`).
 *
 * Choosing a row reads that source in Guides. It never changes the map
 * shown: a wiki or guide of a title is read with the title's map source
 * (see `readTitleSource` in `gameSwitching.ts`). The choice is remembered
 * for the game on this device (see `state/guideSources.ts`).
 */

/** A source's type, beside its name: "Wiki", "Guide" or "Video guide". */
export function SourceTypeTag({ type }: { type: SourceType }) {
  return (
    <span className="source-type" data-testid="guides-source-type">
      {type}
    </span>
  );
}

/** "12 pages", then "You last read: …" where a page was read. */
function factsLine(row: SourceRowFacts): string {
  const words = [
    row.pages === null
      ? null
      : `${numberFormat.format(row.pages)} ${row.pages === 1 ? 'page' : 'pages'}`,
    row.lastRead ? `You last read: ${row.lastRead.title}` : null,
  ].filter((part) => part !== null);
  return words.join(' · ');
}

/**
 * The rows of the list, each a button that reads its source. `testId`
 * names the rows for the place that shows them.
 */
export function SourceRows({
  rows,
  onChoose,
  testId = 'guides-source',
  go,
}: {
  rows: readonly SourceRowFacts[];
  onChoose: (row: SourceRowFacts) => void;
  testId?: string;
  /** Says what pressing a row does at its end ("Read", or "Carry on" where a page was read). */
  go?: boolean;
}) {
  return (
    <ul className="touch-plain-list source-rows">
      {rows.map((row) => {
        const facts = factsLine(row);
        return (
          <li key={row.id}>
            <button
              type="button"
              className="source-row"
              aria-current={row.current ? 'true' : undefined}
              data-source-row
              data-switcher-row
              data-testid={testId}
              data-source={row.id}
              onClick={() => {
                onChoose(row);
              }}
            >
              <span className="source-row-icon" aria-hidden="true">
                <UiIcon name={row.type === 'Video guide' ? 'video' : 'book'} size={18} />
              </span>
              <span className="source-row-words">
                <span className="source-row-name">
                  <span className="source-row-name-text">{row.name}</span>
                  <SourceTypeTag type={row.type} />
                </span>
                {row.host ? (
                  <span className="source-row-host" data-testid="guides-source-site">
                    {row.host}
                  </span>
                ) : null}
                {facts ? (
                  <span className="source-row-facts" data-testid="guides-source-facts">
                    {facts}
                  </span>
                ) : null}
              </span>
              {go ? (
                <span className="source-row-go">{row.lastRead ? 'Carry on' : 'Read'}</span>
              ) : null}
              <span className="source-row-check">
                {row.current ? (
                  <>
                    <UiIcon name="check" size={18} strokeWidth={2.2} />
                    <span className="visually-hidden">Shown</span>
                  </>
                ) : null}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * "Wikis and guides", on a title's cover or its pane in the Library: opens
 * the list of the title's wikis and guides, so one of them is two presses
 * away. Not there for a title with none. With `words`, it says "Wikis and
 * guides" beside its picture.
 */
export function TitleGuidesButton({
  group,
  className = 'touch-compact-more',
  words = false,
}: {
  group: GameGroup;
  className?: string;
  words?: boolean;
}) {
  const from = useId();
  const open = useGuideSwitcherOpen(from);
  const catalog = useAtlas((s) => s.catalog);
  const facts = useSourceFacts(group);
  if (!presentMembers(group, catalog).some((entry) => facts[entry.id]?.hasPages)) return null;
  return (
    <button
      type="button"
      className={className}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={`Wikis and guides for ${group.title}`}
      title={`Wikis and guides for ${group.title}`}
      data-testid="title-guides"
      data-group={group.id}
      onClick={(event) => {
        if (open) closeGuideSwitcher();
        else openGuideSwitcher(event.currentTarget, { from, groupId: group.id, resume: true });
      }}
    >
      <UiIcon name="book" size={words ? 16 : 20} />
      {words ? 'Wikis and guides' : null}
    </button>
  );
}

/** The list of a game's wikis and guides, where it is open. Used once, by the layout. */
export function GuideSwitcher({ wide }: { wide: boolean }) {
  const state = useGuideSwitcher();
  const game = useAtlas((s) => s.game);
  const groups = useGameGroups((s) => s.groups);
  const section = useTouch((s) => s.section);
  const gameId = game?.entry.id ?? null;
  // Another section or another game: what it listed is of somewhere else.
  const where = `${section}\n${gameId ?? ''}`;
  const opened = useRef(where);
  useEffect(() => {
    if (!state.open) opened.current = where;
    else if (opened.current !== where) closeGuideSwitcher(false);
  }, [state.open, where]);
  if (!state.open) return null;
  const group = state.groupId ? groups.find((g) => g.id === state.groupId) : undefined;
  const shownInGroup = group?.members.some((member) => member.gameId === gameId) ?? false;
  if (group && !shownInGroup) return <TitleSwitcher group={group} wide={wide} />;
  if (!game) return null;
  return <ShownSwitcher game={game} wide={wide} resume={state.resume} />;
}

/** The wikis and guides of the game shown. */
function ShownSwitcher({
  game,
  wide,
  resume,
}: {
  game: LoadedGame;
  wide: boolean;
  resume: boolean;
}) {
  const rows = useShownSourceRows(game);
  const name = useGameName(game);
  const group = useTitleOf(game.entry.id);
  const facts = useSourceFacts(group);
  const current = rows.find((row) => row.current);
  // A wiki shown as a game of its own, under a title that has a map: the way back to the map.
  const withMap =
    group && !hasMap(game)
      ? group.members.some((member) => (facts[member.gameId]?.maps.length ?? 0) > 0)
      : false;
  return (
    <Frame name={name} wide={wide}>
      <SourceRows
        rows={rows}
        onChoose={(row) => {
          closeGuideSwitcher();
          readSource(row.id, resume ? row.lastRead?.id : null);
        }}
      />
      {rows.length === 0 ? (
        <p className="source-switcher-note">No wiki or guide for this game is on this device.</p>
      ) : null}
      {current?.other || withMap || hasMap(game) ? (
        <div className="source-switcher-foot">
          {withMap && group ? (
            <button
              type="button"
              className="touch-text-button"
              data-source-row
              data-testid="guides-source-with-map"
              onClick={() => {
                closeGuideSwitcher(false);
                void readTitleSource(group, current?.id ?? game.entry.id);
              }}
            >
              <UiIcon name="map" size={18} />
              Read it with the map of {group.title}
            </button>
          ) : null}
          {current?.other ? (
            <button
              type="button"
              className="touch-text-button"
              data-source-row
              data-testid="guides-source-alone"
              title={`Shows ${current.name} as a game of its own, where its pages can be changed. The map is not shown with it.`}
              onClick={() => {
                closeGuideSwitcher(false);
                void switchGame(current.id).then(() => {
                  if (useAtlas.getState().game?.entry.id === current.id) showSection('guides');
                });
              }}
            >
              <UiIcon name="pencil" size={18} />
              Open this {current.type.toLowerCase()} on its own (to edit its pages)
            </button>
          ) : null}
          {hasMap(game) ? (
            <GuidesFromGames
              game={game}
              addOnly
              onAdded={(source) => {
                closeGuideSwitcher();
                readSource(source);
              }}
            />
          ) : null}
        </div>
      ) : null}
    </Frame>
  );
}

/** The wikis and guides of a title of the Library that is not shown. */
function TitleSwitcher({ group, wide }: { group: GameGroup; wide: boolean }) {
  const rows = useTitleSourceRows(group);
  const facts = useSourceFacts(group);
  const reading = group.members.some((member) => facts[member.gameId] === undefined);
  return (
    <Frame name={group.title} wide={wide}>
      <SourceRows
        rows={rows}
        onChoose={(row) => {
          closeGuideSwitcher(false);
          void readTitleSource(group, row.id, row.lastRead?.id);
        }}
      />
      {rows.length === 0 ? (
        <p className="source-switcher-note">
          {reading ? 'Reading…' : 'No wiki or guide for this game is on this device.'}
        </p>
      ) : null}
    </Frame>
  );
}

/** Room kept between the list and the edges of the window. */
const EDGE = 8;

/** The list's frame: its heading, and where it opens. */
function Frame({
  name,
  wide,
  children,
}: {
  name: string;
  wide: boolean;
  children: React.ReactNode;
}) {
  const at = useGuideSwitcher((s) => s.at);
  const root = useRef<HTMLElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  // The row shown has the focus, so the arrow keys and Enter choose from there: once the list
  // is in its place, as nothing hidden takes the focus.
  const placed = !wide || !at || place !== null;
  useEffect(() => {
    if (!placed) return;
    const rows = root.current?.querySelectorAll<HTMLElement>('[data-source-row]');
    const first = [...(rows ?? [])].find((row) => row.getAttribute('aria-current')) ?? rows?.[0];
    (first ?? root.current)?.focus({ preventScroll: false });
  }, [placed]);
  // A wide window: under the control pressed, or over it where there is no room below; put
  // again as its rows are read and it grows.
  useLayoutEffect(() => {
    const element = root.current;
    if (!wide || !at || !element) return;
    const put = () => {
      const box = element.getBoundingClientRect();
      const left = Math.max(EDGE, Math.min(at.left, window.innerWidth - box.width - EDGE));
      const below = at.bottom + 6;
      const fits = below + box.height <= window.innerHeight - EDGE;
      const above = at.top - 6 - box.height;
      const top = fits
        ? below
        : above >= EDGE
          ? above
          : Math.max(EDGE, window.innerHeight - EDGE - box.height);
      setPlace((before) => (before?.left === left && before.top === top ? before : { left, top }));
    };
    put();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(put);
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [wide, at]);
  const close = () => {
    closeGuideSwitcher();
  };
  const label = `Wikis and guides for ${name}`;
  return (
    <>
      <div
        className="touch-scrim touch-scrim-light source-switcher-scrim"
        aria-hidden="true"
        onClick={() => {
          closeGuideSwitcher(false);
        }}
      />
      <section
        ref={root}
        className={wide ? 'source-switcher source-switcher-wide' : 'source-switcher touch-sheet'}
        style={
          wide
            ? place
              ? { left: place.left, top: place.top, minWidth: at ? Math.min(at.width, 440) : 0 }
              : { left: at?.left ?? EDGE, top: at ? at.bottom + 6 : EDGE, visibility: 'hidden' }
            : undefined
        }
        role="dialog"
        aria-label={label}
        tabIndex={-1}
        data-testid="guides-sources-menu"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            close();
            return;
          }
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          const rows = [
            ...(root.current?.querySelectorAll<HTMLElement>(
              '[data-source-row], .source-switcher-foot button',
            ) ?? []),
          ];
          if (rows.length === 0) return;
          event.preventDefault();
          const index = rows.indexOf(document.activeElement as HTMLElement);
          const step = event.key === 'ArrowDown' ? 1 : rows.length - 1;
          rows[(Math.max(index, 0) + (index < 0 ? 0 : step)) % rows.length]?.focus();
        }}
      >
        {wide ? null : <span className="touch-sheet-grip" aria-hidden="true" />}
        <div className="source-switcher-head">
          <h2 className="source-switcher-title" data-testid="guides-sources-title">
            {label}
          </h2>
          <button type="button" className="touch-round-button" aria-label="Close" onClick={close}>
            <UiIcon name="close" size={18} strokeWidth={1.8} />
          </button>
        </div>
        <div className="source-switcher-body touch-scroll" data-scroll-root>
          {children}
        </div>
      </section>
    </>
  );
}
