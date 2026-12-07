import { wikiLookSchema, type WikiLook } from '@atlas/schema';
import { describe, expect, it } from 'vitest';
import {
  AD_SELECTORS,
  LAYOUT_LOOK_SCRIPT,
  MAX_READER_CHARS,
  WikiLookBuilder,
  fontNames,
  lookColour,
  lookStyleOf,
  pictureAddress,
  readLayoutColour,
  readLayoutStyleIndex,
  readLayoutStyles,
  type LayoutStylesNote,
  type PageLookUse,
} from './index';

/*
 * A made-up wiki, "the Lantern wiki" at lantern.example: a cream page with
 * a paper picture behind it, dark brown words in a font of its own, green
 * links, and boxes of tips in a pale green with a rounded border. Nothing
 * here is read from a real site.
 */

const HOST = 'https://lantern.example';

const PAGE = {
  c: 'rgb(51, 34, 17)',
  bg: 'rgb(250, 244, 230)',
  bi: `url("${HOST}/skin/paper.png")`,
  br: 'repeat',
  bp: '0% 0%',
  bs: 'auto',
  ff: '"Lantern Serif", Georgia, serif',
  fs: '16px',
  lh: '24px',
};

const STYLES = [
  // 0: the article.
  {
    c: 'rgb(51, 34, 17)',
    ff: '"Lantern Serif", Georgia, serif',
    fs: '16px',
    lh: '24px',
    p: '8px 16px 8px 16px',
  },
  // 1: a link.
  {
    c: 'rgb(20, 110, 60)',
    td: 'none',
    fw: '400',
    ff: '"Lantern Serif", Georgia, serif',
    fs: '16px',
  },
  // 2: a heading.
  {
    c: 'rgb(90, 50, 10)',
    ff: '"Lantern Display", serif',
    fs: '24px',
    lh: '30px',
    fw: '700',
    bw: '0px 0px 2px 0px',
    bst: 'none none solid none',
    bc: 'rgb(0, 0, 0)|rgb(0, 0, 0)|rgb(180, 150, 100)|rgb(0, 0, 0)',
    i: { bi: `url("${HOST}/skin/leaf.svg")`, w: '18px', h: '18px', bs: 'contain' },
  },
  // 3: a box of tips.
  {
    bg: 'rgb(226, 242, 226)',
    bw: '1px 1px 1px 1px',
    bst: 'solid solid solid solid',
    bc: 'rgb(60, 140, 60)|rgb(60, 140, 60)|rgb(60, 140, 60)|rgb(60, 140, 60)',
    r: '6px 6px 6px 6px',
    p: '10px 12px 10px 12px',
    m: '0px 12px',
    sh: 'rgba(0, 0, 0, 0.2) 0px 2px 4px 0px',
  },
  // 4: a box of warnings.
  {
    bg: 'rgb(252, 226, 220)',
    bw: '1px 1px 1px 1px',
    bst: 'solid solid solid solid',
    bc: 'rgb(170, 50, 30)|rgb(170, 50, 30)|rgb(170, 50, 30)|rgb(170, 50, 30)',
    r: '6px 6px 6px 6px',
  },
  // 5: a table, 6: its heading cells, 7: its cells.
  {
    bg: 'rgb(255, 252, 245)',
    bw: '1px 1px 1px 1px',
    bst: 'solid solid solid solid',
    bc: 'rgb(200, 180, 140)|rgb(200, 180, 140)|rgb(200, 180, 140)|rgb(200, 180, 140)',
  },
  { bg: 'rgb(235, 220, 190)', fw: '700', p: '4px 8px 4px 8px' },
  { p: '4px 8px 4px 8px' },
];

const NOTE: LayoutStylesNote = {
  version: 1,
  page: PAGE,
  styles: STYLES,
  fonts: [
    {
      family: 'Lantern Serif',
      weight: '400',
      style: 'normal',
      src: [
        { url: `${HOST}/fonts/serif.ttf`, format: 'truetype' },
        { url: `${HOST}/fonts/serif.woff2`, format: 'woff2' },
      ],
    },
    {
      family: 'Lantern Display',
      weight: 'bold',
      src: [{ url: 'https://elsewhere.example/display.woff' }],
    },
    // A font no look uses: not listed.
    { family: 'Unused Face', src: [{ url: `${HOST}/fonts/unused.woff2` }] },
  ],
};

const USE: PageLookUse = {
  parts: { page: 0, link: 1, h2: 2 },
  forms: [{ form: 'card', box: 3 }, { form: 'card', box: 3 }, null],
  tables: [{ box: 5, head: 6, cell: 7 }],
};

const fetches = (address: string) => new URL(address).hostname === 'lantern.example';

