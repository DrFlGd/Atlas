import { describe, expect, it } from 'vitest';
import type { AtlasImporter } from '@atlas/importer-api';
import { createBridge, offlineSiteFirstHeld, offlineSiteHolds } from '../desktop';
import { keepOffline, offlineAskOf, toolsDue } from './offlineSite';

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
