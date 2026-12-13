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
    lines.push('The page’s window wants attention: press Show its window.');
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

/**
 * One site a job's pages are on, with its game where it is known, and how
 * many of the job's pages are there (see `jobSites.ts`, which finds them).
 */
export interface JobSite {
  /** The game, as the list of pages the job was saved from named it; null when not known. */
  game: string | null;
  /** The site's name: its rules file's, its importer's, or its host. */
  site: string;
  pages: number;
}

/** "Path of Exile · Maxroll"; the site alone when no game is known, or when the site's name holds it. */
export function siteLabel(one: Pick<JobSite, 'game' | 'site'>): string {
  const game = one.game?.trim() ?? '';
  if (!game || one.site.toLowerCase().includes(game.toLowerCase())) return one.site;
  return `${game} · ${one.site}`;
}

/** At most this many sites are named in a job's title and line; the others are counted. */
export const SITES_NAMED = 2;

/**
 * The sites of a job, in words: "A", "A and B", "A, B and C", and past
 * three "A, B and 4 more" (the most pages first, as they are given).
 */
export function sitesInWords(sites: readonly Pick<JobSite, 'game' | 'site'>[]): string {
  const labels = sites.map(siteLabel);
  if (labels.length === 0) return 'its site';
  if (labels.length <= SITES_NAMED + 1) {
    return labels.length === 1
      ? labels[0]!
      : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]!}`;
  }
  return `${labels.slice(0, SITES_NAMED).join(', ')} and ${count(labels.length - SITES_NAMED)} more`;
}

/** Every site of a job with its pages, one line each: "Path of Exile · Maxroll: 120 pages". */
export function sitesList(sites: readonly JobSite[]): string[] {
  return sites.map(
    (one) => `${siteLabel(one)}: ${count(one.pages)} ${one.pages === 1 ? 'page' : 'pages'}`,
  );
}
