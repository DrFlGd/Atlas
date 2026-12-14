import { lazy, Suspense, useEffect, useState } from 'react';
import { touchUiOffered } from './features';
import { loadPadSettings } from './input/padState';
import { loadSceneSettings } from './state/scene3d';
import { useShortcuts } from './keyboard';
import { boot, moveMap } from './state/actions';
import { loadGameGroups } from './state/gameGroups';
import { loadGuideLinks, lookForGuideGames } from './state/guideLinks';
import { followBackground } from './state/background';
import { followCloseAsk } from './state/closeAsk';
import { followArrivals } from './state/packArrivals';
import { followKeptPacks } from './state/keptPacks';
import { startUpdateCheck } from './state/updates';
import { loadOwnNotes } from './state/ownNotes';
// Each game's progress kept as a file in the maps folder, where the shell offers it.
import './state/progressFile';
import { loadOwnRoutes } from './state/ownRoutes';
import { loadOwnPages } from './state/ownPages';
import { loadOwnLists } from './state/ownLists';
import { sweepOwnPicturesOnOpen } from './state/ownPictures';
import { initSaves } from './state/saves';
import { useAtlas, type AtlasState } from './state/store';
import { inputFor } from './touch/controls';
import { followControls, screenFacts, startControls } from './touch/followControls';
import { coarsePointer, requestedUi, sessionStore, shownUi } from './touch/uiMode';
import { formatViewHash, parseViewHash } from './viewHash';
import { followCompanion, isCompanion, loadCompanion, useCompanion } from './state/companion';
import { startWindowSync } from './state/windowSync';
import { reloadShownGame, switchGame, switchProfile } from './state/actions';
import { savePending } from './state/services';
import { CompanionBar, ClickThroughNote } from './touch/Companion';
import { SectionBoundary } from './components/SectionBoundary';

/** This window is the small window that stays on top (see `state/companion.ts`). */
const COMPANION = isCompanion();

/** Reads one of the person's own things of the game shown again, saved by another window of the app. */
function reloadPart(part: string): void {
  const game = useAtlas.getState().game;
  if (!game || savePending(part)) return;
  switch (part) {
    case 'ownLists':
      void loadOwnLists(game, true);
      return;
    case 'ownPages':
      void loadOwnPages(game, true);
      return;
    case 'ownNotes':
      void loadOwnNotes(game, true);
      return;
    case 'ownRoutes':
      void loadOwnRoutes(game, true);
      return;
    case 'guideLinks':
      void loadGuideLinks(game, true);
      return;
    case 'ownLocations':
      void reloadShownGame(game.entry.id);
      return;
  }
}

// The layout (src/touch/), loaded once the first pack is: the page that says
// "Loading…" stays small.
const TouchShell = lazy(() =>
  import('./touch/TouchShell').then((module) => ({ default: module.TouchShell })),
);

/**
 * Loads the configuration and the first pack, then shows the layout (a
 * rail, a panel and the map), made for fingers or for a mouse (see
 * `touch/uiMode.ts`).
 */
