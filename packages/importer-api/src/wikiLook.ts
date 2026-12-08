import {
  LOOK_BLOCK_FORMS,
  LOOK_FONT_NAME,
  LOOK_PARTS,
  LOOK_PLACE,
  LOOK_RANGE,
  MAX_LOOK_BLOCKS,
  MAX_LOOK_FILES,
  MAX_LOOK_FONTS,
  MAX_LOOK_PAGES,
  MAX_LOOK_PAGE_BLOCKS,
  WIKI_LOOK_VERSION,
  lookLength,
  readWikiLook,
  wikiLookSchema,
  type LookBlock,
  type LookBlockForm,
  type LookChoice,
  type LookFile,
  type LookPage,
  type LookPart,
  type LookStyle,
  type WikiLook,
} from '@atlas/schema';
import type { LayoutFont, LayoutStyle, LayoutStylesNote } from './layoutNotes';

/**
 * Making a wiki's own look (`look.json`, see `wikiLook.ts` in
 * `@atlas/schema`) from the notes of its pages' look (`data-atlas-styles`,
 * see `LAYOUT_LOOK_SCRIPT` in `layoutNotes.ts`), for an importer: each
 * value the browser computed is read as a value of its kind and kept only
 * when it is one (a colour, a length within bounds, a font's name), so no
 * text of a site's style sheet ever reaches the app.
 *
 * An importer hands {@link WikiLookBuilder} each page it converts, with
 * which noted look is which part of the page (its links, headings, quotes,
 * lists) and which is each form and table it wrote, in the page's order.
 * The builder keeps the commonest look of each part and form as the
 * wiki's, names the looks of single blocks that differ from it
 * (`look-1`, …) and lists the pictures and font files the looks use, each
 * with the address the app fetches it from (`remote`) when the importer
 * says the app may: the app fetches those as it fetches pages, from the
 * wiki's own host or the hosts its importer names only (see
 * `SiteInfo.fileHosts`), never for pages read as the person browsed.
 */

/** The notes of one look as the browser gave them, its page's look around it (for a see-through colour). */
type Raw = LayoutStyle;

/** A colour in `rgb()` or `rgba()` as red, green, blue (0 to 255) and alpha (0 to 1); null for another. */
export function rgbaOf(text: string | undefined): [number, number, number, number] | null {
  const match = /^rgba?\(([^)]*)\)$/u.exec((text ?? '').trim());
  if (!match) {
    if ((text ?? '').trim() === 'transparent') return [0, 0, 0, 0];
    return null;
  }
  const parts = match[1]!.split(/[\s,/]+/u).filter(Boolean);
  if (parts.length < 3) return null;
  const channel = (value: string) =>
    value.endsWith('%') ? (parseFloat(value) * 255) / 100 : parseFloat(value);
  const rgb = parts.slice(0, 3).map(channel);
  const alpha =
    parts.length > 3
      ? parts[3]!.endsWith('%')
        ? parseFloat(parts[3]!) / 100
        : parseFloat(parts[3]!)
      : 1;
  if ([...rgb, alpha].some((value) => !Number.isFinite(value))) return null;
  const clamp = (value: number, high: number) => Math.min(high, Math.max(0, value));
  return [clamp(rgb[0]!, 255), clamp(rgb[1]!, 255), clamp(rgb[2]!, 255), clamp(alpha, 1)];
}

const hex2 = (value: number) => Math.round(value).toString(16).padStart(2, '0').slice(-2);

/**
 * A computed colour as a look keeps it: `#rrggbb`, or `#rrggbbaa` when it
 * is see-through and `alpha` is allowed; laid over `behind` when it is
 * see-through and `alpha` is not; null for a colour not shown (wholly
 * see-through) or not written `rgb()`.
 */
export function lookColour(
  text: string | undefined,
  options: { alpha?: boolean; behind?: string } = {},
): string | null {
  const rgba = rgbaOf(text);
  if (!rgba || rgba[3] < 0.02) return null;
  const [r, g, b, a] = rgba;
  if (a >= 0.995) return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
  if (options.alpha) return `#${hex2(r)}${hex2(g)}${hex2(b)}${hex2(a * 255)}`;
  const under = rgbaOf(options.behind) ?? [255, 255, 255, 1];
  const mix = (top: number, bottom: number) => top * a + bottom * (1 - a);
  return `#${hex2(mix(r, under[0]))}${hex2(mix(g, under[1]))}${hex2(mix(b, under[2]))}`;
}

