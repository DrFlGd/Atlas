import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { buildRowAt, enhanceBuildRows, type RowThing } from '../buildRows';
import {
  appLinkGame,
  appLinkMoment,
  appLinkSection,
  appLinkTarget,
  renderGuideMarkdown,
  revealHiddenText,
} from '../markdown';
import {
  largePictureAt,
  markLargePicture,
  openLargePicture,
  showFileInstead,
} from '../pictureLarge';
import { holdMovingPicture, readMotion } from '../movingPictures';
import { enhanceTables, sortTableAt, type PageSorts } from '../tableSort';
import { showTextColours } from '../textColour';
import { applyLook, type PageLook } from '../guideLook';
import { followAppLink, markdownOptionsFor } from '../state/checklists';
import { useGuideLinks } from '../state/guideLinks';
import { entryLocations, mapEntryOptions, putEntryOnMap, useMapEntries } from '../state/mapEntries';
import { followMapLink, useMapLinks } from '../state/mapLinks';
import { notify } from '../state/actions';
import { desktop, offlineSiteHolds, packFolderOf } from '../desktop';
import { canShowInReader, isOut, showOfflineSite } from '../state/offlineView';
import { currentVisit } from '../touch/reader';
import { PAGE_VIDEO_ATTRIBUTE, TOOL_LINK_ATTRIBUTE } from '../markdown';
import { shownVideo } from '../state/videoPlayer';
import { PageVideos } from './PageVideo';
import { pageVideoRoot, sameSlots, type PageVideoSlot } from './pageVideoRoot';
import { sourceOfEntry } from '../state/guideSources';
import { EntryMenu, type EntryMenuAt } from './EntryMenu';
import { useOwnPages } from '../state/ownPages';
import { useOwnPictures } from '../state/ownPictures';
import { useAtlas } from '../state/store';

/** What a link to a page of the site that is not in the game says, on a guide page. */
export const UNREAD_PAGE = 'This page has not been read yet';

/**
 * Guide Markdown from the pack, rendered safely (see `renderGuideMarkdown`).
 * In-app links are buttons; pressing one acts in the app (a link to a
 * section of a page opens the page there). A web link that names a
 * location of a map the app found is one too (see `mapLinks.ts`): it shows
 * the location, on the map of another game of the title when it is there.
 * Other web links open outside the app as before. Hidden text shows when its button is pressed.
 * On a guide page (`page`) of a game read from a site, a link to a page of
 * it that was not read yet says so (see `MarkdownOptions.unreadPage`).
 * On a page, its tables sort by a column the reader presses (see
 * `tableSort.ts`): the order chosen stays while the page is shown, as it
 * is shown anew when pictures arrive, and goes with another page. With
 * `onAddRow`, a row of a page's table that names something has a button to
 * add it to a build (see `buildRows.ts`). A picture whose file is larger
 * than the page shows it opens in the larger view when pressed, or with
 * Enter or Space (see `pictureLarge.ts`), and so does a picture that
 * moves, whatever its size; one shown on its own and large enough has a
 * small mark in its corner that says so. A picture that moves is shown
 * still, with a Play button, when the system asks for less motion (see
 * `movingPictures.ts`).
 *
 * On a page, its entries on the map have a small map mark (see
 * `markdownEntries.ts` and `mapEntries.ts`): pressed, it shows the entry's
 * location, or a short list of its locations. With "Put entries on the
 * map" on, where Edit locations has room, entries not on the map have a
 * mark that puts one there, linked to its page (`pageId` for an entry
 * that is not a link to a page of its own).
 */
