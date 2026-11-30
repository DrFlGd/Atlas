import { packDataSchema } from '@atlas/schema';
import { describe, expect, it } from 'vitest';
import {
  descriptionBody,
  estimatedBytes,
  qualityKept,
  sourceOf,
  videoAnswerOf,
  videoGuideParts,
  videoPackId,
  videoTrialWords,
  type VideoInfo,
} from './videoInfo';

/** A made-up video of a made-up site, in the shape yt-dlp gives one. */
const CLIP = {
  id: 'abc_1',
  title: 'Made-up clip abc',
  duration: 754,
  webpage_url: 'https://clips.example.org/watch/abc_1',
  _type: 'video',
  uploader: 'Made-up Maker',
  uploader_url: 'https://clips.example.org/maker',
  upload_date: '20261101',
  description: 'A made-up clip.\nMore at https://clips.example.org/more_here\n\n# not a heading',
  chapters: [
    { title: 'Start', start_time: 0, end_time: 95 },
    { title: 'The Bridge', start_time: 95, end_time: 754 },
  ],
  width: 1280,
  height: 720,
  formats: [
    {
      format_id: '136',
      ext: 'mp4',
      vcodec: 'avc1.4d401f',
      acodec: 'none',
      height: 720,
      filesize: 2_000_000,
    },
    {
      format_id: '137',
      ext: 'mp4',
      vcodec: 'avc1.640028',
      acodec: 'none',
      height: 1080,
      filesize: 5_000_000,
    },
    {
      format_id: '248',
      ext: 'webm',
      vcodec: 'vp9',
      acodec: 'none',
      height: 1080,
      filesize: 4_000_000,
    },
    { format_id: '140', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', filesize: 500_000 },
  ],
};

const LIST = {
  _type: 'playlist',
  id: 'L1',
  title: 'Made-up list',
  uploader: 'Made-up Maker',
  webpage_url: 'https://clips.example.org/list/L1',
  entries: [
    { id: 'one', title: 'One', url: 'https://clips.example.org/watch/one', duration: 60 },
    { id: 'two', title: 'Two', url: 'https://clips.example.org/watch/two', duration: null },
    { title: 'No id' },
  ],
};

const SITE = { site: 'Clips', limits: {}, licence: undefined };

function clip(): VideoInfo {
  const answer = videoAnswerOf(JSON.stringify(CLIP));
  if (answer?.kind !== 'video') throw new Error('expected a video');
  return answer.video;
}

describe('what yt-dlp says of an address', () => {
  it('reads one video, with its chapters and maker', () => {
    const video = clip();
    expect(video.title).toBe('Made-up clip abc');
    expect(video.publishedOn).toBe('2026-11-01');
    expect(video.chapters.map((c) => c.title)).toEqual(['Start', 'The Bridge']);
    expect(video.formats).toHaveLength(4);
    expect(videoPackId({ kind: 'video', video })).toBe('video-abc-1');
  });

  it('reads a list of videos, leaving out an entry without an address', () => {
    const answer = videoAnswerOf(JSON.stringify(LIST));
    expect(answer?.kind).toBe('list');
    if (answer?.kind !== 'list') return;
    expect(answer.list.entries.map((e) => e.id)).toEqual(['one', 'two']);
    expect(videoPackId(answer)).toBe('videos-l1');
  });

  it('reads nothing from anything else', () => {
    expect(videoAnswerOf('not json')).toBeNull();
    expect(videoAnswerOf('{"title":"no id"}')).toBeNull();
    expect(
      videoAnswerOf(JSON.stringify({ ...CLIP, webpage_url: 'file:///etc/passwd' })),
    ).toBeNull();
  });
});

describe('the size of a video at a quality', () => {
  it('adds the H.264 picture and the AAC sound the app asks for', () => {
    const video = clip();
    expect(estimatedBytes(video, 720)).toBe(2_500_000);
    expect(estimatedBytes(video, 1080)).toBe(5_500_000);
    expect(estimatedBytes(video, null)).toBe(5_500_000);
  });

  it('works one out from the length when the formats are not known', () => {
    const small = estimatedBytes({ formats: [], duration: 60 }, 360)!;
    const large = estimatedBytes({ formats: [], duration: 60 }, 1080)!;
    expect(small).toBeGreaterThan(0);
    expect(large).toBeGreaterThan(small);
    expect(estimatedBytes({ formats: [], duration: null }, 720)).toBeNull();
  });

  it('keeps the lower of the quality chosen and the one the site allows', () => {
    expect(qualityKept('1080', 720)).toBe(720);
    expect(qualityKept('best', 720)).toBe(720);
    expect(qualityKept('480', 720)).toBe(480);
    expect(qualityKept('best', undefined)).toBeNull();
  });
});

describe('a video guide made from what was read', () => {
  it('is a page for each video showing it, its description as text, and a valid pack', () => {
    const parts = videoGuideParts(
      'video-abc-1',
      SITE,
      [
        {
          order: 0,
          info: clip(),
          file: { path: 'videos/abc_1.mp4', bytes: 2_500_000 },
          poster: 'pictures/abc_1-poster.jpg',
          subtitles: [{ file: 'videos/abc_1.en.vtt', language: 'en' }],
        },
      ],
      '2026-11-30T00:00:00Z',
    );
    expect(parts.guides).toHaveLength(1);
    expect(parts.guides[0]!.video).toBe('video-abc-1:video:abc_1');
    expect(parts.videos[0]!.chapters).toHaveLength(2);
    expect(parts.videos[0]!.source.credit).toBe('Made-up Maker');
    expect(parts.pictures[0]!.shareable).toBe(false);
    const pack = {
      manifest: {
        schemaVersion: 2,
        gameId: 'video-abc-1',
        title: 'Made-up clip abc',
        packVersion: '1.0.0',
        gamePatch: 'any',
        attribution: [{ name: 'Clips' }],
        idMigrations: {},
      },
      maps: [],
      layers: [],
      regions: [],
      categoryGroups: [],
      categories: [],
      locations: [],
      entities: [],
      checklists: [],
      checklistItems: [],
      links: [],
      presets: [],
      ...parts,
    };
    expect(packDataSchema.safeParse(pack).error?.issues ?? []).toEqual([]);
  });

  it('keeps a video not kept as a tile with its reason, and the pages already there', () => {
    const first = videoGuideParts('videos-l1', SITE, [{ order: 0, info: clip() }], 'now');
    const next = videoGuideParts(
      'videos-l1',
      SITE,
      [
        {
          order: 1,
          info: { ...clip(), id: 'big', title: 'Big' },
          notKept: { why: 'tooLarge', reason: 'It is larger than 10 MB.' },
        },
      ],
      'now',
      first,
    );
    expect(next.guides.map((g) => g.title)).toEqual(['Made-up clip abc', 'Big']);
    expect(next.videos[1]).toMatchObject({ notKept: 'tooLarge' });
    expect(next.videos[1]!.file).toBeUndefined();
  });

  it('records the licence and credit the site’s file gives', () => {
    const source = sourceOf(
      { site: 'Clips', licence: { known: 'CC BY 4.0', credit: 'The Clips makers' } },
      clip(),
      '2026-11-30',
    );
    expect(source).toMatchObject({ license: { name: 'CC BY 4.0' }, credit: 'The Clips makers' });
    expect(source.creditUrl).toBeUndefined();
  });

  it('keeps a description as text, its addresses links', () => {
    const body = descriptionBody(CLIP.description);
    expect(body).toContain('<https://clips.example.org/more_here>');
    expect(body).toContain('\\# not a heading');
    expect(body.split('\n\n')).toHaveLength(2);
  });
});

describe('trying a video part on a video’s saved details', () => {
  it('says what the app would keep, at each quality', () => {
    const words = videoTrialWords(JSON.stringify(CLIP), { quality: 720 })!;
    expect(words[0]).toContain('Made-up clip abc');
    expect(words.join(' ')).toContain('2 chapters');
    expect(words.join(' ')).toContain('720p');
    expect(videoTrialWords('{}', {})).toBeNull();
  });
});
