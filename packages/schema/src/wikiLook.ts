import { z } from 'zod';

/**
 * A wiki's own look (optional): as close a recreation as the app can make
 * of how a wiki or guide site shows its pages (its fonts, colours,
 * backgrounds, small pictures, spacing, borders and the look of its blocks),
 * for the person's own use, on the app's own pages. Not the site's page:
 * nothing of the site's style sheets, scripts, advertising, header, menus
 * or footer, only a small table of values the app checks one by one.
 *
 * An importer writes it as the pack's `look.json` ({@link WIKI_LOOK_FILE}),
 * only where the site's rules file turns it on (`look.keep`) and only when
 * the app says it keeps it (`keepsWikiLook` of the import context). It
 * holds:
 *
 * - `parts`: the look of the parts every page has, by what they are: the
 *   page itself (its background, words and font), its links, its headings
 *   (`h1` to `h6`), quotes, lists and code, and the commonest look of each
 *   block form (`card`, `side`, `row`, `columns`, `centred`) and of tables.
 * - `blocks`: named looks of single blocks (`look-1`, `look-2`, …), for a
 *   site whose boxes differ one from another (a green box of tips, a red
 *   one of warnings); `pages` says which form and which table of which page
 *   has which, by its place among the page's forms and tables, so nothing
 *   of it is written into the page's text: an app that does not know the
 *   look shows the pages exactly as before.
 * - `files`: the pictures (backgrounds, small icons, list bullets) and
 *   font files the look uses, each in the pack's `look/` folder
 *   ({@link WIKI_LOOK_DIR}) once the app has fetched it from `remote`.
 *   Pictures are always PNG (the app draws any picture it fetches again,
 *   an SVG drawing among them, so nothing of the file but its pixels is
 *   kept); fonts are WOFF2, WOFF, TrueType or OpenType files.
 * - `shown`: whether the pages are shown as the original page, in the
 *   wiki's look or in the app's by default, as the site's rules file says
 *   (`look.shown`; the original page where the pack keeps one, unless it
 *   says otherwise). The person's own choice is kept with their own pages
 *   and wins (see `ownPages.ts`).
 *
 * Every value is a value of its kind, checked here: a colour is `#` and
 * six or eight hexadecimal digits, a length a number of CSS pixels within
 * bounds, a font a list of names made of letters, digits, spaces and
 * dashes. No text of a style sheet ever reaches the app: the app sets each
 * value through an element's style object, never as CSS text.
 *
 * The look and its files are the person's own: a pack file leaves them out
 * unless the person ticks "Include the wiki's own look".
 */

/** The file of a pack that holds its wiki's look. */
export const WIKI_LOOK_FILE = 'look.json';
/** The folder of a pack that holds the pictures and fonts of its wiki's look. */
export const WIKI_LOOK_DIR = 'look';
/** The version of the look's format written here. */
export const WIKI_LOOK_VERSION = 1;

/** The most named block looks one wiki keeps. */
export const MAX_LOOK_BLOCKS = 120;
/** The most pages whose blocks are named. */
export const MAX_LOOK_PAGES = 20_000;
/** The most forms or tables of one page whose look is named. */
export const MAX_LOOK_PAGE_BLOCKS = 200;
/** The most files (pictures and fonts) one wiki's look keeps. */
export const MAX_LOOK_FILES = 80;
/** The most font files among them. */
export const MAX_LOOK_FONTS = 16;
/** One picture of a look at most, in bytes, as fetched. */
export const MAX_LOOK_PICTURE_BYTES = 2 * 1024 * 1024;
/** One font file of a look at most, in bytes. */
export const MAX_LOOK_FONT_BYTES = 2 * 1024 * 1024;
/** All the files of one wiki's look at most, in bytes. */
export const MAX_LOOK_BYTES = 24 * 1024 * 1024;

/** The parts of every page a look may style. */
export const LOOK_PARTS = [
  'page',
  'link',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'quote',
  'list',
  'code',
] as const;
export type LookPart = (typeof LOOK_PARTS)[number];

/** The blocks of a page a look may style, with the commonest look of each. */
export const LOOK_BLOCK_FORMS = ['card', 'side', 'row', 'columns', 'centred', 'table'] as const;
export type LookBlockForm = (typeof LOOK_BLOCK_FORMS)[number];

/**
 * Whether the pages are shown as the original page (the page as saved,
 * with the wiki's own style sheets, see `originalPages.ts`), in the wiki's
 * look (the app's page in the wiki's colours and fonts) or in the app's.
 */
export const LOOK_CHOICES = ['original', 'wiki', 'atlas'] as const;
export type LookChoice = (typeof LOOK_CHOICES)[number];

