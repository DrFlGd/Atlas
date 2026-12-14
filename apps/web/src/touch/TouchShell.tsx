import { percent } from '@atlas/core';
import { lazy, Suspense, useEffect, useState } from 'react';
import { keepScreenOn } from '../androidBars';
import { ActivityLogDialog } from '../components/ActivityLogDialog';
import { PictureViewer } from '../components/PictureViewer';
import { GuidebookLayer } from '../guidebook/Guidebooks';
import { UiIcon, type UiIconName } from '../components/icons';
import { MapPageStatus } from '../components/MapPageStatus';
import { PackArrivalNote } from '../components/PackArrivalNote';
import { UpdateNotice } from '../components/UpdateNotice';
import { type TouchMapOptions } from '../components/MapPane';
import { MapStage } from '../components/MapStage';
import { ProfileDialog } from '../components/ProfileDialog';
import { downloadsOffered, keyboardHintsOffered } from '../features';
import { noteInterrupted } from '../state/importJobs';
import { leaveMap, setPadHost } from '../controller';
import { HintBar } from '../input/HintBar';
import { setShortcutOverrides } from '../keyboard';
import { jumpToNearestUnfound, setProfileDialogOpen, showMap } from '../state/actions';
import { loadBuildPrefs } from '../state/buildPlanner';
import { setGuideReader } from '../state/checklists';
import { guidesOf, hasListsSection, hasMap, useGuidesSection } from '../state/guides';
import { useVideosSection } from '../state/videoBrowser';
import { numberFormat, useSummary } from '../state/derived';
import {
  presentMembers,
  showSource,
  useSourceFacts,
  useSourceNames,
  useTitleOf,
} from '../state/gameGroups';
import { provideEntryActions, startEntry } from '../state/mapEntries';
import { useOwnLists } from '../state/ownLists';
import { packAsRead, useOwnLocations } from '../state/ownLocations';
import { shownName, useMapNamesOf, type RenameTarget } from '../state/mapNames';
import { RenameMapButton } from '../components/RenameMap';
import {
  libraryOffered,
  setLibraryHost,
  useLibrary,
  workspacesOffered,
} from '../state/libraryView';
import { ImportRailButtons, ImportWorkspace } from '../importer/ImportWorkspace';
import { WorkspaceBar } from '../importer/WorkspaceBar';
import { isCompanion } from '../state/companion';
import { LibraryScreen } from '../library/LibraryScreen';
import { CloseAskDialog, ExitButton } from '../library/ExitAtlas';
import { SettingsScreen } from '../library/SettingsScreen';
import { pickFloor, useScene3d, useSceneShown } from '../state/scene3d';
import { useAtlas } from '../state/store';
import { handleBack, mapMoved, revealSelection, revealWhenSettled } from './back';
import type { Section } from './backStack';
import { FiltersSheet, FiltersPanel, ChipRow } from './FiltersView';
import { GameHome } from './GameHome';
import { GameChip, GameSwitcher } from './GameSwitcher';
import { GuideSwitcher } from './GuideSwitcher';
import { useFollowRecentGames } from './gameSwitching';
import { GamesScreen } from './GamesScreen';
import { GuidesScreen } from './GuidesScreen';
import { VideosScreen } from './VideosScreen';
import { withKey } from './keys';
import { KeysDialog } from './KeysDialog';
import { TOUCH_PAD_HOST } from './padHost';
import { EditorMapHint, EditorOutline, EditorSide, PreviewBar } from './editor/ListEditor';
import { setPreview, stopEditing, useEditor } from './editor/editorState';
import { arrangementFor, editorFits, panelWidthFor, type Arrangement } from './layout';
import {
  EditLocationsButton,
  LocationEditorOutline,
  LocationEditorSide,
  LocationMapHint,
} from './locations/LocationEditor';
import {
  startLocationEditing,
  stopLocationEditing,
  useLocationEditor,
} from './locations/locationEditorState';
import { loadGuidesBar } from './guidesBar';
import { loadReadingComfort } from './readingComfort';
import { ListOnlyChip } from './ListMapChips';
import { NextUpCard } from './ListNextUp';
import { ListsScreen } from './ListsScreen';
import {
  followOpenList,
  loadListPrefs,
  orderKeyDone,
  orderKeyNext,
  showPlacesOnMap,
  useLists,
} from './listViews';
import { PlaceSheet } from './PlaceSheet';
import { RouteBar } from './routes/RouteScreen';
import { ProgressScreen } from './ProgressScreen';
import { openPlace, resetReader } from './reader';
import { SearchField, SearchScreen, SearchResults } from './SearchView';
import {
  focusSearchField,
  loadKeepScreenOn,
  loadRecent,
  markFromHold,
  markFromMenu,
  openSearch,
  setFiltersOpen,
  setKeysOpen,
  setMapsMenuOpen,
  homeSection,
  setPlaceExpanded,
  showSection,
  toggleLists,
  useKeyHints,
  useTouch,
} from './state';
import { KeysButton, SaveButton } from './DesktopTools';
import { CompanionButton } from './Companion';
import { TouchToast } from './TouchToast';
import { SectionBoundary, type SectionPart } from '../components/SectionBoundary';
import { nameScreensBy } from '../state/appErrors';
import { KeyHint, ProgressRing } from './widgets';
import '../styles/touch.css';
import '../styles/handheld.css';

const PackFileDialog = lazy(() =>
  import('../components/PackFileDialog').then((module) => ({ default: module.PackFileDialog })),
);

// Opened rarely, so loaded when first opened.
const SaveDialog = lazy(() =>
  import('../components/SaveDialog').then((module) => ({ default: module.SaveDialog })),
);

