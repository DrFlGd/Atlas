import {
  MAX_ORIGINAL_FILES,
  MAX_ORIGINAL_PAGES,
  MAX_ORIGINAL_SHEETS,
  originalPictureFile,
  parseId,
  type OriginalsIndex,
} from '@atlas/schema';
import { FRAME_POLICY, keptAttribute } from '../layoutFrame/frameText';

/**
 * The pure parts of the view "Original page" (see `originalPages.ts` in
 * `@atlas/schema`, and `originalDom.ts`): what of a saved page goes into
 * the frame, where the addresses of its sheets lead, where a press on one
 * of its links goes, and how the list of a wiki's originals grows. No DOM
 * here, so all of it is tested without a browser.
 *
 * The page is shown in a frame of the app's own window, sandboxed without
 * scripts, as the frame a page is laid out in is (see `layoutFrame/`):
 * nothing of the site runs in it, and it loads nothing but the files the
 * pack keeps. Its own policy adds to the layout frame's only the pictures
 * and fonts of the pack (the app's own address, `atlas-pack:` and its
 * Windows and Android form) and pictures written into a sheet (`data:`);
 * the app's own policy, which the frame also has, allows no more.
 */

/** Where the pack's files are served: the app's own address, and the shell's `atlas-pack` protocol. */
const PACK_SOURCES = "'self' data: atlas-pack: http://atlas-pack.localhost";

/**
 * The policy inside the frame of an original page: the layout frame's,
 * with the pack's pictures and fonts, and its videos and their captions
 * for a video the page shows that the game keeps.
 */
export const ORIGINAL_FRAME_POLICY = `${FRAME_POLICY}; img-src ${PACK_SOURCES}; font-src ${PACK_SOURCES}; media-src ${PACK_SOURCES}`;

/** The frame's own document, given as text: empty, with its policy first. */
export const ORIGINAL_FRAME_SHELL = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${ORIGINAL_FRAME_POLICY}"></head><body></body></html>`;

/** The marks an importer writes on a page's links and pictures (see `OriginalPage` in the importer contract). */
export const ORIGINAL_MARKS = {
  target: 'data-link-target',
  section: 'data-link-section',
  picture: 'data-picture',
} as const;

/** Where an element's own style is kept, as the page had it: the frame sets it itself, made harmless. */
export const ORIGINAL_STYLE = 'data-original-style';

/** The longest value of a mark kept. */
const MAX_MARK_CHARS = 2048;

