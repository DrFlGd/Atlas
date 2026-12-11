import { z } from 'zod';
import { anyIdSchema, idOf, parseId } from './ids';
import {
  MAX_CHAPTERS,
  MAX_SUBTITLES,
  VIDEO_NOT_KEPT,
  chapterSchema,
  licenseSchema,
  packReadSchemas,
  type PackManifest,
} from './entities';
import type { PackData } from './files';
import type { PackIssue } from './integrity';

/**
 * The pack's media other than videos (`media.json`): audio now, and other
 * types of media later, each entry saying its `type`. Videos stay in
 * `videos.json` (see `videoSchema`), whose entries are media entries of
 * the type `video` with the fields video guides use.
 *
 * A media entry is one file a page, a location, a step of a list or route,
 * or the game as a whole can have: its type, its file in the pack's
 * `media/` folder (or why it is not there), its MIME type, its length, its
 * chapters, its timed text (`subtitles`, WebVTT) and plain transcripts,
 * where it came from with its licence, and what it belongs to
 * (`attachedTo`). The app has no player for audio yet: the format holds
 * audio now so a later version can play it without a change of format.
 *
 * Written strictly and read tolerantly, as the rest of a pack:
 *
 * - an entry of a type this app does not know, or one that cannot be read,
 *   is left out, and the others are read ({@link readMediaList});
 * - fields this app does not know are left out of what it reads (an app
 *   that changes a pack's files keeps the file's text as it is: see the
 *   file formats reference, "Keeping what a reader does not know").
 *
 * The manifest says the pack has media (`"media": true`), so an app asks
 * for `media.json` only then. A pack file carries it from version 14, and
 * its files only when the person ticked "Include audio" (see
 * `docs/pack-file-format.md`).
 */

/** The list of a pack's media other than videos. */
export const MEDIA_FILE = 'media.json';
/** The folder of a pack that holds the files of its media, their timed text and transcripts. */
export const MEDIA_DIR = 'media';

/**
 * The types of media `media.json` holds. A type added later is a new
 * value here, with its file formats in {@link MEDIA_FORMATS}; an app that
 * does not know it leaves its entries out.
 */
export const MEDIA_TYPES = ['audio'] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

/**
 * The file formats of audio a pack may keep: each file name extension and
 * the MIME type of a file that has it. These are the formats the windows
 * the app runs in (Chromium on Windows and Android, WebKit on Linux and
 * macOS) can all play, or play with their usual system parts.
 */
export const AUDIO_FORMATS = {
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  wav: 'audio/wav',
} as const satisfies Record<string, string>;

/** The file formats of each type of media, by file name extension. */
export const MEDIA_FORMATS: Readonly<Record<MediaType, Readonly<Record<string, string>>>> = {
  audio: AUDIO_FORMATS,
};

const MEDIA_NAME_SOURCE = '[A-Za-z0-9][A-Za-z0-9_.-]{0,120}';
const allExtensions = [...new Set(Object.values(MEDIA_FORMATS).flatMap(Object.keys))];

/**
 * Where a media file lives in a pack: directly in its `media/` folder,
 * named as a picture or a video is, with the extension of one of the
 * formats of {@link MEDIA_FORMATS}.
 */
export const MEDIA_PATH_PATTERN = new RegExp(
  `^${MEDIA_DIR}/${MEDIA_NAME_SOURCE}\\.(?:${allExtensions.join('|')})$`,
);
/** Where a media file's timed text lives: a WebVTT file beside it in `media/`. */
export const MEDIA_SUBTITLE_PATH_PATTERN = new RegExp(`^${MEDIA_DIR}/${MEDIA_NAME_SOURCE}\\.vtt$`);
/** Where a media file's transcript lives: a UTF-8 text file beside it in `media/`. */
export const MEDIA_TRANSCRIPT_PATH_PATTERN = new RegExp(
  `^${MEDIA_DIR}/${MEDIA_NAME_SOURCE}\\.txt$`,
);

