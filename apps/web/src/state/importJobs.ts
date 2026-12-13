import { findReader, pageKey, refusalFor } from '@atlas/importer-api';
import { randomId } from '@atlas/core';
import { create } from 'zustand';
import { desktop, type JobEntry } from '../desktop';
import { notify } from './actions';
import { loadAddingDefaults, usedAdding } from './addingDefaults';
import { isActive as downloadGoing } from './downloads';
import { askSite, loadFindSites, useFind } from './findSources';
import { isFollowLinks, type FollowLinks } from './followLinks';
import { checkableGames, isChangesJob, runChangesJob, type ChangesJob } from './importChangesJob';
import { EVERY_PAGE_WARNING } from './importChanges';
import { titleFromAddress } from './gameChoice';
import {
  gamesLeft,
  runGamesJob as runGamesJobSession,
  useGameSession,
  type GameSession,
  type GamesJobControl,
  type SessionGame,
} from './gameSession';
import {
  cancelJobSession,
  loadImporters,
  needsPerson,
  pagesOfChoice,
  readsInAWindow,
  resetImport,
  setReadNowAsJob,
  showJobInAdd,
  runJobPages,
  sessionGoing,
  showSessionWindow,
  shownSessionSites,
  sitePauseMs,
  useImport,
  type JobPage,
  type JobSessionHooks,
  type ReadNow,
} from './importing';
import {
  RUN_PAUSE_MS,
  leftOutReason,
  parseAddresses,
  runSummary,
  stopReasonText,
  waitingForPerson,
  type ImportRun,
  type RunState,
} from './importRun';
import {
  DEFAULT_JOBS_AT_ONCE,
  JobQueue,
  isActive as jobGoing,
  type JobControls,
  type JobEnd,
  type OpenPage,
  type QueueEntry,
  type RunningJob,
} from './jobQueue';
import { jobShownName } from './jobSites';
import { sitesInWords, type JobSite } from './jobWords';
import { setDownloadsOpen } from './libraryView';
import { localDay } from './packFile';
import { whyItWaits } from './pageWindow';
import { SETTINGS, progressStore } from './services';

/**
 * Jobs: imports saved to run later (the issue: create a job), run from
 * Downloads (items 5, 13, 14 and 15 of the list). Beside the buttons that
 * start an import, "Save as a job" keeps what it would read and how (the
 * pages ticked or pasted, or the games of a site's list to add one at a
 * time, with their system), never the pages themselves. Downloads lists
 * the jobs, with what each reads, and they can be started, paused,
 * resumed, started now, moved up or down, renamed, changed and removed.
 *
 * Jobs started are queued (`jobQueue.ts`): jobs on different sites run at
 * the same time, at most as many as Settings, Adding, says (3 unless
 * changed); jobs on one site run one after another, with its pause
 * between them, each reading as many pages at once as its rules file
 * allows. A job is read as the importers and the site rules files are when
 * it runs. A job of a site that shows its pages only to a person reads in
 * a window of this app; when a page waits for the person there, it shows
 * "Needs you" and the other sites' jobs go on. A site read only as the
 * person browses it cannot be a job.
 *
 * A refusal stops the job and holds the site's other jobs; Pause stops a
 * job after the pages it reads and keeps the pages left for Resume. A job
 * can make the game's .atlaspack file in the packs folder when it is done
 * and its pictures are downloaded (Settings, Adding, has the default).
 *
 * Several jobs can be made at once from a list of addresses, or from a
 * site's own list (its finder's list or list of games, as finding a game
 * by its name reads them), after the person ticks which.
 *
 * Jobs are kept on this device among the settings, with the Importer's
 * other settings (`importJobs`).
 */

/** What a job reads. */
export type JobWhat =
  /**
   * Map pages, one go; `update`: those in the maps folder already are
   * refreshed (Update). With `changes`, "Check for changes" of the games it
   * names, all of one site (see `importChanges.ts`): `pages` then holds
   * where each game is read from, for the queue and the person, and only
   * what changed is read.
   */
  | { kind: 'pages'; site: string; pages: JobPage[]; update?: boolean; changes?: ChangesJob }
  /** Games of a site's list, one at a time (see `gameSession.ts`). */
  | {
      kind: 'games';
      importerId: string;
      importerTitle: string;
      site: string;
      catalogue: string;
      system: string;
      games: SessionGame[];
    };

export interface ImportJob {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  what: JobWhat;
  /** How it went the last time it ran, in a sentence, with when. */
  last?: { at: string; text: string };
  /** Pages: how far the links of its pages are followed (a wiki's every page: `all`). */
  follow?: FollowLinks;
  /** Make the game's .atlaspack file when it is done; the default of Settings, Adding, when left out. */
  autoPack?: boolean;
  /** Pages: those not read yet when it was paused or stopped, which it reads when it runs again. */
  left?: string[];
  /**
   * Pages read now from Add (see `readNow` of `importing.ts`): started at
   * once, shown in Add while it is left on it, and gone from Downloads
   * once it ends (pages not read are kept for later in Add, as before).
   * Paused, it stays, as any job.
   */
  once?: boolean;
  /**
   * Its place in the queue (0 is the front) while it is started or waits
   * its turn, kept so that Atlas knows, when it starts again, which jobs it
   * was running when it closed.
   */
  going?: number;
  /**
   * Atlas closed (or ended) while it was in the queue: Downloads offers
   * Resume, which reads the pages it had left. Its place in the queue then.
   */
  interrupted?: number;
  /** Pages (a games job: games) read and known of, as kept every few pages while it ran. */
  progress?: { done: number; found: number };
  /**
   * The pages (a games job: the ids of its games) that failed in its last
   * session, with why, for "Read the failed pages again".
   */
  failed?: FailedItem[];
}

/** A page or game a job could not read, and why. */
export interface FailedItem {
  item: string;
  message: string;
}

/** The most jobs kept. */
export const MAX_JOBS = 100;
/** The most pages or games one job holds. */
export const MAX_JOB_ITEMS = 2000;

interface JobsState {
  jobs: ImportJob[];
  loaded: boolean;
  /** The jobs started, in the order of the queue, with where each is and what it shows. */
  queue: readonly QueueEntry[];
}

export const useImportJobs = create<JobsState>()(() => ({
  jobs: [],
  loaded: false,
  queue: [],
}));

const get = useImportJobs.getState;
const set = useImportJobs.setState;

// ---------------------------------------------------------------------------
// What a job says

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

/**
 * What a job reads, in a sentence. `sites`: those of its pages, with their
 * games (see `jobSites.ts`), named in place of the importer's name.
 */
