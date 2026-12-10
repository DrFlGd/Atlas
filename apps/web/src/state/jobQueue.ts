/**
 * The queue of jobs in Downloads (items 13 and 5 of the list): which job
 * runs when. Nothing here reads a page or knows what a job reads; the app
 * gives it a way to run one job (`JobQueueDeps.run`), and it is tested on
 * its own (`jobQueue.test.ts`).
 *
 * The rules:
 *
 * - Jobs on different sites run at the same time, at most
 *   {@link JobQueueDeps.limit} of them (Settings, default 3). Jobs on the
 *   same site run one after another, in the order of the queue, with the
 *   site's own pause between them; how many pages of the site one job reads
 *   at once is its rules file's business (`reading.concurrency`).
 * - A job whose page waits for the person in its window shows as "Needs
 *   you" and does not count towards the limit, so it never holds up the
 *   jobs of other sites; nor does one paused while it waits.
 * - A site read by a session outside the queue (one shown in Add,
 *   `JobQueueDeps.busySites`) is busy: none of its jobs starts beside it,
 *   so a site is never read by two sessions at once.
 * - A job that only one at a time can run (`lane: 'shown'`, the games of
 *   a site's list, which use the steps shown in Add) waits until no other
 *   such job runs and `JobQueueDeps.shownFree` says the steps are free.
 * - Pause: a job running stops after the pages it is reading and keeps
 *   what is left for Resume; a job waiting is held where it is. Resume puts
 *   it back in the queue. Start now moves a job to the front and starts it
 *   even over the limit (never beside a job of the same site). Remove takes
 *   a job out, ending it at once if it runs. The order can be changed.
 */

/** Where a job is. */
export type JobStatus =
  /** Waiting its turn. */
  | 'queued'
  /** Reading pages. */
  | 'running'
  /** Reading, but a page waits for the person in its window. */
  | 'needs-you'
  /** Being paused: it stops after the pages it is reading. */
  | 'pausing'
  /** Paused, with what is left kept for Resume. */
  | 'paused'
  /** Every page read. */
  | 'done'
  /** It stopped before the end: a refusal, a closed window, … (`message` says). */
  | 'stopped'
  /** It could not start or run. */
  | 'failed';

/** What one job shows while it runs, and after. */
export interface JobDiagnostics {
  /** The address of a page being read now. */
  currentPage: string | null;
  /** What it does besides reading pages, in a sentence (waiting for pictures, making its pack file). */
  step: string | null;
  /** Pages read (added or not). */
  pagesDone: number;
  /** Pages the job knows of: those it was given and those found by links. */
  pagesFound: number;
  /** Pages read a minute since the job started, once a page is read. */
  pagesPerMinute: number | null;
  /** The status of the last answer a site gave the job (200, 404, 429, …), when it fetches. */
  lastStatus: number | null;
  /** The last few things that went wrong, newest last. */
  errors: string[];
  /** Windows of this app the job has open now. */
  windows: number;
  /** When it started (ms), for pages a minute. */
  startedAt: number | null;
  /** The pages open now, one for each reader or window, with when each was opened (ms). */
  openPages: OpenPage[];
  /** How many answers of each code the sites gave the job, by code (`200`, `404`, …). */
  answers: Record<string, number>;
}

/** A page a job has open now. */
export interface OpenPage {
  url: string;
  /** When it was opened (ms). */
  since: number;
  /** It waits for the person in its window. */
  waiting: boolean;
  /** Why it waits, as the page's reader or the window said ("Why it waits: …."), once it says. */
  why?: string | null;
}

/** The most errors a job keeps for the person to see. */
export const MAX_JOB_ERRORS = 5;

export const emptyDiagnostics = (): JobDiagnostics => ({
  currentPage: null,
  step: null,
  pagesDone: 0,
  pagesFound: 0,
  pagesPerMinute: null,
  lastStatus: null,
  errors: [],
  windows: 0,
  startedAt: null,
  openPages: [],
  answers: {},
});

export interface QueueEntry {
  id: string;
  /** The site it reads (its host): one job of a site runs at a time. */
  site: string;
  /** `shown`: it runs through the steps shown in Add, alone. */
  lane: 'own' | 'shown';
  status: JobStatus;
  /** Start now was pressed: it starts over the limit. */
  now: boolean;
  /** Why it stopped or failed, or what it did, in a sentence. */
  message: string | null;
  diagnostics: JobDiagnostics;
}

/** What a running job tells the queue as it goes. */
export interface JobReport {
  diagnostics?: Partial<JobDiagnostics>;
  /** An error to add to its list. */
  error?: string;
  /** A page of it waits for the person (true), or no longer does (false). */
  needsYou?: boolean;
}

/** How a job's run ended. */
export interface JobEnd {
  /** `done`: all read; `stopped`: before the end; `paused`: after Pause; `failed`: could not run. */
  kind: 'done' | 'stopped' | 'paused' | 'failed';
  message?: string;
}

