/**
 * Notes of a page's layout, as a browser laid it out. Most sites lay their
 * pages out with style sheets, so a page's HTML alone does not say which
 * blocks stand side by side, which are framed, flowed in columns, centred
 * or hidden. Where a page is open in a real browser view (an importer's
 * readers in the app's window, "In a window" and "As I browse"), the
 * measuring step {@link LAYOUT_NOTES_SCRIPT} notes on a copy of the page's
 * article what the browser made of each element, as `data-atlas-*`
 * attributes. The notes travel with the copy of the page, so a page saved
 * with them is converted again ("Build again from saved pages") with the
 * same notes, and nothing is asked of the site.
 *
 * The step reads only geometry and computed style. It changes nothing in
 * the page: it measures the page's own elements and writes on their copies
 * (a copy it makes in a document of its own, which loads nothing and runs
 * nothing, unless the caller hands it a fresh copy), makes no requests,
 * presses, scrolls or focuses nothing, and stores nothing. It works on any
 * document handed to it, through the element's own document and window,
 * so a parent can measure a frame's document from outside. It is bounded
 * ({@link MAX_LAYOUT_NOTES} elements, {@link LAYOUT_NOTES_MS} ms, both lower
 * when the caller asks) and measures the outer elements first, so a page
 * too large for the bounds has its outer layout noted and its inner parts
 * not; any error leaves the copy without notes.
 *
 * The notes (each value compact, numbers in CSS pixels, rounded):
 *
 * - `data-atlas-layout="1 16"` on the copy of the article itself: the
 *   version of the notes and the size of the article's text (the size most
 *   of its characters have), with ` cut` after them when the bounds ran
 *   out before every element was measured. Notes are present only where
 *   this mark is.
 * - `data-atlas-hidden="display"` (or `visibility`, or `box`) on an
 *   element the page does not show: `display: none`, `visibility: hidden`,
 *   or no box to show anything in (less than 2 pixels wide or tall with its
 *   overflow cut, or wholly above or left of the page). Nothing under it is
 *   noted.
 * - `data-atlas-box="left top width height"` on each element shown that is
 *   a box of its own (not a line's word or link, nor a table's row or
 *   group), relative to the article's top left.
 * - `data-atlas-flow` where an element lays its children out other than
 *   one under another: `row` or `column` (a flex box, with ` wrap` when it
 *   wraps), `grid 200 200 200` (a grid and the widths of its columns),
 *   `columns 3` (text flowed in that many columns), `inline` (a list whose
 *   items, or boxes whose children, are set in the line) or `float` (two or
 *   more children floated).
 * - `data-atlas-look`, words for what the element shows: `centred` (its
 *   text set in the middle, where that starts or where it holds text of
 *   its own, or a flex box in a row that sets its children in the middle,
 *   `justify-content: center`), `framed` (a border all round, or a background unlike what is
 *   behind it), and for an element that holds text of its own (its words,
 *   and those of the elements of its lines): `bold` and `italic` when all
 *   of that text is, and `x1.5` for its size against the article's text
 *   (the smallest of its text, noted when 10% or more larger or smaller).
 *   Also `faint`, on an element that holds words of its own (a line's
 *   word or link among them) shown clearly fainter than the element around
 *   it: drawn see-through (its own `opacity`, or its colour's alpha) or in
 *   a grey, and so much nearer its background that its words read less
 *   well than text should (a contrast under 4.5 to 1) and at most half as
 *   well as the words around them, as a wiki greys the part of a number
 *   that repeats on every row. Words in a colour of their own (a link, a
 *   word coloured red) and a grey that still reads well are not faint.
 * - `data-atlas-window="1280"` on the copy of the article, beside its
 *   mark: the width of the window the page was laid out in (its viewport,
 *   in CSS pixels). With the article's own box it says how wide the site
 *   lays out its text column in a window that wide: in the app's closed
 *   frame always {@link LAYOUT_FRAME_WIDTH}, in a reader's window as wide as
 *   that window then was.
 *
 * The look of a page (a step of its own, {@link LAYOUT_LOOK_SCRIPT}, that
 * a caller runs after the measuring step on the same copy, only when it
 * wants them; see `wikiLook.ts`): what the browser made of the look of the
 * article, for an importer that keeps a wiki's own look.
 *
 * - `data-atlas-styles` on the copy of the article: a JSON object
 *   ({@link LayoutStylesNote}) with `page`, the look of the page around the
 *   article (its text colour and font, the colour behind it and the
 *   picture of the nearest element around it with one), `s`, the page's
 *   table of looks, each look once, and `fonts`, the font files the
 *   page's own sheets name for the families those looks use (`@font-face`,
 *   as far as the page can read its sheets).
 * - `data-atlas-style="3"` on an element whose look is noted: its number
 *   in that table. Noted are the article, headings, tables (with the
 *   first heading cell and the first cell of each), quotes, lists and
 *   their first items, code, every element framed or laid out other than
 *   one under another, the first element of a framed one and any element
 *   whose class names a title (a box's title, often a plain `div`), and
 *   the first few links.
 * - `data-atlas-colour="#rrggbb"` on an element of a line (a word, a
 *   link) whose words are in a colour of their own, not a grey, unlike
 *   the words around it (for a link: unlike the page's commonest links),
 *   as a site colours an item's or a skill's name by its class: the colour
 *   shown, laid over what is behind it.
 *
 * The page's look (`page`) says what is behind the article: the colour of
 * the nearest element at or around it with one (`bg`), and for a
 * see-through one, the colour behind that (`ubg`); the picture of the
 * nearest element with one (`bi`), unless an element with an opaque colour
 * stands between it and the article and hides it, with `pu` `1` when the
 * picture is behind the see-through colour rather than on it.
 *
 * Each look holds computed values as the browser gives them (colours as
 * `rgb()`, lengths in pixels, pictures as `url()`), only of a closed list
 * of properties: they are notes, never style. An importer turns them into
 * the checked values of a wiki's look; nothing of them is applied as CSS.
 *
 * An app or importer without notes reads a page as before, and one that
 * does not know them sees attributes it does not use. `faint` and the
 * window's width came after the version 1 notes, without a new version: a
 * reader that does not know them reads the notes as before and passes over
 * the word and the attribute.
 */

/** The version of the notes {@link LAYOUT_NOTES_SCRIPT} writes. */
export const LAYOUT_NOTES_VERSION = 1;

/** The most elements the measuring step notes by default (a caller may ask for fewer). */
export const MAX_LAYOUT_NOTES = 5000;

/** How long the measuring step measures by default, in milliseconds (a caller may ask for less). */
export const LAYOUT_NOTES_MS = 400;

