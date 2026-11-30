import {
  MAX_CHAPTERS,
  MAX_VIDEO_SECONDS,
  type GuideEntry,
  type Picture,
  type Video,
  type VideoChapter,
} from '@atlas/schema';
import type { SiteRulesLicence, VideoLimits as PartLimits } from '@atlas/importer-api';
import { clockText } from '@atlas/core';
import type { VideoQuality } from './addingDefaults';

/**
 * What yt-dlp says of a video or a list of videos (its JSON, read here and
 * nowhere else), and the pack of a video guide made from it. Pure: nothing
 * here runs yt-dlp or reads a file (see `videoImport.ts`).
 *
 * A single video is one guide with one page, whose chapters are its
 * contents; a list of videos (a playlist) is one guide whose pages are its
 * videos, in the list's order. Each page is the video's description, as
 * its site gave it, and shows the video.
 */

/** One format of a video, as yt-dlp lists it. */
export interface VideoFormat {
  id: string;
  ext: string;
  vcodec: string;
  acodec: string;
  height: number | null;
  /** Its size in bytes, as the site says or yt-dlp works it out; null when neither does. */
  bytes: number | null;
  /** Its bit rate in kilobits a second, when known. */
  kbps: number | null;
}

/** One video, as yt-dlp's JSON of it says. */
export interface VideoInfo {
  id: string;
  title: string;
  /** Its own page, which "Open on the web" opens. */
  url: string;
  duration: number | null;
  uploader: string | null;
  uploaderUrl: string | null;
  /** `2026-11-01`, from yt-dlp's `20261101`. */
  publishedOn: string | null;
  description: string;
  chapters: VideoChapter[];
  width: number | null;
  height: number | null;
  formats: VideoFormat[];
}

/** One entry of a list of videos, as yt-dlp's flat list gives it. */
export interface ListedVideo {
  id: string;
  title: string;
  url: string;
  duration: number | null;
}

/** A list of videos (a playlist). */
export interface VideoListInfo {
  id: string;
  title: string;
  url: string;
  uploader: string | null;
  entries: ListedVideo[];
}

/** What an address holds. */
export type VideoAnswer =
  { kind: 'video'; video: VideoInfo } | { kind: 'list'; list: VideoListInfo };

/** The most videos one list adds. */
export const MAX_LISTED_VIDEOS = 500;

const text = (value: unknown, max = 500): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, max) : null;
const count = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const webAddress = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
};

function formatOf(value: unknown): VideoFormat | null {
  if (typeof value !== 'object' || value === null) return null;
  const f = value as Record<string, unknown>;
  const id = text(f.format_id, 100);
  if (!id) return null;
  return {
    id,
    ext: text(f.ext, 20) ?? '',
    vcodec: text(f.vcodec, 60) ?? 'none',
    acodec: text(f.acodec, 60) ?? 'none',
    height: count(f.height),
    bytes: count(f.filesize) ?? count(f.filesize_approx),
    kbps: count(f.tbr),
  };
}

/** A video's chapters, in order, each within the video; at most {@link MAX_CHAPTERS}. */
function chaptersOf(value: unknown, duration: number | null): VideoChapter[] {
  if (!Array.isArray(value)) return [];
  const out: VideoChapter[] = [];
  for (const entry of value.slice(0, MAX_CHAPTERS)) {
    if (typeof entry !== 'object' || entry === null) continue;
    const c = entry as Record<string, unknown>;
    const title = text(c.title, 300);
    const start = count(c.start_time);
    if (!title || start === null || start > MAX_VIDEO_SECONDS) continue;
    if (duration !== null && start > duration) continue;
    const last = out.at(-1);
    if (last && start < last.start) continue;
    const end = count(c.end_time);
    out.push({
      title,
      start,
      ...(end !== null && end >= start && end <= MAX_VIDEO_SECONDS ? { end } : {}),
    });
  }
  return out;
}