/** Addresses a link may have: on the web, or a part of the page itself. */
const LINK = /^(?:https?:\/\/|#)/iu;

/**
 * Whether an attribute of an element of an original page is kept: as in
 * the layout frame (`keptAttribute`), with the importer's marks and the
 * element's style as the app kept it, and without where a link would open
 * (`target`; the app opens every link itself) or a link that is not to the
 * web or to the page itself.
 */
export function keptOriginalAttribute(element: string, name: string, value: string): boolean {
  const lower = name.toLowerCase();
  if (lower === ORIGINAL_STYLE) return value.length <= MAX_MARK_CHARS * 8;
  if (Object.values(ORIGINAL_MARKS).includes(lower as never)) return value.length <= MAX_MARK_CHARS;
  if (lower === 'target' || lower === 'download' || lower === 'ping') return false;
  if (!keptAttribute(element, name, value)) return false;
  if ((lower === 'href' || lower === 'xlink:href') && !LINK.test(value.trim())) return false;
  return true;
}

/** A picture written into a sheet: kept as it is, as it loads nothing. */
const WRITTEN_PICTURE = /^data:image\/(?:png|gif|jpeg|webp|svg\+xml)[;,]/iu;
/** The longest picture written into a sheet that is kept. */
const MAX_WRITTEN_PICTURE_CHARS = 256 * 1024;

/** The address an address written in a sheet or a style stands for, read against `base`; null for none. */
export function wholeAddress(written: string, base: string): string | null {
  if (written.length === 0 || written.length > 2048) return null;
  try {
    const url = new URL(written, base);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

/**
 * Where an address of a sheet (`url(…)`) leads in the frame: the pack's
 * copy of it (by `kept`, the files of the list by address), a picture
 * written into the sheet, else nothing (`null`, made empty).
 */
export function shownAddress(
  written: string,
  base: string,
  kept: ReadonlyMap<string, string>,
  fileUrl: (file: string) => string,
): string | null {
  if (WRITTEN_PICTURE.test(written)) {
    return written.length <= MAX_WRITTEN_PICTURE_CHARS ? `url(${JSON.stringify(written)})` : null;
  }
  const address = wholeAddress(written, base);
  const file = address ? kept.get(address) : undefined;
  return file ? `url(${JSON.stringify(fileUrl(file))})` : null;
}

/** The addresses a value of CSS names, `url(…)`, as written (an empty one too). */
export function addressesIn(value: string): string[] {
  const out: string[] = [];
  for (const match of value.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/giu)) {
    out.push(match[1] ?? match[2] ?? match[3] ?? '');
  }
  return out;
}

/**
 * Whether a value of CSS, once the frame has read it, names only what it
 * may: addresses of the pack (starting with one of `allowed`) and pictures
 * written into a sheet.
 */
export function onlyAllowedAddresses(value: string, allowed: readonly string[]): boolean {
  if (/image-set\(/iu.test(value)) return false;
  // An address made empty names nothing: its declaration is taken out too.
  return addressesIn(value).every(
    (address) =>
      address !== '' &&
      (WRITTEN_PICTURE.test(address) || allowed.some((start) => address.startsWith(start))),
  );
}

/** The font files a sheet's `@font-face` names, by the type at the end of the address. */
const FONT_TYPE = /\.(woff2|woff|ttf|otf)(?:[?#]|$)/iu;

/**
 * The one file of a font a sheet names to fetch: of the addresses of its
 * `src`, the first WOFF2, else the first of a type the app keeps; null for
 * none.
 */
export function fontToFetch(src: string): string | null {
  const addresses = addressesIn(src);
  return (
    addresses.find((address) => /\.woff2(?:[?#]|$)/iu.test(address)) ??
    addresses.find((address) => FONT_TYPE.test(address)) ??
    null
  );
}

/** Pseudo-classes and elements a page's elements have only as the person uses them, or only drawn. */
const UNMATCHED_PSEUDO =
  /::?(?:hover|focus|focus-within|focus-visible|active|visited|link|any-link|target|checked|before|after|marker|placeholder|selection|first-line|first-letter|backdrop|-webkit-[a-z-]+|-moz-[a-z-]+)(?![a-z-])/giu;

/**
 * A selector of a sheet as the app tests it on a saved page, to tell
 * whether its pictures show there: without the states a page has only as
 * the person uses it (`:hover`, `:focus` and so on) and the parts only
 * drawn (`::before`, `::after`). Null for a selector left empty.
 */
export function testedSelector(selector: string): string | null {
  const parts = selector
    .split(',')
    .map((part) => part.replace(UNMATCHED_PSEUDO, '').trim())
    .filter((part) => part.length > 0)
    .map((part) => (/[\s>+~]$/u.test(part) ? `${part} *` : part));
  return parts.length > 0 ? parts.join(', ') : null;
}

/** Where a press on a link of an original page goes. */
export type OriginalLink =
  /** To a page, a location or another thing of the app, by its id and the section it names. */
  | { kind: 'app'; id: string; section: string | null }
  /** To a page on the web: opened outside the app. */
  | { kind: 'web'; url: string }
  /** To a part of the page itself, by its id. */
  | { kind: 'here'; id: string };

/**
 * Where a press on a link goes: the target the importer marked
 * (`data-link-target`), an id of the app or an address on the web; else
 * the link's own address, on the web or in the page itself. Null for a
 * link that goes nowhere.
 */
export function originalLink(
  target: string | null,
  section: string | null,
  href: string | null,
): OriginalLink | null {
  const marked = target?.trim();
  if (marked) {
    if (/^https?:\/\//iu.test(marked)) return { kind: 'web', url: marked };
    if (parseId(marked)) {
      return { kind: 'app', id: marked, section: section?.trim() ? section.trim() : null };
    }
    return null;
  }
  const address = href?.trim() ?? '';
  if (address.startsWith('#')) {
    const id = decodeURIComponentSafe(address.slice(1));
    return id ? { kind: 'here', id } : null;
  }
  if (/^https?:\/\//iu.test(address)) return { kind: 'web', url: address };
  return null;
}

const decodeURIComponentSafe = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/**
 * The list with the pages of `pages` (guide id and file) in it: each
 * page's file noted again, within `MAX_ORIGINAL_PAGES` pages.
 */
export function withPages(
  index: OriginalsIndex,
  pages: readonly { guideId: string; file: string }[],
): OriginalsIndex {
  const out = { ...index, pages: { ...index.pages } };
  let count = Object.keys(out.pages).length;
  for (const { guideId, file } of pages) {
    if (out.pages[guideId] === undefined) {
      if (count >= MAX_ORIGINAL_PAGES) continue;
      count++;
    }
    out.pages[guideId] = file;
  }
  return out;
}

/**
 * The list with a sheet the game keeps: one with the same address before
 * gives way to it (the site changed it), one with the same text is there
 * already. Within `MAX_ORIGINAL_SHEETS` sheets.
 */
export function withSheet(
  index: OriginalsIndex,
  sheet: { address?: string; file: string },
): OriginalsIndex {
  if (index.sheets.some((one) => one.file === sheet.file && one.address === sheet.address)) {
    return index;
  }
  const sheets = index.sheets.filter(
    (one) =>
      one.file !== sheet.file && (sheet.address === undefined || one.address !== sheet.address),
  );
  if (sheets.length >= MAX_ORIGINAL_SHEETS) return index;
  return {
    ...index,
    sheets: [...sheets, { ...(sheet.address ? { address: sheet.address } : {}), file: sheet.file }],
  };
}

/** The list with the pictures and fonts of `addresses` the sheets name, within `MAX_ORIGINAL_FILES`. */
export function withFiles(index: OriginalsIndex, addresses: Iterable<string>): OriginalsIndex {
  const files = [...index.files];
  const known = new Set(files.map((file) => file.remote));
  for (const remote of addresses) {
    if (files.length >= MAX_ORIGINAL_FILES) break;
    if (known.has(remote) || !/^https?:\/\//iu.test(remote) || remote.length > 2048) continue;
    known.add(remote);
    files.push({ remote, file: originalPictureFile(remote) });
  }
  return files.length === index.files.length ? index : { ...index, files };
}

/** By address, the file the pack keeps of each picture and font the sheets name. */
export const keptByAddress = (index: OriginalsIndex): Map<string, string> =>
  new Map(index.files.map((file) => [file.remote, file.file]));
