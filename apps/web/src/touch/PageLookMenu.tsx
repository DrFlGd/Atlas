import { useEffect, useId, useRef, useState } from 'react';
import type { LookChoice } from '@atlas/schema';
import { UiIcon } from '../components/icons';
import { canChangeOwnPages, chooseLook, lookOf, useOwnPages } from '../state/ownPages';
import type { LoadedGame } from '../state/store';

/** The two looks a wiki's pages are shown in, as the menu names them. */
const LOOK_NAMES: readonly { look: LookChoice; name: string; says: string }[] = [
  {
    look: 'wiki',
    name: 'Wiki’s look',
    says: 'The wiki’s own fonts, colours, backgrounds and boxes, as close as the app can show them.',
  },
  {
    look: 'atlas',
    name: 'Atlas look',
    says: 'The app’s own fonts and colours, as every other page.',
  },
];

/**
 * "Atlas look" or "Wiki's look", beside "Page width" in the head of
 * Guides, and in the head on a phone: whether the game's pages are shown
 * in the wiki's own look (see `guideLook.ts`) or the app's. Only for a
 * game whose pack keeps a wiki's look. The person's choice is kept with
 * their own pages, as the page width is, so it stays when the game is
 * built again and travels in a pack file with their pages; without one,
 * the look the site's rules file chose is shown (the wiki's, unless it
 * says otherwise).
 */
export function PageLookMenu({ game }: { game: LoadedGame }) {
  const state = useOwnPages();
  const { look, site, offered } = lookOf(game, state);
  const can = canChangeOwnPages(state);
  const [open, setOpen] = useState(false);
  const menu = useId();
  const root = useRef<HTMLSpanElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    if (!open) return;
    items.current[LOOK_NAMES.findIndex((item) => item.look === look)]?.focus();
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('pointerdown', onDown);
    };
    // Focus the chosen look only when the menu opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  if (!offered) return null;
  const label = `Look of the pages: ${LOOK_NAMES.find((item) => item.look === look)!.name}`;
  return (
    <span
      ref={root}
      className="guides-width guides-look"
      onKeyDown={(event) => {
        if (!open) return;
        const at = items.current.findIndex((item) => item === document.activeElement);
        if (event.key === 'Escape') {
          event.stopPropagation();
          setOpen(false);
          root.current?.querySelector<HTMLButtonElement>('button')?.focus();
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          items.current[(Math.max(at, 0) + 1) % LOOK_NAMES.length]?.focus();
        }
      }}
    >
      <button
        type="button"
        className="touch-icon-button"
        aria-label={label}
        title={can ? label : `${label}. It cannot be changed while the pages cannot be changed.`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menu : undefined}
        data-testid="guides-look"
        data-look={look}
        disabled={!can}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <UiIcon name="look" size={20} />
      </button>
      {open ? (
        <div id={menu} className="guides-width-menu" role="menu" aria-label="Look of the pages">
          {LOOK_NAMES.map((item, n) => (
            <button
              key={item.look}
              ref={(button) => {
                items.current[n] = button;
              }}
              type="button"
              role="menuitemradio"
              aria-checked={item.look === look}
              className="guides-width-item"
              data-testid={`guides-look-${item.look}`}
              onClick={() => {
                chooseLook(item.look);
                setOpen(false);
              }}
            >
              <span className="guides-width-check" aria-hidden="true">
                {item.look === look ? <UiIcon name="check" size={16} /> : null}
              </span>
              <span className="guides-width-words">
                <span className="guides-width-name">
                  {item.name}
                  {item.look === site && site === 'atlas' ? (
                    <span className="guides-width-site"> · the wiki’s rules file chose it</span>
                  ) : null}
                </span>
                <span className="guides-width-says">{item.says}</span>
              </span>
            </button>
          ))}
          <p className="guides-width-note">
            Kept with your own pages. The wiki’s look is for your own use: a pack file leaves it out
            unless you include it.
          </p>
        </div>
      ) : null}
    </span>
  );
}
