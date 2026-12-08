import {
  LOOK_BLOCK_FORMS,
  type LookBlock,
  type LookBlockForm,
  type LookPage,
  type LookStyle,
  type WikiLook,
} from '@atlas/schema';
import { contrast, isDarkColour, readableOn, TEXT_CONTRAST } from './textColour';

/**
 * A wiki's own look on the app's guide pages (see `wikiLook.ts` in
 * `@atlas/schema`): the look's values set through elements' style objects
 * and CSS custom properties, never as CSS text, so the app's content
 * security policy (`style-src 'self'`) stays as it is. Everything is set
 * inside Guides only:
 *
 * - on the page area ({@link lookTokens}): the page's background (its
 *   colour and picture), words and font, and the app's theme colours
 *   worked out from them, so what the app adds to a page (checklists,
 *   notes, buttons, "Add to list") is in the page's colours and reads on
 *   it;
 * - on the page's own elements ({@link applyLook}): its headings, links,
 *   quotes, lists, code, forms and tables, the look of each part, then of
 *   each form, then the look the page's own blocks have by name, where the
 *   look says which and the page is still as the wiki wrote it.
 *
 * Every colour of words is shown with the contrast WCAG asks of text
 * (4.5 to 1) on the background it stands on, made lighter or darker where
 * it does not (see `textColour.ts`). The look is the same in the dark and
 * light themes: it is the wiki's, whatever the app's.
 */

/** What a look needs from its pack: the address of a picture, and the family a font file is loaded as. */
export interface LookContext {
  /** The address of a picture of the look (its id in `files`); null for one that is not here. */
  picture: (id: string) => string | null;
  /** By a family the look names, in lower case: the family its own font file is loaded as. */
  families: ReadonlyMap<string, string>;
}

/** The fonts a stack ends with when the wiki's are not on this computer. */
const FALLBACK_FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const FALLBACK_MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";

/** The names of fonts that are types of font, written without quotes. */
const GENERIC_FONTS = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'emoji',
  'math',
]);

/** A CSS string of `text`. */
const cssString = (text: string): string => `"${text.replace(/["\\\n]/gu, (c) => `\\${c}`)}"`;

/** A CSS address of `address`. */
export const cssUrl = (address: string): string => `url(${cssString(address)})`;

/**
 * A font stack of the names a look gives: a family the look has a file of
 * as the family it is loaded as, a type of font as it is, any other name as
 * a font of this computer; then the app's own, unless the stack ends with
 * a type of font.
 */
export function fontStack(
  names: readonly string[],
  families: ReadonlyMap<string, string>,
  fallback = FALLBACK_FONT,
): string {
  const written = names.map((name) => {
    const lower = name.toLowerCase();
    if (GENERIC_FONTS.has(lower)) return lower;
    return cssString(families.get(lower) ?? name);
  });
  const last = names.at(-1)?.toLowerCase();
  return last && GENERIC_FONTS.has(last) ? written.join(', ') : [...written, fallback].join(', ');
}

// ---------------------------------------------------------------------------
// Colours

type Rgba = [number, number, number, number];

const rgbaOf = (colour: string): Rgba => [
  parseInt(colour.slice(1, 3), 16),
  parseInt(colour.slice(3, 5), 16),
  parseInt(colour.slice(5, 7), 16),
  colour.length === 9 ? parseInt(colour.slice(7, 9), 16) / 255 : 1,
];

const hex = (channels: readonly number[]): string =>
  `#${channels
    .slice(0, 3)
    .map((c) =>
      Math.round(Math.min(255, Math.max(0, c)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

/** `colour` (`#rrggbb` or `#rrggbbaa`) laid over `behind` (`#rrggbb`): the colour seen. */
export function blend(colour: string, behind: string): string {
  const [r, g, b, a] = rgbaOf(colour);
  const [br, bg, bb] = rgbaOf(behind);
  return hex([r * a + br * (1 - a), g * a + bg * (1 - a), b * a + bb * (1 - a)]);
}

/** `a` moved toward `b` by `share` (0 to 1). */
export function mix(a: string, b: string, share: number): string {
  const x = rgbaOf(a);
  const y = rgbaOf(b);
  return hex([0, 1, 2].map((i) => x[i]! + (y[i]! - x[i]!) * share));
}

// ---------------------------------------------------------------------------
// The page area

