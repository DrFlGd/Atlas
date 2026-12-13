import { describe, expect, it } from 'vitest';
import type { AtlasImporter } from '@atlas/importer-api';
import { createBridge, offlineSiteFirstHeld, offlineSiteHolds } from '../desktop';
import {
  fetchOfflinePictures,
  keepOffline,
  noteOfflinePictures,
  offlineAskOf,
  offlinePictureAddresses,
  retryOfflinePictures,
  toolsDue,
} from './offlineSite';

/** An importer of a made-up site whose rules file asks for an offline copy. */
function importer(offline: unknown): AtlasImporter {
  return {
    id: 'example-builds',
    title: 'Example Builds',
    pageReader: '() => null',
    siteInfo: () => ({ key: 'builds.example.org', ways: ['window'], offline }),
  } as unknown as AtlasImporter;
}

const OFFLINE = {
  hosts: ['builds.example.org', 'data.example.org'],
  tools: ['https://builds.example.org/lq/planner'],
  hide: ['#adblock-notice'],
};

describe('an offline copy of a site', () => {
  it('has the window keep the hosts and selectors its site gives', () => {
    expect(offlineAskOf(importer(OFFLINE), 'https://builds.example.org/lq')).toEqual({
      hosts: ['builds.example.org', 'data.example.org'],
      hide: ['#adblock-notice'],
    });
    expect(offlineAskOf(importer(undefined), 'https://builds.example.org/lq')).toBeUndefined();
  });

  it('opens the tool pages once per game a go', () => {
    const site = importer(OFFLINE);
    expect(toolsDue(1, 'lq', site, 'https://builds.example.org/lq')).toEqual([
      'https://builds.example.org/lq/planner',
    ]);
    expect(toolsDue(1, 'lq', site, 'https://builds.example.org/lq/guides/a')).toEqual([]);
    expect(toolsDue(1, 'other', site, 'https://builds.example.org/lq')).toHaveLength(1);
    expect(toolsDue(2, 'lq', site, 'https://builds.example.org/lq')).toHaveLength(1);
    expect(toolsDue(3, 'lq', importer(undefined), 'https://builds.example.org/lq')).toEqual([]);
  });

  it('asks the shell to open the window, keep a copy, say what it holds and show it in the reader', async () => {
    const calls: [string, unknown][] = [];
    const bridge = createBridge((command, args) => {
      calls.push([command, args]);
      return Promise.resolve(
        command === 'offline_site_facts'
          ? { supported: true, kept: true, holds: true }
          : command === 'offline_site_held'
            ? { supported: true, kept: true, url: 'https://builds.example.org/lq/notes' }
            : null,
      );
    });
    await bridge.importWindow.open(
      'https://builds.example.org/lq',
      '() => null',
      { id: 'example-builds', offline: { hosts: ['builds.example.org'], hide: [] } },
      'map',
      undefined,
      true,
    );
    await keepOffline(bridge, 'lq', 2);
    expect(await offlineSiteHolds('lq', 'https://builds.example.org/lq', bridge)).toBe(true);
    expect(
      await offlineSiteFirstHeld(
        'lq',
        ['https://builds.example.org/lq/gone', 'https://builds.example.org/lq/notes'],
        bridge,
      ),
    ).toEqual({ url: 'https://builds.example.org/lq/notes' });
    const place = { x: 240, y: 56, width: 800, height: 600, scale: 1.5, shown: true };
    await bridge.offlineSite.open('lq', 'https://builds.example.org/lq', place);
    await bridge.offlineSite.place({ ...place, shown: false });
    await bridge.offlineSite.close();
    expect(calls).toEqual([
      [
        'import_open',
        {
          url: 'https://builds.example.org/lq',
          reader: '() => null',
          importerId: 'example-builds',
          offline: { hosts: ['builds.example.org'], hide: [] },
          keep: true,
        },
      ],
      ['import_keep_offline', { packId: 'lq', slot: 2 }],
      ['offline_site_facts', { packId: 'lq', url: 'https://builds.example.org/lq' }],
      [
        'offline_site_held',
        {
          packId: 'lq',
          urls: ['https://builds.example.org/lq/gone', 'https://builds.example.org/lq/notes'],
        },
      ],
      ['offline_site_open', { packId: 'lq', url: 'https://builds.example.org/lq', place }],
      ['offline_site_place', { place: { ...place, shown: false } }],
      ['offline_site_close', undefined],
    ]);
  });

  it('offers nothing where the shell does not open it, or cannot say', async () => {
    const unsupported = createBridge(() =>
      Promise.resolve({ supported: false, kept: true, holds: true }),
    );
    expect(await offlineSiteHolds('lq', 'https://builds.example.org/lq', unsupported)).toBe(false);
    const failing = createBridge(() => Promise.reject(new Error('no')));
    expect(await offlineSiteHolds('lq', 'https://builds.example.org/lq', failing)).toBe(false);
    expect(await offlineSiteHolds('lq', 'https://builds.example.org/lq', null)).toBe(false);
    expect(await offlineSiteFirstHeld('lq', ['https://builds.example.org/lq'], null)).toBeNull();
    // No copy kept: nothing to offer. A copy that holds none of them: offered, with no address.
    const none = createBridge(() => Promise.resolve({ supported: true, kept: false, url: null }));
    expect(await offlineSiteFirstHeld('lq', ['https://builds.example.org/lq'], none)).toBeNull();
    const held = createBridge(() => Promise.resolve({ supported: true, kept: true, url: null }));
    expect(await offlineSiteFirstHeld('lq', ['https://builds.example.org/lq'], held)).toEqual({
      url: null,
    });
    expect(await offlineSiteFirstHeld('lq', [], held)).toBeNull();
  });
});