/** A length in pixels (`12px`, `0`); null for another unit or none. */
const pixels = (text: string | undefined): number | null => {
  const match = /^(-?\d+(?:\.\d+)?)(?:px)?$/u.exec((text ?? '').trim());
  return match ? Number(match[1]) : null;
};

/** The names of a font family list, each one a look keeps; the generic families too. */
export function fontNames(text: string | undefined): string[] {
  const out: string[] = [];
  for (const part of (text ?? '').split(',')) {
    const name = part
      .trim()
      .replace(/^["']|["']$/gu, '')
      .trim();
    if (name && LOOK_FONT_NAME.test(name) && !out.includes(name)) out.push(name);
    if (out.length >= 6) break;
  }
  return out;
}

/** The first address of a computed picture value (`url("…")`, the first layer that is one); null for none. */
export function pictureAddress(text: string | undefined): string | null {
  const match =
    /url\(\s*"((?:[^"\\]|\\.)*)"\s*\)|url\(\s*'([^']*)'\s*\)|url\(\s*([^)\s"']+)\s*\)/u.exec(
      text ?? '',
    );
  if (!match) return null;
  const given = (match[1] ?? match[2] ?? match[3] ?? '').replace(/\\(.)/gu, '$1');
  try {
    const url = new URL(given);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || url.href.length > 2048) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** The first layer of a value of several (`a, b`), as the browser lists a background's layers. */
const firstLayer = (text: string | undefined) => (text ?? '').split(',')[0]!.trim();

const REPEATS: Record<string, LookStyle['pictureRepeat']> = {
  repeat: 'repeat',
  'repeat repeat': 'repeat',
  'repeat-x': 'repeat-x',
  'repeat no-repeat': 'repeat-x',
  'repeat-y': 'repeat-y',
  'no-repeat repeat': 'repeat-y',
  'no-repeat': 'no-repeat',
  'no-repeat no-repeat': 'no-repeat',
  space: 'space',
  'space space': 'space',
  round: 'round',
  'round round': 'round',
};

const ALIGNS: Record<string, LookStyle['textAlign']> = {
  left: 'left',
  start: 'left',
  right: 'right',
  end: 'right',
  center: 'center',
  '-webkit-center': 'center',
  '-moz-center': 'center',
  justify: 'justify',
};

const BORDER_STYLE = /^(?:none|solid|dashed|dotted|double|groove|ridge|inset|outset)$/u;

/** A position or a size of a background picture as a look keeps it: two places. */
function places(text: string | undefined): [string, string] | null {
  const words = firstLayer(text)
    .split(/\s+/u)
    .filter(Boolean)
    .map((word) => (word === '0' ? '0px' : word));
  if (words.length === 1) words.push(words[0] === 'auto' ? 'auto' : '50%');
  if (words.length !== 2 || !words.every((word) => LOOK_PLACE.test(word))) return null;
  return [words[0]!, words[1]!];
}

/** What a look needs of the files it names: a picture by its address. */
export interface LookPictures {
  /** The id of the picture at `address`, listed for the look; null when it cannot be kept. */
  picture(address: string): string | null;
}

/**
 * A look the browser computed, as a look keeps it (see `lookStyleSchema`
 * in `@atlas/schema`): every value read as one of its kind, the rest left
 * out. `behind` is the colour behind the element (its page's), over which
 * a see-through text colour is laid. `parts` limits the values to those
 * that make sense for what it is: `text` (colour, font and spacing of
 * words, no box), or `box` (all).
 */