/** The look of the page area: its properties, and the colours it is worked out from. */
export interface LookTokens {
  /** CSS properties (custom properties among them) for the page area's style object. */
  properties: Record<string, string>;
  /** The page's background colour (`#rrggbb`), whatever is drawn over it. */
  background: string;
  /** The colour of its words, readable on it. */
  text: string;
  /** The colour of its links, readable on it. */
  link: string;
  /** Whether the page is dark: light words on it. */
  dark: boolean;
}

/**
 * The look of the page area: the page's background and words, and the
 * app's theme colours worked out from them, so the app's own parts of a
 * page (surfaces, borders, muted words, its accent) suit the wiki's page.
 * A look that gives no background is on white, as a page of the web is.
 */
export function lookTokens(look: WikiLook, context: LookContext): LookTokens {
  const page = look.parts.page ?? {};
  // A see-through page is seen over the colour behind it, where the look says which.
  const backdrop = page.backdrop ? blend(page.backdrop, '#ffffff') : '#ffffff';
  const background = blend(page.background ?? '#ffffff', backdrop);
  const dark = isDarkColour(background);
  const text = readableOn(
    blend(page.colour ?? (dark ? '#e8e8e8' : '#202122'), background),
    background,
  );
  const linkColour = look.parts.link?.colour;
  const link = readableOn(
    linkColour ? blend(linkColour, background) : dark ? '#8ab4f8' : '#1a5fb4',
    background,
  );
  const muted = readableOn(mix(text, background, 0.35), background);
  const surface = mix(background, text, 0.04);
  const linkText = contrast('#ffffff', link) >= contrast('#000000', link) ? '#ffffff' : '#000000';
  const properties: Record<string, string> = {
    'color-scheme': dark ? 'dark' : 'light',
    '--atlas-bg': background,
    '--atlas-surface': surface,
    '--atlas-surface-raised': mix(background, text, 0.07),
    '--atlas-surface-hover': mix(background, text, 0.1),
    '--atlas-surface-translucent': `${surface}f0`,
    '--atlas-border': mix(background, text, 0.16),
    '--atlas-border-strong': mix(background, text, 0.28),
    '--atlas-text': text,
    '--atlas-muted': muted,
    '--atlas-accent': link,
    '--atlas-accent-strong': link,
    '--atlas-accent-text': linkText,
    '--atlas-accent-soft': `${link}29`,
    'background-color': background,
    color: text,
  };
  if (page.font) {
    const font = fontStack(page.font, context.families);
    properties['--atlas-font'] = font;
    properties['font-family'] = font;
  }
  const picture = page.picture ? context.picture(page.picture) : null;
  if (picture) {
    const repeat = page.pictureRepeat ?? 'repeat';
    const position = page.picturePosition?.join(' ') ?? '0% 0%';
    const size = !page.pictureSize
      ? 'auto'
      : typeof page.pictureSize === 'string'
        ? page.pictureSize
        : page.pictureSize.join(' ');
    if (page.backdrop && page.background) {
      // The wiki's panel over its page: the panel's see-through colour drawn over the page's
      // picture, on the page's colour, as the wiki shows it.
      const panel = page.background;
      properties['background-color'] = backdrop;
      properties['background-image'] = `linear-gradient(${panel}, ${panel}), ${cssUrl(picture)}`;
      properties['background-repeat'] = `repeat, ${repeat}`;
      properties['background-position'] = `0% 0%, ${position}`;
      properties['background-size'] = `auto, ${size}`;
      properties['background-attachment'] = 'local, local';
    } else {
      properties['background-image'] = cssUrl(picture);
      properties['background-repeat'] = repeat;
      if (page.picturePosition) properties['background-position'] = position;
      if (page.pictureSize) properties['background-size'] = size;
      // The picture stays where it is as the page scrolls over it, as a site's page background does.
      properties['background-attachment'] = 'local';
    }
  }
  return { properties, background, text, link, dark };
}

// ---------------------------------------------------------------------------
// One element

/** What an element shows of a style: the parts of a page's words only, or everything. */
type Reach = 'all' | 'words';

/**
 * The CSS properties of one style, by name, for `style.setProperty`: its
 * colours as the look gives them (made readable later, where they stand).
 * `reach` `words` leaves out the box (background, spacing, border).
 */
