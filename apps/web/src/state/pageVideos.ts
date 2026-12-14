import { loadPack } from '@atlas/core';
import type { PageVideoLink } from '@atlas/importer-api';
import {
  PACK_COLLECTIONS,
  checkPackIntegrity,
  type PackData,
  type Picture,
  type Video,
} from '@atlas/schema';
import { create } from 'zustand';
import {
  desktop,
  type ImportReport,
  type VideoDownloaded,
  type VideoLimits,
  type VideoProgress,
} from '../desktop';
import {
  VIDEO_CAPTIONS_LABELS,
  VIDEO_QUALITY_LABELS,
  captionLanguagesOf,
  usedAdding,
  type AddingDefaults,
  type VideoCaptions,
  type VideoQuality,
} from './addingDefaults';
import { applyListing } from './library';
import { notePackSaved, packTurn } from './packTurns';
import { SETTINGS, progressStore } from './services';
import { packWritten } from './shownGameRefresh';
import { useAtlas } from './store';
import {
  localIdOf,
  ownCaptionLanguages,
  sizeWords,
  sourceOf,
  videoInfoOf,
  type VideoInfo,
  type VideoSiteRules,
} from './videoInfo';

/**
 * The videos the pages of a game show from video sites (a video site's
 * player in a wiki's or a guide's page, which the importer writes as a
 * link to the video on a line of its own, `ImportSuccess.pageVideos`),
 * downloaded after a session, in the Importer, when the person asked for
 * them (step 3 of Add, "The pages' videos", or Settings, Adding):
 *
 * - once a session's pages are read, the videos its pages link to are a
 *   job of Downloads for their game, at the quality and with the captions
 *   of that import; a game's job takes in the videos of a later session;
 * - the job downloads one video at a time with the video tools (yt-dlp),
 *   under the video site's rules file (its identity, quality, captions,
 *   pause, size and speed limits), with the pause the site's file gives
 *   between videos, and can be paused, resumed and stopped;
 * - each video downloaded is kept with its game at once (its file, its
 *   captions and its picture, in `videos.json` with the addresses the
 *   pages link to it by, `pageLinks`), once for the game however many
 *   pages show it; the pages then show it in place of their link;
 * - a video that cannot be kept (removed, for members only, too large)
 *   stays a link, with why, in the job and the activity log; a site that
 *   asks whether the reader is a person, or for a sign-in, stops the job,
 *   and nothing more is asked of it until the person presses Try again.
 *
 * Nothing here answers a site's check, and nothing uses a browser's
 * cookies or sign-in. Jobs are kept on this device among the settings
 * (`pageVideoJobs`), so a job left when the app closed goes on after.
 */

/** How the videos of an import's pages are downloaded: as the person chose for that import. */
export interface PageVideoChoice {
  quality: VideoQuality;
  captions: VideoCaptions;
  /** The captions' languages, as written (`en, de`). */
  captionLanguages: string;
}

/** The choice of the settings adding uses now; null when the pages' videos are not downloaded. */
export function pageVideoChoice(
  used: Pick<
    AddingDefaults,
    'pageVideos' | 'videoQuality' | 'videoCaptions' | 'videoCaptionLanguages'
  > = usedAdding(),
): PageVideoChoice | null {
  if (!__ATLAS_DOWNLOADS__ || !used.pageVideos) return null;
  return {
    quality: used.videoQuality,
    captions: used.videoCaptions,
    captionLanguages: used.videoCaptionLanguages,
  };
}

/** One video of a job: the address the pages link to it by, and how it went. */
export interface PageVideoItem {
  url: string;
  /** The words of the link: the video's title or caption on the page. */
  words: string;
  state: 'waiting' | 'downloading' | 'kept' | 'notKept';
  /** Its title, once read. */
  title?: string;
  /** Its size, once kept. */
  bytes?: number;
  /** Why it was not kept, in plain words. */
  reason?: string;
  /** yt-dlp's own words (its error lines), for a video it could not read. */
  said?: string;
  /**
   * Download it again although the game keeps it, and put the new one in
   * place of the one kept (another quality, asked in the import's Videos
   * tab): the one kept stays until the new one is kept.
   */
  again?: boolean;
  /** The quality asked for this video, in place of the job's (the import's Videos tab). */
  quality?: VideoQuality;
}

export type PageVideoJobState = 'queued' | 'running' | 'paused' | 'stopped' | 'done';

/** The download of the videos a game's pages show. */
export interface PageVideoJob {
  id: string;
  packId: string;
  /** The game's title, when the job was made. */
  game: string;
  /** A page of the game, for the site it is listed with in Downloads. */
  page: string;
  choice: PageVideoChoice;
  items: PageVideoItem[];
  state: PageVideoJobState;
  /** Why it stopped: a site's refusal, the video tools not here. */
  reason?: string;
  /** yt-dlp's own words, for a job a site stopped. */
  said?: string;
  /** The job stopped because the video tools are not on this computer. */
  needsTools?: boolean;
  /**
   * Ended by the person's Stop with videos left to download: it stays
   * listed, and "Download the rest" downloads them (see {@link stopPageVideos}).
   */
  stopped?: boolean;
  createdAt: string;
  finishedAt?: string;
}

/** The most jobs kept, and videos in one job. */
export const MAX_PAGE_VIDEO_JOBS = 100;
export const MAX_JOB_VIDEOS = 2000;
/** The most of yt-dlp's own words a video or a job keeps. */
const MAX_SAID = 600;
/** The pause between two videos when a site's file gives none, in seconds. */
const DEFAULT_PAUSE = 5;

