import { useEffect, useId, useRef, useState } from 'react';
import type { PageLayout } from '@atlas/schema';
import { UiIcon } from '../components/icons';
import { desktop, offlineSiteFirstHeld } from '../desktop';
import type { GuideSource } from '../state/guideSources';
import { canChangeOwnPages, chooseLook, lookOf, useOwnPages } from '../state/ownPages';
import { useOriginals } from '../state/originals';
import {
  choosePageLayout,
  packPageLayout,
  pageLayoutOf,
  usePageLayouts,
} from '../state/pageLayoutChoice';
import { leaveOfflineSite, showOfflineSite, useOfflineView } from '../state/offlineView';
import type { LoadedGame } from '../state/store';
import { NOT_HELD, offlineAskOf } from './offlineChoice';
import { LOOK_NAMES } from './lookNames';
import { currentPlace, currentVisit, useReader } from './reader';

/**
 * The two layouts a source's pages are shown in (see `pageLayout.ts` in
 * `@atlas/schema`). They are named by where the menu is, not "wiki" and
 * "guide": those are the types of a source, and either layout shows both.
 */
const LAYOUT_NAMES: readonly { layout: PageLayout; name: string; says: string }[] = [
  {
    layout: 'wiki',
    name: 'Menu beside the page',
    says: 'The menu as a tree of its sections, at the left of the page.',
  },
  {
    layout: 'guide',
    name: 'Menu across the top',
    says: 'The menu in a bar over the page, the page’s headings beside the page, the text wider.',
  },
];

/** The fourth choice: the page in the game's offline copy of its site, shown in the reader. */
const OFFLINE_NAME = {
  name: 'Offline site',
  says: 'The site itself, with its own scripts, from what was saved with the game. Nothing reaches the internet.',
};

/**
 * "Offline site" for the view shown, when the game keeps an offline copy
 * of its site and this app shows it (the desktop app on Windows): the
 * address it opens at, the first of the view's addresses the copy holds
 * (see `offlineChoice.ts`), or why it cannot open (`url` null). Null
 * everywhere else: the choice is not shown.
 */
export interface OfflineChoice {
  packId: string;
  url: string | null;
  /** Why it cannot open, when `url` is null. */
  why: string;
  /** The visit of the reader it is for. */
  visit: number;
}

function useOfflineChoice(game: LoadedGame, source: GuideSource | undefined): OfflineChoice | null {
  const reader = useReader();
  const place = currentPlace(reader);
  const visit = currentVisit(reader);
  const ask = offlineAskOf(game, place, source);
  const key = `${ask.packId}\n${ask.what}\n${ask.urls.join('\n')}`;
  const [found, setFound] = useState<{ key: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!desktop) return;
    let current = true;
    // A view with no address of the site is asked about the game's home, only to know whether there is a copy.
    const urls = ask.urls.length > 0 ? ask.urls : offlineAskOf(game, { kind: 'home' }, source).urls;
    void offlineSiteFirstHeld(ask.packId, urls).then((held) => {
      if (!current) return;
      setFound(held ? { key, url: ask.urls.length > 0 ? held.url : null } : null);
    });
    return () => {
      current = false;
    };
    // The key stands for the ask.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (found?.key !== key) return null;
  return { packId: ask.packId, url: found.url, why: NOT_HELD[ask.what], visit };
}