export function jobText(what: JobWhat, sites?: readonly JobSite[] | null): string {
  if (what.kind === 'pages' && what.changes) {
    const games = what.pages.map((page) => page.title);
    return `Checks ${games.length === 1 ? games[0] : plural(games.length, 'game', 'games')} on ${what.site} for changes, and reads only the pages that changed and the new ones.`;
  }
  if (what.kind === 'pages') {
    const where = sites && sites.length > 0 ? sitesInWords(sites) : what.site;
    return `Reads ${plural(what.pages.length, 'page', 'pages')} on ${where}.`;
  }
  const maps = what.games.reduce((sum, game) => sum + (game.maps ?? 0), 0);
  const unknown = what.games.filter((game) => game.maps === undefined).length;
  const bytes = what.games.reduce((sum, game) => sum + (game.bytes ?? 0), 0);
  const known =
    unknown === what.games.length
      ? ''
      : ` The list gives ${plural(maps, 'map', 'maps')}${unknown > 0 ? ` for ${plural(what.games.length - unknown, 'game', 'games')}` : ''}${bytes > 0 ? `, about ${(bytes / 1_000_000).toLocaleString('en', { maximumFractionDigits: 1 })} MB` : ''}.`;
  return `Adds ${plural(what.games.length, 'game', 'games')} from ${what.site}, one at a time: each game page, then its maps not in your maps folder yet.${known}${
    what.system ? ` Files them under ${what.system}.` : ''
  }`;
}

/** The name a job gets when it is saved. */
export function jobName(what: JobWhat): string {
  if (what.kind === 'pages' && what.changes) return `${what.site}: check for changes`;
  return what.kind === 'pages'
    ? `${what.site}: ${plural(what.pages.length, 'page', 'pages')}`
    : `${what.site}: ${plural(what.games.length, 'game', 'games')}`;
}

/** The jobs as they were kept, those that can be read; anything else is left out. */
export function keptJobs(value: unknown): ImportJob[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((job): job is ImportJob => {
      if (!job || typeof job !== 'object') return false;
      const j = job as Partial<ImportJob>;
      const what = j.what as Partial<JobWhat> | undefined;
      return (
        typeof j.id === 'string' &&
        typeof j.name === 'string' &&
        typeof j.createdAt === 'string' &&
        typeof j.updatedAt === 'string' &&
        typeof what?.site === 'string' &&
        ((what.kind === 'pages' && Array.isArray(what.pages)) ||
          (what.kind === 'games' &&
            Array.isArray(what.games) &&
            typeof what.importerId === 'string' &&
            typeof what.catalogue === 'string'))
      );
    })
    .slice(0, MAX_JOBS)
    .map((job) => {
      const { follow, autoPack, left, once, going, interrupted, progress, failed, ...kept } = job;
      // A check for changes names its games; one that names none is a plain job of its pages.
      const what = kept.what;
      const rest =
        what.kind === 'pages' && what.changes !== undefined && !isChangesJob(what.changes)
          ? { ...kept, what: (({ changes: _, ...plain }) => plain)(what) }
          : kept;
      const place = (value: unknown): value is number =>
        typeof value === 'number' && Number.isInteger(value) && value >= 0;
      const keptFailed = Array.isArray(failed)
        ? failed
            .filter(
              (one): one is FailedItem =>
                typeof (one as Partial<FailedItem> | null)?.item === 'string' &&
                typeof (one as Partial<FailedItem>).message === 'string',
            )
            .slice(0, MAX_JOB_ITEMS)
        : [];
      return {
        ...rest,
        ...(once === true ? { once: true } : {}),
        ...(place(going) ? { going } : {}),
        ...(place(interrupted) ? { interrupted } : {}),
        ...(progress &&
        typeof progress === 'object' &&
        Number.isFinite(progress.done) &&
        Number.isFinite(progress.found)
          ? { progress: { done: progress.done, found: progress.found } }
          : {}),
        ...(keptFailed.length > 0 ? { failed: keptFailed } : {}),
        ...(isFollowLinks(follow) ? { follow } : {}),
        ...(typeof autoPack === 'boolean' ? { autoPack } : {}),
        ...(Array.isArray(left) && left.every((one) => typeof one === 'string') && left.length > 0
          ? { left: left.slice(0, MAX_JOB_ITEMS * 10) }
          : {}),
      };
    });
}

// ---------------------------------------------------------------------------
// Kept on this device

let reading: Promise<void> | null = null;
/** How many jobs the shell was last told are in the queue (it asks before Atlas closes then). */
let toldGoing = 0;

/**
 * True when the saved jobs could not be read: job changes are then not
 * saved until Atlas starts again, so the saved list is never written over
 * with an empty one.
 */
let unreadable = false;

/** Whether the saved list of jobs could not be read (job changes are not saved then). */
export function jobsUnreadable(): boolean {
  return unreadable;
}

/** Whether a saved value is a list of jobs that cannot be read: there, but not a list. */
export function unreadableJobs(value: unknown): boolean {
  return value !== null && value !== undefined && !Array.isArray(value);
}

export function loadJobs(): Promise<void> {
  reading ??= (async () => {
    const value = await progressStore()
      .getSetting(SETTINGS.importJobs)
      .then(
        (kept) => {
          if (unreadableJobs(kept)) unreadable = true;
          return kept;
        },
        () => {
          unreadable = true;
          return null;
        },
      );
    if (unreadable) {
      notify(
        'The saved jobs could not be read. Changes to jobs are not saved until Atlas starts again, so the saved jobs are not written over.',
        'error',
      );
    }
    // No job runs yet: the shell may still count those of before the app was loaded again.
    toldGoing = 0;
    void desktop?.importWindow.jobsGoing(0).catch(() => undefined);
    const kept = keptJobs(value);
    const jobs = afterRestart(kept);
    set({ jobs, loaded: true });
    if (jobs.some((job, index) => job !== kept[index])) write(jobs);
  })();
  return reading;
}

/**
 * As Atlas starts: says so when jobs stopped as it closed, with the way to
 * Downloads, where each waits with Resume.
 */
let interruptedNoted = false;
export async function noteInterrupted(): Promise<void> {
  if (interruptedNoted) return;
  interruptedNoted = true;
  await loadJobs();
  const count = get().jobs.filter((job) => job.interrupted !== undefined).length;
  if (count === 0) return;
  notify(
    count === 1
      ? 'A job in Downloads stopped when Atlas closed. Resume it from Downloads.'
      : `${count.toLocaleString('en')} jobs in Downloads stopped when Atlas closed. Resume them from Downloads.`,
    'info',
    {
      action: {
        label: 'Open Downloads',
        run: () => {
          setDownloadsOpen(true);
        },
      },
    },
  );
}

/**
 * The jobs as Atlas starts: no session of theirs goes on any more. Those
 * that were in the queue when it closed are "interrupted", at the place
 * they had, for Resume; one read now from Add is a job as any other then
 * (Add has forgotten it). The jobs unchanged are the same objects.
 */
export function afterRestart(jobs: readonly ImportJob[]): ImportJob[] {
  return jobs.map((job) => {
    if (job.going === undefined && !job.once) return job;
    const { going, once: _, ...rest } = job;
    return going === undefined ? rest : { ...rest, interrupted: going };
  });
}

function write(jobs: ImportJob[]): void {
  set({ jobs });
  if (unreadable) return;
  progressStore()
    .putSetting(SETTINGS.importJobs, jobs)
    .catch(() => {
      notify('The jobs could not be saved on this device.', 'error');
    });
}