declare global {
  interface Window {
    /**
     * Asked by the Android app's activity when Back is pressed: closes the
     * thing on top and returns true, or returns false when nothing is left
     * to close and the app should go to the background.
     */
    atlasBack?: () => boolean;
  }
}

/**
 * The standard layout: the Android app's interface, made for a phone or a
 * tablet beside the game, and the desktop app's and a browser's, made for
 * a mouse and keyboard (`input`). Compact (a phone, a tablet held upright,
 * a narrow window): the map fills the screen, sections are in a bar at the
 * bottom, and sheets rise over the map. Wide (a tablet or phone on its
 * side, a computer's window): a rail of sections, a panel and the map.
 * Everything it does goes through the app's store and actions.
 */
/**
 * The frame never scrolls (`overflow: clip` in `touch.css`); where that is
 * not followed, a control focused below the window could still scroll it
 * and move everything under the top bar, so it goes back at once.
 */
function keepFrameInPlace(event: React.UIEvent<HTMLDivElement>): void {
  const frame = event.currentTarget;
  if (event.target !== frame) return;
  if (frame.scrollTop !== 0) frame.scrollTop = 0;
  if (frame.scrollLeft !== 0) frame.scrollLeft = 0;
}

export function TouchShell({
  input = 'touch',
  handheld = false,
}: {
  input?: 'touch' | 'mouse';
  /**
   * Made for fingers on a computer (a Steam Deck, a computer with a touch
   * screen), not on a phone or a tablet: on a short wide screen the
   * controls used most sit in the lower corners, where the thumbs reach
   * with the device held in both hands (see `thumbsFor`), and every target
   * is at least 44 pixels (`touch.css`).
   */
  handheld?: boolean;
}) {
  const arrangement = useArrangement(input);
  const wide = arrangement.kind === 'wide';
  const thumbs = handheld && input === 'touch' && thumbsFor(arrangement);
  const section = useTouch((s) => s.section);
  const game = useAtlas((s) => s.game);
  const search = useTouch((s) => s.search);
  const filters = useTouch((s) => s.filters);
  // Guides read as pages, and a game with no map (guides and lists only).
  // With a map, Guides is also where pages of other games are added (see `useGuidesSection`).
  const pages = useGuidesSection(game);
  // Videos: where the game shown, or a source of its title, has any (see `videoBrowser.ts`).
  const videos = useVideosSection(game);
  const mapShown = useAtlas((s) => hasMap(s.game));
  // The list editor picks from the map, so a game with no map has none.
  const room = arrangement.editor && mapShown;
  const ownLists = useOwnLists((s) => s.lists.length > 0);
  // Lists is there from a tablet's width up, where lists can be made.
  const hasLists =
    useAtlas((s) => hasListsSection(s.game) || (s.game !== null && room)) || ownLists;
  const editorMode = useEditor((s) => (s.listId === null || !room ? null : s.mode));
  // Edit locations: where the list editor fits, and only one of them at a time.
  const locating = useLocationEditor((s) => s.active) && room && wide && editorMode === null;
  // Entries of a wiki page on the map: several shown alone, and one put on the map where
  // Edit locations has room.
  const canPutEntries = room && wide;
  // Jobs of Downloads that stopped when Atlas closed: said once, as it starts.
  const jobsOffered = useAtlas(downloadsOffered);
  useEffect(() => {
    if (jobsOffered) void noteInterrupted();
  }, [jobsOffered]);
  useEffect(() => {
    provideEntryActions({
      showAll: (ids, label) => {
        const shown = useAtlas.getState().game;
        if (shown) showPlacesOnMap(shown, ids, label);
      },
      putOnMap: canPutEntries
        ? (entry) => {
            startEntry(entry, () => {
              showSection('map');
              startLocationEditing();
            });
          }
        : null,
    });
    return () => {
      provideEntryActions(null);
    };
  }, [canPutEntries]);
  const locationSide = useLocationEditor((s) => s.side !== null);
  const selected = useAtlas((s) => s.selectedId !== null && editorMode !== 'edit' && !locating);
  const loading = useAtlas((s) => s.status.kind === 'loading');
  const packFileOpen = useAtlas((s) => s.packFileDialog !== null);
  const saveDialogOpen = useAtlas((s) => s.saveDialogOpen);
  const pageViews = useAtlas(downloadsOffered);
  const library = useAtlas(libraryOffered);
  // An app that adds from sites has two workspaces, Import and Library, and a switch at the top.
  // Not in the small window on top: it shows the game, the app's window does the rest.
  const workspaces = useAtlas(workspacesOffered) && !isCompanion();
  const lastWorkspace = useLibrary((s) => s.workspace);
  const workspace =
    section === 'import' ? 'import' : section === 'settings' ? lastWorkspace : 'library';
  useTouchEffects(wide, room);
  // Errors that come without a screen are said with the one shown.
  useEffect(() => {
    nameScreensBy(screenNow);
  }, []);
  useLibraryHost(library, workspaces);
  useFollowRecentGames();
  // The Library, Settings, a game's home page and the Import workspace cover the map and its panel.
  const page =
    section === 'library' ||
    section === 'videos' ||
    section === 'settings' ||
    section === 'game' ||
    section === 'games' ||
    section === 'import';
  useEffect(() => {
    if (workspaces && useLibrary.getState().workspace !== workspace) {
      useLibrary.setState({ workspace });
    }
  }, [workspaces, workspace]);

  useEffect(() => {
    if (!hasLists && section === 'lists') showSection(mapShown ? 'map' : 'guides');
    // One or the other; a game with neither stays where it is.
    if (!mapShown && pages && section === 'map') showSection('guides');
    if (!pages && mapShown && section === 'guides') showSection('map');
    if (!videos && section === 'videos') showSection(homeSection());
  }, [hasLists, section, mapShown, pages, videos]);
  const sections: Shown = { lists: hasLists, map: mapShown, guides: pages, videos };

  // A window too small for it ends Edit locations.
  useEffect(() => {
    if (!room || !wide) stopLocationEditing();
  }, [room, wide]);

  const [mapOptions] = useState<TouchMapOptions>(() => ({
    input,
    onLongPress: markFromHold,
    onMarkerMenu: markFromMenu,
    onPick: (id) => {
      if (id) revealSelection();
    },
  }));

  // The card stays off the Guides screen, which covers the map when wide.
  const placeShown =
    selected &&
    ((wide && section !== 'guides' && !page) || (section === 'map' && !search && !filters));
  const map = mapShown ? (
    <main className="touch-map" aria-label="Map">
      <SectionBoundary part="Map">
        <MapStage touch={mapOptions} />
      </SectionBoundary>
      {wide ? (
        <WideMapControls
          editing={editorMode === 'edit'}
          locating={locating ? (locationSide ? 'side' : 'open') : null}
          canLocate={room && editorMode === null}
        />
      ) : section === 'map' ? (
        <CompactMapControls />
      ) : null}
      {editorMode === 'edit' && game ? <EditorSide game={game} /> : null}
      {wide && section !== 'lists' && !page && editorMode !== 'edit' && !locating ? (
        <RouteBar />
      ) : null}
      {locating && game ? <LocationEditorSide game={game} /> : null}
      {__ATLAS_DOWNLOADS__ && pageViews ? <MapPageStatus /> : null}
    </main>
  ) : null;

  return (
    <div
      className="touch"
      data-input={input}
      data-handheld={thumbs ? '' : undefined}
      data-arrangement={arrangement.kind}
      data-section={section}
      data-map={mapShown ? undefined : 'none'}
      data-place={placeShown ? 'shown' : 'none'}
      data-workspaces={workspaces ? workspace : undefined}
      aria-busy={loading}
      style={{ '--touch-panel': `${arrangement.panel}px` } as React.CSSProperties}
      onScroll={keepFrameInPlace}
    >
      {workspaces ? <WorkspaceBar workspace={workspace} fixed /> : null}
      {wide ? (
        <>
          <Rail
            shown={sections}
            library={library}
            thumbs={thumbs}
            workspace={workspaces ? workspace : null}
          />
          {page ? (
            <div className="library-section">
              <SectionContent section={section} />
            </div>
          ) : section === 'guides' && editorMode === null && !locating ? (
            <SectionBoundary part="Guides">
              <GuidesScreen wide />
            </SectionBoundary>
          ) : (
            <aside
              className={
                editorMode === 'edit' || locating ? 'touch-panel touch-panel-editor' : 'touch-panel'
              }
              aria-label={
                editorMode === 'edit'
                  ? 'List editor'
                  : locating
                    ? 'Edit locations'
                    : PANEL_LABEL[search ? 'search' : section]
              }
            >
              {locating && game ? (
                <LocationEditorOutline game={game} />
              ) : editorMode === 'edit' && game ? (
                <EditorOutline game={game} />
              ) : editorMode === 'preview' ? (
                <div className="editor-preview">
                  <PreviewBar />
                  <SectionContent section={section} />
                </div>
              ) : section === 'map' ? (
                <MapPanel />
              ) : (
                <SectionContent section={section} />
              )}
            </aside>
          )}
          {map}
        </>
      ) : (
        <>
          {map}
          {section !== 'map' ? (
            <div className="touch-screen">
              <SectionContent section={section} />
            </div>
          ) : null}
          <BottomBar shown={sections} library={library} workspaces={workspaces} />
          {search ? <SearchScreen /> : null}
          {filters ? <FiltersSheet /> : null}
        </>
      )}
      {placeShown ? <PlaceSheet wide={wide} thumbs={thumbs} /> : null}
      {wide && editorMode !== 'edit' && !locating && !page ? <NextUpCard /> : null}
      <MapsMenu wide={wide} />
      <GameSwitcher wide={wide} />
      <GuideSwitcher wide={wide} />
      <PackArrivalNote />
      <UpdateNotice />
      <TouchToast wide={wide} />
      <CloseAskDialog />
      <ProfileDialog />
      {saveDialogOpen ? (
        <Suspense fallback={null}>
          <SaveDialog />
        </Suspense>
      ) : null}
      <ActivityLogDialog />
      {packFileOpen ? (
        <Suspense fallback={null}>
          <PackFileDialog />
        </Suspense>
      ) : null}
      <KeysDialog />
      <HintBar />
      <PictureViewer />
      <GuidebookLayer />
    </div>
  );
}