/** The attributes of the notes, by what they say. */
export const LAYOUT_NOTE_ATTRIBUTES = {
  layout: 'data-atlas-layout',
  box: 'data-atlas-box',
  hidden: 'data-atlas-hidden',
  flow: 'data-atlas-flow',
  look: 'data-atlas-look',
  window: 'data-atlas-window',
  style: 'data-atlas-style',
  styles: 'data-atlas-styles',
  colour: 'data-atlas-colour',
} as const;

/** An element's box, relative to the article's top left, in CSS pixels. */
export interface LayoutNoteBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Why an element is not shown: `display: none`, `visibility: hidden`, or no box to show anything in. */
export type LayoutNoteHidden = 'display' | 'visibility' | 'box';

/** How an element lays its children out, when not one under another. */
export type LayoutNoteFlow =
  | { form: 'row' | 'column'; wrap: boolean }
  | { form: 'grid'; tracks: number[] }
  | { form: 'columns'; count: number }
  | { form: 'inline' }
  | { form: 'float' };

/** What an element shows of its text and frame. */
export interface LayoutNoteLook {
  centred: boolean;
  framed: boolean;
  bold: boolean;
  italic: boolean;
  /** Its text's size against the article's text (1 when the same, or not noted). */
  size: number;
  /** Its words shown clearly fainter than those around them; absent when they are not. */
  faint?: true;
}

/** What the notes say of one element. */
export interface LayoutNote {
  hidden?: LayoutNoteHidden;
  box?: LayoutNoteBox;
  flow?: LayoutNoteFlow;
  look?: LayoutNoteLook;
}

/** What the mark on the article says. */
export interface LayoutNotesMark {
  version: number;
  /** The size of the article's text, in CSS pixels. */
  textSize: number;
  /** The bounds ran out before every element was measured. */
  cut: boolean;
}

/** Attributes of an element as a reader of HTML gives them, by name. */
type Attributes = Readonly<Record<string, string | undefined>>;

const MARK = /^(\d{1,3}) (\d{1,3}(?:\.\d{1,2})?)( cut)?$/u;
const BOX = /^(-?\d{1,6}) (-?\d{1,6}) (\d{1,6}) (\d{1,6})$/u;
const FLOW =
  /^(?:(row|column)( wrap)?|grid((?: \d{1,5}){1,24})|columns (\d{1,2})|(inline)|(float))$/u;
const SIZE = /^x(\d{1,2}(?:\.\d{1,2})?)$/u;

/** The mark the measuring step writes on the article, read; null for none or one not in its form. */
export function readLayoutNotesMark(value: string | undefined): LayoutNotesMark | null {
  const match = MARK.exec(value?.trim() ?? '');
  if (!match) return null;
  const textSize = Number(match[2]);
  if (!(textSize > 0)) return null;
  return { version: Number(match[1]), textSize, cut: match[3] !== undefined };
}

/**
 * What the notes say of an element, from its attributes; null when it has
 * none. A value not in its form is left out, so a page's own attribute of
 * the same name says nothing it should not. Never throws.
 */
export function readLayoutNote(attributes: Attributes): LayoutNote | null {
  const note: LayoutNote = {};
  const hidden = attributes[LAYOUT_NOTE_ATTRIBUTES.hidden]?.trim();
  if (hidden === 'display' || hidden === 'visibility' || hidden === 'box') note.hidden = hidden;
  const box = BOX.exec(attributes[LAYOUT_NOTE_ATTRIBUTES.box]?.trim() ?? '');
  if (box) {
    note.box = {
      left: Number(box[1]),
      top: Number(box[2]),
      width: Number(box[3]),
      height: Number(box[4]),
    };
  }
  const flow = FLOW.exec(attributes[LAYOUT_NOTE_ATTRIBUTES.flow]?.trim() ?? '');
  if (flow) {
    if (flow[1]) note.flow = { form: flow[1] as 'row' | 'column', wrap: flow[2] !== undefined };
    else if (flow[3]) note.flow = { form: 'grid', tracks: flow[3].trim().split(' ').map(Number) };
    else if (flow[4]) {
      const count = Number(flow[4]);
      if (count >= 2) note.flow = { form: 'columns', count };
    } else note.flow = { form: flow[5] ? 'inline' : 'float' };
  }
  const words = (attributes[LAYOUT_NOTE_ATTRIBUTES.look] ?? '').trim().split(/\s+/u);
  const look: LayoutNoteLook = {
    centred: false,
    framed: false,
    bold: false,
    italic: false,
    size: 1,
  };
  let looks = false;
  for (const word of words) {
    if (word === 'centred' || word === 'framed' || word === 'bold' || word === 'italic') {
      look[word] = true;
      looks = true;
      continue;
    }
    if (word === 'faint') {
      look.faint = true;
      looks = true;
      continue;
    }
    const size = SIZE.exec(word);
    if (size && Number(size[1]) > 0) {
      look.size = Number(size[1]);
      looks = true;
    }
  }
  if (looks) note.look = look;
  return Object.keys(note).length > 0 ? note : null;
}

/** A note as the attributes the measuring step writes, for tests and pages made by hand. */
export function layoutNoteAttributes(note: LayoutNote): Record<string, string> {
  const out: Record<string, string> = {};
  if (note.hidden) out[LAYOUT_NOTE_ATTRIBUTES.hidden] = note.hidden;
  if (note.box) {
    const { left, top, width, height } = note.box;
    out[LAYOUT_NOTE_ATTRIBUTES.box] = [left, top, width, height].map(Math.round).join(' ');
  }
  const flow = note.flow;
  if (flow) {
    out[LAYOUT_NOTE_ATTRIBUTES.flow] =
      flow.form === 'row' || flow.form === 'column'
        ? `${flow.form}${flow.wrap ? ' wrap' : ''}`
        : flow.form === 'grid'
          ? `grid ${flow.tracks.map(Math.round).join(' ')}`
          : flow.form === 'columns'
            ? `columns ${flow.count}`
            : flow.form;
  }
  const look = note.look;
  if (look) {
    const words = (['centred', 'framed', 'bold', 'italic'] as const).filter((word) => look[word]);
    if (look.faint) words.push('faint' as never);
    if (look.size !== 1) words.push(`x${Math.round(look.size * 100) / 100}` as never);
    if (words.length > 0) out[LAYOUT_NOTE_ATTRIBUTES.look] = words.join(' ');
  }
  return out;
}

/**
 * One look in a page's table of looks (`data-atlas-styles`), each value as
 * the browser computed it, absent where it says nothing: `c` colour, `bg`
 * background colour, `bi` its pictures (`br` repeat, `bp` position, `bs`
 * size), `ff` font family, `fs` size, `fw` weight, `fi` style, `lh` line
 * height, `ls` letter spacing, `tt` text transform, `ta` text alignment,
 * `td` text decoration, `p` padding (four), `m` margin (top and bottom),
 * `bw`, `bst` and `bc` border widths, styles and colours (four each, the
 * colours split by `|`), `r` radii (four), `sh` shadow, `li` and `lt` a
 * list's picture and type, and `i` the picture before it (`::before`),
 * with its width and height.
 */
