import { GuideContents, loadPack, type ContentsFiling, type PackEntry } from '@atlas/core';
import {
  DEFAULT_WAIT_SECONDS,
  HOME_PAGE_KIND,
  MAP_KIND,
  MAX_ORIGINAL_PAGE_CHARS,
  MAX_PAGE_DATA_CHARS,
  asImporter,
  catalogueAt,
  cataloguesOf,
  checkCatalogue,
  checkFoundPage,
  checkGameListing,
  checkOutcome,
  checkPictureTiles,
  fetchAddresses,
  moreFetchAddresses,
  fetchVerdict,
  findImporter,
  findReader,
  gameAddressOf,
  isAllowedPageUrl,
  isPictureRequest,
  keptOff,
  gamePageReaderOf,
  ownPageReaderOf,
  pageKey,
  readsInWindow,
  revisionOfPage,
  pageMeasureStep,
  pageTilesFit,
  readsAsGeneral,
  RULES_READER,
  setupPageOf,
  siteLookReader,
  type SetupPageData,
  refusalFor,
  DISALLOW_ALL,
  statusReason,
  statusText,
  type AnswerDecision,
  type AnswerFacts,
  type AnswerRuleLayers,
  rulesFromAnswer,
  sameSite,
  siteInfoOf,
  type AtlasImporter,
  type FetchedPage,
  type PageFetch,
  type RobotsRules,
  type SiteLimits,
  type Catalogue,
  type CatalogueGame,
  type FinderPage,
  type FoundEntry,
  type FoundPage,
  type GameListing,
  type ImportContext,
  type ImportFailure,
  type ImportSummary,
  type ListedPage,
  type ListingContext,
  NO_LICENCE_RECORDED,
  type OriginalPage,
  type PageObservations,
  type PageStyles,
  type PageVideoLink,
  type PictureSize,
  type PictureSummary,
  type PictureTiles,
  type PictureTilesRequest,
  type WholePicture,
  type WholePictureProblem,
  type WholePictureRequest,
  type SceneModel,
  type SceneModelProblem,
  type SceneModelRequest,
  checkSceneModelRequest,
  type ReadingWay,
  type SavedSource,
  type SiteInfo,
  type SiteLicence,
  type WrittenAgain,
} from '@atlas/importer-api';
import {
  COLLECTION_NAMES,
  MAX_ORIGINAL_BYTES,
  WIKI_LOOK_FILE,
  type WikiLook,
  MANIFEST_FILE,
  PACK_COLLECTIONS,
  describePack,
  recordedImages,
  sceneSchema,
  type PackData,
  type PackSource,
} from '@atlas/schema';
import { create } from 'zustand';
import type { ImporterEntry } from '../config';
import {
  desktop,
  packFolderOf,
  type ImportReport,
  type Listing,
  type OfflineAsk,
  type FetchConditions,
  type ShellFetchedPage,
  type StoredPage,
} from '../desktop';
import { downloadsOffered, sitesOffered } from '../features';
import { SharedAnswers } from './sharedAnswers';
import { AnchoredPages } from './anchoredPages';
import { askFollowingRules } from './answerLoop';
import { loadAnswerRules, settingsLayers, useAnswerRules } from './answerRules';
import { clearThisTime, followFor, loadAddingDefaults, usedAdding } from './addingDefaults';
import { loadGame, notify } from './actions';
import {
  ImportRun,
  RUN_PAUSE_MS,
  WINDOW_PAGE_PAUSE_MS,
  checkAddresses,
  parseAddresses,
  runCounts,
  stopReasonText,
  throttledRun,
  tooManyMessage,
  type CheckedAddress,
  type PageOutcome,
  type RunState,
} from './importRun';
import { followsFrom, followsMenuFrom, pagesToFollow, type FollowLinks } from './followLinks';
import { gameFull, saveWhenFree } from './gameBusy';
import { waitFor } from './shellWait';
import { keepSavedPack, takeSavedPack } from './savedPacks';
import { notePackSaved, packSaves, packTurn } from './packTurns';
import { keepBeforeWrite } from './previousCopies';
import { packWritten } from './shownGameRefresh';
import {
  KEPT_POLL_MS,
  PageWindows,
  closedMessage,
  type PageRead,
  type PageWaiting,
  type Reading,
} from './pageWindow';
import { keptOffMessage, robotsStopMessage } from './siteLimits';
import {
  TOOL_READER,
  TOOL_WAIT_SECONDS,
  fetchOfflinePictures,
  keepOffline,
  noteOfflinePictures,
  offlineAskOf,
  toolsDue,
} from './offlineSite';
import { fetchMapPhotos, listsLocationPhotos, photosWithMapOn } from './mapPhotos';
import { openLayoutFrame } from '../layoutFrame/frame';
import type { KeptSheetText } from '../layoutFrame/frameText';
import {
  layoutReport,
  layoutText,
  pageLayouts,
  type LayoutReport,
  type LayoutTally,
  type PageLayouts,
} from './pageLayouts';
import { fetchPagePictures } from './pagePictures';
import { flushPageMarks, notePageMark, pageHash, type PageMark } from './pageValidators';
import {
  fetchSessionStyles,
  gameOfSite,
  keepFetchedStyles,
  keepPageStyles,
  marksFor,
  noteGameOfSite,
  noteHandedStyles,
  readPageStyles,
  sheetFromAnswer,
  type SheetAnswer,
} from './pageStyles';
import { fetchLookFiles, type LookFetchOutcome } from './lookFiles';
import { keepOriginals } from '../originalView/keepOriginals';
import { refreshOriginals, useOriginals } from './originals';
import { refreshLookHere, useLookHere } from './lookShown';
import {
  choiceGame,
  choicePageKeys,
  chosenToRead,
  keptCatalogue,
  newChoice,
  newPick,
  overCap,
  pickOpened,
  planPick,
  splitChosen,
  tickFrom,
  titleFromAddress,
  tickGames,
  tickPages,
  toggleGame,
  toggleGroup,
  togglePage,
  type Choice,
  type ChoiceGame,
  type ChosenPage,
  type GamePick,
  type KeptCatalogue,
  type RecordedPage,
} from './gameChoice';
import { applyListing } from './library';
import { gameKind, useGameFacts } from './gameFacts';
import { offerSameTitle } from './gameGroups';
import { showLibraryAdd, showLibraryGame } from './libraryView';
import {
  asksHow,
  DEFAULT_PICTURE_SIZE,
  offersChoice,
  siteInLibrary,
  siteReading,
  WINDOW_HINT,
  type SiteReading,
} from './readingWays';
import { SETTINGS, progressStore } from './services';
import { applySitesTo, rulesPaceFor, rulesWaitsFor, videoSiteOf, videoSitesOn } from './siteRules';
import { closeVideos, limitsFor, loadVideoTools, startVideos } from './videoImport';
import {
  loadPageVideoJobs,
  pageVideoChoice,
  queuePageVideos,
  setPageVideoServices,
  withPageVideosKept,
  type PageVideoChoice,
} from './pageVideos';
import { useAtlas } from './store';
import {
  forgetSiteNotes,
  siteNotesHeld,
  type SiteNotesHeld,
  leftOutKeys,
  flushWikiNotes,
  loadWikiNotes,
  NO_WIKI_NOTES,
  noteWikiContents,
  noteWikiFailed,
  noteWikiLinks,
  noteWikiRead,
  setSiteLicence,
  setSiteWay,
} from './wikiNotes';

/**
 * "Add a map": the person pastes a page address, an importer that
 * recognises it is chosen, the shell opens the page in a window of its own
 * and reads the page data out of it with the importer's page reader, and
 * the importer turns that data into a pack, which the shell writes to the
 * maps folder. See `packages/importer-api` for the contract. Several
 * addresses are added one after another in the same way (`importRun.ts`).
 *
 * An importer may also read a game's page for the list of its maps (and
 * other pages), and the site's list of games. Those pages are opened in
 * the same window, one at a time with the same pause, and count as pages
 * of the go; the person then ticks what to add (`gameChoice.ts`), and the
 * chosen pages are added as a run. "Update" reads the game page of games
 * added before, or offers the pages they were made from.
 *
 * The page cannot call the app. Page data is untrusted: it is capped,
 * parsed as JSON and only handed to the importer's `convert`, whose result
 * is checked against the pack schema before anything is written.
 */

export type ImportPhase =
  | { kind: 'idle' }
  /** The page is open; the app asks it for its data every few seconds. */
  | {
      kind: 'waiting';
      url: string;
      importer: string;
      startedAt: number;
      now: number;
      waitSeconds: number;
      loading: boolean;
      note: string | null;
      /** The data has been read and the map picture is being measured from the page. */
      measuring?: boolean;
      /** Read by itself: the site answered with an error, and this app waits to ask again; `note` says why. */
      asking?: boolean;
    }
  | {
      kind: 'converting';
      url: string;
      importer: string;
      /** The importer is measuring the map's picture (see {@link measurePicture}). */
      measuring?: boolean;
      /** It waits for another step changing the same game (see `packTurns.ts`). */
      waiting?: boolean;
      /** A page of a wiki written into its game of pages: no map is built. */
      pages?: boolean;
      /** A game of pages is built again from this many saved pages: nothing is fetched. */
      savedPages?: number;
      /** How many of them are written again so far, once the importer says. */
      savedDone?: number;
      /** The saved pages are laid out as a browser shows them before they are written. */
      layingOut?: boolean;
    }
  | {
      kind: 'done';
      packId: string;
      /** The map the page became; null for a checklist or a guide. */
      mapId: string | null;
      /** The guide the page became, when it became one. */
      guideId?: string;
      /** The pages of the same site it links to, when the importer gave them. */
      links?: string[];
      /** Of `links`, the pages the site's own menu lists (see `ImportSuccess.menuLinks`). */
      menuLinks?: string[];
      /** Other pages the importer wrote again, with the pages each links to. */
      writtenAgain?: WrittenAgain[];
      /** The address the page was read from, when that is another name of it. */
      pageAddress?: string;
      title: string;
      summary: ImportSummary;
      rebuilt: boolean;
      /** Its pictures are being fetched now (see `pagePictures.ts`). */
      pictures?: boolean;
      /** Its location photos are downloaded after its map images (see `mapPhotos.ts`). */
      photos?: boolean;
      /** The videos its pages show from video sites (see `pageVideos.ts`). */
      pageVideos?: PageVideoLink[];
      /** A game of pages built again: where its pages are in its contents (see {@link pagesFiling}). */
      filing?: PagesFiling;
      /** A game of pages built again: whether its pages were laid out as a browser shows them. */
      layout?: LayoutReport;
    }
  /**
   * `refused`: the site refused or asked to confirm the reader is a person;
   * a run stops. `how`: the address of a site that can be read another way,
   * for the person to choose it.
   */
  | {
      kind: 'failed';
      message: string;
      refused?: boolean;
      how?: string;
      /**
       * The address added, when no site rules file covers its site and the
       * person may set one up ("Set up this site", see `siteSetup.ts`).
       */
      setUp?: string;
    }
  /**
   * Before reading a site whose importer offers more than one way to read
   * it, or says something about it: the ways, the importer's notice, and
   * the way ticked now. Nothing has been read.
   */
  | {
      kind: 'how';
      url: string;
      importerId: string;
      importer: string;
      site: SiteInfo;
      way: ReadingWay;
    }
  /**
   * Browse and keep: the person browses a site in the app's window, and
   * each page they open is kept (see {@link startBrowse}). `ended` once the
   * window was closed or browsing was stopped.
   */
  | {
      kind: 'browse';
      url: string;
      importerId: string;
      importer: string;
      /** The site's key, for the person. */
      site: string;
      /** The pages kept, in the order they were opened. */
      kept: { url: string; title: string }[];
      /** What happened last, in a sentence. */
      note: string | null;
      ended: boolean;
    }
  /** Several addresses, some of which no importer recognises: shown before the run. */
  | {
      kind: 'check';
      addresses: { url: string; importer: string | null; problem: string | null }[];
      /** The titles of the importers of this app. */
      importers: string[];
    }
  /** Several pages, one after another; `shownPackId` is the game shown when it ended. */
  | {
      kind: 'run';
      run: RunState;
      shownPackId: string | null;
      update: boolean;
      /**
       * The job of Downloads whose session this is: pages read now from Add
       * are a job (see {@link readNow}), shown here while Add is left on it.
       * Add stays free: leaving it, or another way of adding, lets the job
       * go on in Downloads.
       */
      job?: string;
    }
  /**
   * Pages that list others (game pages, a list of games, a site's list or
   * search for a game's name) being read, one at a time; `site` names the
   * site whose list or search it is.
   */
  | { kind: 'listing'; run: RunState; purpose: ListingPurpose; site?: string }
  /** Looking for a game by its name: what was found, and the sites not asked yet (see `findSources.ts`). */
  | { kind: 'find' }
  /** A video or a list of videos on a site whose rules file reads videos (see `videoImport.ts`). */
  | { kind: 'videos' }
  /** A site's list of games, to tick the games to add. */
  | { kind: 'catalogue'; pick: GamePick }
  /** "Update all": the games to update, before anything opens. */
  | { kind: 'update-games'; games: UpdateGame[]; ticked: string[] }
  /** The pages of one or more games, to tick the ones to add or refresh. */
  | { kind: 'choose'; choice: Choice }
  /**
   * Games of a site's list added one after another (see `gameSession.ts`,
   * which holds them): the plan before anything is read, the session going
   * (between two games; each game's own steps show as `listing` and `run`),
   * or what it came to.
   */
  | { kind: 'games'; step: 'plan' | 'going' | 'done' };

/**
 * Why pages that list others are read: a game address the person pasted,
 * updating games, the site's list of games, or the games picked from it.
 */
export type ListingPurpose =
  'game' | 'update' | 'catalogue' | 'catalogue-games' | 'finder-list' | 'finder-search';

/** A game added from web pages, which "Update" reads again. */
export interface UpdateGame {
  packId: string;
  title: string;
  importerId: string;
  importerTitle: string;
  /** Its game page, when the importer gives one. */
  address: string | null;
  /** The pages it was made from. */
  recorded: RecordedPage[];
}

export const useImport = create<{
  phase: ImportPhase;
  draft: string;
  /**
   * "Measure the map picture from the page" is ticked or unticked for this
   * time; null as the default settings of adding say (off unless changed),
   * at first and whenever the steps of adding close.
   */
  measureFromPage: boolean | null;
  /** Changes whenever pages kept for later change, for the list of them to read again. */
  queueVersion: number;
}>()(() => ({
  phase: { kind: 'idle' },
  draft: '',
  measureFromPage: null,
  queueVersion: 0,
}));

const setPhase = (phase: ImportPhase) => {
  useImport.setState({ phase });
};

/** The session (of a job started from Add) whose run Add shows now, if any. */
let shownJobRun: number | null = null;
/** The job whose session Add is to show once it starts (see {@link showJobInAdd}). */
let pendingShownJob: string | null = null;
/** The phase the job shown last gave Add: any other phase ends the showing. */
let mirroredPhase: ImportPhase | null = null;
useImport.subscribe((state) => {
  if (shownJobRun !== null && state.phase !== mirroredPhase) {
    shownJobRun = null;
    mirroredPhase = null;
  }
});

/** Add shows the session of job `jobId` once it starts (pages read now from Add); null: none. */
export function showJobInAdd(jobId: string | null): void {
  pendingShownJob = jobId;
}

/** Whether a phase is the run of a job, shown in Add: Add is free beside it. */
export const isJobRun = (phase: ImportPhase): boolean => phase.kind === 'run' && !!phase.job;

export {
  POLL_MS,
  KEPT_POLL_MS,
  STILL_WAITING_SECONDS,
  waitText,
  whyItWaits,
  runWhyItWaits,
} from './pageWindow';

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

// ---------------------------------------------------------------------------
// Importers

const loaded = new Map<string, Promise<AtlasImporter>>();

/** Loads an importer module listed in `config.json` (once). */
function loadImporter(entry: ImporterEntry): Promise<AtlasImporter> {
  let promise = loaded.get(entry.id);
  if (!promise) {
    promise = (import(/* @vite-ignore */ entry.moduleUrl) as Promise<{ default: unknown }>).then(
      async (module) => {
        const importer = asImporter(module.default, `The importer “${entry.title}”`);
        if (importer.id !== entry.id) {
          throw new Error(`The importer “${entry.title}” has a different id than listed.`);
        }
        // Before it is asked anything: the site rules files switched on.
        if (__ATLAS_DOWNLOADS__) await applySitesTo(importer);
        return importer;
      },
    );
    promise.catch(() => loaded.delete(entry.id));
    loaded.set(entry.id, promise);
  }
  return promise;
}

/**
 * The downloads of the videos the pages show (see `pageVideos.ts`): with
 * the sites they are downloaded from and the video tools, as they are at
 * each video's turn; the jobs left when the app closed go on.
 */
export function startPageVideos(): void {
  if (!__ATLAS_DOWNLOADS__) return;
  setPageVideoServices({
    videoSite: async (url) => videoSiteOf(url, await videoSitesOn(await loadImporters())),
    limits: (site, choice) =>
      limitsFor(site, choice.quality, choice.captions, choice.captionLanguages),
    toolsReady: async () => (await loadVideoTools())?.ready === true,
  });
  void loadPageVideoJobs();
}

/** Every importer of this build that loads. */
export async function loadImporters(): Promise<AtlasImporter[]> {
  const entries = useAtlas.getState().config?.importers ?? [];
  const results = await Promise.allSettled(entries.map(loadImporter));
  return results.flatMap((result) => {
    if (result.status === 'fulfilled') return [result.value];
    console.error(result.reason);
    return [];
  });
}

/** The message for an address no importer recognises. */
export function unrecognisedMessage(url: string, titles: readonly string[]): string {
  if (!isAllowedPageUrl(url)) {
    return 'That is not a web address this app can open. Paste the full address of the page, starting with https://.';
  }
  return titles.length === 0
    ? 'This app has no importers, so it cannot add maps, wikis or guides from web pages.'
    : `None of the importers in this app recognises that address. Its importers are: ${titles.join(', ')}.`;
}

// ---------------------------------------------------------------------------
// The activity log

/** Records how an import ended in the activity log. Never page data. */
function report(entry: ImportReport): void {
  desktop?.importWindow.report(entry).catch(() => undefined);
}

/** Records the phase an import ended in. */
function reportPhase(importerId: string, phase: ImportPhase): void {
  if (phase.kind === 'failed') {
    report({ importerId, outcome: 'failed', message: phase.message });
  } else if (phase.kind === 'done') {
    const { summary } = phase;
    report({
      importerId,
      outcome: phase.rebuilt ? 'rebuilt' : summary.refreshed ? 'updated' : 'added',
      packId: phase.packId,
      counts: {
        mapLocations: summary.mapLocations,
        maps: summary.maps,
        locations: summary.locations,
        categories: summary.categories,
      },
      ...(summary.picture ? { picture: summary.picture } : {}),
    });
  }
}

/**
 * How the size of an imported map's picture was found, in a sentence for
 * the person: measured on the image server, or estimated from where the
 * places are, with the importer's note.
 */
export function pictureText(picture: PictureSummary): string {
  const tiles = picture.tiles;
  const fromPage = picture.page?.used === true;
  const text = fromPage
    ? `The map picture was measured from the page: it showed ${picture.page!.images === 1 ? '1 map image' : `${picture.page!.images} map images`} of it.`
    : picture.measured
      ? tiles === undefined
        ? 'The map picture was measured on the image server.'
        : `The map picture was measured: ${tiles === 1 ? '1 map image of it was' : `${tiles} map images of it were`} found on the image server.`
      : 'The map picture could not be measured, so its size was estimated from where the locations are.';
  const note = picture.note?.trim();
  if (!note) return text;
  return `${text} ${note.endsWith('.') ? note : `${note}.`}`;
}

/** The importer of the import in progress, for the log. */
let currentImporter: string | null = null;

/**
 * The import window: one at a time, kept for the pages of a go that an
 * importer opens in a window through `fetch.inWindow` (`pageWindow.ts`).
 */
const newPageWindows = () => new PageWindows({ sleep, now: () => Date.now(), report });
const pageWindows = new PageWindows({
  sleep: (ms) => sleep(ms),
  now: () => Date.now(),
  report,
});

type ImportWindowBridge = NonNullable<typeof desktop>['importWindow'];

/** Each worker has its own visible, private import window. */
function windowFor(shell: NonNullable<typeof desktop>, slot: number): ImportWindowBridge {
  const bridge = shell.importWindow;
  return {
    ...bridge,
    open: (url, reader, importer, purpose, measure, keep, browse) =>
      bridge.open(url, reader, importer, purpose, measure, keep, browse, slot),
    navigate: (url, reader, importer) => bridge.navigate(url, reader, importer, slot),
    poll: () => bridge.poll(slot),
    runOnce: (script, argument) => bridge.runOnce(script, argument, slot),
    show: () => bridge.show(slot),
    close: () => bridge.close(slot),
  };
}

/** By session: brings its page window to the front, the one of a page that wants attention first. */
const sessionWindows = new Map<number, () => Promise<boolean>>();

/**
 * "Show its window": brings the page window of a session to the front (a
 * job's, by its run; else the session shown in Add), the window of a page
 * that wants attention first. False when no window of it is open.
 */
export async function showSessionWindow(run?: ImportRun | null): Promise<boolean> {
  let id: number | null = null;
  if (run) {
    for (const [one, going] of jobRuns) if (going === run) id = one;
  }
  if (id === null && (!run || run === currentRun)) id = session;
  const show = id === null ? undefined : sessionWindows.get(id);
  return show ? show().catch(() => false) : false;
}

/**
 * The windows of sessions that read several pages at once, and of jobs
 * running beside one another, each a slot of its own (`import-<slot>` in
 * the shell): a slot is used by one session at a time, until its window
 * is closed.
 */
const slotsInUse = new Set<number>();

/** The lowest slot no session uses, now taken. */
export function takeSlot(used: Set<number> = slotsInUse): number {
  let slot = 1;
  while (used.has(slot)) slot++;
  used.add(slot);
  return slot;
}

/** What is left of the pause after the page window last let go of a page (closed it, or read a kept window's page). */
const pauseLeft = (pauseMs: number) => Math.max(0, pageWindows.releasedAt + pauseMs - Date.now());

const closeWindow = (shell: NonNullable<typeof desktop>) => pageWindows.close(shell.importWindow);

// ---------------------------------------------------------------------------
// Waiting for the page

let session = 0;

/**
 * What a job running beside the session shown hears of its session (see
 * `importJobs.ts`). A job's session has an id of its own (below zero, so
 * never the session shown): it is current until it ends or the job is
 * removed, whatever the person adds meanwhile, and it shows nothing in the
 * dialog of adding.
 */
export interface JobSessionHooks {
  /** Every new state of the session. */
  onChange?(run: RunState): void;
  /** The session's run, once it starts, to stop it after its pages being read. */
  onRun?(run: ImportRun): void;
  /** A site answered a request of the session with this status. */
  onAnswer?(status: number): void;
  /** How many windows the session has open now. */
  onWindows?(count: number): void;
}

const jobSessions = new Map<number, JobSessionHooks>();
let lastJobSession = 0;

/** Whether session `id` still goes on: the session shown, or a job's. */
const live = (id: number) => id === session || jobSessions.has(id);

/** The runs of jobs' sessions going on now. */
const jobRuns = new Map<number, ImportRun>();

/** Ends a job's session at once: its pages being read are let go, its windows closed. */
export function cancelJobSession(run: ImportRun): void {
  for (const [id, one] of jobRuns) {
    if (one === run) {
      jobSessions.delete(id);
      jobRuns.delete(id);
    }
  }
  run.cancel();
}

/** The answers kept for the other pages of a session (S1, see `sharedAnswers.ts`). */
const sharedAnswers = new SharedAnswers(live);

/**
 * The reader and wait for a page: a map page (with the importer's reader
 * of its own for that address, when it gives one), a game page or the list
 * of games.
 */
function readerFor(importer: AtlasImporter, reading: Reading, url: string) {
  const part =
    reading === 'game'
      ? importer.games
      : reading === 'catalogue'
        ? catalogueAt(importer, url)
        : reading === 'finder'
          ? (finderParts.get(url) ?? null)
          : null;
  const own =
    reading === 'map'
      ? ownPageReaderOf(importer, url)
      : reading === 'game'
        ? gamePageReaderOf(importer, url)
        : null;
  return {
    pageReader: own ?? part?.pageReader ?? importer.pageReader ?? '() => null',
    // The site's rules file's wait (`reading.waitSeconds`) first.
    waitSeconds:
      siteWaitsOf(importer, url).waitSeconds ??
      part?.waitSeconds ??
      importer.waitSeconds ??
      DEFAULT_WAIT_SECONDS,
  };
}

/**
 * Opens `url` in the import window, asks it for its data every few seconds
 * until it appears, the window is closed or the wait runs out, and closes
 * the window. The same for one page and for each page of a run, and for a
 * game page or a list of games with the importer's reader for those. With
 * `keepFor`, the go a page an importer opens in a window through
 * `fetch.inWindow` is read in, the window is kept for the go's next pages
 * on the same site and moved to them (see `pageWindow.ts`).
 */
async function readPage(
  shell: NonNullable<typeof desktop>,
  url: string,
  importer: AtlasImporter,
  id: number,
  onWaiting: (waiting: PageWaiting) => void,
  reading: Reading = 'map',
  /** The importer's page measuring step, when the map picture is to be measured from the page. */
  measure: string | null = null,
  keepFor: number | null = null,
  /** The way the person chose for the site, for an importer that offers ways (`siteInfo`). */
  way?: ReadingWay,
  /** For a page read in the window: run once its data is read, while the window shows it. */
  afterRead?: () => Promise<void>,
  window?: { pages: PageWindows; bridge: ImportWindowBridge },
  pace?: FetchPace,
): Promise<PageRead> {
  // A site read only as the person browses it: nothing is opened or fetched by itself.
  if (way === 'browse') return { state: 'failed', message: BROWSE_ONLY };
  const fetcher = fetcherFor(importer, reading, url, way);
  if (fetcher) {
    // While it waits to ask the site again after an error, the page says so.
    const startedAt = Date.now();
    const asking = (note: string | null) => {
      if (note !== null) {
        onWaiting({
          startedAt,
          now: Date.now(),
          waitSeconds: 0,
          loading: false,
          note,
          asking: true,
        });
      }
    };
    return fetchPage(shell, url, fetcher, importer, id, reading, pace, asking);
  }
  const { pageReader, waitSeconds } = readerFor(importer, reading, url);
  return (window?.pages ?? pageWindows).read(
    window?.bridge ?? shell.importWindow,
    {
      url,
      importer,
      pageReader,
      waitSeconds,
      reading,
      measure,
      keepFor,
      onWaiting,
      // The window never opens an address the site's rules file keeps it off.
      keepOff: limitsOf(importer, url).keepOff ?? [],
      ...(afterRead ? { afterRead } : {}),
      // What it keeps for an offline copy of the site, where the site's rules file asks for one.
      ...offlineOf(importer, url),
    },
    () => live(id),
  );
}

/** What a page window keeps for an offline copy of the site of `url`, as a request's field. */
function offlineOf(importer: AtlasImporter, url: string): { offline?: OfflineAsk } {
  const offline = offlineAskOf(importer, url);
  return offline ? { offline } : {};
}

/**
 * After a page of a go read in the window was kept in game `packId`: what
 * the window held for an offline copy of the site goes into that game's
 * copy; then, once per game a go, the site's tool pages are opened in the
 * same window, each after the site's pause, and kept the same way. A tool
 * page is never read as a page.
 */
async function keepOfflineAfter(
  shell: NonNullable<typeof desktop>,
  importer: AtlasImporter,
  url: string,
  packId: string,
  id: number,
  window?: { pages: PageWindows; bridge: ImportWindowBridge; slot: number },
): Promise<void> {
  if (!__ATLAS_DOWNLOADS__ || !offlineAskOf(importer, url)) return;
  // Pictures its data files name: fetched once the session ends, where the rules file names them.
  if (await keepOffline(shell, packId, window?.slot)) noteOfflinePictures(importer, url, packId);
  const pages = window?.pages ?? pageWindows;
  const pauseMs = sitePauseMs(importer, url);
  for (const tool of toolsDue(id, packId, importer, url)) {
    if (!live(id)) return;
    await sleep(Math.max(0, pages.releasedAt + pauseMs - Date.now()));
    if (!live(id)) return;
    await pages.read(
      window?.bridge ?? shell.importWindow,
      {
        url: tool,
        importer,
        pageReader: TOOL_READER,
        waitSeconds: TOOL_WAIT_SECONDS,
        reading: 'map',
        measure: null,
        keepFor: id,
        keepOff: limitsOf(importer, tool).keepOff ?? [],
        onWaiting: () => undefined,
        // The tool's scripts load its code and data after the page: the site's pause for them.
        afterRead: () => sleep(pauseMs),
        ...offlineOf(importer, tool),
      },
      () => live(id),
    );
    if (await keepOffline(shell, packId, window?.slot)) noteOfflinePictures(importer, url, packId);
  }
}

