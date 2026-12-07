import {
  MAX_ORIGINAL_FILES,
  MAX_ORIGINAL_SHEETS,
  MAX_ORIGINAL_TEXT_CHARS,
  ORIGINALS_VERSION,
  type OriginalPageFile,
  type OriginalSheetRef,
} from '@atlas/schema';
import { baseOf, pageSheetsOf } from '../layoutFrame/frame';
import { defangSheet, elementFate, pictureBox, type FrameSheet } from '../layoutFrame/frameText';
import {
  ORIGINAL_MARKS,
  ORIGINAL_STYLE,
  addressesIn,
  fontToFetch,
  keptOriginalAttribute,
  onlyAllowedAddresses,
  shownAddress,
  testedSelector,
  wholeAddress,
} from './originalText';

/**
 * The parts of the view "Original page" that need a document (see
 * `originalText.ts` for the rules): a page made harmless before it is
 * kept, the pictures and fonts its sheets show, and the page put into its
 * frame.
 *
 * A page is always parsed by the app's `DOMParser`, which runs and loads
 * nothing, and made harmless twice: when it is kept, and again each time
 * it is shown, so a page a pack file carried is read as data from a site
 * too.
 */

/**
 * Makes the elements of `root` harmless, in place: an element that runs,
 * loads or shows another page taken out with what it holds, a form made a
 * plain `div`, and of each element only the attributes
 * `keptOriginalAttribute` keeps. Its own `style` is kept as the page had
 * it in `data-original-style`, which the frame sets itself, made harmless.
 */
export function cleanOriginal(root: Element): void {
  const elements = [root, ...Array.from(root.getElementsByTagName('*'))];
  for (const el of elements) {
    if (el !== root && !root.contains(el)) continue;
    const name = el.localName;
    const fate = elementFate(name, (attribute) => el.getAttribute(attribute));
    if (fate === 'remove') {
      el.remove();
      continue;
    }
    let style = el.getAttribute('style') ?? el.getAttribute(ORIGINAL_STYLE);
    for (const attribute of Array.from(el.attributes)) {
      if (!keptOriginalAttribute(name, attribute.name, attribute.value)) {
        el.removeAttribute(attribute.name);
      }
    }
    // A picture without its file keeps the size it states, so the page keeps its shape.
    if (name === 'img' && !el.hasAttribute(ORIGINAL_MARKS.picture)) {
      const box = pictureBox({
        width: el.getAttribute('width'),
        height: el.getAttribute('height'),
        style,
      });
      if (box) style = style ? `${style}; ${box}` : box;
    }
    if (style && style.length <= 16_384) el.setAttribute(ORIGINAL_STYLE, style);
    else el.removeAttribute(ORIGINAL_STYLE);
    if (fate === 'div') {
      const div = el.ownerDocument.createElement('div');
      for (const attribute of Array.from(el.attributes)) {
        div.setAttribute(attribute.name, attribute.value);
      }
      div.append(...Array.from(el.childNodes));
      el.replaceWith(div);
    }
  }
}

/** A page as the app keeps it: the text of its file, and its document, for its sheets' pictures. */
export interface KeptOriginal {
  text: string;
  sheets: OriginalSheetRef[];
  doc: Document;
}

/**
 * A page an importer handed over (see `OriginalPage` in the importer
 * contract), as the app keeps it: its sheets by address, and its own
 * blocks, in their order; of the rest only its `<html>` and `<body>` with
 * what the body holds, made harmless. Null for one that is not a page or
 * is too large.
 */
export function keptOriginal(html: string, url: string): KeptOriginal | null {
  if (typeof html !== 'string' || html.length > MAX_ORIGINAL_TEXT_CHARS) return null;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const base = baseOf(doc, url);
  const sheets = pageSheetsOf(doc, url).slice(0, MAX_ORIGINAL_SHEETS);
  // Links are kept whole, so they lead where they did once the page is away from its site.
  for (const link of Array.from(doc.querySelectorAll('a[href], area[href]'))) {
    const href = link.getAttribute('href') ?? '';
    if (href.trim().startsWith('#')) continue;
    let whole: string | null = null;
    try {
      const url = new URL(href, base);
      if (url.protocol === 'https:' || url.protocol === 'http:') whole = url.href;
    } catch {
      // Not an address: the link leads nowhere.
    }
    if (whole && whole.length <= 2048) link.setAttribute('href', whole);
    else link.removeAttribute('href');
  }
  doc.head.replaceChildren();
  cleanOriginal(doc.documentElement);
  const file: OriginalPageFile = {
    version: ORIGINALS_VERSION,
    url,
    html: `<!doctype html>${doc.documentElement.outerHTML}`,
    sheets,
  };
  const text = JSON.stringify(file);
  return text.length > MAX_ORIGINAL_TEXT_CHARS ? null : { text, sheets, doc };
}

/** A rule of a sheet as the app reads it, by what it has. */
type ReadRule = CSSRule & {
  style?: CSSStyleDeclaration;
  cssRules?: CSSRuleList;
  selectorText?: string;
};