export interface LayoutStyle {
  c?: string;
  bg?: string;
  bi?: string;
  br?: string;
  bp?: string;
  bs?: string;
  ff?: string;
  fs?: string;
  fw?: string;
  fi?: string;
  lh?: string;
  ls?: string;
  tt?: string;
  ta?: string;
  td?: string;
  p?: string;
  m?: string;
  bw?: string;
  bst?: string;
  bc?: string;
  r?: string;
  sh?: string;
  li?: string;
  lt?: string;
  i?: { bi?: string; w?: string; h?: string; bs?: string };
  /** For the page: the colour behind its own see-through background (`bg`), opaque or nearly. */
  ubg?: string;
  /** For the page: `1` when its picture (`bi`) is drawn behind its see-through background, not on it. */
  pu?: string;
}

/** A font file a page's sheets name: its family, weight, style and characters, and its sources in order. */
export interface LayoutFont {
  family: string;
  weight?: string;
  style?: string;
  /** The characters the file is for (`unicode-range`), as the sheet says: a site's fonts are often split so. */
  range?: string;
  src: { url: string; format?: string }[];
}

/** What `data-atlas-styles` holds (see the top of this file). */
export interface LayoutStylesNote {
  version: number;
  page: LayoutStyle;
  styles: LayoutStyle[];
  fonts: LayoutFont[];
}

const STYLE_KEYS = [
  'c',
  'bg',
  'bi',
  'br',
  'bp',
  'bs',
  'ff',
  'fs',
  'fw',
  'fi',
  'lh',
  'ls',
  'tt',
  'ta',
  'td',
  'p',
  'm',
  'bw',
  'bst',
  'bc',
  'r',
  'sh',
  'li',
  'lt',
  'ubg',
  'pu',
] as const;

/** A look of the table as read: only its known keys, each a string of at most 800 characters. */
function layoutStyleOf(value: unknown): LayoutStyle {
  const out: LayoutStyle = {};
  if (typeof value !== 'object' || value === null) return out;
  const raw = value as Record<string, unknown>;
  for (const key of STYLE_KEYS) {
    const entry = raw[key];
    if (typeof entry === 'string' && entry.length <= 800) out[key] = entry;
  }
  const icon = raw.i;
  if (typeof icon === 'object' && icon !== null) {
    const given = icon as Record<string, unknown>;
    const i: NonNullable<LayoutStyle['i']> = {};
    for (const key of ['bi', 'w', 'h', 'bs'] as const) {
      const entry = given[key];
      if (typeof entry === 'string' && entry.length <= 800) i[key] = entry;
    }
    if (i.bi) out.i = i;
  }
  return out;
}

/** The most looks one page's table holds. */
export const MAX_PAGE_LOOKS = 400;

/**
 * What a page's `data-atlas-styles` says, read: null for none, or one not
 * in its form. Every entry is read on its own; one not in its form is an
 * empty look. Never throws.
 */
export function readLayoutStyles(value: string | undefined): LayoutStylesNote | null {
  if (!value || value.length > 400_000) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const raw = parsed as Record<string, unknown>;
  // Notes of a later form are not read: the page is then without its look.
  if (raw.v !== 1 || !Array.isArray(raw.s)) return null;
  const fonts: LayoutFont[] = [];
  for (const entry of Array.isArray(raw.fonts) ? (raw.fonts as unknown[]) : []) {
    if (fonts.length >= 40 || typeof entry !== 'object' || entry === null) continue;
    const font = entry as Record<string, unknown>;
    if (typeof font.family !== 'string' || font.family.length > 200) continue;
    const src = (Array.isArray(font.src) ? (font.src as unknown[]) : []).flatMap((item) => {
      const given = item as { url?: unknown; format?: unknown } | null;
      if (typeof given?.url !== 'string' || given.url.length > 2048) return [];
      return [
        {
          url: given.url,
          ...(typeof given.format === 'string' && given.format
            ? { format: given.format.slice(0, 40) }
            : {}),
        },
      ];
    });
    if (src.length === 0) continue;
    fonts.push({
      family: font.family,
      ...(typeof font.weight === 'string' && font.weight
        ? { weight: font.weight.slice(0, 40) }
        : {}),
      ...(typeof font.style === 'string' && font.style ? { style: font.style.slice(0, 40) } : {}),
      ...(typeof font.range === 'string' && font.range && font.range.length <= 2000
        ? { range: font.range }
        : {}),
      src: src.slice(0, 8),
    });
  }
  return {
    version: raw.v,
    page: layoutStyleOf(raw.page),
    styles: (raw.s as unknown[]).slice(0, MAX_PAGE_LOOKS).map(layoutStyleOf),
    fonts,
  };
}

/** An element's number in its page's table of looks (`data-atlas-style`); null for none. */
export function readLayoutStyleIndex(value: string | undefined): number | null {
  const match = /^(\d{1,3})$/u.exec(value?.trim() ?? '');
  if (!match) return null;
  const index = Number(match[1]);
  return index < MAX_PAGE_LOOKS ? index : null;
}

/** The colour an element's words are noted in (`data-atlas-colour`), as `#rrggbb`; null for none or one not in its form. */
export function readLayoutColour(value: string | undefined): string | null {
  const colour = value?.trim().toLowerCase() ?? '';
  return /^#[0-9a-f]{6}$/u.test(colour) ? colour : null;
}

/** The narrowest and the widest window a page's notes say it was laid out in, in CSS pixels. */
const WINDOW = /^(\d{3,5})$/u;

/**
 * The width of the window the page was laid out in, as the measuring step
 * notes it on the article's copy (`data-atlas-window`); null for none, or
 * one not in its form or not a window's (under 200 or over 10,000 pixels).
 */
export function readLayoutWindow(value: string | undefined): number | null {
  const match = WINDOW.exec(value?.trim() ?? '');
  if (!match) return null;
  const width = Number(match[1]);
  return width >= 200 && width <= 10000 ? width : null;
}

/** The mark of the article as the measuring step writes it. */
export const layoutNotesMark = (mark: LayoutNotesMark): string =>
  `${mark.version} ${Math.round(mark.textSize * 2) / 2}${mark.cut ? ' cut' : ''}`;

/** Optional bounds a caller gives the measuring step, below the defaults. */
export interface LayoutNotesLimits {
  /** The most elements to note. */
  elements?: number;
  /** How long to measure, in milliseconds. */
  ms?: number;
}