function built(
  more: (builder: WikiLookBuilder) => void = () => undefined,
  previous?: WikiLook | null,
) {
  const builder = new WikiLookBuilder(previous, { fetches });
  builder.page('lantern:guide:home', NOTE, USE);
  more(builder);
  return builder.look();
}

describe('reading the values of a look', () => {
  it('keeps colours as # and digits, laying a see-through one over what is behind it', () => {
    expect(lookColour('rgb(20, 110, 60)')).toBe('#146e3c');
    expect(lookColour('rgba(0, 0, 0, 0.5)', { behind: 'rgb(255, 255, 255)' })).toBe('#808080');
    expect(lookColour('rgba(0, 0, 0, 0.5)', { alpha: true })).toBe('#00000080');
    expect(lookColour('transparent')).toBeNull();
    expect(lookColour('red')).toBeNull();
    expect(lookColour('url(x)')).toBeNull();
  });

  it('keeps names of fonts and nothing else', () => {
    expect(fontNames('"Lantern Serif", Georgia, serif')).toEqual([
      'Lantern Serif',
      'Georgia',
      'serif',
    ]);
    expect(fontNames('a;b{c}, "x" , url(y)')).toEqual(['x']);
  });

  it('keeps the address of a picture on the web only', () => {
    expect(pictureAddress(`url("${HOST}/a.png"), none`)).toBe(`${HOST}/a.png`);
    expect(pictureAddress('url("data:image/png;base64,AAAA")')).toBeNull();
    expect(pictureAddress('url("javascript:alert(1)")')).toBeNull();
    expect(pictureAddress('url("https://user:secret@lantern.example/a.png")')).toBeNull();
    expect(pictureAddress('linear-gradient(red, blue)')).toBeNull();
  });

  it('clamps lengths and leaves out values of the wrong kind', () => {
    const style = lookStyleOf(
      {
        fs: '400px',
        p: '1em 2px 3px 4px',
        bw: '99px 0px 0px 0px',
        bst: 'solid none none none',
        bc: 'rgb(0, 0, 0)|rgb(0, 0, 0)|rgb(0, 0, 0)|rgb(0, 0, 0)',
        ta: 'start',
        tt: 'uppercase',
      },
      { picture: () => null },
    );
    expect(style.fontSize).toBe(72);
    expect(style.padding).toBeUndefined();
    expect(style.borderWidth).toEqual([12, 0, 0, 0]);
    expect(style.textAlign).toBeUndefined();
    expect(style.textTransform).toBe('uppercase');
  });
});

