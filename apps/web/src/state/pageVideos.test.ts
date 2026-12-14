import type { PackData, Picture, Video } from '@atlas/schema';
import { describe, expect, it } from 'vitest';
import {
  choiceWords,
  freeLocal,
  jobLine,
  keptFor,
  keptPageVideoJobs,
  keptParts,
  newItems,
  packWithVideo,
  pageVideoChoice,
  jobStateWords,
  replacedParts,
  stoppedWithLeft,
  withPageVideosKept,
  withoutPageVideos,
  type PageVideoItem,
} from './pageVideos';
import type { VideoInfo } from './videoInfo';

// Made-up videos of a made-up video site: nothing here is read from a real one.
const CLIPS = 'https://clips.example.org/watch/';

const video = (local: string, pageLinks?: string[]): Video => ({
  id: `pages:video:${local}`,
  title: `The ${local}`,
  file: `videos/${local}.mp4`,
  poster: `pages:picture:${local}-poster`,
  source: { url: `${CLIPS}${local}`, site: 'Clips', readAt: '2026-12-10T00:00:00.000Z' },
  ...(pageLinks ? { pageLinks } : {}),
});

const poster = (local: string): Picture => ({
  id: `pages:picture:${local}-poster`,
  file: `pictures/${local}-poster.jpg`,
  shareable: false,
});

const pack = (videos: Video[], pictures: Picture[]): PackData =>
  ({
    manifest: { gameId: 'pages' },
    maps: [],
    guides: [],
    videos,
    pictures,
  }) as unknown as PackData;

const info: VideoInfo = {
  id: 'crossing',
  title: 'The crossing',
  url: `${CLIPS}crossing`,
  duration: 75,
  uploader: 'Made-up Maker',
  uploaderUrl: null,
  publishedOn: null,
  description: '',
  chapters: [{ start: 0, title: 'Start' }],
  width: 1280,
  height: 720,
  formats: [],
};

