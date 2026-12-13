import {
  findImporter,
  isAllowedPageUrl,
  refusalFor,
  type AtlasImporter,
  type PictureSummary,
} from '@atlas/importer-api';

/**
 * "Add a map" with several addresses at once: reading the pasted text, and
 * the run that works through the pages one at a time. Nothing here talks to
 * the shell; `importing.ts` opens, reads and saves each page the same way
 * as a single import, and hands the outcome to the run.
 *
 * The run opens only the pages the person listed, in their order (and, in
 * a go of a wiki's pages, the pages found by their links when the person
 * chose that, after them), one at a time in the same import window, with
 * a pause between them. It never
 * retries a page. It stops when the person closes the page window or
 * presses Stop, and when two pages in a row end without their map data (a
 * site that asks a person to step in on every page, or refuses), rather than
 * opening the rest.
 */

/**
 * Addresses one run takes at most, of pages opened in the import window
 * (map pages of an importer without `fetch`). A go of the pages an importer
 * with `fetch` names (a wiki's pages, fetched or opened in a window through
 * `fetch.inWindow`) has no such limit: the person watches the count and
 * stops it when they choose. Its pages are still read one at a time with
 * the pause, never against the site's `robots.txt`, and the go stops at
 * once on a refusal and after two pages in a row without data; what it
 * did not reach is kept for later.
 */
export const MAX_RUN_ADDRESSES = 25;
/**
 * The pause after one page has been read and before the next page opens:
 * after its window closes, or, in a go whose window is kept for its pages
 * on one site, before the window moves to the next page.
 */
export const RUN_PAUSE_MS = 3000;
/**
 * The pause between two pages of a session read in the window kept for it
 * (pages an importer names through `fetch.inWindow`), where the site's
 * rules file sets no pause: after one page has been read and before the
 * window moves to the next. A pause the rules file sets is used instead.
 * Every other page with no pause in its rules waits {@link RUN_PAUSE_MS}.
 */
export const WINDOW_PAGE_PAUSE_MS = 1000;
/**
 * Pages in a row that end without their map data before the run stops,
 * where the site's rules file does not say (`reading.stopAfterNoData`).
 */
export const NO_DATA_IN_A_ROW = 2;

// ---------------------------------------------------------------------------
// The pasted text

export interface PastedAddresses {
  /** Each address once, in the order pasted. */
  addresses: string[];
  /** Exact repeats that were left out. */
  duplicates: number;
  /** More than {@link MAX_RUN_ADDRESSES} addresses. */
  tooMany: boolean;
}

/**
 * Splits pasted text into addresses: one per line, also split on spaces and
 * commas, trimmed, with exact repeats removed.
 */
export function parseAddresses(text: string): PastedAddresses {
  const seen = new Set<string>();
  const addresses: string[] = [];
  let duplicates = 0;
  for (const piece of text.split(/[\s,]+/u)) {
    const address = piece.trim();
    if (!address) continue;
    if (seen.has(address)) {
      duplicates++;
      continue;
    }
    seen.add(address);
    addresses.push(address);
  }
  return { addresses, duplicates, tooMany: addresses.length > MAX_RUN_ADDRESSES };
}

/** The message when more addresses are pasted than one run takes. */
export const tooManyMessage = (count: number) =>
  `That is ${count} addresses. This app adds at most ${MAX_RUN_ADDRESSES} pages at a time, so remove some and add them afterwards.`;

export interface CheckedAddress<T> {
  url: string;
  /** How the page was listed, when it was chosen from a game's list of pages. */
  listed?: {
    title: string;
    group?: string;
    /** The game the list of pages was of. */
    game?: string;
  };
  /** The importer that recognises the address, or null. */
  importer: T | null;
  /** Why the address is left out, when no importer recognises it. */
  problem: string | null;
}

/** Why an address in a list is left out. */
export function leftOutReason(url: string): string {
  return isAllowedPageUrl(url)
    ? 'No importer in this app recognises this address.'
    : 'This is not a web address this app can open.';
}

