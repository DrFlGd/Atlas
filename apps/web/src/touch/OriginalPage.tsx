import { useEffect, useRef, useState, type ReactNode } from 'react';
import { readOriginalPage, type OriginalPageFile, type OriginalsIndex } from '@atlas/schema';
import { desktop } from '../desktop';
import {
  ownSheetsFor,
  sheetsFor,
  type FrameSheet,
  type KeptSheetText,
} from '../layoutFrame/frameText';
import { showOriginal, type OriginalShowing } from '../originalView/originalDom';
import {
  ORIGINAL_FRAME_SHELL,
  ORIGINAL_MARKS,
  keptByAddress,
  originalLink,
} from '../originalView/originalText';
import { followAppLink } from '../state/checklists';
import { pictureOf } from '../state/guides';
import { useOriginals } from '../state/originals';
import type { LoadedGame } from '../state/store';

/**
 * The view "Original page": a page of a wiki as the person saved it, with
 * the wiki's own style sheets the game keeps, in a frame of the app's own
 * window (see `originalView/`). The frame is sandboxed without scripts, so
 * nothing in it runs; its policy lets it load only the pack's files. The
 * app puts the page into it from outside, made harmless again, sizes it to
 * the page, and catches each press on a link: a link the importer marked
 * opens that page or thing of the app, a web link opens outside the app,
 * and a link to a part of the page goes there. Shows `fallback` (the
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

/** Catches each press on a link of the page, and opens it where it goes. Returns how to stop. */
function catchLinks(doc: Document): () => void {
  const onPress = (event: MouseEvent) => {
    if (event.button > 1) return;
    const link = linkAt(event.target);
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
  return () => {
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
      stops.push(catchLinks(doc), fitHeight(doc, el));
      setState('shown');
    })();
    return () => {
      shown.gone = true;
      for (const stop of stops) stop();
    };
  }, [game, file, revision]);
  if (state === 'failed') return <>{fallback}</>;
  return (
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
}
