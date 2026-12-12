import { describe, expect, it } from 'vitest';
import type { PackDetails, PackFileHeader } from '../desktop';
import {
  compareVersions,
  compareWithInstalled,
  contentsText,
  exportHolds,
  freshnessText,
  holdsNamesText,
  imagesDownloadedAt,
  imagesText,
  installedImagesText,
  mineHint,
  mineLabel,
  packKind,
  photosHint,
  iconsHint,
  photosLabel,
  picturesInFileText,
  replaceText,
  savedText,
  sourceText,
  stylesText,
  wikisApartText,
} from './packFileText';

const contents = {
  maps: 2,
  layers: 3,
  locations: 120,
  categories: 4,
  regions: 1,
  checklists: 1,
  guides: 0,
};

function header(patch: Partial<PackFileHeader> = {}): PackFileHeader {
  return {
    format: 'atlas-pack-file',
    version: 1,
    packId: 'test-valley',
    title: 'Test Valley',
    packVersion: '1.2.0',
    detail: 'standard',
    exportedAt: '2026-11-10T21:30:00Z',
    exportedBy: { name: 'Atlas', version: '0.4.0', platform: 'linux' },
    pack: {
      id: 'test-valley',
      title: 'Test Valley',
      packVersion: '1.2.0',
      schemaVersion: 2,
      attribution: [],
    },
    source: {
      kind: 'web-pages',
      importer: { id: 'demo-maps', title: 'Demo map site' },
      pages: [{ url: 'https://maps.example.com/demo-maps/test-valley/east-field' }],
      newestPageAt: '2026-11-01T10:00:00.000Z',
      oldestPageAt: '2026-11-01T10:00:00.000Z',
    },
    contents,
    images: {
      detail: 'standard',
      files: 1234,
      bytes: 5_000_000,
      layers: [
        {
          id: 'test-valley:layer:east',
          name: 'Surface',
          mapName: 'East Field',
          minZoom: 0,
          maxZoom: 4,
          levels: [0, 1, 2],
          files: 1000,
          bytes: 4_000_000,
          complete: true,
          full: false,
          downloadable: true,
          downloadedAt: '2026-11-02T08:00:00.000Z',
        },
        {
          id: 'test-valley:layer:west',
          name: 'Surface',
          mapName: 'West Ridge',
          minZoom: 0,
          maxZoom: 4,
          levels: [0, 1, 2],
          files: 234,
          bytes: 1_000_000,
          complete: true,
          full: false,
          downloadable: true,
          downloadedAt: '2026-11-03T08:00:00.000Z',
        },
      ],
    },
    files: 1240,
    bytes: 5_100_000,
    ...patch,
  };
}

function installed(patch: Partial<PackDetails> = {}): PackDetails {
  const file = header();
  return {
    pack: file.pack,
    source: file.source,
    contents,
    layers: [
      {
        id: 'test-valley:layer:east',
        name: 'Surface',
        mapName: 'East Field',
        minZoom: 0,
        maxZoom: 4,
        downloadable: true,
        levels: [0, 1, 2, 3, 4],
        downloadedAt: '2026-11-02T08:00:00.000Z',
      },
    ],
    detail: 'full',
    imagesAt: '2026-11-02T08:00:00.000Z',
    archive: false,
    packFile: null,
    ...patch,
  };
}

const iso = (date: string) => `[${date}]`;

