import {
  buildProgressFile,
  emptyTwinProfiles,
  planFileMerge,
  planRestore,
  progressFileSummary,
  readProgressFile,
  writeProgressFile,
  type WriteBatch,
} from '@atlas/core';
import { desktop, type ProgressFileBackup } from '../desktop';
import { notify, provideProgressFileSync, reloadShownProgress } from './actions';
import { clock, onProgressWrite, progressStore, saveWaits } from './services';
import { useAtlas, type AtlasState } from './store';

/**
 * Each game's progress kept as a file in the maps folder
 * (`<game id>.progress.json`, see `progressFile.ts` in core and
 * `progressfile.rs` in the shell), with dated backups, in the desktop and
 * Android apps. The app's own storage (IndexedDB) stays the working copy:
 *
 * - before a game's progress is read (a game shown), the file is merged in
 *   (newest change wins, deletions included), so what another app that
 *   shares the maps folder wrote is there;
 * - a moment after progress, profiles or presets change, and at once when
 *   the window is hidden or closed, the game's records are handed to the
 *   shell, which merges them with the file under a lock both apps honour,
 *   writes it and hands the result back, which is merged in here too;
 * - when the window comes back to the front, the file of the game shown is
 *   merged in again, and what changed is shown.
 *
 * A file that cannot be read is kept aside by the shell and said here; a
 * file a newer Atlas wrote is read and not written. In a browser, and with
 * an older shell, nothing of this happens: progress stays in the app's own
 * storage, as before.
 */

/** Whether progress is kept as files here. */
export function progressFileOffered(state: Pick<AtlasState, 'app'> = useAtlas.getState()): boolean {
  return desktop !== null && state.app?.progressFile === true;
}

const SAVE_DELAY_MS = 1500;
const RETRY_MS = 5000;

/** Games whose records changed since their file was last written. */
const dirty = new Set<string>();
/** The game each profile is of, as far as known, for writes of progress rows. */
const gameOfProfile = new Map<string, string>();
/** One merge at a time. */
let chain: Promise<unknown> = Promise.resolve();
let timer: number | undefined;
/** Writes made by merging a file in: they are in the file already. */
let quiet = 0;
/** Games deleted with their progress: no file is written for them until one is shown again. */
const forgotten = new Set<string>();
/** Games whose newer file was said this session. */
const saidNewer = new Set<string>();
/** The last problem said, so a repeat is not said again until it works. */
let saidProblem: string | null = null;

function queued<T>(work: () => Promise<T>): Promise<T> {
  const run = chain.then(work, work);
  chain = run.catch(() => undefined);
  return run;
}

function savedBy(): string | undefined {
  const app = useAtlas.getState().app;
  return app ? `${app.name} ${app.version}` : undefined;
}

const titleOf = (gameId: string) =>
  useAtlas.getState().catalog.find((entry) => entry.id === gameId)?.title ?? gameId;

/** Writes records without marking their game as changed: they came from the file. */
async function writeQuietly(batch: WriteBatch): Promise<void> {
  quiet++;
  try {
    await progressStore().write(batch);
  } finally {
    quiet--;
  }
}

/**
 * Merges a game's records with its file, both ways (see the top of this
 * file). Whether anything came in from the file.
 */
async function syncNow(gameId: string, forceBackup = false): Promise<boolean> {
  const bridge = desktop;
  if (!bridge || !progressFileOffered() || forgotten.has(gameId)) return false;
  const store = progressStore();
  const before = await store.snapshot();
  for (const profile of before.profiles) gameOfProfile.set(profile.id, profile.gameId);
  const text = writeProgressFile(buildProgressFile(before, gameId, new Date(), savedBy()));
  dirty.delete(gameId);
  const synced = await bridge.progressFile.sync(gameId, text, forceBackup);
  if (synced.setAside) {
    notify(
      `The progress file of ${titleOf(gameId)} could not be read, so it was kept aside in the Maps folder as ${synced.setAside}, and a new one was written from the progress in this app.`,
      'error',
    );
  }
  if (synced.newer && !saidNewer.has(gameId)) {
    saidNewer.add(gameId);
    notify(
      `The progress file of ${titleOf(gameId)} was saved by a newer version of Atlas. Its marks are read here, but the file is changed only there.`,
      'error',
    );
  }
  const read = readProgressFile(synced.contents);
  if (!read.ok || read.gameId !== gameId) return false;
  const merge = planFileMerge(await store.snapshot(), read.records);
  if (merge.changed === 0) return false;
  await writeQuietly(merge.batch);
  if (merge.newProfiles.length > 0) {
    // Two apps that each made a first profile of the game: the empty one goes.
    const twins = emptyTwinProfiles(await store.snapshot(), gameId, clock());
    if (twins.length > 0) await store.write({ profiles: twins });
  }
  return true;
}

/** Says a problem with the file once, until a write works again. */
function sayProblem(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  if (saidProblem === message) return;
  saidProblem = message;
  notify(
    `Your progress is saved in this app, but its file in the Maps folder could not be written: ${message}`,
    'error',
  );
}

/** Merges a game's file in and shows what came, when it is the game shown. Never fails. */
export function syncProgressFile(gameId: string, forceBackup = false): Promise<boolean> {
  if (!progressFileOffered()) return Promise.resolve(false);
  return queued(async () => {
    try {
      const changed = await syncNow(gameId, forceBackup);
      saidProblem = null;
      if (changed) await reloadShownProgress(gameId);
      return changed;
    } catch (error) {
      dirty.add(gameId);
      sayProblem(error);
      return false;
    }
  });
}

