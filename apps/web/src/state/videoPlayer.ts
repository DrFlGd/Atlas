import { momentOfTitle, startOf, type VideoMoment } from '@atlas/core';
import { create } from 'zustand';
import { notify } from './actions';
import { guidesOf, type ShownVideo } from './guides';
import type { LoadedGame } from './store';

/**
 * Playing a video of a video guide from a link to a moment of it (see
 * `videos.ts` in `@atlas/core`), from a location's card or a page: its
 * page opens, and its player starts at the moment. The player takes the
 * request once it is shown ({@link takeSeek}).
 */

interface SeekRequest {
  videoId: string;
  /** Where to start, in seconds. */
  at: number;
  /** Counts up, so the same moment asked again plays again. */
  seq: number;
}

export const useVideoSeek = create<{ request: SeekRequest | null }>()(() => ({ request: null }));

let seq = 0;

/** Where each video's player was last, by video id: for a link to "the moment shown now". */
export const usePlayerTimes = create<Record<string, number>>()(() => ({}));

/** The moment a video's player shows now, in whole seconds; null when it was not played here. */
export const playerTimeOf = (videoId: string): number | null =>
  usePlayerTimes.getState()[videoId] ?? null;

/** The video with this id, of the game or of a game read with it; null for none. */
export function shownVideo(game: LoadedGame, id: string): ShownVideo | null {
  return (
    guidesOf(game).videos.get(game.pack.currentId(id)) ?? guidesOf(game).videos.get(id) ?? null
  );
}

const pageVideos = new WeakMap<object, Map<string, ShownVideo>>();

/**
 * The video a page shows by a link to `href` (a video's `pageLinks`), of
 * the game or of a game read with it, when its file is here and this app
 * plays it; null otherwise: the page keeps its link then.
 */
export function pageVideoOf(game: LoadedGame, href: string): ShownVideo | null {
  const videos = guidesOf(game).videos;
  let byLink = pageVideos.get(videos);
  if (!byLink) {
    byLink = new Map();
    for (const shown of videos.values()) {
      const playable = shown.url !== null && shown.video.file?.toLowerCase().endsWith('.mp4');
      if (!playable) continue;
      for (const link of shown.video.pageLinks ?? [])
        if (!byLink.has(link)) byLink.set(link, shown);
    }
    pageVideos.set(videos, byLink);
  }
  return byLink.get(href) ?? null;
}

/** Asks the player of a video to start at a moment. */
export function seekVideo(videoId: string, at: number): void {
  useVideoSeek.setState({ request: { videoId, at, seq: ++seq } });
}

/** The request for this video's player, taken once; null when there is none. */
export function takeSeek(videoId: string): SeekRequest | null {
  const request = useVideoSeek.getState().request;
  if (request?.videoId !== videoId) return null;
  useVideoSeek.setState({ request: null });
  return request;
}

/**
 * Follows a link to a video, or to a moment of it (`moment` is the link's
 * title, as `momentOfTitle` reads it): its page opens at that moment; a
 * video with no page of its own, or whose file was not kept, opens on the
 * web.
 */
export function followVideoLink(
  game: LoadedGame,
  id: string,
  title: string | null | undefined,
  openPage: (guideId: string) => void,
): void {
  const shown = shownVideo(game, id);
  if (!shown) {
    notify('This video is not in this game any more.');
    return;
  }
  const moment: VideoMoment | null = momentOfTitle(title);
  if (shown.guideId) {
    seekVideo(shown.video.id, startOf(shown.video, moment));
    openPage(shown.guideId);
    return;
  }
  window.open(shown.video.source.url, '_blank', 'noopener,noreferrer');
}