export function lookProperties(
  style: LookStyle,
  context: LookContext,
  reach: Reach = 'all',
  complete = false,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (style.colour) out.color = style.colour;
  if (style.font) {
    out['font-family'] = fontStack(
      style.font,
      context.families,
      style.font.some((name) => /mono|courier|consol/iu.test(name)) ? FALLBACK_MONO : FALLBACK_FONT,
    );
  }
  if (style.fontSize !== undefined) out['font-size'] = `${style.fontSize}px`;
  if (style.fontWeight !== undefined) out['font-weight'] = String(style.fontWeight);
  if (style.italic !== undefined) out['font-style'] = style.italic ? 'italic' : 'normal';
  if (style.lineHeight !== undefined) out['line-height'] = String(style.lineHeight);
  if (style.letterSpacing !== undefined) out['letter-spacing'] = `${style.letterSpacing}px`;
  if (style.textTransform) out['text-transform'] = style.textTransform;
  if (style.textAlign) out['text-align'] = style.textAlign;
  if (style.underline !== undefined)
    out['text-decoration-line'] = style.underline ? 'underline' : 'none';
  if (style.icon) {
    const picture = context.picture(style.icon.picture);
    if (picture) {
      out['--look-icon'] = cssUrl(picture);
      out['--look-icon-width'] = `${style.icon.width}px`;
      out['--look-icon-height'] = `${style.icon.height}px`;
    }
  }
  if (reach === 'words') return out;
  if (style.background) out['background-color'] = style.background;
  const picture = style.picture ? context.picture(style.picture) : null;
  if (picture) {
    out['background-image'] = cssUrl(picture);
    out['background-repeat'] = style.pictureRepeat ?? 'repeat';
    if (style.picturePosition) out['background-position'] = style.picturePosition.join(' ');
    if (style.pictureSize) {
      out['background-size'] =
        typeof style.pictureSize === 'string' ? style.pictureSize : style.pictureSize.join(' ');
    }
  }
  const sides = ['top', 'right', 'bottom', 'left'] as const;
  if (style.padding) out.padding = style.padding.map((n) => `${n}px`).join(' ');
  if (style.margin) {
    out['margin-top'] = `${style.margin[0]}px`;
    out['margin-bottom'] = `${style.margin[1]}px`;
  }
  sides.forEach((side, at) => {
    if (style.borderWidth) out[`border-${side}-width`] = `${style.borderWidth[at]}px`;
    if (style.borderStyle) out[`border-${side}-style`] = style.borderStyle[at]!;
    if (style.borderColour) out[`border-${side}-color`] = style.borderColour[at]!;
  });
  if (style.radius) out['border-radius'] = style.radius.map((n) => `${n}px`).join(' ');
  if (style.shadow) {
    const { x, y, blur, spread, colour } = style.shadow;
    out['box-shadow'] = `${x}px ${y}px ${blur}px ${spread}px ${colour}`;
  }
  if (style.listPicture) {
    const bullet = context.picture(style.listPicture);
    if (bullet) out['list-style-image'] = cssUrl(bullet);
  }
  if (complete) {
    // A block's look is all of it: what it does not have, the wiki's block did not have either,
    // so nothing of the app's own frame, nor of another block's look, shows through.
    if (!style.background) out['background-color'] = 'transparent';
    out['background-image'] ??= 'none';
    if (!style.padding) out.padding = '0px';
    if (!style.borderWidth) {
      for (const side of sides) out[`border-${side}-style`] = 'none';
    }
    if (!style.radius) out['border-radius'] = '0px';
    if (!style.shadow) out['box-shadow'] = 'none';
  }
  return out;
}

// ---------------------------------------------------------------------------
// The elements of a page

/** The forms of a page as the app shows them, by their class (see `markdownForms.ts`). */
const FORM_CLASSES: Record<Exclude<LookBlockForm, 'table'>, string> = {
  card: 'guide-card',
  side: 'guide-side',
  row: 'guide-row',
  columns: 'guide-columns',
  centred: 'guide-centred',
};
const FORM_SELECTOR = Object.values(FORM_CLASSES)
  .map((name) => `.${name}`)
  .join(', ');

const formOf = (element: Element): Exclude<LookBlockForm, 'table'> | null => {
  for (const form of LOOK_BLOCK_FORMS) {
    if (form !== 'table' && element.classList.contains(FORM_CLASSES[form])) return form;
  }
  return null;
};