describe('the videos a page shows', () => {
  it('takes each address once into a job', () => {
    const before: PageVideoItem[] = [{ url: `${CLIPS}a`, words: 'A', state: 'kept' }];
    const added = newItems(before, [
      { url: `${CLIPS}a`, words: 'A again' },
      { url: `${CLIPS}b`, words: 'B' },
      { url: `${CLIPS}b`, words: 'B again' },
    ]);
    expect(added).toEqual([{ url: `${CLIPS}b`, words: 'B', state: 'waiting' }]);
  });

  it('finds the video kept for an address, with its file', () => {
    const videos = [video('a', [`${CLIPS}a`]), { ...video('b', [`${CLIPS}b`]), file: undefined }];
    expect(keptFor(videos, `${CLIPS}a`)?.id).toBe('pages:video:a');
    expect(keptFor(videos, `${CLIPS}b`)).toBeNull();
    expect(keptFor(videos, `${CLIPS}c`)).toBeNull();
  });

  it('keeps the videos the app downloaded when the importer writes the pack again', () => {
    const before = pack(
      [video('a', [`${CLIPS}a`]), video('guide'), video('b', [`${CLIPS}b`])],
      [poster('a'), poster('b'), poster('guide')],
    );
    // The importer's pack has none of them, and a picture of its own.
    const written = pack([], [{ id: 'pages:picture:map', file: 'pictures/map.png' } as Picture]);
    const kept = withPageVideosKept(written, before);
    expect(kept.videos?.map((one) => one.id)).toEqual(['pages:video:a', 'pages:video:b']);
    expect(kept.pictures?.map((one) => one.id)).toEqual([
      'pages:picture:map',
      'pages:picture:a-poster',
      'pages:picture:b-poster',
    ]);
    // A pack with the same address kept already, and a first pack: unchanged.
    const same = pack([video('other', [`${CLIPS}a`])], []);
    expect(withPageVideosKept(same, before).videos?.map((one) => one.id)).toEqual([
      'pages:video:other',
      'pages:video:b',
    ]);
    expect(withPageVideosKept(written, null)).toBe(written);
  });

  it('names a video’s files with a name no file of the pack has, whatever its case', () => {
    const taken = pack([video('crossing')], [poster('crossing')]);
    expect(freeLocal('Crossing', taken)).toBe('Crossing-2');
    expect(freeLocal('bridge', taken)).toBe('bridge');
  });

  it('keeps a download with the address the pages link to it by, and its picture for own use', () => {
    const parts = keptParts(
      pack([], []),
      { site: 'Clips' },
      {
        staged: 'abc',
        files: {
          video: 'v.mp4',
          bytes: 1000,
          info: null,
          thumbnail: 't.jpg',
          subtitles: [
            ['v.en.vtt', 'en'],
            ['v.bad.vtt', 'not a language!'],
          ],
        },
        info: null,
      },
      info,
      `${CLIPS}crossing`,
      false,
      '2026-12-10T00:00:00.000Z',
    );
    expect(parts?.video).toMatchObject({
      id: 'pages:video:crossing',
      file: 'videos/crossing.mp4',
      bytes: 1000,
      duration: 75,
      poster: 'pages:picture:crossing-poster',
      pageLinks: [`${CLIPS}crossing`],
      subtitles: [{ file: 'videos/crossing.en.vtt', language: 'en' }],
      source: { url: `${CLIPS}crossing`, site: 'Clips', credit: 'Made-up Maker' },
    });
    expect(parts?.picture).toMatchObject({ shareable: false, caption: 'The crossing' });
    expect(parts?.moves.map((move) => move.to)).toEqual([
      'videos/crossing.mp4',
      'videos/crossing.en.vtt',
      'pictures/crossing-poster.jpg',
    ]);
    const added = packWithVideo(pack([video('a')], []), parts!);
    expect(added.videos.map((one) => one.id)).toEqual(['pages:video:a', 'pages:video:crossing']);
    expect(added.pictures.map((one) => one.id)).toEqual(['pages:picture:crossing-poster']);
    // No MP4: nothing to keep.
    expect(
      keptParts(
        pack([], []),
        { site: 'Clips' },
        {
          staged: 'abc',
          files: { video: null, bytes: 0, info: null, thumbnail: null, subtitles: [] },
          info: null,
        },
        info,
        `${CLIPS}crossing`,
        false,
        '2026-12-10T00:00:00.000Z',
      ),
    ).toBeNull();
  });

  it('reads the jobs kept on this device, a job that was downloading waiting its turn again', () => {
    const jobs = keptPageVideoJobs([
      {
        id: 'pv-1',
        packId: 'pages',
        game: 'Pages',
        page: 'https://wiki.example.org/wiki/Start',
        choice: { quality: '720', captions: 'own', captionLanguages: 'en' },
        items: [
          { url: `${CLIPS}a`, words: 'A', state: 'downloading' },
          { url: `${CLIPS}b`, words: 'B', state: 'kept' },
          { url: 3, words: 'C', state: 'waiting' },
          null,
        ],
        state: 'running',
        createdAt: '2026-12-10T00:00:00.000Z',
      },
      { id: 'pv-2', packId: 'pages', choice: null },
      'nothing',
    ]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.state).toBe('queued');
    expect(jobs[0]!.items.map((item) => item.state)).toEqual(['waiting', 'kept']);
    expect(keptPageVideoJobs(null)).toEqual([]);
  });

  it('says what a job holds, and how its videos are downloaded', () => {
    expect(
      jobLine({
        items: [
          { url: 'a', words: 'A', state: 'kept' },
          { url: 'b', words: 'B', state: 'notKept' },
          { url: 'c', words: 'C', state: 'waiting' },
        ],
      }),
    ).toBe('1 of 3 videos kept, 1 not kept');
    expect(choiceWords({ quality: '720', captions: 'none', captionLanguages: 'en' })).toBe(
      '720p, no captions',
    );
  });

  it('downloads the pages’ videos only when the person asked for them', () => {
    const used = {
      pageVideos: false,
      videoQuality: '480' as const,
      videoCaptions: 'own' as const,
      videoCaptionLanguages: 'en, de',
    };
    expect(pageVideoChoice(used)).toBeNull();
    expect(pageVideoChoice({ ...used, pageVideos: true })).toEqual({
      quality: '480',
      captions: 'own',
      captionLanguages: 'en, de',
    });
  });

  it('puts a video downloaded again in place of the one kept, under its id, and names the files of the old one to remove', () => {
    const before: Video = {
      ...video('crossing', [`${CLIPS}crossing`, `${CLIPS}crossing?t=1`]),
      subtitles: [{ file: 'videos/crossing.en.vtt', language: 'en' }],
      height: 480,
    };
    const other = video('ford', [`${CLIPS}ford`]);
    const kept = pack([before, other], [poster('crossing'), poster('ford')]);
    const fresh: Video = {
      ...video('crossing-2', [`${CLIPS}crossing`]),
      height: 1080,
      subtitles: [{ file: 'videos/crossing-2.en.vtt', language: 'en' }],
    };
    // With a picture of its own: the old picture goes too.
    const withPicture = replacedParts(kept, before, {
      video: fresh,
      picture: poster('crossing-2'),
    });
    expect(withPicture.video).toMatchObject({
      id: 'pages:video:crossing',
      file: 'videos/crossing-2.mp4',
      height: 1080,
      poster: 'pages:picture:crossing-2-poster',
      pageLinks: [`${CLIPS}crossing`, `${CLIPS}crossing?t=1`],
    });
    expect(withPicture.videos.map((one) => one.id)).toEqual([
      'pages:video:crossing',
      'pages:video:ford',
    ]);
    expect(withPicture.pictures?.map((one) => one.id)).toEqual([
      'pages:picture:ford-poster',
      'pages:picture:crossing-2-poster',
    ]);
    expect(withPicture.remove).toEqual([
      'videos/crossing.mp4',
      'videos/crossing.en.vtt',
      'pictures/crossing-poster.jpg',
    ]);
    // Without one: the old picture stays, and pictures.json is not written.
    const without = replacedParts(kept, before, { video: fresh, picture: null });
    expect(without.video.poster).toBe('pages:picture:crossing-poster');
    expect(without.pictures).toBeNull();
    expect(without.remove).toEqual(['videos/crossing.mp4', 'videos/crossing.en.vtt']);
  });

  it('keeps a job the person stopped with videos left, and says how far it got', () => {
    const items: PageVideoItem[] = [
      { url: 'a', words: 'A', state: 'kept' },
      { url: 'b', words: 'B', state: 'waiting' },
      { url: 'c', words: 'C', state: 'waiting' },
    ];
    const job = { state: 'done' as const, stopped: true, items };
    expect(stoppedWithLeft(job)).toBe(true);
    expect(jobStateWords(job)).toBe('Stopped: 1 of 3 kept');
    // Nothing left: done as any other.
    const over = { ...job, items: items.map((item) => ({ ...item, state: 'kept' as const })) };
    expect(stoppedWithLeft(over)).toBe(false);
    expect(jobStateWords(over)).toBe('Done');
  });

  it('reads the videos asked again at another quality, and leaves out a quality it does not know', () => {
    const [job] = keptPageVideoJobs([
      {
        id: 'pv-1',
        packId: 'pages',
        game: 'Pages',
        page: 'https://wiki.example.org/wiki/Start',
        choice: { quality: '720', captions: 'own', captionLanguages: 'en' },
        items: [
          { url: `${CLIPS}a`, words: 'A', state: 'waiting', again: true, quality: '1080' },
          { url: `${CLIPS}b`, words: 'B', state: 'waiting', again: 'yes', quality: '9000' },
        ],
        state: 'done',
        stopped: true,
        createdAt: '2026-12-10T00:00:00.000Z',
      },
    ]);
    expect(job!.items).toEqual([
      { url: `${CLIPS}a`, words: 'A', state: 'waiting', again: true, quality: '1080' },
      { url: `${CLIPS}b`, words: 'B', state: 'waiting' },
    ]);
    expect(stoppedWithLeft(job!)).toBe(true);
  });
});

describe('withoutPageVideos (Storage, Remove the videos)', () => {
  it('drops the downloaded videos pages show, with their files, and keeps a video guide’s', () => {
    const shown = video('shown', [`${CLIPS}shown`]);
    const guide = video('guide');
    const notKept = { ...video('later', [`${CLIPS}later`]), file: undefined } as unknown as Video;
    const withCaptions = {
      ...video('spoken', [`${CLIPS}spoken`]),
      subtitles: [{ file: 'videos/spoken.en.vtt', language: 'en' }],
    } as unknown as Video;
    const { videos, remove } = withoutPageVideos([shown, guide, notKept, withCaptions]);
    expect(videos.map((one) => one.id)).toEqual([guide.id, notKept.id]);
    expect(remove).toEqual(['videos/shown.mp4', 'videos/spoken.mp4', 'videos/spoken.en.vtt']);
  });

  it('never removes a file a kept video still names', () => {
    const shared = video('shared', [`${CLIPS}shared`]);
    const guide = { ...video('guide'), file: 'videos/shared.mp4' };
    expect(withoutPageVideos([shared, guide]).remove).toEqual([]);
  });
});