/**
 * Whether a page of a go is one an importer that fetches opens in a window
 * (through `fetch.inWindow`, or because the person chose to read the site
 * in a window), whose window the go keeps.
 */
const keptInWindow = (importer: AtlasImporter, url: string, way?: ReadingWay) =>
  importer.fetch !== undefined &&
  (way === undefined ? readsInWindow(importer.fetch, url) : way === 'window');

// ---------------------------------------------------------------------------
// Reading a page by fetching it (see `fetching.ts` in the importer contract)

/**
 * How an importer has a page of this reading fetched, if it reads that way:
 * as the person chose for the site (`way`), or for an importer that offers
 * no choice, unless it opens the page in a window (`fetch.inWindow`).
 */
function fetcherFor(
  importer: AtlasImporter,
  reading: Reading,
  url: string,
  way?: ReadingWay,
): PageFetch | null {
  const fetch =
    (reading === 'game'
      ? importer.games?.fetch
      : reading === 'catalogue'
        ? catalogueAt(importer, url)?.fetch
        : reading === 'finder'
          ? finderParts.get(url)?.fetch
          : importer.fetch) ?? null;
  if (!fetch) return null;
  if (way !== undefined) return way === 'fetch' ? fetch : null;
  // A page its site shows only to a person is opened in a window, where the person answers.
  return readsInWindow(fetch, url) ? null : fetch;
}

/** The site of a page with the person's choices, for an importer that offers ways to read its sites. */
const readingOf = (importer: AtlasImporter, url: string): Promise<SiteReading | undefined> =>
  importer.siteInfo
    ? siteReading(importer, url).catch(() => undefined)
    : Promise.resolve(undefined);

/**
 * A refusal, with a sentence that the site can be read in a window of this
 * app instead, when it was fetched and its importer offers that way.
 */
function withWindowHint(message: string, site: SiteReading | undefined): string {
  return site?.way === 'fetch' && site.info.ways.includes('window')
    ? `${message} ${WINDOW_HINT}`
    : message;
}

/** When the app last asked a site for a page. */
interface FetchPace {
  lastFetchAt: number;
}
/** When the app last asked each site (origin) for something. */
const lastFetchAt = new Map<string, number>();
const originOf = (address: string): string => {
  try {
    return new URL(address).origin;
  } catch {
    return '';
  }
};
/** The sessions an answer stopped, by session id, with what the site answered. */
const rateStopped = new Map<number, string>();
/**
 * Until when the session pauses on a site, by origin: after an answer
 * whose rule pauses the session (429 and 503 by default), every address
 * of the site waits until then.
 */
const siteHeld = new Map<string, number>();
const crawlTurns = new Map<string, Promise<void>>();

/** The robots.txt rules of each site, read once in a go (`session`), or in a session held. */
const robotsOf = new Map<
  string,
  { session: number | symbol; rules: Promise<RobotsRules | { refusal: string } | null> }
>();

/** Pages fetched for an address at one of their anchors, and what robots.txt rules are kept for. */
const anchoredPages = new AnchoredPages();

/**
 * Holds a session of games added one at a time: until the function it
 * returns is called, a page asked for at one of its anchors, and each
 * site's robots.txt, are asked for once in it rather than once in each of
 * its goes. A later hold takes over from an earlier one.
 */
export function holdFetchedPages(): () => void {
  return anchoredPages.hold();
}

/**
 * What the rules file of each site says of the addresses this app opens on
 * its own, by the origin of a page read: for the style sheets of its pages,
 * which the app fetches after them (see {@link fetchSheet}).
 */
const limitsByOrigin = new Map<string, SiteLimits>();

/**
 * What the site of `address` says of the addresses this app opens on its
 * own, as its importer gives it (`SiteInfo.keepOff` and
 * `SiteInfo.permission`), noted for the site's style sheets.
 */
function limitsOf(importer: AtlasImporter, address: string): SiteLimits {
  const info = siteInfoOf(importer, address);
  const limits: SiteLimits = {
    pauseMs: sitePaceOf(importer, address, info).pauseMs ?? RUN_PAUSE_MS,
    ...(info.keepOff ? { keepOff: info.keepOff } : {}),
    ...(info.permission ? { permission: info.permission } : {}),
    ...(info.answers ? { answers: info.answers } : {}),
  };
  try {
    limitsByOrigin.set(new URL(address).origin, limits);
  } catch {
    // An address that is not one is read by nothing.
  }
  return limits;
}

/** The run of session `id`: a job's, or the run of the session shown. */
const runOf = (id: number): ImportRun | null =>
  jobRuns.get(id) ?? (id === session ? currentRun : null);

/**
 * Waits `ms`, a short while at a time, while session `id` goes on: false
 * when the session ended (another took over from it, a cancel, or its job
 * was removed), or Stop was pressed for its run, meanwhile.
 */
async function waitInSession(ms: number, id: number): Promise<boolean> {
  const until = Date.now() + ms;
  for (;;) {
    if (!live(id) || rateStopped.has(id)) return false;
    if (runOf(id)?.state.stopRequested) return false;
    const left = until - Date.now();
    if (left <= 0) return true;
    await sleep(Math.min(left, 500));
  }
}

/**
 * Asks for one address as the app, after the pause between pages, at
 * least the pause after the last request, and while its site's session
 * pauses (see {@link askWithRules}) until that pause is over; null when
 * another go or a cancel took over meanwhile, or Stop was pressed during a
 * pause of the site. Throws when there was no answer.
 */
async function fetchAsApp<T = ShellFetchedPage>(
  shell: NonNullable<typeof desktop>,
  address: string,
  id: number,
  /** How the address is asked for: as a page, unless said otherwise (a picture, say). */
  ask: (address: string) => Promise<T> = (at) => shell.tiles.fetchPage(at) as unknown as Promise<T>,
  /** A longer pause than the app's own, as the site's rules file sets it. */
  pauseMs = 0,
  pace?: FetchPace,
): Promise<T | null> {
  const origin = originOf(address);
  const wait = Math.max(
    0,
    (pace?.lastFetchAt ?? lastFetchAt.get(origin) ?? 0) + pauseMs - Date.now(),
  );
  if (wait > 0) await sleep(wait);
  // The site's session pauses: every page of it waits until the pause is over.
  for (let held = siteHeldFor(origin); held > 0; held = siteHeldFor(origin)) {
    if (!(await waitInSession(held, id))) return null;
  }
  if (!live(id) || rateStopped.has(id)) return null;
  try {
    const answer = await ask(address);
    // A job's diagnostics hear every status, also those whose rule retries, pauses or skips.
    if (
      typeof answer === 'object' &&
      answer !== null &&
      'status' in answer &&
      typeof answer.status === 'number'
    ) {
      jobSessions.get(id)?.onAnswer?.(answer.status);
    }
    return answer;
  } finally {
    const now = Date.now();
    lastFetchAt.set(origin, now);
    if (pace) pace.lastFetchAt = now;
  }
}

/** How long the session of the site of `origin` still pauses, in milliseconds. */
const siteHeldFor = (origin: string): number => (siteHeld.get(origin) ?? 0) - Date.now();

/** What the person sees and the log keeps of the answers of one address (see {@link askWithRules}). */
interface AnswerWatch {
  /** The importer whose page it is, for the log. */
  importerId?: string | null;
  /** Shown on the page while it waits to ask again; null when it asks again. */
  note?: (text: string | null) => void;
  /** The answer is a page: one that asks to confirm the reader is a person stops the session. */
  page?: boolean;
}

/** How asking for one address, with the rules of its answers, ended. */
type RuledAsk<T> =
  /** An answer to use: a success, or an error code its rule skips (`skipped` says so, in words). */
  | { kind: 'answer'; answer: T; skipped: string | null }
  /** No answer, after the tries its rule allows, or Stop was pressed while it waited. */
  | { kind: 'failed'; message: string }
  /** Its rule stopped the session. */
  | { kind: 'refused'; refusal: string }
  | { kind: 'cancelled' };

/** The rules the answers of a site's addresses follow: its rules file's, then Settings'. */
const answerLayers = (limits: SiteLimits): AnswerRuleLayers => ({
  site: limits.answers,
  ...settingsLayers(),
});

/**
 * Asks for one address as the app, and follows the rule of its answer
 * ({@link askFollowingRules}): every answer that is an error code, no
 * answer or a check page goes to the activity log with its code and
 * reason, its address, `Retry-After`, whether it was a check page, why
 * there was no answer and the rule that decided. A rule that pauses makes
 * every address of the site wait as long ({@link siteHeld}); one that
 * stops ends the session.
 */
async function askWithRules<T>(
  address: string,
  id: number,
  once: () => Promise<T | null>,
  layers: AnswerRuleLayers,
  watch: AnswerWatch = {},
): Promise<RuledAsk<T>> {
  const origin = originOf(address);
  const end = await askFollowingRules<T>({
    once,
    layers,
    page: watch.page === true,
    wait: (ms) => waitInSession(ms, id),
    holdSite: (ms) => {
      siteHeld.set(origin, Math.max(siteHeld.get(origin) ?? 0, Date.now() + ms));
    },
    log: (facts, decision) => {
      reportAnswer(watch.importerId ?? null, address, facts, decision);
    },
    ...(watch.note ? { note: watch.note } : {}),
    current: () => live(id),
  });
  switch (end.kind) {
    case 'answer':
    case 'failed':
      return end;
    case 'stop':
      // Only this session stops: other sessions and jobs go on.
      if (live(id)) {
        if (!rateStopped.has(id)) rateStopped.set(id, end.message);
        runOf(id)?.stop();
      }
      return { kind: 'refused', refusal: end.message };
    case 'ended':
      return rateStopped.has(id)
        ? { kind: 'refused', refusal: rateStopped.get(id)! }
        : live(id) && runOf(id)?.state.stopRequested
          ? { kind: 'failed', message: STOPPED_WAITING }
          : { kind: 'cancelled' };
  }
}

/** Said of a page whose site this app was waiting for when Stop was pressed. */
const STOPPED_WAITING = 'You stopped the session while this app waited to ask the site again.';

/** Keeps one answer that was not a success in the activity log, with the rule that decided. */
function reportAnswer(
  importerId: string | null,
  address: string,
  facts: AnswerFacts,
  decision: AnswerDecision,
): void {
  report({
    importerId,
    outcome: 'answer',
    message: decision.message,
    answer: {
      url: address,
      status: facts.status,
      reason: facts.status === null ? null : statusReason(facts.status) || null,
      retryAfter: facts.retryAfter,
      personCheck: facts.personCheck,
      networkError: facts.networkError,
      rule: decision.ruleText,
      next: decision.next,
      waitMs: decision.waitMs,
      attempt: decision.attempt,
    },
  });
}

/**
 * The robots.txt rules of the site of `origin` in go `id`, asked for once
 * in a go; a refusal when an answer for it stopped the session, null when
 * another go or a cancel took over. Its answers follow their rules, as
 * every address's do; one with no answer at all, after its tries, throws.
 */
async function robotsFor(
  shell: NonNullable<typeof desktop>,
  origin: string,
  id: number,
  layers: AnswerRuleLayers,
  /** The importer that asks, for the log. */
  importerId: string | null = null,
): Promise<RobotsRules | { refusal: string } | null> {
  const owner = anchoredPages.keptFor(id);
  const robots = robotsOf.get(origin);
  if (robots?.session === owner) return robots.rules;
  const rules = (async () => {
    const address = `${origin}/robots.txt`;
    const asked = await askWithRules<ShellFetchedPage>(
      address,
      id,
      () => fetchAsApp(shell, address, id),
      layers,
      { importerId },
    );
    if (asked.kind === 'cancelled') return null;
    if (asked.kind === 'refused') return { refusal: asked.refusal };
    if (asked.kind === 'failed') throw new Error(asked.message);
    const answer = asked.answer;
    const rules = [401, 403, 407, 451].includes(answer.status)
      ? rulesFromAnswer(null)
      : rulesFromAnswer(answer);
    // Not read: nothing is allowed, and a page says why, not that robots.txt said so.
    if (rules === DISALLOW_ALL) {
      const unread: RobotsRules = { ...DISALLOW_ALL };
      unreadRobots.set(
        unread,
        `This app could not read ${address}: the site answered ${statusText(answer.status)}. A robots.txt that cannot be read allows nothing, so this app reads nothing of the site by itself.`,
      );
      return unread;
    }
    return rules;
  })();
  robotsOf.set(origin, { session: owner, rules });
  return rules;
}

/** Why a site's robots.txt could not be read, for the rules that allow nothing in its place. */
const unreadRobots = new WeakMap<RobotsRules, string>();

/** How asking for one address as the app ended (see {@link askAsApp}). */
type AppAsk<T = ShellFetchedPage> =
  /** An answer: a success, or an error code its rule skips (`skipped` says so, in words). */
  | { kind: 'answer'; answer: T; skipped: string | null }
  | { kind: 'cancelled' }
  /** The site's rules file keeps the app off it: nothing was asked. */
  | { kind: 'kept-off' }
  /** An answer stopped the session (`refusal` says what the site answered). */
  | { kind: 'refused'; refusal: string }
  /** No answer after the tries its rule allows, or Stop was pressed while it waited. */
  | { kind: 'failed'; message: string }
  /** robots.txt does not allow it, and no permission covers it. */
  | { kind: 'robots' };

/**
 * Asks for one address as the app, reading by itself: the one way every
 * page and style sheet is fetched. An address the site's rules file keeps
 * the app off is never asked for (nor its robots.txt); otherwise robots.txt
 * first (once per site in a go), and an address it does not allow is asked
 * for only where the site's permission the file records covers it. Then
 * the address, after the pause, following the rule of its answer
 * ({@link askWithRules}).
 */
async function askAsApp<T = ShellFetchedPage>(
  shell: NonNullable<typeof desktop>,
  address: string,
  id: number,
  limits: SiteLimits,
  /** How the address is asked for, and the site's own pause (see {@link fetchAsApp}). */
  how?: { ask: (address: string) => Promise<T>; pauseMs: number },
  pace?: FetchPace,
  watch?: AnswerWatch,
): Promise<AppAsk<T>> {
  if (keptOff(limits, address)) return { kind: 'kept-off' };
  // What Settings say of the answers, read once; Settings keeps it current after that.
  if (!useAnswerRules.getState().loaded) await loadAnswerRules();
  const layers = answerLayers(limits);
  const robots = await robotsFor(
    shell,
    new URL(address).origin,
    id,
    layers,
    watch?.importerId ?? null,
  );
  if (!robots)
    return rateStopped.has(id)
      ? { kind: 'refused', refusal: rateStopped.get(id)! }
      : { kind: 'cancelled' };
  if ('refusal' in robots) return { kind: 'refused', refusal: robots.refusal };
  const verdict = fetchVerdict(robots, limits, address).verdict;
  if (verdict === 'kept-off') return { kind: 'kept-off' };
  if (verdict === 'robots') {
    const unread = unreadRobots.get(robots);
    return unread ? { kind: 'failed', message: unread } : { kind: 'robots' };
  }
  const pauseMs = Math.max(how?.pauseMs ?? limits.pauseMs ?? 1000, (robots.crawlDelay ?? 0) * 1000);
  const pacing = (robots.crawlDelay ?? 0) > 0 ? undefined : pace;
  const ask = () =>
    how
      ? fetchAsApp(shell, address, id, how.ask, pauseMs, pacing)
      : fetchAsApp<T>(shell, address, id, undefined, pauseMs, pacing);
  // A positive Crawl-delay applies across all workers of the origin, not just one.
  const origin = new URL(address).origin;
  const once = async (): Promise<T | null> => {
    if ((robots.crawlDelay ?? 0) <= 0) return ask();
    const previous = crawlTurns.get(origin) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const turn = new Promise<void>((resolve) => {
      release = resolve;
    });
    crawlTurns.set(origin, turn);
    await previous;
    try {
      return await ask();
    } finally {
      release();
      if (crawlTurns.get(origin) === turn) crawlTurns.delete(origin);
    }
  };
  return askWithRules(address, id, once, layers, watch);
}

// ---------------------------------------------------------------------------
// Whole pictures of maps (see `ImportContext.wholePicture` in the importer contract)

/**
 * How an importer's convert call has whole pictures of maps fetched and
 * cut (`ImportContext.wholePicture`), in go `id`, for the page at
 * `pageUrl`: each picture asked for as every page is ({@link askAsApp}:
 * the site's rules file, `robots.txt`, the pause, the app's own name),
 * then cut by the shell as "New map from a picture" cuts a picture. `cuts` gathers the
 * names of the cuts made, so those no saved pack names are thrown away.
 */
function wholePictures(
  shell: NonNullable<typeof desktop>,
  importer: AtlasImporter,
  pageUrl: string,
  id: number,
  cuts: string[],
): (request: WholePictureRequest) => Promise<WholePicture> {
  const failed = (problem: WholePictureProblem, message: string): WholePicture => ({
    ok: false,
    problem,
    message,
  });
  return async (request) => {
    // What an importer hands over is checked as it is, whatever its type says.
    const given = request as unknown as { url?: unknown } | null | undefined;
    const url = typeof given?.url === 'string' ? given.url.trim() : '';
    if (!isAllowedPageUrl(url)) return failed('failed', 'This app does not read that address.');
    // The page's site's rules file: its addresses kept off, its permission and its pause.
    const limits = limitsOf(importer, pageUrl);
    const pauseMs = sitePauseMs(importer, pageUrl);
    try {
      const asked = await askAsApp(
        shell,
        url,
        id,
        limits,
        { ask: (at) => shell.tiles.fetchPicture(at), pauseMs },
        undefined,
        { importerId: importer.id },
      );
      if (asked.kind === 'cancelled') return failed('cancelled', 'The session was stopped.');
      if (asked.kind === 'kept-off') return failed('kept-off', keptOffMessage(url));
      if (asked.kind === 'refused') return failed('stop', asked.refusal);
      if (asked.kind === 'failed') return failed('failed', asked.message);
      if (asked.kind === 'robots') return failed('stop', robotsStopMessage(url, limits));
      const answer = asked.answer;
      if (asked.skipped) {
        return failed([404, 410].includes(answer.status) ? 'missing' : 'failed', asked.skipped);
      }
      if (answer.picture === null) {
        return answer.tooLarge
          ? failed('size', 'Its file is larger than this app keeps.')
          : failed('missing', 'The site has no picture at its address.');
      }
      cuts.push(answer.picture);
      if (!live(id)) return failed('cancelled', 'The session was stopped.');
      const cut = await shell.tiles.cutPicture(answer.picture);
      if (!cut.ok) {
        const problem = (['format', 'size', 'missing'] as const).find((p) => p === cut.problem);
        return {
          ...failed(problem ?? 'failed', cut.message ?? 'It could not be cut into map images.'),
          ...(problem === 'size' ? { width: cut.width, height: cut.height } : {}),
        };
      }
      return {
        ok: true,
        picture: answer.picture,
        width: cut.width,
        height: cut.height,
        maxZoom: cut.maxZoom,
        tileSize: cut.tileSize,
        extension: cut.extension === 'png' ? 'png' : 'jpg',
      };
    } catch (error) {
      if (!live(id)) return failed('cancelled', 'The session was stopped.');
      return failed('failed', `It could not be read: ${errorText(error)}`);
    }
  };
}

// ---------------------------------------------------------------------------
// 3D models of maps (see `ImportContext.sceneModel` in the importer contract)

/**
 * How an importer's convert call has the 3D models of maps fetched and
 * built (`ImportContext.sceneModel`), in go `id`, for the page at
 * `pageUrl`: the model, or each of its pieces in order, asked for as every
 * page is ({@link askAsApp}: the site's rules file, `robots.txt`, the
 * pause, the app's own name), on the site of the page only; then joined
 * and built by the shell with Atlas's 3D builder. `builds` gathers the
 * names of the builds made, so those no saved pack names are thrown away.
 */
function sceneModels(
  shell: NonNullable<typeof desktop>,
  importer: AtlasImporter,
  pageUrl: string,
  id: number,
  builds: string[],
): (request: unknown) => Promise<SceneModel> {
  const failed = (problem: SceneModelProblem, message: string): SceneModel => ({
    ok: false,
    problem,
    message,
  });
  return async (given) => {
    // What an importer hands over is checked as it is, whatever its type says.
    const request = checkSceneModelRequest(given);
    if (typeof request === 'string') return failed('failed', request);
    // A model made on this computer is only for a game files build (`gameFiles.ts`).
    if (request.model !== undefined) {
      return failed('failed', 'This app reads a model of a page from its site only.');
    }
    const addresses = request.url !== undefined ? [request.url] : (request.pieces?.urls ?? []);
    if (!addresses.every((address) => sameSite(pageUrl, address))) {
      return failed('failed', 'This app reads a model only on the site of the page read.');
    }
    const field = request.pieces?.field ?? null;
    // The page's site's rules file: its addresses kept off, its permission and its pause.
    const limits = limitsOf(importer, pageUrl);
    const pauseMs = sitePauseMs(importer, pageUrl);
    let build: string | null = null;
    try {
      for (const url of addresses) {
        const asked = await askAsApp(
          shell,
          url,
          id,
          limits,
          { ask: (at) => shell.tiles.fetchModel(at, build, field), pauseMs },
          undefined,
          { importerId: importer.id },
        );
        if (asked.kind === 'cancelled') return failed('cancelled', 'The session was stopped.');
        if (asked.kind === 'kept-off') return failed('kept-off', keptOffMessage(url));
        if (asked.kind === 'refused') return failed('stop', asked.refusal);
        if (asked.kind === 'failed') return failed('failed', asked.message);
        if (asked.kind === 'robots') return failed('stop', robotsStopMessage(url, limits));
        const answer = asked.answer;
        if (asked.skipped) {
          return failed([404, 410].includes(answer.status) ? 'missing' : 'failed', asked.skipped);
        }
        if (answer.build === null) {
          if (answer.tooLarge) return failed('size', 'Its model is larger than this app keeps.');
          return answer.noField
            ? failed('missing', 'A piece of its model holds no model.')
            : failed('missing', 'The site has no model at its address.');
        }
        if (build === null) builds.push(answer.build);
        build = answer.build;
        if (!live(id)) return failed('cancelled', 'The session was stopped.');
      }
      if (build === null) return failed('missing', 'The site has no model at its address.');
      // The original model is kept with the game once saved, to build it again without a download.
      return await builtScene(shell.tiles, build, request);
    } catch (error) {
      if (!live(id)) return failed('cancelled', 'The session was stopped.');
      return failed('failed', `It could not be read: ${errorText(error)}`);
    }
  };
}

/**
 * Builds the model kept in `build` as `request` says (its addresses left
 * out), keeping the original model with the build for the save to keep
 * with the game: the scene the importer gets, or why there is none. A
 * model from a site is one small finished model, so it is kept whole, as
 * one cell (each picture in it once), when it is small enough, as the
 * site's own viewer loads it.
 */
async function builtScene(
  tiles: Pick<NonNullable<typeof desktop>['tiles'], 'buildScene'>,
  build: string,
  request: SceneModelRequest,
): Promise<SceneModel> {
  const { url: _url, pieces: _pieces, model: _model, ...how } = request;
  const built = await tiles.buildScene(build, { ...how, keepModel: true, oneCell: true });
  if (!built.ok || !built.rendered) {
    const problem = (['format', 'size', 'missing'] as const).find((p) => p === built.problem);
    return {
      ok: false,
      problem: problem ?? 'failed',
      message: built.message ?? 'The model could not be built.',
    };
  }
  const scene = sceneSchema.safeParse(built.scene);
  if (!scene.success) {
    return {
      ok: false,
      problem: 'failed',
      message: 'The model was built into a scene this app cannot show.',
    };
  }
  return {
    ok: true,
    build,
    scene: scene.data,
    width: built.rendered.width,
    height: built.rendered.height,
    worldTransform: built.rendered.worldTransform,
    layers: built.rendered.layers.map(({ id: floor, url, minZoom, maxZoom, tileSize }) => ({
      id: floor,
      url,
      minZoom,
      maxZoom,
      tileSize,
    })),
    triangles: built.triangles,
    warnings: built.warnings.slice(0, 20),
  };
}

/** Why a map is not built again: the game keeps no model for it. */
export const NO_KEPT_MODEL =
  'No model of this map is kept with the game, so it is built again only when it is read again from its site.';

/**
 * How an importer's convert call has the 3D models of maps built again,
 * in a game `packId` built again from its saved pages, in go `id`: from
 * the original model the game keeps for the map's folder, with nothing
 * fetched (the request's addresses are not used). A map whose model is
 * not kept is not built. `builds` gathers the builds made, as
 * {@link sceneModels} does. Exported for tests.
 */
export function keptSceneModels(
  tiles: Pick<NonNullable<typeof desktop>['tiles'], 'reuseModel' | 'buildScene'>,
  packId: string,
  isCurrent: () => boolean,
  builds: string[],
): (request: unknown) => Promise<SceneModel> {
  const failed = (problem: SceneModelProblem, message: string): SceneModel => ({
    ok: false,
    problem,
    message,
  });
  return async (given) => {
    const request = checkSceneModelRequest(given);
    if (typeof request === 'string') return failed('failed', request);
    if (request.model !== undefined) {
      return failed('failed', 'This app reads a model of a page from its site only.');
    }
    try {
      const build = await tiles.reuseModel(packId, request.folder);
      if (build === null) return failed('missing', NO_KEPT_MODEL);
      builds.push(build);
      if (!isCurrent()) return failed('cancelled', 'The session was stopped.');
      return await builtScene(tiles, build, request);
    } catch (error) {
      if (!isCurrent()) return failed('cancelled', 'The session was stopped.');
      return failed('failed', `It could not be built again: ${errorText(error)}`);
    }
  };
}

/**
 * Fetches the addresses an importer names for `url`, as the app, one at a
 * time ({@link askAsApp}): robots.txt first (once per site in a go), then
 * each address after the pause. Each answer follows its rule (see
 * `answers.ts`): an answer whose rule stops the session stops here, and
 * so does an address robots.txt does not allow that no permission covers.
 * A page that is skipped is not read (401, 403, 407 and 451 here, saying
 * what the site answered; any other code is handed to the importer, which
 * says it), and the go goes on. So is a page whose address, or an address
 * it needs, the site's rules file keeps the app off.
 */
async function fetchPage(
  shell: NonNullable<typeof desktop>,
  url: string,
  fetcher: PageFetch,
  importer: AtlasImporter,
  id: number,
  reading: Reading,
  pace?: FetchPace,
  /** Called with what the site answered while this app waits to ask it again. */
  note?: (text: string | null) => void,
): Promise<PageRead> {
  if (keptOff(limitsOf(importer, url), url)) {
    return { state: 'failed', message: keptOffMessage(url) };
  }
  const named = fetchAddresses(fetcher, url);
  if (!named.ok) return { state: 'failed', message: named.message };
  const fetched: FetchedPage[] = [];
  /** The answer to the page's own first address, for what its site said of it. */
  let first: ShellFetchedPage | null = null;
  const stop = (message: string): PageRead => {
    report({ importerId: importer.id, outcome: 'failed', message });
    return { state: 'refused', message };
  };
  try {
    // The addresses named first, then once those more the importer names from what they gave.
    const addresses = [...named.addresses];
    let askedMore = false;
    for (let at = 0; at < addresses.length || !askedMore; at++) {
      if (at === addresses.length) {
        askedMore = true;
        addresses.push(...moreFetchAddresses(fetcher, url, fetched));
        if (at === addresses.length) break;
      }
      const address = addresses[at]!;
      // The page of another anchor read before in this go or session: not asked for again.
      const before = anchoredPages.get(id, url, address) ?? sharedAnswers.get(id, address);
      if (before) {
        fetched.push(before);
        continue;
      }
      // The page's own answer that "Check for changes" got just before, when it had changed.
      let answer = at === 0 ? takePrefetched(id, address) : undefined;
      if (!answer) {
        const limits = limitsOf(importer, address);
        const asked = await askAsApp(shell, address, id, limits, undefined, pace, {
          importerId: importer.id,
          page: true,
          ...(note ? { note } : {}),
        });
        if (asked.kind === 'cancelled') return { state: 'cancelled' };
        if (asked.kind === 'kept-off') return { state: 'failed', message: keptOffMessage(address) };
        if (asked.kind === 'refused') return stop(asked.refusal);
        if (asked.kind === 'failed') return { state: 'failed', message: asked.message };
        if (asked.kind === 'robots')
          return { state: 'failed', message: robotsStopMessage(address, limits, false) };
        answer = asked.answer;
        if (asked.skipped && [401, 403, 407, 451].includes(answer.status)) {
          return { state: 'failed', message: asked.skipped };
        }
      }
      if (at === 0) first = answer;
      // What the site says of the answer is kept beside the page, never in its data.
      const { retryAfter: _, etag: _etag, lastModified: _modified, ...page } = answer;
      fetched.push(page);
      if (live(id)) anchoredPages.keep(id, url, address, page);
      // An address besides the page's own (a wiki's site information) is the same for its other
      // pages; the more addresses named from what a page gave are its own.
      if (at > 0 && at < named.addresses.length) sharedAnswers.keep(id, address, page);
    }
  } catch (error) {
    if (!live(id)) return { state: 'cancelled' };
    const message = `The ${reading === 'map' ? 'page' : 'list of pages'} could not be read: ${errorText(error)}`;
    return { state: 'failed', message };
  }
  if (!live(id)) return { state: 'cancelled' };
  const data = JSON.stringify({ fetched });
  if (data.length > MAX_PAGE_DATA_CHARS) {
    return { state: 'failed', message: 'The page provided more data than this app accepts.' };
  }
  // What the site said of the page, kept for "Check for changes" once the page is saved.
  const revision = revisionOfPage(fetcher, url, fetched);
  const own = first;
  const mark: NonNullable<Extract<PageRead, { state: 'ready' }>['mark']> = {
    ...(own?.etag ? { etag: own.etag } : {}),
    ...(own?.lastModified ? { lastModified: own.lastModified } : {}),
    ...(revision ?? {}),
    ...(own && own.status >= 200 && own.status < 300 ? { hash: await pageHash(own.text) } : {}),
  };
  return { state: 'ready', data, mark };
}