export function MarkdownBody({
  source,
  className,
  page = false,
  pageId,
  entries = true,
  onAddRow,
  look = null,
}: {
  source: string;
  className: string;
  page?: boolean;
  /** The page shown, for an entry of it put on the map. */
  pageId?: string | undefined;
  /** Whether a page's entries on the map are marked: not for a page of a game not shown. */
  entries?: boolean;
  onAddRow?: ((row: RowThing, button: HTMLElement) => void) | undefined;
  /** The wiki's own look the page is shown in (see `guideLook.ts`); null for the app's. */
  look?: PageLook | null;
}) {
  const game = useAtlas((s) => s.game);
  // Pages of other games read with this one can be linked to, once loaded.
  const others = useGuideLinks((s) => s.others);
  // Web links that name a location of a map, and the other maps of the title, once read.
  const mapLinks = useMapLinks((s) => s.links);
  const mapSources = useMapLinks((s) => s.sources);
  // The person's own pages and photos, as they change and as photos are read.
  const own = useOwnPages((s) => s.own);
  const draftPictures = useOwnPages((s) => s.draftPictures);
  const ownPictures = useOwnPictures((s) => s.files);
  // Entries on the map: the links of pages to it, and whether entries are being put there.
  const choices = useGuideLinks((s) => s.links.choices);
  const adding = useMapEntries((s) => s.adding && s.canPut) && pageId !== undefined;
  const [entryMenu, setEntryMenu] = useState<EntryMenuAt | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  // A picture whose file is not here (one to be downloaded later) shows
  // what it is in words; it is tried again when new images are saved.
  const revision = useAtlas((s) => s.tileRevision);
  const [missingAt, setMissingAt] = useState<number | null>(null);
  const sorts = useRef<{ source: string; tables: PageSorts }>({ source, tables: new Map() });
  // The videos the page shows from video sites that the game keeps: played where their links were.
  const [videoSlots, setVideoSlots] = useState<PageVideoSlot[]>([]);
  // After every render: coloured words show their colours, and the page
  // shown anew has its tables sorted as chosen (another page, or the
  // page's text changed, starts in its own order).
  useLayoutEffect(() => {
    // Atlas's own term colours, unless the page is shown in its site's own look.
    if (ref.current) showTextColours(ref.current, !look);
    if (sorts.current.source !== source) sorts.current = { source, tables: new Map() };
    if (page && ref.current) enhanceTables(ref.current, sorts.current.tables);
    if (page && ref.current) {
      if (onAddRow) enhanceBuildRows(ref.current);
      else {
        for (const button of ref.current.querySelectorAll('[data-build-row]')) button.remove();
        for (const table of ref.current.querySelectorAll('[data-build-rows]')) {
          table.removeAttribute('data-build-rows');
        }
      }
    }
    // The wiki's own look, set again after every render (taken off for the app's).
    if (ref.current) applyLook(ref.current, look);
  });
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const onError = (event: Event) => {
      const img = event.target;
      if (!(img instanceof HTMLImageElement)) return;
      const frame = img.closest('.guide-picture');
      if (!frame || !root.contains(frame)) return;
      // Its copy for pages is not here: its file, when that is.
      if (showFileInstead(img)) return;
      frame.setAttribute('data-missing', '');
      const words = document.createElement('span');
      words.className = 'picture-alt';
      // A small picture in the line of text is only its words when it is not here.
      const inLine = frame.classList.contains('inline');
      words.textContent = inLine
        ? img.alt
        : img.alt
          ? `${img.alt} (picture not downloaded)`
          : 'Picture not downloaded';
      img.replaceWith(words);
      setMissingAt(revision);
    };
    // A picture shown at twice its own size or more keeps sharp pixels (see the guide styles).
    const markUpscaled = (img: HTMLImageElement) => {
      if (img.naturalWidth > 0 && img.width >= img.naturalWidth * 2) {
        img.setAttribute('data-upscaled', '');
      }
    };
    // A GIF is read once to learn whether it moves: one that does opens large too.
    const lookAt = (img: HTMLImageElement) => {
      markUpscaled(img);
      markLargePicture(img);
      void readMotion(img).then((motion) => {
        if (motion?.moves) markLargePicture(img);
      });
      void holdMovingPicture(img);
    };
    const onLoad = (event: Event) => {
      if (event.target instanceof HTMLImageElement) lookAt(event.target);
    };
    for (const img of root.querySelectorAll('.guide-picture img')) {
      if (img instanceof HTMLImageElement && img.complete) lookAt(img);
    }
    // The size pictures are shown at changes with the window's: whether
    // they open large and have a corner mark is looked at again.
    let frame = 0;
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        for (const img of root.querySelectorAll('.guide-picture img')) {
          if (img instanceof HTMLImageElement) markLargePicture(img);
        }
      });
    };
    // An image's error and load do not bubble; they are seen on the way down.
    root.addEventListener('error', onError, true);
    root.addEventListener('load', onLoad, true);
    window.addEventListener('resize', onResize);
    return () => {
      root.removeEventListener('error', onError, true);
      root.removeEventListener('load', onLoad, true);
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(frame);
    };
  });
  const html = useMemo(
    () =>
      renderGuideMarkdown(
        source,
        game
          ? {
              ...markdownOptionsFor(game),
              ...(page && game.pack.data.guides.some((guide) => guide.source)
                ? { unreadPage: UNREAD_PAGE }
                : {}),
              ...(page && entries ? { mapEntries: mapEntryOptions(game, adding) } : {}),
            }
          : {},
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      source,
      game,
      page,
      others,
      own,
      draftPictures,
      ownPictures,
      mapLinks,
      mapSources,
      choices,
      adding,
      entries,
    ],
  );
  // The lines of the page that hold a video kept: found once the page is in place, before it is painted.
  useLayoutEffect(() => {
    const root = ref.current;
    const found: PageVideoSlot[] = [];
    if (root && game) {
      for (const host of root.querySelectorAll(`[${PAGE_VIDEO_ATTRIBUTE}]`)) {
        const shown = shownVideo(game, host.getAttribute(PAGE_VIDEO_ATTRIBUTE) ?? '');
        const shadow = shown ? pageVideoRoot(host) : null;
        if (shown && shadow) found.push({ root: shadow, shown });
      }
    }
    // The page's HTML is set outside React's tree: the players follow it here, before it shows.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setVideoSlots((before) => (sameSlots(before, found) ? before : found));
  }, [html, game, missingAt, revision]);
  const body = (
    <div
      ref={ref}
      key={missingAt === null || missingAt === revision ? 'shown' : revision}
      className={className}
      onClick={(event) => {
        // An entry's mark: its location, its locations, or putting it on the map.
        const mark =
          event.target instanceof Element
            ? event.target.closest<HTMLElement>('[data-map-entry], [data-map-add]')
            : null;
        if (mark && game && event.currentTarget.contains(mark)) {
          event.preventDefault();
          const add = mark.getAttribute('data-map-add');
          if (add !== null) {
            const guideId = mark.getAttribute('data-map-add-page') ?? pageId;
            if (guideId) putEntryOnMap({ name: add, guideId });
            return;
          }
          const ids = entryLocations(
            game,
            mark.getAttribute('data-map-entry-kind') ?? 'location',
            mark.getAttribute('data-map-entry') ?? '',
          );
          const label = mark.getAttribute('data-map-label') ?? 'This entry';
          if (ids.length === 0) notify(`${label} is not on the map any more.`);
          else if (ids.length === 1) followAppLink(ids[0]!);
          else setEntryMenu({ ids, label, anchor: mark.getBoundingClientRect(), mark });
          return;
        }
        const row = page && onAddRow ? buildRowAt(event.target, event.currentTarget) : null;
        if (row && onAddRow) {
          event.preventDefault();
          const button = (event.target as Element).closest<HTMLElement>('[data-build-row]');
          if (button) onAddRow(row, button);
          return;
        }
        if (page && sortTableAt(event.target, event.currentTarget, sorts.current.tables)) {
          event.preventDefault();
          return;
        }
        // A link to a tool of the game's site (a planner): the game's offline
        // copy of the site where it holds the page (desktop, Windows), shown in
        // the reader's page area (or its window of its own, while that is
        // open), else the system browser, as any web link. While the window is
        // open, any web link to a page the copy holds goes there too.
        const tool =
          event.target instanceof Element
            ? event.target.closest<HTMLAnchorElement>(
                isOut() ? 'a[href^="http"]' : `a[href][${TOOL_LINK_ATTRIBUTE}]`,
              )
            : null;
        if (tool && game && desktop && event.currentTarget.contains(tool)) {
          event.preventDefault();
          const bridge = desktop;
          const url = tool.href;
          const owner = pageId ? sourceOfEntry(game, pageId) : undefined;
          const packId = packFolderOf((owner?.pack ?? game.pack).baseUrl.href) ?? game.entry.id;
          const gameId = game.entry.id;
          const title = tool.textContent.trim() || game.pack.manifest.title;
          void offlineSiteHolds(packId, url)
            .then((holds) => {
              // Shown in the reader, over its page area, for the visit shown: Back leaves it.
              if (holds && (isOut() || canShowInReader())) {
                showOfflineSite({ packId, url, gameId, visit: currentVisit(), title });
                return;
              }
              return bridge.openExternal(url);
            })
            .catch((error: unknown) => {
              console.error(error);
            });
          return;
        }
        // A picture whose file is larger than shown: the larger view.
        const large = largePictureAt(event.target);
        if (large) {
          event.preventDefault();
          openLargePicture(large);
          return;
        }
        // "Show hidden text": shown in place, until the text is rendered again.
        if (revealHiddenText(event.target, event.currentTarget)) {
          event.preventDefault();
          event.stopPropagation();
          // A picture it showed now has a size: a later press opens it large.
          for (const img of event.currentTarget.querySelectorAll('.guide-picture img')) {
            if (img instanceof HTMLImageElement) markLargePicture(img);
          }
          return;
        }
        const id = appLinkTarget(event.target);
        if (!id) return;
        event.preventDefault();
        // A location of a map of another game of the title: that game opens, at the location.
        const other = appLinkGame(event.target);
        if (other) void followMapLink(other, id);
        else followAppLink(id, appLinkSection(event.target), appLinkMoment(event.target));
      }}
      onKeyDown={(event) => {
        const large = largePictureAt(event.target);
        if (large && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          openLargePicture(large);
        }
      }}
      // markdown-it runs with raw HTML disabled, so this holds only renderer-made tags.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
  return (
    <>
      {body}
      {videoSlots.length > 0 ? <PageVideos slots={videoSlots} /> : null}
      {entryMenu ? (
        <EntryMenu
          at={entryMenu}
          onClose={() => {
            setEntryMenu(null);
          }}
        />
      ) : null}
    </>
  );
}
