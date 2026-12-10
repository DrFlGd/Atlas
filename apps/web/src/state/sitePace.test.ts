import { describe, expect, it } from 'vitest';
import type { AtlasImporter } from '@atlas/importer-api';
import { sessionLimitsOf, sitePaceOf, sitePauseMs, siteWaitsOf } from './importing';
import { RUN_PAUSE_MS } from './importRun';
import { applySitesTo, rulesPaceFor, rulesWaitsFor } from './siteRules';

/**
 * The pace of a site (issue 174: the pause and the pages at once are the
 * rules file's, with no floor in code), also for a map site whose importer
 * has no rules files of its own.
 */

/** A site file an importer comes with, naming the map site's host. */
const MAP_SITE_FILE = {
  format: 'atlas-site-rules',
  version: 1,
  site: { id: 'reed-maps', name: 'Reed Maps', hosts: ['maps.reed.example'] },
  parts: [
    {
      type: 'wiki',
      reader: 'lantern-pages',
      start: '/',
      reading: {
        ways: ['fetch'],
        pauseMs: 250,
        concurrency: 3,
        waitSeconds: 120,
        stopAfterNoData: 4,
      },
    },
  ],
};

/** An importer that reads sites by rules files, and comes with the one above. */
const rulesImporter = {
  id: 'reeds',
  title: 'Reeds',
  sites: {
    readers: ['lantern-pages'],
    files: [{ name: 'reed-maps.atlas-site.json', rules: MAP_SITE_FILE }],
    check: () => [],
    apply: (files: readonly unknown[]) => files.map(() => []),
  },
} as unknown as AtlasImporter;

/** A map site's importer: no rules files, and it says nothing of its pace. */
const mapImporter = {
  id: 'reed-maps',
  title: 'Reed Maps',
  fetch: { addresses: () => [] },
} as unknown as AtlasImporter;

describe('the pace of a site', () => {
  it('is the rules file’s for a map site’s importer, once a file in force names its host', async () => {
    const url = 'https://maps.reed.example/valley/maps/east';
    expect(rulesPaceFor(url)).toBeNull();
    expect(sitePaceOf(mapImporter, url)).toEqual({
      pauseMs: null,
      concurrency: null,
      fromRulesFile: null,
    });
    expect(sitePauseMs(mapImporter, url)).toBe(RUN_PAUSE_MS);

    await applySitesTo(rulesImporter);
    expect(rulesPaceFor(url)).toEqual({
      file: 'reed-maps.atlas-site.json',
      pauseMs: 250,
      concurrency: 3,
    });
    // As written: below the app's own pause, and several pages at once.
    expect(sitePaceOf(mapImporter, url)).toEqual({
      pauseMs: 250,
      concurrency: 3,
      fromRulesFile: 'reed-maps.atlas-site.json',
    });
    expect(sitePauseMs(mapImporter, url)).toBe(250);
    // A host under it counts; another host does not.
    expect(sitePauseMs(mapImporter, 'https://www.maps.reed.example/a')).toBe(250);
    expect(sitePauseMs(mapImporter, 'https://other.example/a')).toBe(RUN_PAUSE_MS);
  });

  it('is what an importer with rules files says, and nothing else', () => {
    const own = {
      ...mapImporter,
      siteInfo: () => ({ key: 'maps.reed.example', ways: ['fetch'], pauseMs: 0 }),
    } as unknown as AtlasImporter;
    expect(sitePaceOf(own, 'https://maps.reed.example/a')).toEqual({
      pauseMs: 0,
      concurrency: null,
      fromRulesFile: null,
    });
    // An importer with rules files of its own that sets no pace: the app's own pace.
    expect(sitePauseMs(rulesImporter, 'https://maps.reed.example/a')).toBe(RUN_PAUSE_MS);
  });
});

describe('the waits and the stop of a site', () => {
  it('are the rules file’s for a map site’s importer, and what an importer with files says', async () => {
    const url = 'https://maps.reed.example/valley/maps/east';
    await applySitesTo(rulesImporter);
    expect(rulesWaitsFor(url)).toEqual({
      file: 'reed-maps.atlas-site.json',
      waitSeconds: 120,
      stopAfterNoData: 4,
    });
    expect(siteWaitsOf(mapImporter, url)).toEqual({
      waitSeconds: 120,
      stopAfterNoData: 4,
      windowPauseMs: null,
    });
    expect(rulesWaitsFor('https://other.example/a')).toBeNull();
    const own = {
      ...mapImporter,
      siteInfo: () => ({ key: 'maps.reed.example', ways: ['fetch'], windowPauseMs: 400 }),
    } as unknown as AtlasImporter;
    // Its own word first; what it leaves out from a file in force.
    expect(siteWaitsOf(own, url)).toEqual({
      waitSeconds: 120,
      stopAfterNoData: 4,
      windowPauseMs: 400,
    });
    expect(siteWaitsOf(rulesImporter, url)).toEqual({
      waitSeconds: null,
      stopAfterNoData: null,
      windowPauseMs: null,
    });
  });
});

describe('the limits of a session', () => {
  it('are what the importer says of the site, and nothing where it says none', () => {
    const url = 'https://maps.reed.example/a';
    expect(sessionLimitsOf(mapImporter, url)).toEqual({});
    const own = {
      ...mapImporter,
      siteInfo: () => ({
        key: 'maps.reed.example',
        ways: ['fetch'],
        linksAway: 1,
        pagesPerSession: 200,
        linksPerPage: 50,
      }),
    } as unknown as AtlasImporter;
    expect(sessionLimitsOf(own, url)).toEqual({
      linksAway: 1,
      pagesPerSession: 200,
      linksPerPage: 50,
    });
  });
});
