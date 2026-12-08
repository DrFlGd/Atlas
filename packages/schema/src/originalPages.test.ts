import { describe, expect, it } from 'vitest';
import {
  ORIGINALS_FILE,
  isOriginalPageFile,
  isOriginalPictureFile,
  isOriginalSheetFile,
  originalHash,
  originalPageFile,
  originalPictureFile,
  originalSheetFile,
  readOriginalPage,
  readOriginalsIndex,
} from './originalPages';

describe('the files of a wiki’s original pages', () => {
  it('are named in the look’s folder', () => {
    expect(ORIGINALS_FILE).toBe('look/originals.json');
    expect(isOriginalPageFile(originalPageFile('ember:guide:lantern'))).toBe(true);
    expect(isOriginalSheetFile(originalSheetFile('body { color: red }'))).toBe(true);
    expect(originalPictureFile('https://wiki.example/a/bg.png?v=2')).toMatch(
      /^look\/p-[a-z0-9]+\.png$/u,
    );
    expect(originalPictureFile('https://wiki.example/f/Font.WOFF2?v=2')).toMatch(
      /^look\/f-[a-z0-9]+\.woff2$/u,
    );
    expect(originalPictureFile('https://wiki.example/a/icon.svg')).toMatch(/\.png$/u);
    expect(isOriginalPictureFile('look/p-abc.png')).toBe(true);
    expect(isOriginalPictureFile('look/../p-abc.png')).toBe(false);
    expect(isOriginalPageFile('look/o-ABC.json')).toBe(false);
    expect(originalHash('a')).toBe(originalHash('a'));
    expect(originalHash('a')).not.toBe(originalHash('b'));
  });
});

describe('the list of a wiki’s original pages', () => {
  it('is read entry by entry, leaving out one not in its form', () => {
    const index = readOriginalsIndex({
      version: 1,
      pages: { 'ember:guide:lantern': 'look/o-abc.json', bad: '../x.json', '': 'look/o-d.json' },
      sheets: [
        { address: 'https://wiki.example/site.css', file: 'look/s-abc.css' },
        { file: 'look/s-def.css' },
        { address: 'javascript:x', file: 'look/s-ghi.css' },
        { address: 'https://wiki.example/a.css', file: 'look/s-x.js' },
      ],
      files: [
        { remote: 'https://wiki.example/bg.png', file: 'look/p-abc.png' },
        { remote: 'https://wiki.example/bg2.png', file: 'look/p-abc.png' },
        { remote: 'file:///etc/passwd', file: 'look/p-def.png' },
      ],
    });
    expect(index).toEqual({
      version: 1,
      pages: { 'ember:guide:lantern': 'look/o-abc.json' },
      sheets: [
        { address: 'https://wiki.example/site.css', file: 'look/s-abc.css' },
        { file: 'look/s-def.css' },
      ],
      files: [{ remote: 'https://wiki.example/bg.png', file: 'look/p-abc.png' }],
    });
  });

  it('of another version, or not a list, is not read', () => {
    expect(readOriginalsIndex({ version: 2, pages: {} })).toBeNull();
    expect(readOriginalsIndex([])).toBeNull();
    expect(readOriginalsIndex(null)).toBeNull();
  });
});

describe('a page’s original', () => {
  it('is read with the sheets it names', () => {
    expect(
      readOriginalPage({
        version: 1,
        url: 'https://wiki.example/w/Lantern',
        html: '<html><body><main>A lantern</main></body></html>',
        sheets: [
          { address: 'https://wiki.example/site.css', media: 'screen' },
          { text: '.a { color: red }' },
          { address: 'data:text/css,x' },
          'nothing',
        ],
      }),
    ).toEqual({
      version: 1,
      url: 'https://wiki.example/w/Lantern',
      html: '<html><body><main>A lantern</main></body></html>',
      sheets: [
        { address: 'https://wiki.example/site.css', media: 'screen' },
        { text: '.a { color: red }' },
      ],
    });
  });

  it('without an address or its HTML is not read', () => {
    expect(readOriginalPage({ version: 1, url: 'about:blank', html: '' })).toBeNull();
    expect(readOriginalPage({ version: 1, url: 'https://wiki.example/', html: 3 })).toBeNull();
  });
});