export const BORDER_STYLES = [
  'none',
  'solid',
  'dashed',
  'dotted',
  'double',
  'groove',
  'ridge',
  'inset',
  'outset',
] as const;
export const PICTURE_REPEATS = [
  'repeat',
  'repeat-x',
  'repeat-y',
  'no-repeat',
  'space',
  'round',
] as const;
export const TEXT_TRANSFORMS = ['none', 'uppercase', 'lowercase', 'capitalize'] as const;
export const TEXT_ALIGNS = ['left', 'center', 'right', 'justify'] as const;

/** The bounds of each length of a look, in CSS pixels. */
export const LOOK_BOUNDS = {
  fontSize: [8, 72],
  lineHeight: [0.8, 3],
  letterSpacing: [-2, 10],
  padding: [0, 64],
  margin: [-32, 64],
  borderWidth: [0, 12],
  radius: [0, 64],
  iconSide: [4, 64],
  shadow: [-24, 48],
} as const;

const clampTo = (bounds: readonly [number, number]) => (value: number) =>
  Math.round(Math.min(bounds[1], Math.max(bounds[0], value)) * 100) / 100;

/** A colour: `#` and six digits, or eight with its alpha. */
export const LOOK_COLOUR = /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/u;
const colour = z
  .string()
  .regex(LOOK_COLOUR, 'must be # and six or eight lowercase hexadecimal digits');
/** A name of a font: letters, digits, spaces, dashes, dots and underscores, as a family names it. */
export const LOOK_FONT_NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,62}$/u;
const fontName = z.string().regex(LOOK_FONT_NAME, 'must be a font name');
/** A position or size of a background picture: a number of pixels or a percentage, or `auto`. */
export const LOOK_PLACE = /^(?:-?\d{1,4}(?:\.\d{1,2})?(?:px|%)|auto)$/u;
const place = z.string().regex(LOOK_PLACE, 'must be pixels, a percentage or auto');
/** The id of a file of the look. */
export const LOOK_FILE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/u;

/** The characters a font file is for: ranges of code points as `unicode-range` writes them, upper case, `, ` between. */
export const LOOK_RANGE =
  /^U\+[0-9A-F?]{1,6}(?:-[0-9A-F]{1,6})?(?:, U\+[0-9A-F?]{1,6}(?:-[0-9A-F]{1,6})?){0,199}$/u;
const fileId = z.string().regex(LOOK_FILE_ID, 'must be the id of a file of the look');
/** The name of a named block look. */
export const LOOK_BLOCK_NAME = /^look-[1-9]\d{0,3}$/u;
const blockName = z.string().regex(LOOK_BLOCK_NAME, 'must be look- and a number');

const bounded = (key: keyof typeof LOOK_BOUNDS) =>
  z.number().min(LOOK_BOUNDS[key][0]).max(LOOK_BOUNDS[key][1]);
const four = <T extends z.ZodType>(item: T) => z.tuple([item, item, item, item]);

/**
 * The look of one element: every entry optional. Lengths are CSS pixels,
 * `lineHeight` a share of the font's size, `padding`, `borderWidth`,
 * `borderStyle`, `borderColour` and `radius` in the order top, right,
 * bottom, left (top left, top right, bottom right, bottom left for
 * `radius`), `margin` top and bottom.
 */
export const lookStyleSchema = z.strictObject({
  colour: colour.optional(),
  background: colour.optional(),
  /**
   * For the page only: the colour of the page behind its own see-through
   * `background` (a panel of the wiki over its textured page), with its
   * `picture` drawn on that colour, under the panel's, as the wiki shows
   * it. Without it, the picture is the panel's own, over its colour.
   */
  backdrop: colour.optional(),
  /** The id of a picture of `files` shown behind it. */
  picture: fileId.optional(),
  pictureRepeat: z.enum(PICTURE_REPEATS).optional(),
  picturePosition: z.tuple([place, place]).optional(),
  pictureSize: z.union([z.enum(['cover', 'contain']), z.tuple([place, place])]).optional(),
  font: z.array(fontName).min(1).max(6).optional(),
  fontSize: bounded('fontSize').optional(),
  fontWeight: z.int().min(100).max(900).multipleOf(100).optional(),
  italic: z.boolean().optional(),
  lineHeight: bounded('lineHeight').optional(),
  letterSpacing: bounded('letterSpacing').optional(),
  textTransform: z.enum(TEXT_TRANSFORMS).optional(),
  textAlign: z.enum(TEXT_ALIGNS).optional(),
  underline: z.boolean().optional(),
  padding: four(bounded('padding')).optional(),
  margin: z.tuple([bounded('margin'), bounded('margin')]).optional(),
  borderWidth: four(bounded('borderWidth')).optional(),
  borderStyle: four(z.enum(BORDER_STYLES)).optional(),
  borderColour: four(colour).optional(),
  radius: four(bounded('radius')).optional(),
  /** One shadow: across, down, blur, spread and its colour. */
  shadow: z
    .strictObject({
      x: bounded('shadow'),
      y: bounded('shadow'),
      blur: z.number().min(0).max(LOOK_BOUNDS.shadow[1]),
      spread: bounded('shadow'),
      colour,
    })
    .optional(),
  /** The id of a picture of `files` that is the bullet of a list's items. */
  listPicture: fileId.optional(),
  /** A small picture of `files` shown before it (a section's icon), and its size. */
  icon: z
    .strictObject({
      picture: fileId,
      width: bounded('iconSide'),
      height: bounded('iconSide'),
    })
    .optional(),
});
export type LookStyle = z.infer<typeof lookStyleSchema>;

