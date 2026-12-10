import { describe, expect, it } from 'vitest';
import { emptyOriginals, MAX_ORIGINAL_SHEETS } from '@atlas/schema';
import {
  ORIGINAL_FRAME_POLICY,
  addressesIn,
  fontToFetch,
  keptByAddress,
  keptOriginalAttribute,
  onlyAllowedAddresses,
  originalLink,
  shownAddress,
  testedSelector,
  wholeAddress,
  withFiles,
  withPages,
  withSheet,
} from './originalText';

const PACK = 'http://atlas-pack.localhost/ember/';

describe('the frame of an original page', () => {
  it('runs nothing and loads only the pack’s pictures, fonts and videos', () => {
    expect(ORIGINAL_FRAME_POLICY).toContain("default-src 'none'");
    expect(ORIGINAL_FRAME_POLICY).not.toContain('script-src');
    expect(ORIGINAL_FRAME_POLICY).toMatch(
      /img-src 'self' data: atlas-pack: http:\/\/atlas-pack\.localhost/u,
    );
    expect(ORIGINAL_FRAME_POLICY).toMatch(
      /font-src 'self' data: atlas-pack: http:\/\/atlas-pack\.localhost/u,
    );
    expect(ORIGINAL_FRAME_POLICY).toMatch(
      /media-src 'self' data: atlas-pack: http:\/\/atlas-pack\.localhost/u,
    );
  });

  it('keeps the importer’s marks and no events, loads or targets', () => {
    expect(keptOriginalAttribute('a', 'data-link-target', 'ember:guide:lantern')).toBe(true);
    expect(keptOriginalAttribute('a', 'data-link-section', 'uses')).toBe(true);
    expect(keptOriginalAttribute('img', 'data-picture', 'ember:picture:p1')).toBe(true);
    expect(keptOriginalAttribute('div', 'data-original-style', 'color: red')).toBe(true);
    expect(keptOriginalAttribute('div', 'class', 'infobox')).toBe(true);
    expect(keptOriginalAttribute('a', 'href', 'https://wiki.example/Lantern')).toBe(true);
    expect(keptOriginalAttribute('a', 'href', '#uses')).toBe(true);
    expect(keptOriginalAttribute('a', 'href', 'javascript:alert(1)')).toBe(false);
    expect(keptOriginalAttribute('a', 'href', 'mailto:someone@example.org')).toBe(false);
    expect(keptOriginalAttribute('a', 'target', '_blank')).toBe(false);
    expect(keptOriginalAttribute('a', 'ping', 'https://wiki.example/count')).toBe(false);
    expect(keptOriginalAttribute('img', 'src', 'https://wiki.example/a.png')).toBe(false);
    expect(keptOriginalAttribute('div', 'onclick', 'go()')).toBe(false);
    expect(keptOriginalAttribute('div', 'style', 'color: red')).toBe(false);
    expect(keptOriginalAttribute('div', 'data-atlas-style', 'x')).toBe(false);
    expect(keptOriginalAttribute('use', 'href', 'https://wiki.example/icons.svg#a')).toBe(false);
  });
});

describe('the addresses of a page’s sheets', () => {
  const kept = new Map([['https://wiki.example/images/bg.png', 'look/p-abc.png']]);
  const fileUrl = (file: string) => `${PACK}${file}`;

  it('lead to the pack’s copy, read against the sheet’s address', () => {
    expect(
      shownAddress('../images/bg.png', 'https://wiki.example/css/site.css', kept, fileUrl),
    ).toBe(`url("${PACK}look/p-abc.png")`);
    expect(shownAddress('https://wiki.example/images/bg.png#x', PACK, kept, fileUrl)).toBe(
      `url("${PACK}look/p-abc.png")`,
    );
  });

  it('keep a picture written into the sheet and lead nowhere else', () => {
    expect(shownAddress('data:image/png;base64,AAAA', PACK, kept, fileUrl)).toBe(
      'url("data:image/png;base64,AAAA")',
    );
    expect(shownAddress('data:text/html,<b>', PACK, kept, fileUrl)).toBeNull();
    expect(shownAddress('https://wiki.example/other.png', PACK, kept, fileUrl)).toBeNull();
    expect(shownAddress('javascript:x', PACK, kept, fileUrl)).toBeNull();
  });

  it('are read out of values, and checked once the frame has read them', () => {
    expect(addressesIn(`url("a.png") url('b.png'), url(c.png)`)).toEqual([
      'a.png',
      'b.png',
      'c.png',
    ]);
    expect(onlyAllowedAddresses(`url("${PACK}look/p-abc.png")`, [PACK])).toBe(true);
    expect(onlyAllowedAddresses('url("data:image/gif;base64,R0")', [PACK])).toBe(true);
    expect(onlyAllowedAddresses('url("https://wiki.example/a.png")', [PACK])).toBe(false);
    expect(onlyAllowedAddresses('image-set("a.png" 1x)', [PACK])).toBe(false);
    expect(onlyAllowedAddresses('red', [PACK])).toBe(true);
    expect(onlyAllowedAddresses('url()', [PACK])).toBe(false);
    expect(onlyAllowedAddresses('url("")', [PACK])).toBe(false);
    expect(wholeAddress('/a.png?v=2#top', 'https://wiki.example/w/Page')).toBe(
      'https://wiki.example/a.png?v=2',
    );
    expect(wholeAddress('ftp://wiki.example/a.png', 'https://wiki.example/')).toBeNull();
  });

  it('fetch one file of each font, a WOFF2 first', () => {
    expect(
      fontToFetch(
        `url("f.eot?#iefix") format("embedded-opentype"), url("f.woff") format("woff"), url("f.woff2") format("woff2")`,
      ),
    ).toBe('f.woff2');
    expect(fontToFetch('url(f.ttf), url(f.svg)')).toBe('f.ttf');
    expect(fontToFetch('local("Georgia")')).toBeNull();
  });

  it('are fetched for rules that find an element, without states and drawn parts', () => {
    expect(testedSelector('.tab:hover, a:visited .icon')).toBe('.tab, a .icon');
    expect(testedSelector('.infobox::before')).toBe('.infobox');
    expect(testedSelector('::selection')).toBeNull();
    expect(testedSelector('.list > :hover')).toBe('.list > *');
    expect(testedSelector('li:first-child')).toBe('li:first-child');
  });
});