/**
 * The measuring step, as plain JavaScript text (the source of a function),
 * for an importer's page scripts and the app alike:
 * `(<LAYOUT_NOTES_SCRIPT>)(article, copy?, limits?)`.
 *
 * `article` is an element of a document a browser has laid out (the page's
 * article, or its body). `copy` is optional: a deep copy of `article` made
 * just now and not changed since (`article.cloneNode(true)`, or the copy
 * of an element around it), whose elements match the article's one for
 * one; without it the step makes one in a document of its own, which
 * loads nothing. `limits` ({@link LayoutNotesLimits}) may lower the
 * bounds. It returns the copy with the notes (see the top of this file),
 * or without them when the page's style sheets are not all there yet, the
 * bounds left nothing, or anything goes wrong; null only when no copy
 * could be made. Notes the page itself had on the copy are taken off
 * first. It never throws.
 */
export const LAYOUT_NOTES_SCRIPT = String.raw`(article, given, limits) => {
  const NAMES = ['data-atlas-layout', 'data-atlas-box', 'data-atlas-hidden', 'data-atlas-flow', 'data-atlas-look', 'data-atlas-window', 'data-atlas-style', 'data-atlas-styles', 'data-atlas-colour'];
  const clear = (root) => {
    for (const el of [root, ...Array.from(root.querySelectorAll(NAMES.map((name) => '[' + name + ']').join(',')))]) {
      for (const name of NAMES) el.removeAttribute(name);
    }
  };
  let copy = given || null;
  try {
    if (!copy) copy = article.ownerDocument.implementation.createHTMLDocument('').importNode(article, true);
    clear(copy);
  } catch (error) {
    return copy;
  }
  const notes = [];
  let base = 16;
  let cut = false;
  try {
    const doc = article.ownerDocument;
    const view = doc && doc.defaultView;
    if (!view || doc.readyState === 'loading') return copy;
    // The layout is the page's own only once its style sheets are there.
    if (doc.readyState !== 'complete') {
      for (const link of Array.from(doc.querySelectorAll('link[rel~="stylesheet"]'))) {
        if (!link.disabled && !link.sheet) return copy;
      }
    }
    const clock = view.performance && typeof view.performance.now === 'function' ? () => view.performance.now() : () => Date.now();
    const most = Math.min(${MAX_LAYOUT_NOTES}, Math.max(1, Math.floor(Number(limits && limits.elements) || ${MAX_LAYOUT_NOTES})));
    const budget = Math.min(${LAYOUT_NOTES_MS}, Math.max(1, Number(limits && limits.ms) || ${LAYOUT_NOTES_MS}));
    const started = clock();
    const styles = new Map();
    const styleOf = (el) => {
      let style = styles.get(el);
      if (style === undefined) {
        style = view.getComputedStyle(el);
        styles.set(el, style);
      }
      return style;
    };
    const SKIP = /^(?:script|style|template|noscript|link|meta|br|wbr|head|title)$/;
    const LEAF = /^(?:svg|math|canvas|iframe|frame|object|embed|video|audio|img|picture|select|textarea|input|button)$/;
    const NO_BOX = /^(?:tbody|thead|tfoot|tr|colgroup|col)$/;
    const IN_LINE = /^inline-(?:block|flex|grid|table)$/;
    const CENTRE = /^(?:center|-webkit-center|-moz-center)$/;
    const centred = (style) => CENTRE.test(style.textAlign);
    const alpha = (colour) => {
      const text = String(colour || '').trim();
      if (!text || text === 'transparent') return 0;
      const parts = /^rgba?\(([^)]*)\)$/.exec(text);
      if (!parts) return 1;
      const values = parts[1].split(/[\s,\/]+/).filter(Boolean);
      if (values.length < 4) return 1;
      const last = values[3];
      return /%$/.test(last) ? parseFloat(last) / 100 : parseFloat(last);
    };
    const backdrops = new Map();
    const backdrop = (el) => {
      // The page's canvas, white unless the page says otherwise.
      if (!el || el.nodeType !== 1) return 'rgb(255, 255, 255)';
      if (backdrops.has(el)) return backdrops.get(el);
      const colour = styleOf(el).backgroundColor;
      const behind = alpha(colour) > 0.05 ? colour : backdrop(el.parentElement);
      backdrops.set(el, behind);
      return behind;
    };
    const edge = (style, side) =>
      parseFloat(style['border' + side + 'Width']) > 0 &&
      !/^(?:none|hidden)$/.test(style['border' + side + 'Style']) &&
      alpha(style['border' + side + 'Color']) > 0.05;
    // A colour's red, green and blue (0 to 255) and its alpha; null for one not written rgb() or rgba().
    const channels = (colour) => {
      const parts = /^rgba?\(([^)]*)\)$/.exec(String(colour || '').trim());
      if (!parts) return null;
      const values = parts[1].split(/[\s,\/]+/).filter(Boolean);
      if (values.length < 3) return null;
      const rgb = values.slice(0, 3).map((value) => (/%$/.test(value) ? (parseFloat(value) * 255) / 100 : parseFloat(value)));
      if (rgb.some((value) => !Number.isFinite(value))) return null;
      return { rgb, alpha: values.length > 3 ? alpha(colour) : 1 };
    };
    const luminance = (rgb) => {
      const [r, g, b] = rgb.map((value) => {
        const c = Math.min(255, Math.max(0, value)) / 255;
        return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a, b) => {
      const x = luminance(a);
      const y = luminance(b);
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    // How an element's words read on what is behind them: their contrast, with their colour see-through as
    // much as its own opacity and its colour's alpha make it, laid over its background; how much of
    // their colour shows; and whether it is a grey. Null when not known.
    const reads = (el, style, see) => {
      const words = channels(style.color);
      const behind = channels(backdrop(el));
      if (!words || !behind) return null;
      const opacity = see ? Math.min(1, Math.max(0, parseFloat(style.opacity))) : 1;
      const share = words.alpha * (Number.isFinite(opacity) ? opacity : 1);
      const shown = words.rgb.map((value, i) => value * share + behind.rgb[i] * (1 - share));
      const grey = Math.max(...words.rgb) - Math.min(...words.rgb) < 32;
      return { contrast: contrast(shown, behind.rgb), share, grey };
    };
    // Words of its own shown clearly fainter than the words of the element around it: see-through or
    // grey (a colour of its own is a colour, not faint), reading less well than text should (4.5 to 1)
    // and at most half as well as the words around it.
    const faint = (el, style) => {
      const parent = el.parentElement;
      if (!parent || el === article) return false;
      if (!Array.from(el.childNodes).some((node) => node.nodeType === 3 && String(node.nodeValue || '').trim())) return false;
      const mine = reads(el, style, true);
      const theirs = reads(parent, styleOf(parent), false);
      if (!mine || !theirs || (mine.share > 0.8 && !mine.grey)) return false;
      return mine.contrast < 4.5 && mine.contrast <= theirs.contrast * 0.5;
    };
    const sizes = new Map();
    const ownText = (el, style) => {
      const text = { chars: 0, bold: 0, italic: 0, least: Infinity };
      let nodes = 0;
      const walk = (node, at) => {
        for (let child = node.firstChild; child && nodes < 400; child = child.nextSibling) {
          nodes += 1;
          if (child.nodeType === 3) {
            const chars = String(child.nodeValue || '').replace(/\s+/g, '').length;
            if (!chars) continue;
            const size = parseFloat(at.fontSize) || 16;
            text.chars += chars;
            if ((parseInt(at.fontWeight, 10) || 400) >= 600) text.bold += chars;
            if (/^(?:italic|oblique)/.test(at.fontStyle)) text.italic += chars;
            text.least = Math.min(text.least, size);
            sizes.set(size, (sizes.get(size) || 0) + chars);
          } else if (child.nodeType === 1 && !SKIP.test(child.localName)) {
            const inner = styleOf(child);
            if (inner.display === 'inline' && inner.visibility !== 'hidden' && inner.visibility !== 'collapse') walk(child, inner);
          }
        }
      };
      walk(el, style);
      return text;
    };
    const origin = article.getBoundingClientRect();
    const queue = [[article, copy]];
    for (let at = 0; at < queue.length; at += 1) {
      if (notes.length >= most || ((at & 31) === 0 && clock() - started > budget)) {
        cut = true;
        break;
      }
      const el = queue[at][0];
      const twin = queue[at][1];
      const name = el.localName;
      const style = styleOf(el);
      const display = style.display;
      const note = { twin, look: [] };
      if (display === 'none') note.hidden = 'display';
      else if (style.visibility === 'hidden' || style.visibility === 'collapse') note.hidden = 'visibility';
      else if (display === 'inline' || display === 'contents') {
        if (!LEAF.test(name) && faint(el, style)) note.look.push('faint');
      } else {
        const rect = el.getBoundingClientRect();
        const cuts = (overflow) => overflow !== 'visible';
        // No box at all (inside a part the browser does not lay out), a box too small to show its
        // words with what overflows it cut (not one waiting for its pictures), or wholly off the page.
        if (
          el.getClientRects().length === 0 ||
          (!LEAF.test(name) &&
            ((rect.width < 2 && cuts(style.overflowX)) || (rect.height < 2 && cuts(style.overflowY))) &&
            !el.querySelector('img, picture, video, canvas, svg, iframe, object, embed')) ||
          rect.right + view.scrollX < 0 ||
          rect.bottom + view.scrollY < 0
        ) {
          note.hidden = 'box';
        } else {
          if (!NO_BOX.test(name)) {
            note.box = [rect.left - origin.left, rect.top - origin.top, rect.width, rect.height].map((n) => Math.round(n)).join(' ');
          }
          if (/flex$/.test(display)) {
            note.flow = (String(style.flexDirection).indexOf('column') === 0 ? 'column' : 'row') + (style.flexWrap && style.flexWrap !== 'nowrap' ? ' wrap' : '');
          } else if (/grid$/.test(display)) {
            const tracks = String(style.gridTemplateColumns || '').split(/\s+/).map(parseFloat).filter((n) => n > 0).slice(0, 24);
            if (tracks.length > 0) note.flow = 'grid ' + tracks.map((n) => Math.round(n)).join(' ');
          } else {
            const count = parseInt(style.columnCount, 10) || 0;
            const width = parseFloat(style.columnWidth) || 0;
            let columns = count;
            if (width > 0) {
              const gap = parseFloat(style.columnGap) || parseFloat(style.fontSize) || 16;
              const inner = rect.width - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
              const fit = Math.max(1, Math.floor((inner + gap) / (width + gap)));
              columns = count > 0 ? Math.min(count, fit) : fit;
            }
            if (columns > 1) note.flow = 'columns ' + Math.min(columns, 99);
            else if (!LEAF.test(name)) {
              const kids = Array.from(el.children).filter((kid) => !SKIP.test(kid.localName)).map(styleOf).filter((kid) => kid.display !== 'none');
              const own = Array.from(el.childNodes).some((node) => node.nodeType === 3 && String(node.nodeValue || '').trim());
              const list = /^(?:ul|ol|menu|dl)$/.test(name);
              if (kids.length >= 2 && !own && kids.every((kid) => IN_LINE.test(kid.display) || (list && kid.display === 'inline'))) note.flow = 'inline';
              else if (kids.filter((kid) => kid.float !== 'none').length >= 2) note.flow = 'float';
            }
          }
          const text = LEAF.test(name) ? null : ownText(el, style);
          if (text && text.chars > 0) note.text = text;
          const parent = el.parentElement;
          if (centred(style) && (el === article || !parent || !centred(styleOf(parent)) || (text && text.chars > 0))) note.look.push('centred');
          else if (/flex$/.test(display) && String(style.flexDirection).indexOf('column') !== 0 && /^(?:safe )?center$/.test(String(style.justifyContent))) note.look.push('centred');
          const large = rect.width >= 48 && rect.height >= 24;
          if (
            ['Top', 'Right', 'Bottom', 'Left'].every((side) => edge(style, side)) ||
            (large && style.backgroundImage && style.backgroundImage !== 'none') ||
            (alpha(style.backgroundColor) > 0.05 && style.backgroundColor !== backdrop(parent))
          ) {
            note.look.push('framed');
          }
          if (!LEAF.test(name) && faint(el, style)) note.look.push('faint');
        }
      }
      if (note.hidden || note.box || note.flow || note.text || note.look.length > 0) notes.push(note);
      if (note.hidden || LEAF.test(name)) continue;
      const kids = el.children;
      const twins = twin.children;
      if (kids.length !== twins.length) continue;
      for (let i = 0; i < kids.length; i += 1) {
        if (queue.length >= most * 4) {
          cut = true;
          break;
        }
        const kid = kids[i];
        if (!SKIP.test(kid.localName) && kid.localName === twins[i].localName) queue.push([kid, twins[i]]);
      }
    }
    let commonest = 0;
    for (const [size, chars] of sizes) {
      if (chars > commonest) {
        commonest = chars;
        base = size;
      }
    }
    if (commonest === 0) base = parseFloat(styleOf(article).fontSize) || 16;
  } catch (error) {
    return copy;
  }
  // An article the page does not show has no layout to note.
  if (notes.length === 0 || notes[0].twin !== copy || notes[0].hidden) return copy;
  try {
    copy.setAttribute('data-atlas-layout', '1 ' + Math.round(base * 2) / 2 + (cut ? ' cut' : ''));
    const view = article.ownerDocument.defaultView;
    const wide = Math.round(Number(view && view.innerWidth) || 0);
    if (wide >= 200 && wide <= 10000) copy.setAttribute('data-atlas-window', String(wide));
    for (const note of notes) {
      const twin = note.twin;
      if (note.hidden) {
        twin.setAttribute('data-atlas-hidden', note.hidden);
        continue;
      }
      if (note.box) twin.setAttribute('data-atlas-box', note.box);
      if (note.flow) twin.setAttribute('data-atlas-flow', note.flow);
      const look = note.look;
      const text = note.text;
      if (text) {
        if (text.bold === text.chars) look.push('bold');
        if (text.italic === text.chars) look.push('italic');
        const ratio = Math.round((text.least / base) * 100) / 100;
        if (ratio >= 1.1 || ratio <= 0.9) look.push('x' + ratio);
      }
      if (look.length > 0) twin.setAttribute('data-atlas-look', look.join(' '));
    }
  } catch (error) {
    try {
      clear(copy);
    } catch (again) {
      // The copy stays as it is.
    }
  }
  return copy;
}`;

