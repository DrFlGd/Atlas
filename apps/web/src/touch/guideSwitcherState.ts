import { parseId, type GameGroup } from '@atlas/schema';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { numberFormat } from '../state/derived';
import { presentMembers, useSourceFacts, useSourceLabels } from '../state/gameGroups';
import { guidesOf } from '../state/guides';
import {
  loadReadLast,
  sourceOfEntry,
  sourcePages,
  sourceType,
  useGuideSources,
  type SourceType,
} from '../state/guideSources';
import { useOwnPages } from '../state/ownPages';
import { useRecentGames } from '../state/recentGames';
import { progressStore, SETTINGS } from '../state/services';
import { useAtlas, type LoadedGame } from '../state/store';
import { useSourceView } from './sourceView';

/**
 * What the list of a game's wikis and guides shows and where it is open
 * (see `GuideSwitcher.tsx`): its rows, for the game shown and for a title
 * of the Library that is not shown, and the control it was opened from.
 */

// ---------------------------------------------------------------------------
// The rows

/** One wiki, guide or video guide for a game, as the list shows it. */
export interface SourceRowFacts {
  /** The game id of its pages. */
  id: string;
  /** Its name: its site's (see `sourceLabels` in core). */
  name: string;
  /** The host of its site, for the second line; null when not known. */
  host: string | null;
  type: SourceType;
  /** How many pages it has; null when not known yet. */
  pages: number | null;
  /** The page read last in it: its id and title; null for none. */
  lastRead: { id: string; title: string } | null;
  /** It is the one shown, or the one Guides opens. */
  current: boolean;
  /** Its pages are another game's than the one shown: it can be opened on its own. */
  other: boolean;
}

/**
 * The wikis and guides of the game shown, the one Guides shows (or would
 * open) marked, with the page read last in each. Kept up to date.
 */
export function useShownSourceRows(game: LoadedGame): SourceRowFacts[] {
  const view = useSourceView(game);
  const state = useGuideSources();
  const own = useOwnPages();
  const lastPage = useRecentGames((s) => s.games.find((seen) => seen.id === game.entry.id)?.page);
  const ids = view.sources.map((source) => source.gameId).join('\n');
  useEffect(() => {
    if (ids) void loadReadLast(ids.split('\n'));
  }, [ids]);
  const { contents } = guidesOf(game);
  const lately = lastPage && contents.guide(lastPage.id) ? sourceOfEntry(game, lastPage.id) : null;
  return view.sources.map((source) => {
    const readId = state.readLast[source.gameId] ?? (lately === source ? lastPage?.id : undefined);
    const read = readId ? contents.guide(readId) : undefined;
    return {
      id: source.gameId,
      name: source.label.name,
      host: source.label.host,
      type: sourceType(source, state, own),
      pages: sourcePages(game, source).length,
      lastRead: read && read.id !== source.home?.id ? { id: read.id, title: read.title } : null,
      current: source === view.shown,
      other: !source.own,
    };
  });
}

/**
 * The wikis and guides of a title that is not shown, from what its games'
 * own files say (see `SourceFacts` in `state/gameGroups.ts`): no pack is
 * read for it. The one remembered for the title is marked, and the page
 * read last is said where the app remembers one.
 */