interface PageVideosState {
  jobs: PageVideoJob[];
  loaded: boolean;
  /** How far the video being downloaded is. */
  progress: VideoProgress | null;
  /** The seconds left of the pause before the next video. */
  pausing: number | null;
}

export const usePageVideos = create<PageVideosState>()(() => ({
  jobs: [],
  loaded: false,
  progress: null,
  pausing: null,
}));

const get = usePageVideos.getState;
const set = usePageVideos.setState;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

// ---------------------------------------------------------------------------
// The words

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

/** The host of an address, without `www.`; the address itself when it is none. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./u, '');
  } catch {
    return url;
  }
}

/** The quality and captions of a job, in a few words: "720p, the maker’s own captions (en)". */
export function choiceWords(choice: PageVideoChoice): string {
  const captions =
    choice.captions === 'none'
      ? 'no captions'
      : `captions: ${VIDEO_CAPTIONS_LABELS[choice.captions].toLowerCase()} (${choice.captionLanguages})`;
  return `${VIDEO_QUALITY_LABELS[choice.quality]}, ${captions}`;
}

/** What a job holds and how far it is, in one line: "2 of 3 videos kept, 1 not kept". */
export function jobLine(job: Pick<PageVideoJob, 'items'>): string {
  const kept = job.items.filter((item) => item.state === 'kept').length;
  const notKept = job.items.filter((item) => item.state === 'notKept').length;
  const all = job.items.length;
  return `${kept} of ${plural(all, 'video', 'videos')} kept${notKept > 0 ? `, ${notKept} not kept` : ''}`;
}

/** The videos of a job not downloaded yet. */
export const videosLeft = (job: Pick<PageVideoJob, 'items'>): number =>
  job.items.filter((item) => item.state === 'waiting' || item.state === 'downloading').length;

/** A job the person stopped with videos left: listed until removed, with "Download the rest". */
export const stoppedWithLeft = (job: Pick<PageVideoJob, 'state' | 'stopped' | 'items'>): boolean =>
  job.state === 'done' && job.stopped === true && videosLeft(job) > 0;

/** A job's state, in a word or two, for its row. */
export function jobStateWords(
  job: Pick<PageVideoJob, 'state' | 'reason' | 'stopped' | 'items'>,
): string {
  if (stoppedWithLeft(job)) {
    const kept = job.items.filter((item) => item.state === 'kept').length;
    return `Stopped: ${kept.toLocaleString('en')} of ${job.items.length.toLocaleString('en')} kept`;
  }
  switch (job.state) {
    case 'queued':
      return 'Waits its turn';
    case 'running':
      return 'Downloading';
    case 'paused':
      return 'Paused';
    case 'stopped':
      return job.reason ?? 'Stopped';
    case 'done':
      return 'Done';
  }
}

// ---------------------------------------------------------------------------
// The pack (pure)

/**
 * The videos a page links to that a job takes: each address once, those
 * already in the job left out; at most {@link MAX_JOB_VIDEOS} in a job.
 */
export function newItems(
  before: readonly PageVideoItem[],
  links: readonly PageVideoLink[],
): PageVideoItem[] {
  const seen = new Set(before.map((item) => item.url));
  const added: PageVideoItem[] = [];
  for (const link of links) {
    if (seen.has(link.url) || before.length + added.length >= MAX_JOB_VIDEOS) continue;
    seen.add(link.url);
    added.push({ url: link.url, words: link.words, state: 'waiting' });
  }
  return added;
}

/** The video of a pack the pages show in place of a link to `url`, with its file; else null. */
export function keptFor(videos: readonly Video[], url: string): Video | null {
  return videos.find((video) => video.file && video.pageLinks?.includes(url)) ?? null;
}

/**
 * A pack an importer wrote again, with the videos its pages show in place
 * of their links (`pageLinks`) that the pack had before and the new one
 * does not, and their pictures: the app downloaded those, not the
 * importer, so a page read again keeps them. Unchanged when there are none.
 */
export function withPageVideosKept(pack: PackData, before: PackData | null): PackData {
  const kept = (before?.videos ?? []).filter((video) => video.pageLinks);
  if (kept.length === 0) return pack;
  const videos = pack.videos ?? [];
  const ids = new Set(videos.map((video) => video.id));
  const links = new Set(videos.flatMap((video) => video.pageLinks ?? []));
  const carried = kept.filter(
    (video) => !ids.has(video.id) && !(video.pageLinks ?? []).some((link) => links.has(link)),
  );
  if (carried.length === 0) return pack;
  const pictures = pack.pictures ?? [];
  const pictureIds = new Set(pictures.map((picture) => picture.id));
  const posters = (before?.pictures ?? []).filter(
    (picture) =>
      !pictureIds.has(picture.id) && carried.some((video) => video.poster === picture.id),
  );
  // A video whose picture the pack has no more keeps no picture.
  const named = new Set([...pictureIds, ...posters.map((picture) => picture.id)]);
  const shown = carried.map((video) => {
    if (!video.poster || named.has(video.poster)) return video;
    const { poster: _gone, ...rest } = video;
    return rest;
  });
  return {
    ...pack,
    videos: [...videos, ...shown],
    pictures: [...pictures, ...posters],
  };
}

