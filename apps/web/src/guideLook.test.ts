import type { WikiLook } from '@atlas/schema';
import { describe, expect, it } from 'vitest';
import {
  blend,
  cssUrl,
  fontStack,
  lookProperties,
  lookTokens,
  mix,
  type LookContext,
} from './guideLook';
import { contrast, TEXT_CONTRAST } from './textColour';

/* A made-up look of a made-up wiki: nothing here is read from a real site. */
const LOOK: WikiLook = {
  version: 1,
  parts: {
    page: {
      colour: '#332211',
      background: '#faf4e6',
      picture: 'p-paper',
      pictureRepeat: 'repeat-x',
      font: ['Lantern Serif', 'serif'],
    },
    link: { colour: '#fff3a0' },
    h2: { colour: '#5a320a', fontWeight: 700, icon: { picture: 'p-leaf', width: 18, height: 18 } },
  },
  files: [
    { id: 'p-paper', type: 'picture', file: 'look/p-paper.png' },
    { id: 'p-leaf', type: 'picture', file: 'look/p-leaf.png' },
    { id: 'f-serif', type: 'font', file: 'look/f-serif.woff2', family: 'Lantern Serif' },
  ],
};

const CONTEXT: LookContext = {
  picture: (id) => (id === 'p-paper' ? 'atlas-pack://localhost/demo/look/p-paper.png' : null),
  families: new Map([['lantern serif', 'atlas look demo f-serif']]),
};

describe('the look of the page area', () => {
  it('sets the theme’s colours from the wiki’s, every one of words readable on its page', () => {
    const tokens = lookTokens(LOOK, CONTEXT);
    expect(tokens.background).toBe('#faf4e6');
    expect(tokens.dark).toBe(false);
    expect(tokens.text).toBe('#332211');
    // The pale link colour does not read on the cream page: made darker, its hue kept.
    expect(tokens.link).not.toBe('#fff3a0');
    expect(contrast(tokens.link, tokens.background)).toBeGreaterThanOrEqual(TEXT_CONTRAST);
    const p = tokens.properties;
    expect(contrast(p['--atlas-muted']!, tokens.background)).toBeGreaterThanOrEqual(TEXT_CONTRAST);
    expect(p['--atlas-bg']).toBe('#faf4e6');
    expect(p['color-scheme']).toBe('light');
    expect(p['background-image']).toBe('url("atlas-pack://localhost/demo/look/p-paper.png")');
    expect(p['background-repeat']).toBe('repeat-x');
    // The wiki's font as the family its file is loaded as, then the app's own.
    expect(p['font-family']).toBe('"atlas look demo f-serif", serif');
    expect(p['--atlas-font']).toBe(p['font-family']);
  });

  it('is on white for a look that gives no background, and dark words on a dark page are made light', () => {
    const plain = lookTokens({ version: 1, parts: {} }, CONTEXT);
    expect(plain.background).toBe('#ffffff');
    const dark = lookTokens(
      { version: 1, parts: { page: { background: '#101418', colour: '#202020' } } },
      CONTEXT,
    );
    expect(dark.dark).toBe(true);
    expect(dark.properties['color-scheme']).toBe('dark');
    expect(contrast(dark.text, '#101418')).toBeGreaterThanOrEqual(TEXT_CONTRAST);
  });
});

describe('a see-through page over a page behind it', () => {
  it('is seen over that page, the panel’s colour drawn over the page’s picture', () => {
    const tokens = lookTokens(
      {
        version: 1,
        parts: {
          page: {
            colour: '#eadfce',
            background: '#241a1680',
            backdrop: '#000000',
            picture: 'p-paper',
            pictureRepeat: 'repeat',
          },
        },
      },
      CONTEXT,
    );
    // Half of a dark brown over black, not over white.
    expect(tokens.background).toBe('#120d0b');
    expect(tokens.dark).toBe(true);
    const p = tokens.properties;
    expect(p['background-color']).toBe('#000000');
    expect(p['background-image']).toBe(
      'linear-gradient(#241a1680, #241a1680), url("atlas-pack://localhost/demo/look/p-paper.png")',
    );
    expect(p['background-repeat']).toBe('repeat, repeat');
  });
});