/** The look of a block: its box, and a card's title or a table's heading cells and cells. */
export const lookBlockSchema = z.strictObject({
  box: lookStyleSchema.optional(),
  title: lookStyleSchema.optional(),
  head: lookStyleSchema.optional(),
  cell: lookStyleSchema.optional(),
});
export type LookBlock = z.infer<typeof lookBlockSchema>;

/** A picture or font file the look uses. */
export const lookFileSchema = z.strictObject({
  id: fileId,
  type: z.enum(['picture', 'font']),
  /** `look/<id>.png` for a picture; `look/<id>.woff2`, `.woff`, `.ttf` or `.otf` for a font. */
  file: z.string().regex(/^look\/[a-z0-9][a-z0-9-]{0,63}\.(?:png|woff2|woff|ttf|otf)$/u),
  /** Where the app fetches it from while it is not in the folder: `https`, or `http` to this computer (tests). */
  remote: z
    .string()
    .max(2048)
    .regex(
      /^(?:https:\/\/[^\s/?#@]+|http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?)(?:[/?#]\S*)?$/u,
    )
    .optional(),
  /** For a font: the family it is, and its weight and style. */
  family: fontName.optional(),
  weight: z.int().min(100).max(900).multipleOf(100).optional(),
  italic: z.boolean().optional(),
  /** For a font split by characters: the characters this file is for (as `unicode-range`). */
  range: z.string().max(2000).regex(LOOK_RANGE).optional(),
});
export type LookFile = z.infer<typeof lookFileSchema>;

/** Which named look each form and each table of a page has, in the page's order; null for none. */
export const lookPageSchema = z.strictObject({
  forms: z.array(blockName.nullable()).max(MAX_LOOK_PAGE_BLOCKS).optional(),
  tables: z.array(blockName.nullable()).max(MAX_LOOK_PAGE_BLOCKS).optional(),
});
export type LookPage = z.infer<typeof lookPageSchema>;

const partsSchema = z.strictObject(
  Object.fromEntries(LOOK_PARTS.map((part) => [part, lookStyleSchema.optional()])) as Record<
    LookPart,
    z.ZodOptional<typeof lookStyleSchema>
  >,
);
const formsSchema = z.strictObject(
  Object.fromEntries(LOOK_BLOCK_FORMS.map((form) => [form, lookBlockSchema.optional()])) as Record<
    LookBlockForm,
    z.ZodOptional<typeof lookBlockSchema>
  >,
);

/** The look of a wiki, as `look.json` holds it, checked strictly: for writing. */
export const wikiLookSchema = z
  .strictObject({
    version: z.literal(WIKI_LOOK_VERSION),
    shown: z.enum(LOOK_CHOICES).optional(),
    parts: partsSchema,
    forms: formsSchema.optional(),
    blocks: z.record(blockName, lookBlockSchema).optional(),
    pages: z.record(z.string().min(1).max(200), lookPageSchema).optional(),
    files: z.array(lookFileSchema).max(MAX_LOOK_FILES).optional(),
  })
  .superRefine((look, context) => {
    const files = look.files ?? [];
    const ids = new Set<string>();
    for (const file of files) {
      if (ids.has(file.id))
        context.addIssue({ code: 'custom', message: `file ${file.id} is named twice` });
      ids.add(file.id);
      const font = file.type === 'font';
      if (font !== !file.file.endsWith('.png')) {
        context.addIssue({ code: 'custom', message: `file ${file.id} is not named as its type` });
      }
    }
    if (files.filter((file) => file.type === 'font').length > MAX_LOOK_FONTS) {
      context.addIssue({ code: 'custom', message: `more than ${MAX_LOOK_FONTS} fonts` });
    }
    if (Object.keys(look.blocks ?? {}).length > MAX_LOOK_BLOCKS) {
      context.addIssue({ code: 'custom', message: `more than ${MAX_LOOK_BLOCKS} named blocks` });
    }
    if (Object.keys(look.pages ?? {}).length > MAX_LOOK_PAGES) {
      context.addIssue({ code: 'custom', message: `more than ${MAX_LOOK_PAGES} pages` });
    }
  });
export type WikiLook = z.infer<typeof wikiLookSchema>;

/**
 * The look as the app reads it: tolerantly, each style, block, page and
 * file on its own, so one that cannot be read is left out and the rest is
 * shown; null for a file that is not a look of a version this app reads.
 * A picture a style names that `files` does not have is left out of it.
 * Never throws.
 */
export function readWikiLook(value: unknown): WikiLook | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (raw.version !== WIKI_LOOK_VERSION) return null;
  const files: LookFile[] = [];
  const ids = new Set<string>();
  let fonts = 0;
  for (const entry of Array.isArray(raw.files) ? (raw.files as unknown[]) : []) {
    if (files.length >= MAX_LOOK_FILES) break;
    const file = lookFileSchema.safeParse(entry);
    if (!file.success || ids.has(file.data.id)) continue;
    if ((file.data.type === 'font') === file.data.file.endsWith('.png')) continue;
    if (file.data.type === 'font' && ++fonts > MAX_LOOK_FONTS) continue;
    ids.add(file.data.id);
    files.push(file.data);
  }
  const pictures = new Set(files.filter((file) => file.type === 'picture').map((file) => file.id));
  const style = (entry: unknown): LookStyle | undefined => {
    const parsed = lookStyleSchema.safeParse(entry);
    if (!parsed.success) return undefined;
    const out: LookStyle = { ...parsed.data };
    if (out.picture !== undefined && !pictures.has(out.picture)) delete out.picture;
    if (out.listPicture !== undefined && !pictures.has(out.listPicture)) delete out.listPicture;
    if (out.icon !== undefined && !pictures.has(out.icon.picture)) delete out.icon;
    return out;
  };
  const block = (entry: unknown): LookBlock | undefined => {
    if (typeof entry !== 'object' || entry === null) return undefined;
    const out: LookBlock = {};
    for (const key of ['box', 'title', 'head', 'cell'] as const) {
      const read = style((entry as Record<string, unknown>)[key]);
      if (read) out[key] = read;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  };
  const record = (entry: unknown): Record<string, unknown> =>
    typeof entry === 'object' && entry !== null && !Array.isArray(entry)
      ? (entry as Record<string, unknown>)
      : {};
  const parts: WikiLook['parts'] = {};
  for (const part of LOOK_PARTS) {
    const read = style(record(raw.parts)[part]);
    if (read) parts[part] = read;
  }
  const forms: NonNullable<WikiLook['forms']> = {};
  for (const form of LOOK_BLOCK_FORMS) {
    const read = block(record(raw.forms)[form]);
    if (read) forms[form] = read;
  }
  const blocks: Record<string, LookBlock> = {};
  for (const [name, entry] of Object.entries(record(raw.blocks))) {
    if (Object.keys(blocks).length >= MAX_LOOK_BLOCKS) break;
    const read = LOOK_BLOCK_NAME.test(name) ? block(entry) : undefined;
    if (read) blocks[name] = read;
  }
  const pages: Record<string, LookPage> = {};
  let count = 0;
  for (const [id, entry] of Object.entries(record(raw.pages))) {
    if (count >= MAX_LOOK_PAGES) break;
    const read = lookPageSchema.safeParse(entry);
    if (!read.success || id.length === 0 || id.length > 200) continue;
    const known = (list: (string | null)[] | undefined) =>
      list?.map((name) => (name !== null && blocks[name] ? name : null));
    const forms = known(read.data.forms);
    const tables = known(read.data.tables);
    pages[id] = { ...(forms ? { forms } : {}), ...(tables ? { tables } : {}) };
    count++;
  }
  const shown = LOOK_CHOICES.find((choice) => choice === raw.shown);
  return {
    version: WIKI_LOOK_VERSION,
    ...(shown ? { shown } : {}),
    parts,
    ...(Object.keys(forms).length > 0 ? { forms } : {}),
    ...(Object.keys(blocks).length > 0 ? { blocks } : {}),
    ...(Object.keys(pages).length > 0 ? { pages } : {}),
    ...(files.length > 0 ? { files } : {}),
  };
}

/** Whether a look has anything to show. */
export const lookShows = (look: WikiLook | null | undefined): look is WikiLook =>
  !!look &&
  (Object.keys(look.parts).length > 0 ||
    Object.keys(look.forms ?? {}).length > 0 ||
    Object.keys(look.blocks ?? {}).length > 0);

/** A number of pixels kept within the bounds of `key`, rounded to hundredths. */
export const lookLength = (key: keyof typeof LOOK_BOUNDS, value: number): number =>
  clampTo(LOOK_BOUNDS[key])(value);
