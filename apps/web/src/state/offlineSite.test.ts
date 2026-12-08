import { describe, expect, it } from 'vitest';
import type { AtlasImporter } from '@atlas/importer-api';
import { createBridge, offlineSiteHolds, openOfflineSite } from '../desktop';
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

  it('asks the shell to open the window, keep a copy and say what it holds', async () => {
    const calls: [string, unknown][] = [];
    const bridge = createBridge((command, args) => {
      calls.push([command, args]);
      return Promise.resolve(
        command === 'offline_site_facts' ? { supported: true, kept: true, holds: true } : null,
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
    await openOfflineSite('lq', 'https://builds.example.org/lq', bridge);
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
      ['offline_site_open', { packId: 'lq', url: 'https://builds.example.org/lq' }],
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
    await expect(openOfflineSite('lq', 'https://builds.example.org/lq', null)).rejects.toThrow(
      /desktop app/u,
    );
  });
});