/** What the queue hands a job it starts. */
export interface JobControls {
  /** The pause still owed to the site after its last job, before the first page (ms). */
  firstPauseMs: number;
  report(report: JobReport): void;
}

/** A job running: how the queue asks it to stop. */
export interface RunningJob {
  /** Stop after the pages being read (Pause). */
  pause(): void;
  /** End at once (Remove). */
  cancel(): void;
  /** How it ends. */
  done: Promise<JobEnd>;
}

export interface JobQueueDeps {
  /** Starts one job. */
  start(id: string, controls: JobControls): RunningJob;
  /** The most jobs running at once across sites. */
  limit(): number;
  /** The site's pause between pages, in ms: held between two of its jobs too. */
  sitePauseMs(site: string): number;
  /** Whether the steps shown in Add are free for a job of the `shown` lane. */
  shownFree?(): boolean;
  /** The sites read now by sessions outside the queue (the one shown in Add): busy for its jobs. */
  busySites?(): Iterable<string>;
  now(): number;
  /** Called with every new state of the queue. */
  onChange(entries: readonly QueueEntry[]): void;
}

/** The statuses of a job that holds its site. */
const ACTIVE: readonly JobStatus[] = ['running', 'needs-you', 'pausing'];
export const isActive = (status: JobStatus): boolean => ACTIVE.includes(status);
/** The statuses of a job that is over (it can be started again). */
export const isOver = (status: JobStatus): boolean =>
  status === 'done' || status === 'stopped' || status === 'failed';

/** The default of the most jobs at once across sites. */
export const DEFAULT_JOBS_AT_ONCE = 3;
export const MAX_JOBS_AT_ONCE = 10;

/** Pages a minute, from what was read and when it started; null before a page is read. */
export function pagesPerMinute(done: number, startedAt: number | null, now: number): number | null {
  if (startedAt === null || done === 0) return null;
  const minutes = Math.max((now - startedAt) / 60_000, 1 / 60);
  return Math.round((done / minutes) * 10) / 10;
}

export class JobQueue {
  private entries: QueueEntry[] = [];
  private running = new Map<string, RunningJob>();
  /** When each site's last job ended. */
  private endedAt = new Map<string, number>();
  /** Jobs a page of which waits for the person now, while they are pausing too. */
  private waiting = new Set<string>();

  constructor(private readonly deps: JobQueueDeps) {}

  /** The jobs, in the order of the queue. */
  list(): readonly QueueEntry[] {
    return this.entries;
  }

  get(id: string): QueueEntry | undefined {
    return this.entries.find((entry) => entry.id === id);
  }

  private changed(): void {
    this.entries = this.entries.map((entry) => ({ ...entry }));
    this.deps.onChange(this.entries);
  }

  private patch(id: string, change: Partial<QueueEntry>): void {
    this.entries = this.entries.map((entry) => (entry.id === id ? { ...entry, ...change } : entry));
    this.deps.onChange(this.entries);
  }

  /** Adds a job at the end of the queue (or queues it again when it is there and over). */
  add(id: string, site: string, lane: QueueEntry['lane'] = 'own'): void {
    const there = this.get(id);
    if (there) {
      if (isActive(there.status) || there.status === 'queued') return;
      this.entries = this.entries.filter((entry) => entry.id !== id);
    }
    this.entries = [
      ...this.entries,
      {
        id,
        site,
        lane,
        status: 'queued',
        now: false,
        message: null,
        diagnostics: emptyDiagnostics(),
      },
    ];
    this.changed();
    this.schedule();
  }

  /** Pause: a running job stops after the pages it reads; a queued one is held. */
  pause(id: string): void {
    const entry = this.get(id);
    if (!entry) return;
    if (entry.status === 'queued') {
      this.patch(id, { status: 'paused', now: false });
      return;
    }
    if (entry.status === 'running' || entry.status === 'needs-you') {
      this.patch(id, { status: 'pausing' });
      this.running.get(id)?.pause();
    }
  }

  /** Resume: a paused job (or one over) goes back in the queue where it is. */
  resume(id: string): void {
    const entry = this.get(id);
    if (!entry || !(entry.status === 'paused' || isOver(entry.status))) return;
    this.patch(id, { status: 'queued', message: null });
    this.schedule();
  }

  /** Start now: to the front of the queue, started even over the limit. */
  startNow(id: string): void {
    const entry = this.get(id);
    if (!entry || isActive(entry.status)) return;
    this.entries = [
      { ...entry, status: 'queued', now: true, message: null },
      ...this.entries.filter((one) => one.id !== id),
    ];
    this.changed();
    this.schedule();
  }

  /** Moves a job to `index` in the queue (0 is the front). */
  move(id: string, index: number): void {
    const entry = this.get(id);
    if (!entry) return;
    const rest = this.entries.filter((one) => one.id !== id);
    const at = Math.max(0, Math.min(rest.length, index));
    this.entries = [...rest.slice(0, at), entry, ...rest.slice(at)];
    this.changed();
    this.schedule();
  }

