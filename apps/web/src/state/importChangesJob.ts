import { pageKey, type FetchedPage } from '@atlas/importer-api';
import { desktop, type StoredPage } from '../desktop';
import { followFor, loadAddingDefaults, usedAdding } from './addingDefaults';
import {
  BROWSE_ONLY_CHECK,
  changesLine,
  changesWayFor,
  checkGame,
  keepChanges,
  wayWords,
  type ChangesFound,
  type ChangesWay,
} from './importChanges';
import {
  cancelJobSession,
  changesAsker,
  changesWayOf,
  holdFetchedPages,
  loadImporters,
  readContentsForChanges,
  runJobPages,
  wikiSiteOf,
  wikiSourceOf,
  type JobSessionHooks,
} from './importing';
import type { ImportRun } from './importRun';
import type { JobControls, JobEnd, RunningJob } from './jobQueue';
import { flushPageMarks, loadPageMarks, notePageMark, pageHash } from './pageValidators';
import { useAtlas } from './store';
import { loadWikiNotes } from './wikiNotes';

/**
 * The job of "Check for changes" (see `importChanges.ts`): the games of one
 * site, checked one after the other in sessions of the job's own, in the
 * job queue of Downloads, as any job of that site.
 */

/** The games a job of "Check for changes" checks. */
export interface ChangesJob {
  packIds: string[];
}

/** Whether a value kept with a job is what a job of "Check for changes" checks. */
export function isChangesJob(value: unknown): value is ChangesJob {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as ChangesJob).packIds) &&
    (value as ChangesJob).packIds.length > 0 &&
    (value as ChangesJob).packIds.every((id) => typeof id === 'string')
  );
}

/** A game that can be checked: what it was read from. */
export interface CheckableGame {
  packId: string;
  title: string;
  importerId: string;
  importerTitle: string;
  /** Where reading it starts (its contents, else its last page): the job's address. */
  start: string;
  /** The site, as the job queue names sites: the host without `www.`. */
  site: string;
  /** How it can be checked; `browse` when it cannot. */
  way: ChangesWay | 'browse';
}

/** The games of the Library that "Check for changes" can check: wikis and guides read from a site. */
export async function checkableGames(packIds?: readonly string[]): Promise<CheckableGame[]> {
  const packs = useAtlas.getState().library?.packs ?? [];
  const importers = await loadImporters().catch(() => []);
  const games: CheckableGame[] = [];
  for (const pack of packs) {
    if (packIds && !packIds.includes(pack.id)) continue;
    if (!pack.imported || pack.packFile) continue;
    // Only a wiki is checked: a map game is read again with "Update" as before.
    if (!(await wikiSiteOf(pack.id).catch(() => null))) continue;
    const source = await wikiSourceOf(pack.id).catch(() => null);
    const importer = importers.find((one) => one.id === source?.importerId);
    if (!source || !importer) continue;
    let site: string;
    try {
      site = new URL(source.start).hostname.replace(/^www\./u, '');
    } catch {
      continue;
    }
    const how = await changesWayOf(importer, source.start);
    games.push({
      packId: pack.id,
      title: pack.title,
      importerId: importer.id,
      importerTitle: importer.title,
      start: source.start,
      site,
      way: changesWayFor(importer, how.way, how.ways, source.start),
    });
  }
  return games;
}

/** The hash of a page kept with a game, as a check compares it (see `checkGame`). */
async function storedHash(
  packId: string,
  importerId: string,
  page: StoredPage,
  way: ChangesWay,
): Promise<string | null> {
  const kept = await desktop?.library.importSource(packId, importerId, page.key).catch(() => null);
  if (!kept) return null;
  if (way === 'every-page') return pageHash(kept.data);
  try {
    const data = JSON.parse(kept.data) as { fetched?: FetchedPage[] };
    const first = data.fetched?.[0];
    return typeof first?.text === 'string' ? await pageHash(first.text) : null;
  } catch {
    return null;
  }
}

/** What stops a job of "Check for changes", as Pause and Remove ask. */
interface Asked {
  pause: boolean;
  cancel: boolean;
}