/** Writes the files of the games changed, now, after any merge under way. */
export function flushProgressFiles(): Promise<void> {
  window.clearTimeout(timer);
  timer = undefined;
  const games = [...dirty];
  if (games.length === 0) {
    void chain.then(() => {
      if (timer === undefined && dirty.size === 0) saveWaits('progressFile', false);
    });
    return chain.then(() => undefined);
  }
  return Promise.all(games.map((gameId) => syncProgressFile(gameId))).then(() => {
    if (dirty.size > 0) {
      // A write failed: tried again in a moment.
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void flushProgressFiles();
      }, RETRY_MS);
      return;
    }
    if (timer === undefined) saveWaits('progressFile', false);
  });
}

function scheduleFlush(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    void flushProgressFiles();
  }, SAVE_DELAY_MS);
  saveWaits('progressFile', true);
}

/** The games a write touched. */
async function gamesOf(batch: WriteBatch): Promise<Set<string>> {
  const games = new Set<string>();
  for (const profile of batch.profiles ?? []) {
    gameOfProfile.set(profile.id, profile.gameId);
    games.add(profile.gameId);
  }
  for (const preset of batch.presets ?? []) games.add(preset.gameId);
  const unknown = (batch.progress ?? []).filter((row) => !gameOfProfile.has(row.profileId));
  if (unknown.length > 0) {
    for (const profile of await progressStore().listProfiles(undefined, { includeDeleted: true })) {
      gameOfProfile.set(profile.id, profile.gameId);
    }
  }
  for (const row of batch.progress ?? []) {
    const game = gameOfProfile.get(row.profileId);
    if (game) games.add(game);
  }
  return games;
}

onProgressWrite((batch) => {
  if (quiet > 0 || !progressFileOffered()) return;
  saveWaits('progressFile', true);
  void gamesOf(batch).then(
    (games) => {
      for (const game of games) if (!forgotten.has(game)) dirty.add(game);
      scheduleFlush();
    },
    () => {
      saveWaits('progressFile', false);
    },
  );
});

provideProgressFileSync(async (gameId) => {
  forgotten.delete(gameId);
  await syncProgressFile(gameId);
});

/**
 * Forgets a game's file, when the person deletes the game with its
 * progress: what waits to be written is dropped, and the file and its
 * backups are deleted. Whether there was a file.
 */
export async function deleteProgressFileOf(gameId: string): Promise<boolean> {
  const bridge = desktop;
  if (!bridge || !progressFileOffered()) return false;
  forgotten.add(gameId);
  dirty.delete(gameId);
  return queued(async () => {
    dirty.delete(gameId);
    return bridge.progressFile.delete(gameId);
  });
}

// ---------------------------------------------------------------------------
// Backups

/** The backups of a game's progress file, newest first; none where there are no files. */
export async function progressBackups(gameId: string): Promise<ProgressFileBackup[]> {
  if (!desktop || !progressFileOffered()) return [];
  return desktop.progressFile.backups(gameId);
}

/** What a backup holds: its profiles with their found marks. */
export interface BackupContents {
  profiles: { id: string; name: string; marks: number }[];
  marks: number;
  savedBy: string | null;
}

async function readBackup(gameId: string, name: string) {
  if (!desktop) throw new Error('Backups are kept only in the desktop and Android apps.');
  const read = readProgressFile(await desktop.progressFile.readBackup(gameId, name));
  if (!read.ok || read.gameId !== gameId) {
    throw new Error('That backup could not be read, so Atlas cannot go back to it.');
  }
  return read;
}

/** What a backup of a game holds. */
export async function backupContents(gameId: string, name: string): Promise<BackupContents> {
  const read = await readBackup(gameId, name);
  return { ...progressFileSummary(read.records), savedBy: read.savedBy };
}

/**
 * "Go back to a backup": the game's progress becomes what the backup
 * holds (see `planRestore`). The file as it is now is kept as a backup
 * first, so going back can itself be undone by going back to that one.
 */
export async function restoreBackup(gameId: string, name: string): Promise<void> {
  const read = await readBackup(gameId, name);
  await flushProgressFiles();
  await queued(async () => {
    // What the other app wrote, in first, and the file as it is kept.
    await syncNow(gameId, true);
    const plan = planRestore(await progressStore().snapshot(), gameId, read.records, clock());
    await writeQuietly(plan.batch);
    await syncNow(gameId);
  });
  await reloadShownProgress(gameId);
}

// ---------------------------------------------------------------------------
// When the window goes and comes back

if (typeof window !== 'undefined') {
  const flush = () => {
    void flushProgressFiles();
  };
  let pulling: number | undefined;
  const pull = () => {
    // Focus and visibility often come together: one merge for both.
    window.clearTimeout(pulling);
    pulling = window.setTimeout(() => {
      const gameId = useAtlas.getState().game?.pack.manifest.gameId;
      if (gameId) void syncProgressFile(gameId);
    }, 150);
  };
  window.addEventListener('pagehide', flush);
  window.addEventListener('beforeunload', flush);
  window.addEventListener('focus', pull);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
    else pull();
  });
}
