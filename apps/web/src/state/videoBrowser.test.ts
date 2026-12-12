import { describe, expect, it } from 'vitest';
import { filterVideos, sitesOf, videoIdsOf, videoLinesOf, type BrowsedVideo } from './videoBrowser';

const video = (key: string, title: string, site: string, maker: string | null): BrowsedVideo => ({
  key,
  group: 'pages',
  title,
  shown: null,
  url: `https://clips.example.org/watch/${key}`,
  site,
  maker,
  duration: null,
  posterUrl: null,
  day: null,
  playable: false,
  pages: [],
  places: [],
});

describe('the videos of a game', () => {
  it('finds the videos a page shows on lines of their own, as the readers write them', () => {
    const body = [
      'Walk from the waystone.',
      '',
      '*Video:* [Crossing the \\[old\\] Thornwood](https://clips.example.org/watch/crossing)',
      '',
      'See *Video:* [in a sentence](https://clips.example.org/watch/no) here.',
      '*Video:* [The ford at night](https://clips.example.org/watch/ford)  ',
      'Video: [a cell of a table](https://clips.example.org/watch/cell)',
    ].join('\n');
    expect(videoLinesOf(body)).toEqual([
      { url: 'https://clips.example.org/watch/crossing', words: 'Crossing the [old] Thornwood' },
      { url: 'https://clips.example.org/watch/ford', words: 'The ford at night' },
    ]);
    expect(videoLinesOf('No videos here.')).toEqual([]);
  });

  it('finds the videos a page names by id', () => {
    expect(
      videoIdsOf(
        '![the boss](demo:video:boss) and [the climb](demo:video:climb "@1:00"), not demo:video:bare',
      ),
    ).toEqual(['demo:video:boss', 'demo:video:climb']);
  });

  it('searches titles, makers and sites, and keeps to a site', () => {
    const list = [
      video('a', 'Crossing the Thornwood', 'Clips', 'Made-up Maker'),
      video('b', 'Lantern festival', 'Reels', 'Festival Friends'),
      video('c', 'The ford at night', 'Clips', null),
    ];
    expect(sitesOf(list)).toEqual(['Clips', 'Reels']);
    expect(filterVideos(list, '', null).map((one) => one.key)).toEqual(['a', 'b', 'c']);
    expect(filterVideos(list, 'FORD', null).map((one) => one.key)).toEqual(['c']);
    expect(filterVideos(list, 'made-up thornwood', null).map((one) => one.key)).toEqual(['a']);
    expect(filterVideos(list, 'reels', null).map((one) => one.key)).toEqual(['b']);
    expect(filterVideos(list, '', 'Clips').map((one) => one.key)).toEqual(['a', 'c']);
    expect(filterVideos(list, 'festival', 'Clips')).toEqual([]);
  });
});
