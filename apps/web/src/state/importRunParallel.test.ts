import { describe, expect, it, vi } from 'vitest';
import { ImportRun, type PageOutcome } from './importRun';

/**
 * Reading several pages of a site at once, as its rules file allows
 * (`reading.concurrency`): each worker has a window of its own, and the
 * pages found by links during the session are shared out among them.
 */

const page = (n: number) => `https://wiki.example.org/wiki/Page_${n}`;
const added = (n: number): PageOutcome => ({
  kind: 'added',
  game: 'Example',
  map: `Page ${n}`,
  packId: 'example',
  refreshed: false,
});

/** A made-up session: each page takes `ms`, and `found` says which pages a page links to. */
function session(
  start: number[],
  count: number,
  options: { ms?: number; found?: Record<number, number[]>; pauseMs?: number } = {},
) {
  const { ms = 100, found = {}, pauseMs = 0 } = options;
  let open = 0;
  let most = 0;
  const workers = new Set<number>();
  const starts: [number, number, number][] = [];
  const wait = (time: number) => new Promise<void>((resolve) => setTimeout(resolve, time));
  const run: ImportRun = new ImportRun(
    start.map(page),
    0,
    {
      async importPage(index, url, _update, worker) {
        open++;
        most = Math.max(most, open);
        workers.add(worker ?? 0);
        starts.push([index, worker ?? 0, Date.now()]);
        await wait(ms);
        const n = Number(url.split('_').pop());
        const links = found[n] ?? [];
        run.add(links.map((link) => ({ url: page(link), foundOn: url })));
        open--;
        return added(n);
      },
      sleep: wait,
      onChange: () => undefined,
    },
    pauseMs,
    0,
    () => ({ key: 'wiki.example.org', count }),
  );
  return { run, most: () => most, workers, starts };
}

describe('ImportRun with several pages at once', () => {
  it('shares the pages found by links among the workers (a session started from one page)', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(0);
      const { run, most, workers } = session([1], 3, { found: { 1: [2, 3, 4, 5, 6, 7] } });
      const final = run.run();
      await vi.runAllTimersAsync();
      const done = await final;
      expect(done.status).toBe('finished');
      expect(done.pages.map((one) => one.state.kind)).toEqual(Array(7).fill('added'));
      // Before the fix, the one worker that read the first page read all the others alone.
      expect(most()).toBe(3);
      expect([...workers].sort()).toEqual([1, 2, 3]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps every worker busy when the pages ticked run out before the links come in', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(0);
      // Two pages ticked, three at once: the third worker waits for the links of the first two.
      const { run, most } = session([1, 2], 3, { found: { 1: [3, 4, 5], 2: [6, 7, 8] } });
      const final = run.run();
      await vi.runAllTimersAsync();
      const done = await final;
      expect(done.pages).toHaveLength(8);
      expect(most()).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never reads more pages at once than the rules file allows, and pauses each worker', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(0);
      const { run, most, starts } = session([1, 2, 3, 4, 5], 2, { ms: 100, pauseMs: 50 });
      const final = run.run();
      await vi.runAllTimersAsync();
      await final;
      expect(most()).toBe(2);
      // Each worker waits the pause after its own page before its next one.
      const byWorker = new Map<number, number[]>();
      for (const [, worker, at] of starts)
        byWorker.set(worker, [...(byWorker.get(worker) ?? []), at]);
      for (const times of byWorker.values()) {
        for (let i = 1; i < times.length; i++)
          expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(150);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('marks pages not reached when Stop is pressed as not started', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(0);
      const { run } = session([1, 2, 3, 4, 5, 6], 2, { ms: 100 });
      const final = run.run();
      await vi.advanceTimersByTimeAsync(50);
      run.stop();
      await vi.runAllTimersAsync();
      const done = await final;
      expect(done.stopReason).toBe('stop');
      expect(done.pages.map((one) => one.state.kind)).toEqual([
        'added',
        'added',
        'not-started',
        'not-started',
        'not-started',
        'not-started',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
