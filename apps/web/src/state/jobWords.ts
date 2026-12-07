import type { JobStatus, QueueEntry } from './jobQueue';

/**
 * What a job in Downloads shows, in words (see `jobQueue.ts`): its status,
 * and one short line each of what it does now. Plain text, kept apart from
 * the screen so a new design of Downloads can show the same.
 */

export const JOB_STATUS_WORDS: Record<JobStatus, string> = {
  queued: 'Waiting',
  running: 'Running',
  'needs-you': 'Needs you',
  pausing: 'Pausing',
  paused: 'Paused',
  done: 'Done',
  stopped: 'Stopped',
  failed: 'Could not run',
};

const count = (value: number) => value.toLocaleString('en');

/** The lines of what a job does now: its page, its counts, its pace, its last answer, its windows. */
export function diagnosticsLines(
  entry: Pick<QueueEntry, 'status' | 'diagnostics' | 'site'>,
  queueAhead = 0,
  /** What it counts: pages, or games for the games of a site's list. */
  noun: 'page' | 'game' = 'page',
): string[] {
  const d = entry.diagnostics;
  const lines: string[] = [];
  if (entry.status === 'needs-you') {
    lines.push(
      'A page in its window has given nothing for a while. If it asks you to confirm you are a person, answer it there, and the job goes on.',
    );
  }
  if (entry.status === 'queued') {
    lines.push(
      queueAhead > 0
        ? `Waits for ${count(queueAhead)} ${queueAhead === 1 ? 'job' : 'jobs'} of ${entry.site} before it.`
        : 'Starts when a place is free.',
    );
  }
  if (d.step) lines.push(d.step);
  if (d.currentPage) lines.push(`Now: ${d.currentPage}`);
  if (d.pagesFound > 0) {
    lines.push(
      `${count(d.pagesDone)} of ${count(d.pagesFound)} ${noun}s read${
        d.pagesPerMinute !== null ? `, ${d.pagesPerMinute.toLocaleString('en')} a minute` : ''
      }`,
    );
  }
  const more: string[] = [];
  if (d.lastStatus !== null) more.push(`Last answer: ${d.lastStatus}`);
  if (d.windows > 0)
    more.push(`${count(d.windows)} ${d.windows === 1 ? 'window' : 'windows'} open`);
  if (more.length > 0) lines.push(more.join(' · '));
  return lines;
}