describe('the look of one element', () => {
  it('is CSS properties of checked values only, the box left out for words', () => {
    const style = {
      colour: '#5a320a',
      background: '#e2f2e2cc',
      font: ['Lantern Serif', 'Georgia'],
      fontSize: 18,
      fontWeight: 700,
      italic: true,
      lineHeight: 1.4,
      underline: false,
      padding: [4, 8, 4, 8] as [number, number, number, number],
      margin: [0, 12] as [number, number],
      borderWidth: [0, 0, 2, 0] as [number, number, number, number],
      borderStyle: ['none', 'none', 'solid', 'none'] as ['none', 'none', 'solid', 'none'],
      borderColour: ['#000000', '#000000', '#b49664', '#000000'] as [
        string,
        string,
        string,
        string,
      ],
      radius: [6, 6, 0, 0] as [number, number, number, number],
      shadow: { x: 0, y: 2, blur: 4, spread: 0, colour: '#00000033' },
      picture: 'p-paper',
      icon: { picture: 'p-paper', width: 16, height: 16 },
    };
    const all = lookProperties(style, CONTEXT);
    expect(all).toMatchObject({
      color: '#5a320a',
      'background-color': '#e2f2e2cc',
      'font-family':
        '"atlas look demo f-serif", "Georgia", system-ui, -apple-system, \'Segoe UI\', Roboto, sans-serif',
      'font-size': '18px',
      'font-weight': '700',
      'font-style': 'italic',
      'line-height': '1.4',
      'text-decoration-line': 'none',
      padding: '4px 8px 4px 8px',
      'margin-top': '0px',
      'margin-bottom': '12px',
      'border-bottom-width': '2px',
      'border-bottom-style': 'solid',
      'border-bottom-color': '#b49664',
      'border-radius': '6px 6px 0px 0px',
      'box-shadow': '0px 2px 4px 0px #00000033',
      'background-image': 'url("atlas-pack://localhost/demo/look/p-paper.png")',
      '--look-icon': 'url("atlas-pack://localhost/demo/look/p-paper.png")',
      '--look-icon-width': '16px',
    });
    const words = lookProperties(style, CONTEXT, 'words');
    expect(words).not.toHaveProperty('padding');
    expect(words).not.toHaveProperty('background-color');
    expect(words.color).toBe('#5a320a');
    // A picture that is not here is left out.
    expect(lookProperties({ picture: 'p-leaf', listPicture: 'p-leaf' }, CONTEXT)).toEqual({});
  });

  it('says "none" for what a block’s whole look does not have, so no other frame shows', () => {
    const whole = lookProperties(
      { colour: '#5a320a', padding: [4, 4, 4, 4] },
      CONTEXT,
      'all',
      true,
    );
    expect(whole).toMatchObject({
      'background-color': 'transparent',
      'background-image': 'none',
      padding: '4px 4px 4px 4px',
      'border-top-style': 'none',
      'border-left-style': 'none',
      'border-radius': '0px',
      'box-shadow': 'none',
    });
    const framed = lookProperties(
      { radius: [6, 6, 6, 6], background: '#ffffff' },
      CONTEXT,
      'all',
      true,
    );
    expect(framed['border-radius']).toBe('6px 6px 6px 6px');
    expect(framed['background-color']).toBe('#ffffff');
    expect(framed.padding).toBe('0px');
  });
});

describe('the small helpers', () => {
  it('blend, mix and quote as CSS does', () => {
    expect(blend('#00000080', '#ffffff')).toBe('#7f7f7f');
    expect(blend('#123456', '#ffffff')).toBe('#123456');
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(cssUrl('a"b\\c')).toBe('url("a\\"b\\\\c")');
    expect(fontStack(['Mono Face', 'monospace'], new Map())).toBe('"Mono Face", monospace');
    expect(fontStack(['Sans-Serif'], new Map(), 'x')).toBe('sans-serif');
  });
});