export function useTitleSourceRows(group: GameGroup | undefined): SourceRowFacts[] {
  const catalog = useAtlas((s) => s.catalog);
  const facts = useSourceFacts(group);
  const labels = useSourceLabels(group);
  const recent = useRecentGames((s) => s.games);
  const [remembered, setRemembered] = useState<string | null>(null);
  const groupId = group?.id;
  useEffect(() => {
    if (!groupId) return;
    let live = true;
    void (async () => progressStore().getSetting(SETTINGS.guidesSource(groupId)))()
      .catch(() => null)
      .then((value) => {
        if (live) setRemembered(typeof value === 'string' ? value : null);
      });
    return () => {
      live = false;
    };
  }, [groupId]);
  if (!group) return [];
  const members = presentMembers(group, catalog);
  const ids = new Set(members.map((entry) => entry.id));
  // The pages read last under the title, the latest first, by the source each is of.
  const read = new Map<string, { id: string; title: string }>();
  for (const seen of recent) {
    if (!ids.has(seen.id) || !seen.page) continue;
    const of = parseId(seen.page.id)?.gameId;
    if (of && ids.has(of) && !read.has(of)) read.set(of, seen.page);
  }
  const rows = members.flatMap((entry) => {
    const known = facts[entry.id];
    if (!known?.hasPages) return [];
    const label = labels.get(entry.id);
    const type: SourceType = known.video ? 'Video guide' : known.inOrder ? 'Guide' : 'Wiki';
    return [
      {
        id: entry.id,
        name: label?.name ?? entry.title,
        host: label?.host ?? null,
        type,
        // A source with a map counts its lists' guides too: its pages are counted once it is read.
        pages: known.maps.length === 0 ? known.pages : null,
        lastRead: read.get(entry.id) ?? null,
        current: entry.id === remembered,
        other: true,
      },
    ];
  });
  return rows;
}

/** "Wikis 2", "Guides 1", "Video guides 1": how many sources of each type, in that order. */
export function typeCounts(rows: readonly Pick<SourceRowFacts, 'type'>[]): string[] {
  const words: [SourceType, string][] = [
    ['Wiki', 'Wikis'],
    ['Guide', 'Guides'],
    ['Video guide', 'Video guides'],
  ];
  return words.flatMap(([type, plural]) => {
    const count = rows.filter((row) => row.type === type).length;
    return count > 0 ? [`${plural} ${numberFormat.format(count)}`] : [];
  });
}

// ---------------------------------------------------------------------------
// The switcher: under the control pressed, or a sheet from the foot

interface SwitcherState {
  open: boolean;
  /** The control it was opened from, by a name of the caller's, so that control can say it is open. */
  from: string | null;
  /** Where the control is in the window, for a wide window to open under it. */
  at: { left: number; top: number; bottom: number; width: number } | null;
  /** The title listed, when it may not be the game shown's (the Library); null for the game shown. */
  groupId: string | null;
  /** Whether a row opens at the page read last in it, where there is one; else at its landing page. */
  resume: boolean;
}

const CLOSED: SwitcherState = { open: false, from: null, at: null, groupId: null, resume: false };

export const useGuideSwitcher = create<SwitcherState>()(() => CLOSED);

/** The control the switcher was opened from: Escape and choosing give the focus back to it. */
let opener: HTMLElement | null = null;

/**
 * Opens the list of a game's wikis and guides from a control: under it on
 * a wide window, as a sheet on a phone. `groupId` lists a title of the
 * Library, shown or not; without it, the game shown.
 */
export function openGuideSwitcher(
  control: HTMLElement | null,
  options: {
    from: string;
    groupId?: string;
    resume?: boolean;
    /** What it opens under on a wide window, when not the control itself (a button of two parts). */
    anchor?: Element | null;
  },
): void {
  opener = control;
  const box = (options.anchor ?? control)?.getBoundingClientRect();
  useGuideSwitcher.setState({
    open: true,
    from: options.from,
    at: box ? { left: box.left, top: box.top, bottom: box.bottom, width: box.width } : null,
    groupId: options.groupId ?? null,
    resume: options.resume ?? false,
  });
}

/** Closes the list; the control it was opened from gets the focus back unless told not to. */
export function closeGuideSwitcher(focusOpener = true): void {
  if (!useGuideSwitcher.getState().open) return;
  useGuideSwitcher.setState(CLOSED);
  const control = opener;
  opener = null;
  if (focusOpener && control?.isConnected) control.focus();
}

/** Whether the list is open from the control of this name. */
export function useGuideSwitcherOpen(from: string): boolean {
  return useGuideSwitcher((s) => s.open && s.from === from);
}
