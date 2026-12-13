import { pageKey } from '@atlas/importer-api';
import type { DownloadSnapshot, JobEntry, ListedPack } from '../desktop';
import { STATE_WORDS, type ShownState } from '../importer/shown';
import type { ImportJob } from './importJobs';
import type { RunState } from './importRun';
import { waitingForPerson } from './importRun';
import { isActive, type JobStatus, type QueueEntry } from './jobQueue';
import type { WikiNotes } from './wikiNotes';

/**
 * Imports, in the Import workspace: every game added from web pages, with
 * where it stands now in one state and one line (see `ShownState`), and
 * how far it is as a share for its ring. Everything is worked out from
 * what the app holds already: the session reading pages, the jobs of
 * Downloads, the downloads of map images and pictures, and the notes kept
 * on a wiki's pages. Nothing here reads a page.
 */

/** What one import has going on, and what it holds. */
export interface ImportFacts {
  /** Pages of a wiki: those its contents list (less those left out), read, and those that could not be read. */
  pages: { total: number; read: number; failed: number } | null;
  /** The session reading its pages now, or the one that stopped last. */
  run: {
    status: RunState['status'];
    done: number;
    total: number;
    needsYou: boolean;
  } | null;
  /** Its job in Downloads, when one is started. */
  job: { status: JobStatus; done: number; total: number } | null;
  /** Its downloads of map images and pictures. */
  downloads: { noun: string; job: Pick<DownloadSnapshot, 'state' | 'done' | 'total' | 'reason'> }[];
  /** When a page of it was read last (ISO time). */
  readAt: string | null;
}

export interface ImportLive {
  state: ShownState;
  /**
   * Its chip's word where the state's own would say something untrue:
   * "Paused" for a job or download paused, "Not finished" for pages left
   * unread with nothing waiting to read them.
   */
  word?: string;
  /** One line on where it stands. */
  line: string;
  /** How far it is, from 0 to 1; null when there is nothing to measure. */
  share: number | null;
}

const count = (value: number) => value.toLocaleString('en');
const pages = (value: number) => `${count(value)} ${value === 1 ? 'page' : 'pages'}`;

/** "Finished today, 9:07 AM", "Finished yesterday", "Finished 3 Dec". */
export function finishedWhen(iso: string | null, now = new Date()): string {
  if (!iso) return 'Finished';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'Finished';
  const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const days = Math.round((day(now).getTime() - day(at).getTime()) / 86_400_000);
  if (days <= 0) {
    return `Finished today, ${at.toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })}`;
  }
  if (days === 1) return 'Finished yesterday';
  return `Finished ${at.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  })}`;
}