describe('a press on a link of an original page', () => {
  it('opens the page of the app the importer marked, at its section', () => {
    expect(originalLink('ember:guide:lantern', 'uses', 'https://wiki.example/Lantern')).toEqual({
      kind: 'app',
      id: 'ember:guide:lantern',
      section: 'uses',
    });
    expect(originalLink('ember:guide:lantern', ' ', null)).toEqual({
      kind: 'app',
      id: 'ember:guide:lantern',
      section: null,
    });
  });

  it('opens a web link outside the app, and a link in the page there', () => {
    expect(originalLink('https://other.example/a', null, null)).toEqual({
      kind: 'web',
      url: 'https://other.example/a',
    });
    expect(originalLink(null, null, 'https://wiki.example/Unread')).toEqual({
      kind: 'web',
      url: 'https://wiki.example/Unread',
    });
    expect(originalLink(null, null, '#Uses%20and%20prices')).toEqual({
      kind: 'here',
      id: 'Uses and prices',
    });
  });

  it('goes nowhere for anything else', () => {
    expect(originalLink('not an id', null, null)).toBeNull();
    expect(originalLink(null, null, 'javascript:alert(1)')).toBeNull();
    expect(originalLink(null, null, null)).toBeNull();
    expect(originalLink(null, null, '#')).toBeNull();
  });
});

describe('the list of a wiki’s originals', () => {
  it('notes each page’s file', () => {
    const one = withPages(emptyOriginals(), [{ guideId: 'g1', file: 'look/o-a.json' }]);
    const two = withPages(one, [
      { guideId: 'g1', file: 'look/o-b.json' },
      { guideId: 'g2', file: 'look/o-c.json' },
    ]);
    expect(two.pages).toEqual({ g1: 'look/o-b.json', g2: 'look/o-c.json' });
    expect(one.pages).toEqual({ g1: 'look/o-a.json' });
  });

  it('keeps a sheet once, and its newer text in place of the older', () => {
    let index = withSheet(emptyOriginals(), {
      address: 'https://wiki.example/a.css',
      file: 'look/s-1.css',
    });
    expect(withSheet(index, { address: 'https://wiki.example/a.css', file: 'look/s-1.css' })).toBe(
      index,
    );
    index = withSheet(index, { address: 'https://wiki.example/a.css', file: 'look/s-2.css' });
    index = withSheet(index, { file: 'look/s-3.css' });
    expect(index.sheets).toEqual([
      { address: 'https://wiki.example/a.css', file: 'look/s-2.css' },
      { file: 'look/s-3.css' },
    ]);
    let full = emptyOriginals();
    for (let i = 0; i < MAX_ORIGINAL_SHEETS + 5; i++)
      full = withSheet(full, { file: `look/s-${i}.css` });
    expect(full.sheets).toHaveLength(MAX_ORIGINAL_SHEETS);
  });

  it('names the pictures and fonts of the sheets as the look names its own', () => {
    const index = withFiles(emptyOriginals(), [
      'https://wiki.example/bg.png',
      'https://wiki.example/font.woff2?v=1',
      'https://wiki.example/bg.png',
      'ftp://wiki.example/x.png',
    ]);
    expect(index.files).toHaveLength(2);
    expect(index.files[0]!.file).toMatch(/^look\/p-[a-z0-9]+\.png$/u);
    expect(index.files[1]!.file).toMatch(/^look\/f-[a-z0-9]+\.woff2$/u);
    expect(keptByAddress(index).get('https://wiki.example/bg.png')).toBe(index.files[0]!.file);
    expect(withFiles(index, ['https://wiki.example/bg.png'])).toBe(index);
  });
});
