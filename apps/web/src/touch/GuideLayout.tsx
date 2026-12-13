import { entryIdOf, type ContentsEntry, type GuideContents } from '@atlas/core';
import type { GuideEntry } from '@atlas/schema';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { UiIcon } from '../components/icons';
import { guideHeadings } from '../markdown';
import { guidesOf } from '../state/guides';
import type { LoadedGame } from '../state/store';
import { GameChip } from './GameSwitcher';
import { OfflineOnlyMark } from './OfflineOnly';
import { entryOfflineOnly } from './offlineOnlyPages';
import { currentMenuWay, currentPlace, openPlace, useReader, type ReaderPlace } from './reader';
import type { SourceView } from './sourceView';
import '../styles/guideLayout.css';

/**
 * The Guide layout of Guides (see `pageLayout.ts` in `@atlas/schema`), for
 * a source whose site has its menu in a bar across the top of its pages:
 *
 * - {@link GuideBar}: the source's menu as a bar across the top, the game
 *   first (the chip that opens the switcher of games), then the sections
 *   at the top of the menu, each opening the pages in it, and "More" for
 *   those the bar has no room for and for "All pages";
 * - {@link GuideAside}: beside the page, its own headings ("On this
 *   page", numbered, the one being read marked) and the other pages of
 *   its section.
 *
 * Which sources are shown so is said by their site's rules file, and
 * changed for each source from the page-look button (`PageLookMenu.tsx`).
 * The wiki layout is the bar beside the page (`GuidesScreen.tsx`).
 */

/** Entries the bar shows before "More", in a wide window. */
export const GUIDE_BAR_ENTRIES = 8;
/** Pages "More in this section" lists at most. */
const SECTION_PAGES = 10;
/** A page has "On this page" from this many headings. */
const HEADINGS_FROM = 2;

/** Where an entry of the menu opens: a section led by its own page that page, else its contents. */
function entryPlace(contents: GuideContents, entry: ContentsEntry): ReaderPlace {
  if (entry.kind === 'page') return { kind: 'page', guideId: entry.guide.id };
  const lead = contents.leadPage(entry.section.id);
  return lead
    ? { kind: 'page', guideId: lead.id }
    : { kind: 'contents', sectionId: entry.section.id };
}

const entryWords = (entry: ContentsEntry) =>
  entry.kind === 'section' ? entry.section.title : entry.guide.title;

/** An entry's words, marked where it is a page kept only in the Offline site (or a section it leads). */
function EntryName({ contents, entry }: { contents: GuideContents; entry: ContentsEntry }) {
  return (
    <>
      {entryWords(entry)}
      {entryOfflineOnly(contents, entry) ? <OfflineOnlyMark /> : null}
    </>
  );
}

