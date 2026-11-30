import { describe, expect, it } from 'vitest';
import {
  MAX_LOOK_FONTS,
  WIKI_LOOK_VERSION,
  lookLength,
  lookShows,
  readWikiLook,
  wikiLookSchema,
  type WikiLook,
} from './index';

/* A made-up look of a made-up wiki: nothing here is read from a real site. */
const LOOK: WikiLook = {
  version: WIKI_LOOK_VERSION,
  parts: {
    page: {
      colour: '#332211',
      background: '#faf4e6',
      picture: 'p-paper',
      font: ['Lantern Serif', 'serif'],
      fontSize: 16,
      lineHeight: 1.5,
    },
    link: { colour: '#146e3c', underline: false },
    h2: { colour: '#5a320a', fontWeight: 700, icon: { picture: 'p-leaf', width: 18, height: 18 } },
  },
  forms: {
    card: {
      box: {
        background: '#e2f2e2',
        radius: [6, 6, 6, 6],
        borderWidth: [1, 1, 1, 1],
        borderStyle: ['solid', 'solid', 'solid', 'solid'],
        borderColour: ['#3c8c3c', '#3c8c3c', '#3c8c3c', '#3c8c3c'],
      },
    },
    table: { head: { background: '#ebdcbe' } },
  },
  blocks: { 'look-1': { box: { background: '#fce2dc' } } },
  pages: { 'lantern:guide:caves': { forms: [null, 'look-1'], tables: [] } },
  files: [
    {
      id: 'p-paper',
      type: 'picture',
      file: 'look/p-paper.png',
      remote: 'https://lantern.example/paper.png',
    },
    { id: 'p-leaf', type: 'picture', file: 'look/p-leaf.png' },
    {
      id: 'f-serif',
      type: 'font',
      file: 'look/f-serif.woff2',
      family: 'Lantern Serif',
      weight: 400,
    },
  ],
};

describe('a wiki’s own look', () => {
  it('is written strictly', () => {
    expect(wikiLookSchema.safeParse(LOOK).success).toBe(true);
    const bad = (change: (look: Record<string, unknown>) => void) => {
      const look = JSON.parse(JSON.stringify(LOOK)) as Record<string, unknown>;
      change(look);
      return wikiLookSchema.safeParse(look).success;
    };
    expect(bad((look) => ((look.parts as Record<string, unknown>).page = { colour: 'red' }))).toBe(
      false,
    );
    expect(bad((look) => ((look.parts as Record<string, unknown>).page = { css: 'body{}' }))).toBe(
      false,
    );
    expect(bad((look) => ((look.parts as Record<string, unknown>).page = { fontSize: 400 }))).toBe(
      false,
    );
    expect(bad((look) => ((look.parts as Record<string, unknown>).page = { font: ['a;b'] }))).toBe(
      false,
    );
    expect(
      bad(
        (look) => ((look.files as unknown[])[0] = { id: 'x', type: 'picture', file: 'look/x.svg' }),
      ),
    ).toBe(false);
    expect(
      bad((look) => ((look.files as unknown[])[0] = { id: 'x', type: 'font', file: 'look/x.png' })),
    ).toBe(false);
    expect(
      bad(
        (look) =>
          ((look.files as unknown[])[0] = {
            id: 'x',
            type: 'picture',
            file: 'look/x.png',
            remote: 'javascript:1',
          }),
      ),
    ).toBe(false);
    expect(bad((look) => ((look.files as unknown[])[1] = (look.files as unknown[])[0]))).toBe(
      false,
    );
    expect(bad((look) => (look.blocks = { header: {} }))).toBe(false);
    expect(
      bad((look) => {
        look.files = Array.from({ length: MAX_LOOK_FONTS + 1 }, (_, n) => ({
          id: `f-${n}`,
          type: 'font',
          file: `look/f-${n}.woff`,
        }));
      }),
    ).toBe(false);
  });

  it('is read tolerantly: what cannot be read is left out, the rest shown', () => {
    const odd = JSON.parse(JSON.stringify(LOOK)) as Record<string, unknown>;
    (odd.parts as Record<string, unknown>).h3 = { colour: 'url(x)' };
    (odd.parts as Record<string, unknown>).nonsense = { colour: '#000000' };
    (odd.files as unknown[]).splice(1, 1, { id: 'bad', type: 'picture', file: '../escape.png' });
    (odd.blocks as Record<string, unknown>)['look-2'] = 'nothing';
    (odd.pages as Record<string, unknown>)['lantern:guide:hall'] = { forms: ['look-2', 'look-1'] };
    const read = readWikiLook(odd)!;
    expect(read.parts.h3).toBeUndefined();
    expect(read.parts).not.toHaveProperty('nonsense');
    expect(read.parts.page?.picture).toBe('p-paper');
    // The heading's icon named a file that could not be read.
    expect(read.parts.h2).toEqual({ colour: '#5a320a', fontWeight: 700 });
    expect(read.pages?.['lantern:guide:hall']).toEqual({ forms: [null, 'look-1'] });
    expect(wikiLookSchema.safeParse(read).success).toBe(true);
  });

  it('is none of a later version, or not a look at all', () => {
    expect(readWikiLook({ ...LOOK, version: 2 })).toBeNull();
    expect(readWikiLook('look')).toBeNull();
    expect(readWikiLook(null)).toBeNull();
  });

  it('shows when it has anything to show, and keeps lengths within bounds', () => {
    expect(lookShows(LOOK)).toBe(true);
    expect(lookShows({ version: WIKI_LOOK_VERSION, parts: {} })).toBe(false);
    expect(lookShows(null)).toBe(false);
    expect(lookLength('fontSize', 200)).toBe(72);
    expect(lookLength('radius', -3)).toBe(0);
    expect(lookLength('lineHeight', 1.23456)).toBe(1.23);
  });
});
