import { PLACE, harmless, pageSheetsOf, scrubRules, scrubStyle } from './frame';
import { defangSheet, ownSheetsFor } from './frameText';

/**
 * A saved page shown in a frame for the person to press a part of it
 * ("Choose on the page", see `library/PagePicker.tsx`). The frame is the
 * closed frame of `frame.ts`, in sight this time: sandboxed without
 * scripts (`allow-same-origin` only, so the app can fill it and see the
 * presses from outside), with a policy that allows nothing from the
 * network. The page is parsed by the app's `DOMParser`, which runs and
 * loads nothing, and a copy of it made harmless (no scripts, frames,
 * links to load, addresses of pictures, forms or events; every address in
 * its own style blocks made empty) goes into the frame, with its own
 * style blocks as sheets the app builds. Each element of the copy knows its
 * place, so a press finds the element of the page itself, which the
 * selector is made from.
 */

/** The style the app adds to the frame: the part under the pointer, and the part chosen. */
const PICK_STYLE = `
[data-atlas-hover] { outline: 2px dashed #d0347a !important; outline-offset: -2px; cursor: pointer; }
[data-atlas-picked] { outline: 3px solid #1f7ae0 !important; outline-offset: -3px; background-color: rgba(31, 122, 224, 0.08) !important; }
[data-atlas-match] { outline: 2px solid rgba(31, 122, 224, 0.55) !important; outline-offset: -2px; }
html, body { cursor: crosshair; }
`;

/** A page in the frame: the page as parsed, and the way from an element of one to the other. */
export interface PickPage {
  /** The page as the app parsed it: selectors are made and counted on it. */
  page: Document;
  /** The frame's document. */
  shown: Document;
  /** The element of the page an element of the frame stands for. */
  pageElementOf(shown: Element): Element | null;
  /** The element of the frame that stands for an element of the page. */
  shownElementOf(element: Element): Element | null;
}

/** The frame's document once it has its policy; null when it did not come in time. */
export function pickFrameReady(frame: HTMLIFrameElement, ms = 5000): Promise<Document | null> {
  return new Promise((resolve) => {
    const check = () => {
      const doc = frame.contentDocument;
      if (doc?.readyState === 'complete' && doc.querySelector('meta[http-equiv]')) {
        frame.removeEventListener('load', check);
        resolve(doc);
      }
    };
    frame.addEventListener('load', check);
    check();
    setTimeout(() => {
      frame.removeEventListener('load', check);
      resolve(null);
    }, ms);
  });
}

/**
 * Puts a harmless copy of the page `html` into the frame's document
 * `shown` (from {@link pickFrameReady}), with its own style blocks, and
 * the app's marks of hover and choice. Null when it cannot be shown.
 */
export function showPickPage(shown: Document, html: string): PickPage | null {
  const view = shown.defaultView;
  if (!view) return null;
  const page = new DOMParser().parseFromString(html, 'text/html');
  const originals = [
    page.documentElement,
    ...Array.from(page.documentElement.getElementsByTagName('*')),
  ];
  const copy = page.documentElement.cloneNode(true) as Element;
  const copies = [copy, ...Array.from(copy.getElementsByTagName('*'))];
  if (copies.length !== originals.length) return null;
  copies.forEach((el, place) => {
    el.setAttribute(PLACE, String(place));
  });
  // The page's own style blocks, made harmless; a page that links to sheets is shown without them.
  const own = ownSheetsFor(pageSheetsOf(page, 'https://page.invalid/').filter((s) => 'text' in s));
  const styles = harmless(copy, copies);
  const sheets: CSSStyleSheet[] = [];
  for (const sheet of Array.isArray(own) ? own : []) {
    try {
      const made = new view.CSSStyleSheet(sheet.media ? { media: sheet.media } : {});
      made.replaceSync(defangSheet(sheet.text));
      scrubRules(made.cssRules, (at) => {
        made.deleteRule(at);
      });
      sheets.push(made);
    } catch {
      // A sheet the browser cannot read is left out.
    }
  }
  const marks = new view.CSSStyleSheet();
  marks.replaceSync(PICK_STYLE);
  shown.adoptedStyleSheets = [...sheets, marks];
  shown.replaceChild(shown.importNode(copy, true), shown.documentElement);
  for (const el of Array.from(shown.getElementsByTagName('*'))) {
    const place = el.getAttribute(PLACE);
    const style = place === null ? undefined : styles.get(place);
    const declarations = (el as Element & { style?: CSSStyleDeclaration }).style;
    if (style !== undefined && declarations) {
      declarations.cssText = style;
      scrubStyle(declarations);
    }
  }
  const placed = new Map<Element, number>();
  originals.forEach((el, place) => placed.set(el, place));
  return {
    page,
    shown,
    pageElementOf: (el) => {
      const place = el.closest(`[${PLACE}]`)?.getAttribute(PLACE);
      return place === undefined || place === null ? null : (originals[Number(place)] ?? null);
    },
    shownElementOf: (el) => {
      const place = placed.get(el);
      return place === undefined ? null : shown.querySelector(`[${PLACE}="${place}"]`);
    },
  };
}