/** The ids of the menu's entries above the place shown, and its own. */
function useWayIds(contents: GuideContents): ReadonlySet<string> {
  const reader = useReader();
  const place = currentPlace(reader);
  const id =
    place.kind === 'page' ? place.guideId : place.kind === 'contents' ? place.sectionId : null;
  return useMemo(() => {
    if (!id) return new Set<string>();
    const way = currentMenuWay(reader) ?? contents.trail(id).map(entryIdOf);
    return new Set([...way, id]);
    // The way of the visit shown changes with the visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contents, id, reader.at, reader.visits.length]);
}

/** The source's menu as a bar across the top of Guides (see the top of this file). */
export function GuideBar({
  game,
  view,
  wide,
  children,
}: {
  game: LoadedGame;
  view: SourceView;
  wide: boolean;
  /** What follows the game in the bar and what ends it: the switcher of sources, the search. */
  children?: { sources?: ReactNode; search?: ReactNode };
}) {
  const { contents } = guidesOf(game);
  const top = view.shown ? view.shown.top : contents.top();
  const way = useWayIds(contents);
  const [open, setOpen] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null);
  const menuId = useId();
  useEffect(() => {
    if (open === null) return;
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);
  // A phone shows every entry in a row that scrolls; a wide window the first, then "More".
  const shown = wide ? top.slice(0, GUIDE_BAR_ENTRIES) : top;
  const rest = wide ? top.slice(GUIDE_BAR_ENTRIES) : [];
  const go = (place: ReaderPlace) => {
    setOpen(null);
    openPlace(place);
  };
  const allPages: ReaderPlace = {
    kind: 'all',
    ...(view.shown ? { source: view.shown.gameId } : {}),
  };
  return (
    <nav
      ref={root}
      className="guide-bar"
      aria-label="Sections"
      data-testid="guide-bar"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || open === null) return;
        event.stopPropagation();
        const opener = root.current?.querySelector<HTMLElement>('[aria-expanded="true"]');
        setOpen(null);
        opener?.focus();
      }}
    >
      {wide ? <GameChip className="guide-bar-game" /> : null}
      {wide ? children?.sources : null}
      <ul className="touch-plain-list guide-bar-entries">
        {shown.map((entry) => {
          const id = entryIdOf(entry);
          const here = way.has(id);
          const items = entry.kind === 'section' && wide ? contents.menuItems(id) : [];
          const drops = items.length > 0;
          return (
            <li key={id} className="guide-bar-item">
              <button
                type="button"
                className="guide-bar-entry"
                aria-current={here ? 'true' : undefined}
                aria-haspopup={drops ? 'true' : undefined}
                aria-expanded={drops ? open === id : undefined}
                aria-controls={drops && open === id ? menuId : undefined}
                data-testid="guide-bar-entry"
                data-entry={id}
                onClick={() => {
                  if (drops) setOpen(open === id ? null : id);
                  else go(entryPlace(contents, entry));
                }}
              >
                <span className="guide-bar-entry-name">
                  <EntryName contents={contents} entry={entry} />
                </span>
                {drops ? <UiIcon name="chevronDown" size={14} strokeWidth={2} /> : null}
              </button>
              {drops && open === id ? (
                <div className="guide-bar-menu" id={menuId} data-testid="guide-bar-menu">
                  <BarMenu contents={contents} entry={entry} items={items} way={way} go={go} />
                </div>
              ) : null}
            </li>
          );
        })}
        {wide ? (
          <li className="guide-bar-item">
            <button
              type="button"
              className="guide-bar-entry"
              aria-haspopup="true"
              aria-expanded={open === 'more'}
              aria-controls={open === 'more' ? menuId : undefined}
              aria-current={rest.some((entry) => way.has(entryIdOf(entry))) ? 'true' : undefined}
              data-testid="guide-bar-more"
              onClick={() => {
                setOpen(open === 'more' ? null : 'more');
              }}
            >
              <span className="guide-bar-entry-name">More</span>
              <UiIcon name="chevronDown" size={14} strokeWidth={2} />
            </button>
            {open === 'more' ? (
              <div
                className="guide-bar-menu guide-bar-menu-end"
                id={menuId}
                data-testid="guide-bar-menu"
              >
                <ul className="touch-plain-list">
                  {rest.map((entry) => (
                    <li key={entryIdOf(entry)}>
                      <button
                        type="button"
                        className="guide-bar-row"
                        aria-current={way.has(entryIdOf(entry)) ? 'true' : undefined}
                        data-testid="guide-bar-row"
                        onClick={() => {
                          go(entryPlace(contents, entry));
                        }}
                      >
                        <EntryName contents={contents} entry={entry} />
                      </button>
                    </li>
                  ))}
                  <li className={rest.length > 0 ? 'guide-bar-row-apart' : undefined}>
                    <button
                      type="button"
                      className="guide-bar-row"
                      data-testid="guide-bar-all-pages"
                      onClick={() => {
                        go(allPages);
                      }}
                    >
                      <UiIcon name="bullets" size={16} />
                      All pages
                    </button>
                  </li>
                </ul>
              </div>
            ) : null}
          </li>
        ) : null}
      </ul>
      {wide ? children?.search : null}
    </nav>
  );
}