describe('a wiki’s look, built page by page', () => {
  it('is a look the app reads, with the parts, forms and tables of the pages', () => {
    const look = built()!;
    expect(wikiLookSchema.safeParse(look).success).toBe(true);
    expect(look.parts.page).toMatchObject({
      colour: '#332211',
      background: '#faf4e6',
      font: ['Lantern Serif', 'Georgia', 'serif'],
      fontSize: 16,
      lineHeight: 1.5,
      pictureRepeat: 'repeat',
    });
    expect(look.parts.page?.picture).toMatch(/^p-/u);
    expect(look.parts.link).toEqual({
      colour: '#146e3c',
      font: ['Lantern Serif', 'Georgia', 'serif'],
      fontSize: 16,
      fontWeight: 400,
      underline: false,
    });
    expect(look.parts.h2).toMatchObject({
      colour: '#5a320a',
      fontWeight: 700,
      borderStyle: ['none', 'none', 'solid', 'none'],
    });
    expect(look.parts.h2?.icon).toMatchObject({ width: 18, height: 18 });
    expect(look.forms?.card?.box).toMatchObject({
      background: '#e2f2e2',
      radius: [6, 6, 6, 6],
      margin: [0, 12],
    });
    expect(look.forms?.card?.box?.shadow).toEqual({
      x: 0,
      y: 2,
      blur: 4,
      spread: 0,
      colour: '#00000033',
    });
    expect(look.forms?.table).toMatchObject({ head: { background: '#ebdcbe', fontWeight: 700 } });
    // Every box is the commonest of its form: no page names one.
    expect(look.blocks).toBeUndefined();
    expect(look.pages).toBeUndefined();
  });

  it('draws a see-through page over the colour behind it: its own picture on it, the page’s under it', () => {
    const panel = { ...STYLES[0], bg: 'rgba(36, 26, 22, 0.5)' };
    const under = (page: LayoutStylesNote['page']) => {
      const builder = new WikiLookBuilder(null, { fetches });
      builder.page(
        'lantern:guide:home',
        { ...NOTE, page, styles: [panel, ...STYLES.slice(1)] },
        USE,
      );
      return builder.look()!.parts.page!;
    };
    // The page's picture behind the panel: the panel stays see-through, the page's colour behind.
    const behind = under({ ...PAGE, bg: panel.bg, ubg: 'rgb(23, 17, 14)', pu: '1' });
    expect(behind.background).toBe('#241a1680');
    expect(behind.backdrop).toBe('#17110e');
    expect(behind.picture).toMatch(/^p-/u);
    // No picture behind it: the panel's colour as seen over the page's, not over white.
    const plain = under({ ...PAGE, bi: undefined, bg: panel.bg, ubg: 'rgb(0, 0, 0)' });
    expect(plain.background).toBe('#120d0b');
    expect(plain.backdrop).toBeUndefined();
  });

  it('lists the pictures and the best font file of each face, only from the hosts it may fetch', () => {
    const look = built()!;
    const files = look.files ?? [];
    expect(
      files
        .filter((file) => file.type === 'picture')
        .map((file) => file.remote)
        .sort(),
    ).toEqual([`${HOST}/skin/leaf.svg`, `${HOST}/skin/paper.png`]);
    for (const file of files)
      expect(file.file).toBe(`look/${file.id}.${file.type === 'picture' ? 'png' : 'woff2'}`);
    const fonts = files.filter((file) => file.type === 'font');
    // The serif as WOFF2 rather than TrueType; the display face is on another host, and left out.
    expect(fonts).toEqual([
      expect.objectContaining({
        family: 'Lantern Serif',
        weight: 400,
        remote: `${HOST}/fonts/serif.woff2`,
      }),
    ]);
  });

  it('keeps each part of a face split by characters, the part for English first', () => {
    const builder = new WikiLookBuilder(null, { fetches });
    const part = (name: string, range: string) => ({
      family: 'Lantern Serif',
      weight: '400',
      range,
      src: [{ url: `${HOST}/fonts/${name}.woff2`, format: 'woff2' }],
    });
    builder.page(
      'lantern:guide:home',
      {
        ...NOTE,
        fonts: [
          part('cyrillic', 'U+400-45F, u+490-491'),
          part('latin', 'U+0-FF, U+131'),
          part('latin', 'U+0-FF, U+131'),
          part('odd', 'not a range'),
        ],
      },
      USE,
    );
    const fonts = (builder.look()!.files ?? []).filter((file) => file.type === 'font');
    expect(fonts.map((file) => [file.remote, file.range])).toEqual([
      [`${HOST}/fonts/latin.woff2`, 'U+0-FF, U+131'],
      [`${HOST}/fonts/cyrillic.woff2`, 'U+400-45F, U+490-491'],
      // A file for a range not in its form is left out.
    ]);
    expect(
      readLayoutStyles(JSON.stringify({ v: 1, page: {}, s: [], fonts: [part('latin', 'U+0-FF')] }))
        ?.fonts[0]?.range,
    ).toBe('U+0-FF');
  });

  it('names the blocks unlike the commonest of their form, page by page', () => {
    const look = built((builder) => {
      builder.page('lantern:guide:caves', NOTE, {
        parts: { page: 0 },
        forms: [
          { form: 'card', box: 3 },
          { form: 'card', box: 4 },
        ],
        tables: [],
      });
    })!;
    expect(look.forms?.card?.box?.background).toBe('#e2f2e2');
    expect(look.blocks).toEqual({
      'look-1': { box: expect.objectContaining({ background: '#fce2dc' }) as unknown },
    });
    expect(look.pages).toEqual({ 'lantern:guide:caves': { forms: [null, 'look-1'], tables: [] } });
  });

  it('keeps the parts and named blocks of the look the pack had, unless built afresh', () => {
    const first = built((builder) => {
      builder.page('lantern:guide:caves', NOTE, {
        parts: {},
        forms: [
          { form: 'card', box: 3 },
          { form: 'card', box: 4 },
        ],
        tables: [],
      });
    })!;
    const other: LayoutStylesNote = {
      ...NOTE,
      styles: STYLES.map((style, at) => (at === 1 ? { c: 'rgb(0, 0, 200)' } : style)),
    };
    const again = new WikiLookBuilder(first, { fetches });
    again.page('lantern:guide:home', other, USE);
    const kept = again.look()!;
    expect(kept.parts.link?.colour).toBe('#146e3c');
    // A page not handed again keeps its named block.
    expect(kept.pages?.['lantern:guide:caves']).toEqual({ forms: [null, 'look-1'], tables: [] });
    expect(kept.blocks?.['look-1']).toEqual(first.blocks?.['look-1']);
    // The files keep their ids.
    expect(kept.parts.page?.picture).toBe(first.parts.page?.picture);

    const afresh = new WikiLookBuilder(first, { fetches, afresh: true });
    afresh.page('lantern:guide:home', other, USE);
    const fresh = afresh.look()!;
    expect(fresh.parts.link?.colour).toBe('#0000c8');
    expect(fresh.pages).toBeUndefined();
  });

  it('takes the colours and fonts the rules file gives over those read, and its choice of look', () => {
    const builder = new WikiLookBuilder(null, {
      fetches,
      rules: {
        shown: 'atlas',
        colours: { page: '#101820', text: '#F0F0F0', links: '#88ccff', headings: 'red' },
        fonts: { text: ['Lantern Sans', 'bad;name'], headings: ['Lantern Display'] },
      },
    });
    builder.page('lantern:guide:home', NOTE, USE);
    const look = builder.look()!;
    expect(look.shown).toBe('atlas');
    expect(look.parts.page).toMatchObject({
      background: '#101820',
      colour: '#f0f0f0',
      font: ['Lantern Sans'],
    });
    expect(look.parts.link?.colour).toBe('#88ccff');
    expect(look.parts.h2?.colour).toBe('#5a320a');
    expect(look.parts.h4?.font).toEqual(['Lantern Display']);
  });

  it('is none for pages with nothing of a look', () => {
    const builder = new WikiLookBuilder(null, { fetches });
    builder.page(
      'lantern:guide:home',
      { version: 1, page: {}, styles: [], fonts: [] },
      { parts: {}, forms: [], tables: [] },
    );
    expect(builder.look()).toBeNull();
  });

  it('leaves every picture out when the app may fetch none (pages read as the person browsed)', () => {
    const builder = new WikiLookBuilder(null, { fetches: () => false });
    builder.page('lantern:guide:home', NOTE, USE);
    const look = builder.look()!;
    expect(look.files).toBeUndefined();
    expect(look.parts.page?.picture).toBeUndefined();
    expect(look.parts.h2?.icon).toBeUndefined();
  });
});

