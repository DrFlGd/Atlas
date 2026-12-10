import type { ShownVideo } from '../state/guides';
import videosSheet from '../styles/videos.css?inline';

/**
 * The places of a page where a video it shows from a video site is played
 * (see `PageVideo.tsx`): a shadow root of the line that held the link,
 * with the player's own sheets.
 */

/** The few rules of the app's own the player needs besides its sheet. */
const BASE_SHEET = `
:host { display: block; margin: 8px 0 16px; color: var(--atlas-text); font: inherit; text-align: start; }
*, *::before, *::after { box-sizing: border-box; }
button, select { font: inherit; }
a { color: var(--atlas-accent); }
.muted { color: var(--atlas-muted); }
.small { font-size: 12.5px; }
.video-player { margin: 0; }
.touch-button { display: inline-flex; flex: none; align-items: center; justify-content: center; gap: 8px; min-height: 38px; padding: 0 12px; border: 1px solid var(--atlas-border-strong); border-radius: 12px; background: var(--atlas-surface-raised); color: var(--atlas-text); font-size: 14px; font-weight: 500; cursor: pointer; }
.touch-button:disabled { opacity: 0.5; }
.ui-icon { flex: none; display: block; }
h2 { margin: 0 0 4px; font-size: 14px; }
ol { margin: 0; padding: 0; list-style: none; }
`;

/**
 * In a page shown as its site showed it (a frame where nothing runs), the
 * player stands on the app's own surface, in the app's theme, and the
 * browser's own controls, which such a frame would add, are not shown.
 */
const FRAME_SHEET = `
:host { padding: 12px; border-radius: 12px; background: var(--atlas-surface); color: var(--atlas-text); font-family: system-ui, sans-serif; font-size: 14px; line-height: 1.4; }
video::-webkit-media-controls, video::-webkit-media-controls-enclosure { display: none !important; }
`;

/** The variables of the app's theme the player's sheets use. */
const THEME_VARIABLES = [
  ...new Set(
    [...`${videosSheet}${BASE_SHEET}${FRAME_SHEET}`.matchAll(/var\((--atlas-[a-z0-9-]+)/gu)].map(
      (m) => m[1]!,
    ),
  ),
];

const sheets = new WeakMap<object, CSSStyleSheet[]>();

/** The player's own sheets for a document's window (a frame's window makes its own). */
function ownSheets(view: Window & typeof globalThis, frame: boolean): CSSStyleSheet[] {
  const known = sheets.get(view);
  if (known) return known;
  const made = (frame ? [BASE_SHEET, videosSheet, FRAME_SHEET] : [BASE_SHEET, videosSheet]).map(
    (text) => {
      const sheet = new view.CSSStyleSheet();
      sheet.replaceSync(text);
      return sheet;
    },
  );
  sheets.set(view, made);
  return made;
}

/** The theme's variables as the app's window has them now, for a document of a frame. */
function themeSheet(view: Window & typeof globalThis): CSSStyleSheet {
  const style = getComputedStyle(document.documentElement);
  const sheet = new view.CSSStyleSheet();
  sheet.replaceSync(
    `:host { ${THEME_VARIABLES.map((name) => {
      const value = style.getPropertyValue(name).trim();
      return value && !/[;{}]/u.test(value) ? `${name}: ${value};` : '';
    }).join(' ')} color-scheme: ${style.colorScheme || 'normal'}; }`,
  );
  return sheet;
}

/**
 * The sheets of the player in a document: in another document than the
 * app's (a frame), with the theme's variables as the app has them now.
 */
function sheetsFor(doc: Document): CSSStyleSheet[] {
  const view = doc.defaultView;
  if (!view) return [];
  try {
    const frame = doc !== document;
    const own = ownSheets(view, frame);
    return frame ? [themeSheet(view), ...own] : own;
  } catch {
    // Without its sheets the player still plays, in the browser's own look.
    return [];
  }
}

/** The shadow root of a line of a page that holds a video's link: made once, with the player's sheets. */
export function pageVideoRoot(host: Element): ShadowRoot | null {
  try {
    const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    const wanted = sheetsFor(host.ownerDocument);
    if (wanted.length > 0) root.adoptedStyleSheets = wanted;
    return root;
  } catch {
    return null;
  }
}

/** A place for a player in a page, and the video it plays. */
export interface PageVideoSlot {
  root: ShadowRoot;
  shown: ShownVideo;
}

/** Whether two lists of places hold the same players in the same places. */
export const sameSlots = (a: readonly PageVideoSlot[], b: readonly PageVideoSlot[]): boolean =>
  a.length === b.length &&
  a.every((slot, index) => slot.root === b[index]!.root && slot.shown === b[index]!.shown);
