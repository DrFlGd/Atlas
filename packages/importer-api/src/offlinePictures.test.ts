import { describe, expect, it } from 'vitest';
import {
  MAX_DATA_PICTURE_LISTS,
  checkSiteRules,
  dataAddressProblem,
  dataPictureAddresses,
  dataPicturesOf,
  isPictureData,
  pictureAddressProblem,
  siteInfoOf,
  siteOfflineFor,
  siteOfflineOf,
  type AtlasImporter,
  type SiteRulesProblem,
} from './index';

const HOSTS = ['builds.example.org', 'files.example.org', '*.example.net'];

const ENTRY = {
  data: [
    'https://files.example.org/planner/data.json',
    'https://cdn.example.net/planner/**/data.json',
  ],
  ids: ['itemPictures[*][1]', 'itemPictures[*][1][*]', 'skills[*].picture'],
  address: 'https://files.example.org/pictures/{id}.png',
};

/** A made-up planner's data: an item has no picture, one, or one for each look. */
const DATA = {
  itemPictures: {
    Lantern: [0, 1001],
    Rope: [0, { '0': 1002, '1': 1003 }],
    Pebble: [2],
    Kettle: [1, 1001],
    Odd: [0, -5],
    Half: [0, 2.5],
    Named: [0, 'tin_cup-2'],
    Path: [0, '../up'],
  },
  skills: { leap: { picture: 2001 }, hide: { name: 'Hide' } },
};

describe('the pictures a kept data file names', () => {
  it('finds whole numbers and the values of a nested object, each once, in their address', () => {
    expect(dataPictureAddresses(ENTRY, DATA)).toEqual([
      'https://files.example.org/pictures/1001.png',
      'https://files.example.org/pictures/tin_cup-2.png',
      'https://files.example.org/pictures/1002.png',
      'https://files.example.org/pictures/1003.png',
      'https://files.example.org/pictures/2001.png',
    ]);
  });

  it('stops at the most it is given', () => {
    expect(dataPictureAddresses(ENTRY, DATA, 2)).toHaveLength(2);
  });

  it('names nothing in data without the paths', () => {
    expect(dataPictureAddresses(ENTRY, { other: [1, 2] })).toEqual([]);
    expect(dataPictureAddresses(ENTRY, null)).toEqual([]);
  });

  it('knows a data file by its host and path, whatever its query', () => {
    expect(isPictureData(ENTRY, 'https://files.example.org/planner/data.json')).toBe(true);
    expect(isPictureData(ENTRY, 'https://files.example.org/planner/data.json?a1b2')).toBe(true);
    expect(isPictureData(ENTRY, 'https://www.files.example.org/planner/data.json')).toBe(true);
    expect(isPictureData(ENTRY, 'https://cdn.example.net/planner/v2/en/data.json')).toBe(true);
    expect(isPictureData(ENTRY, 'https://builds.example.org/planner/data.json')).toBe(false);
    expect(isPictureData(ENTRY, 'https://files.example.org/planner/other.json')).toBe(false);
    expect(isPictureData(ENTRY, 'http://files.example.org/planner/data.json')).toBe(false);
    expect(isPictureData(ENTRY, 'not an address')).toBe(false);
  });

  it('takes the address of a data file on the hosts of the copy only, with a pattern for its path', () => {
    expect(dataAddressProblem('https://files.example.org/planner/data.json', HOSTS)).toBeNull();
    expect(dataAddressProblem('https://a.example.net/d/*/data.json', HOSTS)).toBeNull();
    expect(dataAddressProblem('https://files.example.org/data.json?x=1', HOSTS)).toMatch(
      /without a query/u,
    );
    expect(dataAddressProblem('/planner/data.json', HOSTS)).toMatch(/full https/u);
    expect(dataAddressProblem('https://other.example.com/data.json', HOSTS)).toMatch(
      /not one of the hosts/u,
    );
    expect(dataAddressProblem('https://files.example.org/{game}/data.json', HOSTS)).toMatch(
      /\{game\}/u,
    );
    expect(dataAddressProblem('https://files.example.org/a***', HOSTS)).toMatch(/three/u);
  });

  it('takes the address of the pictures with {id} once, after the host, on the hosts of the copy', () => {
    expect(pictureAddressProblem('https://files.example.org/p/{id}.png', HOSTS)).toBeNull();
    expect(pictureAddressProblem('https://files.example.org/p?icon={id}', HOSTS)).toBeNull();
    expect(pictureAddressProblem('https://files.example.org/p/x.png', HOSTS)).toMatch(/once/u);
    expect(pictureAddressProblem('https://files.example.org/{id}/{id}.png', HOSTS)).toMatch(
      /once/u,
    );
    expect(pictureAddressProblem('https://{id}.example.net/p.png', HOSTS)).toMatch(
      /after the host/u,
    );
    expect(pictureAddressProblem('https://files.example.org/{game}/{id}.png', HOSTS)).toMatch(
      /no mark/u,
    );
    expect(pictureAddressProblem('http://files.example.org/{id}.png', HOSTS)).toMatch(/https/u);
    expect(pictureAddressProblem('https://other.example.com/{id}.png', HOSTS)).toMatch(
      /not one of the hosts/u,
    );
  });

  it('leaves out an entry an importer gives with any part that is not usable', () => {
    expect(dataPicturesOf([ENTRY], HOSTS)).toEqual([ENTRY]);
    expect(dataPicturesOf([{ ...ENTRY, ids: ['a..b'] }], HOSTS)).toEqual([]);
    expect(dataPicturesOf([{ ...ENTRY, data: [] }], HOSTS)).toEqual([]);
    expect(dataPicturesOf([{ ...ENTRY, address: 'https://x.example.com/{id}' }], HOSTS)).toEqual(
      [],
    );
    expect(dataPicturesOf('no', HOSTS)).toEqual([]);
    expect(dataPicturesOf(Array(9).fill(ENTRY), HOSTS)).toHaveLength(MAX_DATA_PICTURE_LISTS);
  });
});