/** Saves an import as a job, and says where it is. Returns the job, or null when it cannot be kept. */
export async function saveJob(
  what: JobWhat,
  options: { follow?: FollowLinks; autoPack?: boolean; quiet?: boolean; once?: boolean } = {},
): Promise<ImportJob | null> {
  await loadJobs();
  const items = what.kind === 'pages' ? what.pages.length : what.games.length;
  if (items === 0) return null;
  if (items > MAX_JOB_ITEMS) {
    notify(`A job holds at most ${MAX_JOB_ITEMS.toLocaleString('en')} pages or games.`, 'error');
    return null;
  }
  if (get().jobs.length >= MAX_JOBS) {
    notify(`You have ${MAX_JOBS} jobs, the most there can be. Remove one first.`, 'error');
    return null;
  }
  const now = new Date().toISOString();
  const job: ImportJob = {
    id: `job-${randomId().slice(0, 12)}`,
    name: jobName(what),
    createdAt: now,
    updatedAt: now,
    what,
    ...(options.follow ? { follow: options.follow } : {}),
    ...(options.autoPack !== undefined ? { autoPack: options.autoPack } : {}),
    ...(options.once ? { once: true } : {}),
  };
  write([...get().jobs, job]);
  if (options.quiet) return job;
  notify(
    `Saved as a job: ${await jobShownName(job)}. Start it from Downloads whenever you like.`,
    'info',
    {
      action: {
        label: 'Open Downloads',
        run: () => {
          setDownloadsOpen(true);
        },
      },
    },
  );
  return job;
}

/** The site of pages, for the person: their importer's title, when they have one. */
async function siteOf(pages: readonly JobPage[]): Promise<string> {
  const ids = new Set(pages.map((page) => page.importerId));
  if (ids.size !== 1) return 'several sites';
  const importer = (await loadImporters()).find((one) => ids.has(one.id));
  return importer?.title ?? 'its site';
}

/**
 * "Save as a job" beside Add: the addresses pasted in the address box,
 * checked as "Several addresses" checks them ({@link bulkCandidates}): the
 * pages become one job, and a game's address a job of its own adding its
 * maps. Nothing is saved when one of them cannot be a job: the message
 * says which and why. The first job saved, or null.
 */
export async function saveAddressesAsJob(text: string): Promise<ImportJob | null> {
  const candidates = await bulkFromText(text);
  if (candidates.length === 0) {
    notify('Paste the address of a page first.', 'error');
    return null;
  }
  const refused = candidates.find((candidate) => candidate.kind === null);
  if (refused) {
    const why = refused.problem ?? 'It cannot be a job.';
    notify(candidates.length === 1 ? why : `${refused.url}: ${why}`, 'error');
    return null;
  }
  const pages: JobPage[] = candidates.flatMap((candidate) =>
    candidate.kind === 'pages' && candidate.importerId
      ? [{ url: candidate.url, title: candidate.title, importerId: candidate.importerId }]
      : [],
  );
  const games = candidates.filter((candidate) => candidate.kind === 'games');
  const saved: ImportJob[] = [];
  const quiet = pages.length > 0 && games.length > 0 ? true : games.length > 1;
  if (pages.length > 0) {
    const job = await saveJob({ kind: 'pages', site: await siteOf(pages), pages }, { quiet });
    if (job) saved.push(job);
  }
  for (const candidate of games) {
    const what = whatOf(candidate);
    const job = what ? await saveJob(what, { quiet }) : null;
    if (!job) break;
    renameJob(job.id, `${candidate.site}: ${candidate.title}`);
    saved.push(job);
  }
  if (quiet && saved.length > 0) {
    notify(
      `Saved as ${plural(saved.length, 'job', 'jobs')}. Start them from Downloads whenever you like.`,
      'info',
      {
        action: {
          label: 'Open Downloads',
          run: () => {
            setDownloadsOpen(true);
          },
        },
      },
    );
  }
  return saved[0] ?? null;
}

/** "Save as a job" beside Add in a list of pages: the pages ticked. */
export async function saveChoiceAsJob(
  options: { quiet?: boolean } = {},
): Promise<ImportJob | null> {
  const pages = pagesOfChoice();
  if (pages.length === 0) return null;
  return saveJob({ kind: 'pages', site: await siteOf(pages), pages }, options);
}

/** "Save as a job" in the plan of games to add one at a time: the games left in it. */
export function saveGamesAsJob(): Promise<ImportJob | null> {
  const session = useGameSession.getState().session;
  if (!session) return Promise.resolve(null);
  return saveJob({
    kind: 'games',
    importerId: session.importerId,
    importerTitle: session.importerTitle,
    site: session.site,
    catalogue: session.catalogue,
    system: session.system.trim(),
    games: gamesLeft(session),
  });
}

/** Gives a job another name. */
export function renameJob(id: string, name: string): void {
  const tidy = name.trim().slice(0, 100);
  if (!tidy) return;
  write(
    get().jobs.map((job) =>
      job.id === id ? { ...job, name: tidy, updatedAt: new Date().toISOString() } : job,
    ),
  );
}

/** Changes what a job reads; what was left of it before is forgotten. */
export function changeJob(id: string, what: JobWhat): void {
  if ((what.kind === 'pages' ? what.pages.length : what.games.length) === 0) return;
  write(
    get().jobs.map((job) => {
      if (job.id !== id) return job;
      const { left: _, ...rest } = job;
      return { ...rest, what, updatedAt: new Date().toISOString() };
    }),
  );
}

/** Sets a job's own choices: how far it follows links, and whether it makes its pack file. */
export function setJobOptions(
  id: string,
  options: { follow?: FollowLinks; autoPack?: boolean },
): void {
  write(
    get().jobs.map((job) =>
      job.id === id ? { ...job, ...options, updatedAt: new Date().toISOString() } : job,
    ),
  );
}

/** Removes a job; one running ends at once, one waiting leaves the queue. Nothing it added is removed. */
export function removeJob(id: string): void {
  engine?.remove(id);
  write(get().jobs.filter((job) => job.id !== id));
}

/** Takes a job out of the queue (one running ends at once); the job itself is kept. */
export function unqueueJob(id: string): void {
  engine?.remove(id);
}

function noteRun(id: string, text: string): void {
  write(
    get().jobs.map((job) =>
      job.id === id ? { ...job, last: { at: new Date().toISOString(), text } } : job,
    ),
  );
}

/** How far a job got, as kept: what it has left, its counts, and what failed. */
export interface KeptProgress {
  /** The pages (a games job: the ids of its games) it has not read. */
  left: string[];
  progress: { done: number; found: number };
  failed: FailedItem[];
}

/** Keeps how far a job got, for when it runs again (or Atlas closes before it is done). */
function keepProgress(id: string, kept: KeptProgress): void {
  write(
    get().jobs.map((job) => {
      if (job.id !== id) return job;
      const { left: _, failed: __, progress: ___, ...rest } = job;
      return {
        ...rest,
        ...(kept.left.length > 0 ? { left: [...kept.left] } : {}),
        progress: kept.progress,
        ...(kept.failed.length > 0 ? { failed: kept.failed } : {}),
      };
    }),
  );
}

