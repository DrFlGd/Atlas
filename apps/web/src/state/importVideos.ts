import { pageVideosOf } from '@atlas/importer-api';
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import { VIDEO_QUALITY_LABELS, type VideoQuality } from './addingDefaults';
import {
  hostOf,
  loadPageVideoJobs,
  stoppedWithLeft,
  usePageVideos,
  type PageVideoItem,
  type PageVideoJob,
} from './pageVideos';
import { sizeWords } from './videoInfo';

/**
 * The videos an import's pages show, for its Videos tab (Importer only):
 * made from the pack alone, never from a site. Each video is a line of a
 * page of its own, "*Video:* [words](address)", as importers write a
 * video site's player (`pageVideos.ts` in MGImport), and a video the game
 * keeps is one of `videos.json` with the addresses the pages link to it by
 * (`pageLinks`). How the last download of each went comes from the jobs of
 * the pages' videos in Downloads, while they are listed.
 */

/** A video the game keeps, as the tab shows it. */
export interface KeptPageVideo {
  id: string;
  title: string;
  file: string | null;
  bytes: number | null;
  height: number | null;
  pageLinks: string[];
}

/** A video line of the pages: its address, its words, and how many pages show it. */
export interface PageVideoLine {
  url: string;
  words: string;
  pages: number;
}

/** Where a video of the pages stands. */
export type ImportVideoState = 'kept' | 'notKept' | 'notYet' | 'waiting' | 'downloading';

/** One video of the Videos tab. */
export interface ImportVideoRow {
  url: string;
  /** Its title once read, else the words of its link. */
  title: string;
  host: string;
  /** The pages that show it (0: a video kept whose line the pages show no more). */
  pages: number;
  state: ImportVideoState;
  kept: KeptPageVideo | null;
  /** The video of the last job of the game's videos that has it, while that job is listed. */
  item: PageVideoItem | null;
  /** Its last download again (another quality) did not work: the one kept stays. */
  againFailed: boolean;
}

/** A line that is a video of the page: "*Video:* [words](address)", alone on its line. */
const VIDEO_LINE = /^\*Video:\* \[((?:\\.|[^\]\\])*)\]\((https?:\/\/[^\s)]+)\)[ \t]*$/gmu;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The video lines of a pack's pages (`guides.json`), each address once, with how many pages show it. */
export function videoLinesOf(guides: unknown): PageVideoLine[] {
  if (!Array.isArray(guides)) return [];
  const found = new Map<string, PageVideoLine>();
  for (const guide of guides as unknown[]) {
    if (!isRecord(guide) || typeof guide.body !== 'string' || !guide.body.includes('*Video:*')) {
      continue;
    }
    const lines = [...guide.body.matchAll(VIDEO_LINE)].map(([, words = '', url = '']) => ({
      url,
      words: words.replace(/\\(.)/gu, '$1'),
    }));
    for (const link of pageVideosOf(lines)) {
      const before = found.get(link.url);
      if (before) before.pages++;
      else found.set(link.url, { ...link, pages: 1 });
    }
  }
  return [...found.values()];
}

/** The videos a pack keeps in place of its pages' links (`videos.json`, those with `pageLinks`). */
export function keptPageVideosOf(videos: unknown): KeptPageVideo[] {
  if (!Array.isArray(videos)) return [];
  return (videos as unknown[]).flatMap((video): KeptPageVideo[] => {
    if (!isRecord(video) || typeof video.id !== 'string' || !Array.isArray(video.pageLinks)) {
      return [];
    }
    const pageLinks = (video.pageLinks as unknown[]).filter(
      (link): link is string => typeof link === 'string',
    );
    if (pageLinks.length === 0) return [];
    const number = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
    return [
      {
        id: video.id,
        title: typeof video.title === 'string' ? video.title : video.id,
        file: typeof video.file === 'string' ? video.file : null,
        bytes: number(video.bytes),
        height: number(video.height),
        pageLinks,
      },
    ];
  });
}

/** The video of the newest job of `packId` that has `url`. */
function itemOf(
  jobs: readonly PageVideoJob[],
  packId: string,
  url: string,
): { item: PageVideoItem; job: PageVideoJob } | null {
  for (let at = jobs.length - 1; at >= 0; at--) {
    const job = jobs[at]!;
    if (job.packId !== packId) continue;
    const item = job.items.find((one) => one.url === url);
    if (item) return { item, job };
  }
  return null;
}

/**
 * The rows of the Videos tab: every video the pages show, then the videos
 * kept whose line the pages show no more; each with where it stands.
 */