export function lookStyleOf(
  raw: Raw,
  pictures: LookPictures,
  options: { behind?: string; text?: boolean } = {},
): LookStyle {
  const out: LookStyle = {};
  const background = lookColour(raw.bg, { alpha: true });
  const behind = raw.bg && background ? raw.bg : options.behind;
  const colour = lookColour(raw.c, { behind });
  if (colour) out.colour = colour;
  const font = fontNames(raw.ff);
  if (font.length > 0) out.font = font;
  const size = pixels(raw.fs);
  if (size !== null && size > 0) out.fontSize = lookLength('fontSize', size);
  const weight = Number(raw.fw);
  if (Number.isFinite(weight) && weight >= 1 && weight <= 1000) {
    out.fontWeight = Math.min(900, Math.max(100, Math.round(weight / 100) * 100));
  }
  if (raw.fi && /^(?:italic|oblique)/u.test(raw.fi)) out.italic = true;
  const line = pixels(raw.lh);
  if (line !== null && size !== null && size > 0)
    out.lineHeight = lookLength('lineHeight', line / size);
  const spacing = pixels(raw.ls);
  if (spacing !== null && spacing !== 0) out.letterSpacing = lookLength('letterSpacing', spacing);
  if (raw.tt && /^(?:uppercase|lowercase|capitalize)$/u.test(raw.tt)) {
    out.textTransform = raw.tt as LookStyle['textTransform'];
  }
  if (raw.td !== undefined) out.underline = /\bunderline\b/u.test(raw.td);
  if (options.text) return out;

  const align = ALIGNS[(raw.ta ?? '').trim()];
  if (align && align !== 'left') out.textAlign = align;
  if (background) out.background = background;
  const picture = pictureAddress(raw.bi);
  const pictureId = picture ? pictures.picture(picture) : null;
  if (pictureId) {
    out.picture = pictureId;
    const repeat = REPEATS[firstLayer(raw.br)];
    if (repeat) out.pictureRepeat = repeat;
    const position = places(raw.bp);
    if (position) out.picturePosition = position;
    const shown = firstLayer(raw.bs);
    if (shown === 'cover' || shown === 'contain') out.pictureSize = shown;
    else {
      const sized = places(raw.bs);
      if (sized && !(sized[0] === 'auto' && sized[1] === 'auto')) out.pictureSize = sized;
    }
  }
  const four = (text: string | undefined, key: 'padding' | 'borderWidth' | 'radius') => {
    const values = (text ?? '').split(/\s+/u).filter(Boolean).map(pixels);
    if (values.length !== 4 || values.some((value) => value === null)) return null;
    return values.map((value) => lookLength(key, value!)) as [number, number, number, number];
  };
  const padding = four(raw.p, 'padding');
  if (padding?.some((value) => value > 0)) out.padding = padding;
  const margin = (raw.m ?? '').split(/\s+/u).filter(Boolean).map(pixels);
  if (margin.length === 2 && margin.every((value) => value !== null)) {
    out.margin = [lookLength('margin', margin[0]!), lookLength('margin', margin[1]!)];
  }
  const widths = four(raw.bw, 'borderWidth');
  const styles = (raw.bst ?? '').split(/\s+/u).filter(Boolean);
  const colours = (raw.bc ?? '').split('|').map((text) => lookColour(text, { behind }));
  if (
    widths &&
    styles.length === 4 &&
    styles.every((style) => BORDER_STYLE.test(style)) &&
    colours.length === 4
  ) {
    out.borderWidth = widths;
    out.borderStyle = styles as NonNullable<LookStyle['borderStyle']>;
    // A side with no colour shown has no border to show.
    out.borderColour = colours.map((colour, at) => {
      if (colour === null) {
        out.borderStyle![at] = 'none';
        return '#000000';
      }
      return colour;
    }) as [string, string, string, string];
  }
  const radius = four(raw.r, 'radius');
  if (radius?.some((value) => value > 0)) out.radius = radius;
  const shadow = shadowOf(raw.sh, behind);
  if (shadow) out.shadow = shadow;
  const list = pictureAddress(raw.li);
  const listId = list ? pictures.picture(list) : null;
  if (listId) out.listPicture = listId;
  const icon = raw.i;
  const iconAddress = icon ? pictureAddress(icon.bi) : null;
  const iconId = iconAddress ? pictures.picture(iconAddress) : null;
  if (iconId) {
    const side = (text: string | undefined) => {
      const value = pixels(text);
      return lookLength('iconSide', value !== null && value > 0 ? value : 16);
    };
    out.icon = { picture: iconId, width: side(icon?.w), height: side(icon?.h) };
  }
  return out;
}