/** The longest media a pack may describe, in seconds (100 hours). */
export const MAX_MEDIA_SECONDS = 360_000;
/** The most entries `media.json` holds. */
export const MAX_MEDIA_ENTRIES = 10_000;
/** The most transcripts one media entry may have. */
export const MAX_TRANSCRIPTS = 20;
/** The most things one media entry may belong to (`attachedTo`). */
export const MAX_ATTACHMENTS = 200;
/**
 * The largest media file a pack file carries, in bytes (16 GB: 100 hours
 * of audio at 320 kbit/s is some 14 GB). The `atlas-pack` crate says the
 * same (`MAX_MEDIA_BYTES`).
 */
export const MAX_MEDIA_BYTES = 16 * 1024 ** 3;
/** The largest timed text or transcript file a pack file carries, in bytes. */
export const MAX_MEDIA_TEXT_BYTES = 16 * 1024 ** 2;

/**
 * Why a media file is not in the pack, when it is not: the same reasons
 * as a video's (see `VIDEO_NOT_KEPT`), `leftOut` when it was left out of a
 * pack file ("Include audio" not ticked).
 */
export const MEDIA_NOT_KEPT = VIDEO_NOT_KEPT;

/** The extension of a media file's name, in lower case, or null. */
export function mediaExtension(file: string): string | null {
  const dot = file.lastIndexOf('.');
  return dot < 0 ? null : file.slice(dot + 1).toLowerCase();
}

/** The MIME type of a media file of `type` by its name, or null when the type has no such format. */
export function mediaMimeType(type: MediaType, file: string): string | null {
  const extension = mediaExtension(file);
  return extension === null ? null : (MEDIA_FORMATS[type][extension] ?? null);
}

const webUrl = z
  .string()
  .trim()
  .max(2048)
  .regex(/^https?:\/\/[^\s/?#@]+(?:[/?#]\S*)?$/i, 'must be a web address');
const isoTime = z.iso.datetime({ offset: true });
const nonEmpty = z.string().trim().min(1);
const language = z
  .string()
  .regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8}){0,3}$/u, 'must be a language such as en or pt-BR');
const mimeType = z
  .string()
  .regex(/^[a-z]+\/[a-z0-9.+-]+$/u, 'must be a MIME type such as audio/mpeg')
  .max(100);
const seconds = z.number().min(0).max(MAX_MEDIA_SECONDS);

