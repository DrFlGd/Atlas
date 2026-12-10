import { loadPack } from '@atlas/core';
import { describePack, packDataSchema, type PackData } from '@atlas/schema';
import { create } from 'zustand';
import {
  desktop,
  type VideoDownloaded,
  type VideoLimits,
  type VideoProblem,
  type VideoProgress,
  type VideoToolsStatus,
} from '../desktop';
import { notify } from './actions';
import { holdPageVideos } from './pageVideos';
import {
  captionLanguagesOf,
  loadAddingDefaults,
  usedAdding,
  VIDEO_QUALITIES,
  type VideoCaptions,
  type VideoQuality,
} from './addingDefaults';
import { addGuidesFrom } from './guideLinks';
// importing.ts starts a session here; packFiles is only called once one is saved.
import { packFiles } from './importing';
import { applyListing } from './library';
import { notePackSaved } from './packTurns';
import { useAtlas } from './store';
import {
  estimatedBytes,
  guideSummary,
  heightOf,
  localIdOf,
  ownCaptionLanguages,
  qualityKept,
  sizeWords,
  videoAnswerOf,
  videoGuideParts,
  videoInfoOf,
  videoPackId,
  type ReadVideo,
  type VideoAnswer,
  type VideoInfo,
  type VideoSiteRules,
} from './videoInfo';

/**
 * Adding a video guide, in the Importer: an address of a video or of a list
 * of videos on a site whose rules file has a video part (see "Videos" in
 * the guide to site rules files) is read with yt-dlp, a separate program
 * the app gets itself ("Get video tools"). The steps:
 *
 * 1. what the address holds is read once (`--dump-single-json
 *    --flat-playlist`), and the person ticks the videos to keep, chooses
 *    the quality for this import (preset from Settings, "Adding"), with the
 *    size of each at that quality, the captions kept and their languages
 *    (preset there too; never more than the site's file allows), and the
 *    game the guide is read with;
 * 2. the videos are downloaded one at a time, with the pause the site's
 *    file gives between them, each into a folder of its own, and can be
 *    stopped;
 * 3. the guide is saved as a pack: one page for each video, in order, each
 *    its description, showing the video (see `videoInfo.ts`).
 *
 * Nothing here answers a site that asks whether the reader is a person:
 * such an answer stops the session with what the site said. Nothing uses
 * a browser's cookies or sign-in. A video for members only, private or
 * needing a sign-in is left out with its reason, and the session goes on.
 */

/** The importer id a video guide's pack is saved under. */
export const VIDEO_IMPORTER = { id: 'atlas-videos', title: 'Videos' } as const;

/** One video of the list, as the person ticks it and as it is read. */
export interface VideoRow {
  id: string;
  title: string;
  url: string;
  duration: number | null;
  /** Its full details, once read (a single video's at once; a list's videos as each is downloaded). */
  info: VideoInfo | null;
  ticked: boolean;
  /** Its estimated size at the chosen quality; null when unknown. */
  bytes: number | null;
  state: 'waiting' | 'reading' | 'kept' | 'notKept' | 'stopped';
  /** Why it was not kept, in plain words, with what the site said. */
  problem: VideoProblem | null;
  /** Its download, once done. */
  downloaded: VideoDownloaded | null;
}

export type VideoStep =
  | 'off'
  /** yt-dlp is not here: "Get video tools" first. */
  | 'tools'
  | 'reading'
  | 'choose'
  | 'going'
  | 'saving'
  | 'done'
  | 'failed';

export interface VideoImportState {
  step: VideoStep;
  address: string;
  site: VideoSiteRules | null;
  /** What the address holds. */
  kind: 'video' | 'list' | null;
  title: string;
  packId: string;
  rows: VideoRow[];
  quality: VideoQuality;
  /** The captions kept in this import, and their languages as written (`en, de`). */
  captions: VideoCaptions;
  captionLanguages: string;
  /** Read the guide with the map game shown (its id), or with none. */
  readWith: string | null;
  /** The pack is already here: the videos read now are added to its guide. */
  adding: boolean;
  tools: VideoToolsStatus | null;
  gettingTools: boolean;
  progress: VideoProgress | null;
  /** The video being read now, by its index in rows. */
  current: number | null;
  /** The seconds left of the pause before the next video. */
  pausing: number | null;
  stopRequested: boolean;
  /** Why the session failed or stopped, in plain words. */
  message: string | null;
  /** What the site said, for a session the site stopped. */
  said: string | null;
  /** After saving: what the guide holds, in words. */
  summary: string | null;
}