/** The first shadow of a computed `box-shadow` (its colour first, as browsers give it); null for none or an inset one. */
function shadowOf(
  text: string | undefined,
  behind: string | undefined,
): LookStyle['shadow'] | null {
  if (!text || text === 'none' || /\binset\b/u.test(text)) return null;
  const match =
    /^(rgba?\([^)]*\))\s+(-?[\d.]+px)\s+(-?[\d.]+px)(?:\s+([\d.]+px))?(?:\s+(-?[\d.]+px))?/u.exec(
      text.trim(),
    );
  if (!match) return null;
  const colour = lookColour(match[1], { alpha: true, behind });
  if (!colour) return null;
  return {
    x: lookLength('shadow', pixels(match[2])!),
    y: lookLength('shadow', pixels(match[3])!),
    blur: Math.max(0, lookLength('shadow', pixels(match[4]) ?? 0)),
    spread: lookLength('shadow', pixels(match[5]) ?? 0),
    colour,
  };
}

/** Which noted look is which part of a page, and which is each form and table, in the page's order. */
export interface PageLookUse {
  /** By part of the page, the number of the look of an element that is one (the page's own: `page`). */
  parts: Partial<Record<LookPart, number>>;
  /** Each form the page's Markdown has, in its order: the look of its box and of a card's title. */
  forms: ({ form: LookBlockForm; box?: number; title?: number } | null)[];
  /** Each table the page's Markdown has, in its order: the look of the table, a heading cell and a cell. */
  tables: ({ box?: number; head?: number; cell?: number } | null)[];
}

/** What a site's rules file says of its look (`look` of a part), for the builder. */
export interface LookRules {
  shown?: LookChoice;
  colours?: { page?: string; text?: string; links?: string; headings?: string };
  fonts?: { text?: string[]; headings?: string[] };
}

/** How the builder lists the files a look uses. */
export interface LookBuilderOptions {
  /**
   * Whether the app may fetch the file at `address` for the look: an
   * importer gives the addresses of the wiki's own host and of the hosts
   * it names, for pages read in a way the app fetches by itself. A file
   * it may not fetch is left out, and the looks that name it show without
   * it.
   */
  fetches(address: string): boolean;
  /** The rules file's say. */
  rules?: LookRules;
  /** The pages are all being written again (a game built again): the parts are counted afresh. */
  afresh?: boolean;
}

/** A short hash of a text, for names of files. */
function hashOf(text: string): string {
  let a = 2166136261;
  let b = 5381;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619) >>> 0;
    b = (Math.imul(b, 33) ^ code) >>> 0;
  }
  return `${a.toString(36)}${b.toString(36)}`;
}

/** The format of a font file by its address or its stated format, best first; null for one the app does not keep. */
function fontFormat(src: { url: string; format?: string }): { ext: string; rank: number } | null {
  const format = (src.format ?? '').toLowerCase();
  const path = (() => {
    try {
      return new URL(src.url).pathname.toLowerCase();
    } catch {
      return '';
    }
  })();
  if (format === 'woff2' || (!format && path.endsWith('.woff2'))) return { ext: 'woff2', rank: 0 };
  if (format === 'woff' || (!format && path.endsWith('.woff'))) return { ext: 'woff', rank: 1 };
  if (format === 'truetype' || (!format && path.endsWith('.ttf'))) return { ext: 'ttf', rank: 2 };
  if (format === 'opentype' || (!format && path.endsWith('.otf'))) return { ext: 'otf', rank: 3 };
  return null;
}

/** The characters a font file is for, as a look keeps them; undefined for all of them, or for a range not in its form. */
function rangeOf(text: string | undefined): string | undefined {
  const parts = (text ?? '')
    .split(',')
    .map((part) => part.trim().toUpperCase())
    .filter(Boolean);
  const range = parts.join(', ');
  return parts.length > 0 && range.length <= 2000 && LOOK_RANGE.test(range) ? range : undefined;
}