/** What a section of the bar opens: the section itself, then its pages, a section in it with its own. */
function BarMenu({
  contents,
  entry,
  items,
  way,
  go,
}: {
  contents: GuideContents;
  entry: ContentsEntry;
  items: readonly ContentsEntry[];
  way: ReadonlySet<string>;
  go: (place: ReaderPlace) => void;
}) {
  const row = (item: ContentsEntry, deep = false) => (
    <li key={entryIdOf(item)}>
      <button
        type="button"
        className={deep ? 'guide-bar-row guide-bar-row-deep' : 'guide-bar-row'}
        aria-current={way.has(entryIdOf(item)) ? 'true' : undefined}
        data-testid="guide-bar-row"
        data-entry={entryIdOf(item)}
        onClick={() => {
          go(entryPlace(contents, item));
        }}
      >
        <span className="guide-bar-row-name">
          <EntryName contents={contents} entry={item} />
        </span>
        {item.kind === 'section' && item.pages > 0 ? (
          <span className="touch-figure">{item.pages}</span>
        ) : null}
      </button>
    </li>
  );
  return (
    <ul className="touch-plain-list">
      <li>
        <button
          type="button"
          className="guide-bar-row guide-bar-row-lead"
          data-testid="guide-bar-row-lead"
          onClick={() => {
            go(entryPlace(contents, entry));
          }}
        >
          <span className="guide-bar-row-name">
            <EntryName contents={contents} entry={entry} />
          </span>
          <span className="touch-figure">
            {entry.pages} {entry.pages === 1 ? 'page' : 'pages'}
          </span>
        </button>
      </li>
      {items.flatMap((item) =>
        item.kind === 'section'
          ? [
              row(item),
              ...contents
                .menuItems(item.section.id)
                .slice(0, SECTION_PAGES)
                .map((under) => row(under, true)),
            ]
          : [row(item)],
      )}
    </ul>
  );
}

/** The heading being read: the last one at or above the top of what is shown. */
function useHeadingRead(
  names: readonly string[],
  guideId: string,
): {
  read: string | null;
  anchor: React.RefObject<HTMLElement | null>;
  /** The person opened this heading from the list. */
  chose: (name: string) => void;
} {
  const [read, setRead] = useState<string | null>(null);
  const anchor = useRef<HTMLElement>(null);
  const chosen = useRef<string | null>(null);
  const looks = useRef<() => void>(() => undefined);
  const key = names.join('\n');
  useEffect(() => {
    const listed = new Set(key.split('\n'));
    chosen.current = null;
    const scroller = anchor.current?.closest<HTMLElement>('[data-scroll-root]');
    if (!scroller) return;
    let frame = 0;
    const look = () => {
      const box = scroller.getBoundingClientRect();
      const top = box.top + 80;
      // A page too short to bring a heading to the top: at its end, the
      // heading the person opened is the one read, while it is in view.
      const atEnd = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
      let last: string | null = null;
      for (const heading of scroller.querySelectorAll<HTMLElement>(
        '.guides-page-body [data-section]',
      )) {
        if (!/^H[1-6]$/u.test(heading.tagName) || heading.closest('[hidden]')) continue;
        // A heading the list leaves out is read as part of the one listed above it.
        if (!listed.has(heading.dataset.section ?? '')) continue;
        const at = heading.getBoundingClientRect().top;
        if (at > top) {
          if (!atEnd || at > box.bottom) break;
          if (heading.dataset.section !== chosen.current) continue;
        }
        last = heading.dataset.section ?? null;
      }
      setRead(last);
    };
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(look);
    };
    looks.current = onScroll;
    look();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener('scroll', onScroll);
      looks.current = () => undefined;
    };
  }, [key, guideId]);
  const chose = useCallback((name: string) => {
    chosen.current = name;
    // The page may not move at all: look once more without a scroll.
    looks.current();
  }, []);
  return { read, anchor, chose };
}

