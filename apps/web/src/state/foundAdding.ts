import { findReader, type FoundHolds } from '@atlas/importer-api';
import { create } from 'zustand';
import { usedAdding } from './addingDefaults';
import { refreshInLibrary, tickFound, type FoundGame, type FoundSource } from './findSources';
import { showUnderOneTitle, type TitleMatch } from './gameGroups';
import {
  addingOver,
  loadImporters,
  onCloseAdding,
  showFind,
  sitePauseMs,
  submitAddresses,
  useImport,
  type ImportPhase,
} from './importing';
import { RUN_PAUSE_MS } from './importRun';
import { useAtlas } from './store';

/**
 * "Add the ticked": the sources the person ticked among what was found for
 * a game's name (`findSources.ts`), added one after another, each through
 * the steps that exist for its address, as if it had been pasted alone (a
 * game's page lists its maps, a wiki's start page lists its pages, a site
 * read in a way of its own asks as it always does). The default settings
 * of adding count in those steps, so they ask as little as they can; the
 * person still ticks the maps or pages of a source, unless the defaults
 * say to add everything listed.
 *
 * A source is over when its steps end: what was added, a failure, or the
 * person going back without adding. The next starts after the pause its
 * site's rules file sets, as written (the app's own only when no file
 * sets one, see {@link pauseBefore}); a
 * refusal or a person check stops them all, as it stops a session.
 * "Done" stops them too. When they are over, the sources of each game
 * are shown under one title, unless the defaults keep them apart.
 */

export type SourceState = 'waiting' | 'going' | 'added' | 'skipped' | 'failed';

export interface QueuedSource {
  key: string;
  /** The game it was found for. */
  gameKey: string;
  gameName: string;
  /** Its own name: the entry's title, else the game's name. */
  name: string;
  holds: FoundHolds;
  site: string;
  address: string;
  /** The game here it is in already, when it was. */
  inLibrary: string | null;
  state: SourceState;
  message?: string;
  /** The games it added to. */
  packIds: string[];
}

export interface FoundAddingState {
  sources: QueuedSource[];
  going: boolean;
  /** Why it stopped before the end, when it did. */
  stopped: string | null;
  /** The next source starts at this time (ms), during the pause. */
  nextAt: number | null;
  /** What came of showing each game's sources under one title, by game key. */
  titles: Record<string, TitleMatch>;
  /** All sources are over. */
  done: boolean;
}

export const useFoundAdding = create<FoundAddingState>()(() => ({
  sources: [],
  going: false,
  stopped: null,
  nextAt: null,
  titles: {},
  done: false,
}));

const get = useFoundAdding.getState;
const set = useFoundAdding.setState;

/** What came of a source, once its steps are over; null while they are not. */
export type Settled =
  | { kind: 'added'; packIds: string[] }
  | { kind: 'failed'; message: string; refused: boolean }
  | { kind: 'skipped' };

/** Whether the steps of adding one address are over in this phase, and what came of them. */
export function settledIn(
  phase: ImportPhase,
  before: ReadonlySet<string>,
  now: readonly string[],
): Settled | null {
  const added = now.filter((id) => !before.has(id));
  switch (phase.kind) {
    case 'done':
      return { kind: 'added', packIds: [phase.packId] };
    case 'run': {
      if (phase.run.status === 'running') return null;
      const packIds = [
        ...new Set(
          phase.run.pages.flatMap(({ state }) => (state.kind === 'added' ? [state.packId] : [])),
        ),
      ];
      if (packIds.length > 0) return { kind: 'added', packIds };
      const failed = phase.run.pages.find(({ state }) => state.kind === 'failed')?.state;
      return {
        kind: 'failed',
        message: failed?.kind === 'failed' ? failed.message : 'Nothing was added from this source.',
        refused: phase.run.stopReason === 'refused',
      };
    }
    case 'failed':
      return { kind: 'failed', message: phase.message, refused: phase.refused === true };
    case 'browse':
      return phase.ended ? { kind: 'added', packIds: added } : null;
    case 'games':
      return phase.step === 'done' ? { kind: 'added', packIds: added } : null;
    case 'idle':
    case 'find':
      return { kind: 'skipped' };
    default:
      return null;
  }
}

/** The sources to add, in the order of what was found: game by game. */
export function queueOf(games: readonly FoundGame[], ticked: readonly string[]): QueuedSource[] {
  const chosen = new Set(ticked);
  return games.flatMap((game) =>
    game.sources
      .filter((source) => chosen.has(source.key))
      .map((source: FoundSource) => ({
        key: source.key,
        gameKey: game.key,
        gameName: game.name,
        name: source.entry.title ?? source.entry.name,
        holds: source.entry.holds,
        site: source.site,
        address: source.entry.address,
        inLibrary: source.inLibrary,
        state: 'waiting' as const,
        packIds: [],
      })),
  );
}

let wake: (() => void) | null = null;
let lastEnd = 0;

function pause(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  set({ nextAt: Date.now() + ms });
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      wake = null;
      set({ nextAt: null });
      resolve();
    }
    wake = done;
  });
}

const libraryIds = () => useAtlas.getState().library?.packs.map((pack) => pack.id) ?? [];