/** While a job reads, how far it got is kept every this many pages (and when it ends). */
export const KEEP_EVERY_PAGES = 5;

/**
 * How far a session of a pages job got: the pages left (while it reads,
 * those open now too, since a page half read is read again), and the pages
 * that failed: those of this session, after those of the sessions before
 * that it did not read again.
 */
export function pagesProgress(
  state: RunState,
  before: readonly FailedItem[],
  over: boolean,
): KeptProgress {
  const leftKinds = over
    ? ['not-started', 'waiting']
    : ['not-started', 'waiting', 'open', 'converting'];
  const now = new Set(state.pages.map((page) => pageKey(page.url)));
  return {
    left: state.pages.filter((page) => leftKinds.includes(page.state.kind)).map((page) => page.url),
    progress: { done: runDiagnostics(state).pagesDone, found: state.pages.length },
    failed: [
      ...before.filter((one) => !now.has(pageKey(one.item))),
      ...state.pages.flatMap(({ url, state: page }) =>
        page.kind === 'failed' && page.cause !== 'cancelled'
          ? [{ item: url, message: page.message }]
          : [],
      ),
    ].slice(-MAX_JOB_ITEMS),
  };
}

/** How far a session of a games job got (see {@link pagesProgress}): by the ids of its games. */
export function gamesProgress(
  session: Pick<GameSession, 'games' | 'results'>,
  before: readonly FailedItem[],
): KeptProgress {
  const now = new Set(session.games.map((game) => game.id));
  return {
    left: gamesLeft(session as GameSession).map((game) => game.id),
    progress: { done: Object.keys(session.results).length, found: session.games.length },
    failed: [
      ...before.filter((one) => !now.has(one.item)),
      ...session.games.flatMap((game) => {
        const result = session.results[game.id];
        return result?.kind === 'failed' ? [{ item: game.id, message: result.message }] : [];
      }),
    ].slice(-MAX_JOB_ITEMS),
  };
}

/**
 * "Read the failed pages again", on a job that is over: the pages (games)
 * that failed in its last sessions become those it has left, and it is
 * started.
 */
export async function readFailedAgain(id: string): Promise<void> {
  await loadJobs();
  const job = get().jobs.find((one) => one.id === id);
  if (!job?.failed || job.failed.length === 0) return;
  const failed = job.failed.map((one) => one.item);
  write(
    get().jobs.map((one) => {
      if (one.id !== id) return one;
      const { failed: _, ...rest } = one;
      return { ...rest, left: failed };
    }),
  );
  await startJob(id);
}

/** Resume, on a job Atlas was running when it closed: it reads the pages it had left. */
export async function resumeInterrupted(id: string): Promise<void> {
  await startJob(id);
}

/** "Resume them all": the jobs Atlas was running when it closed, in the order they had. */
export async function resumeAllInterrupted(): Promise<void> {
  await loadJobs();
  const waiting = get()
    .jobs.filter((job) => job.interrupted !== undefined)
    .sort((a, b) => (a.interrupted ?? 0) - (b.interrupted ?? 0));
  for (const job of waiting) await startJob(job.id);
}

// ---------------------------------------------------------------------------
// Running

/** The site of a job, for the queue: the host of its first page or of its list, without `www.`. */
export function siteOfJob(what: JobWhat): string {
  const address = what.kind === 'pages' ? (what.pages[0]?.url ?? '') : what.catalogue;
  try {
    return new URL(address).hostname.replace(/^www\./u, '');
  } catch {
    return what.site;
  }
}

/** Whether a job makes its game's pack file when it is done: its own choice, else the default. */
export const makesPack = (job: Pick<ImportJob, 'autoPack'>): boolean =>
  job.autoPack ?? usedAdding().autoPack;

/**
 * Why a job cannot run, or null when it can: a site of it the person chose
 * to read only as they browse it, as the rules are now.
 */
export async function whyJobNeedsPerson(what: JobWhat): Promise<string | null> {
  const importers = await loadImporters();
  if (what.kind === 'pages') {
    const seen = new Set<string>();
    for (const page of what.pages) {
      const importer = importers.find((one) => one.id === page.importerId);
      if (!importer) return 'The importer that reads its pages is not in this app now.';
      const origin = `${page.importerId} ${new URL(page.url).origin}`;
      if (seen.has(origin)) continue;
      seen.add(origin);
      const why = await needsPerson(importer, page.url);
      if (why) return why;
    }
    return null;
  }
  const importer = importers.find((one) => one.id === what.importerId);
  if (!importer) return 'The importer of its list of games is not in this app now.';
  const game = what.games.find((one) => !one.direct) ?? what.games[0];
  return game ? needsPerson(importer, game.address, game.direct ? 'map' : 'game') : null;
}

/** Whether a job reads its pages in a window of this app, where a page may need the person. */
export async function jobReadsInAWindow(what: JobWhat): Promise<boolean> {
  const importers = await loadImporters();
  if (what.kind === 'pages') {
    const page = what.pages[0];
    const importer = importers.find((one) => one.id === page?.importerId);
    return page && importer ? readsInAWindow(importer, page.url) : false;
  }
  const importer = importers.find((one) => one.id === what.importerId);
  const game = what.games[0];
  return importer && game
    ? readsInAWindow(importer, game.address, game.direct ? 'map' : 'game')
    : false;
}

/** The queue, made when a job is first started. */
let engine: JobQueue | null = null;
/** The pause of each site's rules file, as learnt when one of its jobs started. */
const sitePauses = new Map<string, number>();

/** Whether the steps shown in Add are free: no session of theirs goes on. */
const shownFree = () =>
  !sessionGoing(useImport.getState().phase) && !useGameSession.getState().going;

function jobQueue(): JobQueue {
  if (engine) return engine;
  const made = new JobQueue({
    start: (id, controls) => startOne(id, controls),
    limit: () => Number(usedAdding().jobsAtOnce) || DEFAULT_JOBS_AT_ONCE,
    sitePauseMs: (site) => sitePauses.get(site) ?? RUN_PAUSE_MS,
    shownFree,
    // The site the session shown in Add reads is busy: no job of it starts beside it.
    busySites: shownSessionSites,
    now: () => Date.now(),
    onChange: (entries) => {
      set({ queue: entries });
      keepGoing(entries);
    },
  });
  engine = made;
  // When the steps of Add come free (or a session of theirs ends), the jobs waiting on them start.
  let free = shownFree();
  const look = () => {
    const now = shownFree();
    if (now === free) return;
    free = now;
    made.schedule();
  };
  useImport.subscribe(look);
  useGameSession.subscribe(look);
  return made;
}

/**
 * Keeps which jobs are in the queue (started, or waiting their turn) and
 * their places, so that Atlas knows them if it closes before they are done
 * (see {@link afterRestart}); a job back in the queue is no longer
 * "interrupted". Tells the shell how many there are.
 */
