import type { GuideContents, LoadedPack } from '@atlas/core';
import { packFolderOf } from '../desktop';
import { sourceOfEntry, isSourceHome, type GuideSource } from '../state/guideSources';
import { guidesOf } from '../state/guides';
import type { LoadedGame } from '../state/store';
import type { ReaderPlace } from './reader';

/** Addresses asked about for one view, at most (the shell looks at 2000). */
export const MAX_OFFLINE_ASKED = 400;

/**
 * What "Offline site" asks the game's offline copy for, for the view shown
 * in the reader: the addresses of the site that the view stands for, the
 * first the copy holds opening.
 *
 * - a page: its own address;
 * - a section's list of pages: the address of the page that leads it,
 *   then those of its pages, in the menu's order;
 * - a game's home (the landing page, the contents' top, "All pages"): the
 *   address of the site's home page of the game, then the addresses its
 *   imports started at;
 * - a search, the links to the map: none (no page of the site).
 */
export interface OfflineAsk {
  /** The pack folder of the game whose copy is asked (the source's own, for pages of another game). */
  packId: string;
  what: 'page' | 'section' | 'home' | 'none';
  urls: readonly string[];
}

/** What the menu says when the copy holds none of the addresses of the view, by the view's type. */
export const NOT_HELD: Record<OfflineAsk['what'], string> = {
  page: 'The offline site does not hold this page.',
  section: 'The offline site holds none of the pages of this section.',
  home: 'The offline site does not hold the home page of this game.',
  none: 'This view is not a page of the site. Open a page first.',
};

function packIdOf(game: LoadedGame, pack: LoadedPack | undefined): string {
  return packFolderOf((pack ?? game.pack).baseUrl.href) ?? game.entry.id;
}

/** The addresses an import of the pack started at, as its manifest records them. */
function startsOf(pack: LoadedPack): string[] {
  const source = (pack.manifest as { source?: { pages?: readonly { url?: unknown }[] } }).source;
  return (source?.pages ?? []).flatMap((page) => (typeof page.url === 'string' ? [page.url] : []));
}

/** The addresses of a section's pages, its leading page first, then in the menu's order, however deep. */
function sectionUrls(contents: GuideContents, sectionId: string): string[] {
  const urls: string[] = [];
  const lead = contents.leadPage(sectionId)?.source?.url;
  if (lead) urls.push(lead);
  const seen = new Set<string>();
  const walk = (id: string) => {
    if (seen.has(id) || urls.length >= MAX_OFFLINE_ASKED) return;
    seen.add(id);
    for (const entry of contents.items(id)) {
      if (entry.kind === 'page') {
        const url = entry.guide.source?.url;
        if (url && !urls.includes(url)) urls.push(url);
        walk(entry.guide.id);
      } else {
        walk(entry.section.id);
      }
    }
  };
  walk(sectionId);
  return urls.slice(0, MAX_OFFLINE_ASKED);
}

function homeAsk(game: LoadedGame, source: GuideSource | undefined): OfflineAsk {
  const pack = source?.pack ?? game.pack;
  const home = source ? source.home : guidesOf(game).contents.homePage();
  const urls = [home?.source?.url, ...startsOf(pack)].filter(
    (url, at, all): url is string => typeof url === 'string' && all.indexOf(url) === at,
  );
  return { packId: packIdOf(game, pack), what: 'home', urls: urls.slice(0, MAX_OFFLINE_ASKED) };
}

/** What "Offline site" asks the copy for at `place` (see {@link OfflineAsk}). */
export function offlineAskOf(
  game: LoadedGame,
  place: ReaderPlace,
  source: GuideSource | undefined,
): OfflineAsk {
  const { contents } = guidesOf(game);
  switch (place.kind) {
    case 'page': {
      if (isSourceHome(game, place.guideId)) {
        return homeAsk(game, sourceOfEntry(game, place.guideId) ?? source);
      }
      const url = contents.guide(place.guideId)?.source?.url;
      const owner = sourceOfEntry(game, place.guideId);
      return {
        packId: packIdOf(game, owner?.pack),
        what: 'page',
        urls: url ? [url] : [],
      };
    }
    case 'contents':
      if (place.sectionId) {
        const owner = sourceOfEntry(game, place.sectionId) ?? source;
        return {
          packId: packIdOf(game, owner?.pack),
          what: 'section',
          urls: sectionUrls(contents, place.sectionId),
        };
      }
      return homeAsk(game, source);
    case 'home':
    case 'all':
      return homeAsk(game, source);
    default:
      return { packId: packIdOf(game, source?.pack), what: 'none', urls: [] };
  }
}