describe('which is newer, a pack file or the installed game', () => {
  it('goes by when the pages were read first', () => {
    const file = header({ source: { ...header().source, newestPageAt: '2026-11-05T10:00:00Z' } });
    const freshness = compareWithInstalled(file, installed());
    expect(freshness).toMatchObject({ verdict: 'file-newer', basis: 'pages' });
    expect(freshnessText(freshness, iso)).toBe(
      'This file is newer: its data was read from the game’s pages on [2026-11-05T10:00:00Z], the installed game’s on [2026-11-01T10:00:00.000Z].',
    );

    // A newer version does not outweigh older pages.
    const older = header({
      packVersion: '9.0.0',
      source: { ...header().source, newestPageAt: '2026-10-01T10:00:00Z' },
    });
    const verdict = compareWithInstalled(older, installed());
    expect(verdict).toMatchObject({ verdict: 'installed-newer', basis: 'pages' });
    expect(freshnessText(verdict, iso)).toMatch(/^The installed game is newer: its data was read/);
  });

  it('says when the game shown is read from the same file where it lies', () => {
    const file = header();
    const readFrom = {
      path: '/packs/Test Valley.atlaspack',
      fileName: 'Test Valley.atlaspack',
      header: file,
    };
    const freshness = compareWithInstalled(file, installed({ readFrom }));
    expect(freshness).toMatchObject({ verdict: 'same', basis: 'read-from' });
    expect(freshnessText(freshness)).toBe(
      'The game shown now is read from this same file where it lies. Importing it puts a copy into the maps folder, where Atlas can change it.',
    );
  });

  it('then by pack version', () => {
    const file = header({ packVersion: '1.10.0' });
    const freshness = compareWithInstalled(file, installed());
    expect(freshness).toMatchObject({ verdict: 'file-newer', basis: 'version' });
    expect(freshnessText(freshness, iso)).toBe(
      'This file is newer: it is version 1.10.0 of the game’s pack, the installed game has version 1.2.0.',
    );
    expect(
      freshnessText(compareWithInstalled(header({ packVersion: '1.1.9' }), installed()), iso),
    ).toBe(
      'The installed game is newer: it is version 1.2.0 of the game’s pack, this file has version 1.1.9.',
    );
  });

  it('says when both hold the same data', () => {
    expect(compareWithInstalled(header(), installed())).toEqual({
      verdict: 'same',
      basis: 'same-data',
    });
    const record = {
      importedAt: '2026-11-11T09:00:00Z',
      fileName: 'a.atlaspack',
      header: header(),
    };
    const same = compareWithInstalled(header(), installed({ packFile: record }));
    expect(freshnessText(same)).toBe('The installed game was imported from this same file.');
  });

  it('then by when the file was made, against the installed game’s own dates', () => {
    const bare = { kind: 'app' as const };
    const file = header({ source: bare, exportedAt: '2026-11-04T00:00:00Z' });
    const newer = compareWithInstalled(file, installed({ source: bare }));
    expect(newer).toMatchObject({
      verdict: 'file-newer',
      basis: 'dates',
      installed: '2026-11-02T08:00:00.000Z',
    });
    expect(freshnessText(newer, iso)).toBe(
      'This file is probably newer: it was made on [2026-11-04T00:00:00Z], after the installed game last changed ([2026-11-02T08:00:00.000Z]).',
    );
    const older = compareWithInstalled(
      header({ source: bare, exportedAt: '2026-10-01T00:00:00Z' }),
      installed({ source: bare }),
    );
    expect(freshnessText(older, iso)).toBe(
      'The installed game is probably newer: it last changed on [2026-11-02T08:00:00.000Z], after this file was made ([2026-10-01T00:00:00Z]).',
    );
  });

  it('never guesses a date that is not recorded', () => {
    const bare = { kind: 'unknown' as const };
    const freshness = compareWithInstalled(
      header({ source: bare }),
      installed({ source: bare, imagesAt: null }),
    );
    expect(freshness).toEqual({ verdict: 'unknown' });
    expect(freshnessText(freshness)).toMatch(/cannot tell which is newer/);
  });

  it('orders versions by number', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('2.0.0-beta', '2.0.0')).toBe(0);
    expect(compareVersions('0.9', '0.9.1')).toBe(-1);
  });
});