/** Whether a font file is for the letters of English (all characters, or a range with "A" in it). */
function holdsLatin(range: string | undefined): boolean {
  if (!range) return true;
  return range.split(', ').some((part) => {
    const match = /^U\+([0-9A-F?]+)(?:-([0-9A-F]+))?$/u.exec(part);
    if (!match) return false;
    const low = parseInt(match[1]!.replaceAll('?', '0'), 16);
    const high = parseInt(match[2] ?? match[1]!.replaceAll('?', 'F'), 16);
    return low <= 0x41 && high >= 0x41;
  });
}

/** The colour a rules file gives, as a look keeps it; null for none or one not `#` and six digits. */
const ruleColour = (text: string | undefined) =>
  text && /^#[0-9a-fA-F]{6}$/u.test(text) ? text.toLowerCase() : null;

/**
 * Builds a wiki's look page by page (see the top of this file). Start it
 * with the look the pack has (`previous`): the parts it has stay, unless
 * `afresh`; its named looks keep their names; its pages not handed again
 * keep theirs.
 */
export class WikiLookBuilder {
  private readonly files = new Map<string, LookFile>();
  private readonly byAddress = new Map<string, string>();
  private readonly partVotes = new Map<
    LookPart,
    Map<string, { style: LookStyle; count: number }>
  >();
  private readonly formVotes = new Map<
    LookBlockForm,
    Map<string, { block: LookBlock; count: number }>
  >();
  private readonly pageBlocks = new Map<
    string,
    { forms: (LookBlock | null)[]; tables: (LookBlock | null)[]; form: (LookBlockForm | null)[] }
  >();
  private readonly fonts: LayoutFont[] = [];
  private readonly previous: WikiLook | null;

  constructor(
    previous: WikiLook | null | undefined,
    private readonly options: LookBuilderOptions,
  ) {
    this.previous = previous ? readWikiLook(previous) : null;
    // The files the look had stay known by their addresses, so they keep their ids.
    for (const file of this.previous?.files ?? []) {
      if (file.remote) this.byAddress.set(`${file.type} ${file.remote}`, file.id);
    }
  }

  private pictures: LookPictures = {
    picture: (address) => {
      const key = `picture ${address}`;
      const known = this.byAddress.get(key);
      if (known) {
        if (!this.files.has(known)) this.files.set(known, this.fileOf(known, address, 'png'));
        return known;
      }
      if (!this.options.fetches(address) || this.files.size >= MAX_LOOK_FILES) return null;
      const id = `p-${hashOf(address)}`.slice(0, 64);
      this.byAddress.set(key, id);
      this.files.set(id, this.fileOf(id, address, 'png'));
      return id;
    },
  };

  private fileOf(id: string, address: string, ext: string): LookFile {
    return {
      id,
      type: ext === 'png' ? 'picture' : 'font',
      file: `look/${id}.${ext}`,
      remote: address,
    };
  }