/** Checks each address against the importers, as a single address is checked. */
export function checkAddresses<T extends Pick<AtlasImporter, 'matches' | 'refuses'>>(
  addresses: readonly string[],
  importers: readonly T[],
): CheckedAddress<T>[] {
  return addresses.map((url) => {
    // An address an importer refuses is never opened, whoever recognises it.
    const refusal = refusalFor(importers, url);
    if (refusal) return { url, importer: null, problem: refusal };
    const importer = findImporter(importers, url);
    return { url, importer, problem: importer ? null : leftOutReason(url) };
  });
}

// ---------------------------------------------------------------------------
// The run

/** Why a page was not added. */
export type FailureCause =
  /** The page did not hand over its map data in time, or its window did not open. */
  | 'no-data'
  /** The person closed the page window. */
  | 'closed'
  /** The run was cancelled while the page was open. */
  | 'cancelled'
  /** The data could not be used or saved: the importer refused it, a bundled game, … */
  | 'other'
  /** An answer's rule stopped the session (see `answers.ts`), or the site asked to confirm the reader is a person. */
  | 'refused';

export type RunPageState =
  /** Not reached yet. */
  | { kind: 'waiting' }
  /**
   * The page is open in the import window; `measuring` once its map picture
   * is measured from the page; `attention` once the page window, kept for
   * the go, has loaded the page and asked for the person's attention
   * because the page gave no data.
   */
  | {
      kind: 'open';
      startedAt: number;
      now: number;
      waitSeconds: number;
      loading: boolean;
      measuring?: boolean;
      attention?: boolean;
      /** Read by itself, it waits to ask the site again; `note` says why (see `answers.ts`). */
      asking?: boolean;
      /**
       * Why the page gives no data yet, as the shell or the importer's
       * reader said it at the last poll (the page's own text: plain text
       * only, see `noteText` in `pageWindow.ts`); null or left out when
       * nothing said why.
       */
      note?: string | null;
    }
  /**
   * The page data is being turned into a map; `measuring` while its picture
   * is measured. `of` says when it is not a map: a page written into a game
   * of pages, or a list of pages or games being read.
   */
  | {
      kind: 'converting';
      measuring?: boolean;
      of?: 'pages' | 'list';
      /** It waits for another step changing the same game (see `packTurns.ts`). */
      waiting?: boolean;
      /**
       * The importer writes the game's kept pages again (a wiki read by an
       * earlier version of its reader): `done` of `total`.
       */
      rewriting?: { done: number; total: number };
    }
  | {
      kind: 'added';
      game: string;
      map: string;
      packId: string;
      mapId?: string;
      refreshed: boolean;
      /** The page became a checklist: its items, and rows left out. */
      checklist?: { items: number; leftOut: number };
      /** How the map's picture was sized, when the importer measured it or tried to. */
      picture?: PictureSummary;
      /** The page became a guide, read as a page. */
      guide?: boolean;
      /** Its pictures are fetched when the run is over (see `pagePictures.ts`). */
      pictures?: boolean;
      /** Its location photos are fetched when the run is over (see `mapPhotos.ts`). */
      photos?: boolean;
      /** What the importer left out of what the page lists, one sentence each (`ImportSummary.leftOut`). */
      leftOut?: string[];
    }
  /** A page that lists pages (a game page) or games was read. */
  | {
      kind: 'listed';
      game: string;
      count: number;
      other: number;
      /** A site's list or search for a game's name: `count` maps, wikis and guides. */
      found?: boolean;
    }
  | { kind: 'failed'; message: string; cause: FailureCause }
  /** The run stopped before this page. */
  | { kind: 'not-started' };

export interface RunPage {
  url: string;
  state: RunPageState;
  /** The page of the go it was found on, for a page added because that page links to it. */
  foundOn?: string;
}

export type StopReason =
  /** The person closed the page window. */
  | 'closed'
  /** The person pressed Stop. */
  | 'stop'
  /** Two pages in a row ended without their map data. */
  | 'no-data'
  /** The dialog was closed, or another import took over. */
  | 'cancelled'
  /** An answer's rule stopped the session (see `answers.ts`), or the site asked to confirm the reader is a person. */
  | 'refused'
  /** The game holds as much as one game can (the shell's limits): every page after would stop there too. */
  | 'full';

