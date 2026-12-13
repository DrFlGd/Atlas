import { describe, expect, it } from 'vitest';
import type { DataPictures } from '@atlas/importer-api';
import type { SiteEntry } from './siteRules';
import { reportAskOf, reportFileName, reportPictures, reportSavedLine } from './offlineReport';

/** A made-up planner's copy: its data file, and one picture of the three it names. */
const KEPT: Record<string, string> = {
  'https://data.example.org/planner/data.json?v=3': JSON.stringify({
    items: { lantern: [0, 7], wick: [1, { 0: 8, 1: 9 }], plain: [2] },
  }),
  'https://data.example.org/planner/other.json': '{"items":{}}',
  'https://files.example.org/icons/7.png': '',
};

const bridge = {
  offlineKept: (packId: string) => Promise.resolve(packId === 'lq' ? Object.keys(KEPT) : []),
  offlineData: (_packId: string, url: string) => Promise.resolve(KEPT[url] ?? null),
};

const ENTRY: DataPictures = {
  data: ['https://data.example.org/planner/data.json'],
  ids: ['items[*][1]', 'items[*][1][*]'],
  address: 'https://files.example.org/icons/{id}.png',
};

const RULES = {
  key: 'lantern-builds/lantern-builds.atlas-site.json',
  name: 'lantern-builds.atlas-site.json',
  own: false,
  importer: 'Lantern builds',
  title: 'Lantern Builds',
  defaults: false,
  refusal: null,
  readable: true,
  types: ['Guide'],
  hosts: ['builds.example.org'],
  ways: ['window'],
  on: true,
  replacedBy: null,
  replaces: null,
  problems: [],
} as unknown as SiteEntry;

describe('a report of an offline copy', () => {
  it('is offered under the game’s id and the day', () => {
    expect(reportFileName('lq', new Date(2026, 11, 3))).toBe('lq-offline-report-2026-12-03.zip');
    expect(reportFileName('Lantern Quest: II', new Date(2026, 0, 30))).toBe(
      'lantern-quest-ii-offline-report-2026-01-30.zip',
    );
    expect(reportFileName('***', new Date(2026, 0, 1))).toBe('game-offline-report-2026-01-01.zip');
  });

  it('names every picture the copy’s data files name, held or not, read from the copy alone', async () => {
    expect(await reportPictures(bridge, 'lq', [ENTRY])).toEqual([
      {
        ...ENTRY,
        files: ['https://data.example.org/planner/data.json?v=3'],
        named: [
          'https://files.example.org/icons/7.png',
          'https://files.example.org/icons/8.png',
          'https://files.example.org/icons/9.png',
        ],
      },
    ]);
    expect(await reportPictures(bridge, 'other', [ENTRY])).toEqual([
      { ...ENTRY, files: [], named: [] },
    ]);
    expect(await reportPictures(bridge, 'lq', [])).toEqual([]);
    expect(await reportPictures({}, 'lq', [ENTRY])).toEqual([]);
  });

  it('gives the shell the apps, the site and the rules file in use, and which', () => {
    const ask = reportAskOf({
      title: 'Lantern Quest',
      url: 'https://www.builds.example.org/lq',
      app: { name: 'Atlas Importer', version: '0.44.0' },
      importer: { id: 'lantern-builds', title: 'Lantern builds', version: '1.0.0' },
      tools: ['https://builds.example.org/lq/planner'],
      rules: { entry: RULES, text: '{"format":"atlas-site-rules"}' },
      dataPictures: [],
    });
    expect(ask).toEqual({
      title: 'Lantern Quest',
      address: 'https://www.builds.example.org/lq',
      apps: [
        { name: 'Atlas Importer', version: '0.44.0' },
        { name: 'Lantern builds', id: 'lantern-builds', version: '1.0.0' },
      ],
      site: { name: 'Lantern Builds', host: 'builds.example.org' },
      rules: {
        name: 'lantern-builds.atlas-site.json',
        own: false,
        comesWith: 'Lantern builds',
        text: '{"format":"atlas-site-rules"}',
      },
      tools: ['https://builds.example.org/lq/planner'],
      dataPictures: [],
    });
    const own = reportAskOf({
      title: 'Lantern Quest',
      url: '',
      app: null,
      importer: null,
      tools: [],
      rules: { entry: { ...RULES, own: true }, text: '{}' },
      dataPictures: [],
    });
    expect(own.rules?.comesWith).toBeNull();
    expect(own.site).toBeNull();
    expect(own.apps).toEqual([]);
  });

  it('says what was saved', () => {
    expect(
      reportSavedLine({
        name: 'lq-offline-report-2026-12-13.zip',
        files: 12,
        leftOut: 340,
        bytes: 1,
      }),
    ).toBe(
      'Saved the report lq-offline-report-2026-12-13.zip: 12 files of the copy; 340 other answers, such as pictures and scripts, counted in report.json but not included. Send it to whoever writes the site’s rules file.',
    );
    expect(reportSavedLine({ name: 'r.zip', files: 1, leftOut: 0, bytes: 1 })).toBe(
      'Saved the report r.zip: 1 file of the copy. Send it to whoever writes the site’s rules file.',
    );
  });
});