const INITIAL: VideoImportState = {
  step: 'off',
  address: '',
  site: null,
  kind: null,
  title: '',
  packId: '',
  rows: [],
  quality: '720',
  captions: 'own',
  captionLanguages: 'en',
  readWith: null,
  adding: false,
  tools: null,
  gettingTools: false,
  progress: null,
  current: null,
  pausing: null,
  stopRequested: false,
  message: null,
  said: null,
  summary: null,
};

export const useVideoImport = create<VideoImportState>()(() => ({ ...INITIAL }));

const get = useVideoImport.getState;
const set = useVideoImport.setState;
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Whether a session of videos is under way (reading, downloading or saving). */
export const videosGoing = (state: Pick<VideoImportState, 'step'> = get()): boolean =>
  state.step === 'reading' || state.step === 'going' || state.step === 'saving';

/** The captions this import may keep of a site: those its file allows. */
export function captionsFor(site: VideoSiteRules | null): VideoCaptions[] {
  if (!site?.limits.subtitles?.length) return ['none'];
  return site.limits.autoSubtitles === true ? ['none', 'own', 'auto'] : ['none', 'own'];
}

/**
 * The captions a download asks for: the languages chosen that the site's
 * file lists (none without a list), with the site's automatic ones only
 * where chosen and the file allows them.
 */
export function captionLimits(
  site: Pick<VideoSiteRules, 'limits'>,
  captions: VideoCaptions,
  languages: string,
): Pick<VideoLimits, 'subtitles' | 'autoSubtitles'> {
  const allowed = site.limits.subtitles ?? [];
  const subtitles =
    captions === 'none'
      ? []
      : captionLanguagesOf(languages).filter((language) =>
          allowed.some((one) => one.toLowerCase() === language.toLowerCase()),
        );
  return {
    subtitles,
    autoSubtitles:
      captions === 'auto' && site.limits.autoSubtitles === true && subtitles.length > 0,
  };
}

/** The limits a download is asked with: the site's file, the settings and this import's choices. */
export function limitsFor(
  site: VideoSiteRules,
  quality: VideoQuality,
  captions: VideoCaptions = 'none',
  languages = '',
): VideoLimits {
  const used = usedAdding();
  const height = qualityKept(quality, site.limits.quality);
  const ownRate = used.videoRate === 'none' ? undefined : Number(used.videoRate);
  const rate =
    site.limits.rate !== undefined && ownRate !== undefined
      ? Math.min(site.limits.rate, ownRate)
      : (site.limits.rate ?? ownRate);
  const ownSize = used.videoSize === 'none' ? undefined : Number(used.videoSize);
  const size =
    site.limits.maxSize !== undefined && ownSize !== undefined
      ? Math.min(site.limits.maxSize, ownSize)
      : (site.limits.maxSize ?? ownSize);
  return {
    identity: site.limits.identity ?? 'atlas',
    ...(height !== null ? { quality: height } : {}),
    ...(rate !== undefined ? { rateKilobytes: rate } : {}),
    ...(size !== undefined ? { maxBytes: size * 1_000_000 } : {}),
    thumbnail: site.limits.thumbnail !== false,
    ...captionLimits(site, captions, languages),
  };
}

/** The sizes of the rows at a quality. */
function sized(rows: readonly VideoRow[], site: VideoSiteRules, quality: VideoQuality): VideoRow[] {
  const height = qualityKept(quality, site.limits.quality);
  return rows.map((row) => ({
    ...row,
    bytes: estimatedBytes(row.info ?? { formats: [], duration: row.duration }, height),
  }));
}

/** The qualities offered for this import: those the site's file allows, and the best there is. */
export function qualitiesFor(site: VideoSiteRules | null): VideoQuality[] {
  const cap = site?.limits.quality;
  if (cap === undefined) return [...VIDEO_QUALITIES];
  const offered = VIDEO_QUALITIES.filter((q) => {
    const height = heightOf(q);
    return height !== null && height <= cap;
  });
  return offered.length > 0 ? offered : ['360'];
}

/** The game shown, when it has a map: a video guide is read with it, unless the person says not. */
function shownMapGame(): string | null {
  const game = useAtlas.getState().game;
  return game && game.pack.data.maps.length > 0 ? game.pack.manifest.gameId : null;
}

