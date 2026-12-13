import { useEffect, useId } from 'react';
import { UiIcon } from '../components/icons';
import {
  closeCompanion,
  companionOffer,
  isCompanion,
  companionStart,
  LEAST_OPACITY,
  openCompanion,
  setClickThrough,
  setCompanionOpacity,
  useCompanion,
  type CompanionView,
} from '../state/companion';
import { notify } from '../state/actions';
import { useAtlas } from '../state/store';
import { currentPlace, openPlace } from './reader';
import { showSection, useTouch } from './state';

/**
 * "Keep on top" (see `state/companion.ts`): its button in the app's
 * window, the note there while presses go through the small window, and
 * the bar at the top of the small window itself.
 */

/** The view of the small window for the section shown in the app's window. */
function viewOf(section: string): CompanionView {
  return section === 'lists' || section === 'guides' ? section : 'map';
}

/** "Keep on top", in the rail of the app's window, where the desktop app offers it. */
export function CompanionButton() {
  const offer = useAtlas(companionOffer);
  const open = useCompanion((s) => s.open);
  const busy = useCompanion((s) => s.busy);
  // The small window itself has none.
  if (!offer || isCompanion()) return null;
  const label = open ? 'Keep on top: the small window is open' : 'Keep on top';
  return (
    <button
      type="button"
      className={
        open
          ? 'touch-round-button touch-rail-tool touch-rail-tool-on'
          : 'touch-round-button touch-rail-tool'
      }
      aria-label="Keep on top"
      title={`${label}. A small window over the game with the map, a list or this page`}
      aria-pressed={open}
      aria-busy={busy}
      data-testid="companion-button"
      onClick={() => {
        if (open) {
          void closeCompanion();
          return;
        }
        const section = useTouch.getState().section;
        const place = currentPlace();
        const view = viewOf(section);
        void openCompanion(
          view,
          view === 'guides' && place.kind === 'page' ? place.guideId : undefined,
        );
      }}
    >
      <UiIcon name="onTop" size={20} />
    </button>
  );
}

/**
 * In the app's window, while presses go through the small window: what
 * stops it, a button and the key. Never hidden while it lasts.
 */
export function ClickThroughNote() {
  const offer = useAtlas(companionOffer);
  const on = useCompanion((s) => s.clickThrough);
  if (!offer || !on) return null;
  return (
    <div className="companion-note" role="status" data-testid="click-through-note">
      <UiIcon name="pointer" size={18} />
      <span>
        Presses go through the small window to the game. Press{' '}
        <kbd className="touch-kbd">{offer.leaveKeys}</kbd> to stop.
      </span>
      <button
        type="button"
        className="touch-button"
        data-testid="click-through-stop"
        onClick={() => {
          void setClickThrough(false);
        }}
      >
        Stop
      </button>
    </div>
  );
}

/**
 * The bar at the top of the small window: how see-through it is, whether
 * presses go through it (with the key that stops it), and closing it. The
 * parts this system does not have are not shown, and the bar says why.
 * It opens at the view it was asked for.
 */
export function CompanionBar() {
  const offer = useAtlas(companionOffer);
  const opacity = useCompanion((s) => s.opacity);
  const through = useCompanion((s) => s.clickThrough);
  const busy = useCompanion((s) => s.busy);
  const slider = useId();
  useOpenAtStart();
  return (
    <header className="companion-bar" data-testid="companion-bar">
      <UiIcon name="onTop" size={18} />
      <span className="companion-bar-title">On top</span>
      {offer?.seeThrough ? (
        <label className="companion-bar-opacity" htmlFor={slider} title="See-through">
          <UiIcon name="eye" size={16} />
          <span className="visually-hidden">See-through</span>
          <input
            id={slider}
            type="range"
            min={Math.round(LEAST_OPACITY * 100)}
            max={100}
            step={5}
            value={Math.round(opacity * 100)}
            aria-valuetext={`${Math.round(opacity * 100)}% solid`}
            data-testid="companion-opacity"
            onChange={(event) => {
              setCompanionOpacity(Number(event.target.value) / 100);
            }}
          />
        </label>
      ) : null}
      {offer?.clickThrough ? (
        <button
          type="button"
          className="touch-icon-button touch-icon-button-small"
          aria-pressed={through}
          aria-label="Let presses go through to the game"
          title={`Let presses go through to the game. Press ${offer.leaveKeys} to stop.`}
          disabled={busy}
          data-testid="companion-click-through"
          onClick={() => {
            void setClickThrough(!through);
          }}
        >
          <UiIcon name="pointer" size={18} />
        </button>
      ) : null}
      <button
        type="button"
        className="touch-icon-button touch-icon-button-small"
        aria-label="Close the small window"
        title="Close the small window"
        data-testid="companion-close"
        onClick={() => {
          void closeCompanion().then((closed) => {
            if (!closed) window.close();
          });
        }}
      >
        <UiIcon name="close" size={18} />
      </button>
      {offer?.whyNot ? (
        <button
          type="button"
          className="touch-icon-button touch-icon-button-small"
          aria-label={`Why some choices are missing: ${offer.whyNot}`}
          title={offer.whyNot}
          data-testid="companion-why-not"
          onClick={() => {
            notify(offer.whyNot ?? '');
          }}
        >
          <UiIcon name="details" size={18} />
        </button>
      ) : null}
    </header>
  );
}

/** Opens the view (and page) the small window was asked for, once the game is shown. */
function useOpenAtStart() {
  const ready = useAtlas((s) => s.game !== null);
  useEffect(() => {
    if (!ready) return;
    const { view, page } = companionStart();
    // After the layout has started its sections over for the game.
    const frame = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        showSection(view);
        if (view === 'guides' && page) openPlace({ kind: 'page', guideId: page });
      });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
    // Once, when the first game is shown.
  }, [ready]);
}
