import { progressRecordReadSchema, resolveProgress, type ProgressRecord } from '@atlas/core';
import { saveWatchers } from './services';
import { useAtlas } from './store';

/**
 * Two windows of the app on one device (the app's window and the small
 * window that stays on top, see `companion.ts`; or two tabs of a browser)
 * show the same app data: progress is kept in the storage they share, and
 * the person's own lists, locations, pages, notes, routes and links in the
 * same files. Each window tells the others what it changed, through a
 * `BroadcastChannel` (or, where a browser has none, the `storage` event),
 * so the change shows there too:
 *
 * - **progress**: the rows a window wrote (found marks and ticks), which
 *   the other takes where they are newer than its own, for the same game
 *   and profile, without writing them again;
 * - **saved**: one of the person's own things was written; the other
 *   window reads it again, unless it holds changes of its own not saved
 *   yet (which it writes after, as it always did);
 * - **game** and **profile**: the game or profile the app's window shows;
 *   the small window follows it.
 *
 * Nothing leaves the device.
 */

/** The window's part: the app's window, or the small one on top that follows it. */
export type WindowRole = 'main' | 'companion';

export type SyncMessage =
  | { kind: 'progress'; gameId: string; profileId: string; rows: ProgressRecord[] }
  | { kind: 'saved'; part: string; gameId: string }
  | { kind: 'game'; packId: string }
  | { kind: 'profile'; gameId: string; profileId: string }
  | { kind: 'hello' };

interface Envelope {
  from: string;
  role: WindowRole;
  message: SyncMessage;
}

const CHANNEL = 'atlas-windows';
/** The key whose changes carry messages where there is no `BroadcastChannel`. */
const STORAGE_KEY = 'atlas-windows';

/** This window, among the windows of the app. */
const self = Math.random().toString(36).slice(2);

/** How a window reads a message from another (see {@link startWindowSync}). */
export interface SyncHandlers {
  /** Reads one of the person's own things of a game again (`part` is the name `saveWaits` uses). */
  reload(part: string, gameId: string): void;
  /** Shows another game (the small window following the app's window). */
  showGame(packId: string): void;
  /** Shows another profile of the game shown. */
  showProfile(profileId: string): void;
}

/** Whether a message from another window is to be taken: of a form this app knows. */
export function readMessage(value: unknown): Envelope | null {
  if (typeof value !== 'object' || value === null) return null;
  const { from, role, message } = value as { from?: unknown; role?: unknown; message?: unknown };
  if (typeof from !== 'string' || (role !== 'main' && role !== 'companion')) return null;
  if (typeof message !== 'object' || message === null) return null;
  return readKnown(from, role, message as SyncMessage);
}

/** A message of a kind this app knows, its fields of the right form; null otherwise. */
function readKnown(from: string, role: WindowRole, message: SyncMessage): Envelope | null {
  const text = (key: string) => typeof (message as Record<string, unknown>)[key] === 'string';
  switch (message.kind) {
    case 'progress': {
      if (!text('gameId') || !text('profileId') || !Array.isArray(message.rows)) return null;
      const rows = message.rows.flatMap((row) => {
        const read = progressRecordReadSchema.safeParse(row);
        return read.success && read.data.profileId === message.profileId ? [read.data] : [];
      });
      return { from, role, message: { ...message, rows } };
    }
    case 'saved':
      return text('part') && text('gameId') ? { from, role, message } : null;
    case 'game':
      return text('packId') ? { from, role, message } : null;
    case 'profile':
      return text('gameId') && text('profileId') ? { from, role, message } : null;
    case 'hello':
      return { from, role, message };
    default:
      return null;
  }
}

/**
 * The rows of `incoming` that are newer than those of `rows`, laid over
 * them; `rows` itself when none is.
 */
export function mergeRows(
  rows: ReadonlyMap<string, ProgressRecord>,
  incoming: readonly ProgressRecord[],
): ReadonlyMap<string, ProgressRecord> {
  let next: Map<string, ProgressRecord> | null = null;
  for (const row of incoming) {
    const here = rows.get(row.targetId);
    if (here && here.updatedAt >= row.updatedAt) continue;
    next ??= new Map(rows);
    next.set(row.targetId, row);
  }
  return next ?? rows;
}