/** Waits until the steps of adding one address are over. */
function settled(before: ReadonlySet<string>): Promise<Settled> {
  return new Promise<Settled>((resolve) => {
    const check = (phase: ImportPhase) => {
      const result = settledIn(phase, before, libraryIds());
      if (!result) return false;
      stop();
      resolve(result);
      return true;
    };
    const stop = useImport.subscribe((state, previous) => {
      if (state.phase !== previous.phase) check(state.phase);
    });
    // Stopped meanwhile ("Done"): what is open now goes on, and is not waited for.
    stopWaiting = () => {
      stop();
      resolve({ kind: 'skipped' });
    };
    check(useImport.getState().phase);
  });
}

let stopWaiting: (() => void) | null = null;

/** "Add the ticked": adds the ticked sources one after another (see the top of this file). */
export async function addFound(
  games: readonly FoundGame[],
  ticked: readonly string[],
): Promise<void> {
  if (get().going) return;
  const sources = queueOf(games, ticked);
  if (sources.length === 0) return;
  set({ sources, going: true, stopped: null, titles: {}, done: false, nextAt: null });
  closed = false;
  const update = (key: string, patch: Partial<QueuedSource>) => {
    set({ sources: get().sources.map((one) => (one.key === key ? { ...one, ...patch } : one)) });
  };
  try {
    for (const source of sources) {
      if (!get().going) break;
      if (lastEnd > 0) await pause(lastEnd + (await pauseBefore(source.address)) - Date.now());
      if (!get().going) break;
      update(source.key, { state: 'going' });
      const before = new Set(libraryIds());
      // Its steps start as if its address had been pasted alone; the name stays in the box.
      useImport.setState({ phase: { kind: 'idle' } });
      const ending = settledAfterStart(before, source.address);
      const result = await ending;
      // Its last step shown (the game of the map added, say), before the next starts.
      if (get().going) await addingOver();
      lastEnd = Date.now();
      if (result.kind === 'added') {
        update(source.key, { state: 'added', packIds: result.packIds });
      } else if (result.kind === 'skipped') {
        update(source.key, { state: get().going ? 'skipped' : 'waiting' });
      } else {
        update(source.key, { state: 'failed', message: result.message });
        if (result.refused) {
          set({
            stopped:
              'A site’s answer stopped this app, so it read no more sources: the source it stopped at says what the site answered. The ones left are still ticked.',
          });
          break;
        }
      }
    }
  } finally {
    const going = get().going;
    set({ going: false, nextAt: null });
    if (going || get().sources.some((one) => one.state === 'added')) await finish();
  }
}

/**
 * The pause before a source's address is read: the one its site's rules
 * file sets, as written, with no floor; the app's own ({@link RUN_PAUSE_MS})
 * only when no file sets one, or when no importer of this app reads it.
 */
export async function pauseBefore(address: string): Promise<number> {
  const importers = await loadImporters().catch(() => []);
  const reader = findReader(importers, address);
  return reader ? sitePauseMs(reader.importer, address) : RUN_PAUSE_MS;
}

/** Starts a source's steps, then waits for them to be over. */
async function settledAfterStart(before: ReadonlySet<string>, address: string): Promise<Settled> {
  const ending = new Promise<Settled>((resolve) => {
    // Waiting starts once the steps have begun: the phase before them is not theirs.
    void submitAddresses(address).then(() => {
      void settled(before).then(resolve);
    });
  });
  return ending;
}

/**
 * When the sources are over: those of each game are shown under one
 * title, with the games here they were found in, unless the default
 * settings of adding keep them apart; then what was found shows again.
 */
async function finish(): Promise<void> {
  const titles: Record<string, TitleMatch> = {};
  if (usedAdding().oneTitle) {
    const byGame = new Map<string, { name: string; ids: string[] }>();
    for (const source of get().sources) {
      const ids = [...source.packIds, ...(source.inLibrary ? [source.inLibrary] : [])];
      if (ids.length === 0 || (source.state !== 'added' && !source.inLibrary)) continue;
      const game = byGame.get(source.gameKey) ?? { name: source.gameName, ids: [] };
      game.ids.push(...ids);
      byGame.set(source.gameKey, game);
    }
    for (const [key, game] of byGame) {
      const added = get().sources.some((one) => one.gameKey === key && one.state === 'added');
      if (!added || new Set(game.ids).size < 2) continue;
      titles[key] = await showUnderOneTitle(game.ids, game.name);
    }
  }
  await refreshInLibrary().catch(() => undefined);
  // What was added is ticked no more; what is left stays ticked, to add again.
  tickFound(
    get()
      .sources.filter((one) => one.state === 'added')
      .map((one) => one.key),
    false,
  );
  set({ titles, done: true });
  // After Done, the steps of adding stay closed.
  const phase = useImport.getState().phase;
  if (!closed && phase.kind !== 'waiting' && phase.kind !== 'converting') showFind();
}

/** Stops after the source whose steps are open now; the steps open go on by themselves. */
export function stopFound(): void {
  if (!get().going) return;
  set({
    going: false,
    stopped: 'You stopped adding the ticked sources. The ones left are still ticked.',
  });
  wake?.();
  stopWaiting?.();
}

/** Forgets the sources added, once their summary is read. */
export function closeFound(): void {
  if (get().going) return;
  set({ sources: [], stopped: null, titles: {}, done: false });
}

/** "Done" was pressed while the sources were added. */
let closed = false;

// "Done" leaves the steps of adding: the sources left are not added.
onCloseAdding(() => {
  if (get().going) closed = true;
  stopFound();
});