/** `20261101` as `2026-11-01`; null for anything else. */
function dayOf(value: unknown): string | null {
  const match = typeof value === 'string' ? /^(\d{4})(\d{2})(\d{2})$/u.exec(value) : null;
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

/** One video from yt-dlp's JSON of it; null when it is not one. */
export function videoInfoOf(value: unknown): VideoInfo | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  const id = text(v.id, 200);
  const url = webAddress(v.webpage_url) ?? webAddress(v.original_url);
  if (!id || !url || v._type === 'playlist') return null;
  const duration = count(v.duration);
  return {
    id,
    title: text(v.title) ?? id,
    url,
    duration: duration !== null && duration > 0 && duration <= MAX_VIDEO_SECONDS ? duration : null,
    uploader: text(v.uploader, 300) ?? text(v.channel, 300),
    uploaderUrl: webAddress(v.uploader_url) ?? webAddress(v.channel_url),
    publishedOn: dayOf(v.upload_date),
    description: typeof v.description === 'string' ? v.description.slice(0, 20_000) : '',
    chapters: chaptersOf(v.chapters, duration),
    width: count(v.width),
    height: count(v.height),
    formats: Array.isArray(v.formats)
      ? v.formats.flatMap((f) => {
          const one = formatOf(f);
          return one ? [one] : [];
        })
      : [],
  };
}

/**
 * The languages a video's maker made captions in, as yt-dlp's details of
 * it list them (`subtitles`, beside the site's own `automatic_captions`);
 * null when the details cannot be read.
 */
export function ownCaptionLanguages(json: string | null): Set<string> | null {
  if (!json) return null;
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value !== 'object' || value === null) return null;
    const own = (value as Record<string, unknown>).subtitles;
    return new Set(
      typeof own === 'object' && own !== null && !Array.isArray(own) ? Object.keys(own) : [],
    );
  } catch {
    return null;
  }
}

/** What yt-dlp's JSON of an address holds: one video, or a list; null for neither. */
export function videoAnswerOf(json: string): VideoAnswer | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v._type === 'playlist' && Array.isArray(v.entries)) {
    const entries = v.entries.slice(0, MAX_LISTED_VIDEOS).flatMap((entry): ListedVideo[] => {
      if (typeof entry !== 'object' || entry === null) return [];
      const e = entry as Record<string, unknown>;
      const id = text(e.id, 200);
      const url = webAddress(e.webpage_url) ?? webAddress(e.url);
      if (!id || !url) return [];
      return [{ id, title: text(e.title) ?? id, url, duration: count(e.duration) }];
    });
    return {
      kind: 'list',
      list: {
        id: text(v.id, 200) ?? 'list',
        title: text(v.title) ?? 'A list of videos',
        url: webAddress(v.webpage_url) ?? webAddress(v.original_url) ?? '',
        uploader: text(v.uploader, 300) ?? text(v.channel, 300),
        entries,
      },
    };
  }
  const video = videoInfoOf(value);
  return video ? { kind: 'video', video } : null;
}

// ---------------------------------------------------------------------------
// Sizes

/** The height a quality asks for at most; null for the best there is. */
export const heightOf = (quality: VideoQuality): number | null =>
  quality === 'best' ? null : Number(quality);

/** The quality kept: the one chosen, at most the one the site's file allows. */
export function qualityKept(chosen: VideoQuality, cap: number | undefined): number | null {
  const height = heightOf(chosen);
  if (cap === undefined) return height;
  return height === null ? cap : Math.min(height, cap);
}

/** About how many kilobits a second a video of that height takes, as H.264 with AAC. */
const TYPICAL_KBPS: [number, number][] = [
  [144, 150],
  [240, 300],
  [360, 700],
  [480, 1200],
  [720, 2500],
  [1080, 4500],
  [1440, 9000],
  [2160, 18_000],
];
const AUDIO_KBPS = 128;

const typicalKbps = (height: number | null) =>
  height === null
    ? TYPICAL_KBPS.at(-1)![1]
    : (TYPICAL_KBPS.find(([h]) => h >= height)?.[1] ?? TYPICAL_KBPS.at(-1)![1]);