export interface RunState {
  pages: RunPage[];
  /** Addresses left out before the run, because no importer recognises them. */
  leftOut: number;
  status: 'running' | 'finished' | 'stopped';
  /** Stop was pressed: the run ends after the current page. */
  stopRequested: boolean;
  /** Between two pages. */
  pausing: boolean;
  stopReason: StopReason | null;
  /** Its pages can only become guides, so its summary counts pages, not maps. */
  guidePages?: boolean;
}

/** How one page ended, as `importing.ts` reports it. */
export type PageOutcome =
  | {
      kind: 'added';
      game: string;
      map: string;
      packId: string;
      mapId?: string;
      refreshed: boolean;
      /** The page became a checklist: its items, and rows left out. */
      checklist?: { items: number; leftOut: number };
      /** How the map's picture was sized, when the importer measured it or tried to. */
      picture?: PictureSummary;
      /** The page became a guide, read as a page. */
      guide?: boolean;
      /** Its pictures are fetched when the run is over (see `pagePictures.ts`). */
      pictures?: boolean;
      /** Its location photos are fetched when the run is over (see `mapPhotos.ts`). */
      photos?: boolean;
      /** What the importer left out of what the page lists, one sentence each (`ImportSummary.leftOut`). */
      leftOut?: string[];
    }
  /** A list was read: `count` pages (or games) the app can add, `other` it cannot yet. */
  | {
      kind: 'listed';
      game: string;
      count: number;
      other: number;
      /** A site's list or search for a game's name: `count` maps, wikis and guides. */
      found?: boolean;
    }
  /** The data could not be used or saved; the run goes on. */
  | { kind: 'failed'; message: string }
  /** No data within the wait, or the window did not open; the run goes on, unless twice in a row. */
  | { kind: 'no-data'; message: string }
  /** The person closed the page window; the run stops. */
  | { kind: 'closed'; message: string }
  /** An answer's rule stopped the session, or the site asked to confirm the reader is a person; the run stops at once. */
  | { kind: 'refused'; message: string }
  /** The run was cancelled; it stops. */
  | { kind: 'cancelled'; message: string }
  /** The game is at one of its size limits, so the page was not added; the run stops. */
  | { kind: 'full'; message: string };

export function newRun(urls: readonly string[], leftOut = 0): RunState {
  return {
    pages: urls.map((url) => ({ url, state: { kind: 'waiting' } })),
    leftOut,
    status: 'running',
    stopRequested: false,
    pausing: false,
    stopReason: null,
  };
}

/** Sets the state of one page. */
export function updatePage(run: RunState, index: number, state: RunPageState): RunState {
  return {
    ...run,
    pages: run.pages.map((page, i) => (i === index ? { ...page, state } : page)),
  };
}

/** Ends the run: pages not reached are marked as not started. */
export function endRun(run: RunState, reason: StopReason | null): RunState {
  return {
    ...run,
    pausing: false,
    status: reason ? 'stopped' : 'finished',
    stopReason: reason,
    pages: run.pages.map((page) =>
      page.state.kind === 'waiting' ? { ...page, state: { kind: 'not-started' } } : page,
    ),
  };
}

const pageState = (outcome: PageOutcome): RunPageState => {
  switch (outcome.kind) {
    case 'added': {
      const { kind: _, ...added } = outcome;
      return { kind: 'added', ...added };
    }
    case 'listed':
      return { ...outcome };
    case 'failed':
      return { kind: 'failed', message: outcome.message, cause: 'other' };
    case 'no-data':
      return { kind: 'failed', message: outcome.message, cause: 'no-data' };
    case 'closed':
      return { kind: 'failed', message: outcome.message, cause: 'closed' };
    case 'refused':
      return { kind: 'failed', message: outcome.message, cause: 'refused' };
    case 'cancelled':
      return { kind: 'failed', message: outcome.message, cause: 'cancelled' };
    case 'full':
      return { kind: 'failed', message: outcome.message, cause: 'other' };
  }
};

const isNoData = (page: RunPage | undefined) =>
  page?.state.kind === 'failed' && page.state.cause === 'no-data';