/**
 * The answers "Check for changes" got for pages that changed, by session,
 * by address: the session that reads those pages again takes each once,
 * rather than asking the site for it a second time.
 */
const prefetchedOf = new Map<number, Map<string, ShellFetchedPage>>();

/** The answer kept for `address` in session `id`, taken out; none when there is none. */
function takePrefetched(id: number, address: string): ShellFetchedPage | undefined {
  const kept = prefetchedOf.get(id);
  const answer = kept?.get(address);
  if (answer) kept!.delete(address);
  return answer;
}

// ---------------------------------------------------------------------------
// The style sheets of a wiki's pages (see `pageStyles.ts`)

/** The style work of pages read, one step after the other: the end of a session waits for it. */
let stylesWork: Promise<unknown> = Promise.resolve();

const queueStyles = (work: () => Promise<void>) => {
  stylesWork = stylesWork.then(work).catch(() => undefined);
};

/** Whether this app fetches style sheets itself: a build that downloads, with downloads on. */
const fetchesSheets = () => __ATLAS_DOWNLOADS__ && downloadsOffered(useAtlas.getState());

/** How a page's style sheets came, for keeping them once the page is saved. */
type PageSheets =
  { way: 'fetch'; pageData: string } | { way: 'window' | 'browse'; styles: PageStyles | null };

/**
 * For a page that an importer that keeps style sheets (`styleReader`) has
 * read in the window: the step that runs the style reader once the page's
 * data is read, with the marks of the sheets kept for its game, and what
 * it read. Null for an importer without one.
 */
function windowStyles(
  shell: NonNullable<typeof desktop>,
  importer: AtlasImporter,
  url: string,
  bridge: ImportWindowBridge = shell.importWindow,
): { afterRead: () => Promise<void>; sheets: () => PageSheets } | null {
  const reader = importer.styleReader;
  // A page with a reader of its own is read for its data only (`pageReaderFor`).
  if (!reader || ownPageReaderOf(importer, url) !== null) return null;
  let styles: PageStyles | null = null;
  return {
    afterRead: async () => {
      const packs = useAtlas.getState().library?.packs ?? [];
      const marks = await marksFor(shell.library, gameOfSite(importer, url, packs));
      styles = await readPageStyles(
        (script, argument) => bridge.runOnce(script, argument),
        reader,
        marks,
      );
    },
    sheets: () => ({ way: 'window', styles }),
  };
}

/** Keeps the style sheets a page came with, once the page is saved in game `packId`. */
function keepStylesOf(
  shell: NonNullable<typeof desktop>,
  importer: AtlasImporter,
  url: string,
  packId: string,
  id: number,
  sheets: PageSheets | null,
): void {
  if (!importer.styleReader || !sheets) return;
  noteGameOfSite(importer, url, packId);
  // The style sheets the app fetches for the page follow its site's rules file.
  limitsOf(importer, url);
  const library = shell.library;
  if (sheets.way === 'fetch') {
    const { pageData } = sheets;
    queueStyles(() => keepFetchedStyles(library, { packId, pageUrl: url, pageData, session: id }));
    return;
  }
  const { way, styles } = sheets;
  if (!styles) return;
  noteHandedStyles(packId, styles);
  const fileHosts = siteInfoOf(importer, url).fileHosts ?? [];
  queueStyles(() =>
    keepPageStyles(library, {
      packId,
      way,
      pageUrl: url,
      styles,
      session: id,
      fetches: way === 'window' && fetchesSheets(),
      fileHosts,
    }),
  );
}

// ---------------------------------------------------------------------------
// The pictures and fonts of a wiki's own look (see `lookFiles.ts`)

/** By game: the look of its last save whose files wait to be fetched, and the page it came from. */
const lookWaiting = new Map<string, { look: WikiLook; importer: AtlasImporter; pageUrl: string }>();
/** The files of each game asked for in the go `session` (tried once a go). */
let lookTried: { session: number; byGame: Map<string, Set<string>> } = {
  session: -1,
  byGame: new Map(),
};

/**
 * Once a game whose pack keeps a wiki's look (`look.json`) is saved: fetches
 * the look's pictures and fonts that are not here yet, after the style
 * work before it, as the app fetches pages ({@link askAsApp}): the site's
 * rules file, its `robots.txt`, the pause and the app's own name; only
 * from the page's own host or one its importer names for files, never for
 * pages read as the person browsed, and only where the app fetches style
 * sheets itself. A refusal of the site stops the rest.
 */
function queueLookFiles(
  shell: NonNullable<typeof desktop>,
  importer: AtlasImporter,
  pageUrl: string,
  packId: string,
  look: WikiLook,
): void {
  if (!fetchesSheets() || !(look.files ?? []).some((file) => file.remote)) return;
  const waiting = lookWaiting.has(packId);
  lookWaiting.set(packId, { look, importer, pageUrl });
  if (waiting) return;
  const id = session;
  queueStyles(async () => {
    const next = lookWaiting.get(packId);
    lookWaiting.delete(packId);
    if (!next || !fetchesSheets() || !live(id)) return;
    const here = await shell.library.look(packId).catch(() => null);
    if (!here) return;
    if (lookTried.session !== id) lookTried = { session: id, byGame: new Map() };
    const tried = lookTried.byGame.get(packId) ?? new Set<string>();
    lookTried.byGame.set(packId, tried);
    const info = siteInfoOf(next.importer, next.pageUrl);
    const kept = await fetchLookFiles(
      next.look,
      next.pageUrl,
      info.fileHosts ?? [],
      here,
      tried,
      lookFetcher(shell, next.importer, next.pageUrl, packId, id),
    );
    // Guides shows the files kept now, where it shows the game.
    if (kept > 0 && useLookHere.getState().packId === packId) await refreshLookHere(packId);
  });
}

/**
 * How one file of a wiki's look (or of the sheets of its original pages)
 * is fetched in session `id`, as the app fetches pages ({@link askAsApp}),
 * and kept in game `packId`.
 */
function lookFetcher(
  shell: NonNullable<typeof desktop>,
  importer: AtlasImporter,
  pageUrl: string,
  packId: string,
  id: number,
): (file: { remote: string; file: string }, most: number) => Promise<LookFetchOutcome> {
  const limits = limitsOf(importer, pageUrl);
  const pauseMs = sitePauseMs(importer, pageUrl);
  return async (file, most) => {
    try {
      const asked = await askAsApp(
        shell,
        file.remote,
        id,
        limits,
        { ask: (at) => shell.tiles.fetchLookFile(packId, at, file.file, most), pauseMs },
        undefined,
        { importerId: importer.id },
      );
      if (asked.kind === 'cancelled' || asked.kind === 'refused') return { kind: 'stop' };
      if (asked.kind !== 'answer') return { kind: 'not' };
      const answer = asked.answer;
      return answer.kept !== null ? { kind: 'kept', bytes: answer.kept } : { kind: 'not' };
    } catch {
      return { kind: 'not' };
    }
  };
}

// ---------------------------------------------------------------------------
// A wiki's original pages (see `originalView/keepOriginals.ts`)

/** The most characters of original pages one convert call holds until they are kept. */
const MAX_ORIGINALS_HELD_CHARS = 64 * 1024 * 1024;

/** Whether this app keeps original pages: a build that downloads, in the desktop app. */
const keepsOriginals = () => __ATLAS_DOWNLOADS__ && desktop !== null;

/** By game: the original pages waiting to be kept, and how their sheets' files are fetched. */
const originalsWaiting = new Map<
  string,
  { pages: Map<string, OriginalPage>; importer: AtlasImporter; pageUrl: string; fetches: boolean }
>();

/**
 * Once a game whose pack keeps a wiki's look is saved: keeps the original
 * pages its importer handed over (see `keepOriginals.ts`), after the style
 * work before it, then fetches the pictures and fonts their sheets show
 * that are not here yet, as {@link queueLookFiles} fetches the look's own:
 * never for pages read as the person browsed (`fetches` false), and only
 * where the app fetches style sheets itself.
 */
function queueOriginals(
  shell: NonNullable<typeof desktop>,
  importer: AtlasImporter,
  pageUrl: string,
  packId: string,
  pages: readonly OriginalPage[],
  fetches: boolean,
): void {
  if (pages.length === 0) return;
  const waiting = originalsWaiting.get(packId);
  const held = waiting?.pages ?? new Map<string, OriginalPage>();
  for (const one of pages) held.set(one.guideId, one);
  originalsWaiting.set(packId, { pages: held, importer, pageUrl, fetches });
  if (waiting) return;
  const id = session;
  queueStyles(async () => {
    const next = originalsWaiting.get(packId);
    originalsWaiting.delete(packId);
    const entry = useAtlas.getState().catalog.find((one) => one.id === packId);
    if (!next || !entry) return;
    const packUrl = new URL(entry.url, document.baseURI).href;
    const index = await keepOriginals(
      {
        packUrl,
        keepText: (file, text) => shell.tiles.keepLookText(packId, file, text),
        keptSheets: () => shell.library.styleTexts(packId),
      },
      [...next.pages.values()],
    ).catch(() => null);
    if (!index) return;
    const shown = () => useOriginals.getState().packId === packId;
    if (shown()) await refreshOriginals(packId, packUrl);
    if (!next.fetches || !fetchesSheets() || !live(id)) return;
    const here = await shell.library.look(packId).catch(() => null);
    if (!here) return;
    if (lookTried.session !== id) lookTried = { session: id, byGame: new Map() };
    const tried = lookTried.byGame.get(packId) ?? new Set<string>();
    lookTried.byGame.set(packId, tried);
    const files = index.files.map((file) => ({
      id: file.file.slice('look/'.length).replace(/\.[a-z0-9]+$/u, ''),
      type: file.file.endsWith('.png') ? ('picture' as const) : ('font' as const),
      file: file.file,
      remote: file.remote,
    }));
    const kept = await fetchLookFiles(
      { files },
      next.pageUrl,
      siteInfoOf(next.importer, next.pageUrl).fileHosts ?? [],
      here,
      tried,
      lookFetcher(shell, next.importer, next.pageUrl, packId, id),
      MAX_ORIGINAL_BYTES,
    );
    // Guides shows the files kept now, where it shows the game.
    if (kept > 0 && shown()) await refreshOriginals(packId, packUrl);
  });
}

/**
 * Once the pages of session `id` are read: fetches the style sheets they
 * named that are not kept yet, with the rules of pages (`pageStyles.ts`).
 * Nothing is fetched when the session stopped before its end.
 */
function afterSessionStyles(
  shell: NonNullable<typeof desktop>,
  id: number,
  stopped: boolean,
): void {
  queueStyles(() =>
    fetchSessionStyles(shell.library, id, stopped, (address) => fetchSheet(shell, address, id)),
  );
  queueStyles(() => layOutOnceSheetsCame(shell, id));
}

// ---------------------------------------------------------------------------
// Laying pages out as a browser shows them (see `pageLayouts.ts` and `layoutFrame/`)

/**
 * Laying out the pages one convert call asks for (`ImportContext.layOut`),
 * with the style sheets kept for game `packId` (none when it is not known
 * yet): in a build with downloads only. `onPage` is called as each page is
 * about to be laid out.
 */
function layoutsFor(
  packId: string | null,
  onPage?: () => void,
  sheets?: Promise<readonly KeptSheetText[]>,
): PageLayouts | null {
  const shell = desktop;
  if (!__ATLAS_DOWNLOADS__ || !shell || !downloadsOffered(useAtlas.getState())) return null;
  return pageLayouts({
    sheets: () =>
      sheets ??
      (packId ? shell.library.styleTexts(packId) : Promise.resolve([] as KeptSheetText[])),
    open: () => openLayoutFrame(),
    ...(onPage ? { onPage } : {}),
  });
}

/** By session: the games some of whose pages were written without being laid out, for want of their sheets. */
const unlaid = new Map<number, Set<string>>();

/**
 * Notes that some pages of session `id` went into game `packId` without
 * being laid out because its sheets were not kept yet (a wiki's first
 * session: the sheets its pages link to are fetched after its pages).
 */
function noteUnlaid(id: number, packId: string, tally: LayoutTally | null): void {
  if (!tally || tally.noSheets === 0) return;
  const games = unlaid.get(id) ?? new Set<string>();
  games.add(packId);
  unlaid.set(id, games);
}

/**
 * Once the style sheets of session `id` are kept: a game some of whose
 * pages were written without being laid out, for want of its sheets, is
 * built again from its saved pages if it keeps sheets now, so those pages
 * are laid out too. Nothing is fetched for it.
 */
async function layOutOnceSheetsCame(shell: NonNullable<typeof desktop>, id: number): Promise<void> {
  const games = unlaid.get(id);
  unlaid.delete(id);
  if (!__ATLAS_DOWNLOADS__ || !games) return;
  for (const packId of games) {
    const kept = await shell.library.styleTexts(packId).catch((): KeptSheetText[] => []);
    if (kept.some((sheet) => sheet.address !== undefined))
      void rebuildPack(packId, { quiet: true });
  }
}

/**
 * Fetches one style sheet as the app fetches a page ({@link askAsApp}):
 * not at all where the rules file of the site of a page read on its origin
 * keeps the app off it, else robots.txt first (once per site in a go),
 * after the pause, and a refusal or a page in place of the sheet (a check
 * that the reader is a person) stops asking.
 */
async function fetchSheet(
  shell: NonNullable<typeof desktop>,
  address: string,
  id: number,
): Promise<SheetAnswer> {
  if (!fetchesSheets()) return { kind: 'cancelled' };
  try {
    // The limits of the site of a page read whose origin the sheet shares; none on another host.
    const asked = await askAsApp(
      shell,
      address,
      id,
      limitsByOrigin.get(new URL(address).origin) ?? {},
    );
    if (asked.kind === 'cancelled') return { kind: 'cancelled' };
    if (asked.kind === 'kept-off') return { kind: 'not', reason: 'kept-off' };
    if (asked.kind === 'refused') return { kind: 'not', reason: 'refused', stop: true };
    if (asked.kind === 'failed') return { kind: 'not', reason: 'failed' };
    if (asked.kind === 'robots') return { kind: 'not', reason: 'robots' };
    return sheetFromAnswer({ ...asked.answer, refusal: null });
  } catch {
    return { kind: 'not', reason: 'failed' };
  }
}

/**
 * The importer's page measuring step for `url`, when the person ticked
 * "Measure the map picture from the page" and this app can do it.
 */
function measureStep(importer: AtlasImporter, url: string): string | null {
  if (!__ATLAS_DOWNLOADS__ || !downloadsOffered(useAtlas.getState())) return null;
  if (!(useImport.getState().measureFromPage ?? usedAdding().measure)) return null;
  return pageMeasureStep(importer, url);
}

/** Ticks or unticks "Measure the map picture from the page". */
export function setMeasureFromPage(on: boolean): void {
  useImport.setState({ measureFromPage: on });
}

/**
 * Whether "Measure the map picture from the page" can be offered for these
 * map page addresses: in an app that downloads map images, when the
 * importer of at least one of them measures such pages.
 */
export async function pageMeasureOffered(urls: readonly string[]): Promise<boolean> {
  if (!__ATLAS_DOWNLOADS__ || !desktop || !downloadsOffered(useAtlas.getState())) return false;
  if (urls.length === 0) return false;
  const importers = await loadImporters();
  return urls.some((url) => {
    const importer = findImporter(importers, url);
    return importer !== null && pageMeasureStep(importer, url) !== null;
  });
}

/** Starts an import from a page address. */
export function startImport(text: string): Promise<void> {
  return counted(() => importOne(text));
}

/**
 * Sessions and single pages being added now, counted, so that what adds
 * one source after another (`foundAdding.ts`) waits until the steps of one
 * are quite over, its last step shown, before it starts the next.
 */
let addingNow = 0;
let quietListeners: (() => void)[] = [];

async function counted<T>(work: () => Promise<T>): Promise<T> {
  addingNow += 1;
  try {
    return await work();
  } finally {
    addingNow -= 1;
    if (addingNow === 0) {
      const listeners = quietListeners;
      quietListeners = [];
      for (const listener of listeners) listener();
    }
  }
}

/** Resolves once no session or single page is being added. */
export function addingOver(): Promise<void> {
  return addingNow === 0
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        quietListeners.push(resolve);
      });
}

async function importOne(text: string): Promise<void> {
  const shell = desktop;
  if (!shell) return;
  const url = text.trim();
  const id = ++session;
  const importers = await loadImporters();
  const refusal = refusalFor(importers, url);
  const importer = refusal ? null : findImporter(importers, url);
  if (refusal) {
    report({ importerId: null, outcome: 'failed', message: refusal });
    setPhase({ kind: 'failed', message: refusal });
    return;
  }
  if (!importer) {
    const message = unrecognisedMessage(
      url,
      importers.map((i) => i.title),
    );
    report({ importerId: null, outcome: 'failed', message });
    setPhase({
      kind: 'failed',
      message,
      ...(isAllowedPageUrl(url) && canSetUp(importers) ? { setUp: url } : {}),
    });
    return;
  }
  currentImporter = importer.id;
  const site = await readingOf(importer, url);
  const styles = keptInWindow(importer, url, site?.way) ? windowStyles(shell, importer, url) : null;
  const read = await readPage(
    shell,
    url,
    importer,
    id,
    (waiting) => {
      setPhase({ kind: 'waiting', url, importer: importer.title, ...waiting });
    },
    'map',
    measureStep(importer, url),
    null,
    site?.way,
    styles?.afterRead,
  );
  if (read.state === 'cancelled') return;
  if (read.state !== 'ready') {
    if (id === session) {
      setPhase(
        read.state === 'refused'
          ? refusedPhase(read.message, url, site)
          : failedPhase(read.message),
      );
    }
    return;
  }
  const pages = importer.fetch ? { pages: true } : {};
  setPhase({ kind: 'converting', url, importer: importer.title, ...pages });
  const layouts = layoutsFor(gameOfSite(importer, url, useAtlas.getState().library?.packs ?? []));
  const outcome = await convertAndSave(
    importer,
    {
      url,
      pageData: read.data,
      importedAt: new Date().toISOString(),
      observations: read.page,
      ...(site ? { way: site.way } : {}),
    },
    false,
    true,
    () => {
      if (id === session) {
        setPhase({ kind: 'converting', url, importer: importer.title, measuring: true });
      }
    },
    {
      onWaiting: () => {
        if (id === session) {
          setPhase({ kind: 'converting', url, importer: importer.title, waiting: true, ...pages });
        }
      },
      layouts,
    },
  );
  layouts?.close();
  reportPhase(importer.id, outcome);
  if (outcome.kind === 'done') {
    noteUnlaid(id, outcome.packId, layouts?.tally() ?? null);
    keepStylesOf(
      shell,
      importer,
      url,
      outcome.packId,
      id,
      sheetsOf(importer, url, site, read, styles),
    );
    // What the window kept for an offline copy of the site, where its rules file asks for one,
    // then the pictures its data files name that it does not hold yet.
    const packId = outcome.packId;
    void keepOffline(shell, packId).then((kept) => {
      if (!kept) return;
      noteOfflinePictures(importer, url, packId);
      return fetchOfflinePictures(shell.importWindow);
    });
  }
  afterSessionStyles(shell, id, false);
  // A map added: its images download at once, where the default settings of adding say so.
  if (outcome.kind === 'done' && outcome.mapId) void downloadAddedImages([outcome.packId]);
  if (id !== session) return;
  setPhase(
    outcome.kind === 'failed' && outcome.refused
      ? refusedPhase(outcome.message, url, site)
      : outcome,
  );
}

/** How the style sheets of a page read came: in its fetched data, or from the window. */
function sheetsOf(
  importer: AtlasImporter,
  url: string,
  site: SiteReading | undefined,
  read: { data: string },
  styles: { sheets: () => PageSheets } | null,
): PageSheets | null {
  if (styles) return styles.sheets();
  return fetcherFor(importer, 'map', url, site?.way) ? { way: 'fetch', pageData: read.data } : null;
}

const failedPhase = (message: string): ImportPhase => ({ kind: 'failed', message });

/** A page the site refused, with a way to read the site in a window instead when it offers one. */
function refusedPhase(message: string, url: string, site: SiteReading | undefined): ImportPhase {
  const hint = withWindowHint(message, site);
  return {
    kind: 'failed',
    message: hint,
    refused: true,
    ...(hint !== message ? { how: url } : {}),
  };
}

/** Stops waiting and closes the page window; a run stops with it. */
export async function cancelImport(): Promise<void> {
  if (useImport.getState().phase.kind === 'waiting') {
    report({ importerId: currentImporter, outcome: 'cancelled' });
  }
  currentRun?.cancel();
  if (shownListing) cancelJobSession(shownListing.run);
  shownListing = null;
  session++;
  setPhase({ kind: 'idle' });
  if (__ATLAS_DOWNLOADS__ && desktop && downloadsOffered(useAtlas.getState())) {
    // A page of a run may be measuring its map's picture.
    await desktop.tiles.cancelPicture().catch(() => undefined);
  }
  if (desktop) await closeWindow(desktop);
}

/**
 * Whether pages are being read or a game is being changed now: a page
 * open or turned into its game (a game built again from saved pages too),
 * a session of pages or lists going, or the person browsing a wiki.
 */
export const sessionGoing = (phase: ImportPhase): boolean =>
  (phase.kind === 'games' && phase.step === 'going') ||
  phase.kind === 'waiting' ||
  phase.kind === 'converting' ||
  (phase.kind === 'browse' && !phase.ended) ||
  ((phase.kind === 'run' || phase.kind === 'listing') &&
    phase.run.status === 'running' &&
    !isJobRun(phase));

/**
 * After a wiki was deleted to start it again from the beginning: the
 * address box holds its start address, and the steps of adding ask how its
 * pages are read, with the way chosen before ticked (when its importer
 * offers a choice; otherwise the person presses Add). Nothing is read.
 */
export async function startWikiAgain(start: string): Promise<void> {
  setDraft(start);
  setPhase({ kind: 'idle' });
  showLibraryAdd();
  await chooseHow(start);
}

/** Back to the address field, after a result or a failure. */
export function resetImport(): void {
  const { phase } = useImport.getState();
  if (
    (phase.kind === 'games' && phase.step === 'going') ||
    phase.kind === 'waiting' ||
    (phase.kind === 'browse' && !phase.ended) ||
    ((phase.kind === 'run' || phase.kind === 'listing') &&
      phase.run.status === 'running' &&
      !isJobRun(phase))
  ) {
    return;
  }
  setPhase({ kind: 'idle' });
}

// ---------------------------------------------------------------------------
// Several addresses

/** The run in progress, if any. */
let currentRun: ImportRun | null = null;

/** While a game is built again, how far it is is shown at most this often. */
const REBUILD_PROGRESS_MS = 200;

/**
 * Games asked to be built again while a go was under way, built when it
 * ends: quietly, unless the person asked for one of the builds.
 */
const rebuildAfterGo = new Map<string, { quiet: boolean; why: RebuildWhy }>();

/** Keeps what the person typed, so it is still there after going back. */
export function setDraft(draft: string): void {
  useImport.setState({ draft });
}

/**
 * Starts adding what the person pasted: one address as before; several
 * one after another, after showing any that cannot be added.
 */
export async function submitAddresses(text: string): Promise<void> {
  const { addresses, tooMany } = parseAddresses(text);
  if (addresses.length === 0) return;
  // The default settings as they are now: each add reads them again.
  await loadAddingDefaults();
  const importers = await loadImporters();
  // A map page first; then a game's page, or a site's list of games: of an importer that
  // knows the address before one that would read it only as a general reader.
  const listing = (url: string) => {
    const reader = findReader(importers, url);
    return reader && reader.kind !== 'page' ? reader.kind : null;
  };
  if (addresses.length === 1) {
    const url = addresses[0]!;
    // An address an importer refuses is never opened or fetched.
    const refusal = refusalFor(importers, url);
    if (refusal) {
      report({ importerId: null, outcome: 'failed', message: refusal });
      setPhase({ kind: 'failed', message: refusal });
      return;
    }
    // A video or a list of videos on a site whose rules file reads videos: a video guide.
    const videoSite = __ATLAS_DOWNLOADS__ ? videoSiteOf(url, await videoSitesOn(importers)) : null;
    if (videoSite) {
      setPhase({ kind: 'videos' });
      await startVideos(url, videoSite);
      return;
    }
    // A site that can be read more than one way: where the person asked to be asked the first
    // time (a default setting of adding), they choose first, and again whenever no wiki of the
    // site is in the Library (started again from the beginning). Otherwise the default way is used.
    const reader = findReader(importers, url);
    const site = reader ? await readingOf(reader.importer, url) : undefined;
    if (
      reader &&
      site &&
      usedAdding().askFirst &&
      asksHow(site, { inLibrary: inLibrary(reader.importer, site) })
    ) {
      setPhase({
        kind: 'how',
        url,
        importerId: reader.importer.id,
        importer: reader.importer.title,
        site: site.info,
        way: site.way,
      });
      return;
    }
    await addAddress(url, importers);
    return;
  }
  if (addresses.some((url) => listing(url) !== null)) {
    setPhase({ kind: 'failed', message: MIXED_MESSAGE });
    return;
  }
  if (tooMany) {
    setPhase({ kind: 'failed', message: tooManyMessage(addresses.length) });
    return;
  }
  const checked = checkAddresses(addresses, importers);
  if (checked.some((address) => !address.importer)) {
    setPhase({
      kind: 'check',
      addresses: checked.map(({ url, importer, problem }) => ({
        url,
        importer: importer?.title ?? null,
        problem,
      })),
      importers: importers.map((importer) => importer.title),
    });
    return;
  }
  await readNow(checked, 0);
}

/** Whether a game read from this site with this importer is in the Library. */
const inLibrary = (importer: AtlasImporter, site: SiteReading): boolean =>
  siteInLibrary(importer, site.info.key, useAtlas.getState().library?.packs ?? []);

/** Reads one address the person added: a page, a game's page, or a site's list of games. */
async function addAddress(url: string, importers: readonly AtlasImporter[]): Promise<void> {
  const reader = findReader(importers, url);
  // A site read as the person browses it: browsing starts at the address.
  const site = reader ? await readingOf(reader.importer, url) : undefined;
  const started = session;
  if (reader && site?.way === 'browse') await startBrowse(url, reader.importer, site);
  else if (reader?.kind === 'game') await startGameAddress(url, reader.importer);
  else if (reader?.kind === 'catalogue') await startCatalogue(url, reader.importer);
  else await startImport(url);
  // Whatever went wrong, the person can choose another way to read a site that offers one.
  const { phase } = useImport.getState();
  if (
    site &&
    offersChoice(site.info) &&
    phase.kind === 'failed' &&
    !phase.how &&
    session - started <= 1
  ) {
    setPhase({ ...phase, how: url });
  }
  // A site no rules file covers, tried only by a general reader: the person may set it up.
  const after = useImport.getState().phase;
  if (
    reader &&
    after.kind === 'failed' &&
    !after.setUp &&
    session - started <= 1 &&
    readsAsGeneral(reader.importer, url) &&
    canSetUp(importers)
  ) {
    setPhase({ ...after, setUp: url });
  }
}