function keepGoing(entries: readonly QueueEntry[]): void {
  const places = new Map(
    entries
      .filter((entry) => entry.status === 'queued' || jobGoing(entry.status))
      .map((entry, index) => [entry.id, index] as const),
  );
  const before = get().jobs;
  const jobs = before.map((job) => {
    const place = places.get(job.id);
    if (place === undefined) {
      if (job.going === undefined) return job;
      const { going: _, ...rest } = job;
      return rest;
    }
    if (job.going === place && job.interrupted === undefined) return job;
    const { interrupted: _, ...rest } = job;
    return { ...rest, going: place };
  });
  if (jobs.some((job, index) => job !== before[index])) write(jobs);
  if (places.size !== toldGoing) {
    toldGoing = places.size;
    void desktop?.importWindow.jobsGoing(places.size).catch(() => undefined);
  }
}

/** The host of an address as the queue names sites: without `www.`. */
const siteOfAddress = (url: string): string | null => {
  try {
    return new URL(url).hostname.replace(/^www\./u, '');
  } catch {
    return null;
  }
};

/** The job in Downloads that reads the site of one of `urls` now, if any (so Add does not read it too). */
export function jobReadingSiteOf(
  urls: readonly string[],
  queue: readonly QueueEntry[] = get().queue,
): QueueEntry | null {
  const sites = new Set(urls.flatMap((url) => siteOfAddress(url) ?? []));
  return queue.find((entry) => jobGoing(entry.status) && sites.has(entry.site)) ?? null;
}

/**
 * "Add to Downloads", in Add while a job reads the same site: the pages
 * ticked become a job that starts once the site is free, and Add closes
 * the list. Nothing is read beside the job.
 */
export async function addChoiceToDownloads(): Promise<void> {
  const job = await saveChoiceAsJob({ quiet: true });
  if (!job) return;
  await startJob(job.id);
  resetImport();
  notify(
    `${await jobShownName(job)} is in Downloads: it starts when the job that reads its site now is done.`,
    'info',
    {
      action: {
        label: 'Open Downloads',
        run: () => {
          setDownloadsOpen(true);
        },
      },
    },
  );
}

/**
 * Starts a job: it joins the queue and runs as soon as its site and the
 * limit allow. Says why when it cannot run.
 */
export async function startJob(id: string): Promise<void> {
  await Promise.all([loadJobs(), loadAddingDefaults()]);
  const job = get().jobs.find((one) => one.id === id);
  if (!job) return;
  const why = await whyJobNeedsPerson(job.what);
  if (why) {
    noteRun(job.id, `Cannot run as a job. ${why}`);
    notify(`${await jobShownName(job)} cannot run as a job. ${why}`, 'error');
    return;
  }
  // Every job reads in sessions of its own: none waits for the steps of Add.
  jobQueue().add(id, siteOfJob(job.what));
}

/** Pause: a job running stops after the pages it reads, keeping the rest; one waiting is held. */
export function pauseJob(id: string): void {
  engine?.pause(id);
}

/** Resume: a paused job goes back in the queue, in its place. */
export function resumeJob(id: string): void {
  engine?.resume(id);
}

/** Start now: to the front of the queue, started even over the limit (never beside its own site's job). */
export async function startJobNow(id: string): Promise<void> {
  if (!engine?.get(id)) await startJob(id);
  engine?.startNow(id);
}

/** Moves a job one place towards the front (-1) or the back (+1) of the queue. */
export function moveJob(id: string, by: -1 | 1): void {
  engine?.step(id, by);
}

/** What a job of pages read now from Add has besides what is kept: for its session only. */
const readNowExtras = new Map<string, Pick<ReadNow, 'leftOut' | 'onEnd' | 'pageVideos'>>();

/**
 * The end of a job of pages read now from Add: paused, it stays as any job
 * (no longer "once"); otherwise the pages it did not read are kept for
 * later in Add, as a session of Add keeps them, and it leaves Downloads
 * once the queue is done with it.
 */
function endOnce(
  id: string,
  final: RunState | null,
  paused: boolean,
  onEnd: ReadNow['onEnd'],
): void {
  if (paused && final?.stopReason === 'stop') {
    write(
      get().jobs.map((job) => {
        if (job.id !== id) return job;
        const { once: _, ...rest } = job;
        return rest;
      }),
    );
    return;
  }
  void onEnd?.(final).catch(() => undefined);
  // After the queue has noted its end.
  setTimeout(() => {
    engine?.remove(id);
    write(get().jobs.filter((job) => job.id !== id));
  }, 0);
}

/**
 * Pages read now from Add (see `readNow` of `importing.ts`): a job, saved
 * and started at once, that Add shows while it is left on it. When the
 * site is busy with another job, it waits in Downloads, and Add says so.
 * False when no job can be made (the most jobs kept): Add reads them itself.
 */
async function readNowJob(read: ReadNow): Promise<boolean> {
  const job = await saveJob(
    {
      kind: 'pages',
      site: await siteOf(read.pages),
      pages: read.pages,
      ...(read.update ? { update: true } : {}),
    },
    // As Add read them before: no pack file is made at the end.
    { quiet: true, once: true, autoPack: false, ...(read.follow ? { follow: read.follow } : {}) },
  );
  if (!job) return false;
  readNowExtras.set(job.id, {
    ...(read.leftOut ? { leftOut: read.leftOut } : {}),
    ...(read.onEnd ? { onEnd: read.onEnd } : {}),
    ...(read.pageVideos !== undefined ? { pageVideos: read.pageVideos } : {}),
  });
  showJobInAdd(job.id);
  await startJobNow(job.id);
  const status = engine?.get(job.id)?.status;
  if (status !== 'running' && status !== 'needs-you') {
    showJobInAdd(null);
    resetImport();
    if (status === 'queued') {
      notify(
        `${await jobShownName(job)} waits in Downloads: another job reads its site now, and it starts when that job is done.`,
        'info',
        {
          action: {
            label: 'Open Downloads',
            run: () => {
              setDownloadsOpen(true);
            },
          },
        },
      );
    }
  }
  return true;
}

setReadNowAsJob(readNowJob);

/** The runs of the pages jobs going now, by job, for "Show its window". */
const jobRunsById = new Map<string, ImportRun>();

/**
 * "Show its window", on a job whose page wants attention: brings the page
 * window of its session to the front (a games job's is the session shown in
 * Add). Says so when no window of it is open.
 */
export async function showJobWindow(id: string): Promise<void> {
  const run = jobRunsById.get(id) ?? null;
  const shown = run ? await showSessionWindow(run) : false;
  if (!shown) notify('Its window is not open now.', 'info');
}