/** Beside the page in the Guide layout: its headings, and the other pages of its section. */
export function GuideAside({
  game,
  guide,
  body,
}: {
  game: LoadedGame;
  guide: GuideEntry;
  /** The page's text as shown. */
  body: string;
}) {
  const { contents } = guidesOf(game);
  const headings = useMemo(
    () =>
      guideHeadings(body).filter(
        (heading) => heading.listed && !heading.hidden && heading.words !== '',
      ),
    [body],
  );
  const names = useMemo(() => headings.map((heading) => heading.name), [headings]);
  const { read, anchor, chose } = useHeadingRead(names, guide.id);
  const parent = contents.parentOf(guide.id);
  const siblings = useMemo(
    () =>
      parent
        ? contents
            .menuItems(parent)
            .flatMap((entry) => (entry.kind === 'page' ? [entry.guide] : []))
        : [],
    [contents, parent],
  );
  const section = parent ? contents.section(parent) : undefined;
  // Pages put under a page are that page's.
  const parentName = parent ? (section?.title ?? contents.guide(parent)?.title) : undefined;
  // The pages around this one, where the section has more than fit.
  const at = siblings.findIndex((page) => page.id === guide.id);
  const from = Math.max(0, Math.min(at - 3, siblings.length - SECTION_PAGES));
  const around = siblings.slice(from, from + SECTION_PAGES);
  const top = headings.length > 0 ? Math.min(...headings.map((heading) => heading.level)) : 1;
  const current = read !== null && names.includes(read) ? read : null;
  // The number of each heading of the top level, in order.
  const numbers = new Map(
    headings.filter((heading) => heading.level === top).map((heading, n) => [heading.name, n + 1]),
  );
  return (
    <aside ref={anchor} className="guide-aside" data-testid="guide-aside">
      {headings.length >= HEADINGS_FROM ? (
        <nav className="guide-aside-card" aria-label="On this page" data-testid="on-this-page">
          <h2 className="guide-aside-title">On this page</h2>
          <ol className="touch-plain-list guide-aside-list">
            {headings.map((heading) => {
              const main = heading.level === top;
              return (
                <li key={heading.name}>
                  <button
                    type="button"
                    className={main ? 'guide-aside-row' : 'guide-aside-row guide-aside-row-deep'}
                    aria-current={heading.name === current ? 'location' : undefined}
                    data-testid="on-this-page-entry"
                    data-target-section={heading.name}
                    onClick={() => {
                      chose(heading.name);
                      openPlace({ kind: 'page', guideId: guide.id, section: heading.name });
                    }}
                  >
                    {main ? (
                      <span className="guide-aside-number" aria-hidden="true">
                        {numbers.get(heading.name)}
                      </span>
                    ) : null}
                    <span className="guide-aside-words">{heading.words}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      ) : null}
      {parentName && siblings.length > 1 ? (
        <nav
          className="guide-aside-card"
          aria-label={`More in ${parentName}`}
          data-testid="guide-aside-section"
        >
          <h2 className="guide-aside-title">More in {parentName}</h2>
          <ul className="touch-plain-list guide-aside-list">
            {around.map((page) => (
              <li key={page.id}>
                <button
                  type="button"
                  className="guide-aside-row"
                  aria-current={page.id === guide.id ? 'page' : undefined}
                  data-testid="guide-aside-page"
                  onClick={() => {
                    openPlace({ kind: 'page', guideId: page.id });
                  }}
                >
                  <span className="guide-aside-words">{page.title}</span>
                </button>
              </li>
            ))}
          </ul>
          {section && siblings.length > around.length ? (
            <button
              type="button"
              className="touch-text-button guide-aside-all"
              onClick={() => {
                openPlace({ kind: 'contents', sectionId: section.id });
              }}
            >
              All {siblings.length} pages
            </button>
          ) : null}
        </nav>
      ) : null}
    </aside>
  );
}
