import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { AtlasImporter } from '@atlas/importer-api';
import type * as Importing from './importing';

/**
 * Several jobs at once (item 14): each address a job, a game's address a
 * job adding its maps, with why an address cannot be one. Made-up sites and
 * importers; nothing is read.
 */

const MAPS = 'https://maps.example.com';
const WIKI = 'https://wiki.example.org';
const BROWSED = 'https://browsed.example.net';

const importers = [
  {
    id: 'maps',
    title: 'Example maps',
    matches: (url: string) => url.startsWith(`${MAPS}/`) && url.split('/').length > 4,
    games: {
      matches: (url: string) =>
        url.startsWith(`${MAPS}/`) && url.split('/').length === 4 && !url.endsWith('/games'),
    },
    catalogue: {
      address: `${MAPS}/games`,
      matches: (url: string) => url === `${MAPS}/games`,
      pageReader: '() => null',
      convert: () => ({ games: [] }),
    },
    refuses: (url: string) =>
      url.includes('/private') ? 'That part of the site is not read.' : null,
  },
  {
    id: 'wiki',
    title: 'Example wikis',
    matches: (url: string) => url.startsWith(`${WIKI}/`) || url.startsWith(`${BROWSED}/`),
  },
] as unknown as AtlasImporter[];

vi.mock('./importing', async (original) => ({
  ...(await original<typeof Importing>()),
  loadImporters: () => Promise.resolve(importers),
  needsPerson: (_importer: AtlasImporter, url: string) =>
    Promise.resolve(
      url.startsWith(BROWSED)
        ? 'You chose to read its site only as you browse it, so this app never opens its pages by itself.'
        : null,
    ),
}));

const { addBulkJobs, bulkFromText, useImportJobs } = await import('./importJobs');
const { openProgressStore } = await import('./services');

describe('jobs from a list of addresses', () => {
  beforeAll(async () => {
    await openProgressStore();
  });

  it('offers each address once as a job, and says why one cannot be', async () => {
    const found = await bulkFromText(
      [
        `${WIKI}/wiki/Main_Page`,
        `${MAPS}/emberfall/world`,
        `${MAPS}/frostvale`,
        `${MAPS}/games`,
        `${MAPS}/private/x/y`,
        `${BROWSED}/wiki/Start`,
        'https://unknown.example.com/x',
        `${WIKI}/wiki/Main_Page`,
      ].join('\n'),
    );
    expect(found.map((one) => [one.url, one.kind, one.site, one.problem !== null])).toEqual([
      [`${WIKI}/wiki/Main_Page`, 'pages', 'wiki.example.org', false],
      [`${MAPS}/emberfall/world`, 'pages', 'maps.example.com', false],
      [`${MAPS}/frostvale`, 'games', 'maps.example.com', false],
      [`${MAPS}/games`, null, 'maps.example.com', true],
      [`${MAPS}/private/x/y`, null, 'maps.example.com', true],
      [`${BROWSED}/wiki/Start`, null, 'browsed.example.net', true],
      ['https://unknown.example.com/x', null, 'unknown.example.com', true],
    ]);
    expect(found[3]!.problem).toContain('list of games');
    expect(found[4]!.problem).toBe('That part of the site is not read.');
  });

  it('makes a job of each address ticked, named by its site and title', async () => {
    const found = await bulkFromText(`${WIKI}/wiki/Main_Page\n${MAPS}/frostvale`);
    const made = await addBulkJobs(found, { follow: 'all', autoPack: true, start: false });
    expect(made).toBe(2);
    const jobs = useImportJobs.getState().jobs;
    expect(jobs.map((job) => [job.name, job.what.kind, job.follow, job.autoPack])).toEqual([
      ['wiki.example.org: Main Page', 'pages', 'all', true],
      ['maps.example.com: Frostvale', 'games', undefined, true],
    ]);
    const games = jobs[1]!.what;
    expect(
      games.kind === 'games' &&
        games.games.map((game) => [game.name, game.address, game.direct, game.id.length > 0]),
    ).toEqual([['Frostvale', `${MAPS}/frostvale`, false, true]]);
  });
});