describe('pack file facts in words', () => {
  it('says where the data came from', () => {
    expect(sourceText(header().source)).toBe('Read from 1 web page with Demo map site.');
    expect(sourceText({ kind: 'app' })).toBe('Comes with the Atlas app.');
    expect(sourceText({ kind: 'unknown' })).toBe('Where its data came from is not recorded.');
    expect(sourceText({ ...header().source, name: 'Example Wiki' })).toBe(
      'Read from 1 web page of Example Wiki with Demo map site.',
    );
  });

  it('says how many downloaded photos a file would carry, and to keep such a file', () => {
    expect(photosHint(1, '80 KB')).toMatch(
      /^The 1 photo downloaded for your own use \(.+, 80 KB\)/,
    );
    expect(photosHint(3081, '212 MB')).toContain('The 3,081 photos downloaded');
    expect(photosHint(2, '1 MB')).toContain('Keep a file with them to yourself');
    expect(iconsHint(1, '4 KB')).toMatch(/^The 1 icon of the map .* \(4 KB\)\./u);
    expect(iconsHint(12, '40 KB')).toContain('Atlas’s own icons');
  });

  it('says what each size of the pictures in a file means', () => {
    expect(picturesInFileText('full', 1, '80 KB')).toBe(
      'The pictures go in as this computer keeps them (1 picture, 80 KB).',
    );
    expect(picturesInFileText('full', 1252, '41 MB')).toContain('(1,252 pictures, 41 MB)');
    const smaller = picturesInFileText('smaller', 1252, '41 MB');
    expect(smaller).toContain('at most 1,280 pixels wide');
    expect(smaller).toContain(
      'The pictures on this computer and your own photos stay as they are.',
    );
    expect(smaller).not.toMatch(/\u2014/);
  });

  it('counts the contents and the map images', () => {
    expect(contentsText(contents, null)).toBe('2 maps, 120 locations, 1 checklist');
    // Pages of a wiki besides the map; the notes of its locations are never pages.
    expect(contentsText({ ...contents, guides: 3500 }, 146)).toBe(
      '2 maps, 120 locations, 1 checklist, 146 pages',
    );
    expect(contentsText({ ...contents, guides: 3500 }, 0)).toBe(
      '2 maps, 120 locations, 1 checklist',
    );
    expect(imagesText(header())).toBe('1,234 map images at standard detail.');
    expect(imagesDownloadedAt(header())).toBe('2026-11-03T08:00:00.000Z');
  });

  it('describes an installed game’s map images', () => {
    expect(installedImagesText(installed())).toBe('Downloaded at full detail.');
    expect(installedImagesText(installed({ archive: true }))).toMatch(/one archive file/);
    expect(installedImagesText(installed({ detail: null }))).toBe('Partly downloaded.');
    expect(
      installedImagesText(
        installed({ detail: null, layers: [{ ...installed().layers[0]!, downloadable: false }] }),
      ),
    ).toBe('They come with the game’s pack.');
  });

  it('counts the style sheets kept from a wiki’s pages, when there are any', () => {
    expect(stylesText(undefined)).toBeNull();
    expect(stylesText({ sheets: 0, bytes: 0, leftOut: 2 })).toBeNull();
    expect(stylesText({ sheets: 4, bytes: 1_200_000, leftOut: 0 })).toBe('4, 1.2 MB in all.');
    expect(stylesText({ sheets: 1, bytes: 2_400, leftOut: 1 })).toBe(
      '1, 2.4 KB in all. 1 more was not kept; the activity log says why.',
    );
  });
});