const rowOf = (video: { id: string; title: string; url: string; duration: number | null }) =>
  ({
    id: video.id,
    title: video.title,
    url: video.url,
    duration: video.duration,
    info: null,
    ticked: true,
    bytes: null,
    state: 'waiting',
    problem: null,
    downloaded: null,
  }) satisfies VideoRow;

/** The video tools as the shell has them now; null where it has none. */
export async function loadVideoTools(): Promise<VideoToolsStatus | null> {
  if (!desktop || !__ATLAS_DOWNLOADS__) return null;
  try {
    const tools = await desktop.videos.tools();
    set({ tools });
    return tools;
  } catch {
    return null;
  }
}

/** "Get video tools" (or with `update`, "Update video tools"). */
export async function getVideoTools(update = false): Promise<boolean> {
  if (!desktop || get().gettingTools) return false;
  set({ gettingTools: true, message: null });
  const poll = window.setInterval(() => void loadVideoTools(), 700);
  try {
    const tools = await desktop.videos.getTools(update);
    set({ tools });
    notify(update ? 'The video tools are up to date.' : 'The video tools are here.');
    return tools.ready;
  } catch (error) {
    notify(errorText(error), 'error');
    return false;
  } finally {
    window.clearInterval(poll);
    set({ gettingTools: false });
  }
}

/**
 * Reads what an address on a video site holds, for the person to tick.
 * Asks for the tools first when yt-dlp is not here.
 */
export async function startVideos(address: string, site: VideoSiteRules): Promise<void> {
  if (!desktop || videosGoing()) return;
  await loadAddingDefaults();
  const used = usedAdding();
  const quality = used.videoQuality;
  const offered = captionsFor(site);
  set({
    ...INITIAL,
    step: 'reading',
    address,
    site,
    quality: qualitiesFor(site).includes(quality)
      ? quality
      : (qualitiesFor(site).at(-1) ?? quality),
    // The maker's own where automatic ones are not allowed; none where no captions are.
    captions: offered.includes(used.videoCaptions)
      ? used.videoCaptions
      : (offered.at(-1) ?? 'none'),
    captionLanguages: used.videoCaptionLanguages,
    readWith: shownMapGame(),
    tools: get().tools,
  });
  const tools = await loadVideoTools();
  if (!tools?.ready) {
    set({ step: 'tools' });
    return;
  }
  await readAddress();
}

/** After "Get video tools": reads the address the person gave. */
export async function readAddress(): Promise<void> {
  const { address, site, quality } = get();
  if (!desktop || !site) return;
  set({ step: 'reading', message: null, said: null });
  let answer: VideoAnswer | null;
  // The videos of pages being downloaded wait, as the video tools read one address at a time.
  const release = await holdPageVideos();
  try {
    const read = await desktop.videos.inspect(address, limitsFor(site, quality));
    if (read.problem) {
      set({ step: 'failed', message: read.problem.reason, said: read.problem.said });
      return;
    }
    answer = read.json ? videoAnswerOf(read.json) : null;
  } catch (error) {
    set({ step: 'failed', message: errorText(error) });
    return;
  } finally {
    release();
  }
  if (!answer) {
    set({
      step: 'failed',
      message: 'yt-dlp read the address, but its answer is neither a video nor a list of videos.',
    });
    return;
  }
  if (answer.kind === 'list' && site.limits.playlists === false) {
    set({
      step: 'failed',
      message: `The site rules file of ${site.site} reads single videos only, so this list of videos is not read. Add the address of one video instead.`,
    });
    return;
  }
  const packId = videoPackId(answer);
  const adding = (useAtlas.getState().library?.packs ?? []).some((p) => p.id === packId);
  const rows =
    answer.kind === 'video'
      ? [{ ...rowOf(answer.video), info: answer.video }]
      : answer.list.entries.map(rowOf);
  set({
    step: 'choose',
    kind: answer.kind,
    title: answer.kind === 'video' ? answer.video.title : answer.list.title,
    packId,
    adding,
    rows: sized(rows, site, quality),
  });
}

/** Chooses the quality of this import; the sizes follow. */
export function setVideoQuality(quality: VideoQuality): void {
  const { site, rows } = get();
  if (!site || videosGoing()) return;
  set({ quality, rows: sized(rows, site, quality) });
}

/** Chooses the captions kept in this import. */
export function setVideoCaptions(captions: VideoCaptions): void {
  if (videosGoing() || !captionsFor(get().site).includes(captions)) return;
  set({ captions });
}

