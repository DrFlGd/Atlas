import { describe, expect, it } from 'vitest';
import {
  AUDIO_FORMATS,
  MEDIA_PATH_PATTERN,
  checkMedia,
  mediaEntrySchema,
  mediaListSchema,
  mediaMimeType,
  readMediaList,
  type MediaEntry,
} from './media';
import { anyIdReadSchema, anyIdSchema, parseId } from './ids';
import { manifestSchema, packReadSchemas } from './entities';

const theme: MediaEntry = {
  id: 'lantern:media:theme',
  type: 'audio',
  title: 'The lantern theme',
  file: 'media/theme.m4a',
  mimeType: 'audio/mp4',
  bytes: 3_200_000,
  duration: 201.5,
  poster: 'lantern:picture:theme-cover',
  chapters: [
    { title: 'Opening', start: 0, end: 60 },
    { title: 'The climb', start: 60 },
  ],
  subtitles: [{ file: 'media/theme.en.vtt', language: 'en' }],
  transcripts: [{ file: 'media/theme.en.txt', language: 'en', label: 'English' }],
  source: {
    url: 'https://sounds.example.org/lantern/theme',
    site: 'Example Sounds',
    credit: 'Made-up Composer',
    license: { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
    readAt: '2026-12-11',
  },
  attachedTo: [
    { id: 'lantern:loc:bell-tower', at: 60 },
    { id: 'lantern:guide:the-climb', chapter: 'The climb' },
  ],
};

const manifest = {
  schemaVersion: 2,
  gameId: 'lantern',
  title: 'Lantern Quest',
  packVersion: '1.0.0',
  gamePatch: 'demo',
  attribution: [],
  idMigrations: {},
  media: true,
} as const;

describe('media entries', () => {
  it('writes an audio entry with every field, and the manifest says the pack has media', () => {
    expect(mediaListSchema.safeParse([theme]).success).toBe(true);
    expect(manifestSchema.safeParse(manifest).success).toBe(true);
    // A file left out of a pack file says why.
    const leftOut = { ...theme, file: undefined, bytes: undefined, notKept: 'leftOut' };
    expect(mediaEntrySchema.safeParse(leftOut).success).toBe(true);
  });

  it('writes strictly: unknown fields, types, extensions and folders are refused', () => {
    expect(mediaEntrySchema.safeParse({ ...theme, loudness: 3 }).success).toBe(false);
    expect(mediaEntrySchema.safeParse({ ...theme, type: 'video' }).success).toBe(false);
    expect(mediaEntrySchema.safeParse({ ...theme, file: 'media/theme.exe' }).success).toBe(false);
    expect(mediaEntrySchema.safeParse({ ...theme, file: 'videos/theme.mp3' }).success).toBe(false);
    expect(mediaEntrySchema.safeParse({ ...theme, file: 'media/../theme.mp3' }).success).toBe(
      false,
    );
    expect(mediaEntrySchema.safeParse({ ...theme, id: 'lantern:video:theme' }).success).toBe(false);
  });

  it('names every audio format by its extension', () => {
    for (const [extension, mime] of Object.entries(AUDIO_FORMATS)) {
      expect(MEDIA_PATH_PATTERN.test(`media/a.${extension}`), extension).toBe(true);
      expect(mediaMimeType('audio', `media/a.${extension.toUpperCase()}`)).toBe(mime);
    }
    expect(mediaMimeType('audio', 'media/a.mp4')).toBeNull();
  });

  it('reads tolerantly: unknown types and entries it cannot read are left out', () => {
    const later = {
      id: 'lantern:media:map-scan',
      type: 'document',
      title: 'A scanned map',
      file: 'media/map-scan.pdf',
    };
    const broken = { id: 'lantern:media:broken', type: 'audio' };
    const read = readMediaList([
      { ...theme, loudness: 3, attachedTo: 'not a list', duration: -1 },
      later,
      broken,
      theme,
    ]);
    expect(read.map((entry) => entry.id)).toEqual([theme.id]);
    expect(read[0]).not.toHaveProperty('loudness');
    expect(read[0]!.attachedTo).toBeUndefined();
    expect(read[0]!.duration).toBeUndefined();
    expect(readMediaList({ not: 'a list' })).toEqual([]);
  });

  it('checks what the schema cannot see', () => {
    const pack = {
      manifest: packReadSchemas.manifestSchema.parse(manifest),
      pictures: [
        { id: 'lantern:picture:theme-cover', file: 'pictures/cover.png', shareable: true },
      ],
      locations: [{ id: 'lantern:loc:bell-tower' }],
      guides: [{ id: 'lantern:guide:the-climb' }],
    } as unknown as Parameters<typeof checkMedia>[1];
    expect(checkMedia([theme], pack)).toEqual([]);
    const wrong: MediaEntry[] = [
      { ...theme, mimeType: 'audio/mpeg' },
      {
        ...theme,
        id: 'other:media:x',
        file: 'media/THEME.m4a',
        poster: 'lantern:picture:none',
        notKept: 'failed',
        chapters: [
          { title: 'b', start: 10, end: 5 },
          { title: 'a', start: 0 },
        ],
        subtitles: [],
        transcripts: [],
        attachedTo: [{ id: 'lantern:loc:nowhere' }, { id: 'other:loc:x' }],
      },
    ];
    const issues = checkMedia(wrong, pack).map((issue) => issue.path);
    expect(issues).toEqual([
      'media[0].mimeType',
      'media[1].id',
      'media[1].notKept',
      'media[1].poster',
      'media[1].chapters[0].end',
      'media[1].chapters[1].start',
      'media[1].attachedTo[0].id',
      'media[1].attachedTo[1].id',
      'media[1].file',
    ]);
  });
});

describe('ids of kinds added later', () => {
  it('media ids are content ids of their own kind', () => {
    expect(parseId('lantern:media:theme')).toEqual({
      gameId: 'lantern',
      kind: 'media',
      localId: 'theme',
    });
  });

  it('a reader takes an id of a kind it does not know; a writer does not', () => {
    expect(anyIdReadSchema.safeParse('lantern:podcast:one').success).toBe(true);
    expect(anyIdSchema.safeParse('lantern:podcast:one').success).toBe(false);
    expect(anyIdReadSchema.safeParse('lantern:Podcast:one').success).toBe(false);
    expect(parseId('lantern:podcast:one')).toBeNull();
    const links = packReadSchemas.linkSchema.safeParse({
      id: 'lantern:link:a',
      fromId: 'lantern:podcast:one',
      toId: 'lantern:loc:bell-tower',
      kind: 'about',
    });
    expect(links.success).toBe(true);
  });
});
