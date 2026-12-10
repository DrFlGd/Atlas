import { describe, expect, it } from 'vitest';
import {
  JobQueue,
  MAX_JOB_ERRORS,
  pagesPerMinute,
  type JobControls,
  type JobEnd,
  type QueueEntry,
} from './jobQueue';

/** A queue whose jobs end when the test says, on made-up sites. */
function queue({ limit = 3, pauseMs = 0 } = {}) {
  let now = 0;
  const started: string[] = [];
  const firstPauses: Record<string, number> = {};
  const jobs = new Map<
    string,
    { end: (end: JobEnd) => void; controls: JobControls; paused: boolean; cancelled: boolean }
  >();
  let entries: readonly QueueEntry[] = [];
  let shownFree = true;
  let busy: string[] = [];
  const q = new JobQueue({
    start(id, controls) {
      started.push(id);
      firstPauses[id] = controls.firstPauseMs;
      let end: (end: JobEnd) => void = () => undefined;
      const done = new Promise<JobEnd>((resolve) => {
        end = resolve;
      });
      const job = { end, controls, paused: false, cancelled: false };
      jobs.set(id, job);
      return {
        pause: () => {
          job.paused = true;
        },
        cancel: () => {
          job.cancelled = true;
          end({ kind: 'stopped', message: 'Removed.' });
        },
        done,
      };
    },
    limit: () => limit,
    sitePauseMs: () => pauseMs,
    shownFree: () => shownFree,
    busySites: () => busy,
    now: () => now,
    onChange(next) {
      entries = next;
    },
  });
  const status = () => Object.fromEntries(entries.map((entry) => [entry.id, entry.status]));
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  return {
    q,
    started,
    firstPauses,
    jobs,
    status,
    settle,
    entries: () => entries,
    tick: (ms: number) => {
      now += ms;
    },
    setShownFree: (free: boolean) => {
      shownFree = free;
    },
    setLimit: (value: number) => {
      limit = value;
    },
    setBusy: (sites: string[]) => {
      busy = sites;
    },
  };
}