/** Chooses the languages of this import's captions, as written. */
export function setCaptionLanguages(languages: string): void {
  if (videosGoing() || captionLanguagesOf(languages).length === 0) return;
  set({ captionLanguages: captionLanguagesOf(languages).join(', ') });
}

export function tickVideo(index: number, ticked: boolean): void {
  if (videosGoing()) return;
  set({ rows: get().rows.map((row, i) => (i === index ? { ...row, ticked } : row)) });
}

export function tickAllVideos(ticked: boolean): void {
  if (videosGoing()) return;
  set({ rows: get().rows.map((row) => ({ ...row, ticked })) });
}

export function setReadWith(gameId: string | null): void {
  set({ readWith: gameId });
}

/** The ticked videos' total estimated size, and how many have none. */
export function tickedSize(rows: readonly VideoRow[]): { bytes: number; unknown: number } {
  const ticked = rows.filter((row) => row.ticked);
  return {
    bytes: ticked.reduce((sum, row) => sum + (row.bytes ?? 0), 0),
    unknown: ticked.filter((row) => row.bytes === null).length,
  };
}

const updateRow = (index: number, patch: Partial<VideoRow>) => {
  set({ rows: get().rows.map((row, i) => (i === index ? { ...row, ...patch } : row)) });
};

/** Waits the site's pause, a second at a time, unless the session is stopped. */
async function pause(seconds: number): Promise<void> {
  for (let left = seconds; left > 0 && !get().stopRequested; left--) {
    set({ pausing: left });
    await new Promise((resolve) => window.setTimeout(resolve, 1000));
  }
  set({ pausing: null });
}

/** Downloads the ticked videos one at a time, then saves the guide. */
export async function goVideos(): Promise<void> {
  const shell = desktop;
  const { site, rows, quality, captions, captionLanguages } = get();
  if (!shell || !site || get().step !== 'choose' || !rows.some((row) => row.ticked)) return;
  set({ step: 'going', stopRequested: false, message: null, said: null });
  // The videos of pages being downloaded wait until this session is saved.
  const release = await holdPageVideos();
  try {
    await goTicked(shell, site, rows, limitsFor(site, quality, captions, captionLanguages));
  } finally {
    release();
  }
}

async function goTicked(
  shell: NonNullable<typeof desktop>,
  site: VideoSiteRules,
  rows: readonly VideoRow[],
  limits: VideoLimits,
): Promise<void> {
  const gap = site.limits.pause ?? 5;
  let first = true;
  for (let index = 0; index < rows.length; index++) {
    const row = get().rows[index]!;
    if (!row.ticked || row.state === 'kept') continue;
    if (get().stopRequested) break;
    if (!first) await pause(gap);
    if (get().stopRequested) break;
    first = false;
    updateRow(index, { state: 'reading', problem: null });
    set({ current: index, progress: null });
    const poll = window.setInterval(() => {
      void shell.videos.progress().then(
        (progress) => {
          if (get().current === index) set({ progress });
        },
        () => undefined,
      );
    }, 500);
    let got: VideoDownloaded;
    try {
      got = await shell.videos.download(row.url, limits);
    } catch (error) {
      window.clearInterval(poll);
      updateRow(index, {
        state: 'notKept',
        problem: { trouble: 'failed', reason: errorText(error), said: '' },
      });
      continue;
    } finally {
      window.clearInterval(poll);
    }
    const info = got.info ? safeInfo(got.info) : null;
    if (got.problem) {
      if (got.problem.trouble === 'stopped') {
        updateRow(index, { state: 'stopped', downloaded: got });
        break;
      }
      updateRow(index, {
        state: 'notKept',
        problem: got.problem,
        downloaded: got,
        info: info ?? row.info,
      });
      if (got.problem.trouble === 'refused') {
        // The site said no, or asked whether the reader is a person: the session ends here.
        set({
          stopRequested: true,
          message: `${site.site} stopped this session: ${got.problem.reason} Nothing more is read from it now. The videos kept so far are saved.`,
          said: got.problem.said,
        });
        break;
      }
      continue;
    }
    updateRow(index, {
      state: got.files.video ? 'kept' : 'notKept',
      downloaded: got,
      info: info ?? row.info,
      ...(got.files.video
        ? {}
        : {
            problem: {
              trouble: 'notPlayable',
              reason: 'yt-dlp kept no MP4 of it that this app plays.',
              said: '',
            },
          }),
    });
  }
  set({ current: null, progress: null, pausing: null });
  await saveGuide();
}

