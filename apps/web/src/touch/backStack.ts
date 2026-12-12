/**
 * What the Android Back button closes next in the touch layout. Each press
 * closes one thing, the one on top: an open dialog, then a place sheet that
 * was pulled up, then the map chooser, the switcher of games, search, the filters or the place
 * sheet, then the floor and cut the 3D view went to a location with
 * (back to every floor), then what is open in the list editor and the
 * editor itself,
 * then a checklist or guide page (back to the list of lists), then the
 * page read before in Guides, then a section other than the map (back
 * to the map, or to Guides in a game with no map). Only when nothing is
 * left does Back leave the app.
 */

/**
 * `library` and `settings` are the desktop app's (it has no `games`, the
 * Library of the Android app and a browser). `game` is the home page of
 * the game shown, reached from the Library and the switcher of games.
 * `import` is the Import workspace of an app that adds from sites.
 */
export type Section =
  | 'map'
  | 'lists'
  | 'progress'
  | 'games'
  | 'guides'
  | 'videos'
  | 'library'
  | 'settings'
  | 'game'
  | 'import';

/** What can be open, as the person sees it now. */
export interface BackState {
  /** A dialog (profiles, a pack file import, the activity log). */
  dialog: boolean;
  /** The place sheet, pulled up to show everything. */
  placeExpanded: boolean;
  /** The list of maps and levels. */
  mapsMenu: boolean;
  /** The switcher of games (see `GameSwitcher.tsx`). */
  gamePanel?: boolean;
  search: boolean;
  /** The filters sheet. */
  filters: boolean;
  /** A place is selected and its sheet or card can be seen. */
  place: boolean;
  /** The 3D view went to a location (its floor, a cut above it) and can be seen. */
  sceneFocus?: boolean;
  section: Section;
  /** Lists shows a checklist or a guide rather than the list of them. */
  listsPage: boolean;
  /** Guides can go back to a place read before. */
  guidesBack?: boolean;
  /** The page editor of Guides is open. */
  pageEditor?: boolean;
  /** The section Back ends on: the map, or Guides in a game with no map. */
  home?: Section;
  /**
   * The list editor, when it is open: choosing a location on the map, a
   * step (or Add) open beside the map, Preview, or just the editor.
   */
  editor?: 'picking' | 'panel' | 'preview' | 'open' | null;
}

export type BackStep =
  | 'dialog'
  | 'collapse-place'
  | 'maps-menu'
  | 'game-panel'
  | 'search'
  | 'filters'
  | 'place'
  | 'scene-focus'
  | 'lists-page'
  | 'guides-back'
  | 'to-library'
  | 'to-map'
  | 'editor-picking'
  | 'editor-panel'
  | 'editor-preview'
  | 'editor-leave'
  | 'page-editor-leave';

/** The thing Back closes, or null when Back should leave the app. */
export function backStep(state: BackState): BackStep | null {
  if (state.dialog) return 'dialog';
  if (state.place && state.placeExpanded) return 'collapse-place';
  if (state.mapsMenu) return 'maps-menu';
  if (state.gamePanel) return 'game-panel';
  if (state.search) return 'search';
  if (state.filters) return 'filters';
  if (state.place) return 'place';
  if (state.sceneFocus) return 'scene-focus';
  // In the editor, Back closes one thing of it at a time, then the editor
  // (to the list, as it will be used).
  if (state.editor === 'picking') return 'editor-picking';
  if (state.editor === 'panel') return 'editor-panel';
  if (state.editor === 'preview') return 'editor-preview';
  if (state.editor === 'open') return 'editor-leave';
  // The page editor closes (asking first about changes not saved), then Guides goes back.
  if (state.section === 'guides' && state.pageEditor) return 'page-editor-leave';
  if (state.section === 'lists' && state.listsPage) return 'lists-page';
  if (state.section === 'guides' && state.guidesBack) return 'guides-back';
  // A game's home page is a step in from the Library.
  if (state.section === 'game') return 'to-library';
  if (state.section !== (state.home ?? 'map')) return 'to-map';
  return null;
}