  /**
   * Adds the look of one page: its notes, and which of them is which part,
   * form and table (`use`). `guideId` is the guide the page became.
   */
  page(guideId: string, note: LayoutStylesNote, use: PageLookUse): void {
    const page = use.parts.page !== undefined ? note.styles[use.parts.page] : undefined;
    const pageRaw: Raw = { ...note.page, ...(page ?? {}) };
    // The colour behind the page: its own, else the one the notes say is behind it.
    const behind = page?.bg && lookColour(page.bg) ? page.bg : note.page.bg;
    const raw = (index: number | undefined) =>
      index === undefined ? undefined : note.styles[index];
    const vote = (part: LookPart, style: LookStyle) => {
      if (Object.keys(style).length === 0) return;
      const votes =
        this.partVotes.get(part) ?? new Map<string, { style: LookStyle; count: number }>();
      this.partVotes.set(part, votes);
      const key = JSON.stringify(style);
      const known = votes.get(key);
      if (known) known.count++;
      else votes.set(key, { style, count: 1 });
    };
    const pageStyle = lookStyleOf(
      {
        ...pageRaw,
        bg: behind ?? pageRaw.bg,
        m: undefined,
        p: undefined,
        bw: undefined,
        r: undefined,
        sh: undefined,
      },
      this.pictures,
    );
    // A see-through page: over the colour behind it. Its picture is drawn under it when the
    // picture is the page's behind (a panel over a textured page), else the colour is made opaque.
    const under = lookColour(note.page.ubg);
    if (pageStyle.background?.length === 9 && under) {
      if (pageStyle.picture && note.page.pu === '1' && !page?.bi) pageStyle.backdrop = under;
      else {
        const opaque = lookColour(behind ?? pageRaw.bg, { behind: note.page.ubg });
        if (opaque) pageStyle.background = opaque;
      }
    }
    vote('page', pageStyle);
    for (const part of LOOK_PARTS) {
      if (part === 'page') continue;
      const given = raw(use.parts[part]);
      if (!given) continue;
      const text = part === 'link';
      vote(part, lookStyleOf(given, this.pictures, { behind, text }));
    }
    const blockOf = (entries: Partial<Record<keyof LookBlock, number>>): LookBlock | null => {
      const out: LookBlock = {};
      for (const key of ['box', 'title', 'head', 'cell'] as const) {
        const given = raw(entries[key]);
        if (!given) continue;
        const style = lookStyleOf(given, this.pictures, { behind });
        if (Object.keys(style).length > 0) out[key] = style;
      }
      return Object.keys(out).length > 0 ? out : null;
    };
    const forms: (LookBlock | null)[] = [];
    const kinds: (LookBlockForm | null)[] = [];
    for (const entry of use.forms.slice(0, MAX_LOOK_PAGE_BLOCKS)) {
      const block = entry ? blockOf(entry) : null;
      forms.push(block);
      kinds.push(entry?.form ?? null);
      if (entry && block) this.voteForm(entry.form, block);
    }
    const tables: (LookBlock | null)[] = [];
    for (const entry of use.tables.slice(0, MAX_LOOK_PAGE_BLOCKS)) {
      const block = entry ? blockOf(entry) : null;
      tables.push(block);
      if (block) this.voteForm('table', block);
    }
    this.pageBlocks.set(guideId, { forms, tables, form: kinds });
    for (const font of note.fonts) if (this.fonts.length < 200) this.fonts.push(font);
  }

  private voteForm(form: LookBlockForm, block: LookBlock): void {
    const votes =
      this.formVotes.get(form) ?? new Map<string, { block: LookBlock; count: number }>();
    this.formVotes.set(form, votes);
    const key = JSON.stringify(block);
    const known = votes.get(key);
    if (known) known.count++;
    else votes.set(key, { block, count: 1 });
  }

