import { gameIdSchema } from '@atlas/schema';
import { z } from 'zod';
import {
  EXPORT_FORMAT,
  EXPORT_VERSION,
  mergeRecords,
  planImport,
  type ImportPlan,
} from './exchange';
import {
  profileSchema,
  progressKey,
  progressRecordReadSchema,
  progressRecordSchema,
  userPresetSchema,
  type Profile,
} from './records';
import type { StoreSnapshot, WriteBatch } from './store';

/**
 * The progress file of one game: `<game id>.progress.json` in the maps
 * folder, beside the game's folder, in the desktop and Android apps. It
 * holds the game's profiles, their progress rows and the game's presets,
 * tombstones included, so two copies merge record by record (the newer
 * `updatedAt` wins, a change or a deletion). The app's web storage stays
 * its working copy: the two are merged when a game is shown, when the
 * window comes back to the front, and before every write, so two apps
 * that share the maps folder (Atlas and Atlas Importer) share progress.
 *
 * Written strictly ({@link progressFileSchema}, `docs/schemas/progress-file.schema.json`),
 * read tolerantly ({@link readProgressFile}): a field this app does not
 * know is ignored, and a row it cannot read is left out of what it takes,
 * while the shell keeps it in the file. A file of a newer `version` is read
 * as far as it can be and never written over.
 */
export const PROGRESS_FILE_FORMAT = 'atlas-progress-file';
export const PROGRESS_FILE_VERSION = 1;

/** The end of a progress file's name, after the game id. */
export const PROGRESS_FILE_SUFFIX = '.progress.json';

/** The progress file as it is written. */
export const progressFileSchema = z.strictObject({
  format: z.literal(PROGRESS_FILE_FORMAT),
  version: z.literal(PROGRESS_FILE_VERSION),
  gameId: gameIdSchema,
  /** When it was last written (ISO 8601). */
  savedAt: z.iso.datetime(),
  /** The app that wrote it last, such as `Atlas 1.0.0`. */
  savedBy: z.string().min(1).max(100).optional(),
  profiles: z.array(profileSchema.strict()),
  progress: z.array(progressRecordSchema.strict()),
  presets: z.array(userPresetSchema.strict()),
});

export type ProgressFile = z.infer<typeof progressFileSchema>;

/** The records of one game in a snapshot: its profiles, their rows and its presets, tombstones included. */
export function gameRecords(snapshot: StoreSnapshot, gameId: string): StoreSnapshot {
  const profiles = snapshot.profiles.filter((p) => p.gameId === gameId);
  const ids = new Set(profiles.map((p) => p.id));
  return {
    profiles,
    progress: snapshot.progress.filter((r) => ids.has(r.profileId)),
    presets: snapshot.presets.filter((p) => p.gameId === gameId),
  };
}

/** The progress file of a game, from a snapshot of the store. */
export function buildProgressFile(
  snapshot: StoreSnapshot,
  gameId: string,
  now: Date,
  savedBy?: string,
): ProgressFile {
  const records = gameRecords(snapshot, gameId);
  const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return {
    format: PROGRESS_FILE_FORMAT,
    version: PROGRESS_FILE_VERSION,
    gameId,
    savedAt: now.toISOString(),
    ...(savedBy ? { savedBy: savedBy.slice(0, 100) } : {}),
    profiles: [...records.profiles].sort(byId),
    progress: [...records.progress].sort((a, b) => {
      const ka = progressKey(a);
      const kb = progressKey(b);
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    }),
    presets: [...records.presets].sort(byId),
  };
}

/** The text of a progress file, as it is written. */
export function writeProgressFile(file: ProgressFile): string {
  return `${JSON.stringify(progressFileSchema.parse(file), null, 1)}\n`;
}

export type ProgressFileRead =
  | {
      ok: true;
      gameId: string;
      records: StoreSnapshot;
      /** Rows, profiles and presets left out because this app cannot read them. */
      skipped: number;
      /** A newer Atlas wrote it: read as far as it can be, never written over here. */
      newer: boolean;
      savedAt: string | null;
      savedBy: string | null;
    }
  | { ok: false; error: string };

function rowsOf<T>(value: unknown, schema: z.ZodType<T>): { rows: T[]; skipped: number } {
  if (!Array.isArray(value)) return { rows: [], skipped: 0 };
  const rows: T[] = [];
  for (const item of value) {
    const read = schema.safeParse(item);
    if (read.success) rows.push(read.data);
  }
  return { rows, skipped: value.length - rows.length };
}

/**
 * Reads the text of a progress file, tolerantly. Refused (`ok: false`)
 * only when it is not a progress file at all: not JSON, another `format`,
 * no game id, or lists that are not lists.
 */