const GUIDE = {
  type: 'guide',
  reader: 'rules',
  start: '/{game}',
  pages: { include: ['/{game}', '/{game}/guides/*'] },
  contents: { from: 'links' },
  order: { from: 'menu' },
  article: { content: '#guide-text', title: 'h1' },
  reading: { ways: ['window', 'browse'] },
};

function fileWith(offline: unknown, minor = 2) {
  return {
    format: 'atlas-site-rules',
    version: 1,
    minor,
    site: { id: 'example-builds', name: 'Example Builds', hosts: ['builds.example.org'] },
    parts: [{ ...structuredClone(GUIDE), offline }],
  };
}

function problems(value: unknown): SiteRulesProblem[] {
  const result = checkSiteRules(value);
  return result.ok ? [] : result.problems;
}

const fields = (value: unknown) => problems(value).map((problem) => problem.field);

const OFFLINE = {
  scripts: true as const,
  hosts: ['files.example.org', '*.example.net'],
  dataPictures: [ENTRY],
};

describe('offline.dataPictures in a rules file', () => {
  it('is a field of version 1.2', () => {
    expect(problems(fileWith(OFFLINE))).toEqual([]);
    expect(problems(fileWith(OFFLINE, 1))).toEqual([
      {
        field: 'parts[0].offline.dataPictures',
        message:
          'is a field of version 1.2 of the format: the file says so with "minor": 2 (pictures a data file names)',
      },
    ]);
  });

  it('names its addresses on the hosts of the copy', () => {
    const wrong = {
      ...OFFLINE,
      dataPictures: [
        {
          ...ENTRY,
          data: ['https://elsewhere.example.com/data.json'],
          address: 'https://elsewhere.example.com/{id}.png',
        },
      ],
    };
    expect(fields(fileWith(wrong))).toEqual([
      'parts[0].offline.dataPictures[0].data[0]',
      'parts[0].offline.dataPictures[0].address',
    ]);
    // The site's own hosts are hosts of the copy.
    const own = {
      scripts: true,
      dataPictures: [
        {
          data: ['https://builds.example.org/data.json'],
          ids: ['items[*].icon'],
          address: 'https://builds.example.org/icons/{id}.png',
        },
      ],
    };
    expect(problems(fileWith(own))).toEqual([]);
  });

  it('takes a few entries, each with its data files, paths and address in their form', () => {
    expect(fields(fileWith({ ...OFFLINE, dataPictures: [] }))).toEqual([
      'parts[0].offline.dataPictures',
    ]);
    expect(fields(fileWith({ ...OFFLINE, dataPictures: Array(6).fill(ENTRY) }))).toEqual([
      'parts[0].offline.dataPictures',
    ]);
    expect(
      fields(fileWith({ ...OFFLINE, dataPictures: [{ ...ENTRY, ids: ['items[*'] }] })),
    ).toEqual(['parts[0].offline.dataPictures[0].ids[0]']);
    expect(fields(fileWith({ ...OFFLINE, dataPictures: [{ ...ENTRY, size: 2 }] }))).toEqual([
      'parts[0].offline.dataPictures[0].size',
    ]);
    expect(
      fields(fileWith({ ...OFFLINE, dataPictures: [{ ...ENTRY, address: undefined }] })),
    ).toEqual(['parts[0].offline.dataPictures[0].address']);
  });

  it('reaches the app with the offline copy of each page', () => {
    const made = siteOfflineFor(OFFLINE, ['builds.example.org'], 'https://builds.example.org/lq', {
      game: 'lq',
    });
    expect(made?.pictures).toEqual([ENTRY]);
    expect(
      siteOfflineFor({ scripts: true }, ['builds.example.org'], 'https://builds.example.org/lq', {})
        ?.pictures,
    ).toBeUndefined();
  });

  it('is checked again as an importer gives it, and left out where unusable', () => {
    const hosts = ['builds.example.org', 'files.example.org', '*.example.net'];
    expect(siteOfflineOf({ hosts, tools: [], hide: [], pictures: [ENTRY] })?.pictures).toEqual([
      ENTRY,
    ]);
    expect(
      siteOfflineOf({ hosts: ['builds.example.org'], tools: [], hide: [], pictures: [ENTRY] }),
    ).toEqual({ hosts: ['builds.example.org'], tools: [], hide: [] });
    const importer = {
      id: 'example',
      title: 'Example',
      pageReader: '() => null',
      siteInfo: () => ({
        key: 'builds.example.org',
        ways: ['window'],
        offline: { hosts, tools: [], hide: [], pictures: [ENTRY] },
      }),
    } as unknown as AtlasImporter;
    expect(siteInfoOf(importer, 'https://builds.example.org/lq').offline?.pictures).toEqual([
      ENTRY,
    ]);
  });
});