/**
 * The look step, as plain JavaScript text (the source of a function), run
 * after {@link LAYOUT_NOTES_SCRIPT} on the same copy, only by a caller that
 * wants the page's look: `(<LAYOUT_LOOK_SCRIPT>)(article, copy, limits?)`.
 *
 * `copy` is the copy the measuring step returned, with its notes; the step
 * reads them (hidden parts are passed over, framed and laid out ones are
 * noted) and matches the article's elements to the copy's one for one, as
 * the measuring step does. It writes `data-atlas-styles` and
 * `data-atlas-style` (see "The look of a page" at the top of this file)
 * and returns the copy; a copy without the measuring step's mark, or any
 * error, leaves it as it was. Like the measuring step it reads only
 * computed style (of the elements, their `::before`, and the `@font-face`
 * rules of the sheets the page can read), changes nothing in the page,
 * makes no requests and stores nothing. Bounded by `limits` as that step
 * is. It never throws.
 */
export const LAYOUT_LOOK_SCRIPT = String.raw`(article, copy, limits) => {
  try {
    if (!copy || !/^1 /.test(String(copy.getAttribute('data-atlas-layout') || ''))) return copy;
    for (const el of [copy, ...Array.from(copy.querySelectorAll('[data-atlas-style], [data-atlas-styles], [data-atlas-colour]'))]) {
      el.removeAttribute('data-atlas-style');
      el.removeAttribute('data-atlas-styles');
      el.removeAttribute('data-atlas-colour');
    }
    const doc = article.ownerDocument;
    const view = doc && doc.defaultView;
    if (!view) return copy;
    const clock = view.performance && typeof view.performance.now === 'function' ? () => view.performance.now() : () => Date.now();
    const most = Math.min(${MAX_LAYOUT_NOTES}, Math.max(1, Math.floor(Number(limits && limits.elements) || ${MAX_LAYOUT_NOTES})));
    const budget = Math.min(${LAYOUT_NOTES_MS}, Math.max(1, Number(limits && limits.ms) || ${LAYOUT_NOTES_MS}));
    const started = clock();
    const SKIP = /^(?:script|style|template|noscript|link|meta|br|wbr|head|title)$/;
    const LEAF = /^(?:svg|math|canvas|iframe|frame|object|embed|video|audio|img|picture|select|textarea|input|button)$/;
    const BLOCK = /^(?:h[1-6]|table|caption|blockquote|pre|ul|ol|dl)$/;
    const alpha = (colour) => {
      const parts = /^rgba?\(([^)]*)\)$/.exec(String(colour || '').trim());
      if (!parts) return String(colour || '') === 'transparent' ? 0 : 1;
      const values = parts[1].split(/[\s,\/]+/).filter(Boolean);
      return values.length < 4 ? 1 : /%$/.test(values[3]) ? parseFloat(values[3]) / 100 : parseFloat(values[3]);
    };
    const backdrop = (el) => {
      for (let at = el; at && at.nodeType === 1; at = at.parentElement) {
        const colour = view.getComputedStyle(at).backgroundColor;
        if (alpha(colour) > 0.05) return colour;
      }
      return 'rgb(255, 255, 255)';
    };
    // A colour's red, green and blue, laid over the colour behind it when see-through; null for one not rgb().
    const rgbOf = (colour, behind) => {
      const parts = /^rgba?\(([^)]*)\)$/.exec(String(colour || '').trim());
      if (!parts) return null;
      const values = parts[1].split(/[\s,\/]+/).filter(Boolean).slice(0, 3).map(parseFloat);
      if (values.length < 3 || values.some((value) => !Number.isFinite(value))) return null;
      const share = alpha(colour);
      if (share >= 0.995 || !behind) return values;
      const under = rgbOf(behind, null) || [255, 255, 255];
      return values.map((value, i) => value * share + under[i] * (1 - share));
    };
    const hexOf = (rgb) => '#' + rgb.map((value) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0')).join('');
    // Words in a colour of their own: not a grey, and clearly unlike the colour they are set against.
    const ownColour = (rgb, against) => {
      if (!rgb || Math.max(...rgb) - Math.min(...rgb) < 16) return false;
      return !against || Math.max(...rgb.map((value, i) => Math.abs(value - against[i]))) >= 24;
    };
    const TITLE = /(?:^|[\s_-])(?:title|head|header|heading)(?:$|[\s_-])/i;
    // The colour most of the article's links are shown in: a link unlike it is coloured by the site.
    const linkCounts = new Map();
    for (const link of Array.from(article.querySelectorAll('a[href]')).slice(0, 500)) {
      const colour = view.getComputedStyle(link).color;
      linkCounts.set(colour, (linkCounts.get(colour) || 0) + 1);
    }
    let linkColour = null;
    let linkMost = 0;
    for (const [colour, count] of linkCounts) {
      if (count > linkMost) {
        linkMost = count;
        linkColour = colour;
      }
    }
    const coloured = [];
    const table = [];
    const index = new Map();
    const marks = [];
    let links = 0;
    const firsts = new Map();
    const record = (el, style, lists) => {
      const out = {};
      const put = (key, value) => {
        if (value !== undefined && value !== null && String(value) !== '') out[key] = String(value).slice(0, 800);
      };
      put('c', style.color);
      if (alpha(style.backgroundColor) > 0.02) put('bg', style.backgroundColor);
      if (style.backgroundImage && style.backgroundImage !== 'none') {
        put('bi', style.backgroundImage);
        put('br', style.backgroundRepeat);
        put('bp', style.backgroundPosition);
        put('bs', style.backgroundSize);
      }
      put('ff', style.fontFamily);
      put('fs', style.fontSize);
      put('fw', style.fontWeight);
      if (style.fontStyle && style.fontStyle !== 'normal') put('fi', style.fontStyle);
      put('lh', style.lineHeight);
      if (style.letterSpacing && style.letterSpacing !== 'normal') put('ls', style.letterSpacing);
      if (style.textTransform && style.textTransform !== 'none') put('tt', style.textTransform);
      put('ta', style.textAlign);
      put('td', style.textDecorationLine);
      put('p', [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft].join(' '));
      put('m', [style.marginTop, style.marginBottom].join(' '));
      const sides = ['Top', 'Right', 'Bottom', 'Left'];
      const edge = (side) => parseFloat(style['border' + side + 'Width']) > 0 && !/^(?:none|hidden)$/.test(style['border' + side + 'Style']) && alpha(style['border' + side + 'Color']) > 0.05;
      if (sides.some(edge)) {
        put('bw', sides.map((side) => style['border' + side + 'Width']).join(' '));
        put('bst', sides.map((side) => style['border' + side + 'Style']).join(' '));
        put('bc', sides.map((side) => style['border' + side + 'Color']).join('|'));
      }
      const radii = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius];
      if (radii.some((radius) => parseFloat(radius) > 0)) put('r', radii.join(' '));
      if (style.boxShadow && style.boxShadow !== 'none') put('sh', style.boxShadow);
      if (lists) {
        if (style.listStyleImage && style.listStyleImage !== 'none') put('li', style.listStyleImage);
        put('lt', style.listStyleType);
      }
      const before = view.getComputedStyle(el, '::before');
      const content = String((before && before.content) || '');
      if (content && content !== 'none' && content !== 'normal') {
        const image = before.backgroundImage && before.backgroundImage !== 'none' ? before.backgroundImage : /^(?:url|linear-gradient)\(/.test(content) ? content : '';
        if (image) out.i = { bi: String(image).slice(0, 800), w: before.width, h: before.height, bs: before.backgroundSize };
      }
      return out;
    };
    const note = (el, twin, style, lists) => {
      if (table.length >= 400) return;
      const look = record(el, style, lists);
      const key = JSON.stringify(look);
      let at = index.get(key);
      if (at === undefined) {
        at = table.length;
        table.push(look);
        index.set(key, at);
      }
      marks.push([twin, at]);
    };
    const first = (el, name) => {
      const holder = el.closest('table');
      if (!holder) return false;
      const seen = firsts.get(holder) || new Set();
      firsts.set(holder, seen);
      if (seen.has(name)) return false;
      seen.add(name);
      return true;
    };
    const queue = [[article, copy]];
    for (let at = 0; at < queue.length; at += 1) {
      if (at >= most || ((at & 31) === 0 && clock() - started > budget)) break;
      const el = queue[at][0];
      const twin = queue[at][1];
      if (twin.hasAttribute('data-atlas-hidden')) continue;
      const name = el.localName;
      const style = view.getComputedStyle(el);
      if (style.display === 'inline' || style.display === 'contents') {
        if (name === 'a' && links < 8 && el.hasAttribute('href') && !el.closest('h1, h2, h3, h4, h5, h6')) {
          links += 1;
          note(el, twin, style, false);
        }
        // Words in a colour of their own, as a site colours an item's name by its class.
        const parent = el.parentElement;
        if (parent && coloured.length < 2000 && !LEAF.test(name) && Array.from(el.childNodes).some((node) => node.nodeType === 3 && String(node.nodeValue || '').trim())) {
          const behind = backdrop(el);
          const mine = rgbOf(style.color, behind);
          const link = name === 'a' && el.hasAttribute('href');
          const against = link ? rgbOf(linkColour, behind) : rgbOf(view.getComputedStyle(parent).color, behind);
          if (mine && (link ? linkColour !== null && style.color !== linkColour : true) && ownColour(mine, against)) coloured.push([twin, hexOf(mine)]);
        }
      } else if (
        !LEAF.test(name) &&
        (el === article ||
          BLOCK.test(name) ||
          twin.hasAttribute('data-atlas-flow') ||
          /(?:^| )framed(?: |$)/.test(String(twin.getAttribute('data-atlas-look') || '')) ||
          ((name === 'th' || name === 'td') && first(el, name)) ||
          (name === 'li' && el.parentElement && el.parentElement.firstElementChild === el) ||
          // A box's title: the first element of a framed one, or one whose class names a title.
          (el.parentElement && el.parentElement.firstElementChild === el && el !== article && queue[at][2] === true) ||
          TITLE.test(String(el.getAttribute('class') || '')))
      ) {
        note(el, twin, style, /^(?:ul|ol|li)$/.test(name));
      }
      if (LEAF.test(name)) continue;
      const kids = el.children;
      const twins = twin.children;
      if (kids.length !== twins.length) continue;
      const framed = /(?:^| )framed(?: |$)/.test(String(twin.getAttribute('data-atlas-look') || ''));
      for (let i = 0; i < kids.length && queue.length < most * 4; i += 1) {
        if (!SKIP.test(kids[i].localName) && kids[i].localName === twins[i].localName) queue.push([kids[i], twins[i], framed]);
      }
    }
    if (table.length === 0 && coloured.length === 0) return copy;
    const own = view.getComputedStyle(article);
    const page = { c: own.color, bg: backdrop(article), ff: own.fontFamily, fs: own.fontSize, lh: own.lineHeight };
    // The element whose colour is behind the article, and for a see-through one, the colour behind it.
    let painted = null;
    for (let at = article; at && at.nodeType === 1; at = at.parentElement) {
      if (alpha(view.getComputedStyle(at).backgroundColor) > 0.05) {
        painted = at;
        break;
      }
    }
    const seeThrough = painted && alpha(view.getComputedStyle(painted).backgroundColor) < 0.995;
    if (seeThrough) page.ubg = painted.parentElement ? backdrop(painted.parentElement) : 'rgb(255, 255, 255)';
    // The picture behind the article: its own, or that of the nearest element around it with one,
    // unless an element with an opaque colour stands between them and hides it.
    for (let at = article; at && at.nodeType === 1; at = at.parentElement) {
      const around = view.getComputedStyle(at);
      if (around.backgroundImage && around.backgroundImage !== 'none') {
        const under = painted !== null && painted !== at && at.contains(painted);
        if (under && !seeThrough) break;
        page.bi = String(around.backgroundImage).slice(0, 800);
        page.br = around.backgroundRepeat;
        page.bp = around.backgroundPosition;
        page.bs = around.backgroundSize;
        if (under) {
          page.pu = '1';
          page.ubg = backdrop(at);
        }
        break;
      }
    }
    // The font files of the families the looks use, as the sheets the page can read name them.
    const used = new Set();
    for (const look of [page, ...table]) {
      for (const family of String(look.ff || '').split(',')) {
        const bare = family.trim().replace(/^["']|["']$/g, '').toLowerCase();
        if (bare) used.add(bare);
      }
    }
    const fonts = [];
    const URL_IN = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)\s*(?:format\(\s*["']?([\w-]+)["']?\s*\))?/g;
    const visit = (rules, base) => {
      for (const rule of Array.from(rules || [])) {
        if (fonts.length >= 40) return;
        if (rule.cssRules) {
          visit(rule.cssRules, base);
          continue;
        }
        if (!rule.style || !/font-face/i.test(String(rule.cssText || '').slice(0, 12))) continue;
        const family = String(rule.style.getPropertyValue('font-family') || '').trim().replace(/^["']|["']$/g, '');
        if (!family || !used.has(family.toLowerCase())) continue;
        const src = [];
        const text = String(rule.style.getPropertyValue('src') || '');
        URL_IN.lastIndex = 0;
        for (let match = URL_IN.exec(text); match && src.length < 8; match = URL_IN.exec(text)) {
          const given = match[1] || match[2] || match[3] || '';
          if (!given || /^data:/i.test(given)) continue;
          try {
            const url = new URL(given, base);
            if (/^https?:$/.test(url.protocol)) src.push({ url: url.href, format: (match[4] || '').toLowerCase() });
          } catch (error) {
            // Not an address.
          }
        }
        if (src.length > 0) fonts.push({ family, weight: String(rule.style.getPropertyValue('font-weight') || ''), style: String(rule.style.getPropertyValue('font-style') || ''), range: String(rule.style.getPropertyValue('unicode-range') || ''), src });
      }
    };
    for (const sheet of [...Array.from(doc.styleSheets || []), ...Array.from(doc.adoptedStyleSheets || [])]) {
      try {
        visit(sheet.cssRules, sheet.href || doc.baseURI);
      } catch (error) {
        // A sheet of another address: the page cannot read it.
      }
    }
    const written = JSON.stringify({ v: 1, page, s: table, fonts });
    if (written.length > 400000) return copy;
    copy.setAttribute('data-atlas-styles', written);
    for (const [twin, at] of marks) twin.setAttribute('data-atlas-style', String(at));
    for (const [twin, colour] of coloured) twin.setAttribute('data-atlas-colour', colour);
  } catch (error) {
    try {
      copy.removeAttribute('data-atlas-styles');
      for (const el of Array.from(copy.querySelectorAll('[data-atlas-style], [data-atlas-colour]'))) {
        el.removeAttribute('data-atlas-style');
        el.removeAttribute('data-atlas-colour');
      }
    } catch (again) {
      // The copy stays as it is.
    }
  }
  return copy;
}`;