/** The screen shown now, by its name, for errors that come without one (see `appErrors.ts`). */
function screenNow(): string {
  const section = useTouch.getState().section;
  if (section !== 'import') return SECTION_PART[section];
  const library = useLibrary.getState();
  if (library.importPane === 'imports') return 'Import page';
  return library.importPane === 'add'
    ? 'Add'
    : library.importPane === 'downloads'
      ? 'Downloads'
      : 'Site rules';
}

const PANEL_LABEL: Record<Section | 'search', string> = {
  map: 'Find and filter',
  search: 'Search',
  lists: 'Lists',
  progress: 'Progress',
  games: 'Library',
  game: 'Game',
  guides: 'Guides',
  videos: 'Videos',
  library: 'Library',
  settings: 'Settings',
  import: 'Import',
};

/** The name of a section's part, as "This part stopped working" and the activity log say it. */
const SECTION_PART: Record<Section, SectionPart> = {
  map: 'Map',
  lists: 'Lists',
  progress: 'Progress',
  games: 'Library',
  game: 'Game',
  guides: 'Guides',
  videos: 'Videos',
  library: 'Library',
  settings: 'Settings',
  import: 'Imports',
};

/** A section's content, in a part of its own that may stop working alone (see `SectionBoundary`). */
function SectionContent({ section }: { section: Section }) {
  if (section === 'map') return null;
  // The Import workspace names each of its screens itself.
  if (section === 'import') return <SectionScreen section={section} />;
  return (
    <SectionBoundary key={section} part={SECTION_PART[section]}>
      <SectionScreen section={section} />
    </SectionBoundary>
  );
}

