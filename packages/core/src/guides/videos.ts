import type { Video, VideoChapter } from '@atlas/schema';
import { findSection, headingNames } from './sections';

/**
 * Moments of a video: a time, or a chapter. One link form is used for both
 * everywhere a page links to a video, as a link to a section of a page is
 * written (see `sections.ts`): the target is the video's id, and the title
 * names the moment.
 *
 * - `[the bridge](demo:video:crossing "@12:34")`: at 12 minutes 34
 *   seconds. The time is seconds (`@754`), minutes and seconds (`@12:34`)
 *   or hours, minutes and seconds (`@1:02:03`).
 * - `[the boss](demo:video:crossing "#the-boss")`: at the start of the
 *   chapter of that name (its title as a section's name, see
 *   {@link chapterNames}), or the chapter of that number (`"#3"`, the
 *   first being 1) when none has that name.
 * - Without a title, or with any other title, the video plays from its
 *   start, and the title is what the link says when pointed at.
 * - `![the boss fight](demo:video:crossing)` shows the video itself in the
 *   page, as a picture is shown: a player when its file is here, else a
 *   tile that opens it on the web.
 *
 * An app that does not know videos shows such a link as plain text.
 */

/** A moment of a video: a time in seconds, or a chapter by its name. */
export type VideoMoment = { at: number } | { chapter: string };

/** The latest time a moment may name, in seconds (100 hours). */
export const MAX_MOMENT = 360_000;

/** A time written as seconds, `m:ss` or `h:mm:ss`, in seconds; null for other text. */
export function parseClock(text: string): number | null {
  const trimmed = text.trim();
  if (/^\d{1,6}(?:\.\d+)?$/u.test(trimmed)) {
    const seconds = Number(trimmed);
    return seconds <= MAX_MOMENT ? seconds : null;
  }
  const parts = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})$/u.exec(trimmed);
  if (!parts) return null;
  const hours = Number(parts[1] ?? 0);
  const minutes = Number(parts[2]);
  const seconds = Number(parts[3]);
  if (seconds > 59 || (parts[1] !== undefined && minutes > 59)) return null;
  const total = hours * 3600 + minutes * 60 + seconds;
  return total <= MAX_MOMENT ? total : null;
}

/** A time as a clock shows it: `0:05`, `12:34` or `1:02:03` (whole seconds). */
export function clockText(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** The moment a link's title names (`"@12:34"`, `"#the-boss"`), or null for any other title. */
export function momentOfTitle(title: string | null | undefined): VideoMoment | null {
  const text = (title ?? '').trim();
  if (text.startsWith('@')) {
    const at = parseClock(text.slice(1));
    return at === null ? null : { at };
  }
  if (text.startsWith('#') && text.length > 1) {
    const chapter = text.slice(1).trim();
    return chapter ? { chapter } : null;
  }
  return null;
}

/** The title of a link to a moment, as {@link momentOfTitle} reads it. */
export function momentTitle(moment: VideoMoment): string {
  return 'at' in moment ? `@${clockText(moment.at)}` : `#${moment.chapter}`;
}

/** The names of a video's chapters, in order: each its title as a section's name. */
export function chapterNames(chapters: readonly Pick<VideoChapter, 'title'>[]): string[] {
  return headingNames(chapters.map((chapter) => chapter.title));
}

/**
 * The chapter a moment names: by its name (forgiving, as a section is
 * found), else by its number from 1; -1 for none.
 */
export function findChapter(
  chapters: readonly Pick<VideoChapter, 'title'>[],
  name: string,
): number {
  const found = findSection(name, chapterNames(chapters));
  if (found >= 0) return found;
  const number = /^\d{1,3}$/u.test(name.trim()) ? Number(name.trim()) : 0;
  return number >= 1 && number <= chapters.length ? number - 1 : -1;
}

/** Where a moment starts in a video, in seconds: 0 for a chapter it does not have. */
export function startOf(
  video: Pick<Video, 'chapters' | 'duration'>,
  moment: VideoMoment | null,
): number {
  if (!moment) return 0;
  if ('at' in moment) {
    return video.duration !== undefined ? Math.min(moment.at, video.duration) : moment.at;
  }
  const chapters = video.chapters ?? [];
  const index = findChapter(chapters, moment.chapter);
  return index >= 0 ? chapters[index]!.start : 0;
}

/** The chapter playing at a time: the last one that starts at or before it; -1 before the first. */
export function chapterAt(
  chapters: readonly Pick<VideoChapter, 'start'>[],
  seconds: number,
): number {
  let found = -1;
  chapters.forEach((chapter, i) => {
    if (chapter.start <= seconds + 0.25) found = i;
  });
  return found;
}

/**
 * What a moment says, for a location's card or a list: "12:34 — The boss"
 * (the chapter it is in, when it has chapters), or the chapter's title.
 */
export function momentWords(
  video: Pick<Video, 'chapters' | 'duration'>,
  moment: VideoMoment | null,
): string {
  const chapters = video.chapters ?? [];
  const at = startOf(video, moment);
  const index =
    moment && 'chapter' in moment ? findChapter(chapters, moment.chapter) : chapterAt(chapters, at);
  const chapter = index >= 0 ? chapters[index]!.title : null;
  return chapter ? `${clockText(at)} — ${chapter}` : clockText(at);
}

/**
 * Whether the app plays a video's file: it is kept, as MP4 (the one
 * format every window of the app plays). Any other video is a tile that
 * opens it on the web.
 */
export function isPlayable(video: Pick<Video, 'file'>): boolean {
  return video.file?.toLowerCase().endsWith('.mp4') === true;
}