/**
 * Records how page `index` ended and decides what happens next: the run
 * stops when the window was closed or the run cancelled; when this page and
 * the one before it both ended without data and pages remain; and when Stop
 * was pressed and pages remain. Otherwise it goes on, or finishes after the
 * last page.
 */
export function settlePage(
  run: RunState,
  index: number,
  outcome: PageOutcome,
  /** Pages in a row without data before the run stops: the site's rules file's (`reading.stopAfterNoData`). */
  stopAfter: number = NO_DATA_IN_A_ROW,
): RunState {
  const next = updatePage(run, index, pageState(outcome));
  if (outcome.kind === 'closed') return endRun(next, 'closed');
  if (outcome.kind === 'cancelled') return endRun(next, 'cancelled');
  if (outcome.kind === 'refused') return endRun(next, 'refused');
  if (outcome.kind === 'full') return endRun(next, 'full');
  const last = index === next.pages.length - 1;
  if (last) return endRun(next, null);
  let inARow = 0;
  for (let i = index; i >= 0 && isNoData(next.pages[i]); i--) inARow++;
  if (inARow >= Math.max(1, stopAfter)) return endRun(next, 'no-data');
  if (next.stopRequested) return endRun(next, 'stop');
  return next;
}

/** Pages of the go that were added because a page read links to them. */
export const foundByLinks = (run: RunState): number =>
  run.pages.filter((page) => page.foundOn !== undefined).length;

/** "28 found by links", or null when the go found none. */
export function foundText(run: RunState): string | null {
  const found = foundByLinks(run);
  return found > 0 ? `${found.toLocaleString('en')} found by links` : null;
}

export interface RunCounts {
  added: number;
  refreshed: number;
  notAdded: number;
  notStarted: number;
}

export function runCounts(run: RunState): RunCounts {
  const counts: RunCounts = { added: 0, refreshed: 0, notAdded: 0, notStarted: 0 };
  for (const { state } of run.pages) {
    if (state.kind === 'added') {
      if (state.refreshed) counts.refreshed++;
      else counts.added++;
    } else if (state.kind === 'failed') counts.notAdded++;
    else if (state.kind === 'not-started' || state.kind === 'waiting') counts.notStarted++;
  }
  return counts;
}

/**
 * "4 maps added, 1 refreshed, 1 not added": the run in one line, without the
 * full stop ("pages" when checklists were added too).
 */
export function runSummary(run: RunState): string {
  const counts = runCounts(run);
  const parts: [number, string][] = [
    [counts.added, 'added'],
    [counts.refreshed, 'refreshed'],
    [counts.notAdded, 'not added'],
    [counts.notStarted, 'not started'],
  ];
  const shown = parts.filter(([count]) => count > 0);
  // A run that added checklists or guides counts pages, and so does one whose
  // pages could only become guides.
  const noun =
    run.guidePages === true ||
    run.pages.some(
      ({ state }) =>
        state.kind === 'added' && (state.checklist !== undefined || state.guide === true),
    )
      ? ['page', 'pages']
      : ['map', 'maps'];
  return shown
    .map(([count, what], i) =>
      i === 0 ? `${count} ${count === 1 ? noun[0] : noun[1]} ${what}` : `${count} ${what}`,
    )
    .join(', ');
}

/** The page open now is waiting for the person in the page window (see `RunPageState`). */
export const waitingForPerson = (run: RunState): boolean =>
  run.status === 'running' &&
  run.pages.some((page) => page.state.kind === 'open' && page.state.attention === true);

/** Why the run stopped early, in words. */
export function stopReasonText(reason: StopReason): string {
  switch (reason) {
    case 'closed':
      return 'The page window was closed, so this app stopped and opened no more pages.';
    case 'stop':
      return 'You stopped the session, so the pages after that were not opened.';
    case 'no-data':
      return 'Two pages in a row did not provide their data, so this app stopped rather than open the rest. The site may be asking you to sign in or to confirm you are a person, or it may not be letting pages load just now. You can try the rest later.';
    case 'cancelled':
      return 'The session was cancelled.';
    case 'refused':
      return 'This app stopped at once and read no more pages: the page it stopped at says what the site answered, and the activity log keeps every answer. You can read the rest later.';
    case 'full':
      return 'The game holds as much as one game can in this app, so the session stopped and read no more pages: the page it stopped at says which limit. The pages read before are kept.';
  }
}

