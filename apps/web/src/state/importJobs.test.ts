import { beforeAll, describe, expect, it } from 'vitest';
import type { JobEntry } from '../desktop';
import { endRun, newRun, updatePage } from './importRun';
import {
  PICTURES_POLL_MS,
  afterRestart,
  changeJob,
  downloadsQuiet,
  gamesProgress,
  jobName,
  jobText,
  keptJobs,
  loadJobs,
  pagesProgress,
  removeJob,
  renameJob,
  runDiagnostics,
  saveJob,
  siteOfJob,
  useImportJobs,
  type ImportJob,
  type JobWhat,
} from './importJobs';
import { openProgressStore, progressStore, SETTINGS } from './services';

const SITE = 'https://maps.example.com';

const pages: JobWhat = {
  kind: 'pages',
  site: 'Demo map site',
  pages: [
    { url: `${SITE}/a/east`, title: 'East', importerId: 'demo' },
    { url: `${SITE}/a/west`, title: 'West', importerId: 'demo' },
  ],
};

const games: JobWhat = {
  kind: 'games',
  importerId: 'demo',
  importerTitle: 'Demo',
  site: 'Demo map site',
  catalogue: `${SITE}/games`,
  system: 'Tern 16',
  games: [
    { id: 'emberfall', name: 'Emberfall', address: `${SITE}/emberfall`, direct: false, maps: 3 },
    { id: 'frostvale', name: 'Frostvale', address: `${SITE}/frostvale/one`, direct: true },
  ],
};

describe('jobs', () => {
  beforeAll(async () => {
    // No IndexedDB here: the store kept in memory, as in a browser that allows none.
    await openProgressStore();
  });

  it('says what a job reads, and names it', () => {
    expect(jobText(pages)).toBe('Reads 2 pages on Demo map site.');
    expect(jobName(pages)).toBe('Demo map site: 2 pages');
    expect(jobText(games)).toBe(
      'Adds 2 games from Demo map site, one at a time: each game page, then its maps not in your maps folder yet. The list gives 3 maps for 1 game. Files them under Tern 16.',
    );
    expect(jobName(games)).toBe('Demo map site: 2 games');
  });

  it('keeps jobs on this device: saved, renamed, changed and removed', async () => {
    await loadJobs();
    const job = await saveJob(pages);
    expect(job?.name).toBe('Demo map site: 2 pages');
    renameJob(job!.id, '  Weekly maps  ');
    changeJob(job!.id, { ...pages, pages: pages.pages.slice(0, 1) });
    // Nothing to read: not changed.
    changeJob(job!.id, { ...pages, pages: [] });
    const kept = keptJobs(await progressStore().getSetting(SETTINGS.importJobs));
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ name: 'Weekly maps', what: { pages: [{ title: 'East' }] } });
    removeJob(job!.id);
    expect(useImportJobs.getState().jobs).toEqual([]);
    expect(await saveJob({ ...pages, pages: [] })).toBeNull();
  });

  it('reads only jobs it can use', () => {
    const good = {
      id: 'job-1',
      name: 'A',
      createdAt: '2026-11-21T00:00:00.000Z',
      updatedAt: '2026-11-21T00:00:00.000Z',
      what: games,
    };
    expect(keptJobs([good, { ...good, what: { kind: 'other', site: 'x' } }, 'nonsense'])).toEqual([
      good,
    ]);
    expect(keptJobs(null)).toEqual([]);
  });

  it('keeps a job’s own choices and the pages it left, and drops what is not one', () => {
    const job = {
      id: 'job-2',
      name: 'B',
      createdAt: '2026-11-21T00:00:00.000Z',
      updatedAt: '2026-11-21T00:00:00.000Z',
      what: pages,
      follow: 'all',
      autoPack: true,
      left: [`${SITE}/a/west`],
    };
    expect(keptJobs([job])).toEqual([job]);
    expect(keptJobs([{ ...job, follow: 'far', autoPack: 'yes', left: [3] }])).toEqual([
      { id: 'job-2', name: 'B', createdAt: job.createdAt, updatedAt: job.updatedAt, what: pages },
    ]);
  });

  it('keeps where a job was in the queue, how far it got, and what failed', () => {
    const job = {
      id: 'job-3',
      name: 'C',
      createdAt: '2026-11-21T00:00:00.000Z',
      updatedAt: '2026-11-21T00:00:00.000Z',
      what: pages,
      going: 2,
      progress: { done: 5, found: 12 },
      failed: [{ item: `${SITE}/a/east`, message: 'The site answered 500.' }],
    };
    expect(keptJobs([job])).toEqual([job]);
    expect(
      keptJobs([
        { ...job, going: -1, interrupted: 1.5, progress: { done: 'x' }, failed: [{ item: 3 }] },
      ]),
    ).toEqual([
      { id: 'job-3', name: 'C', createdAt: job.createdAt, updatedAt: job.updatedAt, what: pages },
    ]);
  });

  it('marks the jobs that were in the queue when Atlas closed as interrupted, at their place', () => {
    const base: ImportJob = {
      id: 'job-a',
      name: 'A',
      createdAt: '2026-11-21T00:00:00.000Z',
      updatedAt: '2026-11-21T00:00:00.000Z',
      what: pages,
    };
    const idle = { ...base };
    const going = { ...base, id: 'job-b', going: 1, left: [`${SITE}/a/west`] };
    const once = { ...base, id: 'job-c', once: true, going: 0 };
    const after = afterRestart([idle, going, once]);
    // Unchanged: the same job.
    expect(after[0]).toBe(idle);
    expect(after[1]).toEqual({ ...base, id: 'job-b', interrupted: 1, left: [`${SITE}/a/west`] });
    // One read now from Add is a job as any other after a restart.
    expect(after[2]).toEqual({ ...base, id: 'job-c', interrupted: 0 });
  });

  it('knows a job’s site: the host of its first page or of its list, without www.', () => {
    expect(siteOfJob(pages)).toBe('maps.example.com');
    expect(siteOfJob({ ...games, catalogue: 'https://www.games.example.org/list' })).toBe(
      'games.example.org',
    );
  });
});

