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
    const stopSaves = initSaves();
    // Before the start, so a pack file opened meanwhile is not missed.
    const stopArrivals = followArrivals();
    // A game another program asks for, and the settings changed from the tray.
    const stopBackground = followBackground();
    // The notice of a run of the kept packs that failed comes wherever the person is.
    const stopKeptPacks = followKeptPacks();
    // Closing the window while jobs of Downloads run asks first.
    const stopCloseAsk = followCloseAsk();
    // A quiet look for a new version of Atlas, a few seconds after the start.
    const stopUpdates = startUpdateCheck();
    void boot(parseViewHash(window.location.hash));
    return () => {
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
      if (__ATLAS_DOWNLOADS__) {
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
  }, []);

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
      <TouchShell key={input} input={input} handheld={handheld} />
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