/** Stops the session: the video being read now stops, and what was kept is saved. */
export function stopVideos(): void {
  if (!videosGoing()) return;
  set({ stopRequested: true });
  void desktop?.videos.stop().catch(() => undefined);
}

function safeInfo(json: string): VideoInfo | null {
  try {
    return videoInfoOf(JSON.parse(json));
  } catch {
    return null;
  }
}

/** A video's details for its page: what was read, else what the list said of it. */
const infoOf = (row: VideoRow): VideoInfo =>
  row.info ?? {
    id: row.id,
    title: row.title,
    url: row.url,
    duration: row.duration,
    uploader: null,
    uploaderUrl: null,
    publishedOn: null,
    description: '',
    chapters: [],
    width: null,
    height: null,
    formats: [],
  };

const NOT_KEPT_OF: Record<VideoProblem['trouble'], NonNullable<ReadVideo['notKept']>['why']> = {
  refused: 'refused',
  signIn: 'refused',
  notPlayable: 'notPlayable',
  tooLarge: 'tooLarge',
  failed: 'failed',
  stopped: 'notAsked',
};

/**
 * The captions of one download as the pack lists them: each file, where
 * it goes, its language, and whether it is the site's automatic one (asked
 * for, and in no language its maker made captions in).
 */
export function captionsOf(
  got: Pick<VideoDownloaded, 'files' | 'info'>,
  local: string,
  automaticAsked: boolean,
): { file: string; to: string; language: string; automatic: boolean }[] {
  const own = automaticAsked ? ownCaptionLanguages(got.info) : null;
  return got.files.subtitles.map(([file, language]) => ({
    file,
    to: `videos/${local}.${localIdOf(language)}.vtt`,
    language,
    automatic: own !== null && !own.has(language),
  }));
}

/** The files a pack keeps of one download, and where. */
function filesOf(row: VideoRow, local: string, automaticAsked: boolean) {
  const got = row.downloaded;
  if (!got || row.state !== 'kept' || !got.files.video) return null;
  const moves = [{ staged: got.staged, file: got.files.video, to: `videos/${local}.mp4` }];
  const subtitles = captionsOf(got, local, automaticAsked).map(
    ({ file, to, language, automatic }) => {
      moves.push({ staged: got.staged, file, to });
      return { file: to, language, ...(automatic ? { automatic: true } : {}) };
    },
  );
  const poster = got.files.thumbnail ? `pictures/${local}-poster.jpg` : undefined;
  if (got.files.thumbnail && poster) {
    moves.push({ staged: got.staged, file: got.files.thumbnail, to: poster });
  }
  return { moves, subtitles, poster, bytes: got.files.bytes };
}