/** Whether `selector` finds an element in one of `docs`. */
function shows(selector: string, docs: readonly Document[]): boolean {
  const tested = testedSelector(selector);
  if (!tested) return false;
  for (const doc of docs) {
    try {
      if (doc.querySelector(tested)) return true;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * The pictures and fonts the sheets of kept pages show, by address, to
 * fetch: of each sheet (read against its own address, a block against its
 * page's), the pictures of the rules that find an element of one of the
 * pages `docs`, and one file of each font it has; with the pictures of the
 * elements' own styles. At most `most`. The sheets are read by the app's
 * own window into sheets it never uses, so nothing of them loads.
 */
export function shownFiles(
  sheets: readonly { text: string; base: string }[],
  docs: readonly { doc: Document; base: string }[],
  most = MAX_ORIGINAL_FILES,
): string[] {
  const found = new Set<string>();
  const add = (written: string, base: string) => {
    const address = wholeAddress(written, base);
    if (address && found.size < most) found.add(address);
  };
  const pages = docs.map((one) => one.doc);
  const walk = (rules: CSSRuleList, base: string) => {
    for (const rule of Array.from(rules) as ReadRule[]) {
      if (found.size >= most) return;
      if (rule.cssRules && !rule.selectorText) {
        walk(rule.cssRules, base);
        continue;
      }
      const style = rule.style;
      if (!style) continue;
      if (rule.selectorText === undefined) {
        // `@font-face`: one file of the font.
        const font = fontToFetch(style.getPropertyValue('src'));
        if (font) add(font, base);
        continue;
      }
      const values: string[] = [];
      for (let i = 0; i < style.length; i++) {
        const value = style.getPropertyValue(style.item(i));
        if (/url\(/iu.test(value)) values.push(value);
      }
      if (values.length === 0 || !shows(rule.selectorText, pages)) continue;
      for (const value of values) for (const address of addressesIn(value)) add(address, base);
    }
  };
  for (const sheet of sheets) {
    try {
      const read = new CSSStyleSheet({ baseURL: sheet.base });
      read.replaceSync(sheet.text);
      walk(read.cssRules, sheet.base);
    } catch {
      // A sheet the browser cannot read shows nothing.
    }
  }
  for (const { doc, base } of docs) {
    for (const el of Array.from(doc.querySelectorAll(`[${ORIGINAL_STYLE}]`))) {
      for (const address of addressesIn(el.getAttribute(ORIGINAL_STYLE) ?? '')) add(address, base);
    }
  }
  return [...found];
}

/** What the frame needs to show a page: its pictures, the pack's files, and where links go. */
export interface OriginalShowing {
  /** The address of the pack's picture with this id; null for one not here. */
  picture: (id: string) => string | null;
  /** By address, the file the pack keeps of each picture and font of the sheets. */
  kept: ReadonlyMap<string, string>;
  /** The address of a file of the pack. */
  fileUrl: (file: string) => string;
  /** The starts of the addresses of the pack's files, the only ones the frame's sheets may name. */
  allowed: readonly string[];
}

/** Takes out of declarations any value that names what it may not. */
function scrubStyle(style: CSSStyleDeclaration, allowed: readonly string[]): void {
  for (let i = style.length - 1; i >= 0; i--) {
    const name = style.item(i);
    if (!onlyAllowedAddresses(style.getPropertyValue(name), allowed)) style.removeProperty(name);
  }
}

/** The same in every rule of a sheet, at any depth; an `@import` left is deleted. */
function scrubRules(
  rules: CSSRuleList,
  remove: (at: number) => void,
  allowed: readonly string[],
): void {
  for (let i = rules.length - 1; i >= 0; i--) {
    const rule = rules[i] as ReadRule & { href?: string; deleteRule?: (at: number) => void };
    if (typeof rule.href === 'string') {
      remove(i);
      continue;
    }
    if (rule.style) scrubStyle(rule.style, allowed);
    if (rule.cssRules && rule.deleteRule) {
      const inner = rule;
      scrubRules(
        rule.cssRules,
        (at) => {
          inner.deleteRule?.(at);
        },
        allowed,
      );
    }
  }
}

/**
 * Puts the page `page` into the frame's document `doc`, which has its
 * policy already: the page parsed and made harmless again, its sheets set
 * as sheets the app builds in the frame's window (each address of them
 * led to the pack's copy, or made empty), each element's own style set the
 * same way, and each picture shown from the pack's file.
 */
export function showOriginal(
  doc: Document,
  page: OriginalPageFile,
  sheets: readonly FrameSheet[],
  showing: OriginalShowing,
): void {
  const view = doc.defaultView;
  if (!view) return;
  const parsed = new DOMParser().parseFromString(page.html, 'text/html');
  parsed.head.replaceChildren();
  cleanOriginal(parsed.documentElement);
  const lead = (base: string) => (written: string) =>
    shownAddress(written, base, showing.kept, showing.fileUrl);
  const built: CSSStyleSheet[] = [];
  for (const sheet of sheets) {
    try {
      const made = new view.CSSStyleSheet(sheet.media ? { media: sheet.media } : {});
      made.replaceSync(defangSheet(sheet.text, lead(sheet.address ?? page.url)));
      scrubRules(
        made.cssRules,
        (at) => {
          made.deleteRule(at);
        },
        showing.allowed,
      );
      built.push(made);
    } catch {
      // A sheet the browser cannot read is left out.
    }
  }
  doc.adoptedStyleSheets = built;
  const root = doc.importNode(parsed.documentElement, true);
  doc.replaceChild(root, doc.documentElement);
  for (const el of Array.from(doc.querySelectorAll(`[${ORIGINAL_STYLE}]`))) {
    const style = (el as HTMLElement).style as CSSStyleDeclaration | undefined;
    const written = el.getAttribute(ORIGINAL_STYLE) ?? '';
    el.removeAttribute(ORIGINAL_STYLE);
    if (!style) continue;
    style.cssText = defangSheet(written, lead(page.url));
    scrubStyle(style, showing.allowed);
  }
  for (const img of Array.from(doc.querySelectorAll(`img[${ORIGINAL_MARKS.picture}]`))) {
    const address = showing.picture(img.getAttribute(ORIGINAL_MARKS.picture) ?? '');
    if (address && showing.allowed.some((start) => address.startsWith(start))) {
      img.setAttribute('src', address);
    }
  }
}