  /** The look, checked; null when nothing of it is known. */
  look(): WikiLook | null {
    const previous = this.previous;
    const afresh = this.options.afresh === true;
    const commonest = <T>(votes: Map<string, { count: number } & T> | undefined) => {
      let best: ({ count: number } & T) | null = null;
      for (const entry of votes?.values() ?? [])
        if (!best || entry.count > best.count) best = entry;
      return best;
    };
    const parts: WikiLook['parts'] = {};
    for (const part of LOOK_PARTS) {
      const kept = afresh ? undefined : previous?.parts[part];
      const chosen = kept ?? commonest(this.partVotes.get(part))?.style;
      if (chosen) parts[part] = chosen;
    }
    this.applyRules(parts);
    const forms: NonNullable<WikiLook['forms']> = {};
    for (const form of LOOK_BLOCK_FORMS) {
      const kept = afresh ? undefined : previous?.forms?.[form];
      const chosen = kept ?? commonest(this.formVotes.get(form))?.block;
      if (chosen) forms[form] = chosen;
    }
    // Named looks: those of single blocks unlike their form's own, the names the look had kept.
    const names = new Map<string, string>();
    for (const [name, block] of Object.entries(previous?.blocks ?? {})) {
      names.set(JSON.stringify(block), name);
    }
    let next = 1;
    const used = new Set(names.values());
    const blocks: Record<string, LookBlock> = {};
    const nameOf = (block: LookBlock | null, form: LookBlockForm | null): string | null => {
      if (!block || !form) return null;
      const key = JSON.stringify(block);
      if (forms[form] && JSON.stringify(forms[form]) === key) return null;
      let name = names.get(key);
      if (!name) {
        if (Object.keys(blocks).length >= MAX_LOOK_BLOCKS) return null;
        while (used.has(`look-${next}`)) next++;
        name = `look-${next}`;
        used.add(name);
        names.set(key, name);
      }
      if (!blocks[name]) {
        if (Object.keys(blocks).length >= MAX_LOOK_BLOCKS) return null;
        blocks[name] = block;
      }
      return name;
    };
    const pages: Record<string, LookPage> = {};
    // The pages of the look before that were not handed again keep their named looks.
    if (!afresh) {
      for (const [id, page] of Object.entries(previous?.pages ?? {})) {
        if (this.pageBlocks.has(id)) continue;
        const keep = (list: (string | null)[] | undefined) =>
          list?.map((name) => {
            const block = name ? previous?.blocks?.[name] : undefined;
            if (!block || !name) return null;
            if (!blocks[name] && Object.keys(blocks).length < MAX_LOOK_BLOCKS) blocks[name] = block;
            return blocks[name] ? name : null;
          });
        const keptForms = keep(page.forms);
        const keptTables = keep(page.tables);
        pages[id] = {
          ...(keptForms ? { forms: keptForms } : {}),
          ...(keptTables ? { tables: keptTables } : {}),
        };
      }
    }
    for (const [id, page] of this.pageBlocks) {
      if (Object.keys(pages).length >= MAX_LOOK_PAGES) break;
      const formNames = page.forms.map((block, at) => nameOf(block, page.form[at] ?? null));
      const tableNames = page.tables.map((block) => nameOf(block, 'table'));
      if (formNames.every((name) => name === null) && tableNames.every((name) => name === null)) {
        continue;
      }
      pages[id] = { forms: formNames, tables: tableNames };
    }
    const files = this.usedFiles(parts, forms, blocks);
    const look: WikiLook = {
      version: WIKI_LOOK_VERSION,
      ...(this.options.rules?.shown ? { shown: this.options.rules.shown } : {}),
      parts,
      ...(Object.keys(forms).length > 0 ? { forms } : {}),
      ...(Object.keys(blocks).length > 0 ? { blocks } : {}),
      ...(Object.keys(pages).length > 0 ? { pages } : {}),
      ...(files.length > 0 ? { files } : {}),
    };
    if (Object.keys(parts).length === 0 && Object.keys(forms).length === 0) return null;
    const checked = wikiLookSchema.safeParse(look);
    return checked.success ? checked.data : null;
  }

  /** The colours and fonts the rules file gives, over those read. */
  private applyRules(parts: WikiLook['parts']): void {
    const rules = this.options.rules;
    if (!rules) return;
    const set = (part: LookPart, values: LookStyle) => {
      parts[part] = { ...(parts[part] ?? {}), ...values };
    };
    const page = ruleColour(rules.colours?.page);
    if (page) set('page', { background: page });
    const text = ruleColour(rules.colours?.text);
    if (text) set('page', { colour: text });
    const links = ruleColour(rules.colours?.links);
    if (links) set('link', { colour: links });
    const headings = ruleColour(rules.colours?.headings);
    const names = (list: string[] | undefined) =>
      (list ?? []).filter((name) => LOOK_FONT_NAME.test(name)).slice(0, 6);
    const textFont = names(rules.fonts?.text);
    if (textFont.length > 0) set('page', { font: textFont });
    const headingFont = names(rules.fonts?.headings);
    for (const level of ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const) {
      if (headings) set(level, { colour: headings });
      if (headingFont.length > 0) set(level, { font: headingFont });
    }
  }

