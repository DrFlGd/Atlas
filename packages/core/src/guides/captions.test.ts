import { describe, expect, it } from 'vitest';
import { CaptionSearch, captionCuesOf, cleanCues, parseVtt, vttTime } from './captions';

/** Made-up captions, as a video's maker writes them. */
const OWN = `WEBVTT
Kind: captions
Language: en

NOTE made-up captions of a made-up video

STYLE
::cue { color: yellow }

1
00:00:01.000 --> 00:00:04.500 line:90%
<v Guide>The waystone is <b>north</b> of the ford.</v>

2
00:01:35.250 --> 00:01:39.000
Cross the old bridge
&amp; keep to the left.

00:06:10.000 --> 00:06:12.000
`;

/**
 * Made-up automatic captions in the shape a video site's rolling captions
 * take: each cue shows the line before it again, with the new line's words
 * timed, and a short cue in between shows one line alone.
 */
const ROLLING = [
  'WEBVTT',
  'Kind: captions',
  'Language: en',
  '',
  '00:00:00.000 --> 00:00:02.330 align:start position:0%',
  ' ',
  'welcome<00:00:00.320><c> to</c><00:00:00.640><c> the</c><00:00:01.000><c> thornwood</c>',
  '',
  '00:00:02.330 --> 00:00:02.340 align:start position:0%',
  'welcome to the thornwood',
  ' ',
  '',
  '00:00:02.340 --> 00:00:05.000 align:start position:0%',
  'welcome to the thornwood',
  'the<00:00:02.800><c> stone</c><00:00:03.100><c> warden</c><00:00:03.500><c> waits</c>',
  '',
  '00:00:05.000 --> 00:00:05.010 align:start position:0%',
  'the stone warden waits',
  ' ',
  '',
  '00:00:05.010 --> 00:00:08.000 align:start position:0%',
  'the stone warden waits',
  'by<00:00:05.400><c> the</c><00:00:05.800><c> bridge</c>',
  '',
].join('\n');

describe('reading WebVTT', () => {
  it('reads times with and without hours', () => {
    expect(vttTime('00:01:02.500')).toBe(62.5);
    expect(vttTime('01:02.5')).toBe(62.5);
    expect(vttTime('1:00:00.000')).toBe(3600);
    expect(vttTime('00:61.000')).toBeNull();
    expect(vttTime('soon')).toBeNull();
  });

  it('reads cues, their marks and notes left out, and skips one without words', () => {
    expect(parseVtt(OWN)).toEqual([
      { start: 1, end: 4.5, text: 'The waystone is north of the ford.' },
      { start: 95.25, end: 99, text: 'Cross the old bridge\n& keep to the left.' },
    ]);
    expect(parseVtt('﻿WEBVTT\r\n\r\n00:00.000 --> 00:01.000\r\nOne line.\r\n')).toEqual([
      { start: 0, end: 1, text: 'One line.' },
    ]);
    expect(parseVtt('not captions at all')).toEqual([]);
    expect(parseVtt('WEBVTT\n\n00:00.000 --> later\nNo time.')).toEqual([]);
  });

  it('says each line of rolling captions once, at the cue that first shows it', () => {
    const cues = parseVtt(ROLLING);
    expect(cues).toHaveLength(5);
    expect(cues[2]!.text).toBe('welcome to the thornwood\nthe stone warden waits');
    expect(cleanCues(cues)).toEqual([
      { start: 0, end: 2.34, text: 'welcome to the thornwood' },
      { start: 2.34, end: 5.01, text: 'the stone warden waits' },
      { start: 5.01, end: 8, text: 'by the bridge' },
    ]);
    // Captions that do not roll are as they were, a line said again later kept.
    const own = parseVtt(
      'WEBVTT\n\n00:01.000 --> 00:02.000\nNo.\n\n00:03.000 --> 00:04.000\nYes.\n\n00:05.000 --> 00:06.000\nNo.',
    );
    expect(cleanCues(own).map((cue) => cue.text)).toEqual(['No.', 'Yes.', 'No.']);
    // The same cue twice in a row counts once.
    const twice = parseVtt(
      'WEBVTT\n\n00:01.000 --> 00:02.000\nOnce more.\n\n00:02.000 --> 00:03.000\nOnce more.',
    );
    expect(cleanCues(twice)).toEqual([{ start: 1, end: 3, text: 'Once more.' }]);
  });
});

describe('searching captions', () => {
  const search = new CaptionSearch([
    { videoId: 'v:crossing', cues: captionCuesOf(OWN) },
    { videoId: 'v:rolling', cues: captionCuesOf(ROLLING) },
    {
      videoId: 'v:crossing',
      cues: captionCuesOf(
        'WEBVTT\n\n00:01.200 --> 00:04.000\nDer Wegstein steht nördlich der Furt.',
      ),
    },
  ]);

  it('finds the moment a word is said, with the words around it marked', () => {
    const hits = search.find('bridge');
    expect(hits.map((hit) => [hit.videoId, hit.start])).toEqual([
      ['v:crossing', 95.25],
      ['v:rolling', 5.01],
    ]);
    const first = hits[0]!;
    expect(first.snippet).toBe('Cross the old bridge & keep to the left.');
    expect(first.marks.map(([a, b]) => first.snippet.slice(a, b))).toEqual(['bridge']);
  });

  it('joins only a cue that follows at once', () => {
    const apart = new CaptionSearch([
      {
        videoId: 'v',
        cues: [
          { start: 0, end: 2, text: 'the old' },
          { start: 3, end: 5, text: 'bridge' },
          { start: 300, end: 302, text: 'far later' },
        ],
      },
    ]);
    expect(apart.find('old bridge').map((hit) => hit.snippet)).toEqual(['the old bridge']);
    expect(apart.find('bridge later')).toEqual([]);
    expect(apart.find('bridge')[0]!.snippet).toBe('bridge');
  });

  it('finds words said over two cues once, at the first', () => {
    expect(search.find('thornwood stone warden').map((hit) => hit.start)).toEqual([0]);
    expect(search.find('warden').map((hit) => hit.start)).toEqual([2.34]);
  });

  it('lists a video’s moments in other languages with its own, by time', () => {
    expect(search.find('wegstein').map((hit) => [hit.videoId, hit.start])).toEqual([
      ['v:crossing', 1.2],
    ]);
    // The same second in two languages is one moment.
    const both = new CaptionSearch([
      { videoId: 'v', cues: [{ start: 3.2, end: 4, text: 'stone' }] },
      { videoId: 'v', cues: [{ start: 3.7, end: 4, text: 'stone' }] },
    ]);
    expect(both.find('stone')).toHaveLength(1);
  });

  it('keeps to its limits, and finds nothing for no words', () => {
    const many = new CaptionSearch([
      {
        videoId: 'v',
        cues: Array.from({ length: 20 }, (_, i) => ({
          start: i * 10,
          end: i * 10 + 2,
          text: i % 2 === 0 ? 'the ford' : 'elsewhere',
        })),
      },
    ]);
    expect(many.find('ford')).toHaveLength(5);
    expect(many.find('ford', 50, 20)).toHaveLength(10);
    expect(many.find('ford', 3, 20)).toHaveLength(3);
    expect(many.find('  ')).toEqual([]);
    expect(search.find('nothing like it')).toEqual([]);
  });
});
