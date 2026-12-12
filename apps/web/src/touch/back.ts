import { moveMap, select } from '../state/actions';
import { leaveFocus, useScene3d } from '../state/scene3d';
import { checklistBack } from '../state/checklists';
import { libraryOffered } from '../state/libraryView';
import { useAtlas } from '../state/store';
import { backStep } from './backStack';
import { closePageEditor, usePageEditor } from './pages/pageEditorState';
import { canGoBack, readerBack, useReader } from './reader';
import { closePanel, setPicking, setPreview, stopEditing, useEditor } from './editor/editorState';
import { closeGuideSwitcher, useGuideSwitcher } from './guideSwitcherState';
import { closeBrowsedVideo } from '../state/videoBrowser';
import { revealShift, type Rect } from './ordering';
import {
  closeSearch,
  homeSection,
  setFiltersOpen,
  setGamePanelOpen,
  setMapsMenuOpen,
  setPlaceExpanded,
  showSection,
  useTouch,
} from './state';

/** Closes the thing on top (see `backStep`); false when nothing is left to close. */
export function handleBack(): boolean {
  const touch = useTouch.getState();
  const atlas = useAtlas.getState();
  const dialogs = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')];
  // The list of a game's wikis and guides is on top of everything but a dialog.
  if (dialogs.length === 0 && useGuideSwitcher.getState().open) {
    closeGuideSwitcher();
    return true;
  }
  // A video open in Videos: back to all of them.
  if (dialogs.length === 0 && touch.section === 'videos' && closeBrowsedVideo()) return true;
  const wide = touch.arrangement === 'wide';
  const page = atlas.checklistPages.at(-1);
  const editor = useEditor.getState();
  const step = backStep({
    dialog: dialogs.length > 0,
    placeExpanded: touch.placeExpanded,
    mapsMenu: touch.mapsMenu,
    gamePanel: touch.gamePanel,
    search: touch.search,
    filters: touch.filters,
    place:
      atlas.selectedId !== null &&
      (wide || (touch.section === 'map' && !touch.search && !touch.filters)),
    sceneFocus:
      useScene3d.getState().focus !== null && (wide || (touch.section === 'map' && !touch.search)),
    section: touch.section,
    listsPage: page !== undefined && page.kind !== 'index',
    guidesBack: canGoBack(useReader.getState()),
    pageEditor: usePageEditor.getState().open,
    home: homeSection(),
    editor:
      editor.listId === null
        ? null
        : editor.mode === 'preview'
          ? 'preview'
          : editor.picking
            ? 'picking'
            : editor.panel
              ? 'panel'
              : 'open',
  });
  switch (step) {
    case 'dialog': {
      const dialog = dialogs.at(-1)!;
      // As Escape would: a dialog that is busy may refuse.
      const cancel = new Event('cancel', { cancelable: true });
      if (dialog.dispatchEvent(cancel)) dialog.close();
      return true;
    }
    case 'collapse-place':
      setPlaceExpanded(false);
      return true;
    case 'maps-menu':
      setMapsMenuOpen(false);
      return true;
    case 'game-panel':
      setGamePanelOpen(false);
      return true;
    case 'search':
      closeSearch();
      return true;
    case 'filters':
      setFiltersOpen(false);
      return true;
    case 'place':
      select(null);
      return true;
    case 'scene-focus':
      leaveFocus();
      return true;
    case 'lists-page':
      checklistBack();
      return true;
    case 'guides-back':
      readerBack();
      return true;
    case 'to-library':
      showSection(libraryOffered(useAtlas.getState()) ? 'library' : 'games');
      return true;
    case 'to-map':
      showSection(homeSection());
      return true;
    case 'editor-picking':
      setPicking(null);
      return true;
    case 'editor-panel':
      closePanel();
      return true;
    case 'editor-preview':
      setPreview(false);
      return true;
    case 'editor-leave':
      stopEditing();
      return true;
    case 'page-editor-leave':
      closePageEditor();
      return true;
    case null:
      return false;
  }
}

/** How long the map has to stay still before it counts as stopped. */
const SETTLE_MS = 250;
let settle: number | undefined;
/** The map is being moved by `revealSelection` itself. */
let revealing = false;

/**
 * After the map was sent to the selected place: once the map has stopped,
 * moves it if the place ended up under the sheet or card.
 */
export function revealWhenSettled(): void {
  if (revealing) {
    revealing = false;
    return;
  }
  window.clearTimeout(settle);
  settle = window.setTimeout(() => {
    settle = undefined;
    // Only when the map went to the selected place, not to a region or a point.
    const { game, selectedId, fly } = useAtlas.getState();
    const location = selectedId ? game?.pack.locations.get(selectedId) : undefined;
    if (location && fly && Math.abs(fly.x - location.x) < 1) revealSelection();
  }, SETTLE_MS);
}

/** The map moved: a wait for it to stop starts again. */
export function mapMoved(): void {
  if (settle !== undefined) revealWhenSettled();
}

/**
 * After a tap picked a marker: once the sheet or card is drawn, moves the
 * map if the marker is under it or under the controls at the top.
 */
export function revealSelection() {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const { game, selectedId, view } = useAtlas.getState();
      const location = selectedId ? game?.pack.locations.get(selectedId) : undefined;
      // The 3D view goes to the location itself (scene/SceneView.tsx).
      const pane = document.querySelector('.touch-map .map-pane:not(.scene-view)');
      if (!location || !view || !pane) return;
      const map = pane.getBoundingClientRect();
      const scale = (view.bounds.maxX - view.bounds.minX) / Math.max(1, map.width);
      const point = {
        x: map.left + (location.x - view.bounds.minX) / scale,
        y: map.top + (location.y - view.bounds.minY) / scale,
      };
      const top = document.querySelector('.touch-map-top')?.getBoundingClientRect().bottom;
      const free: Rect = {
        left: map.left,
        right: map.right,
        top: top ?? map.top,
        bottom: map.bottom,
      };
      const sheet = document.querySelector('.place-sheet')?.getBoundingClientRect();
      const bar = document.querySelector('.touch-bar')?.getBoundingClientRect();
      const covered = [sheet, bar].filter((r): r is DOMRect => r !== undefined);
      const shift = revealShift(point, free, covered, 28);
      if (!shift) return;
      revealing = true;
      moveMap(view.center.x + shift.x * scale, view.center.y + shift.y * scale);
    });
  });
}