export function App() {
  const status = useAtlas((s) => s.status);
  const game = useAtlas((s) => s.game);
  const [coarse] = useState(coarsePointer);
  const input = useAtlas((s) => shownOf(s).input);
  // The version for fingers on a computer (a Steam Deck, a computer with a
  // touch screen), not on a phone or a tablet, nor as the address asked.
  const handheld = useAtlas(
    (s) => input === 'touch' && !coarse && !touchUiOffered(s) && s.uiRequest !== 'touch',
  );
  // What the standard layout is made for, by the setting "Controls": the
  // start decided again once the shell says which system it runs on.
  const platform = useAtlas((s) => s.app?.platform ?? null);
  useEffect(() => {
    startControls(screenFacts(platform));
  }, [platform]);

  useEffect(() => {
    useAtlas.setState({ uiRequest: requestedUi(window.location.search, sessionStore()) });
    const stopControls = followControls();
    // The other version of the layout makes a new map: it opens where the old one was.
    const stopKeepingView = useAtlas.subscribe((state, previous) => {
      const view = previous.view;
      if (view && shownOf(state).input !== shownOf(previous).input) {
        moveMap(view.center.x, view.center.y, { zoom: view.zoom, animate: false });
      }
    });
    // The other windows of the app show what this one changes, and this one what they change.
    const stopSync = startWindowSync(COMPANION ? 'companion' : 'main', {
      reload: reloadPart,
      showGame: (packId) => void switchGame(packId),
      showProfile: (profileId) => void switchProfile(profileId),
    });
    // "Keep on top": how the small window is.
    void loadCompanion();
    const stopCompanion = followCompanion();
    // The small window on top only shows: what the app's window looks after is left to it.
    const nothing = () => undefined;
    const stopSaves = COMPANION ? nothing : initSaves();
    // Before the start, so a pack file opened meanwhile is not missed.
    const stopArrivals = COMPANION ? nothing : followArrivals();
    // A game another program asks for, and the settings changed from the tray.
    const stopBackground = COMPANION ? nothing : followBackground();
    // The notice of a run of the kept packs that failed comes wherever the person is.
    const stopKeptPacks = COMPANION ? nothing : followKeptPacks();
    // Closing the window while jobs of Downloads run asks first.
    const stopCloseAsk = COMPANION ? nothing : followCloseAsk();
    // A quiet look for a new version of Atlas, a few seconds after the start.
    const stopUpdates = COMPANION ? nothing : startUpdateCheck();
    void boot(parseViewHash(window.location.hash));
    return () => {
      stopSync();
      stopCompanion();
      stopUpdates();
      stopControls();
      stopKeepingView();
      stopSaves();
      stopArrivals();
      stopBackground();
      stopKeptPacks();
      stopCloseAsk();
    };
  }, []);

  // The person's own lists of the game, read when the game opens.
  useEffect(() => {
    if (!game) return;
    const gameId = game.pack.manifest.gameId;
    void loadOwnLists(game).then(() => {
      sweepOwnPicturesOnOpen(gameId);
    });
  }, [game]);
  // Their links between guide pages and the map, and other games with pages to read with it.
  useEffect(() => {
    if (!game) return;
    void loadGuideLinks(game);
    void lookForGuideGames(game);
  }, [game]);
  // Their own guide pages and changes to the pack's pages.
  useEffect(() => {
    if (!game) return;
    void loadOwnPages(game);
  }, [game]);
  // Their own notes on the game's locations.
  useEffect(() => {
    if (!game) return;
    void loadOwnNotes(game);
  }, [game]);
  // Their own routes of the game.
  useEffect(() => {
    if (!game) return;
    void loadOwnRoutes(game);
  }, [game]);
  // The games they show under one title, once the app knows where they are kept.
  const booted = game !== null;
  useEffect(() => {
    if (booted) void loadGameGroups();
  }, [booted]);
  // The settings of a controller, once the store with the settings is open.
  const configured = useAtlas((s) => s.config !== null);
  useEffect(() => {
    if (configured) {
      void loadPadSettings();
      void loadSceneSettings();
      // The videos of pages left downloading when the app closed go on.
      if (__ATLAS_DOWNLOADS__ && !COMPANION) {
        void import('./state/importing').then((importing) => {
          importing.startPageVideos();
        });
      }
    }
  }, [configured]);

  useViewHashSync();
  useShortcuts();
  useEffect(() => {
    document.documentElement.dataset.ui = 'touch';
    if (COMPANION) document.documentElement.dataset.companion = '';
  }, []);
  // The small window, as see-through as the person chose.
  const opacity = useCompanion((s) => s.opacity);
  useEffect(() => {
    if (COMPANION)
      document.documentElement.style.setProperty('--companion-opacity', String(opacity));
  }, [opacity]);

  if (status.kind === 'error') {
    return (
      <main className="status status-error" role="alert">
        <h1>Could not load the map</h1>
        <pre>{status.message}</pre>
      </main>
    );
  }
  if (!game) {
    return (
      <main className="status" aria-busy="true">
        Loading…
      </main>
    );
  }
  return (
    <Suspense
      fallback={
        <main className="status" aria-busy="true">
          Loading…
        </main>
      }
    >
      {COMPANION ? (
        <SectionBoundary part="Keep on top">
          <CompanionBar />
        </SectionBoundary>
      ) : null}
      <TouchShell key={input} input={input} handheld={handheld} />
      {COMPANION ? null : <ClickThroughNote />}
    </Suspense>
  );
}

/** What the app shows (see `touch/uiMode.ts`). */
function shownOf(s: AtlasState) {
  return shownUi({
    android: touchUiOffered(s),
    requested: s.uiRequest,
    input: inputFor(s.controls, s.autoInput.input),
  });
}

/** Mirrors the map view into the URL fragment without adding history entries. */
function useViewHashSync() {
  const view = useAtlas((s) => s.view);
  useEffect(() => {
    if (!view) return;
    const timer = window.setTimeout(() => {
      const hash = formatViewHash({ ...view.center, zoom: view.zoom });
      if (hash !== window.location.hash) {
        window.history.replaceState(
          null,
          '',
          `${window.location.pathname}${window.location.search}${hash}`,
        );
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
    };
  }, [view]);
}
