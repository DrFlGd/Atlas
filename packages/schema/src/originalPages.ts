import { WIKI_LOOK_DIR } from './wikiLook';

/**
 * The original pages of a wiki (optional): each page as the person saved
 * it, for the view "Original page", which shows it with the wiki's own
 * style sheets in a closed frame where nothing of the site runs (see
 * `originalView/` in the web app). For the person's own use, as the wiki's
 * look is: kept with the look, in the pack's `look/` folder
 * ({@link WIKI_LOOK_DIR}), so a pack file carries them only when the person
 * ticks "Include the wiki's own look".
 *
 * - `look/originals.json` ({@link ORIGINALS_FILE}): which file holds the
 *   original of which page, the style sheets the pages use, and the
 *   pictures and fonts those sheets name ({@link OriginalsIndex}).
 * - `look/o-<id>.json`: one page ({@link OriginalPageFile}), its HTML made
 *   harmless by the app when it kept it (no scripts, frames, forms, events
 *   or loaded addresses), cut to its article and the elements around it,
 *   and the sheets it names, in its order.
 * - `look/s-<id>.css`: one style sheet as the site served it, its
 *   `@import`s taken out and each address in it written out whole.
 * - `look/p-<id>.png` and `look/f-<id>.woff2` (`.woff`, `.ttf`, `.otf`):
 *   the pictures (drawn again as PNG) and fonts the sheets name, fetched by
 *   the app as it fetches the look's own (see `lookFiles.ts`).
 *
 * The app reads every one of them as data from a site: it makes a page
 * harmless again before it shows it, and an address of a sheet is shown
 * only when it is one of these files or a picture written into the sheet.
 */

/** The file that lists a wiki's original pages and what they use. */
export const ORIGINALS_FILE = `${WIKI_LOOK_DIR}/originals.json`;
/** The version of the list written here. */
export const ORIGINALS_VERSION = 1;
/** The most pages whose originals one wiki keeps. */
export const MAX_ORIGINAL_PAGES = 20_000;
/** The most style sheets the originals of one wiki use. */
export const MAX_ORIGINAL_SHEETS = 500;
/** The most pictures and fonts the sheets of one wiki's originals name. */
export const MAX_ORIGINAL_FILES = 4_000;
/** One page or one sheet at most, in characters. */
export const MAX_ORIGINAL_TEXT_CHARS = 8 * 1024 * 1024;
/** All the pictures and fonts of the sheets of one wiki's originals at most, in bytes. */
export const MAX_ORIGINAL_BYTES = 512 * 1024 * 1024;

/** The name of the file of a page's original, of a sheet, of a picture or of a font. */
const PAGE_FILE = /^look\/o-[a-z0-9]{1,40}\.json$/u;
const SHEET_FILE = /^look\/s-[a-z0-9]{1,40}\.css$/u;
const SHEET_PICTURE_FILE = /^look\/[pf]-[a-z0-9]{1,40}\.(?:png|woff2|woff|ttf|otf)$/u;

/** Whether `name` is the name of a page's original. */
export const isOriginalPageFile = (name: string): boolean => PAGE_FILE.test(name);
/** Whether `name` is the name of a kept sheet of the originals. */
export const isOriginalSheetFile = (name: string): boolean => SHEET_FILE.test(name);
/** Whether `name` is the name of a picture or font a sheet names. */
export const isOriginalPictureFile = (name: string): boolean => SHEET_PICTURE_FILE.test(name);

/** A short hash of a text, in lower case letters and digits, for the names of files. */
export function originalHash(text: string): string {
  let a = 2166136261;
  let b = 5381;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619) >>> 0;
    b = (Math.imul(b, 33) ^ code) >>> 0;
  }
  return `${a.toString(36)}${b.toString(36)}`;
}

/** The file the original of the page `guideId` is kept in. */
export const originalPageFile = (guideId: string): string =>
  `${WIKI_LOOK_DIR}/o-${originalHash(guideId)}.json`;
/** The file a sheet of the originals is kept in, by its text. */
export const originalSheetFile = (text: string): string =>
  `${WIKI_LOOK_DIR}/s-${originalHash(text)}.css`;

/** The font types a sheet's file is kept as, by the end of its address. */
const FONT_END = /\.(woff2|woff|ttf|otf)$/iu;

/**
 * The file a picture or font a sheet names is kept in, by its address: a
 * font by the type its address ends with, anything else as a picture
 * (drawn again as PNG). The same names as the look's own files, so one
 * picture the look and a sheet both use is kept once.
 */