/** Made-up pictures a planner's data file names (`offline.dataPictures`). */
const PICTURES = {
  data: ['https://data.example.org/planner/data.json'],
  ids: ['items[*][1]', 'items[*][1][*]'],
  address: 'https://data.example.org/icons/{id}.png',
};

/** A shell whose copy of game `lq` holds a page, a data file of a made-up planner and one picture. */
function copyShell(data: string) {
  const calls: [string, unknown][] = [];
  const bridge = createBridge((command, args) => {
    calls.push([command, args]);
    if (command === 'import_keep_offline') return Promise.resolve({ written: 3 });
    if (command === 'offline_site_kept') {
      return Promise.resolve([
        'https://builds.example.org/lq/planner',
        'https://data.example.org/planner/data.json?v=7',
        'https://data.example.org/icons/11.png',
      ]);
    }
    if (command === 'offline_site_data') return Promise.resolve(data);
    if (command === 'offline_pictures_start') return Promise.resolve({ total: 2 });
    return Promise.resolve(null);
  });
  return { bridge, calls };
}

const DATA = JSON.stringify({ items: { a: [0, 11], b: [0, { 0: 12, 1: 13 }], c: [1] } });

describe('the pictures the data files of an offline copy name', () => {
  it('reads the copy’s data files and asks for the pictures it does not hold', async () => {
    const { bridge, calls } = copyShell(DATA);
    expect(await offlinePictureAddresses(bridge.importWindow, 'lq', [PICTURES])).toEqual([
      'https://data.example.org/icons/12.png',
      'https://data.example.org/icons/13.png',
    ]);
    expect(calls).toEqual([
      ['offline_site_kept', { packId: 'lq' }],
      [
        'offline_site_data',
        { packId: 'lq', url: 'https://data.example.org/planner/data.json?v=7' },
      ],
    ]);
  });

  it('names none from a data file that is not JSON', async () => {
    const { bridge } = copyShell('<html>not data</html>');
    expect(await offlinePictureAddresses(bridge.importWindow, 'lq', [PICTURES])).toEqual([]);
  });

  it('fetches them once per game, after a session that kept the copy', async () => {
    const { bridge, calls } = copyShell(DATA);
    const site = importer({ ...OFFLINE, pictures: [PICTURES] });
    expect(await keepOffline(bridge, 'lq')).toBe(true);
    noteOfflinePictures(site, 'https://builds.example.org/lq', 'lq');
    noteOfflinePictures(site, 'https://builds.example.org/lq/guides/a', 'lq');
    await fetchOfflinePictures(bridge.importWindow);
    await fetchOfflinePictures(bridge.importWindow);
    const started = calls.filter(([command]) => command === 'offline_pictures_start');
    expect(started).toEqual([
      [
        'offline_pictures_start',
        {
          packId: 'lq',
          addresses: [
            'https://data.example.org/icons/12.png',
            'https://data.example.org/icons/13.png',
          ],
        },
      ],
    ]);
    // "Try again" in Downloads asks for the same pictures once more.
    await retryOfflinePictures(bridge.importWindow, 'lq');
    expect(calls.filter(([command]) => command === 'offline_pictures_start')).toHaveLength(2);
    await expect(retryOfflinePictures(bridge.importWindow, 'other')).rejects.toThrow(
      /session again/u,
    );
  });

  it('notes nothing for a site whose rules file names no pictures', async () => {
    const { bridge, calls } = copyShell(DATA);
    noteOfflinePictures(importer(OFFLINE), 'https://builds.example.org/lq', 'lq');
    await fetchOfflinePictures(bridge.importWindow);
    expect(calls).toEqual([]);
  });
});