/** Runs one job, as the queue asks. */
function startOne(id: string, controls: JobControls): RunningJob {
  const job = get().jobs.find((one) => one.id === id);
  if (!job) throw new Error('The job is not kept any more.');
  if (job.what.kind === 'pages' && job.what.changes) {
    const first = job.what.pages[0];
    void loadImporters().then((importers) => {
      const importer = importers.find((one) => one.id === first?.importerId);
      if (importer && first) sitePauses.set(siteOfJob(job.what), sitePauseMs(importer, first.url));
    });
    return runChangesJob(job.id, job.what.changes, controls, noteRun, (run) => {
      if (run) jobRunsById.set(job.id, run);
      else jobRunsById.delete(job.id);
    });
  }
  return job.what.kind === 'pages'
    ? runPagesJob(job, job.what, controls)
    : runGamesJob(job, job.what, controls);
}

/** The pages of a job it reads now: those left from before, else all of them. */
function pagesNow(job: ImportJob, what: Extract<JobWhat, { kind: 'pages' }>): JobPage[] {
  if (!job.left || job.left.length === 0) return what.pages;
  const known = new Map(what.pages.map((page) => [pageKey(page.url), page]));
  const importerId = what.pages[0]?.importerId ?? '';
  // Pages found by links are left too: read with the importer of the job's pages.
  return job.left.map(
    (url) => known.get(pageKey(url)) ?? { url, title: titleFromAddress(url), importerId },
  );
}

/** The games of a job it reads now: those left from before, else all of them. */
function gamesNow(job: ImportJob, what: Extract<JobWhat, { kind: 'games' }>): SessionGame[] {
  if (!job.left || job.left.length === 0) return what.games;
  const left = new Set(job.left);
  const games = what.games.filter((game) => left.has(game.id));
  return games.length > 0 ? games : what.games;
}

/** What a run shows a job's queue: its page, its counts, whether it needs the person. */
export function runDiagnostics(state: RunState): {
  currentPage: string | null;
  pagesDone: number;
  pagesFound: number;
  needsYou: boolean;
  openPages: OpenPage[];
  step: string | null;
} {
  const read = (kind: string) => kind === 'added' || kind === 'failed' || kind === 'listed';
  const rewriting = state.pages.flatMap((page) =>
    page.state.kind === 'converting' && page.state.rewriting ? [page.state.rewriting] : [],
  )[0];
  return {
    step: rewriting
      ? `Writing the wiki’s kept pages again for this version of its reader: ${rewriting.done.toLocaleString('en')} of ${rewriting.total.toLocaleString('en')}.`
      : null,
    openPages: state.pages.flatMap((page): OpenPage[] =>
      page.state.kind === 'open'
        ? [
            {
              url: page.url,
              since: page.state.startedAt,
              waiting: page.state.attention === true,
              why:
                page.state.attention === true
                  ? whyItWaits({ ...page.state, now: Date.now() })
                  : null,
            },
          ]
        : [],
    ),
    currentPage: state.pages.find((page) => page.state.kind === 'open')?.url ?? null,
    pagesDone: state.pages.filter((page) => read(page.state.kind)).length,
    pagesFound: state.pages.length,
    needsYou: waitingForPerson(state),
  };
}

function runPagesJob(
  job: ImportJob,
  what: Extract<JobWhat, { kind: 'pages' }>,
  controls: JobControls,
): RunningJob {
  let run: ImportRun | null = null;
  // Set by Pause and Remove, which come while it runs.
  const asked = { pause: false, cancel: false };
  const site = siteOfJob(what);
  const pages = pagesNow(job, what);
  const reported = new Set<number>();
  /** The answers the sites gave, counted by code. */
  const answers: Record<string, number> = {};
  /** What failed in its sessions before, and the pages read when how far it got was last kept. */
  const failedBefore = job.failed ?? [];
  let keptAt = 0;
  const hooks: JobSessionHooks = {
    onRun(started) {
      run = started;
      jobRunsById.set(job.id, started);
      if (asked.cancel) cancelJobSession(started);
      else if (asked.pause) started.stop();
    },
    onChange(state) {
      state.pages.forEach((page, index) => {
        if (page.state.kind !== 'failed' || reported.has(index)) return;
        reported.add(index);
        controls.report({ error: `${page.url}: ${page.state.message}` });
      });
      const { needsYou, ...diagnostics } = runDiagnostics(state);
      controls.report({ diagnostics, needsYou });
      // Every few pages, so that a restart loses little: the pages left, those found, those failed.
      if (diagnostics.pagesDone >= keptAt + KEEP_EVERY_PAGES) {
        keptAt = diagnostics.pagesDone;
        keepProgress(job.id, pagesProgress(state, failedBefore, false));
      }
    },
    onAnswer(status) {
      answers[String(status)] = (answers[String(status)] ?? 0) + 1;
      controls.report({ diagnostics: { lastStatus: status, answers: { ...answers } } });
    },
    onWindows(count) {
      controls.report({ diagnostics: { windows: count } });
    },
  };
  const done = (async (): Promise<JobEnd> => {
    const importers = await loadImporters();
    const importer = importers.find((one) => one.id === pages[0]?.importerId);
    if (importer && pages[0]) sitePauses.set(site, sitePauseMs(importer, pages[0].url));
    const extras = readNowExtras.get(job.id);
    readNowExtras.delete(job.id);
    const final = await runJobPages(pages, {
      job: hooks,
      firstPauseMs: controls.firstPauseMs,
      ...(job.follow ? { follow: job.follow } : {}),
      ...(what.update ? { update: true } : {}),
      ...(extras?.leftOut ? { leftOut: extras.leftOut } : {}),
      ...(extras?.pageVideos !== undefined ? { pageVideos: extras.pageVideos } : {}),
      ...(job.once ? { shownJob: job.id } : {}),
    }).finally(() => {
      jobRunsById.delete(job.id);
    });
    if (job.once) endOnce(job.id, final, asked.pause, extras?.onEnd);
    if (!final) {
      noteRun(job.id, 'Not run: this app cannot read pages here.');
      return { kind: 'failed', message: 'This app cannot read pages here.' };
    }
    const kept = pagesProgress(final, failedBefore, true);
    const left = kept.left;
    keepProgress(job.id, kept);
    let text = `${runSummary(final)}.${final.stopReason ? ` ${stopReasonText(final.stopReason)}` : ''}`;
    if (final.stopReason === 'refused') {
      engine?.holdSite(site, 'Held: a job on its site was refused. Resume it when you choose.');
    }
    if (final.stopReason === null && makesPack(job)) {
      const packIds = [
        ...new Set(
          final.pages.flatMap(({ state }) => (state.kind === 'added' ? [state.packId] : [])),
        ),
      ];
      const made = await makePacks(packIds, controls);
      if (made.length > 0) text += ` Pack file written: ${made.join(', ')}.`;
    }
    noteRun(job.id, text);
    if (final.stopReason === null) return { kind: 'done', message: text };
    if (final.stopReason === 'stop' && asked.pause) {
      return { kind: 'paused', message: `Paused, ${plural(left.length, 'page', 'pages')} left.` };
    }
    return { kind: 'stopped', message: text };
  })();
  return {
    pause() {
      asked.pause = true;
      run?.stop();
    },
    cancel() {
      asked.cancel = true;
      if (run) cancelJobSession(run);
    },
    done,
  };
}