const isH264 = (codec: string) => /^(avc1|h264)/iu.test(codec);
const isAac = (codec: string) => /^mp4a/iu.test(codec);

/** A format's size: as stated, else from its bit rate and the video's length. */
const sizeOf = (format: VideoFormat, duration: number | null) =>
  format.bytes ??
  (format.kbps !== null && duration !== null ? (format.kbps * 1000 * duration) / 8 : null);

/**
 * About how large a video is at most at that height (null: the best): the
 * H.264 picture and AAC sound the app would ask for, as its formats say;
 * else from its length, at a typical rate for that height. Null when
 * neither is known.
 */
export function estimatedBytes(
  video: Pick<VideoInfo, 'formats' | 'duration'>,
  height: number | null,
): number | null {
  const fits = (format: VideoFormat) =>
    height === null || format.height === null || format.height <= height;
  const best = (list: VideoFormat[]) =>
    list
      .filter((format) => sizeOf(format, video.duration) !== null)
      .sort(
        (a, b) =>
          (b.height ?? 0) - (a.height ?? 0) ||
          (sizeOf(b, video.duration) ?? 0) - (sizeOf(a, video.duration) ?? 0),
      )[0];
  const picture = best(
    video.formats.filter((f) => isH264(f.vcodec) && f.acodec === 'none' && fits(f)),
  );
  const sound = best(video.formats.filter((f) => f.vcodec === 'none' && isAac(f.acodec)));
  if (picture && sound) {
    return Math.round(sizeOf(picture, video.duration)! + sizeOf(sound, video.duration)!);
  }
  const both = best(video.formats.filter((f) => isH264(f.vcodec) && isAac(f.acodec) && fits(f)));
  if (both) return Math.round(sizeOf(both, video.duration)!);
  if (video.duration === null) return null;
  return Math.round(((typicalKbps(height) + AUDIO_KBPS) * 1000 * video.duration) / 8);
}

/** A size in words: "12 MB", "1.4 GB". */
export function sizeWords(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

/** A video's length in words for a list: "12:34". */
export const lengthWords = (seconds: number | null): string =>
  seconds === null ? '' : clockText(seconds);

// ---------------------------------------------------------------------------
// The pack

/** A video read for a guide: what yt-dlp said of it, and what was kept of its files. */
export interface ReadVideo {
  /** Its place in the guide, from 0. */
  order: number;
  info: VideoInfo;
  /** Its files in the pack, where they were kept. */
  file?: { path: string; bytes: number };
  poster?: string;
  subtitles?: { file: string; language: string; automatic?: boolean }[];
  /** Why its file was not kept, when it was not. */
  notKept?: { why: NonNullable<Video['notKept']>; reason: string };
}

/** A site's video part with its file's name and licence block. */
export interface VideoSiteRules {
  /** The rules file's key (`siteRulesKey`), and where it is from. */
  key: string;
  /** The site's name. */
  site: string;
  hosts: string[];
  limits: PartLimits;
  licence?: SiteRulesLicence;
  /** A file of the person's, used in place of a shipped one (the importer's title), or null. */
  replaces: string | null;
  own: boolean;
}

/** A local id from any text: letters, digits, `_`, `.` and `-`, at most 60. */
export function localIdOf(textValue: string): string {
  const id = textValue
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9_.-]+/gu, '-')
    .replace(/^[^A-Za-z0-9]+|-+$/gu, '')
    .slice(0, 60);
  return id || 'video';
}

/** A game id from any text: lowercase letters, digits and `-`, at most 60. */
export function gameIdOf(textValue: string): string {
  const id = textValue
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 60)
    .replace(/-+$/u, '');
  return id || 'videos';
}

/** The id of the pack of a guide of one video or of a list. */
export function videoPackId(answer: VideoAnswer): string {
  return answer.kind === 'video'
    ? `video-${gameIdOf(answer.video.id)}`
    : `videos-${gameIdOf(answer.list.id)}`;
}

