import { useEffect, useRef, useState } from 'react';
import { UiIcon } from '../components/icons';
import { notify } from '../state/actions';
import {
  bringOfflineSiteBack,
  coveredByApp,
  hostOf,
  inOrder,
  leaveOfflineSite,
  offlineShell,
  placeOf,
  popOutOfflineSite,
  useOfflineView,
  type OfflineShown,
} from '../state/offlineView';

/** How often the area's place is looked at again, for moves no observer hears of (a bar sliding in). */
const LOOK_AGAIN_MS = 400;

/** What the line above the view says in full, when pointed at. */
const ABOUT =
  'Saved with the game. Nothing reaches the internet. A link to a page of the site that was not saved shows a note with Open online; links to other sites open in your browser.';

/**
 * "Offline site" in the reader's page area: a line that says what is shown,
 * with the way back to the app's look, and the area the shell's view stands
 * over (see `offlineView.ts`). The view opens when the area is on screen,
 * follows it as it moves and changes size, is hidden while a menu or dialog
 * of the app stands over it, and closes when the area goes.
 *
 * "Pop out" shows it in a window of its own instead (see `offlineView.ts`):
 * the area then says so, with "Bring it back", which closes the window and
 * shows the page it was on here again.
 */
export function OfflineSiteArea({
  shown,
  backTo,
}: {
  shown: OfflineShown;
  /** The look the reader shows again on Back, as the menu names it. */
  backTo: string;
}) {
  const area = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'opening' | 'open' | 'failed'>('opening');
  const { packId, url } = shown;
  const out = useOfflineView((s) => s.out !== null);
  const [bringing, setBringing] = useState(false);

  useEffect(() => {
    const shell = offlineShell();
    const element = area.current;
    if (!shell || !element || out) return;
    let alive = true;
    let opened = false;
    let last = '';
    const measure = () => {
      if (!alive) return;
      const box = element.getBoundingClientRect();
      const visible = document.visibilityState !== 'hidden' && !coveredByApp(box);
      const place = placeOf(box, window.devicePixelRatio || 1, visible);
      if (!place) return;
      const key = JSON.stringify(place);
      if (key === last) return;
      last = key;
      if (!opened) {
        opened = true;
        void inOrder(() => shell.open(packId, url, place)).then(
          () => {
            if (alive) setState('open');
          },
          (error: unknown) => {
            if (!alive) return;
            setState('failed');
            notify(
              `The offline site could not be opened: ${error instanceof Error ? error.message : String(error)}`,
              'error',
            );
            leaveOfflineSite();
          },
        );
      } else {
        void inOrder(() => shell.place(place)).catch(() => undefined);
      }
    };
    const resized = new ResizeObserver(measure);
    resized.observe(element);
    resized.observe(document.documentElement);
    // A menu or dialog of the app that opens or closes.
    const changed = new MutationObserver(measure);
    changed.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open', 'hidden', 'aria-expanded', 'aria-modal', 'role'],
    });
    window.addEventListener('resize', measure);
    document.addEventListener('visibilitychange', measure);
    const timer = window.setInterval(measure, LOOK_AGAIN_MS);
    measure();
    return () => {
      alive = false;
      resized.disconnect();
      changed.disconnect();
      window.removeEventListener('resize', measure);
      document.removeEventListener('visibilitychange', measure);
      window.clearInterval(timer);
      if (opened) void inOrder(() => shell.close()).catch(() => undefined);
    };
  }, [packId, url, out]);

  return (
    <div
      className="guides-offline"
      data-testid="guides-offline"
      data-out={out ? 'true' : undefined}
    >
      <div className="guides-offline-line">
        <UiIcon name="look" size={18} />
        <span className="guides-offline-words" title={ABOUT}>
          <strong>Offline site</strong> · {hostOf(url)}
          <span className="muted"> Saved with the game. Nothing reaches the internet.</span>
        </span>
        {out ? null : (
          <button
            type="button"
            className="touch-button"
            data-testid="guides-offline-pop-out"
            title="Show the offline site in a window of its own"
            onClick={() => {
              void popOutOfflineSite();
            }}
          >
            <UiIcon name="external" size={18} />
            Pop out
          </button>
        )}
        <button
          type="button"
          className="touch-button"
          data-testid="guides-offline-back"
          onClick={leaveOfflineSite}
        >
          <UiIcon name="back" size={18} />
          Back to {backTo}
        </button>
      </div>
      {out ? (
        <div className="guides-offline-out" data-testid="guides-offline-out">
          <UiIcon name="external" size={28} />
          <p>
            <strong>Shown in its own window</strong>
          </p>
          <p className="muted">
            Links to its pages, and Open in planner, open there while it is open. Closing that
            window shows this page again.
          </p>
          <button
            type="button"
            className="touch-button"
            data-testid="guides-offline-bring-back"
            disabled={bringing}
            onClick={() => {
              setBringing(true);
              void bringOfflineSiteBack().finally(() => {
                setBringing(false);
              });
            }}
          >
            <UiIcon name="undo" size={18} />
            Bring it back
          </button>
        </div>
      ) : (
        <div
          ref={area}
          className="guides-offline-area"
          data-testid="guides-offline-area"
          data-state={state}
        >
          {state === 'opening' ? <p className="muted">Opening the offline site…</p> : null}
        </div>
      )}
    </div>
  );
}