export function importVideoRows(
  lines: readonly PageVideoLine[],
  kept: readonly KeptPageVideo[],
  jobs: readonly PageVideoJob[],
  packId: string,
): ImportVideoRow[] {
  const keptFor = (url: string) =>
    kept.find((video) => video.file !== null && video.pageLinks.includes(url)) ?? null;
  const row = (url: string, words: string, pages: number): ImportVideoRow => {
    const video = keptFor(url);
    const found = itemOf(jobs, packId, url);
    const item = found?.item ?? null;
    // Videos left by a job the person stopped wait for nothing: not downloaded yet.
    const going = item && found && !stoppedWithLeft(found.job) && found.job.state !== 'done';
    const state: ImportVideoState =
      going && item.state === 'downloading'
        ? 'downloading'
        : going && item.state === 'waiting'
          ? 'waiting'
          : video
            ? 'kept'
            : item?.state === 'notKept'
              ? 'notKept'
              : 'notYet';
    return {
      url,
      title: video?.title ?? item?.title ?? words,
      host: hostOf(url),
      pages,
      state,
      kept: video,
      item,
      againFailed: video !== null && item?.state === 'notKept' && item.again === true,
    };
  };
  const rows = lines.map((line) => row(line.url, line.words, line.pages));
  const listed = new Set(lines.map((line) => line.url));
  for (const video of kept) {
    if (!video.file || video.pageLinks.some((link) => listed.has(link))) continue;
    const url = video.pageLinks[0]!;
    listed.add(url);
    rows.push(row(url, video.title, 0));
  }
  return rows;
}

/** How many videos are kept, not kept, and not downloaded yet. */
export function videoCounts(rows: readonly ImportVideoRow[]): {
  kept: number;
  notKept: number;
  notYet: number;
} {
  return {
    kept: rows.filter((one) => one.state === 'kept').length,
    notKept: rows.filter((one) => one.state === 'notKept').length,
    notYet: rows.filter(
      (one) => one.state === 'notYet' || one.state === 'waiting' || one.state === 'downloading',
    ).length,
  };
}

/** The quality of a video kept, in words: "720p", from the height of its picture. */
export function keptQuality(video: Pick<KeptPageVideo, 'height'>): string | null {
  if (!video.height) return null;
  const quality = String(video.height) as VideoQuality;
  return Object.hasOwn(VIDEO_QUALITY_LABELS, quality)
    ? VIDEO_QUALITY_LABELS[quality]
    : `${video.height}p`;
}

/** The size of a video kept, in words. */
export const keptSize = (video: Pick<KeptPageVideo, 'bytes'>): string | null =>
  video.bytes ? sizeWords(video.bytes) : null;

// ---------------------------------------------------------------------------
// Read from the pack

/** What was read of a pack for its Videos tab. */
export interface ImportVideosRead {
  lines: PageVideoLine[];
  kept: KeptPageVideo[];
  /** Why the pack's pages could not be read. */
  error: string | null;
  /** When it was read (ms). */
  at: number;
}

export const useImportVideos = create<{ byId: Record<string, ImportVideosRead> }>()(() => ({
  byId: {},
}));

const reading = new Map<string, Promise<void>>();

/** A file of the pack, as JSON; null when it has none. */
async function packJson(packUrl: string, name: string): Promise<unknown> {
  const answer = await fetch(new URL(name, packUrl.endsWith('/') ? packUrl : `${packUrl}/`), {
    cache: 'no-store',
  });
  if (answer.status === 404) return null;
  if (!answer.ok) throw new Error(`${name} could not be read (${answer.status}).`);
  return (await answer.json()) as unknown;
}

/**
 * Reads the videos of a pack's pages and those it keeps, from its files
 * on this computer (`guides.json`, `videos.json`). One read at a time per
 * pack: a read asked while one goes on waits for it, then reads again.
 */
export function loadImportVideos(packId: string, packUrl: string): Promise<void> {
  const before = reading.get(packId) ?? Promise.resolve();
  const next = before.then(async () => {
    let read: ImportVideosRead;
    try {
      const [guides, videos] = await Promise.all([
        packJson(packUrl, 'guides.json'),
        packJson(packUrl, 'videos.json'),
      ]);
      read = {
        lines: videoLinesOf(guides),
        kept: keptPageVideosOf(videos),
        error: null,
        at: Date.now(),
      };
    } catch (error) {
      read = {
        lines: useImportVideos.getState().byId[packId]?.lines ?? [],
        kept: useImportVideos.getState().byId[packId]?.kept ?? [],
        error: error instanceof Error ? error.message : String(error),
        at: Date.now(),
      };
    }
    useImportVideos.setState((state) => ({ byId: { ...state.byId, [packId]: read } }));
  });
  reading.set(packId, next);
  void next.finally(() => {
    if (reading.get(packId) === next) reading.delete(packId);
  });
  return next;
}

/** The size of a video kept and its quality, in a few words: "720p, 21 MB". */
export function keptWords(video: KeptPageVideo): string {
  return [keptQuality(video), keptSize(video)].filter(Boolean).join(', ');
}

/** The rows of an import's videos, from what was read of its pack and the jobs of Downloads. */
export function useImportVideoRows(packId: string): ImportVideoRow[] | null {
  const read = useImportVideos((s) => s.byId[packId]);
  const jobs = usePageVideos((s) => s.jobs);
  useEffect(() => {
    void loadPageVideoJobs();
  }, []);
  return useMemo(
    () => (read ? importVideoRows(read.lines, read.kept, jobs, packId) : null),
    [read, jobs, packId],
  );
}
