import { useEffect, useRef, useState, type ReactNode } from 'react';
import { readOriginalPage, type OriginalPageFile, type OriginalsIndex } from '@atlas/schema';
import { desktop } from '../desktop';
import {
  ownSheetsFor,
  sheetsFor,
  type FrameSheet,
  type KeptSheetText,
} from '../layoutFrame/frameText';
import {
  ATLAS_MARKS_SHEET,
  addAtlasMarks,
  markAt,
  tickAt,
  type MarksOf,
} from '../originalView/atlasMarks';
import { prepareSwitches, switchAt } from '../originalView/atlasSwitches';
import { showOriginal, type OriginalShowing } from '../originalView/originalDom';
import {
  ORIGINAL_FRAME_SHELL,
  ORIGINAL_MARKS,
  keptByAddress,
  originalLink,
} from '../originalView/originalText';
import { goToLocation, setFound } from '../state/actions';
import { followAppLink } from '../state/checklists';
import { entryLocations, showLocationsOnMap } from '../state/mapEntries';
import { notedLocations, useOwnNotes } from '../state/ownNotes';
import { pictureOf } from '../state/guides';
import { pageVideoOf } from '../state/videoPlayer';
import { PageVideos } from '../components/PageVideo';
import { pageVideoRoot, type PageVideoSlot } from '../components/pageVideoRoot';
import { useOriginals } from '../state/originals';
import { useAtlas, type LoadedGame } from '../state/store';

/**
 * The view "Original page": a page of a wiki as the person saved it, with
 * the wiki's own style sheets the game keeps, in a frame of the app's own
 * window (see `originalView/`). The frame is sandboxed without scripts, so
 * nothing in it runs; its policy lets it load only the pack's files. The
 * app puts the page into it from outside, made harmless again, sizes it to
 * the page, and catches each press on a link: a link the importer marked
 * opens that page or thing of the app, a web link opens outside the app,
 * and a link to a part of the page goes there. Tabs and folding sections
 * are switched by the app's own code (see `atlasSwitches.ts`), and the
 * app writes its marks for locations into the page (`atlasMarks.ts`).
 * Shows `fallback` (the
 * app's page) when the original cannot be shown.
 */

/** How long the frame may take to come, in milliseconds. */
const FRAME_MS = 5000;
/** The longest page file and sheet the view reads, in characters. */
const MAX_TEXT_CHARS = 32 * 1024 * 1024;
/** The most sheet texts kept in memory between pages. */
const MAX_CACHED = 48;

/** The texts of the pack's files read, by address. */
const texts = new Map<string, Promise<string | null>>();

/** Reads a file of the pack as text, once while it is kept in memory. */
function textOf(url: string): Promise<string | null> {
  const known = texts.get(url);
  if (known) return known;
  const reading = fetch(url)
    .then(async (answer) => {
      if (!answer.ok) return null;
      const text = await answer.text();
      return text.length > MAX_TEXT_CHARS ? null : text;
    })
    .catch(() => null);
  if (texts.size >= MAX_CACHED) texts.delete(texts.keys().next().value!);
  texts.set(url, reading);
  return reading;
}

/** A page's original, read from its file; null for one that is not here or not in its form. */
async function pageOf(game: LoadedGame, file: string): Promise<OriginalPageFile | null> {
  // A page's file is read afresh: it changes when the page is read again.
  try {
    const answer = await fetch(game.pack.resolveUrl(file), { cache: 'no-store' });
    if (!answer.ok) return null;
    const text = await answer.text();
    return text.length > MAX_TEXT_CHARS ? null : readOriginalPage(JSON.parse(text));
  } catch {
    return null;
  }
}

/** The sheets a page is shown with: those it names that the pack keeps, and its own blocks. */
async function sheetsOf(
  game: LoadedGame,
  index: OriginalsIndex | null,
  page: OriginalPageFile,
): Promise<FrameSheet[]> {
  const linked = new Set(
    page.sheets.flatMap((sheet) => ('address' in sheet ? [sheet.address] : [])),
  );
  // A page that links to none (a page reader handed its parts over): every sheet kept.
  const wanted = (index?.sheets ?? []).filter(
    (sheet) => linked.size === 0 || (sheet.address !== undefined && linked.has(sheet.address)),
  );
  const kept: KeptSheetText[] = [];
  for (const sheet of wanted) {
    const text = await textOf(game.pack.resolveUrl(sheet.file));
    if (text !== null) kept.push({ ...(sheet.address ? { address: sheet.address } : {}), text });
  }
  const own = ownSheetsFor(page.sheets);
  return sheetsFor(page.sheets, kept) ?? (Array.isArray(own) ? own : []);
}