/** The class of an element with a small picture before it (`guides.css`). */
export const LOOK_ICON_CLASS = 'look-icon';

/** The look shown on one page. */
export interface PageLook {
  look: WikiLook;
  context: LookContext;
  tokens: LookTokens;
  /** Which named look each form and table of the page has; null for a page changed since. */
  names: LookPage | null;
}

/** `Node.DOCUMENT_POSITION_FOLLOWING`, written out so the module is read outside a page too. */
const DOCUMENT_POSITION_FOLLOWING = 4;

/** What was set on each element, so it can be taken off again. */
type Applied = Map<HTMLElement, { properties: string[]; icon: boolean }>;

const appliedTo = new WeakMap<HTMLElement, Applied>();

/** Takes off what {@link applyLook} set under `root`. */
export function clearLook(root: HTMLElement): void {
  const applied = appliedTo.get(root);
  if (!applied) return;
  for (const [element, { properties, icon }] of applied) {
    for (const property of properties) element.style.removeProperty(property);
    if (icon) element.classList.remove(LOOK_ICON_CLASS);
  }
  appliedTo.delete(root);
}

/**
 * Sets the look of a page on its elements under `root` (the page's body,
 * and its title when `title` is given), after taking off what was set
 * before: the parts first, each form and table next, the page's named
 * blocks last, each one's values over the one before; then each colour of
 * words is made readable on the background it stands on.
 */
export function applyLook(
  root: HTMLElement,
  shown: PageLook | null,
  title?: HTMLElement | null,
): void {
  clearLook(root);
  if (!shown) return;
  const { look, context, names, tokens } = shown;
  const wanted = new Map<HTMLElement, Record<string, string>>();
  const add = (
    element: HTMLElement,
    style: LookStyle | undefined,
    reach: Reach = 'all',
    complete = false,
  ) => {
    if (!style) return;
    const properties = lookProperties(style, context, reach, complete);
    if (Object.keys(properties).length === 0) return;
    wanted.set(element, { ...wanted.get(element), ...properties });
  };
  const all = <T extends Element = HTMLElement>(selector: string) => [
    ...root.querySelectorAll<T & HTMLElement>(selector),
  ];
  const { parts } = look;

  // The parts of every page; a title alone is a heading only.
  if (title !== root) add(root, parts.page, 'words');
  for (const level of [1, 2, 3, 4, 5, 6] as const) {
    const style = parts[`h${level}`];
    for (const heading of all(`h${level}`)) add(heading, style);
    if (level === 1 && title) add(title, style);
  }
  for (const quote of all('blockquote')) add(quote, parts.quote);
  for (const list of all('ul, ol')) {
    if (list.closest('.guide-row, .guide-columns') || list.classList.contains('guide-tiles')) {
      add(list, parts.list, 'words');
    } else add(list, parts.list);
  }
  for (const code of all('pre')) add(code, parts.code);
  for (const code of all('code')) if (!code.closest('pre')) add(code, parts.code, 'words');
  for (const link of all('a')) add(link, parts.link, 'words');

  // The forms and tables: each in the look the page names for it, else the wiki's commonest of
  // its form. A block's look is the whole of it, so one block's frame never shows on another.
  const forms = all(FORM_SELECTOR);
  const tables = all<HTMLTableElement>('table');
  const block = (element: HTMLElement, form: LookBlockForm, given: LookBlock | undefined) => {
    if (!given) return;
    add(element, given.box, 'all', true);
    if (form === 'card') {
      const cardTitle = element.querySelector<HTMLElement>(':scope > .guide-card-title');
      if (cardTitle && given.title) {
        add(cardTitle, given.title, 'all', true);
        // The wiki's title stands inside its box, not across the app's edge to edge.
        wanted.set(cardTitle, {
          ...wanted.get(cardTitle),
          'margin-left': '0px',
          'margin-right': '0px',
        });
      }
    }
    if (form === 'table') {
      if (given.box?.radius) {
        // Rounded corners show only on a table whose cells stand apart.
        wanted.set(element, {
          ...wanted.get(element),
          'border-collapse': 'separate',
          'border-spacing': '0px',
        });
      }
      for (const cell of element.querySelectorAll<HTMLElement>('th, td')) {
        if (cell.closest('table') !== element) continue;
        add(cell, cell.tagName === 'TH' ? given.head : given.cell, 'all', true);
      }
      // A box of facts framed by the wiki's own table: the app's frame around it goes.
      const box = element.parentElement?.closest<HTMLElement>('.guide-box');
      if (box && box.contains(element) && (given.box?.borderWidth || given.box?.background)) {
        wanted.set(box, {
          ...wanted.get(box),
          'border-top-style': 'none',
          'border-right-style': 'none',
          'border-bottom-style': 'none',
          'border-left-style': 'none',
          'background-color': 'transparent',
          'border-radius': '0px',
          'box-shadow': 'none',
          overflow: 'visible',
        });
      }
    }
  };
  // A page's named blocks, only where the page has as many forms and tables as the wiki's had.
  const formNames = names?.forms?.length === forms.length ? names.forms : null;
  const tableNames = names?.tables?.length === tables.length ? names.tables : null;
  forms.forEach((element, at) => {
    const form = formOf(element);
    if (!form) return;
    const name = formNames?.[at];
    block(element, form, (name ? look.blocks?.[name] : undefined) ?? look.forms?.[form]);
  });
  tables.forEach((table, at) => {
    const name = tableNames?.[at];
    block(table, 'table', (name ? look.blocks?.[name] : undefined) ?? look.forms?.table);
  });

  readable(root, wanted, tokens, all('a'));

  const applied: Applied = new Map();
  for (const [element, properties] of wanted) {
    for (const [property, value] of Object.entries(properties)) {
      element.style.setProperty(property, value);
    }
    const icon = properties['--look-icon'] !== undefined;
    if (icon) element.classList.add(LOOK_ICON_CLASS);
    applied.set(element, { properties: Object.keys(properties), icon });
  }
  appliedTo.set(root, applied);
}