export function originalPictureFile(address: string): string {
  const path = address.split(/[?#]/u)[0] ?? '';
  const font = FONT_END.exec(path);
  return font
    ? `${WIKI_LOOK_DIR}/f-${originalHash(address)}.${font[1]!.toLowerCase()}`
    : `${WIKI_LOOK_DIR}/p-${originalHash(address)}.png`;
}

/** A style sheet a page names, in its order: one it links to, by address, or a block of its own. */
export type OriginalSheetRef =
  { address: string; media?: string } | { text: string; media?: string };

/** One page's original, as `look/o-<id>.json` holds it. */
export interface OriginalPageFile {
  version: number;
  /** The page's address on the site. */
  url: string;
  /** The page's HTML, made harmless and cut to its article and the elements around it. */
  html: string;
  /** The sheets it names, in its order; none for a page whose reader handed its parts over. */
  sheets: OriginalSheetRef[];
}

/** A kept sheet of the originals: its address (none for one a reader handed over) and its file. */
export interface OriginalSheet {
  address?: string;
  file: string;
}

/** A picture or font the sheets name: its address and its file. */
export interface OriginalFile {
  remote: string;
  file: string;
}

/** What `look/originals.json` holds. */
export interface OriginalsIndex {
  version: number;
  /** By guide id, the file of its page's original. */
  pages: Record<string, string>;
  /** The sheets the game keeps, in the order kept. */
  sheets: OriginalSheet[];
  /** The pictures and fonts the sheets name. */
  files: OriginalFile[];
}

/** An empty list. */
export const emptyOriginals = (): OriginalsIndex => ({
  version: ORIGINALS_VERSION,
  pages: {},
  sheets: [],
  files: [],
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** An address on the web: `https`, or `http` (a test's own server). */
const WEB_ADDRESS = /^https?:\/\/[^\s/?#@]+(?:[/?#]\S*)?$/iu;

const address = (value: unknown): string | null =>
  typeof value === 'string' && value.length <= 2048 && WEB_ADDRESS.test(value) ? value : null;

/**
 * The list as the app reads it: tolerantly, each entry on its own, one not
 * in its form left out; null for a file that is not a list of a version
 * this app reads. Never throws.
 */
export function readOriginalsIndex(value: unknown): OriginalsIndex | null {
  if (!isRecord(value) || value.version !== ORIGINALS_VERSION) return null;
  const out = emptyOriginals();
  let pages = 0;
  for (const [id, file] of Object.entries(isRecord(value.pages) ? value.pages : {})) {
    if (pages >= MAX_ORIGINAL_PAGES) break;
    if (id.length === 0 || id.length > 200 || typeof file !== 'string') continue;
    if (!isOriginalPageFile(file)) continue;
    out.pages[id] = file;
    pages++;
  }
  for (const entry of Array.isArray(value.sheets) ? (value.sheets as unknown[]) : []) {
    if (out.sheets.length >= MAX_ORIGINAL_SHEETS) break;
    if (!isRecord(entry) || typeof entry.file !== 'string') continue;
    if (!isOriginalSheetFile(entry.file)) continue;
    const at = entry.address === undefined ? undefined : address(entry.address);
    if (at === null) continue;
    out.sheets.push({ ...(at ? { address: at } : {}), file: entry.file });
  }
  const files = new Set<string>();
  for (const entry of Array.isArray(value.files) ? (value.files as unknown[]) : []) {
    if (out.files.length >= MAX_ORIGINAL_FILES) break;
    if (!isRecord(entry) || typeof entry.file !== 'string') continue;
    const remote = address(entry.remote);
    if (!remote || !isOriginalPictureFile(entry.file) || files.has(entry.file)) continue;
    files.add(entry.file);
    out.files.push({ remote, file: entry.file });
  }
  return out;
}

/** A page's original as the app reads it; null for one not in its form. Never throws. */
export function readOriginalPage(value: unknown): OriginalPageFile | null {
  if (!isRecord(value) || value.version !== ORIGINALS_VERSION) return null;
  const url = address(value.url);
  if (!url || typeof value.html !== 'string' || value.html.length > MAX_ORIGINAL_TEXT_CHARS) {
    return null;
  }
  const sheets: OriginalSheetRef[] = [];
  for (const entry of Array.isArray(value.sheets) ? (value.sheets as unknown[]) : []) {
    if (sheets.length >= MAX_ORIGINAL_SHEETS || !isRecord(entry)) continue;
    const media =
      typeof entry.media === 'string' && entry.media.length <= 500 ? { media: entry.media } : {};
    if (typeof entry.text === 'string' && entry.text.length <= MAX_ORIGINAL_TEXT_CHARS) {
      sheets.push({ text: entry.text, ...media });
      continue;
    }
    const at = address(entry.address);
    if (at) sheets.push({ address: at, ...media });
  }
  return { version: ORIGINALS_VERSION, url, html: value.html, sheets };
}