/** The most pages a session lists at once in Add; the others are counted (L7 of the review). */
export const MAX_LISTED_PAGES = 200;

/**
 * The pages of a session listed in Add when it has more than `most`: those
 * around the page being read now (or the last one read), mostly before it.
 * `from` and `to` as in `slice`.
 */
export function listedPages(
  pages: readonly RunPage[],
  most: number = MAX_LISTED_PAGES,
): { from: number; to: number } {
  if (pages.length <= most) return { from: 0, to: pages.length };
  const going = pages.findIndex(
    ({ state }) => state.kind === 'open' || state.kind === 'converting',
  );
  const last = pages.findLastIndex(
    ({ state }) => state.kind !== 'waiting' && state.kind !== 'not-started',
  );
  const focus = going >= 0 ? going : Math.max(0, last);
  const from = Math.min(Math.max(0, focus - Math.floor(most * 0.75)), pages.length - most);
  return { from, to: from + most };
}

/** How often, at most, a session's state is shown while it runs (about four times a second). */
export const RUN_SHOWN_MS = 250;

/**
 * Passes a session's states on at most once every `ms` (L7 of the review:
 * a large wiki's page list is not drawn again for every small change): the
 * latest state waiting goes on when the time is up, and a session that
 * ended goes on at once.
 */
export function throttledRun(
  emit: (state: RunState) => void,
  ms: number = RUN_SHOWN_MS,
  clock: {
    now: () => number;
    later: (run: () => void, ms: number) => unknown;
    cancel: (timer: unknown) => void;
  } = {
    now: () => Date.now(),
    later: (run, wait) => setTimeout(run, wait),
    cancel: (timer) => {
      clearTimeout(timer as ReturnType<typeof setTimeout>);
    },
  },
): (state: RunState) => void {
  let last = -Infinity;
  let waiting: RunState | null = null;
  let timer: unknown = null;
  const flush = () => {
    timer = null;
    const state = waiting;
    if (!state) return;
    waiting = null;
    last = clock.now();
    emit(state);
  };
  return (state) => {
    waiting = state;
    const since = clock.now() - last;
    if (state.status !== 'running' || since >= ms) {
      if (timer !== null) clock.cancel(timer);
      flush();
      return;
    }
    timer ??= clock.later(flush, ms - since);
  };
}

/** What the run needs from the app: open and read one page, and wait. */
export interface RunDriver {
  /** Opens, reads and saves one page, reporting its state as it goes. */
  importPage(
    index: number,
    url: string,
    update: (state: RunPageState) => void,
    /** The worker reading it, from 1, when pages are read at once: each has a window of its own. */
    worker?: number,
  ): Promise<PageOutcome>;
  /** Waits `ms` milliseconds. */
  sleep(ms: number): Promise<void>;
  /** Called with every new state of the run. */
  onChange(run: RunState): void;
  /** Called once the pages of one site are all read, before another site's start: close their windows. */
  groupEnded?(): Promise<void>;
  /**
   * Optional: pages in a row without data before the run stops, for page
   * `index` (its site's rules file's `reading.stopAfterNoData`);
   * {@link NO_DATA_IN_A_ROW} without it.
   */
  stopAfterNoData?(index: number): number | null;
}

/**
 * Works through the pages in order, with a pause between them: one at a
 * time, or as many at once as each site's rules file allows
 * (`concurrency`, see `runWorkers`). No page twice. Pages found by links
 * may be added while it runs ({@link ImportRun.add}).
 */
export class ImportRun {
  state: RunState;
  private cancelled = false;
  private wake: (() => void) | null = null;
  private workerWakes = new Set<() => void>();
  /** Workers waiting for a page: woken when pages are added, Stop or a cancel. */
  private changeWakes = new Set<() => void>();