/** The rows of `after` that are not those of `before` (written in this window). */
export function changedRows(
  before: ReadonlyMap<string, ProgressRecord>,
  after: ReadonlyMap<string, ProgressRecord>,
): ProgressRecord[] {
  const changed: ProgressRecord[] = [];
  for (const [id, row] of after) if (before.get(id) !== row) changed.push(row);
  return changed;
}

let applying = false;

/**
 * Starts telling the other windows of the app what this one changes, and
 * taking what they change. Returns a function that stops it.
 */
export function startWindowSync(role: WindowRole, handlers: SyncHandlers): () => void {
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null;
  const send = (message: SyncMessage) => {
    const envelope: Envelope = { from: self, role, message };
    if (channel) channel.postMessage(envelope);
    else {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...envelope, at: Date.now() }));
      } catch {
        // No storage: the other window shows the change when it is shown again.
      }
    }
  };
  const take = (value: unknown) => {
    const envelope = readMessage(value);
    if (!envelope || envelope.from === self) return;
    const { message } = envelope;
    const state = useAtlas.getState();
    const gameId = state.game?.pack.manifest.gameId;
    switch (message.kind) {
      case 'progress': {
        if (!state.game || message.gameId !== gameId || message.profileId !== state.profileId) {
          return;
        }
        const rows = mergeRows(state.rows, message.rows);
        if (rows === state.rows) return;
        applying = true;
        try {
          useAtlas.setState({
            rows,
            found: resolveProgress([...rows.values()], state.game.pack.currentId),
          });
        } finally {
          applying = false;
        }
        return;
      }
      case 'saved':
        if (message.gameId === gameId) handlers.reload(message.part, message.gameId);
        return;
      case 'game':
        if (role === 'companion' && envelope.role === 'main') handlers.showGame(message.packId);
        return;
      case 'profile':
        if (
          role === 'companion' &&
          envelope.role === 'main' &&
          message.gameId === gameId &&
          message.profileId !== state.profileId
        ) {
          handlers.showProfile(message.profileId);
        }
        return;
      case 'hello':
        // A small window just opened: the app's window says what it shows.
        if (role === 'main' && envelope.role === 'companion') sayShown();
        return;
    }
  };
  const sayShown = () => {
    const { game, profileId } = useAtlas.getState();
    if (!game) return;
    send({ kind: 'game', packId: game.entry.id });
    if (profileId) {
      send({ kind: 'profile', gameId: game.pack.manifest.gameId, profileId });
    }
  };
  const onMessage = (event: MessageEvent) => {
    take(event.data);
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY || !event.newValue) return;
    try {
      take(JSON.parse(event.newValue));
    } catch {
      // Not a message of this app.
    }
  };
  if (channel) channel.addEventListener('message', onMessage);
  else window.addEventListener('storage', onStorage);

  const stopAtlas = useAtlas.subscribe((state, before) => {
    const game = state.game;
    if (!game) return;
    const gameId = game.pack.manifest.gameId;
    if (game.entry.id !== before.game?.entry.id) {
      if (role === 'main') send({ kind: 'game', packId: game.entry.id });
      return;
    }
    if (state.profileId !== before.profileId) {
      if (role === 'main' && state.profileId) {
        send({ kind: 'profile', gameId, profileId: state.profileId });
      }
      return;
    }
    if (state.rows !== before.rows && !applying && state.profileId) {
      const rows = changedRows(before.rows, state.rows);
      if (rows.length > 0) send({ kind: 'progress', gameId, profileId: state.profileId, rows });
    }
  });
  const stopSaves = saveWatchers.add((part) => {
    const gameId = useAtlas.getState().game?.pack.manifest.gameId;
    if (gameId) send({ kind: 'saved', part, gameId });
  });
  if (role === 'companion') send({ kind: 'hello' });
  return () => {
    stopAtlas();
    stopSaves();
    if (channel) {
      channel.removeEventListener('message', onMessage);
      channel.close();
    } else window.removeEventListener('storage', onStorage);
  };
}
