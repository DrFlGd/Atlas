import { momentWords, startOf, type LoadedPack, type VideoMoment } from '@atlas/core';
import type { GuideEntry, LinkTarget, Video } from '@atlas/schema';
import { create } from 'zustand';
import { useGuideLinks } from './guideLinks';
import { isVideoGuide } from './guideSources';
import { guidesOf, otherGuidesOf, type GameGuides, type ShownVideo } from './guides';
import { useOwnPages } from './ownPages';
import type { LoadedGame } from './store';

/**
 * The Videos section: every video of the game shown and of the wikis,
 * guides and video guides read with it (the sources of its title, see
 * `guideLinks.ts`), in two groups that are never mixed:
 *
 * - "Video guides": the videos of a video guide, added by its own link
 *   (a pack of videos, see `videoImport.ts`), each the video of one of its
 *   pages;
 * - "From the pages": the videos the pages of a wiki or guide show, kept
 *   with the game (`pageLinks`, see `pageVideos.ts`, or a page that names
 *   one by id), and the videos its pages link to that were not downloaded
 *   (a line of its own, "*Video:* [words](address)", as the readers write
 *   a video a page shows), which open on the web.
 *
 * Each video says the pages that show it, and the locations those pages
 * are linked to (with the moment of the video, where the link names one).
 * Worked out once for the game's guides as shown (see `guides.ts`).
 */

/** The two groups of the Videos section. */
export type VideoGroup = 'guides' | 'pages';

/** A location a page that shows a video is linked to, with the moment of the video, if any. */
export interface VideoPlace {
  locationId: string;
  name: string;
  moment: VideoMoment | null;
  /** "12:34 — The bridge" (see `momentWords` in core), or null for none. */
  momentWords: string | null;
  /** Where the moment starts, in seconds. */
  at: number;
}

/** One video as the Videos section lists it. */
export interface BrowsedVideo {
  /** The video's id, or `link:<address>` for a video a page links to that was not downloaded. */
  key: string;
  group: VideoGroup;
  title: string;
  /** The video as a page shows it; null for one a page links to that was not downloaded. */
  shown: ShownVideo | null;
  /** Its own page on the web. */
  url: string;
  /** The video site's name (or its host, where none is known). */
  site: string;
  /** Who made it, where the site says. */
  maker: string | null;
  /** How long it is, in seconds. */
  duration: number | null;
  /** Its still, where one was kept. */
  posterUrl: string | null;
  /** The day it was published (or read, where the site gives none), for newest first. */
  day: string | null;
  /** Its file is here and this app plays it. */
  playable: boolean;
  /** The pages that show it. */
  pages: GuideEntry[];
  /** The locations those pages are linked to. */
  places: VideoPlace[];
}

/** The videos of the game shown, in their groups, newest first. */
export interface GameVideos {
  guides: BrowsedVideo[];
  pages: BrowsedVideo[];
}

/** A line of a page that is a video it shows: "*Video:* [words](address)", alone on its line. */
const VIDEO_LINE =
  /^[ \t]*\*Video:\*[ \t]+\[((?:\\.|[^\]\\])*)\]\((https?:\/\/[^\s)]+)\)[ \t]*$/gmu;
/** A video named by id in a page's text (a picture or a link). */
const VIDEO_ID = /\]\(([a-z0-9][a-z0-9-]*:video:[A-Za-z0-9][A-Za-z0-9_.-]*)/gu;

/** The videos a page's text links to on lines of their own, with the words of each link. */
export function videoLinesOf(body: string): { url: string; words: string }[] {
  const found: { url: string; words: string }[] = [];
  for (const [, words = '', url = ''] of body.matchAll(VIDEO_LINE)) {
    found.push({ url, words: words.replace(/\\(.)/gu, '$1').trim() });
  }
  return found;
}

/** The ids of the videos a page's text names. */
export function videoIdsOf(body: string): string[] {
  return [...body.matchAll(VIDEO_ID)].map((match) => match[1]!);
}

/** The host of an address, without `www.`; the address when it has none. */
function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./u, '');
  } catch {
    return url;
  }
}

/** Whether a video's file is here and this app plays it (as `VideoPlayer` says). */
export const isPlayable = (shown: ShownVideo): boolean =>
  shown.url !== null && shown.video.file?.toLowerCase().endsWith('.mp4') === true;