/** A local name for a video's files no other video or picture of the pack has, not even by case. */
export function freeLocal(id: string, pack: Pick<PackData, 'videos' | 'pictures'>): string {
  const taken = new Set([
    ...(pack.videos ?? []).flatMap((video) =>
      [video.file, ...(video.subtitles ?? []).map((one) => one.file)]
        .filter((file): file is string => file !== undefined)
        .map((file) =>
          file
            .replace(/^videos\//u, '')
            .split('.')[0]!
            .toLowerCase(),
        ),
    ),
    ...(pack.videos ?? []).map((video) => video.id.split(':').pop()!.toLowerCase()),
    ...(pack.pictures ?? []).map((picture) => picture.id.split(':').pop()!.toLowerCase()),
  ]);
  const base = localIdOf(id).slice(0, 50);
  const free = (name: string) =>
    !taken.has(name.toLowerCase()) && !taken.has(`${name.toLowerCase()}-poster`);
  if (free(base)) return base;
  for (let n = 2; n < 10_000; n++) if (free(`${base}-${n}`)) return `${base}-${n}`;
  return `${base}-${Date.now().toString(36)}`;
}

/** What a download gives a pack: its video, its picture, and the files to move where. */
export interface KeptParts {
  video: Video;
  picture: Picture | null;
  moves: { staged: string; file: string; to: string }[];
}

/**
 * The video, picture and files a pack keeps of one download of a video a
 * page shows at `url`: its file, its captions (an automatic one marked
 * so, where automatic ones were asked for), its picture for the person's
 * own use, and the address the pages link to it by.
 */
export function keptParts(
  pack: Pick<PackData, 'manifest' | 'videos' | 'pictures'>,
  site: Pick<VideoSiteRules, 'site' | 'licence'>,
  got: Pick<VideoDownloaded, 'staged' | 'files' | 'info'>,
  info: VideoInfo,
  url: string,
  automaticAsked: boolean,
  readAt: string,
): KeptParts | null {
  if (!got.files.video) return null;
  const gameId = pack.manifest.gameId;
  const local = freeLocal(info.id, pack);
  const moves = [{ staged: got.staged, file: got.files.video, to: `videos/${local}.mp4` }];
  const own = automaticAsked ? ownCaptionLanguages(got.info) : null;
  const subtitles = got.files.subtitles.flatMap(([file, language]) => {
    if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8}){0,3}$/u.test(language)) return [];
    const to = `videos/${local}.${localIdOf(language)}.vtt`;
    moves.push({ staged: got.staged, file, to });
    return [
      { file: to, language, ...(own !== null && !own.has(language) ? { automatic: true } : {}) },
    ];
  });
  const posterId = `${gameId}:picture:${local}-poster`;
  const picture: Picture | null = got.files.thumbnail
    ? {
        id: posterId,
        file: `pictures/${local}-poster.jpg`,
        caption: info.title,
        ...(info.uploader ? { credit: info.uploader.slice(0, 500) } : {}),
        source: info.url,
        // A video's picture is kept for the person's own use, as the video is.
        shareable: false,
      }
    : null;
  if (picture && got.files.thumbnail) {
    moves.push({ staged: got.staged, file: got.files.thumbnail, to: picture.file });
  }
  const video: Video = {
    id: `${gameId}:video:${local}`,
    title: info.title,
    file: `videos/${local}.mp4`,
    bytes: got.files.bytes,
    ...(info.duration !== null ? { duration: info.duration } : {}),
    ...(info.width ? { width: Math.round(info.width) } : {}),
    ...(info.height ? { height: Math.round(info.height) } : {}),
    ...(picture ? { poster: posterId } : {}),
    ...(info.chapters.length > 0 ? { chapters: info.chapters } : {}),
    ...(subtitles.length > 0 ? { subtitles: subtitles.slice(0, 20) } : {}),
    source: sourceOf(site, info, readAt),
    pageLinks: [url],
  };
  return { video, picture, moves };
}

/** The pack's videos and pictures with a video kept (or an address added to one already there). */
export function packWithVideo(
  pack: Pick<PackData, 'videos' | 'pictures'>,
  parts: { video: Video; picture: Picture | null },
): { videos: Video[]; pictures: Picture[] } {
  return {
    videos: [...(pack.videos ?? []).filter((video) => video.id !== parts.video.id), parts.video],
    pictures: parts.picture
      ? [...(pack.pictures ?? []).filter((one) => one.id !== parts.picture!.id), parts.picture]
      : [...(pack.pictures ?? [])],
  };
}

/**
 * The pack's videos and pictures with a video downloaded again (another
 * quality) in place of `before`, the one kept for the same address: under
 * the same id, with every address the pages link to it by, and the files
 * of the one kept before to remove once the new ones are kept (its file,
 * its captions, and its picture when the new download brought one).
 */
export function replacedParts(
  pack: Pick<PackData, 'videos' | 'pictures'>,
  before: Video,
  parts: { video: Video; picture: Picture | null },
): { video: Video; videos: Video[]; pictures: Picture[] | null; remove: string[] } {
  const { poster: _poster, ...fresh } = parts.video;
  const poster = parts.picture ? parts.picture.id : before.poster;
  const video: Video = {
    ...fresh,
    id: before.id,
    ...(poster ? { poster } : {}),
    pageLinks: [...new Set([...(before.pageLinks ?? []), ...(parts.video.pageLinks ?? [])])].slice(
      0,
      20,
    ),
  };
  const videos = (pack.videos ?? []).map((one) => (one.id === before.id ? video : one));
  const others = videos.filter((one) => one.id !== before.id);
  // The picture of the one kept before goes when the new one brought its own and no other video shows it.
  const oldPoster =
    parts.picture && before.poster && !others.some((one) => one.poster === before.poster)
      ? ((pack.pictures ?? []).find((picture) => picture.id === before.poster) ?? null)
      : null;
  const pictures =
    parts.picture || oldPoster
      ? [
          ...(pack.pictures ?? []).filter(
            (picture) => picture.id !== oldPoster?.id && picture.id !== parts.picture?.id,
          ),
          ...(parts.picture ? [parts.picture] : []),
        ]
      : null;
  const named = new Set(
    [video, ...others].flatMap((one) => [
      one.file,
      ...(one.subtitles ?? []).map((subtitle) => subtitle.file),
    ]),
  );
  for (const picture of pictures ?? pack.pictures ?? []) named.add(picture.file);
  const remove = [
    before.file,
    ...(before.subtitles ?? []).map((subtitle) => subtitle.file),
    oldPoster?.file,
  ].filter((file): file is string => typeof file === 'string' && !named.has(file));
  return { video, videos, pictures, remove: [...new Set(remove)] };
}

