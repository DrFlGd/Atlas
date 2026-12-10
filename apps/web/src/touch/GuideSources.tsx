import type { GuideEntry } from '@atlas/schema';
import { useEffect, useId } from 'react';
import { UiIcon } from '../components/icons';
import { guidesOf } from '../state/guides';
import { readingOrder, useGuideSources } from '../state/guideSources';
import type { LoadedGame } from '../state/store';
import { SourceTypeTag } from './GuideSwitcher';
import { closeGuideSwitcher, openGuideSwitcher, useGuideSwitcherOpen } from './guideSwitcherState';
import { typingOrDialog } from './keys';
import { keysOf } from '../input/bindings';
import { openPlace } from './reader';
import type { SourceView } from './sourceView';
import '../styles/guideSources.css';

/**
 * Which source of pages Guides shows (see `state/guideSources.ts`): a
 * chip at the top of Guides, as the maps menu is at the top of the map,
 * that names the wiki or guide shown and opens the list of the game's
 * wikis and guides (see `GuideSwitcher.tsx`). It is there when there are
 * two sources or more. The contents, the landing page and the way above a
 * page show the source chosen; a page of another source, opened by a link
 * or a search, shows its source.
 *
 * A guide is read in order: each page ends with Previous and Next, and
 * its landing page offers to continue at the page read last.
 */

// ---------------------------------------------------------------------------
// The switcher

/**
 * The source shown, at the top of Guides, which opens the list of the
 * game's wikis and guides. There when there are two or more; with one, a
 * game with a map still offers guides of other games under its landing
 * page. It names the source on two lines, its site's name and the host of
 * its site, so two sources of one name are told apart however narrow the
 * chip is.
 */
export function SourceSwitcher({ view }: { game: LoadedGame; view: SourceView }) {
  const from = useId();
  const open = useGuideSwitcherOpen(from);
  const { sources, shown } = view;
  if (sources.length < 2 || !shown) return null;
  const { name, host } = shown.label;
  return (
    <div className="guides-sources" data-testid="guides-sources">
      <button
        type="button"
        className="guides-source-chip"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Shown: ${name}${host ? `, ${host}` : ''}, a ${view.type.toLowerCase()}. Choose a wiki or guide to read`}
        title={host ? `${name} · ${host}` : name}
        data-testid="guides-source-chip"
        data-source={shown.gameId}
        onClick={(event) => {
          if (open) closeGuideSwitcher();
          else openGuideSwitcher(event.currentTarget, { from });
        }}
      >
        <UiIcon name={view.type === 'Video guide' ? 'video' : 'book'} size={18} />
        <span className="guides-source-chip-words">
          <span className="guides-source-chip-name">{name}</span>
          {host ? (
            <span className="guides-source-chip-host" data-testid="guides-source-chip-host">
              {host}
            </span>
          ) : null}
        </span>
        <SourceTypeTag type={view.type} />
        <UiIcon name="chevronDown" size={14} strokeWidth={2} />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reading a guide in order

/** Keys that turn the pages of a guide: `[` the previous page, `]` the next (see `input/bindings.ts`). */
const [PREVIOUS_KEY, NEXT_KEY] = keysOf('turn-page') as [string, string];

/**
 * At the end of a page of a guide (or on its landing page): the page
 * before it and the page after it in the guide's order, each with its
 * title. `[` and `]` turn the pages too.
 */
export function PreviousNext({
  previous,
  next,
  name,
  home,
}: {
  previous: GuideEntry | null;
  next: GuideEntry | null;
  /** The source's name, which its home page goes by. */
  name: string;
  home: string | null;
}) {
  const go = (page: GuideEntry) => {
    openPlace({ kind: 'page', guideId: page.id });
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || typingOrDialog(event)) return;
      const page = event.key === PREVIOUS_KEY ? previous : event.key === NEXT_KEY ? next : null;
      if (!page) return;
      event.preventDefault();
      go(page);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [previous, next]);
  if (!previous && !next) return null;
  const title = (page: GuideEntry) => (page.id === home ? name : page.title);
  return (
    <nav className="guides-sequence" aria-label="Read in order" data-testid="guides-sequence">
      {previous ? (
        <button
          type="button"
          className="guides-sequence-link"
          aria-keyshortcuts={PREVIOUS_KEY}
          data-testid="guides-previous"
          onClick={() => {
            go(previous);
          }}
        >
          <span className="guides-sequence-word">
            <UiIcon name="back" size={16} />
            Previous
          </span>
          <span className="guides-sequence-title">{title(previous)}</span>
        </button>
      ) : (
        <span aria-hidden="true" />
      )}
      {next ? (
        <button
          type="button"
          className="guides-sequence-link guides-sequence-next"
          aria-keyshortcuts={NEXT_KEY}
          data-testid="guides-next"
          onClick={() => {
            go(next);
          }}
        >
          <span className="guides-sequence-word">
            Next
            <UiIcon name="forward" size={16} />
          </span>
          <span className="guides-sequence-title">{title(next)}</span>
        </button>
      ) : null}
    </nav>
  );
}

/**
 * On the landing page of a guide: "Continue", to the page read last in it,
 * when there is one and it is still in the guide.
 */
export function ContinueReading({ game, view }: { game: LoadedGame; view: SourceView }) {
  const { shown, inOrder } = view;
  const last = useGuideSources((s) => (shown ? s.readLast[shown.gameId] : undefined));
  if (!shown || !inOrder || !last) return null;
  const page = readingOrder(game, shown).find((entry) => entry.id === last);
  if (!page || page.id === shown.home?.id) return null;
  const title = guidesOf(game).contents.guide(page.id)?.title ?? page.title;
  return (
    <div className="guides-continue" data-testid="guides-continue">
      <button
        type="button"
        className="touch-button guides-continue-button"
        data-testid="guides-continue-button"
        onClick={() => {
          openPlace({ kind: 'page', guideId: page.id });
        }}
      >
        <UiIcon name="forward" size={18} />
        Continue
      </button>
      <span className="guides-continue-title">
        You last read <strong>{title}</strong>.
      </span>
    </div>
  );
}