/** Saves the guide: the videos read (kept or not), in order, with the pages already there. */
async function saveGuide(): Promise<void> {
  const shell = desktop;
  const { site, rows, packId, title, address, adding, readWith, kind } = get();
  if (!shell || !site) return;
  const automaticAsked =
    limitsFor(site, get().quality, get().captions, get().captionLanguages).autoSubtitles === true;
  set({ step: 'saving' });
  const readAt = new Date().toISOString();
  const read: ReadVideo[] = [];
  const moves: { staged: string; file: string; to: string }[] = [];
  rows.forEach((row, order) => {
    if (
      !row.ticked ||
      row.state === 'waiting' ||
      row.state === 'reading' ||
      row.state === 'stopped'
    ) {
      return;
    }
    const info = infoOf(row);
    const local = localIdOf(info.id);
    const files = filesOf(row, local, automaticAsked);
    if (files) moves.push(...files.moves);
    read.push({
      order,
      info,
      ...(files
        ? {
            file: { path: `videos/${local}.mp4`, bytes: files.bytes },
            ...(files.poster ? { poster: files.poster } : {}),
            subtitles: files.subtitles,
          }
        : {
            notKept: {
              why: row.problem ? NOT_KEPT_OF[row.problem.trouble] : 'notAsked',
              reason: row.problem?.reason ?? '',
            },
          }),
    });
  });
  const staged = rows.flatMap((row) => (row.downloaded ? [row.downloaded.staged] : []));
  if (read.length === 0) {
    void shell.videos.discard(staged).catch(() => undefined);
    set({
      step: 'failed',
      message: get().message ?? 'No video was read, so nothing was added.',
    });
    return;
  }
  try {
    const state = useAtlas.getState();
    const listed = state.library?.packs.find((p) => p.id === packId);
    const before: PackData | null = adding && listed ? (await loadPack(listed.url)).data : null;
    const parts = videoGuideParts(packId, site, read, readAt, {
      guides: before?.guides ?? [],
      videos: before?.videos ?? [],
      pictures: before?.pictures ?? [],
    });
    const app = state.app;
    const pack: PackData = {
      manifest: before?.manifest ?? {
        schemaVersion: 2,
        gameId: packId,
        title,
        packVersion: '1.0.0',
        gamePatch: 'any',
        attribution: [{ name: site.site, url: address }],
        idMigrations: {},
        ...(kind === 'list' ? { pagesInOrder: true as const } : {}),
        created: readAt,
        updated: readAt,
        writtenBy: { name: app?.name ?? 'Atlas', version: app?.version ?? '0.0.0' },
      },
      maps: before?.maps ?? [],
      layers: before?.layers ?? [],
      regions: before?.regions ?? [],
      categoryGroups: before?.categoryGroups ?? [],
      categories: before?.categories ?? [],
      locations: before?.locations ?? [],
      entities: before?.entities ?? [],
      checklists: before?.checklists ?? [],
      checklistItems: before?.checklistItems ?? [],
      guides: parts.guides,
      links: before?.links ?? [],
      presets: before?.presets ?? [],
      ...(before?.sections ? { sections: before.sections } : {}),
      pictures: parts.pictures,
      ...(before?.routes ? { routes: before.routes } : {}),
      videos: parts.videos,
    };
    const manifest = describePack(pack, {
      updated: readAt,
      writtenBy: { name: app?.name ?? 'Atlas', version: app?.version ?? '0.0.0' },
      source: {
        importer: { ...VIDEO_IMPORTER },
        pages: [{ url: address, importedAt: readAt }],
        site: site.site,
      },
    });
    // Checked as every pack is written: a problem is said, and nothing is saved.
    packDataSchema.parse({ ...pack, manifest });
    const listing = await shell.library.saveImport({
      packId,
      importer: { ...VIDEO_IMPORTER },
      sourceKey: sourceKeyOf(packId),
      pageUrl: address,
      importedAt: readAt,
      pageData: JSON.stringify({
        address,
        site: site.site,
        videos: read.map((one) => ({ id: one.info.id, url: one.info.url, title: one.info.title })),
      }),
      files: packFiles({ ...pack, manifest }),
      videoFiles: moves,
    });
    notePackSaved(packId);
    applyListing(listing);
    const leftOver = staged.filter((name) => !moves.some((move) => move.staged === name));
    if (leftOver.length > 0) void shell.videos.discard(leftOver).catch(() => undefined);
    if (readWith && useAtlas.getState().game?.pack.manifest.gameId === readWith) {
      await addGuidesFrom(packId);
    }
    set({ step: 'done', summary: guideSummary(parts) });
  } catch (error) {
    void shell.videos.discard(staged).catch(() => undefined);
    set({ step: 'failed', message: `The guide could not be saved: ${errorText(error)}` });
  }
}

/** The key a guide's address is kept under: lowercase letters, digits and `-`. */
const sourceKeyOf = (packId: string) => packId.slice(0, 64).replace(/-+$/u, '') || 'videos';

/** Forgets the steps of adding videos; downloads no guide took are thrown away. */
export function closeVideos(): void {
  if (videosGoing()) return;
  const staged = get()
    .rows.filter((row) => row.downloaded && get().step !== 'done')
    .map((row) => row.downloaded!.staged);
  if (staged.length > 0) void desktop?.videos.discard(staged).catch(() => undefined);
  set({ ...INITIAL, tools: get().tools });
}

/** A row's state, in a few words, for the list. */
export function rowWords(row: VideoRow): string {
  switch (row.state) {
    case 'waiting':
      return row.ticked ? 'Waits its turn' : 'Not ticked';
    case 'reading':
      return 'Downloading';
    case 'kept':
      return row.downloaded?.files.bytes
        ? `Kept, ${sizeWords(row.downloaded.files.bytes)}`
        : 'Kept';
    case 'notKept':
      return row.problem?.reason ?? 'Not kept';
    case 'stopped':
      return 'Stopped';
  }
}