// ---------------------------------------------------------------------------
// Laying a page out in the app (optional)
//
// A page the app fetched by itself, and a page saved without notes, was
// never shown in a browser. An app that keeps a wiki's style sheets (see
// `styles.ts`) can lay such a page out itself, in a closed frame of its own
// that runs nothing and fetches nothing, with those sheets, and measure it
// with the measuring step above: `ImportContext.layOut` in the contract.
// The importer asks for it page by page, as it converts; the notes come
// back with the page's HTML, in memory, and are never saved.

/** The width the app lays a page out at, in CSS pixels: a computer's window. */
export const LAYOUT_FRAME_WIDTH = 1280;
/** The height of the frame a page is laid out in, in CSS pixels. */
export const LAYOUT_FRAME_HEIGHT = 800;
/** How long the app lays out one page at most, in milliseconds; past it the page has no notes. */
export const LAYOUT_PAGE_MS = 2000;
/** A page's HTML longer than this, in characters, is not laid out. */
export const MAX_LAYOUT_PAGE_CHARS = 8 * 1024 * 1024;
/** The selectors of a page's article the app tries at most, and their length at most. */
export const MAX_ARTICLE_SELECTORS = 8;
export const MAX_ARTICLE_SELECTOR_CHARS = 200;

/**
 * A page an importer asks the app to lay out (`ImportContext.layOut`).
 */