function runGamesJob(
  job: ImportJob,
  what: Extract<JobWhat, { kind: 'games' }>,
  controls: JobControls,
): RunningJob {
  const asked = { pause: false };
  const control: GamesJobControl = { stopped: false };
  /** The session of the game read now (its game page, then its pages), to stop it. */
  let run: ImportRun | null = null;
  const failedBefore = job.failed ?? [];
  let keptAt = 0;
  const answers: Record<string, number> = {};
  // Each game's page and pages are read in sessions of the job's own, beside the steps of Add.
  const hooks: JobSessionHooks = {
    onRun(started) {
      run = started;
      jobRunsById.set(job.id, started);
      if (control.stopped) started.stop();
    },
    onChange(state) {
      const { needsYou, openPages, step } = runDiagnostics(state);
      controls.report({ diagnostics: { openPages, step }, needsYou });
    },
    onAnswer(status) {
      answers[String(status)] = (answers[String(status)] ?? 0) + 1;
      controls.report({ diagnostics: { lastStatus: status, answers: { ...answers } } });
    },
    onWindows(count) {
      controls.report({ diagnostics: { windows: count } });
    },
  };
  const done = (async (): Promise<JobEnd> => {
    try {
      const importers = await loadImporters();
      const importer = importers.find((one) => one.id === what.importerId);
      const first = what.games[0];
      if (importer && first) sitePauses.set(siteOfJob(what), sitePauseMs(importer, first.address));
      const session = await runGamesJobSession(
        {
          importerId: what.importerId,
          importerTitle: what.importerTitle,
          site: what.site,
          catalogue: what.catalogue,
          system: what.system,
          games: gamesNow(job, what),
        },
        hooks,
        control,
        (state, current) => {
          const game = state.games.find((one) => one.id === current);
          const done = Object.keys(state.results).length;
          // After each game, so that a restart loses little.
          if (done !== keptAt) {
            keptAt = done;
            keepProgress(job.id, gamesProgress(state, failedBefore));
          }
          controls.report({
            diagnostics: {
              currentPage: game?.address ?? null,
              pagesDone: Object.keys(state.results).length,
              pagesFound: state.games.length,
            },
          });
        },
      );
      const added = Object.values(session.results).flatMap((result) =>
        result.kind === 'added' && result.partial !== true ? [result.packId] : [],
      );
      keepProgress(job.id, gamesProgress(session, failedBefore));
      const left = gamesLeft(session).length;
      let text = `${plural(added.length, 'game', 'games')} added${left > 0 ? `, ${plural(left, 'game', 'games')} left` : ''}.${session.stopped ? ` ${session.stopped}` : ''}`;
      if (session.stopped === null && makesPack(job)) {
        const made = await makePacks([...new Set(added)], controls);
        if (made.length > 0) text += ` Pack file written: ${made.join(', ')}.`;
      }
      noteRun(job.id, text);
      if (session.stopped === null) return { kind: 'done', message: text };
      return asked.pause ? { kind: 'paused', message: text } : { kind: 'stopped', message: text };
    } finally {
      jobRunsById.delete(job.id);
    }
  })();
  const stop = () => {
    control.stopped = true;
    control.wake?.();
  };
  return {
    pause() {
      asked.pause = true;
      stop();
      run?.stop();
    },
    cancel() {
      stop();
      if (run) cancelJobSession(run);
    },
    done,
  };
}

// ---------------------------------------------------------------------------
// The pack file when a job is done (item 15)

/** How often the downloads are looked at while a job waits for its pictures. */
export const PICTURES_POLL_MS = 5000;
/** The longest a job waits for its pictures before it makes its pack file anyway. */
export const PICTURES_WAIT_MS = 6 * 60 * 60 * 1000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Waits until no download of the games `packIds` goes on (map images,
 * location photos, the pictures of pages), looked at every few seconds:
 * the downloads a job starts begin a moment after its pages are read, so
 * it is quiet only after two looks in a row. False when it waited
 * {@link PICTURES_WAIT_MS}.
 */