export function readProgressFile(text: string): ProgressFileRead {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/u, ''));
  } catch {
    return { ok: false, error: 'It is not valid JSON.' };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: 'It is not a progress file.' };
  }
  const file = raw as Record<string, unknown>;
  if (file.format !== PROGRESS_FILE_FORMAT) {
    return { ok: false, error: 'It is not a progress file.' };
  }
  const version = file.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { ok: false, error: 'Its version is not one Atlas knows.' };
  }
  const gameId = gameIdSchema.safeParse(file.gameId);
  if (!gameId.success) return { ok: false, error: 'It names no game.' };
  for (const list of ['profiles', 'progress', 'presets'] as const) {
    if (file[list] !== undefined && !Array.isArray(file[list])) {
      return { ok: false, error: `Its ${list} are not a list.` };
    }
  }
  const profiles = rowsOf(file.profiles, profileSchema);
  const progress = rowsOf(file.progress, progressRecordReadSchema);
  const presets = rowsOf(file.presets, userPresetSchema);
  // Only this game's records: one of another game is not this file's to give.
  const own = profiles.rows.filter((p) => p.gameId === gameId.data);
  const ids = new Set(own.map((p) => p.id));
  const rows = progress.rows.filter((r) => ids.has(r.profileId));
  const sets = presets.rows.filter((p) => p.gameId === gameId.data);
  const skipped =
    profiles.skipped +
    progress.skipped +
    presets.skipped +
    (profiles.rows.length - own.length) +
    (progress.rows.length - rows.length) +
    (presets.rows.length - sets.length);
  const textOf = (value: unknown) => (typeof value === 'string' ? value : null);
  return {
    ok: true,
    gameId: gameId.data,
    records: { profiles: own, progress: rows, presets: sets },
    skipped,
    newer: version > PROGRESS_FILE_VERSION,
    savedAt: textOf(file.savedAt),
    savedBy: textOf(file.savedBy),
  };
}

/** What merging a progress file into the store writes, and whether it brought profiles new here. */
export interface FileMerge {
  batch: Required<WriteBatch>;
  /** Records that change. */
  changed: number;
  /** Profiles the file has that the store did not. */
  newProfiles: Profile[];
}

/**
 * The records of a progress file that are newer than the store's (see
 * `mergeRecords`): what to write so the store holds the newest of both.
 */
export function planFileMerge(local: StoreSnapshot, file: StoreSnapshot): FileMerge {
  const batch = mergeRecords(local, file);
  const known = new Set(local.profiles.map((p) => p.id));
  return {
    batch,
    changed: batch.profiles.length + batch.progress.length + batch.presets.length,
    newProfiles: batch.profiles.filter((p) => !known.has(p.id) && !p.deleted),
  };
}

/**
 * When two apps each made a first profile of the same game on their own
 * (both "Playthrough 1"), merging their progress files would show two of
 * the same name. Of live profiles of one game with the same name, those
 * that were never changed (`createdAt` = `updatedAt`) and have no live
 * progress are removed (tombstones), keeping the oldest when all are
 * such. Profiles with progress are never touched.
 */
export function emptyTwinProfiles(snapshot: StoreSnapshot, gameId: string, now: number): Profile[] {
  const live = snapshot.profiles.filter((p) => p.gameId === gameId && !p.deleted);
  const used = new Set(snapshot.progress.filter((r) => !r.deleted).map((r) => r.profileId));
  const byName = new Map<string, Profile[]>();
  for (const profile of live) {
    const key = profile.name.trim().toLocaleLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), profile]);
  }
  const removed: Profile[] = [];
  for (const same of byName.values()) {
    if (same.length < 2) continue;
    const empty = same.filter((p) => !used.has(p.id) && p.createdAt === p.updatedAt);
    if (empty.length === 0) continue;
    let drop = empty;
    if (empty.length === same.length) {
      const sorted = [...empty].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
      drop = sorted.slice(1);
    }
    for (const profile of drop) removed.push({ ...profile, deleted: true, updatedAt: now });
  }
  return removed;
}

/** How many profiles and found marks a progress file holds, to show a backup. */
export function progressFileSummary(records: StoreSnapshot): {
  profiles: { id: string; name: string; marks: number }[];
  marks: number;
} {
  const marks = new Map<string, number>();
  for (const row of records.progress) {
    if (!row.deleted) marks.set(row.profileId, (marks.get(row.profileId) ?? 0) + 1);
  }
  const profiles = records.profiles
    .filter((p) => !p.deleted)
    .sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name))
    .map((p) => ({ id: p.id, name: p.name, marks: marks.get(p.id) ?? 0 }));
  return { profiles, marks: profiles.reduce((sum, p) => sum + p.marks, 0) };
}

/**
 * "Go back to a backup": the game's progress becomes what the backup
 * holds, as a whole-device import replaces it (see `planImport`): its
 * profiles and their marks, stamped `now` so they win later merges, and
 * tombstones for the game's profiles, marks and presets the backup does
 * not have. Other games are not touched.
 */
export function planRestore(
  local: StoreSnapshot,
  gameId: string,
  backup: StoreSnapshot,
  now: number,
): ImportPlan {
  const profiles = backup.profiles.filter((p) => p.gameId === gameId && !p.deleted);
  const ids = new Set(profiles.map((p) => p.id));
  return planImport(
    local,
    {
      format: EXPORT_FORMAT,
      version: EXPORT_VERSION,
      exportedAt: new Date(now).toISOString(),
      scope: 'all',
      profiles,
      progress: backup.progress.filter((r) => ids.has(r.profileId)),
      presets: backup.presets.filter((p) => p.gameId === gameId && !p.deleted),
    },
    'replace',
    now,
  );
}