/** Where an import stands: its state, one line, and its share done. */
export function importLive(facts: ImportFacts, now = new Date()): ImportLive {
  const { run, job, downloads } = facts;
  const pageShare =
    facts.pages && facts.pages.total > 0 ? facts.pages.read / facts.pages.total : null;
  const runShare = run && run.total > 0 ? run.done / run.total : null;
  const jobShare = job && job.total > 0 ? job.done / job.total : null;
  const reading = (done: number, total: number) =>
    `Reading page ${count(Math.min(done + 1, Math.max(1, total)))} of ${count(Math.max(1, total))}`;

  if (run?.status === 'running' && run.needsYou) {
    return {
      state: 'needs-you',
      line: 'Needs you: a page waits in its window',
      share: pageShare ?? runShare,
    };
  }
  if (job?.status === 'needs-you') {
    return {
      state: 'needs-you',
      line: 'Needs you: a page waits in its window',
      share: pageShare ?? jobShare,
    };
  }
  if (run?.status === 'running') {
    return { state: 'reading', line: reading(run.done, run.total), share: pageShare ?? runShare };
  }
  if (job && isActive(job.status)) {
    return {
      state: 'reading',
      line: job.status === 'pausing' ? 'Pausing after this page' : reading(job.done, job.total),
      share: pageShare ?? jobShare,
    };
  }
  const going = downloads.find((one) => one.job.state === 'running');
  if (going) {
    const share = going.job.total > 0 ? going.job.done / going.job.total : 0;
    return {
      state: 'reading',
      line: `Downloading ${going.noun}, ${Math.floor(share * 100)}%`,
      share,
    };
  }
  const halted = downloads.find((one) => one.job.state === 'stopped');
  if (halted) {
    return {
      state: 'needs-you',
      line: `Needs you: the download of ${halted.noun} stopped`,
      share: halted.job.total > 0 ? halted.job.done / halted.job.total : pageShare,
    };
  }
  if (job?.status === 'queued') {
    return { state: 'waiting', line: 'Waiting its turn in Downloads', share: pageShare };
  }
  if (job?.status === 'paused') {
    return {
      state: 'waiting',
      word: 'Paused',
      line: `Paused at ${count(job.done)} of ${count(job.total)}`,
      share: pageShare ?? jobShare,
    };
  }
  const held = downloads.find(
    (one) =>
      one.job.state === 'queued' || one.job.state === 'waiting' || one.job.state === 'paused',
  );
  if (held) {
    return {
      state: 'waiting',
      ...(held.job.state === 'paused' ? { word: 'Paused' } : {}),
      line:
        held.job.state === 'paused'
          ? `Download of ${held.noun} paused`
          : `Waiting to download ${held.noun}`,
      share: held.job.total > 0 ? held.job.done / held.job.total : pageShare,
    };
  }
  if (run?.status === 'stopped') {
    return {
      state: 'stopped',
      line: `Stopped at ${count(run.done)} of ${count(run.total)}`,
      share: pageShare ?? runShare,
    };
  }
  if (job?.status === 'stopped' || job?.status === 'failed') {
    return {
      state: 'stopped',
      line: job.status === 'failed' ? 'Its job could not run' : 'Its job stopped',
      share: pageShare ?? jobShare,
    };
  }
  if (facts.pages && facts.pages.failed > 0) {
    return {
      state: 'stopped',
      line: `${pages(facts.pages.failed)} could not be read`,
      share: pageShare,
    };
  }
  // Nothing reads them and nothing waits to: not "Waiting" beside "Nothing is being read".
  if (facts.pages && facts.pages.read < facts.pages.total) {
    return {
      state: 'waiting',
      word: 'Not finished',
      line: `${count(facts.pages.read)} of ${pages(facts.pages.total)} read`,
      share: pageShare,
    };
  }
  return { state: 'finished', line: finishedWhen(facts.readAt, now), share: 1 };
}

/** The word of an import's chip: its own, or its state's. */
export function liveWord(live: Pick<ImportLive, 'state' | 'word'>): string {
  return live.word ?? STATE_WORDS[live.state];
}

/** The filters of the list of imports. */
export type ImportFilter = 'all' | 'reading' | 'needs-you' | 'not-finished';

export const IMPORT_FILTERS: readonly { id: ImportFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'reading', label: 'Reading' },
  { id: 'needs-you', label: 'Needs you' },
  { id: 'not-finished', label: 'Not finished' },
];

export function matchesImportFilter(state: ShownState, filter: ImportFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'reading':
      return state === 'reading';
    case 'needs-you':
      return state === 'needs-you';
    case 'not-finished':
      return state === 'waiting' || state === 'stopped';
  }
}

/** The page keys an import is known by: the pages it was made from, and those its wiki's contents list. */
export function importKeys(
  pack: Pick<ListedPack, 'pages'>,
  notes: WikiNotes | undefined,
): Set<string> {
  const keys = new Set((pack.pages ?? []).map((page) => pageKey(page.url)));
  if (notes && keys.size > 0) {
    for (const contents of Object.values(notes.contents)) {
      if (!contents.pages.some((page) => keys.has(pageKey(page.url)))) continue;
      for (const page of contents.pages) keys.add(pageKey(page.url));
    }
  }
  return keys;
}

/** Whether a session reads (or read) pages of an import: one added to it, or one of its pages. */
export function runTouches(run: RunState, packId: string, keys: ReadonlySet<string>): boolean {
  return run.pages.some(
    (page) =>
      (page.state.kind === 'added' && page.state.packId === packId) || keys.has(pageKey(page.url)),
  );
}