describe('the notes of a page’s look', () => {
  it('are read as written, an entry not in its form as an empty look', () => {
    const read = readLayoutStyles(
      JSON.stringify({ v: 1, page: PAGE, s: [STYLES[1], 'nonsense', { c: 7 }], fonts: NOTE.fonts }),
    );
    expect(read?.styles[0]).toEqual(STYLES[1]);
    expect(read?.styles[1]).toEqual({});
    expect(read?.fonts.length).toBe(3);
    expect(readLayoutStyles('{')).toBeNull();
    expect(readLayoutStyles(JSON.stringify({ v: 2, page: {}, s: [] }))).toBeNull();
    expect(readLayoutStyleIndex('12')).toBe(12);
    expect(readLayoutStyleIndex('400')).toBeNull();
    expect(readLayoutStyleIndex('-1')).toBeNull();
    expect(readLayoutColour(' #FFB02E ')).toBe('#ffb02e');
    expect(readLayoutColour('red')).toBeNull();
    expect(readLayoutColour('#ffb02e80')).toBeNull();
  });
});

describe('the step that notes a page’s look', () => {
  it('is a function’s source, short enough for a page reader, that asks for nothing', () => {
    expect(LAYOUT_LOOK_SCRIPT.length).toBeLessThan(MAX_READER_CHARS / 4);
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const make = new Function(
      'window',
      'document',
      'fetch',
      `return (${LAYOUT_LOOK_SCRIPT});`,
    ) as () => unknown;
    expect(typeof make()).toBe('function');
    for (const word of [
      'fetch(',
      'XMLHttpRequest',
      'sendBeacon',
      'WebSocket',
      '.click(',
      '.focus(',
      'scrollTo',
      'dispatchEvent',
      'localStorage',
      'cookie',
      'cloneNode',
      'appendChild',
      'insertRule',
      'window.',
      'document.',
      '—',
    ]) {
      expect(LAYOUT_LOOK_SCRIPT, word).not.toContain(word);
    }
  });

  it('leaves a copy without the notes of its layout as it is', () => {
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const make = new Function(`return (${LAYOUT_LOOK_SCRIPT});`) as () => (
      a: unknown,
      c: unknown,
      l: unknown,
    ) => unknown;
    const run = make();
    const copy = { getAttribute: () => null };
    expect(run({}, copy, {})).toBe(copy);
    expect(run({}, null, {})).toBeNull();
  });
});

describe('advertising', () => {
  it('is known by selectors only', () => {
    expect(AD_SELECTORS.length).toBeGreaterThan(5);
    for (const selector of AD_SELECTORS) expect(selector).not.toMatch(/[{};]/u);
  });
});