/**
 * Whether the person may set up a site no rules file covers ("Set up this
 * site", `siteSetup.ts`): where Sites is offered, and an importer reads
 * files with the general reader.
 */
export function canSetUp(importers: readonly AtlasImporter[]): boolean {
  return (
    __ATLAS_DOWNLOADS__ &&
    sitesOffered(useAtlas.getState()) &&
    importers.some((importer) => importer.sites?.readers.includes(RULES_READER) === true)
  );
}

// ---------------------------------------------------------------------------
// "Set up this site": the page, in a window of its own

/**
 * The slot of the window "Set up this site" opens the page in, while it is
 * open: taken from the slots of the whole app ({@link takeSlot}), so no
 * session's window uses it meanwhile.
 */
let setupSlot: number | null = null;
let setupWindowsMade: PageWindows | null = null;
/** Made on first use: `sleep`, which it needs, is defined further down this module. */
const setupWindows = (): PageWindows => (setupWindowsMade ??= newPageWindows());
let setupRead = 0;

/** How reading the page for "Set up this site" ended. */
export type SetupRead =
  | { state: 'ready'; page: SetupPageData }
  | { state: 'failed'; message: string }
  | { state: 'cancelled' };

/**
 * Opens `url` in a window of the app for "Set up this site", for the
 * importer that would read the file, and waits until the page has loaded
 * (and, with `pick`, until the person has pressed on the part that holds
 * the text): a copy of the page, kept in memory only. Nothing is fetched by
 * the app: the window loads the page as a browser does, and the person
 * answers any check in it. The window is closed after.
 */
export async function readSetupPage(
  url: string,
  importer: AtlasImporter,
  pick: boolean,
  onWaiting: (waiting: PageWaiting) => void,
): Promise<SetupRead> {
  const shell = desktop;
  if (!shell) return { state: 'failed', message: 'Only the desktop app opens pages in a window.' };
  const id = ++setupRead;
  const slot = (setupSlot ??= takeSlot());
  const read = await setupWindows().read(
    windowFor(shell, slot),
    {
      url,
      importer: { id: importer.id },
      pageReader: siteLookReader(pick),
      waitSeconds: importer.waitSeconds ?? DEFAULT_WAIT_SECONDS,
      reading: 'map',
      measure: null,
      keepFor: null,
      keepOff: limitsOf(importer, url).keepOff ?? [],
      onWaiting,
    },
    () => id === setupRead,
  );
  // Read or not, its window is closed now; a cancel lets go of the slot itself.
  if (read.state !== 'cancelled' && setupSlot === slot) {
    setupSlot = null;
    slotsInUse.delete(slot);
  }
  if (read.state === 'cancelled') return read;
  if (read.state !== 'ready') return { state: 'failed', message: read.message };
  let value: unknown;
  try {
    value = JSON.parse(read.data);
  } catch {
    value = null;
  }
  const page = setupPageOf(value);
  return page
    ? { state: 'ready', page }
    : { state: 'failed', message: 'The page’s copy was not in the expected shape.' };
}

/** Stops waiting for the page of "Set up this site" and closes its window. */
export async function cancelSetupPage(): Promise<void> {
  setupRead++;
  const slot = setupSlot;
  if (slot === null) return;
  setupSlot = null;
  try {
    if (desktop && setupWindowsMade) await setupWindowsMade.close(windowFor(desktop, slot));
  } finally {
    slotsInUse.delete(slot);
  }
}

/**
 * The address to choose how a site is read for, after a session of its
 * pages that kept none: the address the person added when it is of the
 * same site as `page`, else `page`; null when the site offers no choice.
 * Nothing is read.
 */
export async function howAddressFor(page: string, added: string | null): Promise<string | null> {
  const importers = await loadImporters().catch((): AtlasImporter[] => []);
  const reader = findReader(importers, page);
  const site = reader ? await readingOf(reader.importer, page) : undefined;
  if (!reader || !site || !offersChoice(site.info)) return null;
  const same =
    added !== null &&
    findReader(importers, added)?.importer.id === reader.importer.id &&
    siteInfoOf(reader.importer, added).key === site.info.key;
  return same ? added : page;
}

/**
 * Shows how the site of `url` can be read, with the way chosen now ticked,
 * for the person to change it (after a refusal, say). Nothing is read.
 */
export async function chooseHow(url: string): Promise<void> {
  const importers = await loadImporters();
  const reader = findReader(importers, url);
  const site = reader ? await readingOf(reader.importer, url) : undefined;
  if (!reader || !site) return;
  setPhase({
    kind: 'how',
    url,
    importerId: reader.importer.id,
    importer: reader.importer.title,
    site: site.info,
    way: site.way,
  });
}

/** Ticks a way in the step that asks how a site is read. */
export function setHowWay(way: ReadingWay): void {
  const { phase } = useImport.getState();
  if (phase.kind === 'how' && phase.site.ways.includes(way)) setPhase({ ...phase, way });
}

/** Keeps the way ticked for the site, then reads the address as the person added it. */
export async function confirmHow(): Promise<void> {
  const { phase } = useImport.getState();
  if (phase.kind !== 'how') return;
  await setSiteWay(phase.importerId, phase.site.key, phase.way).catch(() => undefined);
  await addAddress(phase.url, await loadImporters());
}

/** After the check: adds the addresses that can be added and leaves out the rest. */
export async function confirmChecked(): Promise<void> {
  const { phase } = useImport.getState();
  if (phase.kind !== 'check') return;
  const usable = phase.addresses.filter((address) => address.importer !== null);
  if (usable.length === 0) return;
  if (usable.length === 1) {
    await startImport(usable[0]!.url);
    return;
  }
  const importers = await loadImporters();
  await readNow(
    checkAddresses(
      usable.map((address) => address.url),
      importers,
    ),
    phase.addresses.length - usable.length,
  );
}

/** The message when a game address or a list of games comes with other addresses. */
export const MIXED_MESSAGE =
  'A game’s page, a wiki’s or guide’s contents, or a list of games has to be added on its own: paste it alone, and this app lists its pages for you to choose from. To add several pages at once, paste the addresses of single pages only.';

/**
 * The sites (hosts, without `www.`) the session shown in Add reads now:
 * busy for the jobs in Downloads, so a site is never read by two sessions
 * at once. None when no session of it goes on.
 */
export function shownSessionSites(): string[] {
  const run = currentRun;
  if (run?.state.status !== 'running') return [];
  const sites = new Set<string>();
  for (const page of run.state.pages) {
    try {
      sites.add(new URL(page.url).hostname.replace(/^www\./u, ''));
    } catch {
      // Not an address: no site.
    }
  }
  return [...sites];
}

/** How often the progress of a game's kept pages written again is shown, at most. */
const REWRITE_PROGRESS_MS = 250;

/** Stops the run, or the reading of game pages, after the page that is open now. */
export function stopRun(): void {
  currentRun?.stop();
  shownListing?.run.stop();
  // The job of pages read now from Add, while Add shows it.
  if (shownJobRun !== null) jobRuns.get(shownJobRun)?.stop();
}

const outcomeOf = (
  read: Exclude<PageRead, { state: 'ready' }>,
): Extract<PageOutcome, { message: string }> => {
  switch (read.state) {
    case 'closed':
      return { kind: 'closed', message: read.message };
    case 'failed':
      return { kind: 'failed', message: read.message };
    case 'timed-out':
    case 'open-failed':
      return { kind: 'no-data', message: read.message };
    case 'cancelled':
      return { kind: 'cancelled', message: 'Stopped before the page provided its data.' };
    case 'refused':
      return { kind: 'refused', message: read.message };
  }
};

/**
 * Works through several pages, one at a time, in the order given (see
 * `importRun.ts`), then shows the game of the last map added. In a go of
 * pages an importer fetches, `follow` says per importer how far the links
 * of the pages read are followed (see `followLinks.ts`): the pages found
 * are added to the go, after the others: a go has no page limit.
 */
/** Pages read now from Add, as a job of Downloads (see `importJobs.ts`, which sets it). */
export interface ReadNow {
  pages: JobPage[];
  follow?: FollowLinks;
  update?: boolean;
  leftOut?: number;
  /**
   * The videos the pages show, as chosen in Add when the pages were read
   * (null: not downloaded): a job that waits for its site keeps it.
   */
  pageVideos?: PageVideoChoice | null;
  /** Called with how the session ended, once it has: pages not read are kept for later. */
  onEnd?: (final: RunState | null) => Promise<void>;
}

let readNowAsJob: ((read: ReadNow) => Promise<boolean>) | null = null;

/** Set by `importJobs.ts`: makes pages read now from Add a job, started at once; false when it cannot. */
export function setReadNowAsJob(read: ((read: ReadNow) => Promise<boolean>) | null): void {
  readNowAsJob = read;
}

/**
 * Reads pages now, from Add: as a job of Downloads started at once, which
 * Add shows while it is left on it and which goes on when the person
 * leaves it, so Add is free for the next address (L1); in the session of
 * Add itself only when no job can be made (no jobs in this app, or the
 * most jobs kept). `onEnd` hears how the session ended.
 */
async function readNow(
  checked: readonly CheckedAddress<AtlasImporter>[],
  leftOut: number,
  options: { update?: boolean; follow?: ReadonlyMap<string, FollowLinks> } = {},
  onEnd?: (final: RunState | null) => Promise<void>,
): Promise<void> {
  const pages: JobPage[] = checked.flatMap(({ url, importer, listed }) =>
    importer
      ? [
          {
            url,
            title: listed?.title ?? url,
            importerId: importer.id,
            ...(listed?.group ? { group: listed.group } : {}),
            ...(listed?.game ? { game: listed.game } : {}),
          },
        ]
      : [],
  );
  if (readNowAsJob && desktop && pages.length > 0) {
    const follow = options.follow?.get(pages[0]!.importerId);
    const made = await readNowAsJob({
      pages,
      ...(follow ? { follow } : {}),
      ...(options.update ? { update: true } : {}),
      ...(leftOut > 0 ? { leftOut } : {}),
      // As chosen now, for this time too, though the job waits and Add is closed meanwhile.
      pageVideos: pageVideoChoice(),
      ...(onEnd ? { onEnd } : {}),
    });
    if (made) return;
  }
  const final = await startRun(checked, leftOut, {
    ...(options.update ? { update: true } : {}),
    ...(options.follow ? { follow: options.follow } : {}),
  });
  await onEnd?.(final);
}

function startRun(...args: Parameters<typeof runPages>): ReturnType<typeof runPages> {
  return counted(() => runPages(...args));
}

async function runPages(
  checked: readonly CheckedAddress<AtlasImporter>[],
  leftOut: number,
  options: {
    update?: boolean;
    firstPauseMs?: number;
    follow?: ReadonlyMap<string, FollowLinks>;
    /** Show the game of the last map added at the end (not between games added one after another). */
    show?: boolean;
    /** A job's session, beside the session shown (see {@link JobSessionHooks}). */
    job?: JobSessionHooks;
    /** The job's id, when Add is to show its session (see {@link showJobInAdd}). */
    shownJob?: string;
    /** The videos the pages show, as chosen when they were read from Add (else as chosen now). */
    pageVideos?: PageVideoChoice | null;
    /** The answers "Check for changes" got for the pages that changed, by address, to use once. */
    prefetched?: ReadonlyMap<string, ShellFetchedPage>;
    /** Hears what the site said of each page saved (see `pageValidators.ts`), for "Check for changes". */
    onMark?: (url: string, mark: PageMark) => void;
  } = {},
): Promise<RunState | null> {
  const { update = false, firstPauseMs = 0, follow, show = true, job, shownJob } = options;
  const shell = desktop;
  if (!shell) return null;
  // The videos the pages show, downloaded after the session as chosen when it started.
  const videoChoice = options.pageVideos !== undefined ? options.pageVideos : pageVideoChoice();
  const pageVideos = new Map<string, { game: string; page: string; links: PageVideoLink[] }>();
  const pages: {
    url: string;
    importer: AtlasImporter;
    listed?: CheckedAddress<unknown>['listed'] | undefined;
  }[] = checked.flatMap(({ url, importer, listed }) =>
    importer ? [{ url, importer, listed }] : [],
  );
  // How each page is read, as the person chose for its site (fixed for the go).
  const sites = await Promise.all(pages.map((page) => readingOf(page.importer, page.url)));
  // How many links away from a page ticked each page is (0: ticked), and every page of the go.
  const depths = pages.map(() => 0);
  const inGo = new Set(pages.map((page) => pageKey(page.url)));
  const following = follow !== undefined && pages.every((page) => page.importer.fetch);
  // A job's session goes on beside the session shown; any other takes over from it.
  const id = job ? -++lastJobSession : ++session;
  if (job) jobSessions.set(id, job);
  if (options.prefetched && options.prefetched.size > 0) {
    prefetchedOf.set(id, new Map(options.prefetched));
  }
  if (job && shownJob !== undefined && pendingShownJob === shownJob) {
    pendingShownJob = null;
    shownJobRun = id;
  }
  const concurrency = (index: number) => {
    const page = pages[index]!;
    const site = sites[index];
    const info = site?.info ?? siteInfoOf(page.importer, page.url);
    const way = site?.way ?? (fetcherFor(page.importer, 'map', page.url) ? 'fetch' : 'window');
    return {
      key: `${page.importer.id}:${info.key}:${way}`,
      count: way === 'browse' ? 1 : (sitePaceOf(page.importer, page.url, info).concurrency ?? 1),
    };
  };
  // Each worker's window has a slot no other session uses while it is open.
  const workerWindows = new Map<
    number,
    { pages: PageWindows; bridge: ImportWindowBridge; slot: number }
  >();
  const workerPaces = new Map<number, FetchPace>();
  /**
   * The page layouts of the session, one for each game (S4 of the review):
   * the kept style sheets are read, and the frame opened, once a session,
   * not for every page. A game without sheets yet looks for them again at
   * each page (a wiki's first session keeps them as it goes).
   */
  const sessionLayouts = new Map<string, PageLayouts | null>();
  const layoutsOfGame = (game: string | null): PageLayouts | null => {
    const key = game ?? '';
    if (!sessionLayouts.has(key)) sessionLayouts.set(key, layoutsFor(game));
    return sessionLayouts.get(key) ?? null;
  };
  /** The worker that read each page, for the pause after it. */
  const readBy = new Map<number, number>();
  const closeWorkerWindows = async () => {
    const open = [...workerWindows.values()];
    workerWindows.clear();
    job?.onWindows?.(0);
    await Promise.all(open.map(({ pages, bridge }) => pages.close(bridge)));
    for (const { pages, slot } of open) {
      pageWindows.releasedAt = Math.max(pageWindows.releasedAt, pages.releasedAt);
      slotsInUse.delete(slot);
    }
  };
  // Only the page reads overlap; licence prompts, conversion and saving remain ordered.
  let saveTail = Promise.resolve();
  const run = new ImportRun(
    pages.map((page) => page.url),
    leftOut,
    {
      sleep,
      // Shown about four times a second at most, and at once when it ends.
      onChange: throttledRun((state) => {
        if (id === session) setPhase({ kind: 'run', run: state, shownPackId: null, update });
        else if (shownJobRun === id) {
          mirroredPhase = { kind: 'run', run: state, shownPackId: null, update, job: shownJob! };
          setPhase(mirroredPhase);
        }
        job?.onChange?.(state);
      }),
      async groupEnded() {
        await closeWorkerWindows();
        workerPaces.clear();
      },
      // The site's rules file's stop (`reading.stopAfterNoData`).
      stopAfterNoData: (index) => {
        const page = pages[index];
        return page
          ? siteWaitsOf(page.importer, page.url, sites[index]?.info).stopAfterNoData
          : null;
      },
      async importPage(index, url, update, worker) {
        const { importer, listed } = pages[index]!;
        const site = sites[index];
        currentImporter = importer.id;
        const kept = keptInWindow(importer, url, site?.way);
        if (worker !== undefined) readBy.set(index, worker);
        let window = worker === undefined ? undefined : workerWindows.get(worker);
        if (
          worker !== undefined &&
          !window &&
          site?.way !== 'browse' &&
          !fetcherFor(importer, 'map', url, site?.way)
        ) {
          const slot = takeSlot();
          window = { pages: newPageWindows(), bridge: windowFor(shell, slot), slot };
          workerWindows.set(worker, window);
          job?.onWindows?.(workerWindows.size);
        }
        let pace = worker === undefined ? undefined : workerPaces.get(worker);
        if (worker !== undefined && !pace) {
          pace = { lastFetchAt: 0 };
          workerPaces.set(worker, pace);
        }
        const styles = kept ? windowStyles(shell, importer, url, window?.bridge) : null;
        const read = await readPage(
          shell,
          url,
          importer,
          id,
          (waiting) => {
            update({ kind: 'open', ...waiting });
          },
          'map',
          measureStep(importer, url),
          kept ? id : null,
          site?.way,
          styles?.afterRead,
          window,
          pace,
        );
        if (read.state !== 'ready') {
          if (read.state === 'cancelled') {
            report({ importerId: importer.id, outcome: 'cancelled' });
          }
          const result = outcomeOf(read);
          if (result.kind === 'refused') result.message = withWindowHint(result.message, site);
          if (importer.fetch && read.state !== 'cancelled' && read.state !== 'closed') {
            void noteWikiFailed(importer.id, url, result.message);
          }
          return result;
        }
        const previousSave = saveTail;
        let releaseSave: () => void = () => undefined;
        saveTail = new Promise<void>((resolve) => {
          releaseSave = resolve;
        });
        await previousSave;
        try {
          if (!live(id)) return { kind: 'cancelled', message: 'The session was stopped.' };
          // A page of a wiki is written into a game of pages: no map is built.
          const of = importer.fetch ? ({ of: 'pages' } as const) : {};
          update({ kind: 'converting', ...of });
          let rewroteAt = 0;
          // The pages it asks to lay out, with the sheets kept for its site's game, if known yet:
          // one setup for the session and the game.
          const layouts = layoutsOfGame(
            gameOfSite(importer, url, useAtlas.getState().library?.packs ?? []),
          );
          const unlaidBefore = layouts?.tally().noSheets ?? 0;
          const outcome = await convertAndSave(
            importer,
            {
              url,
              pageData: read.data,
              importedAt: new Date().toISOString(),
              observations: read.page,
              listed,
              ...(site ? { way: site.way } : {}),
            },
            false,
            false,
            () => {
              update({ kind: 'converting', measuring: true });
            },
            {
              onWaiting: () => {
                update({ kind: 'converting', waiting: true, ...of });
              },
              // A wiki read by an earlier version of its reader has its kept pages written again
              // with this page: how far, shown at most about four times a second.
              onProgress: (step) => {
                const now = Date.now();
                if (step.done < step.total && now - rewroteAt < REWRITE_PROGRESS_MS) return;
                rewroteAt = now;
                update({ kind: 'converting', ...of, rewriting: step });
              },
              layouts,
            },
            id,
          );
          if (outcome.kind === 'done' && layouts) {
            // Pages of this one left without being laid out, for want of sheets kept yet.
            const tally = layouts.tally();
            noteUnlaid(id, outcome.packId, { ...tally, noSheets: tally.noSheets - unlaidBefore });
          }
          reportPhase(importer.id, outcome);
          if (outcome.kind === 'done') {
            keepStylesOf(
              shell,
              importer,
              url,
              outcome.packId,
              id,
              sheetsOf(importer, url, site, read, styles),
            );
            // An offline copy of the site, where its rules file asks for one: with the tool pages.
            if (kept) await keepOfflineAfter(shell, importer, url, outcome.packId, id, window);
          }
          if (importer.fetch && outcome.kind === 'done') {
            // What the site said of the page, for "Check for changes": a hash of what a window read.
            const mark: PageMark = {
              url,
              at: new Date().toISOString(),
              ...read.mark,
              ...(read.mark?.hash ? {} : { hash: await pageHash(read.data) }),
            };
            notePageMark(importer.id, mark);
            options.onMark?.(url, mark);
            // The game shown takes in the page now and then during a long go.
            packWritten(outcome.packId, { duringGo: true });
            const { links = [], menuLinks = [], writtenAgain = [], pageAddress } = outcome;
            // Read under another name of it: that name is in the go now too.
            if (pageAddress) inGo.add(pageKey(pageAddress));
            void noteWikiRead(importer.id, url, links, pageAddress).then(() =>
              noteWikiLinks(importer.id, writtenAgain),
            );
            // The pages it links to join this go, when the person chose that.
            if (following && links.length > 0) {
              await followFrom(index, url, importer, links, outcome.packId, menuLinks);
            }
          } else if (importer.fetch && outcome.kind === 'failed') {
            void noteWikiFailed(importer.id, url, outcome.message);
          }
          if (outcome.kind === 'done' && outcome.pageVideos && videoChoice) {
            const kept = pageVideos.get(outcome.packId);
            if (kept) kept.links.push(...outcome.pageVideos);
            else {
              pageVideos.set(outcome.packId, {
                game: outcome.summary.game,
                page: url,
                links: [...outcome.pageVideos],
              });
            }
          }
          if (outcome.kind === 'done') {
            return {
              kind: 'added',
              game: outcome.summary.game,
              map: outcome.summary.map,
              packId: outcome.packId,
              ...(outcome.mapId ? { mapId: outcome.mapId } : {}),
              refreshed: outcome.summary.refreshed,
              ...(outcome.summary.checklist ? { checklist: outcome.summary.checklist } : {}),
              ...(outcome.summary.picture ? { picture: outcome.summary.picture } : {}),
              ...(outcome.summary.leftOut && outcome.summary.leftOut.length > 0
                ? { leftOut: outcome.summary.leftOut }
                : {}),
              ...(outcome.guideId ? { guide: true } : {}),
              ...(outcome.pictures ? { pictures: true } : {}),
              ...(outcome.photos ? { photos: true } : {}),
            };
          }
          if (outcome.kind === 'failed' && outcome.refused) {
            return { kind: 'refused', message: withWindowHint(outcome.message, site) };
          }
          // At a size limit of the game: no page after it could be added either.
          if (outcome.kind === 'failed' && gameFull(outcome.message)) {
            return { kind: 'full', message: outcome.message };
          }
          return {
            kind: 'failed',
            message: outcome.kind === 'failed' ? outcome.message : 'Nothing was added.',
          };
        } finally {
          releaseSave();
        }
      },
    },
    // The pause after page `index`: the one its site's rules file sets. Without one, a page
    // read next in the window kept from this one follows after the kept window's shorter pause,
    // and any other after the usual pause.
    (index) => {
      const page = pages[index]!;
      const set = sitePaceOf(page.importer, page.url, sites[index]?.info).pauseMs;
      if (set !== null) return set;
      const next = pages[index + 1];
      const worker = readBy.get(index);
      const windows = (worker === undefined ? undefined : workerWindows.get(worker))?.pages;
      return next &&
        keptInWindow(next.importer, next.url, sites[index + 1]?.way) &&
        (windows ?? pageWindows).continues(id, next.importer.id, next.url)
        ? (siteWaitsOf(page.importer, page.url, sites[index]?.info).windowPauseMs ??
            WINDOW_PAGE_PAUSE_MS)
        : RUN_PAUSE_MS;
    },
    Math.max(firstPauseMs, pages[0] ? pauseLeft(sitePauseMs(pages[0].importer, pages[0].url)) : 0),
    concurrency,
  );
  /**
   * The keys of every page read before into a game, from the pages it was
   * read from as kept on this computer: the Library's listing names at
   * most its first 1,000 (`MAX_SOURCE_PAGES` of the shell), and a wiki
   * read from thousands of pages has more. Read once a go for each game,
   * with the keys of every page of the maps folder ({@link recordedKeys},
   * also built once a go), then each page this go reads joins them.
   */
  const readInGame = new Map<string, Promise<Set<string>>>();
  let recordedInGo: Set<string> | null = null;
  const keysReadInGame = (packId: string, importerId: string): Promise<Set<string>> => {
    let keys = readInGame.get(packId);
    if (!keys) {
      keys = shell.library
        .importSourceList(packId, importerId)
        .catch(() => [])
        .then((pages) => {
          recordedInGo ??= recordedKeys();
          const all = new Set(recordedInGo);
          for (const page of pages) for (const key of keysOf(page.url)) all.add(key);
          return all;
        });
      readInGame.set(packId, keys);
    }
    return keys;
  };
  /** The limits of the site's rules file this session reached, each logged once. */
  const limitsNoted = new Set<string>();
  const noteLimit = (importerId: string, message: string, once: string = message) => {
    if (limitsNoted.has(once)) return;
    limitsNoted.add(once);
    report({ importerId, outcome: 'limit', message });
  };
  /** Adds the pages a page read links to, as `follow` says, within the go's limit. */
  async function followFrom(
    index: number,
    url: string,
    importer: AtlasImporter,
    links: readonly string[],
    packId: string,
    /** Of `links`, the pages the site's own menu lists: read from a page at any step. */
    menuLinks: readonly string[] = [],
  ): Promise<void> {
    const notes = await loadWikiNotes(importer.id).catch(() => null);
    const depth = depths[index] ?? 0;
    const inGame = await keysReadInGame(packId, importer.id);
    for (const key of keysOf(url)) inGame.add(key);
    // The limits of the site's rules file: how far links are followed, how many pages a session
    // holds, and how many links of one page the importer hands over (each logged when reached).
    const limits = sessionLimitsOf(importer, url);
    if (limits.linksPerPage !== undefined && links.length >= limits.linksPerPage) {
      noteLimit(
        importer.id,
        `the page ${url} has ${limits.linksPerPage} links or more; the site’s rules file lets a session take ${limits.linksPerPage} of one page (pages.limits.linksPerPage)`,
      );
    }
    const chosen = follow?.get(importer.id) ?? 'ticked';
    // The pages of the site's own menu, found on a page past the first step (the menu a
    // page's script holds): read as if a page ticked linked to them, unless only the
    // pages ticked are read. Pages found on them are followed as from any page of that step.
    const menuOnly = menuLinks.length > 0 && followsMenuFrom(chosen, depth, limits.linksAway);
    const away = limits.linksAway !== undefined && depth >= limits.linksAway;
    if (away && !menuOnly) {
      if (links.length > 0) {
        noteLimit(
          importer.id,
          `the links of ${url} are not followed: the site’s rules file follows links ${limits.linksAway === 1 ? '1 step' : `${limits.linksAway} steps`} away from the pages ticked at most (contents.follow, pages.limits.linksAway)`,
          `away:${importer.id}`,
        );
      }
      return;
    }
    const asked = {
      importer,
      inGo,
      read: inGame,
      leftOut: new Set(notes?.leftOut ?? []),
      ...(notes ? { otherNames: notes.otherNames } : {}),
    };
    const byLinks = away ? [] : pagesToFollow({ ...asked, follow: chosen, depth, links }).add;
    // Past the step its links are followed from, a page still leads to the menu's pages.
    const byMenu =
      menuOnly && (away || !followsFrom(chosen, depth))
        ? pagesToFollow({ ...asked, follow: chosen, depth: 0, links: menuLinks }).add
        : [];
    let add = [...byLinks, ...byMenu];
    if (limits.pagesPerSession !== undefined) {
      const room = Math.max(0, limits.pagesPerSession - pages.length);
      if (add.length > room) {
        noteLimit(
          importer.id,
          `the session holds ${limits.pagesPerSession} pages, the most the site’s rules file allows (pages.limits.pagesPerSession): the pages found past them are listed to tick, not read`,
          `pages:${importer.id}`,
        );
        add = add.slice(0, room);
      }
    }
    if (add.length === 0 || !live(id) || run.state.stopRequested) return;
    // A page the wiki's contents list is filed under its heading there.
    const listedPages = new Map(
      Object.values(notes?.contents ?? {}).flatMap((contents) =>
        contents.pages.map((page) => [pageKey(page.url), page] as const),
      ),
    );
    for (const found of add) {
      const listed = listedPages.get(pageKey(found));
      pages.push({
        url: found,
        importer,
        ...(listed
          ? { listed: { title: listed.title, ...(listed.group ? { group: listed.group } : {}) } }
          : {}),
      });
      sites.push(await readingOf(importer, found));
      // A page of the site's menu found past the first step is read as one step from a page ticked.
      depths.push(byMenu.includes(found) ? 1 : depth + 1);
      inGo.add(pageKey(found));
    }
    run.add(add.map((found) => ({ url: found, foundOn: url })));
  }
  if (job) {
    jobRuns.set(id, run);
    job.onRun?.(run);
  } else currentRun = run;
  sessionWindows.set(id, () => {
    const waiting = run.state.pages.findIndex(
      (page) => page.state.kind === 'open' && page.state.attention === true,
    );
    const worker = waiting < 0 ? undefined : readBy.get(waiting);
    const own = worker === undefined ? undefined : workerWindows.get(worker);
    const bridge = own?.bridge ?? [...workerWindows.values()][0]?.bridge ?? shell.importWindow;
    return bridge.show();
  });
  // The pages of an importer that names addresses to fetch become guides.
  if (pages.length > 0 && pages.every((page) => page.importer.fetch)) {
    run.state = { ...run.state, guidePages: true };
  }
  report({
    importerId: null,
    outcome: 'run-started',
    pages: pages.map((page) => page.url),
    run: { leftOut },
    ...(update ? { update } : {}),
  });
  // A job's session stays current after its run, as the session shown does,
  // for what follows its pages (style sheets); removing the job ends it.
  const final = await run.run().finally(() => {
    jobRuns.delete(id);
    prefetchedOf.delete(id);
  });
  if (currentRun === run) currentRun = null;
  // The window kept for the go's pages closes with it, however it ended.
  await pageWindows.release(shell.importWindow, id);
  await closeWorkerWindows();
  for (const layouts of sessionLayouts.values()) layouts?.close();
  sessionLayouts.clear();
  // The style sheets its pages named, once its pages are all read.
  afterSessionStyles(shell, id, final.stopReason !== null);
  // The pictures the data files of its games' offline copies name, not held yet: one download a game.
  if (final.stopReason === null) void fetchOfflinePictures(shell.importWindow);
  // A job's session ends once what follows its pages is done: nothing of it is kept.
  if (job) {
    queueStyles(() => {
      jobSessions.delete(id);
      return Promise.resolve();
    });
  }
  // The links of the pages read, written every few seconds during the go, are all written now.
  void flushWikiNotes();
  void flushPageMarks();
  // The pictures of the pages added, once the pages are all read: one download a game.
  const withPictures = new Set(
    final.pages.flatMap(({ state }) =>
      state.kind === 'added' && state.pictures ? [state.packId] : [],
    ),
  );
  for (const packId of withPictures) fetchPagePictures(packId);
  // The location photos of the maps added, after their map images: one download a game.
  const withPhotos = new Set(
    final.pages.flatMap(({ state }) =>
      state.kind === 'added' && state.photos ? [state.packId] : [],
    ),
  );
  for (const packId of withPhotos) fetchMapPhotos(packId);
  // The videos the pages show, when the person asked for them: one job of Downloads a game.
  if (videoChoice && pageVideos.size > 0) {
    startPageVideos();
    for (const [packId, { game, page, links }] of pageVideos) {
      void queuePageVideos(packId, game, page, links, videoChoice);
    }
  }
  // The map images of the maps added, where the default settings of adding say so.
  void downloadAddedImages(
    new Set(
      final.pages.flatMap(({ state }) =>
        state.kind === 'added' && state.mapId ? [state.packId] : [],
      ),
    ),
  );
  // The game shown, if the go added to it, takes in every page read: it is loaded again.
  const shownId = useAtlas.getState().game?.entry.id;
  const addedToShown = final.pages.some(
    ({ state }) => state.kind === 'added' && state.packId === shownId && !state.mapId,
  );
  if (shownId && addedToShown) packWritten(shownId);
  // A game asked to be built again during the go is built now.
  for (const [packId, { quiet, why }] of rebuildAfterGo) {
    rebuildAfterGo.delete(packId);
    void rebuildPack(packId, { quiet, why });
  }
  const counts = runCounts(final);
  if (final.stopReason) {
    report({
      importerId: null,
      outcome: 'run-stopped',
      message: stopReasonText(final.stopReason),
      run: { ...counts, leftOut },
      ...(update ? { update } : {}),
    });
  }
  report({
    importerId: null,
    outcome: 'run-finished',
    run: { ...counts, leftOut },
    ...(update ? { update } : {}),
  });
  rateStopped.delete(id);
  sharedAnswers.forget(id);
  sessionWindows.delete(id);
  // A job's session shown in Add (pages read now from Add) ends there as the session shown does.
  const mirrored = shownJobRun === id;
  if (id !== session && !mirrored) return final;

  // Show the game of the last map added, as after a single import.
  const last = final.pages.findLast(
    (page) => page.state.kind === 'added' && page.state.mapId !== undefined,
  )?.state;
  let shownPackId: string | null = null;
  if ((show || mirrored) && last?.kind === 'added' && last.mapId) {
    const entry = useAtlas.getState().catalog.find((p) => p.id === last.packId);
    if (entry && (await showMap(entry, last.mapId))) shownPackId = last.packId;
  }
  if (id === session) setPhase({ kind: 'run', run: final, shownPackId, update });
  // Still shown: another step (Done, the next source found) may have taken Add meanwhile.
  else if (mirrored && shownJobRun === id) {
    mirroredPhase = { kind: 'run', run: final, shownPackId, update, job: shownJob! };
    setPhase(mirroredPhase);
    shownJobRun = null;
  }
  return final;
}