/** Newest first; those without a day last, in the order they were found. */
function newestFirst(list: BrowsedVideo[]): BrowsedVideo[] {
  return list
    .map((video, index) => ({ video, index }))
    .sort((a, b) => {
      if (a.video.day && b.video.day && a.video.day !== b.video.day) {
        return a.video.day < b.video.day ? 1 : -1;
      }
      if (a.video.day && !b.video.day) return -1;
      if (!a.video.day && b.video.day) return 1;
      return a.index - b.index;
    })
    .map(({ video }) => video);
}

const known = new WeakMap<GameGuides, { choices: unknown; videos: GameVideos }>();

/** The videos of the game shown and of the sources read with it, in their groups. */
export function videosOf(game: LoadedGame): GameVideos {
  const guides = guidesOf(game);
  const links = useGuideLinks.getState();
  const choices = links.gameId === game.pack.manifest.gameId ? links.links.choices : {};
  const cached = known.get(guides);
  if (cached?.choices === choices) return cached.videos;
  const videos = workOut(game, guides, choices);
  known.set(guides, { choices, videos });
  return videos;
}

function workOut(
  game: LoadedGame,
  { contents, videos }: GameGuides,
  choices: Readonly<Record<string, { state: string; targets?: readonly LinkTarget[] }>>,
): GameVideos {
  // Which packs are video guides: the videos of those are "Video guides".
  const packs: LoadedPack[] = [game.pack, ...otherGuidesOf(game).map((other) => other.pack)];
  const videoGuide = new Set<string>();
  for (const pack of packs) {
    if (!isVideoGuide(pack)) continue;
    for (const video of pack.data.videos ?? []) videoGuide.add(video.id);
  }

  // What each page shows: by video id, and by the address of its link.
  const pagesById = new Map<string, GuideEntry[]>();
  const pagesByLink = new Map<string, GuideEntry[]>();
  const wordsByLink = new Map<string, string>();
  const add = (map: Map<string, GuideEntry[]>, key: string, page: GuideEntry) => {
    const list = map.get(key);
    if (!list) map.set(key, [page]);
    else if (!list.includes(page)) list.push(page);
  };
  for (const page of contents.pages()) {
    if (page.video) add(pagesById, page.video, page);
    const body = page.body;
    if (!body) continue;
    if (body.includes(':video:')) for (const id of videoIdsOf(body)) add(pagesById, id, page);
    if (body.includes('*Video:*')) {
      for (const { url, words } of videoLinesOf(body)) {
        add(pagesByLink, url, page);
        if (words && !wordsByLink.has(url)) wordsByLink.set(url, words);
      }
    }
  }

  // The locations each page is linked to, with a moment where one is named.
  const locations = game.pack.locations;
  const placesOf = (video: Video | null, pages: readonly GuideEntry[]): VideoPlace[] => {
    const out: VideoPlace[] = [];
    const seen = new Set<string>();
    for (const page of pages) {
      const choice = choices[page.id];
      if (choice?.state !== 'linked') continue;
      for (const target of choice.targets ?? []) {
        if (target.to !== 'location') continue;
        const location = locations.get(target.id);
        if (!location) continue;
        const moment: VideoMoment | null =
          video && page.video === video.id
            ? target.at !== undefined
              ? { at: target.at }
              : target.chapter !== undefined
                ? { chapter: target.chapter }
                : null
            : null;
        const key = `${target.id} ${JSON.stringify(moment)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          locationId: target.id,
          name: location.name,
          moment,
          momentWords: video && moment ? momentWords(video, moment) : null,
          at: video ? startOf(video, moment) : 0,
        });
      }
    }
    return out.sort((a, b) => a.at - b.at || a.name.localeCompare(b.name));
  };

  // The name of the video site of each host, from the videos kept.
  const siteOfHost = new Map<string, string>();
  for (const shown of videos.values()) {
    const host = hostOf(shown.video.source.url);
    if (!siteOfHost.has(host)) siteOfHost.set(host, shown.video.source.site);
    for (const link of shown.video.pageLinks ?? []) {
      if (!siteOfHost.has(hostOf(link))) siteOfHost.set(hostOf(link), shown.video.source.site);
    }
  }

  const group: GameVideos = { guides: [], pages: [] };
  const linked = new Set<string>();
  for (const shown of videos.values()) {
    const { video } = shown;
    const inGuide = videoGuide.has(video.id) || (shown.guideId !== null && !video.pageLinks);
    const pages = [...(pagesById.get(video.id) ?? [])];
    for (const link of video.pageLinks ?? []) {
      linked.add(link);
      for (const page of pagesByLink.get(link) ?? []) if (!pages.includes(page)) pages.push(page);
    }
    // A video of the pack that no page shows and no video guide has is none of either.
    if (!inGuide && pages.length === 0 && !video.pageLinks) continue;
    const browsed: BrowsedVideo = {
      key: video.id,
      group: inGuide ? 'guides' : 'pages',
      title: video.title,
      shown,
      url: video.source.url,
      site: video.source.site,
      maker: video.source.credit ?? null,
      duration: video.duration ?? null,
      posterUrl: shown.posterUrl,
      day: video.source.publishedOn ?? (video.source.readAt.slice(0, 10) || null),
      playable: isPlayable(shown),
      pages,
      places: placesOf(video, pages),
    };
    group[browsed.group].push(browsed);
  }
  // The videos pages link to that were not downloaded: each address once.
  for (const [url, pages] of pagesByLink) {
    if (linked.has(url)) continue;
    const host = hostOf(url);
    group.pages.push({
      key: `link:${url}`,
      group: 'pages',
      title: wordsByLink.get(url) ?? url,
      shown: null,
      url,
      site: siteOfHost.get(host) ?? host,
      maker: null,
      duration: null,
      posterUrl: null,
      day: null,
      playable: false,
      pages,
      places: placesOf(null, pages),
    });
  }
  return { guides: newestFirst(group.guides), pages: newestFirst(group.pages) };
}

/** Whether the game shown has any video, kept or still a link: the Videos section is shown then. */
export function hasVideos(game: LoadedGame | null): boolean {
  if (!game) return false;
  const videos = videosOf(game);
  return videos.guides.length > 0 || videos.pages.length > 0;
}

/** Whether the Videos section is shown for the game shown, as its sources load and change. */
export function useVideosSection(game: LoadedGame | null): boolean {
  useGuideLinks((s) => s.others);
  useOwnPages((s) => s.own);
  return hasVideos(game);
}

/** The sites of a list of videos, each once, by name. */
export function sitesOf(list: readonly BrowsedVideo[]): string[] {
  return [...new Set(list.map((video) => video.site))].sort((a, b) => a.localeCompare(b));
}

/** The videos of a list that match a search (title, maker or site) and a site (null for all). */
export function filterVideos(
  list: readonly BrowsedVideo[],
  query: string,
  site: string | null,
): BrowsedVideo[] {
  const words = query.toLocaleLowerCase().split(/\s+/u).filter(Boolean);
  return list.filter((video) => {
    if (site !== null && video.site !== site) return false;
    if (words.length === 0) return true;
    const text = [video.title, video.maker ?? '', video.site].join(' ').toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** What the Videos section shows: its group, search, site, and the video open, if any. */
export interface VideoBrowserState {
  /** The game the choices are of. */
  gameId: string | null;
  group: VideoGroup | null;
  query: string;
  site: string | null;
  /** The video open in the player (its key); null for the grid. */
  open: string | null;
}

export const useVideoBrowser = create<VideoBrowserState>()(() => ({
  gameId: null,
  group: null,
  query: '',
  site: null,
  open: null,
}));

/** The choices of the Videos section, for the game `gameId` (each game starts afresh). */
export function browserFor(gameId: string, state = useVideoBrowser.getState()): VideoBrowserState {
  return state.gameId === gameId
    ? state
    : { gameId, group: null, query: '', site: null, open: null };
}

/** Changes the choices of the Videos section of game `gameId`. */
export function setVideoBrowser(gameId: string, change: Partial<VideoBrowserState>): void {
  useVideoBrowser.setState({ ...browserFor(gameId), ...change, gameId });
}

/** Closes the video open in the Videos section; whether one was open (for Back). */
export function closeBrowsedVideo(): boolean {
  if (useVideoBrowser.getState().open === null) return false;
  useVideoBrowser.setState({ open: null });
  return true;
}