function SectionScreen({ section }: { section: Section }) {
  switch (section) {
    case 'lists':
      return <ListsScreen />;
    case 'progress':
      return <ProgressScreen />;
    case 'games':
      return <GamesScreen />;
    case 'game':
      return <GameHome />;
    case 'guides':
      return <GuidesScreen wide={false} />;
    case 'videos':
      return <VideosScreen />;
    case 'library':
      return <LibraryScreen />;
    case 'settings':
      return <SettingsScreen />;
    case 'import':
      // Made for a wide window: a narrow one gets its rail here and scrolls sideways.
      return <ImportWorkspace rail={useTouch.getState().arrangement !== 'wide'} />;
    case 'map':
      return null;
  }
}

/** The wide panel on the map section: search at the top, and the filters or the results under it. */
function MapPanel() {
  const search = useTouch((s) => s.search);
  return (
    <div className="touch-map-panel">
      <SearchField inPanel />
      {search ? <SearchResults /> : <FiltersPanel />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Arrangement

function measure(input: 'touch' | 'mouse') {
  const width = window.innerWidth;
  const height = window.innerHeight;
  return {
    kind: arrangementFor(width, height, input),
    panel: panelWidthFor(width, height),
    editor: editorFits(width, height, input),
    short: height <= HANDHELD_HEIGHT,
  };
}

/** The tallest window that counts as a handheld's screen held in both hands (a Steam Deck's is 800). */
const HANDHELD_HEIGHT = 900;

/** Whether the controls go to the lower corners, for thumbs: wide and short. */
function thumbsFor(arrangement: { kind: Arrangement; short: boolean }): boolean {
  return arrangement.kind === 'wide' && arrangement.short;
}

/** The arrangement for the window, following rotation and resizing. */
function useArrangement(input: 'touch' | 'mouse'): {
  kind: Arrangement;
  panel: number;
  editor: boolean;
  short: boolean;
} {
  const [arrangement, setArrangement] = useState(() => measure(input));
  useEffect(() => {
    const onResize = () => {
      const next = measure(input);
      setArrangement((prev) =>
        prev.kind === next.kind &&
        prev.panel === next.panel &&
        prev.editor === next.editor &&
        prev.short === next.short
          ? prev
          : next,
      );
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, [input]);
  useEffect(() => {
    useTouch.setState({ arrangement: arrangement.kind, editorRoom: arrangement.editor });
  }, [arrangement.kind, arrangement.editor]);
  // Set before the children render, so they know what they are made for.
  if (useTouch.getState().input !== input) useTouch.setState({ input });
  return arrangement;
}

// ---------------------------------------------------------------------------
// What follows the app's store

function useTouchEffects(wide: boolean, room: boolean) {
  // The game's entry stays the same while the person's own locations change.
  const gameEntry = useAtlas((s) => s.game?.entry);

  useEffect(() => {
    void loadKeepScreenOn();
    // Read before Guides is shown, so a bar folded away stays so from the start.
    void loadGuidesBar();
    void loadReadingComfort();
    // Without the layout the screen turns off as usual.
    return () => {
      keepScreenOn(false);
    };
  }, []);

  useEffect(() => {
    const shown = useAtlas.getState().game;
    if (!shown) return;
    useTouch.setState({ solo: null });
    void loadRecent(shown);
    void loadListPrefs(shown);
    void loadBuildPrefs(shown);
  }, [gameEntry]);

  // Guides: each game's reader starts at its contents; a game with no map
  // opens on them; a link to a page opens it there.
  useEffect(() => {
    resetReader();
    const shown = useAtlas.getState().game;
    const { section } = useTouch.getState();
    if (
      shown &&
      !hasMap(shown) &&
      section !== 'library' &&
      section !== 'settings' &&
      section !== 'import'
    ) {
      showSection('guides');
    }
  }, [gameEntry]);
  useEffect(() => {
    setGuideReader((id, section) => {
      const shown = useAtlas.getState().game;
      const contents = shown ? guidesOf(shown).contents : null;
      if (!contents?.browsable || !contents.isPage(id)) return false;
      // A link in a page read in Guides is a step on the way the reader came; from elsewhere, a fresh start.
      const { section: shownSection, search } = useTouch.getState();
      const by =
        shownSection === 'guides' && !search && !contents.isHomePage(id) ? 'walk' : 'fresh';
      openPlace(
        section ? { kind: 'page', guideId: id, section } : { kind: 'page', guideId: id },
        by,
      );
      showSection('guides');
      return true;
    });
    return () => {
      setGuideReader(null);
    };
  }, []);

  // The open list: remembered, and alone on the map while that is on.
  useEffect(() => {
    followOpenList();
    const stopLists = useLists.subscribe((state, previous) => {
      if (state.onlyOnMap !== previous.onlyOnMap) followOpenList();
    });
    // An own list changes as it is edited; the editor shows the whole map.
    const stopOwn = useOwnLists.subscribe((state, previous) => {
      if (state.lists !== previous.lists) followOpenList();
    });
    const stopEditor = useEditor.subscribe((state, previous) => {
      if (state.listId !== previous.listId || state.mode !== previous.mode) followOpenList();
    });
    const stopAtlas = useAtlas.subscribe((state, previous) => {
      if (state.checklistPages !== previous.checklistPages || state.game !== previous.game) {
        followOpenList();
      }
    });
    return () => {
      stopLists();
      stopOwn();
      stopEditor();
      stopAtlas();
      // Without the layout every place shows again, and only the pages the pack knows.
      const { game, checklistPages } = useAtlas.getState();
      const pages = checklistPages.filter(
        (page) =>
          page.kind !== 'checklist' ||
          (page.area === undefined && game?.checklists.checklist(page.id) !== undefined),
      );
      useAtlas.setState({ listOnly: null, checklistPages: pages });
    };
  }, []);

  useEffect(
    () =>
      useAtlas.subscribe((state, previous) => {
        const touch = useTouch.getState();
        // The map moves to show something (a place from a list, a region):
        // on a phone, the map is shown.
        if (
          state.fly !== previous.fly &&
          state.fly &&
          (touch.arrangement === 'compact' || touch.section === 'guides')
        ) {
          if (touch.section !== 'map' || touch.search || touch.filters) showSection('map');
        }
        // A checklist or guide was opened (from search, a place, a link).
        const page = state.checklistPages.at(-1);
        if (
          state.checklistPages !== previous.checklistPages &&
          page &&
          page.kind !== 'index' &&
          page !== previous.checklistPages.at(-1)
        ) {
          showSection('lists');
        }
        if (state.selectedId !== previous.selectedId && touch.placeExpanded) {
          setPlaceExpanded(false);
        }
        // The map was sent to the selected place (from search, a list, the
        // next nearest): once it has stopped, it moves again if the place
        // ended up under the sheet or card.
        if (state.fly !== previous.fly && state.fly) revealWhenSettled();
        else if (state.view !== previous.view) mapMoved();
      }),
    [],
  );

  // Back, as the Android app's activity asks for it.
  useEffect(() => {
    window.atlasBack = handleBack;
    return () => {
      delete window.atlasBack;
    };
  }, []);

  // The keys this layout handles its own way: Esc closes what is on top,
  // as Back does; `/` goes to search; C opens the lists; `?` lists the keys.
  useEffect(() => {
    setShortcutOverrides({
      search: focusSearchField,
      checklists: toggleLists,
      escape: () => {
        // With nothing left to close, the focus leaves the map, whose arrow keys move it.
        if (!handleBack()) leaveMap();
      },
      keys: () => {
        if (keyboardHintsOffered(useAtlas.getState())) setKeysOpen(true);
      },
      // In a list shown in order: the next step done, and on to the one after.
      found: orderKeyDone,
      nearest: orderKeyNext,
    });
    // What a controller does in this layout's own way.
    setPadHost(TOUCH_PAD_HOST);
    return () => {
      setShortcutOverrides(null);
      setPadHost(null);
      setKeysOpen(false);
    };
  }, []);

  // Closing a section's sheet when the arrangement changes keeps one thing open.
  useEffect(() => {
    if (wide) setFiltersOpen(false);
  }, [wide]);

  // The editor is for a tablet's width and up, and for the list it opened
  // with: narrower, another section or another page closes it (what changed
  // is saved at once).
  useEffect(() => {
    if (!room) stopEditing();
  }, [room]);
  useEffect(() => {
    const check = () => {
      const { listId, mode } = useEditor.getState();
      if (listId === null) return;
      const page = useAtlas.getState().checklistPages.at(-1);
      const onList = page?.kind === 'checklist' && page.id === listId && page.area === undefined;
      if (useTouch.getState().section !== 'lists' || !onList) {
        if (mode === 'preview') setPreview(false);
        stopEditing();
      }
    };
    const stopTouch = useTouch.subscribe((state, previous) => {
      if (state.section !== previous.section) check();
    });
    const stopAtlas = useAtlas.subscribe((state, previous) => {
      if (state.checklistPages !== previous.checklistPages) check();
    });
    return () => {
      stopTouch();
      stopAtlas();
      stopEditing();
    };
  }, []);
}

// ---------------------------------------------------------------------------
// Sections

const SECTIONS: { id: Section; label: string; icon: UiIconName }[] = [
  { id: 'map', label: 'Map', icon: 'map' },
  { id: 'guides', label: 'Guides', icon: 'book' },
  { id: 'videos', label: 'Videos', icon: 'video' },
  { id: 'lists', label: 'Lists', icon: 'checklist' },
  { id: 'progress', label: 'Progress', icon: 'bars' },
  { id: 'games', label: 'Library', icon: 'library' },
];

/**
 * The desktop app's sections: its Library first (where it also adds and
 * downloads) and Settings last, in place of the Library section of the
 * Android app and a browser (`games`), which holds their settings.
 */
const LIBRARY_SECTIONS: { id: Section; label: string; icon: UiIconName }[] = [
  { id: 'library', label: 'Library', icon: 'library' },
  ...SECTIONS.filter((s) => s.id !== 'games'),
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

/** The Import workspace as one section, in the bar of a narrow window. */
const IMPORT_SECTION: { id: Section; label: string; icon: UiIconName } = {
  id: 'import',
  label: 'Import',
  icon: 'download',
};

/** Whether the desktop app started on the Library already (once a run). */
let startedOnLibrary = false;

/**
 * Tells the Library how this layout shows it and leaves it, while this
 * layout is shown. An app that downloads opens on the Library at start.
 */
function useLibraryHost(library: boolean, workspaces: boolean) {
  useEffect(() => {
    if (!library) return;
    setLibraryHost({
      show: () => {
        showSection('library');
      },
      ...(workspaces
        ? {
            import: () => {
              showSection('import');
            },
          }
        : {}),
      leave: () => {
        showSection(homeSection());
      },
      settings: () => {
        showSection('settings');
      },
    });
    if (__ATLAS_DOWNLOADS__ && !startedOnLibrary) {
      startedOnLibrary = true;
      if (downloadsOffered(useAtlas.getState())) showSection('library');
    }
    return () => {
      setLibraryHost(null);
    };
  }, [library, workspaces]);
  // Without the Library (Android, a browser) its sections are not there.
  useEffect(() => {
    const { section } = useTouch.getState();
    if (!library && (section === 'library' || section === 'settings')) showSection(homeSection());
    if (library && section === 'games') showSection('library');
    if (!workspaces && section === 'import') showSection(library ? 'library' : homeSection());
  }, [library, workspaces]);
}

/** The sections a game may not have, and whether it has them. */
type Shown = Record<'lists' | 'map' | 'guides' | 'videos', boolean>;

function SectionButtons({
  shown,
  className,
  library,
  only,
}: {
  shown: Shown;
  className: string;
  library: boolean;
  /** With workspaces: the Library's sections without Settings, Settings alone, or all with Import. */
  only?: 'library' | 'settings' | 'bar';
}) {
  const section = useTouch((s) => s.section);
  const hints = useKeyHints();
  // A game's home page is a step into the Library: the Library stays lit.
  const lit = section === 'game' ? (library ? 'library' : 'games') : section;
  const all = library ? LIBRARY_SECTIONS : SECTIONS;
  const listed =
    only === 'library'
      ? all.filter((s) => s.id !== 'settings')
      : only === 'settings'
        ? all.filter((s) => s.id === 'settings')
        : only === 'bar'
          ? [IMPORT_SECTION, ...all]
          : all;
  return listed
    .filter((s) => !(s.id in shown) || shown[s.id as keyof Shown])
    .map((s) => (
      <button
        key={s.id}
        type="button"
        className={className}
        aria-current={s.id === lit ? 'page' : undefined}
        title={hints ? (s.id === 'lists' ? withKey('Lists', 'C', true) : s.label) : undefined}
        aria-keyshortcuts={hints && s.id === 'lists' ? 'C' : undefined}
        data-testid={`section-${s.id}`}
        onClick={() => {
          if (s.id === section && s.id === 'lists') {
            // Lists again: back to the list of lists.
            useAtlas.setState({ checklistPages: [] });
          }
          showSection(s.id);
        }}
      >
        <span className="touch-section-icon">
          <UiIcon name={s.icon} size={22} />
        </span>
        {s.label}
      </button>
    ));
}

function BottomBar({
  shown,
  library,
  workspaces,
}: {
  shown: Shown;
  library: boolean;
  workspaces: boolean;
}) {
  return (
    <nav className="touch-bar" aria-label="Sections">
      <SectionButtons
        shown={shown}
        className="touch-bar-button"
        library={library}
        {...(workspaces ? { only: 'bar' as const } : {})}
      />
    </nav>
  );
}

/**
 * The rail of sections. For thumbs (see `thumbsFor`) the sections are at
 * its foot, in the lower left corner, and the profile and the other tools
 * at its head, with "Exit Atlas" first where it is offered (Game Mode on a
 * Steam Deck gives the window no close button).
 */
function Rail({
  shown,
  library,
  thumbs,
  workspace,
}: {
  shown: Shown;
  library: boolean;
  thumbs: boolean;
  /** The workspace whose sections the rail lists; null in an app without the Import workspace. */
  workspace: 'import' | 'library' | null;
}) {
  const profileName = useAtlas((s) => s.profiles.find((p) => p.id === s.profileId)?.name ?? '');
  const onSettings = useTouch((s) => s.section === 'settings');
  const sections =
    workspace === 'import' ? (
      <ImportRailButtons className="touch-rail-button" current={!onSettings} />
    ) : (
      <SectionButtons
        shown={shown}
        className="touch-rail-button"
        library={library}
        {...(workspace ? { only: 'library' as const } : {})}
      />
    );
  const settings = workspace ? (
    <SectionButtons shown={shown} className="touch-rail-button" library={library} only="settings" />
  ) : null;
  const tools = (
    <>
      {thumbs ? <ExitButton place="rail" /> : null}
      <CompanionButton />
      <KeysButton />
      <SaveButton />
      <button
        type="button"
        className="touch-round-button touch-rail-profile"
        aria-label={`Profile: ${profileName}`}
        title={`Profile: ${profileName}. Profiles, export and import`}
        aria-haspopup="dialog"
        onClick={() => {
          setProfileDialogOpen(true);
        }}
      >
        <UiIcon name="user" size={20} />
      </button>
    </>
  );
  // The Import workspace's rail is its four screens, with Settings at the foot.
  if (workspace === 'import') {
    return (
      <nav className="touch-rail" aria-label="Import">
        {sections}
        <span className="touch-rail-space" />
        {settings}
      </nav>
    );
  }
  return (
    <nav className="touch-rail" aria-label="Sections">
      {thumbs ? tools : sections}
      {thumbs ? settings : null}
      <span className="touch-rail-space" />
      {thumbs ? sections : tools}
      {thumbs ? null : settings}
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Controls over the map

function CompactMapControls() {
  const placeShown = useAtlas((s) => s.selectedId !== null);
  return (
    <>
      <div className="touch-map-top">
        <SearchPill />
        <RouteBar />
        {placeShown ? null : <ChipRow />}
      </div>
      {placeShown ? null : (
        <div className="touch-map-bottom">
          <GameDuo />
          <span className="touch-map-bottom-space" />
          <NearestButton />
        </div>
      )}
    </>
  );
}

function WideMapControls({
  editing,
  locating,
  canLocate,
}: {
  editing: boolean;
  /** Edit locations is on: with the panel over the map open, or not. */
  locating: 'open' | 'side' | null;
  canLocate: boolean;
}) {
  const section = useTouch((s) => s.section);
  if (locating) {
    return (
      <div
        className={
          locating === 'side' ? 'touch-map-top editor-map-top' : 'touch-map-top locations-map-top'
        }
      >
        <LocationMapHint />
        <MapChip />
      </div>
    );
  }
  if (editing) {
    return (
      <div className="touch-map-top editor-map-top">
        <EditorMapHint />
        <MapChip />
      </div>
    );
  }
  // Edit locations and the progress belong to the Map section: on Lists and Progress the map's name has the room.
  const onMap = section === 'map';
  return (
    <>
      <div className="touch-map-top">
        <ListOnlyChip />
        <GameDuo />
        {canLocate && onMap ? <EditLocationsButton /> : null}
        <span className="touch-map-bottom-space" />
        {onMap ? <ProgressPill /> : null}
      </div>
      {section === 'map' ? (
        <div className="touch-map-bottom">
          <NearestButton />
        </div>
      ) : null}
    </>
  );
}

function SearchPill() {
  const summary = useSummary();
  const hasLists = useAtlas((s) => !(s.game?.checklists.isEmpty ?? true));
  const value = summary ? percent(summary.pack) : 0;
  return (
    <div className="touch-search-pill">
      <button
        type="button"
        className="touch-search-pill-button"
        data-testid="open-search"
        onClick={openSearch}
      >
        <UiIcon name="search" size={20} />
        {hasLists ? 'Search locations, lists and guides' : 'Search locations'}
      </button>
      <button
        type="button"
        className="touch-ring-button"
        aria-label={`Progress: ${value} percent found`}
        data-testid="progress-ring"
        data-found={summary?.pack.found ?? 0}
        data-total={summary?.pack.total ?? 0}
        onClick={() => {
          showSection('progress');
        }}
      >
        <ProgressRing value={value} size={40} stroke={3.5} />
        <span className="touch-ring-text">{value}%</span>
      </button>
    </div>
  );
}

function ProgressPill() {
  const summary = useSummary();
  if (!summary) return null;
  const tally = summary.pack;
  const value = percent(tally);
  return (
    <button
      type="button"
      className="touch-pill touch-progress-pill"
      aria-label={`Progress: ${numberFormat.format(tally.found)} of ${numberFormat.format(tally.total)} found, ${value} percent`}
      data-testid="progress-ring"
      data-found={tally.found}
      data-total={tally.total}
      onClick={() => {
        showSection('progress');
      }}
    >
      <ProgressRing value={value} size={36} stroke={4} />
      <span>
        {numberFormat.format(tally.found)}{' '}
        <span className="muted touch-pill-light">
          / {numberFormat.format(tally.total)} · {value}%
        </span>
      </span>
    </button>
  );
}

function NearestButton() {
  const hints = useKeyHints();
  return (
    <button
      type="button"
      className="touch-fab"
      data-testid="nearest-unfound"
      title={hints ? 'The nearest location not yet found (N)' : undefined}
      aria-keyshortcuts={hints ? 'N' : undefined}
      onClick={jumpToNearestUnfound}
    >
      <UiIcon name="target" size={22} strokeWidth={1.8} />
      Nearest unfound
      <KeyHint k="N" />
    </button>
  );
}

/**
 * The other sources of the title the game shown is under (see
 * `state/gameGroups.ts`) that have maps, with their names: the maps menu
 * lists their maps too.
 */
function useOtherSources(gameId: string | null) {
  const group = useTitleOf(gameId);
  const facts = useSourceFacts(group);
  const names = useSourceNames(group);
  const catalog = useAtlas((s) => s.catalog);
  const others = group
    ? presentMembers(group, catalog).filter(
        (entry) => entry.id !== gameId && (facts[entry.id]?.maps.length ?? 0) > 0,
      )
    : [];
  return { group, facts, names, others };
}

/**
 * The chip over the map, in two parts: the game, which opens the switcher
 * of games (see `GameSwitcher.tsx`), then the map shown where there is
 * another map, level or source to choose.
 */
function GameDuo() {
  return (
    <div className="game-duo" data-testid="game-duo">
      <GameChip />
      <MapChip />
    </div>
  );
}

/**
 * The map shown, and its level when it has several; opens the list of
 * maps. A game under one title shows the name of its source, and the chip
 * is there whenever another source has maps, so the source can be changed.
 */
function MapChip() {
  const game = useAtlas((s) => s.game);
  const mapId = useAtlas((s) => s.mapId);
  const layerId = useAtlas((s) => s.layerId);
  const open = useTouch((s) => s.mapsMenu);
  const inScene = useSceneShown();
  const allFloors = useScene3d((s) => s.allFloors);
  const gameId = game?.entry.id ?? null;
  const { group, names, others } = useOtherSources(gameId);
  if (!game || !mapId) return null;
  const maps = game.pack.data.maps;
  const layers = game.pack.layersOf(mapId);
  if (maps.length < 2 && layers.length < 2 && others.length === 0) return null;
  const layer = layers.length > 1 ? game.pack.layers.get(layerId ?? '') : undefined;
  // In the 3D view, every floor may be shown at once.
  const layerName = inScene && allFloors && layer?.heights ? 'All floors' : layer?.name;
  const source = group && gameId ? names.get(gameId) : undefined;
  const mapName = game.pack.maps.get(mapId)?.name;
  // Cut short on a narrow screen: the whole of it shows on hover.
  const chipText = [source, mapName, layerName].filter(Boolean).join(' · ');
  return (
    <button
      type="button"
      className="touch-pill touch-map-chip"
      aria-haspopup="dialog"
      aria-expanded={open}
      data-testid="map-chip"
      onClick={() => {
        setMapsMenuOpen(!open);
      }}
    >
      <UiIcon name="layers" size={18} />
      <span className="touch-map-chip-name" title={chipText}>
        {source ? (
          <span className="muted" data-testid="map-chip-source">
            <span className="touch-map-chip-source">{source}</span> ·{' '}
          </span>
        ) : null}
        {mapName}
        {layerName ? <span className="muted"> · {layerName}</span> : null}
      </span>
      <UiIcon name="chevronDown" size={14} strokeWidth={2} />
    </button>
  );
}

/** The game's maps with their progress, and the levels of the map shown. */
function MapsMenu({ wide }: { wide: boolean }) {
  const open = useTouch((s) => s.mapsMenu);
  const game = useAtlas((s) => s.game);
  const mapId = useAtlas((s) => s.mapId);
  const layerId = useAtlas((s) => s.layerId);
  const summary = useSummary();
  const gameId = game?.entry.id ?? null;
  const { group, facts, names, others } = useOtherSources(gameId);
  // Maps and levels are renamed with the person's own data of the game, where it can be changed.
  const canRename = useOwnLocations((s) => s.status === 'ready' && s.readOnly === null);
  const originalPack = packAsRead(gameId);
  if (!open || !game || !mapId || !summary) return null;
  // Under one title: the maps of each source under its name, the one shown first.
  const sources = group && others.length > 0;
  const layers = game.pack.layersOf(mapId);
  const close = () => {
    setMapsMenuOpen(false);
  };
  const row = (
    key: string,
    name: string,
    tally: { found: number; total: number },
    current: boolean,
    onChoose: () => void,
    rename: RenameTarget | null = null,
  ) => (
    <li key={key} className={rename ? 'touch-menu-item-renamable' : undefined}>
      <button
        type="button"
        className="touch-menu-row"
        aria-current={current ? 'true' : undefined}
        onClick={() => {
          onChoose();
          close();
        }}
      >
        <span className="touch-menu-row-name">{name}</span>
        {tally.total > 0 ? (
          <span className="touch-figure">
            {numberFormat.format(tally.found)} / {numberFormat.format(tally.total)}
          </span>
        ) : null}
        <span className="touch-menu-row-check">
          {current ? <UiIcon name="check" size={18} strokeWidth={2.2} /> : null}
        </span>
      </button>
      {rename ? (
        <RenameMapButton
          target={rename}
          name={name}
          className="touch-round-button rename-map-button"
        />
      ) : null}
    </li>
  );
  // The pack's own names, which "Use the original name" shows again.
  const original = (id: string) =>
    originalPack?.maps.find((m) => m.id === id)?.name ??
    originalPack?.layers.find((l) => l.id === id)?.name ??
    '';
  const renamable = (id: string, kind: 'map' | 'level'): RenameTarget | null =>
    gameId && canRename ? { gameId, id, kind, original: original(id) } : null;
  return (
    <>
      <div className="touch-scrim touch-scrim-light" aria-hidden="true" onClick={close} />
      <section
        className={wide ? 'touch-menu touch-menu-wide' : 'touch-menu touch-sheet'}
        aria-label="Maps"
        role="dialog"
        data-testid="maps-menu"
      >
        <div className="touch-sheet-head">
          <h2 className="touch-sheet-title">{sources ? `Maps for ${group.title}` : 'Maps'}</h2>
          <button type="button" className="touch-round-button" aria-label="Close" onClick={close}>
            <UiIcon name="close" size={18} strokeWidth={1.8} />
          </button>
        </div>
        {sources ? (
          <h3
            className="touch-group-title wrap-anywhere"
            data-testid="maps-menu-source"
            data-pack={gameId}
          >
            {names.get(gameId ?? '') ?? game.pack.manifest.title} · shown
          </h3>
        ) : null}
        <ul className="touch-plain-list">
          {game.pack.data.maps.map((map) =>
            row(
              map.id,
              map.name,
              summary.map(map.id),
              map.id === mapId,
              () => {
                showMap(map.id);
              },
              renamable(map.id, 'map'),
            ),
          )}
        </ul>
        {layers.length > 1 ? (
          <>
            <h3 className="touch-group-title">Levels of {game.pack.maps.get(mapId)?.name}</h3>
            <ul className="touch-plain-list">
              {layers.map((layer) =>
                row(
                  layer.id,
                  layer.name,
                  summary.layer(layer.id),
                  layer.id === layerId,
                  () => {
                    pickFloor(layer.id);
                  },
                  renamable(layer.id, 'level'),
                ),
              )}
            </ul>
          </>
        ) : null}
        {sources
          ? others.map((entry) => (
              <div key={entry.id}>
                <h3
                  className="touch-group-title wrap-anywhere"
                  data-testid="maps-menu-source"
                  data-pack={entry.id}
                >
                  {names.get(entry.id) ?? entry.title}
                </h3>
                <OtherSourceMaps
                  gameId={entry.id}
                  maps={facts[entry.id]?.maps ?? []}
                  row={(map, name) =>
                    row(
                      `${entry.id} ${map.id}`,
                      name,
                      NO_TALLY,
                      false,
                      () => {
                        void showSource(entry.id, map.id);
                      },
                      canRename
                        ? { gameId: entry.id, id: map.id, kind: 'map', original: map.name }
                        : null,
                    )
                  }
                />
              </div>
            ))
          : null}
        {sources ? (
          <p className="touch-note touch-menu-note">
            Each source keeps its own found marks, so its maps show their figures once shown.
          </p>
        ) : null}
      </section>
    </>
  );
}

const NO_TALLY = { found: 0, total: 0 };

/**
 * The maps of another source of the title shown, in the maps menu, with the
 * person's names of them (read from that game's own data).
 */
function OtherSourceMaps({
  gameId,
  maps,
  row,
}: {
  gameId: string;
  maps: readonly { id: string; name: string }[];
  row: (map: { id: string; name: string }, name: string) => React.ReactNode;
}) {
  const names = useMapNamesOf(gameId);
  return (
    <ul className="touch-plain-list">
      {maps.map((map) => row(map, shownName(names, map.id, map.name)))}
    </ul>
  );
}