  constructor(
    urls: readonly string[],
    leftOut: number,
    private readonly driver: RunDriver,
    /** The pause before a page after the first, or how long it is before page `index`. */
    private readonly pauseMs: number | ((index: number) => number) = RUN_PAUSE_MS,
    /** A pause before the first page too, when a page closed just before the run. */
    private readonly firstPauseMs = 0,
    /** Number of workers for a session that may read pages concurrently. */
    private readonly concurrency: number | ((index: number) => { key: string; count: number }) = 1,
  ) {
    this.state = newRun(urls, leftOut);
  }

  private set(state: RunState) {
    this.state = state;
    this.driver.onChange(state);
  }

  /** Stop after the current page; during the pause, stop now. */
  stop(): void {
    if (this.state.status !== 'running' || this.state.stopRequested) return;
    this.set({ ...this.state, stopRequested: true });
    this.wake?.();
    for (const wake of [...this.workerWakes]) wake();
    for (const wake of [...this.changeWakes]) wake();
  }

  /**
   * Adds pages at the end of the go: pages found by links of a page read
   * (see `followLinks.ts`). Only while it runs and Stop was not pressed;
   * call it before the page being read is settled, so the go goes on.
   */
  add(pages: readonly { url: string; foundOn: string }[]): void {
    if (pages.length === 0 || this.state.status !== 'running' || this.state.stopRequested) return;
    this.set({
      ...this.state,
      pages: [
        ...this.state.pages,
        ...pages.map(({ url, foundOn }) => ({ url, state: { kind: 'waiting' } as const, foundOn })),
      ],
    });
    // A worker with nothing to read takes them.
    for (const wake of [...this.changeWakes]) wake();
  }

  /** Stop as soon as the current page lets go (the app has closed its window). */
  cancel(): void {
    this.cancelled = true;
    this.wake?.();
    for (const wake of [...this.workerWakes]) wake();
    for (const wake of [...this.changeWakes]) wake();
  }