/**
 * The pauses of a session, and its looks at a page window: with the shell's
 * timer, which a hidden or minimised window does not slow down (see
 * `shellWait.ts`). Long pauses of a rules file are split, never shortened.
 */
const sleep = (ms: number): Promise<void> => waitFor(ms);

/**
 * "Download a map's images as soon as it is added" (a default setting of
 * adding, off unless changed): starts the download of each game's map
 * images at the detail the shell recommends, as "Download map images…"
 * would, in an app that downloads. A game already downloading, or one
 * with nothing to download, is left as it is; the shell queues the rest
 * and paces them as it paces every download.
 */
async function downloadAddedImages(packIds: Iterable<string>): Promise<void> {
  const shell = desktop;
  if (!__ATLAS_DOWNLOADS__ || !shell || !downloadsOffered(useAtlas.getState())) return;
  if (!usedAdding().downloadImages) return;
  for (const packId of packIds) {
    const entry = useAtlas.getState().catalog.find((one) => one.id === packId);
    const folder = entry ? packFolderOf(entry.url) : null;
    if (!folder) continue;
    try {
      const plan = await shell.tiles.plan(folder);
      const state = plan.job?.state;
      const going =
        state === 'queued' || state === 'waiting' || state === 'running' || state === 'paused';
      if (going || plan.options.every((option) => option.installed)) continue;
      await shell.tiles.start(folder, plan.recommended);
    } catch {
      // Its images can be downloaded from its game in the Library, as always.
    }
  }
}

// ---------------------------------------------------------------------------
// Converting and saving

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

/**
 * Measures a map's picture for an importer (`ImportContext.pictureTiles`),
 * through the shell's own downloader. A rebuild never asks the image
 * server: it only gets what the app learnt in earlier imports. Anything
 * unexpected is `null`, and the importer sizes the map without it.
 */
async function measurePicture(
  request: unknown,
  rebuilt: boolean,
  onMeasuring?: () => void,
  observations?: PageObservations,
): Promise<PictureTiles | null> {
  const shell = desktop;
  if (!__ATLAS_DOWNLOADS__ || !shell || !isPictureRequest(request)) return null;
  // Tiles a page showed are taken only from this import's page, as it loaded them.
  const page = request.page;
  if (page && (!observations || !pageTilesFit(page, request, observations))) return null;
  const asked: PictureTilesRequest = {
    urlTemplate: request.urlTemplate,
    zoom: request.zoom,
    start: [request.start[0], request.start[1]],
    cachedOnly: rebuilt || request.cachedOnly === true,
    ...(page
      ? {
          page: {
            present: page.present.map(([x, y]) => [x, y] as [number, number]),
            absent: page.absent.map(([x, y]) => [x, y] as [number, number]),
          },
        }
      : {}),
  };
  if (!asked.cachedOnly) onMeasuring?.();
  try {
    return checkPictureTiles(await shell.tiles.pictureTiles(asked), asked);
  } catch {
    return null;
  }
}

/**
 * The context an importer gets: earlier imports and the pack it would
 * replace, and in an app that downloads map images, a way to measure the
 * map's picture, and what the page loaded when it was measured from the
 * page. Exported for tests.
 */
export function importContext(
  url: string,
  importedAt: string,
  importerId: string,
  rebuilt = false,
  onMeasuring?: () => void,
  observations?: PageObservations,
  listed?: ImportContext['listed'],
  /**
   * How the page was read, the licence the person confirmed for its site,
   * and the size its pictures are kept at (for an importer whose pages
   * come with their pictures).
   */
  site: {
    reading?: ReadingWay;
    confirmedLicence?: SiteLicence;
    pictureSize?: PictureSize;
    /** Fetches and cuts whole pictures of maps, in a go of a build that downloads. */
    wholePicture?: ImportContext['wholePicture'];
    /** Fetches and builds 3D models of maps, in a go of a build that downloads. */
    sceneModel?: ImportContext['sceneModel'];
  } = {},
): ImportContext {
  const state = useAtlas.getState();
  const listing = state.library;
  const bundled = new Set([
    ...state.bundledCatalog.map((p) => p.id),
    ...(listing?.packs ?? []).filter((p) => p.bundled).map((p) => p.id),
  ]);
  return {
    url,
    importedAt,
    app: { name: state.app?.name ?? 'Atlas', version: state.app?.version ?? '' },
    async savedSources(packId) {
      if (!desktop) return [];
      const stored = await desktop.library.importSources(packId, importerId).catch(() => []);
      return stored.flatMap((source): SavedSource[] => {
        const data = parse(source.data);
        return data === undefined
          ? []
          : [{ key: source.key, url: source.url, importedAt: source.importedAt, data }];
      });
    },
    // The same pages one at a time, for an importer that goes through many of them.
    async savedPages(packId) {
      if (!desktop) return [];
      const stored = await desktop.library.importSourceList(packId, importerId).catch(() => []);
      return stored.map(({ key, url, importedAt }) => ({ key, url, importedAt }));
    },
    async savedSource(packId, key) {
      if (!desktop) return null;
      const source = await desktop.library.importSource(packId, importerId, key).catch(() => null);
      const data = source ? parse(source.data) : undefined;
      return source && data !== undefined
        ? { key: source.key, url: source.url, importedAt: source.importedAt, data }
        : null;
    },
    async existingPack(packId) {
      // A pack in the maps folder, else one that comes with the app (to refresh it).
      const url =
        listing?.packs.find((p) => p.id === packId)?.url ??
        state.bundledCatalog.find((p) => p.id === packId)?.url;
      // The pack the page before saved, kept in memory: not opened from disk again.
      const kept = url ? await takeSavedPack(packId, url) : null;
      return kept ?? openListedPack(url, async (at) => (await loadPack(at)).data);
    },
    isBundled: (packId) => bundled.has(packId),
    // The sections other names of pages lead to are kept with the pack.
    keepsIdSections: true,
    // So is the guide that is the site's own home page.
    keepsHomePage: true,
    // And the width the site's pages are shown at.
    keepsPageWidth: true,
    keepsPageLayout: true,
    // And the width of the site’s own pages, and the page width that shows them at it.
    keepsSiteWidth: true,
    // A wiki's own look (`look.json`): kept, its files fetched after the pack is saved.
    keepsWikiLook: true,
    // And which links of the pages name a location of a map.
    keepsMapLinks: true,
    // And which links of the pages lead to a tool of the site, shown as buttons.
    keepsToolLinks: true,
    // And the guides the site itself files a page under.
    keepsFiledUnder: true,
    // And sections whose pages stand in their place, beside the other sections.
    keepsUnheadedSections: true,
    // And whether the pages are one guide read in order.
    keepsPagesInOrder: true,
    // And pages kept only in the game's offline copy of its site, listed "Offline site only".
    keepsOfflineOnly: true,
    // And the icons of a map's types, where the site's rules file says where they are.
    keepsTypePictures: true,
    // An app that downloads names the videos the pages show, for the person to have them downloaded.
    ...(__ATLAS_DOWNLOADS__ ? { pageVideos: true } : {}),
    // Built again from the pages kept, as the person asked: nothing is fetched.
    ...(rebuilt ? { rebuild: true } : {}),
    ...(listed ? { listed } : {}),
    ...(site.reading ? { reading: site.reading } : {}),
    ...(site.confirmedLicence ? { confirmedLicence: site.confirmedLicence } : {}),
    // The app keeps a picture's address shown and its copy for pages.
    ...(site.pictureSize ? { pictureSize: site.pictureSize } : {}),
    ...(__ATLAS_DOWNLOADS__ && downloadsOffered(state)
      ? {
          pictureTiles: (request: PictureTilesRequest) =>
            measurePicture(request, rebuilt, onMeasuring, rebuilt ? undefined : observations),
          ...(observations && !rebuilt ? { pageObservations: observations } : {}),
          // Nothing is fetched for a game built again: its 3D maps come from the models it keeps.
          ...(site.wholePicture && !rebuilt ? { wholePicture: site.wholePicture } : {}),
          ...(site.sceneModel ? { sceneModel: site.sceneModel } : {}),
        }
      : {}),
  };
}

/** Why a read stopped when the game it adds to is listed but could not be opened. */
export const PACK_NOT_OPENED =
  'This game could not be opened, so nothing was read. Press Look again in Settings, then try again.';

/** Thrown by `existingPack` for a game that is listed but could not be opened. */
export class PackNotOpenedError extends Error {
  constructor() {
    super(PACK_NOT_OPENED);
    this.name = 'PackNotOpenedError';
  }
}

/**
 * The pack a read adds to: null only for a game that is not listed yet, which
 * the read then starts new. A game that is listed but cannot be opened stops
 * the read, so that a game of one page is never written over the real one.
 */
export async function openListedPack(
  url: string | undefined,
  load: (url: string) => Promise<PackData>,
): Promise<PackData | null> {
  if (!url) return null;
  try {
    return await load(url);
  } catch {
    throw new PackNotOpenedError();
  }
}

/** What to show when an importer's `convert` stopped with an error. */
export function importerStoppedMessage(error: unknown): string {
  if (error instanceof PackNotOpenedError) return PACK_NOT_OPENED;
  return `The importer stopped with an error, so nothing was added: ${errorText(error)}`;
}

/**
 * The `source` block of the manifest: every page the pack was made from,
 * and the name of the site they were read from: the one the importer gives
 * for this page (`ImportSuccess.site`), else the one the pack's manifest
 * had `before`; none when neither has one.
 */
export function packSource(
  importer: Pick<AtlasImporter, 'id' | 'title'>,
  stored: readonly StoredPage[],
  current: { key: string; url: string; mapId: string | undefined; importedAt: string },
  site: { given?: string | undefined; before?: PackData['manifest'] | undefined } = {},
): PackSource {
  const pages = stored
    .filter((source) => source.key !== current.key)
    .map((source) => ({
      url: source.url,
      ...(source.mapId ? { mapId: source.mapId } : {}),
      importedAt: source.importedAt,
    }));
  pages.push({
    url: current.url,
    ...(current.mapId ? { mapId: current.mapId } : {}),
    importedAt: current.importedAt,
  });
  const name =
    site.given ?? (site.before?.schemaVersion === 2 ? site.before.source?.site : undefined);
  return {
    importer: { id: importer.id, title: importer.title },
    pages,
    ...(name ? { site: name } : {}),
  };
}

/** The pack's files as JSON text, with a manifest that describes it. */
export function packFiles(pack: PackData): Record<string, string> {
  // The manifest says whether the pack keeps a wiki's look, so an app asks for `look.json` only then.
  // It says too whether videos a page shows are kept, so an app asks for `videos.json` then.
  const { look: _kept, pageVideos: _videos, ...manifest } = pack.manifest;
  const pageVideos = (pack.videos ?? []).some((video) => video.pageLinks);
  const files: Record<string, string> = {
    [MANIFEST_FILE]: `${JSON.stringify(
      {
        ...manifest,
        ...(pack.look ? { look: true } : {}),
        ...(pageVideos ? { pageVideos: true } : {}),
      },
      null,
      2,
    )}\n`,
  };
  // Every file, an optional collection the pack leaves out as an empty one.
  for (const name of COLLECTION_NAMES) {
    files[PACK_COLLECTIONS[name].file] = `${JSON.stringify(pack[name] ?? [], null, 2)}\n`;
  }
  // The wiki's own look, when the importer kept one; without it the shell removes one kept before.
  if (pack.look) files[WIKI_LOOK_FILE] = `${JSON.stringify(pack.look)}\n`;
  return files;
}

/**
 * Hands page data to the importer, checks what it returns, and writes the
 * pack. Returns the phase to show. Whole pictures of maps the importer had
 * cut (`ImportContext.wholePicture`) that no saved pack names are thrown
 * away at the end.
 */
async function convertAndSave(
  importer: AtlasImporter,
  page: Parameters<typeof convertPage>[1],
  rebuilt = false,
  show = true,
  onMeasuring?: () => void,
  turn: Parameters<typeof convertPage>[5] = {},
  /** The session the page is read in: the session shown, unless a job's. */
  go: number = session,
): Promise<ImportPhase> {
  const shell = desktop;
  if (!shell) return { kind: 'idle' };
  const cuts: string[] = [];
  const builds: string[] = [];
  const saved = new Set<string>();
  const fetching = __ATLAS_DOWNLOADS__ && downloadsOffered(useAtlas.getState()) && !rebuilt;
  const wholePicture = fetching ? wholePictures(shell, importer, page.url, go, cuts) : undefined;
  // A game built again builds its 3D maps from the models it keeps; nothing is fetched.
  const keptIn = rebuilt && __ATLAS_DOWNLOADS__ && downloadsOffered(useAtlas.getState());
  const sceneModel = fetching
    ? sceneModels(shell, importer, page.url, go, builds)
    : keptIn && turn.held
      ? keptSceneModels(shell.tiles, turn.held, () => live(go), builds)
      : undefined;
  try {
    const copyKey = turn.copyKey ?? `go:${go}`;
    return await convertPage(
      importer,
      page,
      rebuilt,
      show,
      onMeasuring,
      { ...turn, copyKey },
      {
        ...(wholePicture ? { wholePicture } : {}),
        ...(sceneModel ? { sceneModel } : {}),
        saved,
      },
    );
  } finally {
    const left = cuts.filter((name) => !saved.has(name));
    if (left.length > 0) void shell.tiles.discardPictures(left).catch(() => undefined);
    const unused = builds.filter((name) => !saved.has(name));
    if (unused.length > 0) void shell.tiles.discardScenes(unused).catch(() => undefined);
  }
}

