import { CaptionSearch, captionCuesOf, type CaptionCue, type CaptionTrack } from '@atlas/core';
import type { GuideEntry } from '@atlas/schema';
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { guidesOf, type ShownVideo } from './guides';
import type { LoadedGame } from './store';
import { seekVideo } from './videoPlayer';

/**
 * Search in what is said in the videos of a game's video guides (and of
 * the games read with it): their captions, read from the pack's WebVTT
 * files when a search first asks, once each, and kept while the app runs.
 * Rolling automatic captions count each line once (see `captions.ts` in
 * `@atlas/core`); the files are played as they are. A video's description
 * is its page's text, which the search of pages finds already.
 */

/** A video whose page can be opened, with its captions' files. */
export interface CaptionVideo {
  guide: GuideEntry;
  shown: ShownVideo;
}

/** A moment found in a video's captions, with its page. */
export interface CaptionResult extends CaptionVideo {
  /** Where to play from, in seconds. */
  start: number;
  snippet: string;
  marks: [number, number][];
}

/** The cues of each caption file read, by its address; an empty list for one that cannot be read. */
export const useCaptionTexts = create<{ cues: ReadonlyMap<string, readonly CaptionCue[]> }>()(
  () => ({ cues: new Map() }),
);

/** The most a caption file is read of, in characters (a pack keeps files of 16 MB at most). */
const MAX_CAPTION_CHARS = 16 << 20;

const loads = new Map<string, Promise<void>>();

/** Reads the caption files not read yet, each once; one that cannot be read has no words. */
export function loadCaptionTexts(urls: readonly string[]): Promise<void> {
  return Promise.all(
    urls.map((url) => {
      if (useCaptionTexts.getState().cues.has(url)) return Promise.resolve();
      let load = loads.get(url);
      if (!load) {
        load = readCues(url).then((cues) => {
          const next = new Map(useCaptionTexts.getState().cues);
          next.set(url, cues);
          useCaptionTexts.setState({ cues: next });
          loads.delete(url);
        });
        loads.set(url, load);
      }
      return load;
    }),
  ).then(() => undefined);
}

async function readCues(url: string): Promise<CaptionCue[]> {
  try {
    const response = await fetch(url);
    if (!response.ok) return [];
    const text = await response.text();
    return captionCuesOf(text.slice(0, MAX_CAPTION_CHARS));
  } catch {
    return [];
  }
}

/** The videos of the game's video guides whose page can be opened and that have captions. */
export function captionVideosOf(game: LoadedGame): CaptionVideo[] {
  const { contents, videos } = guidesOf(game);
  return [...videos.values()].flatMap((shown) => {
    const guide = shown.guideId ? contents.guide(shown.guideId) : undefined;
    return guide && contents.isPage(guide.id) && shown.subtitles.length > 0
      ? [{ guide, shown }]
      : [];
  });
}

const searches = new WeakMap<
  ReadonlyMap<string, readonly CaptionCue[]>,
  Map<string, CaptionSearch>
>();

/** A search over the captions read of these videos; built again once more files are read. */
function searchOf(
  videos: readonly CaptionVideo[],
  cues: ReadonlyMap<string, readonly CaptionCue[]>,
): CaptionSearch {
  const key = videos.map((video) => video.shown.video.id).join('\n');
  let known = searches.get(cues);
  if (!known) {
    known = new Map();
    searches.set(cues, known);
  }
  let search = known.get(key);
  if (!search) {
    const tracks: CaptionTrack[] = videos.flatMap(({ shown }) =>
      shown.subtitles.map((subtitle) => ({
        videoId: shown.video.id,
        cues: cues.get(subtitle.url) ?? [],
      })),
    );
    search = new CaptionSearch(tracks);
    known.set(key, search);
  }
  return search;
}

/**
 * The moments of the game's videos whose captions have the words looked
 * for, at most `limit`, in the order of the videos and each video's by
 * time. Asking reads the caption files not read yet.
 */
export function useCaptionHits(
  game: LoadedGame | null,
  query: string,
  limit = 50,
): CaptionResult[] {
  // The guides read with the game may change while it is shown: their videos follow.
  const guides = game ? guidesOf(game) : null;
  const videos = useMemo(() => (game && guides ? captionVideosOf(game) : []), [game, guides]);
  const asked = query.trim() !== '';
  useEffect(() => {
    if (!asked || videos.length === 0) return;
    void loadCaptionTexts(videos.flatMap(({ shown }) => shown.subtitles.map((s) => s.url)));
  }, [asked, videos]);
  const cues = useCaptionTexts((s) => s.cues);
  return useMemo(() => {
    if (!asked || videos.length === 0) return [];
    const byId = new Map(videos.map((video) => [video.shown.video.id, video]));
    return searchOf(videos, cues)
      .find(query, limit)
      .flatMap((hit) => {
        const video = byId.get(hit.videoId);
        return video
          ? [{ ...video, start: hit.start, snippet: hit.snippet, marks: hit.marks }]
          : [];
      });
  }, [asked, videos, cues, query, limit]);
}

/** Asks a video's player to play from a moment found in its captions (its page opened next). */
export function playFrom(result: CaptionResult): void {
  seekVideo(result.shown.video.id, Math.max(0, Math.floor(result.start)));
}