function mediaSchemas(mode: 'write' | 'read') {
  const reading = mode === 'read';
  const record = <T extends z.core.$ZodLooseShape>(shape: T) =>
    reading
      ? z.object(shape)
      : (z.strictObject(shape) as unknown as ReturnType<typeof z.object<T>>);
  /** An optional field: when reading, a value that cannot be read counts as absent. */
  const lenient = <T extends z.ZodType>(schema: T) =>
    reading
      ? (schema.optional().catch(undefined) as unknown as z.ZodOptional<T>)
      : schema.optional();
  const licence = reading ? packReadSchemas.licenseSchema : licenseSchema;
  const chapter = reading ? packReadSchemas.chapterSchema : chapterSchema;

  /** A timed text file of a media file (WebVTT) and its language. */
  const mediaSubtitleSchema = record({
    file: z.string().regex(MEDIA_SUBTITLE_PATH_PATTERN, 'must be media/<name>.vtt'),
    language,
    label: nonEmpty.max(100).optional(),
    /** Made by its site rather than its maker. */
    automatic: lenient(z.boolean()),
  });

  /** A plain transcript of a media file (UTF-8 text) and its language. */
  const transcriptSchema = record({
    file: z.string().regex(MEDIA_TRANSCRIPT_PATH_PATTERN, 'must be media/<name>.txt'),
    language,
    label: nonEmpty.max(100).optional(),
  });

  /**
   * Where a media file came from: its page on the web, the site's name, who
   * made it, the licence its site's rules file states (none when it states
   * none), the day it was published and when it was read. Absent for a
   * file the person made or added themselves.
   */
  const mediaSourceSchema = record({
    url: webUrl,
    site: nonEmpty.max(200),
    credit: nonEmpty.max(500).optional(),
    creditUrl: webUrl.optional(),
    license: licence.optional(),
    publishedOn: z.iso.date().optional(),
    readAt: z.union([z.iso.date(), isoTime]),
  });

  /**
   * What a media entry belongs to: a content id of the pack (a page, a
   * location, a list, a step of a list, a route, a map, an area), and
   * optionally the moment of the media that is about it (`at`, seconds,
   * or `chapter`, a chapter's title). An entry that belongs to nothing
   * belongs to the game as a whole.
   */
  const attachmentSchema = record({
    id: anyIdSchema,
    at: seconds.optional(),
    chapter: nonEmpty.max(300).optional(),
  });

  const mediaEntrySchema = record({
    id: idOf('media'),
    type: z.enum(MEDIA_TYPES),
    title: nonEmpty.max(500),
    /** `media/<name>.<extension>`, relative to the pack root; absent when the file was not kept. */
    file: z
      .string()
      .regex(MEDIA_PATH_PATTERN, 'must be media/<name> with the extension of a media format')
      .optional(),
    /** The file's MIME type; when absent, the one its extension names. */
    mimeType: reading ? lenient(mimeType) : mimeType.optional(),
    /** The file's size in bytes, when it is kept. */
    bytes: z.int().nonnegative().optional(),
    /** How long it is, in seconds. */
    duration: reading
      ? lenient(z.number().positive().max(MAX_MEDIA_SECONDS))
      : z.number().positive().max(MAX_MEDIA_SECONDS).optional(),
    /** The picture shown for it (a cover): a picture of `pictures.json`. */
    poster: reading ? lenient(idOf('picture')) : idOf('picture').optional(),
    chapters: reading
      ? lenient(z.array(chapter).max(MAX_CHAPTERS))
      : z.array(chapter).max(MAX_CHAPTERS).optional(),
    subtitles: reading
      ? lenient(z.array(mediaSubtitleSchema).max(MAX_SUBTITLES))
      : z.array(mediaSubtitleSchema).max(MAX_SUBTITLES).optional(),
    transcripts: reading
      ? lenient(z.array(transcriptSchema).max(MAX_TRANSCRIPTS))
      : z.array(transcriptSchema).max(MAX_TRANSCRIPTS).optional(),
    source: reading ? lenient(mediaSourceSchema) : mediaSourceSchema.optional(),
    notKept: reading ? lenient(z.enum(MEDIA_NOT_KEPT)) : z.enum(MEDIA_NOT_KEPT).optional(),
    notKeptReason: z.string().trim().max(500).optional(),
    attachedTo: reading
      ? lenient(z.array(attachmentSchema).max(MAX_ATTACHMENTS))
      : z.array(attachmentSchema).max(MAX_ATTACHMENTS).optional(),
  });

  return {
    mediaSubtitleSchema,
    transcriptSchema,
    mediaSourceSchema,
    attachmentSchema,
    mediaEntrySchema,
  };
}

/** The schemas `media.json` is written with: strict. */
export const {
  mediaSubtitleSchema,
  transcriptSchema,
  mediaSourceSchema,
  attachmentSchema,
  mediaEntrySchema,
} = mediaSchemas('write');

/** The same schemas for reading: tolerant (see {@link readMediaList}). */
export const mediaReadSchemas = mediaSchemas('read');

/** `media.json` as it is written. */
export const mediaListSchema = z.array(mediaEntrySchema).max(MAX_MEDIA_ENTRIES);

export type MediaEntry = z.infer<typeof mediaEntrySchema>;
export type MediaSubtitle = z.infer<typeof mediaSubtitleSchema>;
export type MediaTranscript = z.infer<typeof transcriptSchema>;
export type MediaSource = z.infer<typeof mediaSourceSchema>;
export type MediaAttachment = z.infer<typeof attachmentSchema>;
export type MediaNotKept = (typeof MEDIA_NOT_KEPT)[number];

/**
 * Reads the text of `media.json` (already parsed) tolerantly: each entry
 * that can be read, in order; an entry of a type this app does not know,
 * or one that cannot be read, is left out, and so is a second entry of an
 * id. Anything but a list is no media. Never throws.
 */
export function readMediaList(value: unknown): MediaEntry[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const entries: MediaEntry[] = [];
  for (const item of value.slice(0, MAX_MEDIA_ENTRIES)) {
    const read = mediaReadSchemas.mediaEntrySchema.safeParse(item);
    if (!read.success || seen.has(read.data.id)) continue;
    seen.add(read.data.id);
    entries.push(read.data);
  }
  return entries;
}