/** The frame's document once it has its policy; null when it did not come. */
function frameReady(frame: HTMLIFrameElement): Promise<Document | null> {
  return new Promise((resolve) => {
    const check = () => {
      const doc = frame.contentDocument;
      // Its policy is in its first document; one the app filled before keeps it.
      const own = frame.dataset.filled === 'true' || doc?.querySelector('meta[http-equiv]');
      if (doc?.readyState === 'complete' && own) {
        frame.removeEventListener('load', check);
        resolve(doc);
      }
    };
    frame.addEventListener('load', check);
    check();
    setTimeout(() => {
      frame.removeEventListener('load', check);
      resolve(null);
    }, FRAME_MS);
  });
}

/** Opens a web address outside the app: the system browser, or a new tab of the browser. */
function openOutside(url: string): void {
  if (desktop) {
    desktop.openExternal(url).catch((error: unknown) => {
      console.error(error);
    });
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** The link an event happened in, in the frame's document (whose elements are of its own window). */
const linkAt = (target: EventTarget | null): Element | null => {
  const el = target as { closest?: (selector: string) => Element | null } | null;
  return typeof el?.closest === 'function' ? el.closest('a, area') : null;
};

/**
 * Catches each press on a link of the page, and opens it where it goes,
 * and each press on a mark of the app's, and each tick changed. Returns
 * how to stop.
 */
function catchLinks(doc: Document, onTick: (id: string, found: boolean) => void): () => void {
  const onPress = (event: MouseEvent) => {
    if (event.button > 1) return;
    const mark = markAt(event.target);
    if (mark) {
      event.preventDefault();
      if (event.type === 'auxclick') return;
      if (mark.kind === 'map') showLocationsOnMap(mark.ids);
      else goToLocation(mark.id);
      return;
    }
    // A tab or a folding section's button: switched by the app.
    if (event.type === 'click' && switchAt(doc, event.target)) {
      event.preventDefault();
      return;
    }
    // A link of a player the app put in the page is in its shadow root: the press is seen from there.
    const link = linkAt(event.composedPath()[0] ?? event.target);
    if (!link) return;
    // Nothing in the frame opens by itself: the app opens it, or nothing does.
    event.preventDefault();
    if (event.type === 'auxclick' && event.button !== 1) return;
    const where = originalLink(
      link.getAttribute(ORIGINAL_MARKS.target),
      link.getAttribute(ORIGINAL_MARKS.section),
      link.getAttribute('href'),
    );
    if (!where) return;
    if (where.kind === 'app') followAppLink(where.id, where.section);
    else if (where.kind === 'web') openOutside(where.url);
    else (doc.getElementById(where.id) ?? doc.getElementsByName(where.id)[0])?.scrollIntoView();
  };
  // A form the page kept as a plain block sends nothing, and the frame allows none.
  const onSubmit = (event: Event) => {
    event.preventDefault();
  };
  doc.addEventListener('click', onPress);
  doc.addEventListener('auxclick', onPress);
  doc.addEventListener('submit', onSubmit, true);
  const onChange = (event: Event) => {
    const tick = tickAt(event.target);
    if (tick) onTick(tick.id, tick.found);
  };
  doc.addEventListener('change', onChange);
  return () => {
    doc.removeEventListener('change', onChange);
    doc.removeEventListener('click', onPress);
    doc.removeEventListener('auxclick', onPress);
    doc.removeEventListener('submit', onSubmit, true);
  };
}

/** Keeps the frame as tall as the page in it. Returns how to stop. */
function fitHeight(doc: Document, frame: HTMLIFrameElement): () => void {
  const fit = () => {
    const height = doc.documentElement.scrollHeight;
    if (height > 0) frame.style.height = `${Math.ceil(height)}px`;
  };
  fit();
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
  observer?.observe(doc.documentElement);
  // A picture or font that comes later changes the page's height.
  doc.addEventListener('load', fit, true);
  void doc.fonts.ready.then(fit).catch(() => undefined);
  return () => {
    observer?.disconnect();
    doc.removeEventListener('load', fit, true);
  };
}

/** What the marks of the app's on a page need from the game. */
function marksOf(game: LoadedGame): MarksOf {
  const { found } = useAtlas.getState();
  const noted = notedLocations(game);
  return {
    locationsOf: (target) =>
      entryLocations(game, target.includes(':guide:') ? 'page' : 'location', target),
    trackable: (id) => game.counter.isTrackable(id),
    found: (id) => found.has(id),
    noted: (id) => noted.has(id),
    nameOf: (id) => game.pack.locations.get(id)?.name ?? 'This location',
  };
}

/** A label before a link on a line of its own: a few words and a colon ("Video:"). */
const LINE_LABEL = /^[^:]{0,40}:$/u;

/**
 * The places of a page for the videos it shows from video sites that the
 * game keeps: each line that holds only a link to one (after a label such
 * as "Video:", if any) has the app's player in place of the link. A link
 * in a sentence stays a link.
 */
function pageVideoSlots(doc: Document, game: LoadedGame): PageVideoSlot[] {
  const slots: PageVideoSlot[] = [];
  for (const link of doc.querySelectorAll('a[href]')) {
    const shown = pageVideoOf(game, link.getAttribute('href') ?? '');
    const line = link.parentElement;
    if (!shown || !line || !['P', 'DIV'].includes(line.tagName)) continue;
    const others = [...line.childNodes].filter((node) => node !== link);
    const label = others
      .map((node) => node.textContent ?? '')
      .join('')
      .trim();
    const onlyText = others.every(
      (node) =>
        node.nodeType === Node.TEXT_NODE ||
        (node.nodeType === Node.ELEMENT_NODE &&
          !(node as Element).matches('a, img, video, iframe') &&
          !(node as Element).querySelector('a, img, video, iframe')),
    );
    if (!onlyText || (label !== '' && !LINE_LABEL.test(label))) continue;
    const root = pageVideoRoot(line);
    if (root) slots.push({ root, shown });
  }
  return slots;
}

/** Adds the app's own sheet to the frame's, for its marks. */
function addMarksSheet(doc: Document): void {
  const view = doc.defaultView;
  if (!view) return;
  try {
    const sheet = new view.CSSStyleSheet();
    sheet.replaceSync(ATLAS_MARKS_SHEET);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
  } catch {
    // Without its sheet, the marks are the browser's own buttons.
  }
}

/** What the frame needs from the game to show a page. */
function showingOf(game: LoadedGame, index: OriginalsIndex | null): OriginalShowing {
  return {
    picture: (id) => (id ? (pictureOf(game, id)?.url ?? null) : null),
    kept: index ? keptByAddress(index) : new Map(),
    fileUrl: (file) => game.pack.resolveUrl(file),
    allowed: [game.pack.resolveUrl('./')],
  };
}

export function OriginalPage({
  game,
  file,
  title,
  fallback,
}: {
  game: LoadedGame;
  /** The file of the page's original (see `originalPages.ts` in `@atlas/schema`). */
  file: string;
  /** The page's title, which names the frame. */
  title: string;
  /** What is shown when the original cannot be: the app's page. */
  fallback: ReactNode;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<'loading' | 'shown' | 'failed'>('loading');
  const revision = useOriginals((s) => s.revision);
  // The page in the frame, once shown: the app's marks are written into it again as they change.
  const [shownDoc, setShownDoc] = useState<Document | null>(null);
  // The videos the page shows that the game keeps, played where their links are.
  const [videoSlots, setVideoSlots] = useState<PageVideoSlot[]>([]);
  const found = useAtlas((s) => s.found);
  const notes = useOwnNotes((s) => s.own);
  useEffect(() => {
    if (shownDoc) addAtlasMarks(shownDoc, marksOf(game));
  }, [shownDoc, game, found, notes]);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const shown = { gone: false };
    const stops: (() => void)[] = [];
    void (async () => {
      const page = await pageOf(game, file);
      const index = useOriginals.getState().index;
      const sheets = page ? await sheetsOf(game, index, page) : [];
      const doc = page && !shown.gone ? await frameReady(el) : null;
      if (shown.gone) return;
      if (!page || !doc) {
        setState('failed');
        return;
      }
      try {
        showOriginal(doc, page, sheets, showingOf(game, index));
      } catch {
        setState('failed');
        return;
      }
      el.dataset.filled = 'true';
      prepareSwitches(doc);
      addMarksSheet(doc);
      stops.push(
        catchLinks(doc, (id, ticked) => {
          // A tick that cannot change goes back: the marks are written again as they are.
          if (!setFound(id, ticked)) addAtlasMarks(doc, marksOf(game));
        }),
        fitHeight(doc, el),
      );
      setVideoSlots(pageVideoSlots(doc, game));
      setShownDoc(doc);
      setState('shown');
    })();
    return () => {
      shown.gone = true;
      for (const stop of stops) stop();
    };
  }, [game, file, revision]);
  if (state === 'failed') return <>{fallback}</>;
  const page = (
    <iframe
      ref={frame}
      className="original-frame"
      // No `allow-scripts`: nothing in the frame runs. Same origin only, so the app can fill it.
      sandbox="allow-same-origin"
      srcDoc={ORIGINAL_FRAME_SHELL}
      title={`${title}, as the wiki showed it`}
      data-testid="original-page"
      data-state={state}
    />
  );
  return (
    <>
      {page}
      {videoSlots.length > 0 ? <PageVideos slots={videoSlots} /> : null}
    </>
  );
}