/**
 * "Atlas look", "Wiki's look" or "Original page", beside "Page width" in
 * the head of Guides, and in the head on a phone: whether the game's pages
 * are shown in the app's look, in the wiki's own look (see `guideLook.ts`)
 * or as the pages the person saved, with the wiki's own style sheets (see
 * `OriginalPage.tsx`; offered where the pack keeps them). Only for a game
 * whose pack keeps a wiki's look. The person's choice is kept with
 * their own pages, as the page width is, so it stays when the game is
 * built again and travels in a pack file with their pages; without one,
 * the look the site's rules file chose is shown (the original page,
 * unless it says otherwise; the wiki's look where the pack keeps no
 * original pages).
 *
 * The same button chooses the layout of the pages of the source shown,
 * where it has a menu: "Menu beside the page" or "Menu across the top" (see
 * `GuideLayout.tsx`). The site's rules file says which a source has at
 * first; the person's choice is kept on this device, for that source
 * (see `pageLayoutChoice.ts`).
 *
 * Where the game keeps an offline copy of its site that this app shows
 * (the desktop app on Windows), "Offline site" shows the view's page of
 * the site in the reader's page area (see `OfflineSiteArea.tsx`): a page,
 * a section's page or the game's home, as `offlineChoice.ts` says. Where
 * the copy holds no address of the view, the choice is shown but cannot
 * be chosen, with why. Any look chosen leaves it.
 */