/** The licence and credit a video's source records, from its site's rules file. */
export function sourceOf(
  site: Pick<VideoSiteRules, 'site' | 'licence'>,
  info: VideoInfo,
  readAt: string,
): Video['source'] {
  const block = site.licence;
  const license =
    block && 'known' in block
      ? { name: block.known }
      : block && 'permission' in block
        ? { name: block.permission, ...(block.address ? { url: block.address } : {}) }
        : undefined;
  const credit = block?.credit ?? info.uploader ?? undefined;
  return {
    url: info.url,
    site: site.site,
    ...(credit ? { credit } : {}),
    ...(info.uploaderUrl && !block?.credit ? { creditUrl: info.uploaderUrl } : {}),
    ...(license ? { license } : {}),
    ...(info.publishedOn ? { publishedOn: info.publishedOn } : {}),
    readAt,
  };
}

/** A description as a page's text: its lines kept, its addresses made links. */
export function descriptionBody(description: string): string {
  const escape = (part: string) => part.replace(/([\\`*_[\]<>#|~])/gu, '\\$1');
  const lines = description
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((line) =>
      line
        .split(/(https?:\/\/[^\s<>()]+)/u)
        // Every other piece is an address: a link; the rest, a site's plain text, stays text.
        .map((piece, i) => (i % 2 === 1 ? `<${piece}>` : escape(piece)))
        .join('')
        .trimEnd(),
    );
  const paragraphs: string[] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (line.trim() === '') {
      if (current.length > 0) paragraphs.push(current.join('  \n'));
      current = [];
    } else current.push(line);
  }
  if (current.length > 0) paragraphs.push(current.join('  \n'));
  return paragraphs.join('\n\n');
}

/** The parts of a pack a video guide makes: its guides, videos and pictures. */
export interface VideoGuideParts {
  guides: GuideEntry[];
  videos: Video[];
  pictures: Picture[];
}

/**
 * The guides, videos and posters of a video guide: one page for each video,
 * in order, each the video's description (when its site's file keeps
 * descriptions), showing the video. The pages already in the pack stay,
 * and a video read again takes the place of its page.
 */
export function videoGuideParts(
  gameId: string,
  site: Pick<VideoSiteRules, 'site' | 'licence' | 'limits'>,
  read: readonly ReadVideo[],
  readAt: string,
  before: VideoGuideParts = { guides: [], videos: [], pictures: [] },
): VideoGuideParts {
  const keepsDescription = site.limits.description !== false;
  const made = read.map((one) => {
    const local = localIdOf(one.info.id);
    const videoId = `${gameId}:video:${local}`;
    const video: Video = {
      id: videoId,
      title: one.info.title,
      ...(one.file ? { file: one.file.path, bytes: one.file.bytes } : {}),
      ...(one.info.duration !== null ? { duration: one.info.duration } : {}),
      ...(one.info.width ? { width: Math.round(one.info.width) } : {}),
      ...(one.info.height ? { height: Math.round(one.info.height) } : {}),
      ...(one.poster ? { poster: `${gameId}:picture:${local}-poster` } : {}),
      ...(one.info.chapters.length > 0 ? { chapters: one.info.chapters } : {}),
      ...(one.subtitles && one.subtitles.length > 0 ? { subtitles: one.subtitles } : {}),
      source: sourceOf(site, one.info, readAt),
      ...(one.file ? {} : { notKept: one.notKept?.why ?? 'notAsked' }),
      ...(!one.file && one.notKept?.reason
        ? { notKeptReason: one.notKept.reason.slice(0, 500) }
        : {}),
    };
    const guide: GuideEntry = {
      id: `${gameId}:guide:${local}`,
      title: one.info.title,
      body: keepsDescription ? descriptionBody(one.info.description) : '',
      locationIds: [],
      order: one.order,
      video: videoId,
    };
    const pictures: Picture[] = one.poster
      ? [
          {
            id: `${gameId}:picture:${local}-poster`,
            file: one.poster,
            caption: one.info.title,
            ...(video.source.credit ? { credit: video.source.credit } : {}),
            source: one.info.url,
            // A video's picture is kept for the person's own use, as the video is.
            shareable: false,
          },
        ]
      : [];
    return { guide, video, pictures };
  });
  const newGuides = new Set(made.map((m) => m.guide.id));
  const newVideos = new Set(made.map((m) => m.video.id));
  const newPictures = new Set(made.flatMap((m) => m.pictures.map((p) => p.id)));
  const kept = before.guides.filter((guide) => !newGuides.has(guide.id));
  return {
    guides: [...kept, ...made.map((m) => m.guide)].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    videos: [...before.videos.filter((v) => !newVideos.has(v.id)), ...made.map((m) => m.video)],
    pictures: [
      ...before.pictures.filter((p) => !newPictures.has(p.id)),
      ...made.flatMap((m) => m.pictures),
    ],
  };
}

/** A sentence of what a video guide holds: "3 videos, 2 kept (48 MB)". */
export function guideSummary(parts: Pick<VideoGuideParts, 'videos'>): string {
  const kept = parts.videos.filter((v) => v.file);
  const bytes = kept.reduce((sum, v) => sum + (v.bytes ?? 0), 0);
  const all = parts.videos.length;
  const noun = all === 1 ? 'video' : 'videos';
  if (kept.length === all) return `${all} ${noun}${bytes > 0 ? ` (${sizeWords(bytes)})` : ''}`;
  return `${all} ${noun}, ${kept.length} kept${bytes > 0 ? ` (${sizeWords(bytes)})` : ''}`;
}

/**
 * What a video's details saved by yt-dlp (`.info.json`) hold, in plain
 * sentences, for "Try on a saved page" of a site's video part: what the app
 * would keep. Null when the text is not a video's details.
 */
export function videoTrialWords(json: string, limits: PartLimits): string[] | null {
  const answer = videoAnswerOf(json);
  if (!answer) return null;
  if (answer.kind === 'list') {
    const total = answer.list.entries.reduce((sum, e) => sum + (e.duration ?? 0), 0);
    return [
      `A list of videos: “${answer.list.title}”${answer.list.uploader ? `, by ${answer.list.uploader}` : ''}.`,
      `It lists ${answer.list.entries.length} ${answer.list.entries.length === 1 ? 'video' : 'videos'}${total > 0 ? `, ${clockText(total)} in all` : ''}. Each would be one page of the guide, in this order.`,
      ...(limits.playlists === false
        ? ['The site’s file reads no lists of videos, so this list would not be read.']
        : []),
    ];
  }
  const video = answer.video;
  const sizes = (['360', '720', '1080', 'best'] as const).flatMap((q) => {
    const bytes = estimatedBytes(video, qualityKept(q, limits.quality));
    return bytes === null
      ? []
      : [`${q === 'best' ? 'the best' : `${q}p`}: about ${sizeWords(bytes)}`];
  });
  const words = [
    `A video: “${video.title}”${video.uploader ? `, by ${video.uploader}` : ''}${video.duration !== null ? `, ${clockText(video.duration)} long` : ''}.`,
    video.chapters.length > 0
      ? `${video.chapters.length} ${video.chapters.length === 1 ? 'chapter' : 'chapters'}: ${video.chapters
          .slice(0, 5)
          .map((c) => `${clockText(c.start)} ${c.title}`)
          .join(', ')}${video.chapters.length > 5 ? ', …' : ''}.`
      : 'No chapters.',
    limits.description === false
      ? 'Its description would not be kept: the site’s file says so.'
      : video.description.trim()
        ? `Its description begins: “${video.description.trim().slice(0, 120)}${video.description.trim().length > 120 ? '…' : ''}”`
        : 'It has no description.',
    `${video.formats.length} ${video.formats.length === 1 ? 'format' : 'formats'}, ${video.formats.filter((f) => isH264(f.vcodec)).length} of them H.264, which this app plays.`,
  ];
  if (sizes.length > 0) words.push(`Its size at ${sizes.join(', ')}.`);
  if (limits.maxSize !== undefined) {
    words.push(`The site’s file keeps no video larger than ${sizeWords(limits.maxSize * 1e6)}.`);
  }
  return words;
}