  /**
   * Reads the pages with as many at once as the site allows (`count`), each
   * in a worker of its own (numbered from 1: its window, see `importing.ts`).
   * Each worker waits the site's pause after its own page before its next
   * one. A worker with no page to read waits while others still read: their
   * pages may add pages found by links, which any free worker takes. Pages of
   * another site (another `key`) start once the pages of the site before are
   * all read, after {@link RunDriver.groupEnded} and the pause. A refusal, a
   * closed window, a cancel or Stop stops new pages from starting; pages
   * being read finish and are kept.
   */
  private async runWorkers(): Promise<RunState> {
    let next = 0;
    /** Pages being read now. */
    let reading = 0;
    let key: string | null = null;
    /** The run is over: workers stop pausing. */
    let finishing = false;
    const ending: { reason: StopReason | null } = { reason: null };
    const stopped = () => ending.reason !== null || this.cancelled || this.state.stopRequested;
    const wake = (wakes: Set<() => void>) => {
      for (const one of [...wakes]) one();
    };
    /** Waits `ms`; cut short only by Stop, a cancel or the end of the run. */
    const pause = async (ms: number) => {
      if (ms <= 0 || stopped() || finishing) return;
      await new Promise<void>((resolve) => {
        const done = () => {
          this.workerWakes.delete(done);
          resolve();
        };
        this.workerWakes.add(done);
        void this.driver.sleep(ms).then(done);
      });
    };
    /** Waits until something changes: a page ends or is added, a worker is free, Stop or a cancel. */
    const changed = () =>
      new Promise<void>((resolve) => {
        const done = () => {
          this.changeWakes.delete(done);
          resolve();
        };
        this.changeWakes.add(done);
      });
    const stop = (why: StopReason) => {
      ending.reason ??= why;
      wake(this.workerWakes);
      wake(this.changeWakes);
    };
    const pauseAfter = (index: number) =>
      typeof this.pauseMs === 'function' ? this.pauseMs(index) : this.pauseMs;
    const pace = (index: number) =>
      typeof this.concurrency === 'number'
        ? { key: '', count: this.concurrency }
        : this.concurrency(index);
    /** Workers reading a page, or pausing after one. */
    const busy = new Set<number>();
    const tasks = new Set<Promise<void>>();
    const work = async (index: number, worker: number) => {
      try {
        const outcome = await this.driver.importPage(
          index,
          this.state.pages[index]!.url,
          (state) => {
            this.set(updatePage(this.state, index, state));
          },
          worker,
        );
        this.set(updatePage(this.state, index, pageState(outcome)));
        if (outcome.kind === 'refused') stop('refused');
        else if (outcome.kind === 'full') stop('full');
        else if (outcome.kind === 'closed') stop('closed');
        else if (outcome.kind === 'cancelled') stop('cancelled');
        else if (outcome.kind === 'no-data') {
          const pages = this.state.pages;
          // The pages without data in a row this one is among, read at once in either order.
          let inARow = 1;
          for (let i = index - 1; i >= 0 && isNoData(pages[i]); i--) inARow++;
          for (let i = index + 1; i < pages.length && isNoData(pages[i]); i++) inARow++;
          if (index < pages.length - 1 && inARow >= this.stopAfter(index)) stop('no-data');
        }
      } finally {
        reading--;
        wake(this.changeWakes);
      }
      // The site's pause, after this worker's page and before its next one.
      await pause(pauseAfter(index));
      busy.delete(worker);
      wake(this.changeWakes);
    };
    await pause(this.firstPauseMs);
    while (!stopped()) {
      if (next >= this.state.pages.length) {
        // Nothing to start: over once no page is read, else the pages read may add some.
        if (reading === 0) break;
        await changed();
        continue;
      }
      const wanted = pace(next);
      if (key !== null && wanted.key !== key) {
        // Another site: its pages start once this one's are read and paused after.
        if (busy.size > 0) {
          await changed();
          continue;
        }
        await this.driver.groupEnded?.();
        if (stopped()) break;
      }
      key = wanted.key;
      const count = Math.max(1, wanted.count);
      let worker = 1;
      while (busy.has(worker)) worker++;
      if (worker > count) {
        await changed();
        continue;
      }
      const index = next++;
      busy.add(worker);
      reading++;
      const task = work(index, worker);
      tasks.add(task);
      void task.finally(() => tasks.delete(task));
    }
    // Pages being read finish and are kept; workers stop pausing.
    finishing = true;
    wake(this.workerWakes);
    while (tasks.size > 0) {
      await Promise.all([...tasks]);
      wake(this.workerWakes);
    }
    const left = this.state.pages.some((page) => page.state.kind === 'waiting');
    this.set(
      endRun(
        this.state,
        ending.reason ??
          (this.cancelled ? 'cancelled' : this.state.stopRequested && left ? 'stop' : null),
      ),
    );
    return this.state;
  }

  /** Pages in a row without data before the run stops, at page `index`: at least 1. */
  private stopAfter(index: number): number {
    return Math.max(1, this.driver.stopAfterNoData?.(index) ?? NO_DATA_IN_A_ROW);
  }

  async run(): Promise<RunState> {
    if (typeof this.concurrency === 'function' || this.concurrency > 1) return this.runWorkers();
    for (let index = 0; index < this.state.pages.length; index++) {
      const pause =
        index === 0
          ? this.firstPauseMs
          : typeof this.pauseMs === 'function'
            ? this.pauseMs(index - 1)
            : this.pauseMs;
      if (index > 0 || pause > 0) {
        this.set({ ...this.state, pausing: true });
        if (!this.cancelled && !this.state.stopRequested) {
          await new Promise<void>((resolve) => {
            this.wake = resolve;
            void this.driver.sleep(pause).then(() => {
              resolve();
            });
          });
          this.wake = null;
        }
        this.set({ ...this.state, pausing: false });
        if (this.cancelled) {
          this.set(endRun(this.state, 'cancelled'));
          break;
        }
        if (this.state.stopRequested) {
          this.set(endRun(this.state, 'stop'));
          break;
        }
      }
      const url = this.state.pages[index]!.url;
      const outcome = await this.driver.importPage(index, url, (state) => {
        this.set(updatePage(this.state, index, state));
      });
      let next = settlePage(this.state, index, outcome, this.stopAfter(index));
      if (this.cancelled && next.status === 'running') next = endRun(next, 'cancelled');
      this.set(next);
      if (next.status !== 'running') break;
    }
    return this.state;
  }
}