  /** The files the chosen looks name, and the font files of the families they use. */
  private usedFiles(
    parts: WikiLook['parts'],
    forms: NonNullable<WikiLook['forms']>,
    blocks: Record<string, LookBlock>,
  ): LookFile[] {
    const styles: LookStyle[] = [
      ...Object.values(parts),
      ...[...Object.values(forms), ...Object.values(blocks)].flatMap((block) =>
        (['box', 'title', 'head', 'cell'] as const).flatMap((key) =>
          block[key] ? [block[key]] : [],
        ),
      ),
    ];
    const pictures = new Set<string>();
    const families = new Set<string>();
    for (const style of styles) {
      for (const id of [style.picture, style.listPicture, style.icon?.picture])
        if (id) pictures.add(id);
      for (const name of style.font ?? []) families.add(name.toLowerCase());
    }
    const out: LookFile[] = [];
    for (const id of pictures) {
      const file = this.files.get(id) ?? this.previous?.files?.find((known) => known.id === id);
      if (file && out.length < MAX_LOOK_FILES) out.push(file);
    }
    // One file a face (and a face split by characters, one a part): the best format the app
    // keeps, from a host the app may fetch. The files for the letters of English go first.
    const faces = new Set<string>();
    const fonts: LookFile[] = [];
    const ordered = this.fonts
      .map((font) => ({ font, range: rangeOf(font.range) }))
      .sort((a, b) => Number(!holdsLatin(a.range)) - Number(!holdsLatin(b.range)));
    for (const { font, range } of ordered) {
      if (fonts.length >= MAX_LOOK_FONTS || out.length + fonts.length >= MAX_LOOK_FILES) break;
      // A file for characters the app cannot tell would stand in for the others: left out.
      if (font.range?.trim() && !range) continue;
      const family = font.family.trim();
      if (!LOOK_FONT_NAME.test(family) || !families.has(family.toLowerCase())) continue;
      const weight = /^\d{3}/u.test(font.weight ?? '')
        ? Math.min(900, Math.max(100, Math.round(parseInt(font.weight!, 10) / 100) * 100))
        : (font.weight ?? '').includes('bold')
          ? 700
          : 400;
      const italic = /italic|oblique/u.test(font.style ?? '');
      const face = `${family.toLowerCase()} ${weight} ${italic} ${range ?? ''}`;
      if (faces.has(face)) continue;
      const best = font.src
        .map((src) => ({ src, format: fontFormat(src) }))
        .filter((entry) => entry.format !== null && this.options.fetches(entry.src.url))
        .sort((a, b) => a.format!.rank - b.format!.rank)[0];
      if (!best) continue;
      faces.add(face);
      const key = `font ${best.src.url}`;
      const id = this.byAddress.get(key) ?? `f-${hashOf(best.src.url)}`.slice(0, 64);
      this.byAddress.set(key, id);
      if (fonts.some((known) => known.id === id)) continue;
      fonts.push({
        ...this.fileOf(id, best.src.url, best.format!.ext),
        family,
        weight,
        ...(italic ? { italic: true } : {}),
        ...(range ? { range } : {}),
      });
    }
    // The fonts the look had, still used, that no page named again.
    for (const file of this.previous?.files ?? []) {
      if (file.type !== 'font' || fonts.length >= MAX_LOOK_FONTS) continue;
      if (!file.family || !families.has(file.family.toLowerCase())) continue;
      if (fonts.some((known) => known.id === file.id)) continue;
      const face = `${file.family.toLowerCase()} ${file.weight ?? 400} ${file.italic === true} ${file.range ?? ''}`;
      if (faces.has(face)) continue;
      faces.add(face);
      fonts.push(file);
    }
    return [...out, ...fonts].slice(0, MAX_LOOK_FILES);
  }
}

/**
 * Selectors of what a page shows of advertising, by the names sites and
 * advertising services commonly give it: an importer reads no look from
 * them (and leaves them out of the page, as any part the site's rules
 * file leaves out).
 */
export const AD_SELECTORS: readonly string[] = [
  'ins.adsbygoogle',
  '[id^="google_ads"]',
  '[id^="div-gpt-ad"]',
  '[class*="adslot"]',
  '[class*="ad-slot"]',
  '[class*="ad-container"]',
  '[class*="advert"]',
  '[id*="advert"]',
  '[data-ad-slot]',
  '[data-ad-unit]',
  '.ad',
  '.ads',
  '.gpt-ad',
  '.sponsored',
];