describe('JobQueue', () => {
  it('runs jobs of different sites at once, up to the limit, and one job of a site at a time', async () => {
    const t = queue({ limit: 2 });
    t.q.add('a1', 'a.example');
    t.q.add('a2', 'a.example');
    t.q.add('b1', 'b.example');
    t.q.add('c1', 'c.example');
    // a2 waits for a1 (same site); c1 waits for the limit of 2.
    expect(t.started).toEqual(['a1', 'b1']);
    expect(t.status()).toEqual({ a1: 'running', a2: 'queued', b1: 'running', c1: 'queued' });
    t.jobs.get('a1')!.end({ kind: 'done' });
    await t.settle();
    // a2 is next in the queue and its site is free now.
    expect(t.started).toEqual(['a1', 'b1', 'a2']);
    t.jobs.get('b1')!.end({ kind: 'done' });
    await t.settle();
    expect(t.started).toEqual(['a1', 'b1', 'a2', 'c1']);
    expect(t.status()).toMatchObject({ a1: 'done', b1: 'done', a2: 'running', c1: 'running' });
  });

  it('holds the site’s pause between two of its jobs', async () => {
    const t = queue({ pauseMs: 4000 });
    t.q.add('a1', 'a.example');
    t.q.add('a2', 'a.example');
    t.tick(1000);
    t.jobs.get('a1')!.end({ kind: 'done' });
    await t.settle();
    expect(t.firstPauses).toEqual({ a1: 0, a2: 4000 });
  });

  it('a job waiting for the person does not hold up other sites’ jobs', () => {
    const t = queue({ limit: 1 });
    t.q.add('w', 'window.example');
    t.q.add('b', 'b.example');
    t.q.add('w2', 'window.example');
    expect(t.started).toEqual(['w']);
    t.jobs.get('w')!.controls.report({ needsYou: true });
    expect(t.status()).toEqual({ w: 'needs-you', b: 'running', w2: 'queued' });
    // Its own site still waits for it.
    expect(t.started).toEqual(['w', 'b']);
    // Answered: it runs again, and counts again.
    t.jobs.get('w')!.controls.report({ needsYou: false });
    expect(t.status().w).toBe('running');
  });

  it('pauses after the pages being read, keeps the job, and resumes it in its place', async () => {
    const t = queue({ limit: 1 });
    t.q.add('a', 'a.example');
    t.q.add('b', 'b.example');
    t.q.pause('a');
    expect(t.jobs.get('a')!.paused).toBe(true);
    expect(t.status().a).toBe('pausing');
    // Pausing still counts: b waits.
    expect(t.started).toEqual(['a']);
    t.jobs.get('a')!.end({ kind: 'stopped', message: 'You stopped it.' });
    await t.settle();
    expect(t.status()).toEqual({ a: 'paused', b: 'running' });
    t.q.resume('a');
    expect(t.status().a).toBe('queued');
    t.jobs.get('b')!.end({ kind: 'done' });
    await t.settle();
    expect(t.status().a).toBe('running');
    expect(t.started).toEqual(['a', 'b', 'a']);
  });

  it('holds a queued job paused, and skips it', () => {
    const t = queue({ limit: 1 });
    t.q.add('a', 'a.example');
    t.q.add('b', 'b.example');
    t.q.add('c', 'c.example');
    t.q.pause('b');
    t.jobs.get('a')!.end({ kind: 'done' });
    return t.settle().then(() => {
      expect(t.status()).toEqual({ a: 'done', b: 'paused', c: 'running' });
    });
  });

  it('changes the order, and starts a job now over the limit', () => {
    const t = queue({ limit: 1 });
    t.q.add('a', 'a.example');
    t.q.add('b', 'b.example');
    t.q.add('c', 'c.example');
    t.q.move('c', 0);
    expect(t.entries().map((entry) => entry.id)).toEqual(['c', 'a', 'b']);
    t.q.step('a', 1);
    expect(t.entries().map((entry) => entry.id)).toEqual(['c', 'b', 'a']);
    // a runs already (it was first when added); b starts now beside it.
    expect(t.started).toEqual(['a']);
    t.q.startNow('b');
    expect(t.started).toEqual(['a', 'b']);
    expect(t.entries()[0]!.id).toBe('b');
    expect(t.status()).toEqual({ b: 'running', c: 'queued', a: 'running' });
  });

  it('start now never runs two jobs of one site', () => {
    const t = queue({ limit: 5 });
    t.q.add('a1', 'a.example');
    t.q.add('a2', 'a.example');
    t.q.startNow('a2');
    expect(t.started).toEqual(['a1']);
    expect(t.status().a2).toBe('queued');
  });

  it('holds the other jobs of a site that refused, and only those', () => {
    const t = queue({ limit: 1 });
    t.q.add('a1', 'a.example');
    t.q.add('a2', 'a.example');
    t.q.add('b1', 'b.example');
    t.q.holdSite('a.example', 'Its site asked to slow down.');
    expect(t.status()).toEqual({ a1: 'running', a2: 'paused', b1: 'queued' });
    expect(t.entries()[1]!.message).toBe('Its site asked to slow down.');
  });

  it('removing a job running ends it at once and frees its place', async () => {
    const t = queue({ limit: 1 });
    t.q.add('a', 'a.example');
    t.q.add('b', 'b.example');
    t.q.remove('a');
    expect(t.jobs.get('a')!.cancelled).toBe(true);
    await t.settle();
    expect(t.entries().map((entry) => entry.id)).toEqual(['b']);
    expect(t.status().b).toBe('running');
  });

  it('keeps what each job reports: page, counts, answer, errors and windows', () => {
    const t = queue();
    t.q.add('a', 'a.example');
    const { controls } = t.jobs.get('a')!;
    const report = (one: Parameters<JobControls['report']>[0]) => {
      controls.report(one);
    };
    t.tick(60_000);
    report({
      diagnostics: {
        currentPage: 'https://a.example/p/3',
        pagesDone: 12,
        pagesFound: 40,
        lastStatus: 404,
        windows: 2,
      },
    });
    for (let i = 0; i < MAX_JOB_ERRORS + 2; i++) report({ error: `Error ${i}` });
    const shown = t.entries()[0]!.diagnostics;
    expect(shown).toMatchObject({
      currentPage: 'https://a.example/p/3',
      pagesDone: 12,
      pagesFound: 40,
      lastStatus: 404,
      windows: 2,
      pagesPerMinute: 12,
    });
    expect(shown.errors).toHaveLength(MAX_JOB_ERRORS);
    expect(shown.errors.at(-1)).toBe(`Error ${MAX_JOB_ERRORS + 1}`);
  });

  it('runs one job of the steps shown at a time, and only while they are free', async () => {
    const t = queue({ limit: 5 });
    t.setShownFree(false);
    t.q.add('g1', 'games.example', 'shown');
    t.q.add('p', 'pages.example');
    expect(t.started).toEqual(['p']);
    t.setShownFree(true);
    t.q.add('g2', 'other-games.example', 'shown');
    expect(t.started).toEqual(['p', 'g1']);
    t.jobs.get('g1')!.end({ kind: 'done' });
    await t.settle();
    expect(t.started).toEqual(['p', 'g1', 'g2']);
  });

  it('never starts a job of a site the session shown in Add reads, until it is done', () => {
    const t = queue({ limit: 3 });
    t.setBusy(['a.example']);
    t.q.add('a', 'a.example');
    t.q.add('b', 'b.example');
    expect(t.status()).toEqual({ a: 'queued', b: 'running' });
    t.setBusy([]);
    t.q.schedule();
    expect(t.status().a).toBe('running');
  });

  it('a job paused while it waits for the person does not count against the limit', async () => {
    const t = queue({ limit: 1 });
    t.q.add('w', 'w.example');
    t.q.add('b', 'b.example');
    t.jobs.get('w')!.controls.report({ needsYou: true });
    expect(t.status()).toEqual({ w: 'needs-you', b: 'running' });
    t.jobs.get('b')!.end({ kind: 'done' });
    await t.settle();
    t.q.add('c', 'c.example');
    expect(t.status().c).toBe('running');
    t.jobs.get('c')!.end({ kind: 'done' });
    await t.settle();
    // Paused while it waits: it stays out of the count, and the next job starts.
    t.q.pause('w');
    expect(t.status().w).toBe('pausing');
    t.q.add('d', 'd.example');
    expect(t.status().d).toBe('running');
  });

  it('starts each job once, even when the one before it fails as it starts', async () => {
    const starts: string[] = [];
    const ends = new Map<string, (end: JobEnd) => void>();
    const q = new JobQueue({
      start(id) {
        starts.push(id);
        if (id === 'bad') throw new Error('The importer is not in this app now.');
        return {
          pause: () => undefined,
          cancel: () => undefined,
          done: new Promise<JobEnd>((resolve) => ends.set(id, resolve)),
        };
      },
      limit: () => 1,
      sitePauseMs: () => 0,
      now: () => 0,
      onChange: () => undefined,
    });
    q.add('first', 'a.example');
    q.add('bad', 'b.example');
    q.add('good', 'c.example');
    expect(starts).toEqual(['first']);
    ends.get('first')!({ kind: 'done' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(starts).toEqual(['first', 'bad', 'good']);
    expect(q.get('good')?.status).toBe('running');
  });

  it('a job that throws as it starts fails, and the next starts', () => {
    const entries: QueueEntry[][] = [];
    const q = new JobQueue({
      start(id) {
        if (id === 'bad') throw new Error('The importer is not in this app now.');
        return {
          pause: () => undefined,
          cancel: () => undefined,
          done: new Promise<JobEnd>(() => undefined),
        };
      },
      limit: () => 1,
      sitePauseMs: () => 0,
      now: () => 0,
      onChange: (next) => entries.push([...next]),
    });
    q.add('bad', 'a.example');
    q.add('good', 'b.example');
    const last = entries.at(-1)!;
    expect(last.map((entry) => [entry.id, entry.status, entry.message])).toEqual([
      ['bad', 'failed', 'The importer is not in this app now.'],
      ['good', 'running', null],
    ]);
  });
});

describe('pagesPerMinute', () => {
  it('is null before a page is read, then pages over the minutes since the start', () => {
    expect(pagesPerMinute(0, 0, 60_000)).toBeNull();
    expect(pagesPerMinute(3, null, 60_000)).toBeNull();
    expect(pagesPerMinute(30, 0, 120_000)).toBe(15);
  });
});