/** {@link convertAndSave}, with the whole pictures of maps it may have cut and those it saved. */
async function convertPage(
  importer: AtlasImporter,
  page: {
    url: string;
    pageData: string;
    importedAt: string;
    observations?: PageObservations;
    listed?: ImportContext['listed'];
    /** How it was read, as the person chose for its site. */
    way?: ReadingWay;
  },
  rebuilt = false,
  show = true,
  onMeasuring?: () => void,
  turn: {
    /** The pack whose turn the caller holds already (see `packTurns.ts`). */
    held?: string;
    /** Called when the page waits for another step changing the same pack. */
    onWaiting?: () => void;
    /** Called as the importer says how far a long step is (see `ImportContext.progress`). */
    onProgress?: (step: { done: number; total: number }) => void;
    /** Lays out the pages the importer asks to (see `ImportContext.layOut`); the caller closes it. */
    layouts?: PageLayouts | null;
    /**
     * The session the page is saved in, for the copy of the game kept before the session
     * first writes it (see `previousCopies.ts`): one copy a session and game.
     */
    copyKey?: string;
  } = {},
  cutting: {
    wholePicture?: ImportContext['wholePicture'];
    sceneModel?: ImportContext['sceneModel'];
    /** The names of the cuts and builds the saved pack took. */
    saved: Set<string>;
  } = { saved: new Set() },
): Promise<ImportPhase> {
  const shell = desktop;
  if (!shell) return { kind: 'idle' };
  if (page.pageData.length > MAX_PAGE_DATA_CHARS) {
    return { kind: 'failed', message: 'The page provided more data than this app accepts.' };
  }
  const data = parse(page.pageData);
  if (data === undefined) {
    return { kind: 'failed', message: 'The page data was not in the expected shape.' };
  }
  // The licence the person confirmed for the site, as kept now: a page before may just have asked.
  const site = await readingOf(importer, page.url);
  const contextWith = (confirmedLicence: SiteLicence | undefined) =>
    importContext(
      page.url,
      page.importedAt,
      importer.id,
      rebuilt,
      onMeasuring,
      page.observations,
      page.listed,
      {
        ...(page.way ? { reading: page.way } : {}),
        ...(confirmedLicence ? { confirmedLicence } : {}),
        // Built again too with the size chosen for the site now.
        ...(importer.picturesWithPages === true
          ? { pictureSize: site?.pictures ?? DEFAULT_PICTURE_SIZE }
          : {}),
        ...(cutting.wholePicture ? { wholePicture: cutting.wholePicture } : {}),
        ...(cutting.sceneModel ? { sceneModel: cutting.sceneModel } : {}),
      },
    );
  // When the importer read each pack: changed since, it reads it again (see `packTurns.ts`).
  const readAt = new Map<string, number>();
  // A listed game that could not be opened: the read stops even if the importer went on without it.
  let unopened = false;
  // The pages the importer handed over as the site showed them, by guide: of the last convert only.
  let originals = new Map<string, OriginalPage>();
  let originalChars = 0;
  const keepOriginal = (given: OriginalPage) => {
    // An importer's value, whatever it is: read field by field.
    const fields: unknown = given;
    const { guideId, url, html } = (
      typeof fields === 'object' && fields !== null ? fields : {}
    ) as Partial<OriginalPage>;
    if (typeof guideId !== 'string' || guideId.length === 0 || guideId.length > 200) return;
    if (typeof url !== 'string' || !/^https?:\/\//iu.test(url) || url.length > 2048) return;
    if (typeof html !== 'string' || html.length > MAX_ORIGINAL_PAGE_CHARS) return;
    const before = originals.get(guideId);
    const chars = originalChars - (before?.html.length ?? 0) + html.length;
    if (chars > MAX_ORIGINALS_HELD_CHARS) return;
    originals.set(guideId, { guideId, url, html });
    originalChars = chars;
  };
  const noting = (given: ImportContext): ImportContext => ({
    ...given,
    ...(keepsOriginals() ? { keepOriginal } : {}),
    existingPack: (packId) => {
      readAt.set(packId, packSaves(packId));
      return given.existingPack(packId).catch((error: unknown) => {
        if (error instanceof PackNotOpenedError) unopened = true;
        throw error;
      });
    },
    ...(turn.onProgress
      ? {
          progress: (step: unknown) => {
            // An importer's figures are shown only when they are whole counts that fit together.
            const { done, total } = (step ?? {}) as { done?: unknown; total?: unknown };
            if (typeof done !== 'number' || typeof total !== 'number') return;
            if (!Number.isInteger(done) || !Number.isInteger(total)) return;
            if (total < 1 || done < 0) return;
            turn.onProgress?.({ done: Math.min(done, total), total });
          },
        }
      : {}),
    ...(turn.layouts ? { layOut: turn.layouts.layOut.bind(turn.layouts) } : {}),
  });
  let context = noting(contextWith(site?.licence));
  const convert = async () => {
    originals = new Map();
    originalChars = 0;
    try {
      const checked = checkOutcome(await importer.convert(data, context), page.url);
      return unopened ? { ok: false as const, message: PACK_NOT_OPENED } : checked;
    } catch (error) {
      return {
        ok: false as const,
        message: unopened ? PACK_NOT_OPENED : importerStoppedMessage(error),
      };
    }
  };
  // The licence of a page that states none: the person's answer for the site, else its rules
  // file's; with neither, the page is read anyway, its licence recorded as not stated, for the
  // person to check before they export the game (see `licenceCheck.ts`). Nothing waits on them.
  const unstatedKey = site ? `${importer.id}\n${site.info.key}` : null;
  const read = await convertWithLicence(
    site?.licence,
    async (licence) => {
      context = noting(contextWith(licence));
      return convert();
    },
    {
      // A site whose pages asked before, and whose file still answers nothing: read so at once.
      unstatedFirst:
        unstatedKey !== null && !site?.info.rulesLicence && unstatedSites.has(unstatedKey),
    },
  );
  if (read.unstated && unstatedKey) unstatedSites.add(unstatedKey);
  let outcome = read.outcome;
  if (!outcome.ok) {
    return { kind: 'failed', message: outcome.message, ...(outcome.stop ? { refused: true } : {}) };
  }
  // One step at a time changes a pack: this one waits for any other under way.
  const mine = turn.held === outcome.packId ? null : packTurn(outcome.packId);
  try {
    if (mine) {
      if (mine.waits) turn.onWaiting?.();
      await mine.ready;
      // Saved by another step meanwhile: the page is turned into the pack as it is now.
      const read = readAt.get(outcome.packId);
      if (read !== undefined && read !== packSaves(outcome.packId)) {
        outcome = await convert();
        if (!outcome.ok) {
          return {
            kind: 'failed',
            message: outcome.message,
            ...(outcome.stop ? { refused: true } : {}),
          };
        }
      }
    }
    return await saveOutcome(outcome);
  } finally {
    mine?.done();
  }

  async function saveOutcome(
    outcome: Extract<Awaited<ReturnType<typeof convert>>, { ok: true }>,
  ): Promise<ImportPhase> {
    const library = desktop?.library;
    if (!library) return { kind: 'idle' };
    const bundled = context.isBundled(outcome.packId);
    if (bundled && !importer.refreshesBundledGames) {
      return {
        kind: 'failed',
        message: `${outcome.summary.game} comes with this app, so it is not replaced by an import. Nothing was added.`,
      };
    }

    let existing: PackData | null;
    try {
      existing = await context.existingPack(outcome.packId);
    } catch (error) {
      return {
        kind: 'failed',
        message: error instanceof PackNotOpenedError ? PACK_NOT_OPENED : errorText(error),
      };
    }
    if (bundled) {
      // A refresh keeps every map the game has; the shell checks this, and the version, again.
      const missing = (existing?.maps ?? []).filter(
        (map) => !outcome.pack.maps.some((kept) => kept.id === map.id),
      );
      if (missing.length > 0) {
        return {
          kind: 'failed',
          message: `${outcome.summary.game} comes with this app, and refreshing it from this page would leave out maps it came with: ${missing.map((map) => map.name).join(', ')}. Nothing was changed.`,
        };
      }
    }
    // The videos its pages show that the app downloaded stay, though the importer wrote the pack again.
    const pack = withPageVideosKept(outcome.pack, existing);
    // The pages kept with it, without their data: a wiki's can be many, and large.
    const stored = await library
      .importSourceList(outcome.packId, importer.id)
      .catch((): StoredPage[] => []);
    const app = useAtlas.getState().app;
    const manifest = describePack(pack, {
      ...(existing?.manifest.schemaVersion === 2 && existing.manifest.created
        ? { created: existing.manifest.created }
        : {}),
      updated: rebuilt ? new Date().toISOString() : page.importedAt,
      writtenBy: { name: app?.name ?? 'Atlas', version: app?.version ?? '0.0.0' },
      source: packSource(
        importer,
        stored,
        {
          key: outcome.sourceKey,
          url: page.url,
          mapId: outcome.mapId,
          importedAt: page.importedAt,
        },
        { given: outcome.site, before: existing?.manifest },
      ),
      images: existing ? recordedImages(existing.manifest) : new Map(),
    });
    // The game as it was, kept once before this session (or build) first writes it, to go back to.
    if (__ATLAS_DOWNLOADS__ && existing && !bundled && turn.copyKey) {
      await keepBeforeWrite(outcome.packId, rebuilt ? 'rebuild' : 'session', turn.copyKey);
    }
    let listing: Listing;
    try {
      // A game busy with other work (a pack file being made): saved again after a pause.
      listing = await saveWhenFree(() =>
        library.saveImport({
          packId: outcome.packId,
          importer: { id: importer.id, title: importer.title },
          sourceKey: outcome.sourceKey,
          pageUrl: page.url,
          importedAt: page.importedAt,
          ...(outcome.mapId ? { mapId: outcome.mapId } : {}),
          pageData: page.pageData,
          files: packFiles({ ...pack, manifest }),
          ...(bundled ? { refreshBundled: true } : {}),
          // Pictures a page showed as the person browsed it, read from the page as it loaded them.
          ...(page.way === 'browse' && outcome.pictureFiles
            ? { pictures: Object.fromEntries(outcome.pictureFiles.map((p) => [p.file, p.data])) }
            : {}),
          // Whole pictures of maps cut for it, moved into the game's folder.
          ...(outcome.cutPictures ? { cutPictures: outcome.cutPictures } : {}),
          // 3D models of maps built for it, moved into the game's folder.
          ...(outcome.sceneBuilds ? { sceneBuilds: outcome.sceneBuilds } : {}),
        }),
      );
      for (const cut of outcome.cutPictures ?? []) cutting.saved.add(cut.picture);
      for (const built of outcome.sceneBuilds ?? []) cutting.saved.add(built.build);
    } catch (error) {
      return { kind: 'failed', message: errorText(error) };
    }
    notePackSaved(outcome.packId);
    // For the next page of the game: the pack as saved, not opened from disk again.
    keepSavedPack(outcome.packId, { ...pack, manifest });
    applyListing(listing);
    // The pictures and fonts of the wiki's own look; never for pages read as the person browsed.
    if (desktop && outcome.pack.look && (page.way ?? site?.way) !== 'browse') {
      queueLookFiles(desktop, importer, page.url, outcome.packId, outcome.pack.look);
    }
    // The pages as the site showed them, for the view "Original page": kept with the look only.
    if (desktop && outcome.pack.look && originals.size > 0) {
      const guides = new Set(outcome.pack.guides.map((guide) => guide.id));
      const pages = [...originals.values()].filter((one) => guides.has(one.guideId));
      const fetches = (page.way ?? site?.way) !== 'browse';
      queueOriginals(desktop, importer, page.url, outcome.packId, pages, fetches);
    }
    // A new game with the title of one here: offered once to show them under one title.
    if (__ATLAS_DOWNLOADS__ && !existing) void offerSameTitle(outcome.packId);
    const entry = useAtlas.getState().catalog.find((p) => p.id === outcome.packId);
    // Load the new pack and show the imported map; a run does that at its end.
    if (entry && show && outcome.mapId) await showMap(entry, outcome.mapId);
    else if (entry && show) await loadGame(entry);
    // Pages that come with their pictures: fetched now; a run does that at its end.
    const pictures =
      __ATLAS_DOWNLOADS__ &&
      importer.picturesWithPages === true &&
      (outcome.pack.pictures ?? []).some((picture) => picture.remote !== undefined);
    if (pictures && show) fetchPagePictures(outcome.packId);
    // A map's location photos: after its map images; a run does that at its end.
    const photos =
      __ATLAS_DOWNLOADS__ &&
      !pictures &&
      !rebuilt &&
      outcome.mapId !== undefined &&
      listsLocationPhotos(outcome.pack) &&
      (await photosWithMapOn());
    if (photos && show) fetchMapPhotos(outcome.packId);
    // The videos its pages show: downloaded after, when the person asked for them.
    const pageVideos = !rebuilt && outcome.pageVideos?.length ? outcome.pageVideos : null;
    const videoChoice = pageVideos && show ? pageVideoChoice() : null;
    if (pageVideos && videoChoice) {
      startPageVideos();
      void queuePageVideos(outcome.packId, outcome.summary.game, page.url, pageVideos, videoChoice);
    }
    // A game of pages built again: how its pages are filed now.
    const filing = rebuilt && outcome.guideId ? pagesFiling(outcome.pack) : null;
    return {
      kind: 'done',
      packId: outcome.packId,
      mapId: outcome.mapId ?? null,
      ...(outcome.guideId ? { guideId: outcome.guideId } : {}),
      ...(outcome.links ? { links: outcome.links } : {}),
      ...(outcome.menuLinks ? { menuLinks: outcome.menuLinks } : {}),
      ...(outcome.writtenAgain ? { writtenAgain: outcome.writtenAgain } : {}),
      ...(outcome.pageAddress ? { pageAddress: outcome.pageAddress } : {}),
      title: outcome.summary.game,
      summary: outcome.summary,
      rebuilt,
      ...(pictures ? { pictures: true } : {}),
      ...(photos ? { photos: true } : {}),
      ...(pageVideos ? { pageVideos } : {}),
      ...(filing ? { filing } : {}),
    };
  }
}

/** Where the pages of a game of pages are: in the site's menu, or outside it. */
export type PagesFiling = ContentsFiling;

/**
 * Where the pages of a game of pages are in its contents, as Guides shows
 * them before the person's own changes (see `contents.ts` in the core
 * package): in the site's menu, or outside it (a section marked
 * `placeByLinks`). Nothing for a pack with no section of pages outside its
 * menu.
 */
export function pagesFiling(pack: PackData): PagesFiling | null {
  if (!(pack.sections ?? []).some((section) => section.placeByLinks === true)) return null;
  const contents = new GuideContents({
    data: pack,
    aliases: pack.manifest.idMigrations,
    homePage: pack.manifest.homePage ?? null,
  });
  return contents.filing();
}

// ---------------------------------------------------------------------------
// Browse and keep

/** A page of a site read only as the person browses it, asked for in a go or by fetching. */
export const BROWSE_ONLY =
  'This wiki is read only as you browse it, so this app does not open or fetch its pages by itself. Start browsing on its screen in the Library, or add its address again, and each page you open in the window is kept.';

/** A page the person opened while browsing that its importer counts part of another wiki. */
export const OTHER_WIKI =
  'This page is of another wiki than the one you are browsing, so it was not kept. Start browsing that wiki to keep its pages.';

/**
 * Browse and keep: opens `url` in the app's window, browsing, and keeps
 * each page the person opens there that the importer's browse reader reads
 * (an article page), once a page has finished loading: converted and saved
 * like any page, but never more than once while browsing, and never with
 * a pause or a go. The app never opens, moves to or fetches a page itself;
 * the window stays on its site. The pages a kept page links to are kept as
 * found, not read. It ends when the person closes the window or presses
 * Stop browsing ({@link stopBrowse}).
 */
async function startBrowse(
  url: string,
  importer: AtlasImporter,
  site: SiteReading | undefined,
): Promise<void> {
  const shell = desktop;
  if (!shell || !importer.browseReader) return;
  currentRun?.cancel();
  const id = ++session;
  await closeWindow(shell);
  currentImporter = importer.id;
  let state: Extract<ImportPhase, { kind: 'browse' }> = {
    kind: 'browse',
    url,
    importerId: importer.id,
    importer: importer.title,
    site: site?.info.key ?? new URL(url).hostname,
    kept: [],
    note: null,
    ended: false,
  };
  const show = (change: Partial<typeof state>) => {
    state = { ...state, ...change };
    if (id === session) setPhase(state);
  };
  show({});
  try {
    await shell.importWindow.open(
      url,
      importer.browseReader,
      { id: importer.id, ...offlineOf(importer, url) },
      'map',
      undefined,
      false,
      true,
    );
  } catch (error) {
    show({ ended: true, note: `The window could not be opened: ${errorText(error)}` });
    return;
  }
  // Pages read while browsing, by page key: each once.
  const seen = new Set<string>();
  // The games pages were kept in, and the last.
  const browsedInto = new Set<string>();
  let lastKept: string | null = null;
  while (id === session) {
    await sleep(KEPT_POLL_MS);
    if (id !== session) break;
    let result: Awaited<ReturnType<typeof shell.importWindow.poll>>;
    try {
      result = await shell.importWindow.poll();
    } catch {
      continue;
    }
    if (result.state === 'closed') break;
    if (result.state === 'failed') {
      if (result.message === 'No page is open.') break;
      show({ note: result.message });
      continue;
    }
    if (result.state !== 'ready') continue;
    const address = result.address ?? url;
    // By the whole address but its fragment: a wiki may tell its pages apart by the query.
    const key = address.split('#')[0] ?? address;
    if (!sameSite(url, address) || seen.has(key)) continue;
    seen.add(key);
    // A page of another wiki on the same host (another language, say) is not kept here.
    if (site && siteInfoOf(importer, address).key !== site.info.key) {
      show({ note: OTHER_WIKI });
      continue;
    }
    // The page's style sheets, at once, while the window still shows it.
    const styles = await browsedStyles(shell, importer, address);
    const kept = await keepBrowsed(importer, address, result.data);
    if (kept.packId) {
      // What the window kept for an offline copy of the site, as the person browsed.
      await keepOffline(shell, kept.packId);
      lastKept = kept.packId;
      browsedInto.add(kept.packId);
      packWritten(kept.packId, { duringGo: true });
      keepStylesOf(shell, importer, address, kept.packId, id, { way: 'browse', styles });
    }
    if (id !== session) break;
    if (kept.title) {
      show({ kept: [...state.kept, { url: address, title: kept.title }], note: null });
    } else if (kept.note) {
      show({ note: kept.note });
    }
    if (kept.stop) break;
  }
  await shell.importWindow.close().catch(() => undefined);
  // What the person opened after the last page kept (a tool of the site): in that game's copy.
  if (lastKept) await keepOffline(shell, lastKept);
  void flushWikiNotes();
  // The game shown, if pages were kept in it, takes them all in.
  for (const packId of browsedInto) packWritten(packId);
  if (id === session) show({ ended: true });
}

/** The style sheets of a page the person opened while browsing, handed over by the page, for an importer that keeps them. */
async function browsedStyles(
  shell: NonNullable<typeof desktop>,
  importer: AtlasImporter,
  url: string,
): Promise<PageStyles | null> {
  const reader = importer.styleReader;
  if (!reader) return null;
  const packs = useAtlas.getState().library?.packs ?? [];
  const marks = await marksFor(shell.library, gameOfSite(importer, url, packs));
  return readPageStyles(
    (script, argument) => shell.importWindow.runOnce(script, argument),
    reader,
    marks,
  );
}

/** Keeps one page the person opened while browsing: its title once kept, or what happened. */
async function keepBrowsed(
  importer: AtlasImporter,
  url: string,
  data: string,
): Promise<{ title?: string; note?: string; stop?: boolean; packId?: string }> {
  // The wiki's contents, when the person opened them: kept as its contents, not as a page;
  // but when they name the wiki's home page, which the start address shows, as that page too.
  const games = importer.games;
  if (games && safely(() => games.matches(url))) {
    const result = await convertListing({ url, importer, reading: 'game' }, data);
    if (result.ok && 'pages' in result) {
      await noteWikiContents(importer.id, url, result.game, result.pages);
      const note = `The wiki’s contents were read: ${result.pages.length} pages listed.`;
      const home = result.pages.find(
        (page) => page.kind === HOME_PAGE_KIND && canAdd(importer, page.url),
      );
      if (!home) return { note };
      const kept = await keepBrowsedPage(importer, home.url, data);
      return { ...kept, note: kept.note ? `${note} ${kept.note}` : note };
    }
    if (!canAdd(importer, url)) return {};
  }
  if (!canAdd(importer, url)) return {};
  return keepBrowsedPage(importer, url, data);
}

/** Keeps one page the person opened while browsing, as the page at `url`. */
async function keepBrowsedPage(
  importer: AtlasImporter,
  url: string,
  data: string,
): Promise<{ title?: string; note?: string; stop?: boolean; packId?: string }> {
  const outcome = await convertAndSave(
    importer,
    { url, pageData: data, importedAt: new Date().toISOString(), way: 'browse' },
    false,
    false,
  );
  reportPhase(importer.id, outcome);
  if (outcome.kind === 'done') {
    await noteWikiRead(importer.id, url, outcome.links ?? [], outcome.pageAddress).catch(
      () => undefined,
    );
    await noteWikiLinks(importer.id, outcome.writtenAgain ?? []).catch(() => undefined);
    return { title: outcome.summary.map || url, packId: outcome.packId };
  }
  if (outcome.kind === 'failed') {
    void noteWikiFailed(importer.id, url, outcome.message);
    return { note: outcome.message };
  }
  return {};
}

/** What an importer's function answers, or false when it throws. */
const safely = (answer: () => boolean) => {
  try {
    return answer();
  } catch {
    return false;
  }
};

/** Stop browsing: closes the window; what was kept stays. */
export async function stopBrowse(): Promise<void> {
  if (desktop) await desktop.importWindow.close().catch(() => undefined);
}

/** Starts browsing a wiki from its screen in the Library, at `url` (its contents or a page). */
export async function browseWiki(source: WikiSource, url: string): Promise<void> {
  const importer = (await loadImporters()).find((i) => i.id === source.importerId);
  if (!importer) return;
  showLibraryAdd();
  await startBrowse(url, importer, await readingOf(importer, url));
}

/**
 * The sites (`<importer id>\n<site key>`) a page of which asked for a
 * licence this time the app runs, and was read with none stated: their
 * next pages are read so at once, while their rules file still answers
 * nothing for them, instead of being read twice.
 */
const unstatedSites = new Set<string>();

/** The licence a page that states none is read under while nothing answers for its site. */
export function unstatedLicence(at = new Date().toISOString()): SiteLicence {
  return { basis: 'none', name: NO_LICENCE_RECORDED, confirmedAt: at };
}

/**
 * Reads a page under the licence order: the importer takes the licence the
 * page states (unless the site's rules file answers over it), else
 * `given`, the person's answer for the site, else the answer of the site's
 * rules file. When nothing answers and the importer asks for a licence
 * (`askLicence`), the page is read again at once with none stated
 * ({@link unstatedLicence}), never waiting on the person: they check it
 * before they export the game. A site whose file reads only pages that
 * state their licence (`{ "ask": false }`) fails without asking, and that
 * failure stands. `unstatedFirst`: read with none stated at once, for a
 * site known to ask. Exported for tests.
 */
export async function convertWithLicence<T extends { ok: boolean; askLicence?: boolean }>(
  given: SiteLicence | undefined,
  convert: (licence: SiteLicence | undefined) => Promise<T>,
  { unstatedFirst = false }: { unstatedFirst?: boolean } = {},
): Promise<{ outcome: T; unstated: boolean }> {
  if (!given && unstatedFirst) {
    return { outcome: await convert(unstatedLicence()), unstated: true };
  }
  const outcome = await convert(given);
  if (outcome.ok || !outcome.askLicence || given) return { outcome, unstated: false };
  return { outcome: await convert(unstatedLicence()), unstated: true };
}

/** Loads a game and shows one of its maps. */
async function showMap(entry: PackEntry, mapId: string): Promise<boolean> {
  if (!(await loadGame(entry))) return false;
  const game = useAtlas.getState().game;
  const layer = game?.pack.layersOf(mapId)[0];
  if (game && layer) useAtlas.setState({ mapId, layerId: layer.id });
  return true;
}

/**
 * Builds an imported pack again from the page data kept with it, without
 * visiting the page: for example after the importer was updated. The pages
 * the importer asks to lay out are laid out as a browser shows them, with
 * the style sheets kept for the game (see `layoutFrame/`). `quiet`: after a
 * session whose pages were written before their sheets came, without
 * showing it in the steps of adding; a line says when it starts and ends.
 */
/** Builds again counted, each its own session for the copy kept before it. */
let rebuilds = 0;

export async function rebuildPack(
  packId: string,
  { quiet = false, why = 'sheets' }: { quiet?: boolean; why?: RebuildWhy } = {},
): Promise<RebuildResult> {
  const shell = desktop;
  const state = useAtlas.getState();
  const listed = state.library?.packs.find((p) => p.id === packId);
  const entry = state.config?.importers.find((i) => i.id === listed?.imported?.importerId);
  if (!shell || !listed?.imported) return 'not built';
  if (!entry) {
    notify(
      `${listed.title} was added with “${listed.imported.importerTitle}”, which this app does not have.`,
      'error',
    );
    return 'not built';
  }
  // During a go, the game is built again when the go ends.
  if (currentRun) {
    const before = rebuildAfterGo.get(packId);
    rebuildAfterGo.set(packId, {
      quiet: quiet && (before?.quiet ?? true),
      why: before?.why === 'licence' ? 'licence' : why,
    });
    if (!quiet || why === 'licence') {
      notify(
        `${listed.title} is built again from its saved pages when the pages being read now are done.`,
        'info',
      );
    }
    return 'later';
  }
  let built: RebuildResult = 'not built';
  const id = quiet ? session : ++session;
  // Shown only by a build the person asked for, while no other step took the screen.
  const shows = () => !quiet && id === session;
  // One change to the game at a time: a page being saved to it is saved first.
  const turn = packTurn(packId);
  // The sheets kept for the game, read once for the pages to be laid out with.
  const sheets =
    __ATLAS_DOWNLOADS__ && downloadsOffered(state)
      ? shell.library.styleTexts(packId).catch((): KeptSheetText[] => [])
      : Promise.resolve([] as KeptSheetText[]);
  let layouts: PageLayouts | null = null;
  try {
    if (turn.waits && shows()) {
      setPhase({ kind: 'converting', url: listed.url, importer: entry.title, waiting: true });
      showLibraryAdd();
    }
    await turn.ready;
    const importer = await loadImporter(entry);
    // The last page kept, read alone: the importer reads the others itself when it needs them.
    const kept = await shell.library.importSourceList(packId, importer.id);
    const listedLast = kept.at(-1);
    const last = listedLast
      ? await shell.library.importSource(packId, importer.id, listedLast.key)
      : null;
    if (!last) {
      notify(`No page data is kept with ${listed.title}, so it cannot be rebuilt.`, 'error');
      return 'not built';
    }
    if (quiet) {
      notify(
        why === 'licence'
          ? `${listed.title} is built again from its saved pages, so that the pages already read take the licence you set. Nothing is downloaded.`
          : `${listed.title} is built again from its saved pages, so that the pages read before its style sheets were kept are laid out as a browser shows them. Nothing is downloaded.`,
        'info',
      );
    }
    // A go started meanwhile keeps the screen.
    if (shows()) {
      setPhase({
        kind: 'converting',
        url: last.url,
        importer: importer.title,
        // A game of pages: every saved page is written again, which takes a while for many.
        ...(importer.fetch ? { savedPages: kept.length } : {}),
      });
      showLibraryAdd();
    }
    let shownAt = 0;
    let step: { done: number; total: number } | null = null;
    let layingOut = false;
    // How far the saved pages are, shown a few times a second at most.
    const show = (now: boolean) => {
      if (!step || !shows()) return;
      const at = Date.now();
      if (!now && step.done < step.total && at - shownAt < REBUILD_PROGRESS_MS) return;
      shownAt = at;
      setPhase({
        kind: 'converting',
        url: last.url,
        importer: importer.title,
        savedPages: step.total,
        savedDone: step.done,
        ...(layingOut ? { layingOut: true } : {}),
      });
    };
    layouts = layoutsFor(
      packId,
      () => {
        // The first page laid out says so at once; then as often as the figures.
        const first = !layingOut;
        layingOut = true;
        show(first);
      },
      sheets,
    );
    const outcome = await convertAndSave(
      importer,
      { url: last.url, pageData: last.data, importedAt: last.importedAt },
      true,
      !quiet,
      undefined,
      {
        held: packId,
        onProgress: (progress) => {
          step = progress;
          show(false);
        },
        layouts,
        copyKey: `rebuild:${++rebuilds}`,
      },
    );
    layouts?.close();
    const layout = layoutReport(layouts?.tally() ?? null, (await sheets).length > 0);
    const phase: ImportPhase = outcome.kind === 'done' && layout ? { ...outcome, layout } : outcome;
    reportPhase(importer.id, outcome);
    // The links of the pages written again, this one too, are kept; nothing else about them changes.
    if (importer.fetch && outcome.kind === 'done') {
      await noteWikiLinks(importer.id, [
        { url: last.url, links: outcome.links ?? [], pageAddress: outcome.pageAddress },
        ...(outcome.writtenAgain ?? []),
      ])
        .then(flushWikiNotes)
        .catch(() => undefined);
    }
    if (outcome.kind === 'done') built = 'built';
    if (quiet) {
      if (outcome.kind === 'done') packWritten(packId);
      notify(
        outcome.kind === 'done'
          ? why === 'licence'
            ? `${listed.title} was built again: its pages take the licence you set.`
            : `${listed.title} was built again: ${layoutText(layout) ?? 'its pages were written again.'}`
          : `${listed.title} could not be built again: ${outcome.kind === 'failed' ? outcome.message : 'nothing was changed.'}`,
        outcome.kind === 'done' ? 'info' : 'error',
      );
    }
    if (shows()) setPhase(phase);
  } catch (error) {
    report({ importerId: entry.id, outcome: 'failed', message: errorText(error) });
    if (shows()) setPhase({ kind: 'failed', message: errorText(error) });
  } finally {
    layouts?.close();
    turn.done();
  }
  return built;
}

/** Why a game is built again quietly: for its style sheets, or for a licence the person set. */
export type RebuildWhy = 'sheets' | 'licence';

/** What asking for a game to be built again came to: built now, after the go under way, or not. */
export type RebuildResult = 'built' | 'later' | 'not built';

/**
 * Keeps the person's answer for the licence of a site (`siteKey` of an
 * importer), or forgets it (null), and builds again from their saved pages
 * the games in the Library read from that site, so the pages already read
 * take it as the pages read from now on do (a page that states its own
 * licence keeps it). Nothing is fetched. Answers what each build came to,
 * by game; nothing is built for a forgotten answer.
 */
export async function answerSiteLicence(
  importerId: string,
  siteKey: string,
  licence: SiteLicence | null,
): Promise<Record<string, RebuildResult>> {
  await setSiteLicence(importerId, siteKey, licence);
  if (!licence) return {};
  const packs = useAtlas.getState().library?.packs ?? [];
  const importer = (await loadImporters()).find((i) => i.id === importerId);
  if (!importer) return {};
  const games = packs.filter(
    (pack) => pack.imported?.importerId === importerId && siteInLibrary(importer, siteKey, [pack]),
  );
  // One after another, as the person would build them.
  const results: Record<string, RebuildResult> = {};
  for (const pack of games) {
    results[pack.id] = await rebuildPack(pack.id, { quiet: true, why: 'licence' });
  }
  return results;
}

/**
 * Leaves the steps of adding for the game open in the Library: back to an
 * empty address box. A run or a page that is open goes on (the strip at the
 * bottom of the Library shows it, with Stop).
 */
export function closeAdding(): void {
  const added = packAddedBy(useImport.getState().phase);
  closeVideos();
  resetImport();
  setDraft('');
  // What was changed for this time only is forgotten; the default settings count again.
  clearThisTime();
  useImport.setState({ measureFromPage: null });
  closeListeners.forEach((listener) => {
    listener();
  });
  showLibraryGame(added);
}

/** The game the steps of adding added to, when they did: the import to show after "Done". */
export function packAddedBy(phase: ImportPhase): string | null {
  if (phase.kind === 'done') return phase.packId;
  if (phase.kind !== 'run') return null;
  for (const page of phase.run.pages) {
    if (page.state.kind === 'added') return page.state.packId;
  }
  return phase.shownPackId;
}

/** Called when the steps of adding close (see {@link onCloseAdding}). */
const closeListeners = new Set<() => void>();

/** Calls `listener` whenever the steps of adding close ("Done"); returns how to stop. */
export function onCloseAdding(listener: () => void): () => void {
  closeListeners.add(listener);
  return () => closeListeners.delete(listener);
}

// ---------------------------------------------------------------------------
// Game pages and the list of games

/** A page that lists others, to read in a listing run. */
interface ListingItem {
  url: string;
  importer: AtlasImporter;
  reading: 'game' | 'catalogue' | 'finder';
  /** For a finder's list: how many more of its pages may be followed after this one (`next`). */
  more?: number;
}

type ListingResult =
  | ({ ok: true } & GameListing)
  | ({ ok: true } & Catalogue)
  | ({ ok: true } & FoundPage)
  | ImportFailure
  | undefined;

/**
 * How the pages of the finders being read now are read, by address: a
 * site's list (each of its pages followed) or its search, as the importer
 * gives it (`finding.ts`). Set only while they are read.
 */
const finderParts = new Map<string, FinderPage>();

/**
 * The key of an address at one of its anchors: its page key with its
 * fragment, or null when it has none. The games of a list page of whole
 * pictures are each an anchor on the one page.
 */
export function anchoredKey(url: string): string | null {
  try {
    const hash = new URL(url.trim()).hash;
    return hash.length > 1 ? `${pageKey(url)}${hash}` : null;
  } catch {
    return null;
  }
}

/**
 * The page keys of every page the packs in the maps folder were made from;
 * for a page read at one of its anchors also that anchor's key
 * ({@link anchoredKey}), and for one read without a fragment the key with
 * `#` (the whole page). See {@link isRecorded}.
 */
export function recordedKeys(): Set<string> {
  const packs = useAtlas.getState().library?.packs ?? [];
  return new Set(packs.flatMap((pack) => (pack.pages ?? []).flatMap((page) => keysOf(page.url))));
}

/** The keys {@link recordedKeys} holds for a page made from `url`. */
export function keysOf(url: string): string[] {
  const key = pageKey(url);
  return [key, anchoredKey(url) ?? `${key}#`];
}

/**
 * Whether a page is one the maps folder was made from ({@link recordedKeys}):
 * an address at an anchor only when that anchor, or the whole page, was.
 */
export function isRecorded(recorded: ReadonlySet<string>, url: string): boolean {
  const key = pageKey(url);
  const anchored = anchoredKey(url);
  return anchored === null ? recorded.has(key) : recorded.has(anchored) || recorded.has(`${key}#`);
}

/** The pages a listed pack was made from. */
function recordedPages(packId: string | null): RecordedPage[] {
  if (!packId) return [];
  const pack = useAtlas.getState().library?.packs.find((p) => p.id === packId);
  return (pack?.pages ?? []).map((page) => ({ url: page.url, mapId: page.mapId ?? null }));
}

/** The pack a game page's maps were added to before, if any: one made from one of them. */
function packForListing(importerId: string, listing: GameListing): string | null {
  const keys = new Set(listing.pages.map((page) => pageKey(page.url)));
  const packs = useAtlas.getState().library?.packs ?? [];
  return (
    packs.find(
      (pack) =>
        pack.imported?.importerId === importerId &&
        (pack.pages ?? []).some((page) => keys.has(pageKey(page.url))),
    )?.id ?? null
  );
}

/** Reads what a game page or a list of games returned, and checks it. */
async function convertListing(
  item: ListingItem,
  data: string,
): Promise<NonNullable<ListingResult>> {
  if (data.length > MAX_PAGE_DATA_CHARS) {
    return { ok: false, message: 'The page provided more data than this app accepts.' };
  }
  const state = useAtlas.getState();
  const context: ListingContext = {
    url: item.url,
    app: { name: state.app?.name ?? 'Atlas', version: state.app?.version ?? '' },
  };
  try {
    if (item.reading === 'game') {
      const returned: unknown = await item.importer.games!.convert(parse(data), context);
      return checkGameListing(returned, item.url, item.importer);
    }
    if (item.reading === 'finder') {
      const part = finderParts.get(item.url);
      if (!part) return { ok: false, message: 'The importer no longer offers this list.' };
      const returned: unknown = await part.convert(parse(data), context);
      return checkFoundPage(returned, item.url);
    }
    const catalogue = catalogueAt(item.importer, item.url);
    if (!catalogue)
      return { ok: false, message: 'The importer no longer offers this list of games.' };
    const returned: unknown = await catalogue.convert(parse(data), context);
    return checkCatalogue(returned, item.url, item.importer);
  } catch (error) {
    return {
      ok: false,
      message: `The importer stopped with an error while reading the list: ${errorText(error)}`,
    };
  }
}

/** Records what a list held in the activity log: kinds and counts, never the pages. */
function reportListing(item: ListingItem, result: NonNullable<ListingResult>): void {
  const base = { importerId: item.importer.id, pages: [item.url] };
  if (!result.ok) {
    report({ ...base, outcome: 'listing-failed', message: result.message });
  } else if ('entries' in result) {
    // A finder's list or search: how many entries, never which.
    report({ ...base, outcome: 'catalogue-listed', games: result.entries.length, alreadyAdded: 0 });
  } else if ('pages' in result) {
    const kinds: Record<string, number> = {};
    for (const page of result.pages) kinds[page.kind] = (kinds[page.kind] ?? 0) + 1;
    const recorded = recordedKeys();
    report({
      ...base,
      outcome: 'game-listed',
      kinds,
      alreadyAdded: result.pages.filter(
        (page) => page.kind === MAP_KIND && recorded.has(pageKey(page.url)),
      ).length,
    });
  } else {
    const listed = new Set(useAtlas.getState().library?.packs.map((pack) => pack.id) ?? []);
    report({
      ...base,
      outcome: 'catalogue-listed',
      games: result.games.length,
      alreadyAdded: result.games.filter((game) => listed.has(game.id)).length,
    });
  }
}

/**
 * Reads pages that list others, one at a time with the pause between them
 * and the stop rules of a run, and returns what each held. Null when it was
 * cancelled or another import took over.
 */
async function readListings(
  given: readonly ListingItem[],
  purpose: ListingPurpose,
  /** The site whose list or search is read, for the person. */
  siteName?: string,
  /** A job's session (a games job's game pages), beside the steps of Add: shows nothing there. */
  job?: JobSessionHooks,
): Promise<{ run: RunState; results: ListingResult[] } | null> {
  const shell = desktop;
  if (!shell) return null;
  // A list is read in a session of its own: it never ends another session, and no other ends
  // it. One read for Add is shown there, and a new one for Add, or Done, ends only it.
  const id = -++lastJobSession;
  jobSessions.set(id, job ?? {});
  if (!job && shownListing) cancelJobSession(shownListing.run);
  // Its own window, when a page of it is read in one, so it never takes another session's.
  let own: { pages: PageWindows; bridge: ImportWindowBridge; slot: number } | undefined;
  const windowOf = () => {
    if (!own) {
      const slot = takeSlot();
      own = { pages: newPageWindows(), bridge: windowFor(shell, slot), slot };
    }
    return own;
  };
  const results: ListingResult[] = [];
  // A finder's list grows by its next pages as they are read.
  const items = [...given];
  const run = new ImportRun(
    items.map((item) => item.url),
    0,
    {
      sleep,
      onChange: (state) => {
        if (!job && shownListing?.id === id) {
          setPhase({
            kind: 'listing',
            run: state,
            purpose,
            ...(siteName ? { site: siteName } : {}),
          });
        }
        job?.onChange?.(state);
      },
      async importPage(index, url, update) {
        const item = items[index]!;
        currentImporter = item.importer.id;
        const site = await readingOf(item.importer, url);
        const part = item.reading === 'finder' ? finderParts.get(url) : undefined;
        // A finder's page is read in a way the person chose for its site only where the finder reads it so.
        const way =
          item.reading !== 'finder'
            ? site?.way
            : site?.way === 'fetch' && part?.fetch
              ? 'fetch'
              : site?.way === 'window' && part?.pageReader
                ? 'window'
                : undefined;
        const inWindow = way !== 'browse' && !fetcherFor(item.importer, item.reading, url, way);
        const read = await readPage(
          shell,
          url,
          item.importer,
          id,
          (waiting) => {
            update({ kind: 'open', ...waiting });
          },
          item.reading,
          null,
          null,
          way,
          undefined,
          inWindow ? windowOf() : undefined,
        );
        if (read.state !== 'ready') {
          if (read.state === 'cancelled') {
            report({ importerId: item.importer.id, outcome: 'cancelled' });
          }
          const outcome = outcomeOf(read);
          if (outcome.kind === 'refused') outcome.message = withWindowHint(outcome.message, site);
          results[index] = { ok: false, message: outcome.message };
          return outcome;
        }
        update({ kind: 'converting', of: 'list' });
        const result = await convertListing(item, read.data);
        results[index] = result;
        reportListing(item, result);
        // A wiki's contents, kept for the Library's wiki screen.
        if (item.importer.fetch && result.ok && 'pages' in result) {
          await noteWikiContents(item.importer.id, url, result.game, result.pages);
        }
        if (!result.ok) {
          // A finder's page that says the site refused stops, as a refusal does.
          if (item.reading === 'finder' && result.stop) {
            return { kind: 'refused', message: result.message };
          }
          return { kind: 'failed', message: result.message };
        }
        if ('entries' in result) {
          // The list's next page, on the same site, while the finder allows more.
          const next = result.next;
          if (
            next &&
            part &&
            (item.more ?? 0) > 0 &&
            !items.some((other) => other.url === next) &&
            safely(() => part.matches(next))
          ) {
            finderParts.set(next, part);
            items.push({ ...item, url: next, more: (item.more ?? 0) - 1 });
            run.add([{ url: next, foundOn: url }]);
          }
          return { kind: 'listed', game: '', count: result.entries.length, other: 0, found: true };
        }
        if ('pages' in result) {
          const count = result.pages.filter((page) => canAdd(item.importer, page.url)).length;
          return {
            kind: 'listed',
            game: result.game,
            count,
            other: result.pages.length - count,
          };
        }
        return { kind: 'listed', game: '', count: result.games.length, other: 0 };
      },
    },
    (index) => sitePauseMs(items[index]!.importer, items[index]!.url),
    items[0] ? pauseLeft(sitePauseMs(items[0].importer, items[0].url)) : 0,
  );
  jobRuns.set(id, run);
  if (job) job.onRun?.(run);
  else shownListing = { id, run };
  sessionWindows.set(id, () => (own ? own.bridge.show() : Promise.resolve(false)));
  const final = await run.run().finally(async () => {
    jobRuns.delete(id);
    sessionWindows.delete(id);
    const window = own;
    own = undefined;
    if (window) {
      await window.pages.close(window.bridge);
      pageWindows.releasedAt = Math.max(pageWindows.releasedAt, window.pages.releasedAt);
      slotsInUse.delete(window.slot);
    }
  });
  // Ended by a new list for Add, by Done or by removing its job: what it read is not used.
  const ended = !jobSessions.has(id);
  jobSessions.delete(id);
  sharedAnswers.forget(id);
  rateStopped.delete(id);
  if (!job) {
    if (shownListing?.id !== id) return null;
    shownListing = null;
  }
  if (ended) return null;
  return { run: final, results };
}

/** The list read for Add now (its session), if any: Stop and Done end it, and only it. */
let shownListing: { id: number; run: ImportRun } | null = null;

const canAdd = (importer: AtlasImporter, url: string) => {
  try {
    return importer.matches(url);
  } catch {
    return false;
  }
};

/** Pages opened in a listing run: those that were not left unread. */
const openedIn = (run: RunState) =>
  run.pages.filter((page) => page.state.kind !== 'not-started' && page.state.kind !== 'waiting')
    .length;

/** Why a listing gave nothing to choose from, for the dialog. */
function listingFailure(run: RunState, result: ListingResult): string {
  if (run.stopReason === 'closed') return closedMessage('game');
  if (result && !result.ok) return result.message;
  return 'The page did not provide a list. Nothing was added.';
}

/** A game address the person pasted: reads its page, then lists its pages to choose from. */
async function startGameAddress(url: string, importer: AtlasImporter): Promise<void> {
  const read = await readListings([{ url, importer, reading: 'game' }], 'game');
  if (!read) return;
  const result = read.results[0];
  if (!result?.ok || !('pages' in result)) {
    const message = listingFailure(read.run, result);
    setPhase({
      kind: 'failed',
      message,
      ...(message.endsWith(WINDOW_HINT) ? { refused: true, how: url } : {}),
    });
    return;
  }
  const packId = packForListing(importer.id, result);
  const game = await withoutLeftOut(
    choiceGame({
      key: url,
      title: result.game,
      importer,
      packId,
      listed: result.pages,
      recorded: recordedPages(packId),
      queues: importer.fetch !== undefined,
      // Its pages open in a window, when the importer says so of the game's own address.
      inWindow: readsInWindow(importer.fetch, url),
    }),
  );
  await chooseOrTakeAll(newChoice('add', [game], openedIn(read.run)));
}

/**
 * Shows the pages to tick; or, where the default settings of adding say to
 * add everything a source lists, ticks every page this app can add and adds
 * them at once, unless that is more than one session opens (the person then
 * unticks some, as always).
 */
async function chooseOrTakeAll(choice: Choice): Promise<void> {
  if (usedAdding().take !== 'all') {
    setPhase({ kind: 'choose', choice });
    return;
  }
  const all = tickPages(choice, choicePageKeys(choice).shown, true);
  setPhase({ kind: 'choose', choice: all });
  if (chosenToRead(all).length > 0 && !overCap(all)) await confirmChoice();
}

/** The ids of the games in the maps folder, to mark them in a list of games. */
const addedGames = () => new Set(useAtlas.getState().library?.packs.map((pack) => pack.id) ?? []);

/**
 * The key a list of games is kept under: the importer's id for its own
 * `catalogue`, and with the list's address for each of its `catalogues`.
 */
const catalogueKey = (importer: AtlasImporter, address: string) =>
  SETTINGS.catalogue(
    importer.id,
    importer.catalogue && pageKey(importer.catalogue.address) === pageKey(address)
      ? undefined
      : pageKey(address),
  );

/** The list of games this app kept from the last time it read it, if it can be used. */
async function readKeptCatalogue(
  importer: AtlasImporter,
  address: string,
): Promise<KeptCatalogue | null> {
  try {
    return keptCatalogue(
      await progressStore().getSetting(catalogueKey(importer, address)),
      importer,
      address,
    );
  } catch {
    return null;
  }
}

/**
 * Reads a site's list of games from the site and keeps it for next time:
 * its games, or why there are none; null when it was cancelled.
 */
async function readCatalogue(
  url: string,
  importer: AtlasImporter,
  purpose: ListingPurpose = 'catalogue',
): Promise<{ ok: true; games: CatalogueGame[] } | { ok: false; message: string } | null> {
  const catalogue = catalogueAt(importer, url);
  const read = await readListings(
    [{ url, importer, reading: 'catalogue' }],
    purpose,
    purpose === 'catalogue' ? undefined : (catalogue?.site ?? importer.title),
  );
  if (!read) return null;
  const result = read.results[0];
  if (!result?.ok || !('games' in result)) {
    return { ok: false, message: listingFailure(read.run, result) };
  }
  if (url === catalogue?.address && result.games.length > 0) {
    const kept: KeptCatalogue = { url, readAt: new Date().toISOString(), games: result.games };
    try {
      await progressStore().putSetting(catalogueKey(importer, url), kept);
    } catch {
      // Not kept: the list is read again next time.
    }
  }
  return { ok: true, games: result.games };
}

/**
 * A site's list of games: reads it from the site, keeps it for next time,
 * then lists the games to tick (`ticked` stay ticked where still listed).
 */
async function startCatalogue(
  url: string,
  importer: AtlasImporter,
  ticked: readonly string[] = [],
): Promise<void> {
  const result = await readCatalogue(url, importer);
  if (!result) return;
  if (!result.ok) {
    setPhase({ kind: 'failed', message: result.message });
    return;
  }
  const catalogue = catalogueAt(importer, url);
  setPhase({
    kind: 'catalogue',
    pick: newPick(importer, url, result.games, addedGames(), {
      ticked,
      ...(catalogue?.site ? { site: catalogue.site } : {}),
    }),
  });
}

// ---------------------------------------------------------------------------
// Looking for a game by its name (see `findSources.ts`)

/** What reading a site's list or search for a game's name came to; null when it was cancelled. */
export type FinderRead =
  | { ok: true; entries: FoundEntry[]; pages: number }
  | { ok: false; message: string; refused?: boolean }
  | null;

/** Shows what was found for a game's name, and the sites not asked yet. */
export function showFind(): void {
  setPhase({ kind: 'find' });
}

/** The list of games this app kept of an importer's list at `address`, if it can be used. */
export function keptCatalogueOf(
  importer: AtlasImporter,
  address: string,
): Promise<KeptCatalogue | null> {
  return readKeptCatalogue(importer, address);
}

/** Forgets the list of games this app kept of an importer's list at `address`. */
export async function forgetKeptCatalogue(importer: AtlasImporter, address: string): Promise<void> {
  await progressStore()
    .putSetting(catalogueKey(importer, address), null)
    .catch(() => undefined);
}

/**
 * Reads an importer's list of games at `address` for a game's name, as
 * "Browse games…" reads it, and keeps it; the steps go back to what was
 * found afterwards (the caller shows them). Never a list an importer refuses.
 */
export async function readCatalogueToFind(
  importer: AtlasImporter,
  address: string,
): Promise<FinderRead> {
  const refusal = refusalFor(await loadImporters(), address);
  if (refusal) return { ok: false, message: refusal, refused: true };
  const result = await readCatalogue(address, importer, 'finder-list');
  if (!result) return null;
  if (!result.ok) return { ok: false, message: result.message };
  return {
    ok: true,
    pages: 1,
    entries: result.games.map((game) => ({
      name: game.name,
      address: game.address,
      holds: 'map',
      ...(game.search ? { search: game.search } : {}),
      ...(game.system ? { system: game.system } : {}),
    })),
  };
}

/** Said when a site is read only as the person browses it: no list or search is read by itself. */
export const FIND_BROWSE_ONLY =
  'You chose to read this site only as you browse it, so this app does not read its list or its search by itself.';

/**
 * Reads a finder's page for a game's name: the site's list, with its next
 * pages up to `maxPages`, or its search (one page). Read exactly as a
 * site's list of games is, one page at a time with the pause, stopping at
 * the first refusal; never an address an importer refuses, or a site the
 * person chose to read only as they browse.
 */
export async function readFinderPages(
  importer: AtlasImporter,
  part: FinderPage,
  address: string,
  maxPages: number,
  purpose: 'finder-list' | 'finder-search',
  siteName: string,
): Promise<FinderRead> {
  const refusal = refusalFor(await loadImporters(), address);
  if (refusal) return { ok: false, message: refusal, refused: true };
  if ((await readingOf(importer, address))?.way === 'browse') {
    return { ok: false, message: FIND_BROWSE_ONLY };
  }
  finderParts.set(address, part);
  try {
    const read = await readListings(
      [{ url: address, importer, reading: 'finder', more: Math.max(0, maxPages - 1) }],
      purpose,
      siteName,
    );
    if (!read) return null;
    const entries: FoundEntry[] = [];
    const seen = new Set<string>();
    let pages = 0;
    for (const result of read.results) {
      if (!result?.ok || !('entries' in result)) continue;
      pages++;
      for (const entry of result.entries) {
        const key = `${entry.holds}\n${entry.address}`;
        if (seen.has(key)) continue;
        seen.add(key);
        entries.push(entry);
      }
    }
    const first = read.results[0];
    const stopped = read.run.stopReason;
    if (pages === 0 || (stopped !== null && stopped !== 'stop')) {
      const failed = read.results.find((result) => result && !result.ok);
      const message =
        stopped === 'closed'
          ? closedMessage('finder')
          : failed && !failed.ok
            ? failed.message
            : stopped
              ? stopReasonText(stopped)
              : first && !first.ok
                ? first.message
                : 'The page did not provide a list.';
      return { ok: false, message, ...(stopped === 'refused' ? { refused: true } : {}) };
    }
    return { ok: true, entries, pages };
  } finally {
    for (const [url, kept] of finderParts) if (kept === part) finderParts.delete(url);
  }
}

/**
 * The lists of games the importers of this build offer, each with its
 * label: an importer's own list, and one for each site a general importer
 * describes with one (`catalogues`).
 */
export async function catalogueImporters(): Promise<
  { id: string; title: string; label: string; address: string }[]
> {
  const importers = await loadImporters();
  return importers.flatMap((importer) =>
    // A list read only at an address the person gives has no button.
    cataloguesOf(importer).flatMap((catalogue) =>
      catalogue.pastedOnly
        ? []
        : [
            {
              id: importer.id,
              title: importer.title,
              label: catalogue.label ?? `Games on ${catalogue.site ?? importer.title}`,
              address: catalogue.address,
            },
          ],
    ),
  );
}

/**
 * "Browse games…": shows the importer's list of games as it was last read,
 * or reads it from the site when it has not been read on this device yet.
 * "Update the list" ({@link updateCatalogue}) reads it again.
 */
export async function browseGames(importerId: string, address?: string): Promise<void> {
  const importer = (await loadImporters()).find((i) => i.id === importerId);
  if (!importer) return;
  // A list read only at an address the person gives is never browsed to.
  const lists = cataloguesOf(importer).filter((one) => !one.pastedOnly);
  const catalogue = address === undefined ? lists[0] : lists.find((one) => one.address === address);
  if (!catalogue) return;
  const kept = await readKeptCatalogue(importer, catalogue.address);
  if (!kept) {
    await startCatalogue(catalogue.address, importer);
    return;
  }
  setPhase({
    kind: 'catalogue',
    pick: newPick(importer, kept.url, kept.games, addedGames(), {
      keptFrom: kept.readAt,
      ...(catalogue.site ? { site: catalogue.site } : {}),
    }),
  });
}

/** "Update the list": reads the shown list of games from the site again. */
export async function updateCatalogue(): Promise<void> {
  const { phase } = useImport.getState();
  if (phase.kind !== 'catalogue') return;
  const { pick } = phase;
  const importer = (await loadImporters()).find((i) => i.id === pick.importerId);
  if (importer) await startCatalogue(pick.url, importer, pick.ticked);
}

export function setCatalogueQuery(query: string): void {
  const { phase } = useImport.getState();
  if (phase.kind === 'catalogue') setPhase({ ...phase, pick: { ...phase.pick, query } });
}

export function toggleCatalogueGame(id: string): void {
  const { phase } = useImport.getState();
  if (phase.kind === 'catalogue') setPhase({ ...phase, pick: toggleGame(phase.pick, id) });
}

/** "Tick all" and "Tick none" in a site's list of games: the games its search shows. */
export function tickCatalogueGames(ids: readonly string[], on: boolean): void {
  const { phase } = useImport.getState();
  if (phase.kind === 'catalogue') setPhase({ ...phase, pick: tickGames(phase.pick, ids, on) });
}

/**
 * Reads the game page of each game ticked in the list of games (a game
 * with one map needs none), then lists their pages to choose from. Games
 * that do not fit in one go are left for later, and the dialog says so.
 */
export async function readPickedGames(): Promise<void> {
  const { phase } = useImport.getState();
  if (phase.kind !== 'catalogue') return;
  const { pick } = phase;
  const importer = (await loadImporters()).find((i) => i.id === pick.importerId);
  if (!importer) return;
  const plan = planPick(pick);
  const toRead = plan.games.filter((game) => !game.direct);
  const read =
    toRead.length > 0
      ? await readListings(
          toRead.map((game) => ({ url: game.address, importer, reading: 'game' })),
          'catalogue-games',
        )
      : { run: null, results: [] };
  if (!read) return;
  const games = plan.games.map((game): ChoiceGame => {
    const packId = useAtlas.getState().library?.packs.some((p) => p.id === game.id)
      ? game.id
      : null;
    const recorded = recordedPages(packId);
    if (game.direct) {
      return choiceGame({
        key: game.id,
        title: game.name,
        importer,
        packId,
        listed: [{ url: game.address, kind: MAP_KIND, title: game.name }],
        recorded,
      });
    }
    const index = toRead.indexOf(game);
    const result = read.results[index];
    if (result?.ok && 'pages' in result) {
      return choiceGame({
        key: game.id,
        title: game.name,
        importer,
        packId,
        listed: result.pages,
        recorded,
      });
    }
    const reached = read.run?.pages[index]?.state.kind === 'failed';
    return choiceGame({
      key: game.id,
      title: game.name,
      importer,
      packId,
      listed: null,
      recorded,
      tick: false,
      note: reached
        ? `Its game page could not be read: ${result && !result.ok ? result.message : 'no list'}`
        : 'Its game page was not read, because this app stopped early.',
    });
  });
  await chooseOrTakeAll(
    newChoice(
      'add',
      games,
      pickOpened(pick) + (read.run ? openedIn(read.run) : 0),
      plan.leftOut.map((game) => game.name),
    ),
  );
}

// ---------------------------------------------------------------------------
// Games added one after another (see `gameSession.ts`)

/** Shows a site's list of games again, as it was ticked (back from the plan of games to add). */
export function showCatalogue(pick: GamePick): void {
  setPhase({ kind: 'catalogue', pick });
}

/** Shows the games added one after another, at the step given. */
export function showGamesStep(step: 'plan' | 'going' | 'done'): void {
  setPhase({ kind: 'games', step });
}

/** The pace of a site as its rules file sets it (see {@link sitePaceOf}). */
export interface SitePace {
  /** The pause after a page, in milliseconds; null when no rules file sets one. */
  pauseMs: number | null;
  /** How many pages may be read at once; null when no rules file sets it. */
  concurrency: number | null;
  /** The pace comes from a site rules file in force that names the site, for an importer without files of its own. */
  fromRulesFile: string | null;
}

/**
 * The pause between two pages and the pages read at once that the rules
 * file of the site of `url` sets, as written: no floor and no cap. An
 * importer that reads sites by rules files says them (`SiteInfo.pauseMs`,
 * or the older `pause` in seconds, and `concurrency`). An importer without
 * rules files of its own (a map site's) says neither; then a rules file in
 * force that names the site's host sets them ({@link rulesPaceFor}), as
 * for any other site. Null for what neither sets: the app's own pace then.
 */
export function sitePaceOf(importer: AtlasImporter, url: string, info?: SiteInfo): SitePace {
  let given: SiteInfo | null = info ?? null;
  if (!given) {
    try {
      given = siteInfoOf(importer, url);
    } catch {
      given = null;
    }
  }
  const pauseMs = given?.pauseMs ?? (given?.pause === undefined ? null : given.pause * 1000);
  const concurrency = given?.concurrency ?? null;
  if (pauseMs !== null || concurrency !== null || importer.sites) {
    return { pauseMs, concurrency, fromRulesFile: null };
  }
  const file = rulesPaceFor(url);
  return {
    pauseMs: file?.pauseMs ?? null,
    concurrency: file?.concurrency ?? null,
    fromRulesFile: file?.file ?? null,
  };
}

/**
 * The limits of a session the rules file of the site of `url` sets, as
 * its importer says them (`SiteInfo`): how many steps of links are
 * followed from the pages ticked, how many pages one session holds, and
 * how many links of one page the importer hands over. Each left out where
 * no file sets it.
 */
export function sessionLimitsOf(
  importer: AtlasImporter,
  url: string,
): { linksAway?: number; pagesPerSession?: number; linksPerPage?: number } {
  let info: SiteInfo | null;
  try {
    info = siteInfoOf(importer, url);
  } catch {
    info = null;
  }
  return {
    ...(info?.linksAway !== undefined ? { linksAway: info.linksAway } : {}),
    ...(info?.pagesPerSession !== undefined ? { pagesPerSession: info.pagesPerSession } : {}),
    ...(info?.linksPerPage !== undefined ? { linksPerPage: info.linksPerPage } : {}),
  };
}

/** The waits and the stop of a site as its rules file sets them (see {@link siteWaitsOf}). */
export interface SiteWaits {
  /** How long a window waits for a page's data, in seconds; null when no rules file sets it. */
  waitSeconds: number | null;
  /** Pages in a row without data before a session stops; null when no rules file sets it. */
  stopAfterNoData: number | null;
  /** The pause before the kept window moves to the next page, in milliseconds; null when no file sets it. */
  windowPauseMs: number | null;
}

/**
 * The waits and the stop that the rules file of the site of `url` sets
 * (`reading.waitSeconds`, `stopAfterNoData`, `windowPauseMs`), found as
 * {@link sitePaceOf} finds its pace: what the importer says of the site
 * (`SiteInfo`), else, for an importer without rules files of its own, a
 * rules file in force that names the site's host. Null for what neither
 * sets: the app's own values then.
 */
export function siteWaitsOf(importer: AtlasImporter, url: string, info?: SiteInfo): SiteWaits {
  let given: SiteInfo | null = info ?? null;
  if (!given) {
    try {
      given = siteInfoOf(importer, url);
    } catch {
      given = null;
    }
  }
  const waits: SiteWaits = {
    waitSeconds: given?.waitSeconds ?? null,
    stopAfterNoData: given?.stopAfterNoData ?? null,
    windowPauseMs: given?.windowPauseMs ?? null,
  };
  if (importer.sites) return waits;
  const file = rulesWaitsFor(url);
  return {
    waitSeconds: waits.waitSeconds ?? file?.waitSeconds ?? null,
    stopAfterNoData: waits.stopAfterNoData ?? file?.stopAfterNoData ?? null,
    windowPauseMs: waits.windowPauseMs ?? file?.windowPauseMs ?? null,
  };
}

/**
 * The pause a site's rules file sets between two pages, in milliseconds,
 * as written: no floor (see {@link sitePaceOf}). The app's own pause
 * ({@link RUN_PAUSE_MS}) only when no rules file sets one.
 */
export function sitePauseMs(importer: AtlasImporter, url: string): number {
  return sitePaceOf(importer, url).pauseMs ?? RUN_PAUSE_MS;
}

/**
 * What an importer says about reading the site of `url` (`SiteInfo.notice`,
 * what the site's terms say, for example), or null: shown where the person
 * ticks what to add from it, since no step asks how the site is read unless
 * they turned that question on. Reads nothing.
 */
export async function siteNoticeOf(importerId: string, url: string): Promise<string | null> {
  try {
    const importer = (await loadImporters()).find((one) => one.id === importerId);
    const notice = importer ? siteInfoOf(importer, url).notice : undefined;
    return notice === undefined || notice.trim() === '' ? null : notice;
  } catch {
    return null;
  }
}

/** How the person chose to read the site of `url`, for an importer that offers ways. */
export async function siteWayOf(
  importer: AtlasImporter,
  url: string,
): Promise<ReadingWay | undefined> {
  return (await readingOf(importer, url))?.way;
}

/**
 * Reads one game page, as a listing run of one page; null when it was
 * cancelled or another import took over.
 */
export async function readGamePage(
  importer: AtlasImporter,
  url: string,
  /** A games job's session, beside the steps of Add (see {@link JobSessionHooks}). */
  job?: JobSessionHooks,
): Promise<{ run: RunState; pages: ListedPage[] | null; message: string | null } | null> {
  const read = await readListings(
    [{ url, importer, reading: 'game' }],
    'catalogue-games',
    undefined,
    job,
  );
  if (!read) return null;
  const result = read.results[0];
  if (result?.ok && 'pages' in result) return { run: read.run, pages: result.pages, message: null };
  return { run: read.run, pages: null, message: listingFailure(read.run, result) };
}

/**
 * Adds the pages of one game as a go, without showing its game at the end;
 * null when there is no shell to read them.
 */
export function addGamePages(
  importer: AtlasImporter,
  pages: readonly { url: string; title: string; group?: string }[],
  /** A games job's session, beside the steps of Add (see {@link JobSessionHooks}). */
  job?: JobSessionHooks,
): Promise<RunState | null> {
  const checked = pages.map((page) => ({
    url: page.url,
    importer,
    problem: null,
    listed: { title: page.title, ...(page.group ? { group: page.group } : {}) },
  }));
  return job ? runPages(checked, 0, { show: false, job }) : startRun(checked, 0, { show: false });
}

// ---------------------------------------------------------------------------
// Jobs: imports saved to run later (see `importJobs.ts`)

/** A map page a job reads, with the importer that reads it. */
export interface JobPage {
  url: string;
  title: string;
  importerId: string;
  /** The heading it is filed under on its site's contents, when it has one. */
  group?: string;
  /**
   * The game it is of, as the list of pages it was ticked in named it, for
   * Downloads to say which game a job reads (added later: older jobs have none).
   */
  game?: string;
}

/**
 * The map pages of addresses typed in the address box, each with its
 * importer, for a job; or why they cannot be one. A game's address or a
 * list of games lists pages to choose from, so it is opened and its pages
 * are saved from there instead.
 */
export async function pagesOfAddresses(
  text: string,
): Promise<{ pages: JobPage[] } | { problem: string }> {
  const { addresses } = parseAddresses(text);
  if (addresses.length === 0) return { problem: 'Paste the address of a page first.' };
  const importers = await loadImporters();
  const pages: JobPage[] = [];
  for (const url of addresses) {
    const refusal = refusalFor(importers, url);
    if (refusal) return { problem: refusal };
    const reader = findReader(importers, url);
    if (reader && reader.kind !== 'page') {
      return {
        problem:
          'A game’s address, a wiki’s or guide’s contents or a list of games cannot be saved as a job as it is. Press Add, tick the pages or the games, and save them as a job there.',
      };
    }
    const importer = checkAddresses([url], importers)[0]?.importer;
    if (!importer) return { problem: `No importer of this app reads ${url}.` };
    pages.push({ url, title: titleFromAddress(url), importerId: importer.id });
  }
  return { pages };
}

/** The pages ticked in a list of pages, for a job. */
export function pagesOfChoice(): JobPage[] {
  const { phase } = useImport.getState();
  if (phase.kind !== 'choose') return [];
  return chosenToRead(phase.choice).map((page) => ({
    url: page.url,
    title: page.title,
    importerId: page.importerId,
    ...(page.game ? { game: page.game } : {}),
  }));
}

/**
 * Why a page cannot be read as a job, or null when it can: a site the
 * person chose to read only as they browse it, where this app never opens
 * a page by itself. A site that shows its pages only to a person is read
 * as a job in a window of this app: when a page waits for the person to
 * answer a check there, the job shows "Needs you" (see `importJobs.ts`).
 */
export async function needsPerson(
  importer: AtlasImporter,
  url: string,
  _reading: 'map' | 'game' = 'map',
): Promise<string | null> {
  const way = (await readingOf(importer, url))?.way;
  if (way === 'browse') {
    return 'You chose to read its site only as you browse it, so this app never opens its pages by itself.';
  }
  return null;
}

/** Whether a page is read in a window of this app, where the person may be asked to answer a check. */
export async function readsInAWindow(
  importer: AtlasImporter,
  url: string,
  reading: 'map' | 'game' = 'map',
): Promise<boolean> {
  const way = (await readingOf(importer, url))?.way;
  if (way === 'window') return true;
  if (way === 'fetch' || way === 'browse') return false;
  const fetch = reading === 'game' ? importer.games?.fetch : importer.fetch;
  return !fetch || readsInWindow(fetch, url);
}

/**
 * Reads the pages of a job as one go, without showing a game at the end.
 * With `job`, beside the session shown (see {@link JobSessionHooks}), from
 * Downloads: `follow` says how far the links of its pages are followed.
 */
export async function runJobPages(
  pages: readonly JobPage[],
  options: {
    job?: JobSessionHooks;
    follow?: FollowLinks;
    firstPauseMs?: number;
    /** Pages already in the maps folder are refreshed (Update), as the run says. */
    update?: boolean;
    /** Addresses left out before the run, for its counts. */
    leftOut?: number;
    /** The job's id, when Add shows its session (pages read now from Add). */
    shownJob?: string;
    /** The videos the pages show, as chosen in Add when the pages were read now. */
    pageVideos?: PageVideoChoice | null;
    /** For "Check for changes": the answers it got for the pages that changed, and what each page saved said. */
    prefetched?: ReadonlyMap<string, ShellFetchedPage>;
    onMark?: (url: string, mark: PageMark) => void;
  } = {},
): Promise<RunState | null> {
  const importers = await loadImporters();
  const checked = pages.map((page) => {
    const importer = importers.find((one) => one.id === page.importerId) ?? null;
    return {
      url: page.url,
      importer,
      problem: importer ? null : 'The importer that read this page is not in this app now.',
      listed: { title: page.title, ...(page.group ? { group: page.group } : {}) },
    };
  });
  const follow =
    options.follow && options.follow !== 'ticked'
      ? new Map(pages.map((page) => [page.importerId, options.follow!] as const))
      : undefined;
  const settings = {
    show: false,
    ...(follow ? { follow } : {}),
    ...(options.firstPauseMs ? { firstPauseMs: options.firstPauseMs } : {}),
    ...(options.update ? { update: true } : {}),
  };
  const leftOut = options.leftOut ?? 0;
  // A job's session runs beside others: it is not counted among what the steps of adding wait for.
  return options.job
    ? runPages(checked, leftOut, {
        ...settings,
        job: options.job,
        ...(options.shownJob ? { shownJob: options.shownJob } : {}),
        ...(options.pageVideos !== undefined ? { pageVideos: options.pageVideos } : {}),
        ...(options.prefetched ? { prefetched: options.prefetched } : {}),
        ...(options.onMark ? { onMark: options.onMark } : {}),
      })
    : startRun(checked, leftOut, settings);
}

// ---------------------------------------------------------------------------
// Updating games

/** The games in the maps folder that were added from web pages with an importer of this app. */
export async function updatableGames(packIds?: readonly string[]): Promise<UpdateGame[]> {
  const state = useAtlas.getState();
  const importers = await loadImporters();
  return (state.library?.packs ?? []).flatMap((pack): UpdateGame[] => {
    if (packIds && !packIds.includes(pack.id)) return [];
    const importer = importers.find((i) => i.id === pack.imported?.importerId);
    const recorded = (pack.pages ?? []).map((page) => ({
      url: page.url,
      mapId: page.mapId ?? null,
    }));
    if (!importer || recorded.length === 0) return [];
    // A game that comes with the app is refreshed only when its importer allows it.
    const bundled = pack.bundled || state.bundledCatalog.some((entry) => entry.id === pack.id);
    if (bundled && !importer.refreshesBundledGames) return [];
    const address =
      recorded.map((page) => gameAddressOf(importer, page.url)).find((a) => a !== null) ?? null;
    return [
      {
        packId: pack.id,
        title: pack.title,
        importerId: importer.id,
        importerTitle: importer.title,
        address,
        recorded,
      },
    ];
  });
}

/** "Update from the site…" for one game: reads its game page at once. */
export async function updateGame(packId: string): Promise<void> {
  showLibraryAdd();
  const games = await updatableGames([packId]);
  if (games.length === 0) {
    setPhase({
      kind: 'failed',
      message: 'This game was not added from web pages this app can read, so it cannot be updated.',
    });
    return;
  }
  // The address box shows the address read, as when it was typed: the steps say it was read.
  const address = games[0]?.address;
  if (address) setDraft(address);
  await startUpdate(games);
}

/** The wiki a game was read from, for the Library's wiki screen: its importer and the address of its contents. */
export interface WikiSource {
  importerId: string;
  importerTitle: string;
  /** The address of the wiki's contents; null when the importer gives none. */
  address: string | null;
  /** A page's pictures are downloaded with it. */
  pictures: boolean;
  /** Its pages are read in a window kept for a go (`fetch.inWindow`, or as the person chose), with that window's shorter pause. */
  inWindow: boolean;
  /** Where browsing it starts: its contents, else the last page read. */
  start: string;
  /** The site as its importer describes it, when it offers ways to read its sites (`siteInfo`). */
  site: SiteInfo | null;
}

/** The wiki a game was read from, when an importer that fetches its pages made it; null otherwise. */
export async function wikiSourceOf(packId: string): Promise<WikiSource | null> {
  const importers = await loadImporters().catch((): AtlasImporter[] => []);
  const [game] = await updatableGames([packId]);
  const importer = importers.find((i) => i.id === game?.importerId);
  if (!game || !importer?.fetch) return null;
  const at = game.address ?? game.recorded[0]?.url ?? '';
  const site = await readingOf(importer, at);
  return {
    importerId: game.importerId,
    importerTitle: game.importerTitle,
    address: importer.games ? game.address : null,
    pictures: importer.picturesWithPages === true,
    inWindow: site ? site.way === 'window' : readsInWindow(importer.fetch, at),
    start: game.address ?? game.recorded.at(-1)?.url ?? at,
    site: site?.info ?? null,
  };
}

/** The site a wiki in the Library was read from, as the app keeps its notes on it. */
export interface WikiSite {
  importerId: string;
  /** The site's key, as its importer gives it (`siteInfoOf`). */
  key: string;
  /** Where adding it again starts: its contents, else the last page read. */
  start: string;
  /** Another game in the Library was read from the same site, so what the app keeps of the site stays. */
  shared: boolean;
}

/**
 * The site of a wiki in the Library: a game of pages made by an importer
 * that fetches pages; null for anything else, maps included. Nothing is read
 * but the game's own files.
 */
export async function wikiSiteOf(packId: string): Promise<WikiSite | null> {
  const listed = useAtlas.getState().library?.packs.find((p) => p.id === packId);
  if (!listed?.imported) return null;
  const source = await wikiSourceOf(packId);
  const importer = (await loadImporters()).find((i) => i.id === source?.importerId);
  if (!source || !importer) return null;
  let details = useGameFacts.getState().byId[packId]?.details ?? null;
  if (!details && desktop) details = await desktop.packFiles.details(packId).catch(() => null);
  if (gameKind(listed, details) !== 'wiki') return null;
  const key = source.site?.key ?? siteInfoOf(importer, source.start).key;
  const others = (useAtlas.getState().library?.packs ?? []).filter((p) => p.id !== packId);
  return {
    importerId: importer.id,
    key,
    start: source.start,
    shared: siteInLibrary(importer, key, others),
  };
}

/** Whether an address is of the site `key` of an importer, each address asked once. */
function siteTest(importer: AtlasImporter, key: string): (address: string) => boolean {
  const known = new Map<string, boolean>();
  return (address) => {
    let of = known.get(address);
    if (of === undefined) {
      of = siteInfoOf(importer, address).key === key;
      known.set(address, of);
    }
    return of;
  };
}

/**
 * Forgets what this app keeps of one site read with an importer: its wiki
 * notes (see `withoutSite` in `wikiNotes.ts`: its list of pages, the pages
 * that could not be read, left out, their links and other names, the way
 * chosen and the licence confirmed) and its pages kept for later. Nothing
 * of the importer's other sites changes, and nothing is read.
 */
export async function forgetSite(importer: AtlasImporter, key: string): Promise<void> {
  const ofSite = siteTest(importer, key);
  await forgetSiteNotes(importer.id, key, ofSite);
  const games = await readQueue(importer.id);
  const kept = games.flatMap((game): QueuedGame[] =>
    ofSite(game.key) ? [] : [{ ...game, pages: game.pages.filter((page) => !ofSite(page.url)) }],
  );
  const pages = (list: readonly QueuedGame[]) =>
    list.reduce((sum, game) => sum + game.pages.length, 0);
  if (kept.length !== games.length || pages(kept) !== pages(games)) {
    await writeQueue(importer.id, kept);
  }
}

/** {@link forgetSite} for an importer of this app, by its id. */
export async function forgetWikiSite(importerId: string, key: string): Promise<void> {
  const importer = (await loadImporters()).find((i) => i.id === importerId);
  if (!importer) throw new Error('The importer of this wiki is not in this app any more.');
  await forgetSite(importer, key);
}

/** What this app keeps of a site, for the person: its notes, pages kept for later, and whether a game of it is in the Library. */
export interface SiteMemory {
  key: string;
  held: SiteNotesHeld;
  /** Pages kept for later. */
  queued: number;
  inLibrary: boolean;
}

/** What this app keeps of the site of `url`, read with an importer of this app; null when it reads no such site. */
export async function siteMemory(importerId: string, url: string): Promise<SiteMemory | null> {
  const importer = (await loadImporters()).find((i) => i.id === importerId);
  if (!importer) return null;
  const key = siteInfoOf(importer, url).key;
  const ofSite = siteTest(importer, key);
  const notes = await loadWikiNotes(importerId).catch(() => NO_WIKI_NOTES);
  const queued = (await readQueue(importerId))
    .filter((game) => ofSite(game.key) || game.pages.some((page) => ofSite(page.url)))
    .reduce(
      (sum, game) =>
        sum +
        (ofSite(game.key) ? game.pages.length : game.pages.filter((p) => ofSite(p.url)).length),
      0,
    );
  return {
    key,
    held: siteNotesHeld(notes, key, ofSite),
    queued,
    inLibrary: siteInLibrary(importer, key, useAtlas.getState().library?.packs ?? []),
  };
}

/**
 * "Read the contents again": reads the wiki's contents page, one page, and
 * keeps what it lists (see `wikiNotes.ts`); nothing else is read. Returns
 * why it could not be read, or null.
 */
export async function readWikiContents(source: WikiSource): Promise<string | null> {
  if (!source.address) return 'This wiki’s importer gives no contents page.';
  const importer = (await loadImporters()).find((i) => i.id === source.importerId);
  if (!importer?.games) return 'The importer of this wiki is not in this app any more.';
  const read = await readListings([{ url: source.address, importer, reading: 'game' }], 'update');
  if (!read) return null;
  const result = read.results[0];
  if (result?.ok && 'pages' in result) {
    setPhase({ kind: 'idle' });
    return null;
  }
  return listingFailure(read.run, result);
}

// ---------------------------------------------------------------------------
// "Check for changes" on an import (see `importChanges.ts`)

/** How asking for one address for "Check for changes" ended. */
export type ChangesAnswer =
  /** An answer: a success, a 304, or an error code its rule skips (`skipped` says so). */
  | { kind: 'answer'; answer: ShellFetchedPage; skipped: string | null }
  /** It could not be asked, or had no answer: the page is not checked (`message` says why). */
  | { kind: 'failed'; message: string }
  /** An answer stopped the session, as it would stop any session (a refusal, a person check). */
  | { kind: 'stopped'; message: string }
  /** The job was removed, or paused, meanwhile. */
  | { kind: 'cancelled' };

/** Asking the site of one game for its changes, in a session of a job's own. */
export interface ChangesAsker {
  /**
   * Asks for `address` as the app asks for every page ({@link askAsApp}:
   * the site's rules file, `robots.txt`, the pause, which a 304 counts for
   * too, the app's own name, the rules of its answers), saying what it has
   * of the page already (`conditions`), when given.
   */
  ask(address: string, conditions?: FetchConditions): Promise<ChangesAnswer>;
  /** Ends its session: what it waits for ends at once. */
  end(): void;
}

/**
 * The session in which "Check for changes" asks the site of a game whose
 * pages `importer` reads, for a job (`job` hears its answers); `stopped`
 * says when its job was paused.
 */
export function changesAsker(
  importer: AtlasImporter,
  pageUrl: string,
  job: JobSessionHooks,
  stopped: () => boolean,
): ChangesAsker {
  const shell = desktop;
  const id = -++lastJobSession;
  jobSessions.set(id, job);
  const pauseMs = sitePauseMs(importer, pageUrl);
  return {
    async ask(address, conditions) {
      if (!shell) return { kind: 'failed', message: 'This app cannot read pages here.' };
      if (!live(id) || stopped()) return { kind: 'cancelled' };
      const limits = limitsOf(importer, address);
      try {
        const asked = await askAsApp(
          shell,
          address,
          id,
          limits,
          { ask: (at) => shell.tiles.fetchPage(at, conditions), pauseMs },
          undefined,
          { importerId: importer.id, page: true },
        );
        switch (asked.kind) {
          case 'answer':
            return asked;
          case 'cancelled':
            return { kind: 'cancelled' };
          case 'kept-off':
            return { kind: 'failed', message: keptOffMessage(address) };
          case 'robots':
            return { kind: 'failed', message: robotsStopMessage(address, limits, false) };
          case 'failed':
            return { kind: 'failed', message: asked.message };
          case 'refused':
            report({ importerId: importer.id, outcome: 'failed', message: asked.refusal });
            return { kind: 'stopped', message: asked.refusal };
        }
      } catch (error) {
        if (!live(id)) return { kind: 'cancelled' };
        return { kind: 'failed', message: `It could not be asked: ${errorText(error)}` };
      }
    },
    end() {
      jobSessions.delete(id);
      rateStopped.delete(id);
      sharedAnswers.forget(id);
    },
  };
}

/** How the pages of a site are read, for "Check for changes": the way, those offered, and its rules file's choice. */
export async function changesWayOf(
  importer: AtlasImporter,
  url: string,
): Promise<{ way: ReadingWay; ways: readonly ReadingWay[]; conditional: boolean }> {
  const site = await readingOf(importer, url);
  const info = site?.info ?? siteInfoOf(importer, url);
  const way: ReadingWay = site?.way ?? (fetcherFor(importer, 'map', url) ? 'fetch' : 'window');
  return {
    way,
    ways: site?.info.ways ?? (importer.fetch ? ['fetch'] : []),
    conditional: info.conditionalRequests !== false,
  };
}

/**
 * Reads a wiki's contents again for "Check for changes", in a session of
 * its job (`job`), as "Read the contents again" reads it: the pages it
 * lists, kept with the wiki's notes; or why it could not be read.
 */
export async function readContentsForChanges(
  importerId: string,
  address: string,
  job: JobSessionHooks,
): Promise<{ pages: ListedPage[] } | { problem: string; stopped?: boolean }> {
  const importer = (await loadImporters()).find((one) => one.id === importerId);
  if (!importer?.games) return { problem: 'The importer of this wiki gives no contents page.' };
  const read = await readListings(
    [{ url: address, importer, reading: 'game' }],
    'update',
    undefined,
    job,
  );
  if (!read) return { problem: 'The contents were not read.', stopped: true };
  const result = read.results[0];
  if (result?.ok && 'pages' in result) return { pages: result.pages };
  const state = read.run.pages[0]?.state;
  return {
    problem: result && !result.ok ? result.message : 'The contents gave no list of pages.',
    ...(state?.kind === 'failed' && state.cause === 'refused' ? { stopped: true } : {}),
  };
}

/**
 * "Read n pages" on the wiki screen: the pages go to the front of the
 * wiki's pages kept to read, and a go reads them now, one at a time with
 * the pause, as "Read them" does, following their links as far as
 * `follow` says. Pages left out are not read.
 */
export async function readWikiPages(
  source: WikiSource,
  game: string,
  pages: readonly QueuedPage[],
  follow: FollowLinks,
): Promise<void> {
  const key = source.address ?? pages[0]?.url;
  const importer = (await loadImporters()).find((i) => i.id === source.importerId);
  if (!key || !importer) return;
  const leftOut = await leftOutKeys(importer.id).catch(() => new Set<string>());
  const reading = pages.filter((page) => !leftOut.has(pageKey(page.url)));
  if (reading.length === 0) return;
  // Pages kept for later that are read now are off that list.
  const games = await readQueue(importer.id);
  const kept = games.find((g) => g.key === key);
  if (kept) {
    const now = new Set(reading.map((page) => pageKey(page.url)));
    await writeQueue(importer.id, [
      ...games.filter((g) => g.key !== key),
      { ...kept, pages: kept.pages.filter((page) => !now.has(pageKey(page.url))) },
    ]);
  }
  // Every page in one go: a go of these pages has no limit.
  await readChosen(importer, key, game, reading, follow);
}

/** "Update all…": lists the games to update, all ticked, before anything opens. */
export async function updateAll(): Promise<void> {
  showLibraryAdd();
  const games = await updatableGames();
  setPhase({ kind: 'update-games', games, ticked: games.map((game) => game.packId) });
}

export function toggleUpdateGame(packId: string): void {
  const { phase } = useImport.getState();
  if (phase.kind !== 'update-games') return;
  setPhase({
    ...phase,
    ticked: phase.ticked.includes(packId)
      ? phase.ticked.filter((id) => id !== packId)
      : [...phase.ticked, packId],
  });
}

/** "Tick all" and "Tick none" among the games to update. */
export function tickUpdateGames(packIds: readonly string[], on: boolean): void {
  const { phase } = useImport.getState();
  if (phase.kind !== 'update-games') return;
  const named = new Set(packIds);
  setPhase({
    ...phase,
    ticked: on
      ? [
          ...phase.ticked,
          ...phase.games
            .map((game) => game.packId)
            .filter((id) => named.has(id) && !phase.ticked.includes(id)),
        ]
      : phase.ticked.filter((id) => !named.has(id)),
  });
}

/** After "Update all…": reads the game pages of the ticked games. */
export async function confirmUpdateGames(): Promise<void> {
  const { phase } = useImport.getState();
  if (phase.kind !== 'update-games') return;
  const games = phase.games.filter((game) => phase.ticked.includes(game.packId));
  if (games.length > 0) await startUpdate(games);
}

/**
 * Reads the game page of each game that has one, one at a time, then lists
 * each game's pages: from its game page (new maps marked as new), or the
 * pages it was made from when there is no game page or it could not be read.
 */
async function startUpdate(games: readonly UpdateGame[]): Promise<void> {
  const importers = await loadImporters();
  const withAddress = games.filter((game) => game.address !== null);
  report({
    importerId: null,
    outcome: 'update-started',
    games: games.length,
    pages: withAddress.map((game) => game.address!),
  });
  // A wiki read only as the person browses it is never read by an update.
  const browsed = new Set<string>();
  for (const game of games) {
    const importer = importers.find((i) => i.id === game.importerId);
    const at = game.address ?? game.recorded[0]?.url;
    if (importer && at && (await readingOf(importer, at))?.way === 'browse') {
      browsed.add(game.packId);
    }
  }
  const items = withAddress.flatMap((game): ListingItem[] => {
    const importer = importers.find((i) => i.id === game.importerId);
    return importer && !browsed.has(game.packId)
      ? [{ url: game.address!, importer, reading: 'game' }]
      : [];
  });
  const read = items.length > 0 ? await readListings(items, 'update') : { run: null, results: [] };
  if (!read) return;
  const choice = games.flatMap((game): ChoiceGame[] => {
    const importer = importers.find((i) => i.id === game.importerId);
    if (!importer) return [];
    const index = items.findIndex((item) => item.url === game.address);
    const result = index >= 0 ? read.results[index] : undefined;
    const base = {
      key: game.packId,
      title: game.title,
      importer,
      packId: game.packId,
      recorded: game.recorded,
    };
    if (result?.ok && 'pages' in result) return [choiceGame({ ...base, listed: result.pages })];
    if (browsed.has(game.packId)) {
      return [choiceGame({ ...base, listed: null, tick: false, note: BROWSE_ONLY })];
    }
    if (index < 0) {
      return [
        choiceGame({
          ...base,
          listed: null,
          note: 'The importer gives no game page for it, so the pages it was made from are listed.',
        }),
      ];
    }
    const reached = read.run?.pages[index]?.state.kind === 'failed';
    return [
      choiceGame({
        ...base,
        listed: null,
        tick: false,
        note: reached
          ? `Its game page could not be read (${result && !result.ok ? result.message : 'no list'}), so the pages it was made from are listed, unticked.`
          : 'Its game page was not read, because this app stopped early, so the pages it was made from are listed, unticked.',
      }),
    ];
  });
  const kept = await Promise.all(choice.map(withoutLeftOut));
  setPhase({
    kind: 'choose',
    choice: newChoice('update', kept, read.run ? openedIn(read.run) : 0),
  });
}

/** A game's pages to choose from, with the pages the person left out unticked (see `wikiNotes.ts`). */
async function withoutLeftOut(game: ChoiceGame): Promise<ChoiceGame> {
  const leftOut = await leftOutKeys(game.importerId).catch(() => new Set<string>());
  if (leftOut.size === 0) return game;
  return {
    ...game,
    pages: game.pages.map((page) =>
      leftOut.has(pageKey(page.url)) ? { ...page, checked: false } : page,
    ),
  };
}

// ---------------------------------------------------------------------------
// The choice

export function toggleChoice(gameKey: string, url: string): void {
  const { phase } = useImport.getState();
  if (phase.kind === 'choose')
    setPhase({ kind: 'choose', choice: togglePage(phase.choice, gameKey, url) });
}

/** "Tick all" and "Tick none" among the pages to choose: the pages named by `choicePageKey`. */
export function tickChoicePages(keys: readonly string[], on: boolean): void {
  const { phase } = useImport.getState();
  if (phase.kind === 'choose')
    setPhase({ kind: 'choose', choice: tickPages(phase.choice, keys, on) });
}

/** Ticks every page under one heading, or unticks them all. */
export function toggleChoiceGroup(gameKey: string, group: string | null): void {
  const { phase } = useImport.getState();
  if (phase.kind === 'choose')
    setPhase({ kind: 'choose', choice: toggleGroup(phase.choice, gameKey, group) });
}

/** Ticks a page and every page after it ("From here on"). */
export function tickChoiceFrom(gameKey: string, url: string): void {
  const { phase } = useImport.getState();
  if (phase.kind === 'choose')
    setPhase({ kind: 'choose', choice: tickFrom(phase.choice, gameKey, url) });
}

/** "Add N maps" / "Update N maps": the ticked pages, as a run. */
export async function confirmChoice(): Promise<void> {
  const { phase } = useImport.getState();
  if (phase.kind !== 'choose' || overCap(phase.choice)) return;
  const importers = await loadImporters();
  const { now, later } = splitChosen(phase.choice);
  if (now.length === 0) return;
  // Pages that do not fit in this go are kept, to continue with later.
  for (const page of later) await queuePages(page.importerId, page.gameKey, page.game, [page]);
  // How far the links of a wiki's pages are followed, as last chosen for its importer.
  const follow = new Map<string, FollowLinks>();
  for (const page of now) {
    if (page.queues && !follow.has(page.importerId)) {
      follow.set(page.importerId, await followOf(page.importerId));
    }
  }
  await readNow(
    now.map((page) => ({
      url: page.url,
      importer: importers.find((i) => i.id === page.importerId) ?? null,
      problem: null,
      listed: {
        title: page.title,
        ...(page.group ? { group: page.group } : {}),
        game: page.game,
      },
    })),
    0,
    { update: phase.choice.mode === 'update', follow },
    (final) => requeueUnread(now, final),
  );
}

// ---------------------------------------------------------------------------
// Pages kept for later (importers that read pages by fetching them)

/** A page kept to read in a later go. */
export interface QueuedPage {
  url: string;
  title: string;
  group?: string;
}

/** The pages of one game kept for later. */
export interface QueuedGame {
  /** The game's key: the address of its list of pages. */
  key: string;
  game: string;
  importerId: string;
  pages: QueuedPage[];
}

async function readQueue(importerId: string): Promise<QueuedGame[]> {
  try {
    const stored = await progressStore().getSetting(SETTINGS.pageQueue(importerId));
    if (!Array.isArray(stored)) return [];
    return stored.filter(
      (game): game is QueuedGame =>
        typeof game === 'object' &&
        game !== null &&
        typeof (game as QueuedGame).key === 'string' &&
        typeof (game as QueuedGame).game === 'string' &&
        Array.isArray((game as QueuedGame).pages),
    );
  } catch {
    return [];
  }
}

async function writeQueue(importerId: string, games: QueuedGame[]): Promise<void> {
  await progressStore()
    .putSetting(
      SETTINGS.pageQueue(importerId),
      games.filter((game) => game.pages.length > 0),
    )
    .catch(() => undefined);
  useImport.setState({ queueVersion: useImport.getState().queueVersion + 1 });
}

/** Adds pages to a game's queue, at its end (or its start), each once. */
async function queuePages(
  importerId: string,
  key: string,
  game: string,
  pages: readonly (QueuedPage & { group?: string })[],
  first = false,
): Promise<void> {
  const games = await readQueue(importerId);
  const known = games.find((g) => g.key === key);
  const kept = known?.pages ?? [];
  const adding = pages
    .filter((page) => !kept.some((k) => pageKey(k.url) === pageKey(page.url)))
    .map((page) => ({
      url: page.url,
      title: page.title,
      ...(page.group ? { group: page.group } : {}),
    }));
  const next: QueuedGame = {
    key,
    game,
    importerId,
    pages: first ? [...adding, ...kept] : [...kept, ...adding],
  };
  await writeQueue(importerId, [...games.filter((g) => g.key !== key), next]);
}

/** Pages of a go that were not read (the go stopped first) go back to the front of their queue. */
async function requeueUnread(pages: readonly ChosenPage[], final: RunState | null): Promise<void> {
  if (!final) return;
  const unread = pages.filter((page, i) => {
    const state = final.pages[i]?.state;
    return (
      page.queues &&
      (state?.kind === 'not-started' || (state?.kind === 'failed' && state.cause === 'refused'))
    );
  });
  for (const page of unread) {
    await queuePages(page.importerId, page.gameKey, page.game, [page], true);
  }
}

/** Every game with pages kept for later, of the importers of this app. */
export async function queuedGames(): Promise<QueuedGame[]> {
  const importers = await loadImporters().catch((): AtlasImporter[] => []);
  const games: QueuedGame[] = [];
  for (const importer of importers.filter((i) => i.fetch)) {
    games.push(...(await readQueue(importer.id)));
  }
  return games;
}

/** Reads the pages kept for a game, all in one go: a go of them has no limit. */
export async function continueQueue(importerId: string, key: string): Promise<void> {
  const importers = await loadImporters();
  const importer = importers.find((i) => i.id === importerId);
  const games = await readQueue(importerId);
  const game = games.find((g) => g.key === key);
  if (!importer || !game || game.pages.length === 0) return;
  // Pages the person left out since they were kept are not read.
  const leftOut = await leftOutKeys(importerId).catch(() => new Set<string>());
  const pages = game.pages.filter((page) => !leftOut.has(pageKey(page.url)));
  const now = pages;
  await writeQueue(importerId, [...games.filter((g) => g.key !== key), { ...game, pages: [] }]);
  if (now.length === 0) return;
  await readChosen(importer, key, game.game, now, await followOf(importerId));
}

/**
 * How far a go follows links for an importer's wikis, as the person last
 * chose, else as the default settings of adding say.
 */
async function followOf(importerId: string): Promise<FollowLinks> {
  const chosen = (await loadWikiNotes(importerId).catch(() => NO_WIKI_NOTES)).follow;
  return followFor(chosen, usedAdding().follow);
}

/** Reads pages of a game that keeps pages for later, as one go; those it did not read are kept. */
async function readChosen(
  importer: AtlasImporter,
  key: string,
  game: string,
  pages: readonly QueuedPage[],
  follow: FollowLinks,
): Promise<void> {
  const chosen: ChosenPage[] = pages.map((page) => ({
    url: page.url,
    importerId: importer.id,
    game,
    gameKey: key,
    title: page.title,
    ...(page.group ? { group: page.group } : {}),
    queues: true,
  }));
  await readNow(
    chosen.map((page) => ({
      url: page.url,
      importer,
      problem: null,
      listed: {
        title: page.title,
        ...(page.group ? { group: page.group } : {}),
        game: page.game,
      },
    })),
    0,
    { follow: new Map([[importer.id, follow]]) },
    (final) => requeueUnread(chosen, final),
  );
}

/**
 * Forgets the pages kept for a wiki that has no game in the Library (its
 * sessions kept no page, or it was deleted): its pages kept for later, and
 * everything else this app keeps of its site ({@link forgetSite}), as
 * deleting the wiki does. A wiki in the Library keeps what it has.
 */
export async function forgetQueuedWiki(importerId: string, key: string): Promise<void> {
  const importer = (await loadImporters()).find((i) => i.id === importerId);
  await forgetQueue(importerId, key);
  if (!importer) return;
  const site = siteInfoOf(importer, key).key;
  if (siteInLibrary(importer, site, useAtlas.getState().library?.packs ?? [])) return;
  await forgetSite(importer, site);
}

/** Forgets the pages kept for a game. */
export async function forgetQueue(importerId: string, key: string): Promise<void> {
  const games = await readQueue(importerId);
  await writeQueue(
    importerId,
    games.filter((g) => g.key !== key),
  );
}