describe('what a running job shows', () => {
  it('counts the pages read and found, and the page open now', () => {
    let run = newRun([`${SITE}/a`, `${SITE}/b`, `${SITE}/c`]);
    run = updatePage(run, 0, {
      kind: 'added',
      game: 'G',
      map: 'A',
      packId: 'g',
      refreshed: false,
    });
    run = updatePage(run, 1, { kind: 'failed', message: 'No.', cause: 'other' });
    run = updatePage(run, 2, {
      kind: 'open',
      startedAt: 0,
      now: 0,
      waitSeconds: 30,
      loading: false,
      attention: true,
    });
    expect(runDiagnostics(run)).toEqual({
      currentPage: `${SITE}/c`,
      pagesDone: 2,
      pagesFound: 3,
      needsYou: true,
      openPages: [{ url: `${SITE}/c`, since: 0, waiting: true, why: null }],
      step: null,
    });
    expect(runDiagnostics(endRun(run, null)).needsYou).toBe(false);
  });

  it('keeps the pages left (those open too while it reads) and those failed, after older ones', () => {
    let run = newRun([`${SITE}/a`, `${SITE}/b`, `${SITE}/c`, `${SITE}/d`]);
    run = updatePage(run, 0, {
      kind: 'added',
      game: 'G',
      map: 'A',
      packId: 'g',
      refreshed: false,
    });
    run = updatePage(run, 1, { kind: 'failed', message: 'No.', cause: 'other' });
    run = updatePage(run, 2, {
      kind: 'open',
      startedAt: 0,
      now: 0,
      waitSeconds: 30,
      loading: false,
      attention: false,
    });
    const before = [
      { item: `${SITE}/old`, message: 'Gone.' },
      // Read again in this session: what it says now counts.
      { item: `${SITE}/a`, message: 'Was busy.' },
    ];
    expect(pagesProgress(run, before, false)).toEqual({
      left: [`${SITE}/c`, `${SITE}/d`],
      progress: { done: 2, found: 4 },
      failed: [
        { item: `${SITE}/old`, message: 'Gone.' },
        { item: `${SITE}/b`, message: 'No.' },
      ],
    });
    // Over: a page cancelled is not one that failed, and only those never started are left.
    run = updatePage(run, 2, { kind: 'failed', message: 'Stopped.', cause: 'cancelled' });
    expect(pagesProgress(endRun(run, 'stop'), [], true)).toMatchObject({
      left: [`${SITE}/d`],
      failed: [{ item: `${SITE}/b`, message: 'No.' }],
    });
  });

  it('keeps the games left and those that failed, by their ids', () => {
    const what = games;
    expect(
      gamesProgress(
        {
          games: what.games,
          results: { emberfall: { kind: 'failed', message: 'Its game page did not open.' } },
        },
        [{ item: 'ashgrove', message: 'No maps.' }],
      ),
    ).toEqual({
      left: ['frostvale'],
      progress: { done: 1, found: 2 },
      failed: [
        { item: 'ashgrove', message: 'No maps.' },
        { item: 'emberfall', message: 'Its game page did not open.' },
      ],
    });
  });

  it('says how far a wiki’s kept pages are written again for a new version of its reader', () => {
    let run = newRun([`${SITE}/a`]);
    run = updatePage(run, 0, {
      kind: 'converting',
      of: 'pages',
      rewriting: { done: 120, total: 2400 },
    });
    expect(runDiagnostics(run).step).toBe(
      'Writing the wiki’s kept pages again for this version of its reader: 120 of 2,400.',
    );
  });
});

describe('downloadsQuiet', () => {
  const entry = (packId: string, state: string): JobEntry =>
    ({ key: packId, packId, kind: 'images', job: { state } }) as unknown as JobEntry;

  it('waits until no download of the games goes on, two looks in a row', async () => {
    const looks: JobEntry[][] = [
      [entry('g', 'running')],
      [entry('g', 'queued'), entry('other', 'running')],
      [entry('g', 'done')],
      [entry('other', 'running')],
    ];
    const waits: number[] = [];
    let asked = 0;
    const quiet = await downloadsQuiet(
      ['g'],
      () => Promise.resolve(looks[Math.min(asked++, looks.length - 1)]!),
      (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    );
    expect(quiet).toBe(true);
    expect(asked).toBe(4);
    expect(waits).toEqual(Array(4).fill(PICTURES_POLL_MS));
  });
});