describe('a pack file of a game with no map (a wiki)', () => {
  const pages = { ...contents, maps: 0, layers: 0, locations: 0, checklists: 0, guides: 24 };
  const wikiHeader = () =>
    header({ contents: pages, images: { detail: 'full', files: 0, bytes: 0, layers: [] } });
  /** Everything said for a wiki, to look for words about maps in it. */
  const said = () =>
    [
      exportHolds('pages', { shared: 3, ownUse: 0 }),
      exportHolds('pages', { shared: 0, ownUse: 12 }),
      exportHolds('pages', { shared: 0, ownUse: 0 }),
      mineLabel('pages', pages),
      mineHint('pages', pages),
      photosLabel('pages'),
      photosHint(12, '3 MB', 'pages'),
      contentsText(pages, null),
      savedText(wikiHeader(), 30),
      replaceText('pages', { title: 'Isle Wiki', origin: 'maps-folder', folder: null }, true),
      replaceText('pages', { title: 'Isle Wiki', origin: 'bundled', folder: null }, false),
    ].join(' ');

  it('is told apart by having no map', () => {
    expect(packKind(contents)).toBe('map');
    expect(packKind(pages)).toBe('pages');
  });

  it('speaks of pages and pictures, never of maps, locations or map images', () => {
    // "The maps folder" is the name of the folder the app keeps every game in.
    expect(said().replaceAll('maps folder', 'folder')).not.toMatch(
      /\bmaps?\b|locations?|map images?|\u2014/i,
    );
  });

  it('says what the file holds by the pictures that go with the pages', () => {
    expect(exportHolds('pages', { shared: 3, ownUse: 0 })).toMatch(
      /^its pages and their pictures\./,
    );
    expect(exportHolds('pages', { shared: 3, ownUse: 12 })).toMatch(
      /^its pages, and the pictures of its pages as you choose below\./,
    );
    expect(exportHolds('pages', { shared: 0, ownUse: 0 })).toMatch(/^its pages\. /);
    expect(exportHolds('map', { shared: 0, ownUse: 0 })).toContain('the map images at the detail');
  });

  it('says plainly that the downloaded pictures decide whether the pages keep their pictures', () => {
    expect(photosLabel('pages')).toBe('Include downloaded pictures');
    expect(photosLabel('map')).toBe('Include downloaded photos');
    const hint = photosHint(1, '80 KB', 'pages');
    expect(hint).toMatch(/^The 1 picture of its pages downloaded for your own use \(80 KB\)\./);
    expect(hint).toContain('the file holds the pages without these pictures');
    expect(hint).toContain('Keep a file with them to yourself');
  });

  it('names one’s own things by what the game has', () => {
    expect(mineLabel('map', contents)).toBe('Include my lists, locations, types and photos');
    expect(mineLabel('pages', pages)).toBe('Include my pages');
    expect(mineLabel('pages', { checklists: 2 })).toBe('Include my pages and lists');
    expect(mineHint('pages', { checklists: 2 })).toContain('your own lists of it');
    expect(mineHint('pages', pages)).not.toContain('lists');
  });

  it('counts pages, and the pictures that went in', () => {
    expect(contentsText(pages, null)).toBe('24 pages');
    expect(contentsText({ ...pages, guides: 1, checklists: 1 }, null)).toBe('1 page, 1 checklist');
    expect(savedText(wikiHeader(), 30)).toBe('24 pages and 30 pictures.');
    expect(savedText(wikiHeader(), 0)).toBe('24 pages.');
    expect(savedText(header(), 30)).toBe('1,234 map images at standard detail.');
  });

  it('says what importing replaces by what the file holds', () => {
    const installed = { title: 'Isle Wiki', origin: 'maps-folder', folder: null };
    expect(replaceText('pages', installed, true)).toBe(
      'Importing replaces Isle Wiki in the maps folder. Your progress is kept; its pages and pictures are replaced by the ones in this file.',
    );
    expect(replaceText('map', { ...installed, title: 'Test Valley' }, true)).toBe(
      'Importing replaces Test Valley in the maps folder. Your found marks are kept; its locations, checklists and map images are replaced by the ones in this file.',
    );
    expect(replaceText('pages', { ...installed, origin: 'location', folder: '/d' }, false)).toBe(
      'The imported game goes into the maps folder and is shown in place of the one in /d, which is left as it is. Your progress is kept.',
    );
  });

  it('says in one sentence that a wiki shown with a map game is exported by itself', () => {
    expect(wikisApartText([])).toBeNull();
    expect(wikisApartText(['Isle Wiki'])).toBe(
      'The wiki Isle Wiki, shown with this game under one title, is not in this file: export it by itself from the Library, under More, Export to a file.',
    );
    expect(wikisApartText(['First Wiki', 'Second Wiki'])).toMatch(
      /^The wikis First Wiki and Second Wiki, .* are not in this file: export each by itself/,
    );
  });
});

describe('the maps and pages a pack file names', () => {
  const map = (name: string) => ({
    id: `test-valley:map:${name}`,
    name,
    width: 1,
    height: 1,
    locations: 0,
  });

  it('names nothing for a file made before they were named', () => {
    expect(holdsNamesText(header())).toBeNull();
    expect(holdsNamesText({ maps: [], guides: [] })).toBeNull();
  });

  it('names the maps, then the pages as a guide or a wiki', () => {
    expect(holdsNamesText({ maps: [map('East Field')] })).toBe('It holds the map East Field.');
    expect(
      holdsNamesText({
        maps: [map('East Field'), map('West Ridge'), map('Cave')],
        guides: [{ title: 'Test Valley', type: 'wiki', pages: 24 }],
      }),
    ).toBe(
      'It holds the maps East Field, West Ridge and Cave, and the wiki Test Valley of 24 pages.',
    );
    expect(holdsNamesText({ guides: [{ title: 'Test Pages', type: 'guide', pages: 1 }] })).toBe(
      'It holds the guide Test Pages of 1 page.',
    );
    expect(holdsNamesText({ guides: [{ title: 'Test Pages', type: 'other', pages: 2 }] })).toBe(
      'It holds the pages Test Pages of 2 pages.',
    );
  });

  it('counts the maps after the eighth', () => {
    const maps = Array.from({ length: 10 }, (_, i) => map(`Floor ${i + 1}`));
    expect(holdsNamesText({ maps })).toBe(
      'It holds the maps Floor 1, Floor 2, Floor 3, Floor 4, Floor 5, Floor 6, Floor 7, Floor 8 and 2 others.',
    );
  });
});