  /**
   * Holds the jobs of `site` waiting their turn (paused, with `message`):
   * after the site refused or asked to slow down, its other jobs wait for
   * the person to resume them.
   */
  holdSite(site: string, message: string): void {
    const held = (entry: QueueEntry) => entry.site === site && entry.status === 'queued';
    if (!this.entries.some(held)) return;
    this.entries = this.entries.map((entry) =>
      held(entry) ? { ...entry, status: 'paused', now: false, message } : entry,
    );
    this.changed();
  }

  /** One step towards the front (-1) or the back (+1). */
  step(id: string, by: -1 | 1): void {
    const index = this.entries.findIndex((one) => one.id === id);
    if (index < 0) return;
    this.move(id, index + by);
  }

  /** Takes a job out; one running ends at once. */
  remove(id: string): void {
    const job = this.running.get(id);
    this.waiting.delete(id);
    this.entries = this.entries.filter((entry) => entry.id !== id);
    this.changed();
    if (job) job.cancel();
    this.schedule();
  }

  /** What one job reports as it runs. */
  private report(id: string, report: JobReport): void {
    const entry = this.get(id);
    if (!entry || !isActive(entry.status)) return;
    const now = this.deps.now();
    const diagnostics = { ...entry.diagnostics, ...report.diagnostics };
    if (report.error) {
      diagnostics.errors = [...diagnostics.errors, report.error].slice(-MAX_JOB_ERRORS);
    }
    diagnostics.pagesPerMinute = pagesPerMinute(diagnostics.pagesDone, diagnostics.startedAt, now);
    let status = entry.status;
    if (report.needsYou !== undefined) {
      if (report.needsYou) this.waiting.add(id);
      else this.waiting.delete(id);
      if (status !== 'pausing') status = report.needsYou ? 'needs-you' : 'running';
    }
    const before = entry.status;
    const counted = this.counted();
    this.patch(id, { diagnostics, status });
    // A job that waits for the person frees its place for other sites' jobs.
    if (before !== status || counted !== this.counted()) this.schedule();
  }

  /** Jobs that count towards the limit: running, not waiting for the person (pausing or not). */
  private counted(): number {
    return this.entries.filter(
      (entry) =>
        entry.status === 'running' || (entry.status === 'pausing' && !this.waiting.has(entry.id)),
    ).length;
  }

  /** Starts every job that may start now, in the order of the queue. */
  schedule(): void {
    const busySites = new Set([
      ...this.entries.filter((entry) => isActive(entry.status)).map((entry) => entry.site),
      ...(this.deps.busySites?.() ?? []),
    ]);
    let shownBusy = this.entries.some((entry) => entry.lane === 'shown' && isActive(entry.status));
    for (const { id } of this.entries) {
      // Read again: a job started or ended by a step of this loop changes the queue.
      const entry = this.get(id);
      if (entry?.status !== 'queued' || busySites.has(entry.site)) continue;
      if (!entry.now && this.counted() >= Math.max(1, this.deps.limit())) continue;
      if (entry.lane === 'shown' && (shownBusy || this.deps.shownFree?.() === false)) continue;
      busySites.add(entry.site);
      if (entry.lane === 'shown') shownBusy = true;
      // The site's pause after its last job is waited out by the job, before its first page.
      this.begin(entry, this.owed(entry.site));
    }
  }

  /** The pause still owed to `site` after its last job. */
  private owed(site: string): number {
    const ended = this.endedAt.get(site);
    if (ended === undefined) return 0;
    return Math.max(0, ended + this.deps.sitePauseMs(site) - this.deps.now());
  }

  private begin(entry: QueueEntry, firstPauseMs: number): void {
    const { id } = entry;
    this.patch(id, {
      status: 'running',
      now: false,
      message: null,
      diagnostics: { ...emptyDiagnostics(), startedAt: this.deps.now() },
    });
    let job: RunningJob;
    try {
      job = this.deps.start(id, {
        firstPauseMs,
        report: (report) => {
          this.report(id, report);
        },
      });
    } catch (error) {
      this.finish(id, entry.site, {
        kind: 'failed',
        message: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    this.running.set(id, job);
    job.done.then(
      (end) => {
        this.finish(id, entry.site, end);
      },
      (error: unknown) => {
        this.finish(id, entry.site, {
          kind: 'failed',
          message: error instanceof Error ? error.message : String(error),
        });
      },
    );
  }

  private finish(id: string, site: string, end: JobEnd): void {
    this.running.delete(id);
    this.waiting.delete(id);
    this.endedAt.set(site, this.deps.now());
    const entry = this.get(id);
    if (entry) {
      const status: JobStatus =
        entry.status === 'pausing' && end.kind !== 'done'
          ? 'paused'
          : end.kind === 'paused'
            ? 'paused'
            : end.kind;
      this.patch(id, {
        status,
        message: end.message ?? null,
        diagnostics: {
          ...entry.diagnostics,
          currentPage: null,
          step: null,
          windows: 0,
          openPages: [],
        },
      });
    }
    this.schedule();
  }
}