/** Checks one game, in the job's sessions: what it found, kept and logged. */
async function checkOne(
  packId: string,
  hooks: JobSessionHooks,
  controls: JobControls,
  asked: Asked,
): Promise<ChangesFound | { packId: string; problem: string }> {
  const shell = desktop;
  if (!shell) return { packId, problem: 'This app cannot read pages here.' };
  const source = await wikiSourceOf(packId);
  const importer = (await loadImporters()).find((one) => one.id === source?.importerId);
  if (!source || !importer?.fetch) {
    return {
      packId,
      problem: 'It was not read from a site this app can check, or its importer is not here now.',
    };
  }
  const how = await changesWayOf(importer, source.start);
  const known = await shell.library.importSourceList(packId, importer.id);
  const way = changesWayFor(importer, how.way, how.ways, known[0]?.url);
  if (way === 'browse') {
    const found: ChangesFound = {
      packId,
      at: new Date().toISOString(),
      way: 'every-page',
      changed: [],
      new: [],
      gone: [],
      unchanged: 0,
      failed: [],
      stopped: BROWSE_ONLY_CHECK,
    };
    await keepChanges(found);
    return found;
  }
  const notes = await loadWikiNotes(importer.id);
  // What its contents listed when last read: the titles of its pages, and which pages are new.
  const titles = new Map<string, string>();
  for (const contents of Object.values(notes.contents)) {
    for (const page of contents.pages) titles.set(pageKey(page.url), page.title);
  }
  const listedBefore = new Set<string>(
    source.address
      ? (notes.contents[pageKey(source.address)]?.pages ?? []).map((page) => pageKey(page.url))
      : [],
  );
  await loadAddingDefaults().catch(() => undefined);
  const follow = followFor(notes.follow, usedAdding().follow);
  const stopped = () => asked.pause || asked.cancel;
  const asker = changesAsker(importer, source.start, hooks, stopped);
  try {
    const found = await checkGame(
      {
        packId,
        importer,
        way,
        conditional: how.conditional,
        known,
        titles,
        leftOut: new Set(notes.leftOut),
        marks: await loadPageMarks(importer.id),
        contents: source.address,
        listedBefore,
      },
      {
        ask: (address, conditions) => asker.ask(address, conditions),
        storedHash: (page, as) => storedHash(packId, importer.id, page, as),
        readContents: (address) => readContentsForChanges(importer.id, address, hooks),
        readPages: (pages, prefetched, onMark) =>
          runJobPages(
            pages.map((page) => ({ url: page.url, title: page.title, importerId: importer.id })),
            {
              job: hooks,
              update: true,
              follow,
              firstPauseMs: controls.firstPauseMs,
              prefetched,
              onMark,
            },
          ),
        keepMark: (mark) => {
          notePageMark(importer.id, mark);
        },
        stopped,
        progress: (text) => {
          controls.report({ diagnostics: { step: text } });
        },
      },
    );
    await flushPageMarks();
    await keepChanges(found);
    void shell.importWindow
      .report({
        importerId: importer.id,
        outcome: 'changes-checked',
        packId,
        changes: {
          changed: found.changed.length,
          new: found.new.length,
          gone: found.gone.length,
          unchanged: found.unchanged,
          failed: found.failed.length,
        },
        message: `${wayWords(found.way)}${found.stopped ? ` ${found.stopped}` : ''}`,
      })
      .catch(() => undefined);
    return found;
  } finally {
    asker.end();
  }
}

/** The line a job of "Check for changes" leaves in Downloads. */
export function changesJobLine(
  results: readonly (ChangesFound | { packId: string; problem: string })[],
  titleOf: (packId: string) => string,
): string {
  return results
    .map((result) =>
      'problem' in result
        ? `${titleOf(result.packId)}: not checked. ${result.problem}`
        : `${titleOf(result.packId)}: ${changesLine(result)}.${result.stopped ? ` ${result.stopped}` : ''}`,
    )
    .join(' ');
}

/**
 * Runs a job of "Check for changes", as the queue asks: its games one
 * after the other. `noteRun` keeps the line it leaves in Downloads.
 */
export function runChangesJob(
  jobId: string,
  what: ChangesJob,
  controls: JobControls,
  noteRun: (jobId: string, text: string) => void,
  onRun: (run: ImportRun | null) => void,
): RunningJob {
  const asked: Asked = { pause: false, cancel: false };
  let run: ImportRun | null = null;
  const answers: Record<string, number> = {};
  const hooks: JobSessionHooks = {
    onRun(started) {
      run = started;
      onRun(started);
      if (asked.cancel) cancelJobSession(started);
      else if (asked.pause) started.stop();
    },
    onChange(state) {
      const read = state.pages.filter((page) =>
        ['added', 'failed', 'listed'].includes(page.state.kind),
      ).length;
      controls.report({
        diagnostics: {
          pagesDone: read,
          pagesFound: state.pages.length,
          currentPage: state.pages.find((page) => page.state.kind === 'open')?.url ?? null,
        },
      });
    },
    onAnswer(status) {
      answers[String(status)] = (answers[String(status)] ?? 0) + 1;
      controls.report({ diagnostics: { lastStatus: status, answers: { ...answers } } });
    },
    onWindows(count) {
      controls.report({ diagnostics: { windows: count } });
    },
  };
  const titleOf = (packId: string) =>
    useAtlas.getState().library?.packs.find((pack) => pack.id === packId)?.title ?? packId;
  const done = (async (): Promise<JobEnd> => {
    const release = holdFetchedPages();
    const results: (ChangesFound | { packId: string; problem: string })[] = [];
    try {
      for (const packId of what.packIds) {
        if (asked.pause || asked.cancel) break;
        try {
          results.push(await checkOne(packId, hooks, controls, asked));
        } catch (error) {
          results.push({
            packId,
            problem: error instanceof Error ? error.message : String(error),
          });
        }
        run = null;
        onRun(null);
      }
    } finally {
      release();
    }
    const text = changesJobLine(results, titleOf) || 'Nothing was checked.';
    noteRun(jobId, text);
    if (asked.pause)
      return { kind: 'paused', message: 'Paused. Resume checks again from the start.' };
    const refused = results.find(
      (result) => 'stopped' in result && result.stopped && result.stopped !== 'You stopped it.',
    );
    if (refused) return { kind: 'stopped', message: text };
    return { kind: 'done', message: text };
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