export async function downloadsQuiet(
  packIds: readonly string[],
  jobs: () => Promise<JobEntry[]>,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<boolean> {
  let quiet = 0;
  for (let waited = 0; waited < PICTURES_WAIT_MS; waited += PICTURES_POLL_MS) {
    await wait(PICTURES_POLL_MS);
    const busy = (await jobs().catch(() => [] as JobEntry[])).some(
      (entry) => packIds.includes(entry.packId) && downloadGoing(entry.job),
    );
    quiet = busy ? 0 : quiet + 1;
    if (quiet >= 2) return true;
  }
  return false;
}

/**
 * Makes the pack file of each game a job added to, in the packs folder,
 * once their pictures are downloaded: `<Game> - <Site> - <day>.atlaspack`,
 * at full detail. The names of the files written.
 */
async function makePacks(packIds: readonly string[], controls: JobControls): Promise<string[]> {
  const shell = desktop;
  if (!__ATLAS_DOWNLOADS__ || !shell || packIds.length === 0) return [];
  controls.report({
    diagnostics: { currentPage: null, step: 'Waiting for its pictures to download.' },
  });
  await downloadsQuiet(packIds, () => shell.tiles.jobs());
  const made: string[] = [];
  for (const packId of packIds) {
    controls.report({ diagnostics: { step: 'Making its .atlaspack file in the packs folder.' } });
    try {
      const file = await shell.packFiles.exportToPacks(packId, 'full', localDay());
      made.push(file.fileName);
    } catch (error) {
      controls.report({
        error: `The pack file of ${packId} was not written: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }
  controls.report({ diagnostics: { step: null } });
  return made;
}

// ---------------------------------------------------------------------------
// Several jobs at once (item 14)

/** An address offered as a job, for the person to tick. */
export interface BulkCandidate {
  url: string;
  /** Its title: the name a site's list gives it, else made from its address. */
  title: string;
  /** Its site, as the queue knows it. */
  site: string;
  /** The job it becomes: its pages (a map page, a wiki, a guide), or a game's maps; null when it cannot be one. */
  kind: 'pages' | 'games' | null;
  importerId: string | null;
  importerTitle: string | null;
  /** Why it cannot be a job, when it cannot. */
  problem: string | null;
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./u, '');
  } catch {
    return url;
  }
};

/**
 * The jobs a list of addresses would make, one an address, each with why
 * it cannot be one when it cannot: a page (a map page, a wiki or a guide)
 * becomes a job reading it (and the pages it leads to, as the person
 * chooses), a game's address a job adding the game's maps, as a site's
 * list of games adds a game. Each address once.
 */
export async function bulkCandidates(
  addresses: readonly { url: string; title?: string }[],
): Promise<BulkCandidate[]> {
  const importers = await loadImporters();
  const seen = new Set<string>();
  const out: BulkCandidate[] = [];
  for (const { url, title } of addresses) {
    const key = pageKey(url);
    if (seen.has(key)) continue;
    seen.add(key);
    const base = {
      url,
      title: (title?.trim() ?? '') === '' ? titleFromAddress(url) : title!.trim(),
      site: hostOf(url),
    };
    const refusal = refusalFor(importers, url);
    if (refusal) {
      out.push({ ...base, kind: null, importerId: null, importerTitle: null, problem: refusal });
      continue;
    }
    const reader = findReader(importers, url);
    if (!reader) {
      out.push({
        ...base,
        kind: null,
        importerId: null,
        importerTitle: null,
        problem: leftOutReason(url),
      });
      continue;
    }
    const { importer, kind } = reader;
    const named = { importerId: importer.id, importerTitle: importer.title };
    if (kind === 'catalogue') {
      out.push({
        ...base,
        ...named,
        kind: null,
        problem: 'This is a list of games: read it under “From a site’s list” and tick its games.',
      });
      continue;
    }
    const why = await needsPerson(importer, url, kind === 'game' ? 'game' : 'map');
    out.push({
      ...base,
      ...named,
      kind: why ? null : kind === 'game' ? 'games' : 'pages',
      problem: why,
    });
  }
  return out;
}

/** The jobs pasted addresses would make (see {@link bulkCandidates}). */
export function bulkFromText(text: string): Promise<BulkCandidate[]> {
  return bulkCandidates(parseAddresses(text).addresses.map((url) => ({ url })));
}

/** The sites whose own list of maps, wikis and guides (or games) this app can read. */
export async function listSites(): Promise<
  { id: string; site: string; importerTitle: string; kept: number | null; readAt: string | null }[]
> {
  await loadFindSites();
  const { sites, kept } = useFind.getState();
  return sites
    .filter((site) => site.list !== null)
    .map((site) => ({
      id: site.id,
      site: site.site,
      importerTitle: site.importerTitle,
      kept: kept[site.id]?.entries.length ?? null,
      readAt: kept[site.id]?.readAt ?? null,
    }));
}

/**
 * The jobs of a site's own list: read once with the steps that read it when
 * a game is looked for by its name (and kept), or as kept already when
 * `again` is false. Null when it could not be read: `problem` says why.
 */
export async function bulkFromList(
  siteId: string,
  again = false,
): Promise<{ candidates: BulkCandidate[] } | { problem: string }> {
  await loadFindSites();
  if (again || !useFind.getState().kept[siteId]) {
    const asked = await askSite(siteId, 'list', { quiet: true });
    if (asked.cancelled) return { problem: 'Reading the list was stopped.' };
  }
  const state = useFind.getState();
  const list = state.kept[siteId];
  if (!list) return { problem: state.failed[siteId] ?? 'The site’s list could not be read.' };
  return {
    candidates: await bulkCandidates(
      list.entries.map((entry) => ({ url: entry.address, title: entry.name })),
    ),
  };
}

/** The job of one address offered. */
function whatOf(candidate: BulkCandidate): JobWhat | null {
  if (!candidate.kind || !candidate.importerId) return null;
  const site = candidate.importerTitle ?? candidate.site;
  if (candidate.kind === 'pages') {
    return {
      kind: 'pages',
      site: candidate.site,
      pages: [{ url: candidate.url, title: candidate.title, importerId: candidate.importerId }],
    };
  }
  const game: SessionGame = {
    id: pageKey(candidate.url),
    name: candidate.title,
    address: candidate.url,
    direct: false,
  };
  return {
    kind: 'games',
    importerId: candidate.importerId,
    importerTitle: site,
    site: candidate.site,
    catalogue: candidate.url,
    system: '',
    games: [game],
  };
}

/**
 * Makes a job of each address ticked, named by its title, and starts them
 * when `start`: jobs on different sites run at once, those on one site one
 * after another. How many were made.
 */
export async function addBulkJobs(
  ticked: readonly BulkCandidate[],
  options: { follow: FollowLinks; autoPack: boolean; start: boolean },
): Promise<number> {
  await loadJobs();
  const made: ImportJob[] = [];
  for (const candidate of ticked) {
    const what = whatOf(candidate);
    if (!what) continue;
    const job = await saveJob(what, {
      ...(what.kind === 'pages' ? { follow: options.follow } : {}),
      autoPack: options.autoPack,
      quiet: true,
    });
    if (!job) break;
    renameJob(job.id, `${candidate.site}: ${candidate.title}`);
    made.push(job);
  }
  if (made.length > 0) {
    notify(
      `${plural(made.length, 'job', 'jobs')} made${options.start ? ' and started' : ''}. They are listed in Downloads.`,
      'info',
    );
  }
  if (options.start) for (const job of made) await startJob(job.id);
  return made.length;
}

// ---------------------------------------------------------------------------
// "Check for changes" (see `importChanges.ts`)

/**
 * "Check for changes" on imports: a job of Downloads for each site, which
 * checks its games one after the other and reads only what changed. A job
 * of the same site kept from an earlier check is used again. Says what it
 * started, and what it could not check; the number of jobs started.
 */
export async function checkForChanges(packIds?: readonly string[]): Promise<number> {
  await loadJobs();
  const games = await checkableGames(packIds);
  const checkable = games.filter((game) => game.way !== 'browse');
  if (checkable.length === 0) {
    notify(
      games.length > 0
        ? 'These games are read only as you browse their sites, so Atlas cannot check them for changes.'
        : packIds?.length === 1
          ? 'This game was not read from a site Atlas can check for changes.'
          : 'None of your games was read from a site Atlas can check for changes.',
      'error',
    );
    return 0;
  }
  const bySite = new Map<string, typeof checkable>();
  for (const game of checkable) bySite.set(game.site, [...(bySite.get(game.site) ?? []), game]);
  let started = 0;
  for (const [site, ofSite] of bySite) {
    const what: JobWhat = {
      kind: 'pages',
      site,
      pages: ofSite.map((game) => ({
        url: game.start,
        title: game.title,
        importerId: game.importerId,
      })),
      changes: { packIds: ofSite.map((game) => game.packId) },
    };
    const kept = get().jobs.find(
      (job) =>
        job.what.kind === 'pages' &&
        job.what.changes !== undefined &&
        siteOfJob(job.what) === site &&
        job.going === undefined,
    );
    let id = kept?.id ?? null;
    if (kept) {
      write(
        get().jobs.map((job) =>
          job.id === kept.id ? { ...job, what, updatedAt: new Date().toISOString() } : job,
        ),
      );
    } else {
      const job = await saveJob(what, { quiet: true, autoPack: false });
      id = job?.id ?? null;
    }
    if (!id) continue;
    await startJob(id);
    started++;
  }
  if (started > 0) {
    const every = checkable.some((game) => game.way === 'every-page');
    notify(
      `${checkable.length === 1 ? `Checking ${checkable[0]!.title}` : `Checking ${plural(checkable.length, 'game', 'games')}`} for changes in Downloads.${every ? ` ${EVERY_PAGE_WARNING}` : ''}`,
      'info',
      {
        action: {
          label: 'Open Downloads',
          run: () => {
            setDownloadsOpen(true);
          },
        },
      },
    );
  }
  return started;
}