/** A colour a look set (`#…`); null for none, or one that is not a colour (`transparent`). */
const colourIn = (value: string | undefined): string | null =>
  value?.startsWith('#') ? value : null;

/**
 * Makes every colour of words in `wanted` readable on the background it
 * stands on (the nearest background set at or above it, laid over the
 * page's), and gives an element whose own background the words it would
 * take from above do not read on, and each link in it, a colour that does.
 */
function readable(
  root: HTMLElement,
  wanted: Map<HTMLElement, Record<string, string>>,
  tokens: LookTokens,
  links: readonly HTMLElement[],
): void {
  const behind = new Map<Element, string>();
  const backgroundOf = (element: Element | null): string => {
    if (!element) return tokens.background;
    const known = behind.get(element);
    if (known) return known;
    const parent = element === root ? null : element.parentElement;
    const own = colourIn(wanted.get(element as HTMLElement)?.['background-color']);
    const seen = own ? blend(own, backgroundOf(parent)) : backgroundOf(parent);
    behind.set(element, seen);
    return seen;
  };
  const words = new Map<Element, string>();
  const colourOf = (element: Element | null): string => {
    if (!element) return tokens.text;
    const known = words.get(element);
    if (known) return known;
    const parent = element === root ? null : element.parentElement;
    const own = wanted.get(element as HTMLElement)?.color;
    const seen = own ? blend(own, backgroundOf(element)) : colourOf(parent);
    words.set(element, seen);
    return seen;
  };
  // Outer elements first, so an inner one reads the colour its outer one shows.
  const ordered = [...wanted.keys()].sort((a, b) =>
    a === b ? 0 : a.compareDocumentPosition(b) & DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
  );
  for (const element of ordered) {
    const properties = wanted.get(element)!;
    const background = backgroundOf(element);
    if (properties.color) {
      properties.color = readableOn(blend(properties.color, background), background);
      words.set(element, properties.color);
    } else if (colourIn(properties['background-color'])) {
      const inherited = colourOf(element === root ? null : element.parentElement);
      if (contrast(inherited, background) < TEXT_CONTRAST) {
        properties.color = readableOn(inherited, background);
        words.set(element, properties.color);
      }
    }
  }
  // A link on a background of its own takes the page's link colour, made readable there.
  for (const link of links) {
    const properties = wanted.get(link);
    if (properties?.color) continue;
    const background = backgroundOf(link);
    if (contrast(tokens.link, background) >= TEXT_CONTRAST) continue;
    wanted.set(link, { ...properties, color: readableOn(tokens.link, background) });
  }
}