export function PageLookMenu({
  game,
  source,
  shownSource,
}: {
  game: LoadedGame;
  /** The source shown, where it has a menu: its layout can be chosen. */
  source?: GuideSource | undefined;
  /** The source of the place shown, for "Offline site" (its home, its sections). */
  shownSource?: GuideSource | undefined;
}) {
  const state = useOwnPages();
  const choice = lookOf(game, state);
  const originals = useOriginals();
  // The original pages are offered where the pack keeps some; elsewhere they show in the wiki's look.
  const hasOriginals =
    originals.packId === game.entry.id && Object.keys(originals.index?.pages ?? {}).length > 0;
  const names = LOOK_NAMES.filter((item) => item.look !== 'original' || hasOriginals);
  const look = choice.look === 'original' && !hasOriginals ? 'wiki' : choice.look;
  const site = choice.site === 'original' && !hasOriginals ? 'wiki' : choice.site;
  const lookOffered = choice.offered;
  const layouts = usePageLayouts((s) => s.chosen);
  const layout = source ? pageLayoutOf(source, layouts) : null;
  const siteLayout = source ? packPageLayout(source) : null;
  // The look is kept with the person's own pages; the layout on the device.
  const canLook = canChangeOwnPages(state);
  const offline = useOfflineChoice(game, shownSource ?? source);
  const offlineShown = useOfflineView((s) => s.shown);
  const inOffline =
    offline !== null && offlineShown !== null && offlineShown.visit === offline.visit;
  const offered = lookOffered || layout !== null || offline !== null;
  const can = canLook || layout !== null || offline !== null;
  const shownChoices =
    (lookOffered ? names.length : 0) + (layout !== null ? LAYOUT_NAMES.length : 0);
  const count = shownChoices + (offline ? 1 : 0);
  const [open, setOpen] = useState(false);
  const menu = useId();
  const root = useRef<HTMLSpanElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    if (!open) return;
    (
      items.current.find(
        (item) => item?.getAttribute('aria-checked') === 'true' && !item.disabled,
      ) ?? items.current.find((item) => item && !item.disabled)
    )?.focus();
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);
  if (!offered) return null;
  const label = [
    inOffline
      ? `Look of the pages: ${OFFLINE_NAME.name}`
      : lookOffered
        ? `Look of the pages: ${names.find((item) => item.look === look)!.name}`
        : null,
    layout !== null
      ? `Layout of the pages: ${LAYOUT_NAMES.find((item) => item.layout === layout)!.name}`
      : null,
  ]
    .filter(Boolean)
    .join('. ');
  const first = lookOffered ? names.length : 0;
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
          const step = event.key === 'ArrowDown' ? 1 : count - 1;
          for (let n = 1; n <= count; n++) {
            const next = items.current[(Math.max(at, 0) + step * n) % count];
            if (next && !next.disabled) {
              next.focus();
              break;
            }
          }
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
        data-look={lookOffered ? look : undefined}
        data-layout={layout ?? undefined}
        data-offline={inOffline ? 'shown' : undefined}
        disabled={!can}
        onClick={() => {
          setOpen(!open);
        }}
      >
        <UiIcon name="look" size={20} />
      </button>
      {open ? (
        <div
          id={menu}
          className="guides-width-menu"
          role="menu"
          aria-label="Look and layout of the pages"
        >
          {(lookOffered ? names : []).map((item, n) => (
            <button
              key={item.look}
              ref={(button) => {
                items.current[n] = button;
              }}
              type="button"
              role="menuitemradio"
              aria-checked={item.look === look && !inOffline}
              className="guides-width-item"
              data-testid={`guides-look-${item.look}`}
              disabled={!canLook}
              onClick={() => {
                leaveOfflineSite();
                chooseLook(item.look);
                setOpen(false);
              }}
            >
              <span className="guides-width-check" aria-hidden="true">
                {item.look === look && !inOffline ? <UiIcon name="check" size={16} /> : null}
              </span>
              <span className="guides-width-words">
                <span className="guides-width-name">
                  {item.name}
                  {item.look === site && site !== (hasOriginals ? 'original' : 'wiki') ? (
                    <span className="guides-width-site"> · the wiki’s rules file chose it</span>
                  ) : null}
                </span>
                <span className="guides-width-says">{item.says}</span>
              </span>
            </button>
          ))}
          {lookOffered ? (
            <p className="guides-width-note">
              Kept with your own pages. The wiki’s look and its original pages are for your own use:
              a pack file leaves them out unless you include the wiki’s own look.
            </p>
          ) : null}
          {source && layout !== null
            ? LAYOUT_NAMES.map((item, n) => (
                <button
                  key={item.layout}
                  ref={(button) => {
                    items.current[first + n] = button;
                  }}
                  type="button"
                  role="menuitemradio"
                  aria-checked={item.layout === layout}
                  className={
                    n === 0 && lookOffered
                      ? 'guides-width-item guides-width-item-apart'
                      : 'guides-width-item'
                  }
                  data-testid={`guides-layout-${item.layout}`}
                  onClick={() => {
                    choosePageLayout(source.gameId, item.layout);
                    setOpen(false);
                  }}
                >
                  <span className="guides-width-check" aria-hidden="true">
                    {item.layout === layout ? <UiIcon name="check" size={16} /> : null}
                  </span>
                  <span className="guides-width-words">
                    <span className="guides-width-name">
                      {item.name}
                      {item.layout === siteLayout && siteLayout === 'guide' ? (
                        <span className="guides-width-site"> · the site’s rules file chose it</span>
                      ) : null}
                    </span>
                    <span className="guides-width-says">{item.says}</span>
                  </span>
                </button>
              ))
            : null}
          {layout !== null ? (
            <p className="guides-width-note">
              The layout is kept on this device, for the pages of this source.
            </p>
          ) : null}
          {offline ? (
            <button
              ref={(button) => {
                items.current[shownChoices] = button;
              }}
              type="button"
              role="menuitemradio"
              aria-checked={inOffline}
              className={
                shownChoices > 0 ? 'guides-width-item guides-width-item-apart' : 'guides-width-item'
              }
              data-testid="guides-look-offline"
              disabled={offline.url === null}
              title={offline.url === null ? offline.why : undefined}
              onClick={() => {
                setOpen(false);
                if (offline.url === null) return;
                showOfflineSite({
                  packId: offline.packId,
                  url: offline.url,
                  gameId: game.entry.id,
                  visit: offline.visit,
                  title: game.pack.manifest.title,
                });
              }}
            >
              <span className="guides-width-check" aria-hidden="true">
                {inOffline ? <UiIcon name="check" size={16} /> : null}
              </span>
              <span className="guides-width-words">
                <span className="guides-width-name">{OFFLINE_NAME.name}</span>
                <span className="guides-width-says" data-testid="guides-look-offline-says">
                  {offline.url === null ? offline.why : OFFLINE_NAME.says}
                </span>
              </span>
            </button>
          ) : null}
        </div>
      ) : null}
    </span>
  );
}