/** A video's details from a download, else what the page's link says of it. */
function infoOfDownload(got: Pick<VideoDownloaded, 'info'>, item: PageVideoItem): VideoInfo {
  try {
    const read = got.info ? videoInfoOf(JSON.parse(got.info)) : null;
    if (read) return read;
  } catch {
    // The page's words, then.
  }
  return {
    id: localIdOf(item.url.replace(/^https?:\/\//u, '')),
    title: item.words,
    url: item.url,
    duration: null,
    uploader: null,
    uploaderUrl: null,
    publishedOn: null,
    description: '',
    chapters: [],
    width: null,
    height: null,
    formats: [],
  };
}

// ---------------------------------------------------------------------------
// Kept on this device

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const JOB_STATES = new Set<unknown>(['queued', 'running', 'paused', 'stopped', 'done']);
const ITEM_STATES = new Set<unknown>(['waiting', 'downloading', 'kept', 'notKept']);

/** A video of a job as it was kept, when it can be read. */
function keptItem(value: unknown): PageVideoItem | null {
  if (!isRecord(value) || typeof value.url !== 'string' || typeof value.words !== 'string') {
    return null;
  }
  if (!ITEM_STATES.has(value.state)) return null;
  const { again, quality, ...rest } = value as unknown as PageVideoItem;
  const item: PageVideoItem = {
    ...rest,
    ...(again === true ? { again } : {}),
    ...(typeof quality === 'string' && Object.hasOwn(VIDEO_QUALITY_LABELS, quality)
      ? { quality }
      : {}),
  };
  // A video being downloaded when the app closed waits again.
  return item.state === 'downloading' ? { ...item, state: 'waiting' } : item;
}

/** The jobs as they were kept, those that can be read; anything else is left out. */
export function keptPageVideoJobs(value: unknown): PageVideoJob[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((job: unknown): job is Record<string, unknown> => {
      if (!isRecord(job) || !isRecord(job.choice)) return false;
      const choice = job.choice;
      return (
        typeof job.id === 'string' &&
        typeof job.packId === 'string' &&
        typeof job.game === 'string' &&
        typeof job.page === 'string' &&
        typeof job.createdAt === 'string' &&
        JOB_STATES.has(job.state) &&
        typeof choice.quality === 'string' &&
        Object.hasOwn(VIDEO_QUALITY_LABELS, choice.quality) &&
        typeof choice.captions === 'string' &&
        Object.hasOwn(VIDEO_CAPTIONS_LABELS, choice.captions) &&
        typeof choice.captionLanguages === 'string' &&
        captionLanguagesOf(choice.captionLanguages).length > 0 &&
        Array.isArray(job.items)
      );
    })
    .slice(0, MAX_PAGE_VIDEO_JOBS)
    .map((kept) => {
      const job = kept as unknown as PageVideoJob;
      return {
        ...job,
        // A job that was downloading when the app closed waits its turn again.
        state: job.state === 'running' ? 'queued' : job.state,
        items: (job.items as unknown[])
          .flatMap((item) => {
            const read = keptItem(item);
            return read ? [read] : [];
          })
          .slice(0, MAX_JOB_VIDEOS),
      };
    });
}

/** Reads the jobs kept on this device, once; a job left when the app closed goes on. */
export async function loadPageVideoJobs(): Promise<void> {
  if (get().loaded || !__ATLAS_DOWNLOADS__) return;
  let jobs: PageVideoJob[] = [];
  try {
    jobs = keptPageVideoJobs(await progressStore().getSetting(SETTINGS.pageVideoJobs));
  } catch {
    // None kept.
  }
  if (get().loaded) return;
  set({ jobs, loaded: true });
  if (jobs.some((job) => job.state === 'queued')) void runPageVideos();
}

let keeping = Promise.resolve();

/** Keeps the jobs as they are now, one write after another. */
function keepJobs(): Promise<void> {
  keeping = keeping
    .then(() => progressStore().putSetting(SETTINGS.pageVideoJobs, get().jobs))
    .catch(() => undefined);
  return keeping;
}

function updateJob(id: string, patch: Partial<PageVideoJob>): void {
  set({ jobs: get().jobs.map((job) => (job.id === id ? { ...job, ...patch } : job)) });
  void keepJobs();
}

function updateItem(id: string, url: string, patch: Partial<PageVideoItem>): void {
  set({
    jobs: get().jobs.map((job) =>
      job.id === id
        ? {
            ...job,
            items: job.items.map((item) => (item.url === url ? { ...item, ...patch } : item)),
          }
        : job,
    ),
  });
  void keepJobs();
}

const jobOf = (id: string) => get().jobs.find((job) => job.id === id) ?? null;

/** A line of the activity log about the videos of a game's pages. */
function log(packId: string, message: string, notKept = false): void {
  const entry: ImportReport = {
    importerId: null,
    outcome: notKept ? 'page-video-not-kept' : 'page-videos',
    packId,
    message,
  };
  desktop?.importWindow.report(entry).catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Steps

/**
 * After a session: the videos the pages of `packId` link to become a job
 * of Downloads, at the quality and with the captions of `choice`, and the
 * job starts when it is its turn. A job of the game that has not ended
 * takes them in, with this choice for those not downloaded yet.
 */
export async function queuePageVideos(
  packId: string,
  game: string,
  page: string,
  links: readonly PageVideoLink[],
  choice: PageVideoChoice,
): Promise<void> {
  if (!__ATLAS_DOWNLOADS__ || !desktop || links.length === 0) return;
  await loadPageVideoJobs();
  const open = openJobOf(packId);
  if (open) {
    const added = newItems(open.items, links);
    if (added.length === 0 && open.state !== 'stopped') return;
    replaceJob({
      ...open,
      items: [...open.items, ...added],
      choice,
      ...(open.state === 'paused' || open.state === 'running' ? {} : { state: 'queued' }),
    });
    if (added.length > 0) {
      log(
        packId,
        `${plural(added.length, 'more video', 'more videos')} the pages show to download, ${choiceWords(choice)}`,
      );
    }
  } else {
    const items = newItems([], links);
    addJob(packId, game, page, choice, items);
    log(
      packId,
      `Queued ${plural(items.length, 'video', 'videos')} the pages show, ${choiceWords(choice)}`,
    );
  }
  void runPageVideos();
}

/**
 * The job of a game that has not ended, or that the person stopped with
 * videos left: a game's videos asked later join it.
 */
function openJobOf(packId: string): PageVideoJob | null {
  return (
    get().jobs.find(
      (job) => job.packId === packId && (job.state !== 'done' || stoppedWithLeft(job)),
    ) ?? null
  );
}

/** A job as it is now, in place of the one with its id, back in the queue's run when it was stopped. */
function replaceJob(job: PageVideoJob): void {
  const { stopped: _stopped, finishedAt: _at, ...rest } = job;
  const next: PageVideoJob = job.state === 'done' ? { ...rest, state: 'queued' } : job;
  set({ jobs: get().jobs.map((one) => (one.id === job.id ? next : one)) });
  void keepJobs();
}

/** A new job, last in the list; the oldest jobs that are over make room. */
function addJob(
  packId: string,
  game: string,
  page: string,
  choice: PageVideoChoice,
  items: PageVideoItem[],
): void {
  const job: PageVideoJob = {
    id: `pv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    packId,
    game,
    page,
    choice,
    items,
    state: 'queued',
    createdAt: new Date().toISOString(),
  };
  const jobs = [...get().jobs, job];
  while (jobs.length > MAX_PAGE_VIDEO_JOBS) {
    const over = jobs.findIndex((one) => one.state === 'done' && !stoppedWithLeft(one));
    jobs.splice(over >= 0 ? over : 0, 1);
  }
  set({ jobs });
  void keepJobs();
}

/** A video an import's Videos tab asks for: one not kept yet, or one kept to download again. */
export interface WantedVideo {
  url: string;
  words: string;
  /** The game keeps it: the new download takes its place once kept. */
  again?: boolean;
}

/**
 * The import's Videos tab: downloads the videos asked, at `quality`, as
 * the job of the game's videos in Downloads (one at a time, under each
 * video site's rules file), whether or not the pages' videos were asked
 * for when the pages were read. A video the game keeps is downloaded
 * again and takes the place of the one kept once it is kept; if the new
 * download fails, the one kept stays. The captions are those Settings,
 * Adding gives.
 */
export async function queueImportVideos(
  packId: string,
  game: string,
  page: string,
  wanted: readonly WantedVideo[],
  quality: VideoQuality,
  used: Pick<AddingDefaults, 'videoCaptions' | 'videoCaptionLanguages'> = usedAdding(),
): Promise<void> {
  if (!__ATLAS_DOWNLOADS__ || !desktop || wanted.length === 0) return;
  await loadPageVideoJobs();
  const open = openJobOf(packId);
  const asked = (video: WantedVideo): PageVideoItem => ({
    url: video.url,
    words: video.words,
    state: 'waiting',
    quality,
    ...(video.again ? { again: true } : {}),
  });
  const items = [...(open?.items ?? [])];
  let count = 0;
  for (const video of wanted) {
    const at = items.findIndex((item) => item.url === video.url);
    if (at >= 0) {
      // Being downloaded now: it is left as it is.
      if (items[at]!.state === 'downloading') continue;
      items[at] = asked(video);
    } else {
      if (items.length >= MAX_JOB_VIDEOS) continue;
      items.push(asked(video));
    }
    count++;
  }
  if (count === 0) return;
  if (open) {
    replaceJob({
      ...open,
      items,
      ...(open.state === 'paused' || open.state === 'running' ? {} : { state: 'queued' }),
    });
  } else {
    addJob(
      packId,
      game,
      page,
      {
        quality,
        captions: used.videoCaptions,
        captionLanguages: used.videoCaptionLanguages,
      },
      items,
    );
  }
  const again = wanted.filter((video) => video.again).length;
  log(
    packId,
    again === wanted.length
      ? `Queued ${plural(count, 'video', 'videos')} to download again at ${VIDEO_QUALITY_LABELS[quality]}`
      : `Queued ${plural(count, 'video', 'videos')} the pages show, ${VIDEO_QUALITY_LABELS[quality]}`,
  );
  void runPageVideos();
}

/** Pause: the video being downloaded stops and waits again; the job keeps its place for Resume. */
export function pausePageVideos(id: string): void {
  const job = jobOf(id);
  if (!job || (job.state !== 'running' && job.state !== 'queued')) return;
  const running = job.state === 'running';
  updateJob(id, { state: 'paused' });
  if (running) void desktop?.videos.stop().catch(() => undefined);
  log(job.packId, 'Paused');
}

/** Resume, or Try again: the videos not kept for a reason that may pass are tried again. */
export function resumePageVideos(id: string, again = false): void {
  const job = jobOf(id);
  if (!job || job.state === 'running' || job.state === 'queued') return;
  const items = again
    ? job.items.map((item) =>
        item.state === 'notKept'
          ? {
              url: item.url,
              words: item.words,
              state: 'waiting' as const,
              ...(item.again ? { again: true } : {}),
              ...(item.quality ? { quality: item.quality } : {}),
            }
          : item,
      )
    : job.items;
  const {
    reason: _reason,
    said: _said,
    needsTools: _tools,
    finishedAt: _at,
    stopped: _stopped,
    ...rest
  } = job;
  set({
    jobs: get().jobs.map((one) => (one.id === id ? { ...rest, items, state: 'queued' } : one)),
  });
  void keepJobs();
  log(job.packId, again ? 'Trying again' : 'Resumed');
  void runPageVideos();
}

/** Stop: the job ends; the videos kept stay, the others stay links. */
export function stopPageVideos(id: string): void {
  const job = jobOf(id);
  if (!job || job.state === 'done') return;
  const running = job.state === 'running';
  // The video being downloaded waits again, with the others left, for "Download the rest".
  const items = job.items.map((item) =>
    item.state === 'downloading' ? { ...item, state: 'waiting' as const } : item,
  );
  const left = videosLeft({ items }) > 0;
  updateJob(id, {
    state: 'done',
    items,
    finishedAt: new Date().toISOString(),
    ...(left ? { stopped: true } : {}),
  });
  if (running) void desktop?.videos.stop().catch(() => undefined);
  log(job.packId, `Stopped: ${jobLine(job)}; the others stay links`);
}

/** Takes a job that is over off the list. */
export function forgetPageVideos(id: string): void {
  const job = jobOf(id);
  if (!job || job.state === 'running' || job.state === 'queued') return;
  set({ jobs: get().jobs.filter((one) => one.id !== id) });
  void keepJobs();
}

// ---------------------------------------------------------------------------
// The run: one video at a time

/** Steps of adding videos (a video guide) that use the video tools hold the jobs between videos. */
let holds = 0;
/** A video of a job is being downloaded now. */
let downloading = false;
let running = false;

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/**
 * Holds the jobs after the video they download now, for steps that need
 * the video tools (reading a video guide): resolves once no video of a
 * job is in hand, with the way to let them go on.
 */
export async function holdPageVideos(): Promise<() => void> {
  holds++;
  while (downloading) await wait(200);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds = Math.max(0, holds - 1);
    if (holds === 0) void runPageVideos();
  };
}

/** The sites whose videos the app reads, and the tools, as they are when a video's turn comes. */
export interface PageVideoServices {
  videoSite: (url: string) => Promise<VideoSiteRules | null>;
  limits: (site: VideoSiteRules, choice: PageVideoChoice) => VideoLimits;
  toolsReady: () => Promise<boolean>;
}

let services: PageVideoServices | null = null;

/** Set once by the steps of adding (`importing.ts`), which know the importers and the sites. */
export function setPageVideoServices(given: PageVideoServices): void {
  services = given;
}

/** Downloads the videos of the jobs waiting their turn, one at a time, until none is left. */
export async function runPageVideos(): Promise<void> {
  if (running || !__ATLAS_DOWNLOADS__ || !desktop) return;
  running = true;
  try {
    for (;;) {
      if (holds > 0) return;
      const job = get().jobs.find((one) => one.state === 'queued' || one.state === 'running');
      if (!job) return;
      await runJob(job.id);
    }
  } finally {
    running = false;
    set({ progress: null, pausing: null });
  }
}

async function runJob(id: string): Promise<void> {
  const shell = desktop;
  const given = services;
  const job = jobOf(id);
  if (!shell || !job) return;
  if (!given || !(await given.toolsReady())) {
    updateJob(id, {
      state: 'stopped',
      needsTools: true,
      reason:
        'The video tools are not on this computer yet. Press Get video tools, then Try again.',
    });
    log(job.packId, 'Stopped: the video tools are not on this computer yet', true);
    return;
  }
  updateJob(id, { state: 'running' });
  let first = true;
  for (;;) {
    const now = jobOf(id);
    if (now?.state !== 'running' || holds > 0) {
      if (now?.state === 'running') updateJob(id, { state: 'queued' });
      return;
    }
    const item = now.items.find((one) => one.state === 'waiting');
    if (!item) break;
    const site = await given.videoSite(item.url);
    if (!site) {
      const reason = `No site rules file with a video part names ${hostOf(item.url)}, so it was not downloaded. It stays a link.`;
      updateItem(id, item.url, { state: 'notKept', reason });
      log(now.packId, `Not kept “${item.words}” (${hostOf(item.url)}): ${reason}`, true);
      continue;
    }
    // Kept already for the game (another page showed it): nothing is asked of the site,
    // unless the person asked for it again (another quality, from the import's Videos tab).
    const already = item.again ? null : await keptAlready(now.packId, item.url);
    if (already) {
      updateItem(id, item.url, {
        state: 'kept',
        title: already.title,
        ...(already.bytes !== undefined ? { bytes: already.bytes } : {}),
      });
      continue;
    }
    if (!first) {
      const seconds = site.limits.pause ?? DEFAULT_PAUSE;
      for (let left = seconds; left > 0; left--) {
        if (jobOf(id)?.state !== 'running') break;
        set({ pausing: left });
        await wait(1000);
      }
      set({ pausing: null });
      if (jobOf(id)?.state !== 'running') continue;
    }
    first = false;
    const choice = item.quality ? { ...now.choice, quality: item.quality } : now.choice;
    await downloadOne(id, item, site, given.limits(site, choice), shell);
  }
  const done = jobOf(id);
  if (done?.state !== 'running') return;
  updateJob(id, { state: 'done', finishedAt: new Date().toISOString() });
  log(done.packId, `Done: ${jobLine(done)}`);
}

/** The video of the game already kept for the address, when there is one. */
async function keptAlready(packId: string, url: string): Promise<Video | null> {
  const listed = useAtlas.getState().library?.packs.find((pack) => pack.id === packId);
  if (!listed) return null;
  try {
    return keptFor((await loadPack(listed.url)).data.videos ?? [], url);
  } catch {
    return null;
  }
}

async function downloadOne(
  id: string,
  item: PageVideoItem,
  site: VideoSiteRules,
  limits: VideoLimits,
  shell: NonNullable<typeof desktop>,
): Promise<void> {
  const packId = jobOf(id)!.packId;
  updateItem(id, item.url, { state: 'downloading' });
  set({ progress: null });
  downloading = true;
  const poll = window.setInterval(() => {
    void shell.videos.progress().then(
      (progress) => {
        if (downloading) set({ progress });
      },
      () => undefined,
    );
  }, 500);
  let got: VideoDownloaded;
  try {
    got = await shell.videos.download(item.url, limits);
  } catch (error) {
    const message = errorText(error);
    // Another step has the video tools now: this video waits its turn again.
    if (/being read already/iu.test(message)) {
      updateItem(id, item.url, { state: 'waiting' });
      await wait(2000);
      return;
    }
    updateItem(id, item.url, { state: 'notKept', reason: message });
    log(packId, `Not kept “${item.words}” (${hostOf(item.url)}): ${message}${stays(item)}`, true);
    return;
  } finally {
    window.clearInterval(poll);
    downloading = false;
    set({ progress: null });
  }
  const info = infoOfDownload(got, item);
  if (got.problem) {
    void shell.videos.discard([got.staged]).catch(() => undefined);
    if (got.problem.trouble === 'stopped') {
      // Paused or stopped by the person: it waits again.
      updateItem(id, item.url, { state: 'waiting' });
      return;
    }
    const words = got.problem.said.trim().slice(0, MAX_SAID);
    const said = words ? ` yt-dlp said: “${words}”` : '';
    updateItem(id, item.url, {
      state: 'notKept',
      title: info.title,
      reason: got.problem.reason,
      ...(words ? { said: words } : {}),
    });
    log(
      packId,
      `Not kept “${info.title}” (${hostOf(item.url)}): ${got.problem.reason}${said}${stays(item)}`,
      true,
    );
    if (got.problem.trouble === 'refused' || got.problem.trouble === 'signIn') {
      // The site asked whether the reader is a person, or for a sign-in: nothing more is asked of it.
      updateJob(id, {
        state: 'stopped',
        reason: `${site.site} stopped this download: ${got.problem.reason} The videos left wait for Try again.`,
        ...(words ? { said: words } : {}),
      });
      log(packId, `Stopped by ${site.site}: ${got.problem.reason}${said}`, true);
    }
    return;
  }
  const automaticAsked = limits.autoSubtitles === true;
  try {
    const kept = await keepVideo(packId, site, got, info, item.url, automaticAsked, item.again);
    const { again: _again, reason: _reason, said: _said, ...rest } = item;
    replaceItem(id, {
      ...rest,
      state: 'kept',
      title: kept.title,
      ...(kept.bytes ? { bytes: kept.bytes } : {}),
    });
    log(
      packId,
      `${item.again ? 'Kept again' : 'Kept'} “${kept.title}” from ${hostOf(item.url)}${
        kept.height ? ` at ${kept.height}p` : ''
      }${kept.bytes ? `, ${sizeWords(kept.bytes)}` : ''}`,
    );
  } catch (error) {
    void shell.videos.discard([got.staged]).catch(() => undefined);
    const reason = `It was downloaded, but could not be kept with the game: ${errorText(error)}`;
    updateItem(id, item.url, { state: 'notKept', title: info.title, reason });
    log(packId, `Not kept “${info.title}” (${hostOf(item.url)}): ${reason}${stays(item)}`, true);
  }
}

/** What becomes of a video not kept: a link, or the one kept before when it was asked again. */
const stays = (item: Pick<PageVideoItem, 'again'>): string =>
  item.again ? ' The video kept before stays.' : ' It stays a link.';

/** A video of a job as it is now, in place of the one with its address. */
function replaceItem(id: string, next: PageVideoItem): void {
  set({
    jobs: get().jobs.map((job) =>
      job.id === id
        ? { ...job, items: job.items.map((item) => (item.url === next.url ? next : item)) }
        : job,
    ),
  });
  void keepJobs();
}

/**
 * Keeps one download with its game, in the game's turn (see `packTurns.ts`):
 * the pack as it is now, with the video (or, for a video the game has
 * already, the address added to it), written by the shell.
 */
async function keepVideo(
  packId: string,
  site: VideoSiteRules,
  got: VideoDownloaded,
  info: VideoInfo,
  url: string,
  automaticAsked: boolean,
  again = false,
): Promise<Video> {
  const shell = desktop;
  if (!shell) throw new Error('This app does not keep videos.');
  const turn = packTurn(packId);
  await turn.ready;
  try {
    const listed = useAtlas.getState().library?.packs.find((pack) => pack.id === packId);
    if (!listed) throw new Error('The game is not in the maps folder any more.');
    const pack = (await loadPack(listed.url)).data;
    // Asked again (another quality): the new download takes the place of the one kept.
    const before = again ? keptFor(pack.videos ?? [], url) : null;
    const same = before
      ? undefined
      : (pack.videos ?? []).find(
          (video) => video.file && video.source.url === info.url && video.pageLinks,
        );
    let videos: Video[];
    let pictures: Picture[] | null = null;
    let moves: KeptParts['moves'] = [];
    let removeFiles: string[] = [];
    let video: Video;
    if (before) {
      const parts = keptParts(pack, site, got, info, url, automaticAsked, new Date().toISOString());
      if (!parts) throw new Error('yt-dlp kept no MP4 of it that this app plays.');
      const replaced = replacedParts(pack, before, parts);
      video = replaced.video;
      videos = replaced.videos;
      pictures = replaced.pictures;
      moves = parts.moves;
      removeFiles = replaced.remove;
    } else if (same) {
      // The game has this video already, under another address: the address is added to it.
      video = { ...same, pageLinks: [...(same.pageLinks ?? []), url].slice(0, 20) };
      videos = (pack.videos ?? []).map((one) => (one.id === same.id ? video : one));
      void shell.videos.discard([got.staged]).catch(() => undefined);
    } else {
      const parts = keptParts(pack, site, got, info, url, automaticAsked, new Date().toISOString());
      if (!parts) throw new Error('yt-dlp kept no MP4 of it that this app plays.');
      video = parts.video;
      moves = parts.moves;
      const next = packWithVideo(pack, parts);
      videos = next.videos;
      if (parts.picture) pictures = next.pictures;
    }
    // Checked as every pack is written: a problem is said, and nothing is saved.
    PACK_COLLECTIONS.videos.schema.parse(videos);
    if (pictures) PACK_COLLECTIONS.pictures.schema.parse(pictures);
    const problems = checkPackIntegrity({
      ...pack,
      videos,
      ...(pictures ? { pictures } : {}),
    }).filter((problem) => problem.path.startsWith('videos'));
    if (problems.length > 0) {
      throw new Error(problems.map((problem) => `${problem.path}: ${problem.message}`).join('; '));
    }
    const text = (list: unknown) => `${JSON.stringify(list, null, 2)}\n`;
    const listing = await shell.videos.keep({
      packId,
      files: {
        [PACK_COLLECTIONS.videos.file]: text(videos),
        ...(pictures ? { [PACK_COLLECTIONS.pictures.file]: text(pictures) } : {}),
      },
      videoFiles: moves,
      ...(removeFiles.length > 0 ? { removeFiles } : {}),
    });
    notePackSaved(packId);
    applyListing(listing);
    packWritten(packId);
    return video;
  } finally {
    turn.done();
  }
}

/**
 * The pack's videos without those its pages show that were downloaded
 * (each one with a file and the addresses pages link to it by), and the
 * files to remove: their files and captions. Videos of a video guide stay.
 */
export function withoutPageVideos(videos: readonly Video[]): { videos: Video[]; remove: string[] } {
  const gone = videos.filter((one) => one.file && one.pageLinks && one.pageLinks.length > 0);
  const kept = videos.filter((one) => !gone.includes(one));
  const named = new Set(
    kept.flatMap((one) => [one.file, ...(one.subtitles ?? []).map((subtitle) => subtitle.file)]),
  );
  const remove = gone
    .flatMap((one) => [one.file, ...(one.subtitles ?? []).map((subtitle) => subtitle.file)])
    .filter((file): file is string => typeof file === 'string' && !named.has(file));
  return { videos: kept, remove: [...new Set(remove)] };
}

/**
 * "Remove the videos" (Storage, the Importer): the videos the pages of the
 * game `packId` show that were downloaded are removed, so its pages show
 * their links again; they can be downloaded again from its Videos tab.
 * Videos of a video guide stay. In the game's turn. Answers how many went.
 */
export async function removePageVideos(packId: string): Promise<number> {
  const shell = desktop;
  if (!shell) throw new Error('This app does not keep videos.');
  const turn = packTurn(packId);
  await turn.ready;
  try {
    const listed = useAtlas.getState().library?.packs.find((pack) => pack.id === packId);
    if (!listed) throw new Error('The game is not in the maps folder any more.');
    const pack = (await loadPack(listed.url)).data;
    const before = pack.videos ?? [];
    const { videos, remove } = withoutPageVideos(before);
    const gone = before.length - videos.length;
    if (gone === 0) return 0;
    PACK_COLLECTIONS.videos.schema.parse(videos);
    const listing = await shell.videos.keep({
      packId,
      files: { [PACK_COLLECTIONS.videos.file]: `${JSON.stringify(videos, null, 2)}\n` },
      videoFiles: [],
      ...(remove.length > 0 ? { removeFiles: remove } : {}),
    });
    notePackSaved(packId);
    applyListing(listing);
    packWritten(packId);
    return gone;
  } finally {
    turn.done();
  }
}

/** For tests: the run's own state, as it is when the app starts. */
export function resetPageVideos(): void {
  holds = 0;
  downloading = false;
  running = false;
  services = null;
  set({ jobs: [], loaded: false, progress: null, pausing: null });
}