/** Of a session, what an import's row says. */
export function runFacts(run: RunState): NonNullable<ImportFacts['run']> {
  return {
    status: run.status,
    done: run.pages.filter(
      (page) =>
        page.state.kind !== 'waiting' &&
        page.state.kind !== 'open' &&
        page.state.kind !== 'converting',
    ).length,
    total: run.pages.length,
    needsYou: waitingForPerson(run),
  };
}

/** The started job that reads pages of an import, when there is one. */
export function jobOf(
  keys: ReadonlySet<string>,
  jobs: readonly ImportJob[],
  queue: readonly QueueEntry[],
): { job: ImportJob; entry: QueueEntry } | null {
  for (const entry of queue) {
    const job = jobs.find((one) => one.id === entry.id);
    if (job?.what.kind !== 'pages') continue;
    if (job.what.pages.some((page) => keys.has(pageKey(page.url)))) return { job, entry };
  }
  return null;
}

/** The downloads of one import, with what each fetches in words. */
export function downloadsOf(
  packId: string,
  wiki: boolean,
  jobs: readonly JobEntry[],
): ImportFacts['downloads'] {
  return jobs
    .filter((entry) => entry.packId === packId)
    .map((entry) => ({
      noun:
        entry.kind === 'offline'
          ? 'offline site pictures'
          : entry.kind === 'photos'
            ? wiki
              ? 'pictures'
              : 'photos'
            : 'map images',
      job: entry.job,
    }));
}

/** Pages of a wiki, counted for its ring: listed and not left out, read, could not be read. */
export function wikiPageCounts(
  pack: Pick<ListedPack, 'pages'>,
  notes: WikiNotes | undefined,
  read: number,
): ImportFacts['pages'] {
  const keys = new Set((pack.pages ?? []).map((page) => pageKey(page.url)));
  const contents = notes
    ? Object.values(notes.contents).find((entry) =>
        entry.pages.some((page) => keys.has(pageKey(page.url))),
      )
    : undefined;
  if (!notes || !contents) return read > 0 ? { total: read, read, failed: 0 } : null;
  const leftOut = new Set(notes.leftOut);
  const listed = contents.pages.map((page) => pageKey(page.url)).filter((key) => !leftOut.has(key));
  const listedSet = new Set(listed);
  const failed = Object.keys(notes.failed).filter(
    (key) => listedSet.has(key) && !keys.has(key),
  ).length;
  const readListed = listed.filter((key) => keys.has(key)).length;
  // Pages read that the contents do not list (found by links) count on both sides.
  const extra = Math.max(0, read - readListed);
  return { total: listed.length + extra, read: readListed + extra, failed };
}

// ---------------------------------------------------------------------------
// Pages that could not be read, by the site's answer

/** The answer code a failure's message names ("The site answered 404 Not Found"), or null for none. */
export function answerCodeOf(message: string): string | null {
  const said = /answered (\d{3})\b/u.exec(message) ?? /\b([45]\d\d)\b/u.exec(message);
  return said ? said[1]! : null;
}

/** An answer code in a few plain words: "Not on the site", "The site had a problem". */
export function answerWords(code: string | null): string {
  switch (code) {
    case null:
      return 'Could not be read';
    case '401':
      return 'Wants a sign-in';
    case '403':
    case '451':
      return 'Refused by the site';
    case '404':
      return 'Not on the site';
    case '410':
      return 'Removed from the site';
    case '408':
    case '504':
      return 'The site took too long';
    case '429':
      return 'The site asked to slow down';
    default:
      return code.startsWith('5') ? 'The site had a problem' : 'Not read';
  }
}

/** Failures counted by code, the most frequent first: for "Needs a look". */
export function failuresByCode(
  failures: readonly { message: string }[],
): { code: string | null; count: number; line: string }[] {
  const counts = new Map<string | null, number>();
  for (const failure of failures) {
    const code = answerCodeOf(failure.message);
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([code, n]) => ({
      code,
      count: n,
      line: `${pages(n)}: ${answerWords(code).toLowerCase()}`,
    }));
}