/**
 * Checks `media.json` as a tool that writes packs must leave it, beyond
 * its schema: ids are unique and of the pack's game; a file's extension is
 * a format of its type and its `mimeType`, when given, the one of that
 * format; an entry without its file says why and one with it does not; a
 * poster is a picture of the pack; chapters are in order; what an entry
 * belongs to is in the pack; no two files share a name (also not by case).
 */
export function checkMedia(
  list: readonly MediaEntry[],
  pack: Pick<PackData, 'manifest'> & Partial<PackData>,
): PackIssue[] {
  const issues: PackIssue[] = [];
  const report = (path: string, message: string) => issues.push({ path, message });
  const { gameId } = pack.manifest;
  const pictures = new Set((pack.pictures ?? []).map((picture) => picture.id));
  const known = new Set<string>();
  for (const items of [
    pack.maps,
    pack.layers,
    pack.regions,
    pack.locations,
    pack.checklists,
    pack.checklistItems,
    pack.guides,
    pack.routes,
    pack.sections,
    pack.entities,
  ]) {
    for (const item of items ?? []) known.add(item.id);
  }
  const ids = new Set<string>();
  const files = new Map<string, string>();
  list.forEach((entry, i) => {
    const at = `media[${i}]`;
    if (ids.has(entry.id)) report(`${at}.id`, `duplicate id ${entry.id}`);
    ids.add(entry.id);
    if (parseId(entry.id)?.gameId !== gameId) {
      report(`${at}.id`, `id ${entry.id} does not start with the pack's gameId "${gameId}:"`);
    }
    if (entry.file) {
      const mime = mediaMimeType(entry.type, entry.file);
      if (mime === null) {
        report(`${at}.file`, `${entry.file} is not a file format of ${entry.type}`);
      } else if (entry.mimeType !== undefined && entry.mimeType !== mime) {
        report(
          `${at}.mimeType`,
          `must be ${mime}, the type of a .${mediaExtension(entry.file)} file`,
        );
      }
    }
    if (!entry.file && !entry.notKept)
      report(`${at}.notKept`, 'an entry without its file says why');
    if (entry.file && entry.notKept) report(`${at}.notKept`, 'an entry with its file is kept');
    if (entry.poster && !pictures.has(entry.poster)) {
      report(`${at}.poster`, `unknown picture ${entry.poster}`);
    }
    (entry.chapters ?? []).forEach((chapter, k) => {
      const previous = entry.chapters?.[k - 1];
      if (previous && chapter.start < previous.start) {
        report(`${at}.chapters[${k}].start`, 'chapters are in order of their start');
      }
      if (chapter.end !== undefined && chapter.end < chapter.start) {
        report(`${at}.chapters[${k}].end`, 'a chapter ends after it starts');
      }
    });
    (entry.attachedTo ?? []).forEach((attachment, k) => {
      if (parseId(attachment.id)?.gameId !== gameId) {
        report(`${at}.attachedTo[${k}].id`, `${attachment.id} is not of the pack's game`);
      } else if (!known.has(attachment.id)) {
        report(`${at}.attachedTo[${k}].id`, `unknown ${attachment.id}`);
      }
    });
    const named = [
      ...(entry.file ? [{ file: entry.file, path: `${at}.file` }] : []),
      ...(entry.subtitles ?? []).map((subtitle, k) => ({
        file: subtitle.file,
        path: `${at}.subtitles[${k}].file`,
      })),
      ...(entry.transcripts ?? []).map((transcript, k) => ({
        file: transcript.file,
        path: `${at}.transcripts[${k}].file`,
      })),
    ];
    for (const { file, path } of named) {
      const key = file.toLowerCase();
      const first = files.get(key);
      if (first !== undefined) report(path, `${file} is also the file of ${first}`);
      else files.set(key, path);
    }
  });
  return issues;
}

/** Whether a manifest says its pack has media (`media.json`). */
export const hasMedia = (manifest: PackManifest): boolean => manifest.media === true;