export interface PageLayoutRequest {
  /** The page's HTML, a whole document, as the site sent it or a reader handed it over. */
  html: string;
  /** The page's address: the style sheets it links to are known by it. */
  url: string;
  /**
   * Optional: CSS selectors of the page's article, best first. The first
   * that finds an element in the page's body is measured, and carries the
   * mark; without one, the page's `body` is measured and carries it. Only
   * selectors: nothing of the importer runs in the app.
   */
  article?: string[];
  /**
   * Optional: also note the page's look ({@link LAYOUT_LOOK_SCRIPT}),
   * for an importer that keeps a wiki's own look. The app then lays the
   * page out with the pictures its sheets name made marks it can tell
   * apart, still loading none of them, and gives the addresses they stand
   * for in the notes of the look, resolved against each sheet's address.
   * An app that does not know it lays the page out as before, with no
   * notes of its look.
   */
  look?: boolean;
  /**
   * Optional, with `look`: the page carries notes of its layout already
   * (one a reader measured in the app's window, kept before readers noted
   * looks), so the app keeps them as they are and adds the notes of its
   * look only.
   */
  lookOnly?: boolean;
}

/**
 * What an importer asked to lay out, as the app takes it: HTML within
 * {@link MAX_LAYOUT_PAGE_CHARS}, an `http(s)` address, and at most
 * {@link MAX_ARTICLE_SELECTORS} selectors of at most
 * {@link MAX_ARTICLE_SELECTOR_CHARS} characters (others left out). Null for
 * anything else. Never throws.
 */
export function pageLayoutRequestOf(value: unknown): PageLayoutRequest | null {
  if (typeof value !== 'object' || value === null) return null;
  const { html, url, article } = value as Record<string, unknown>;
  if (typeof html !== 'string' || html.length === 0 || html.length > MAX_LAYOUT_PAGE_CHARS) {
    return null;
  }
  if (typeof url !== 'string' || !/^https?:\/\//iu.test(url) || url.length > 2048) return null;
  const selectors = Array.isArray(article)
    ? (article as unknown[])
        .filter(
          (selector): selector is string =>
            typeof selector === 'string' &&
            selector.trim().length > 0 &&
            selector.length <= MAX_ARTICLE_SELECTOR_CHARS,
        )
        .slice(0, MAX_ARTICLE_SELECTORS)
    : [];
  const { look, lookOnly } = value as Record<string, unknown>;
  return {
    html,
    url,
    ...(selectors.length > 0 ? { article: selectors } : {}),
    ...(look === true ? { look: true } : {}),
    ...(look === true && lookOnly === true ? { lookOnly: true } : {}),
  };
}
