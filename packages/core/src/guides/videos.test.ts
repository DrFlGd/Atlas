import { describe, expect, it } from 'vitest';
import {
  chapterAt,
  chapterNames,
  clockText,
  findChapter,
  isPlayable,
  momentOfTitle,
  momentTitle,
  momentWords,
  parseClock,
  startOf,
} from './videos';

const video = {
  duration: 600,
  chapters: [
    { title: 'Start', start: 0 },
    { title: 'The Bridge', start: 95 },
    { title: 'The Bridge', start: 200 },
    { title: 'Ember Keeper’s Hall', start: 420 },
  ],
};

describe('moments of a video', () => {
  it('reads times as seconds, minutes and seconds, or hours too', () => {
    expect(parseClock('754')).toBe(754);
    expect(parseClock('12:34')).toBe(754);
    expect(parseClock('1:02:03')).toBe(3723);
    expect(parseClock('0:05')).toBe(5);
    expect(parseClock('1:60')).toBeNull();
    expect(parseClock('1:2:3')).toBeNull();
    expect(parseClock('soon')).toBeNull();
    expect(parseClock('9999999')).toBeNull();
  });

  it('writes times as a clock shows them', () => {
    expect(clockText(5)).toBe('0:05');
    expect(clockText(754.9)).toBe('12:34');
    expect(clockText(3723)).toBe('1:02:03');
  });

  it('reads a moment from a link title, and writes it back', () => {
    expect(momentOfTitle('@12:34')).toEqual({ at: 754 });
    expect(momentOfTitle('#the-bridge')).toEqual({ chapter: 'the-bridge' });
    expect(momentOfTitle('A tooltip')).toBeNull();
    expect(momentOfTitle('@later')).toBeNull();
    expect(momentOfTitle(null)).toBeNull();
    expect(momentTitle({ at: 754 })).toBe('@12:34');
    expect(momentTitle({ chapter: 'the-bridge' })).toBe('#the-bridge');
  });

  it('names chapters as sections are named, and finds them forgivingly or by number', () => {
    expect(chapterNames(video.chapters)).toEqual([
      'start',
      'the-bridge',
      'the-bridge-2',
      'ember-keepers-hall',
    ]);
    expect(findChapter(video.chapters, 'The_Bridge')).toBe(1);
    expect(findChapter(video.chapters, 'the-bridge-2')).toBe(2);
    expect(findChapter(video.chapters, '4')).toBe(3);
    expect(findChapter(video.chapters, 'nowhere')).toBe(-1);
  });

  it('starts a moment where it says, within the video', () => {
    expect(startOf(video, null)).toBe(0);
    expect(startOf(video, { at: 754 })).toBe(600);
    expect(startOf(video, { chapter: 'ember-keepers-hall' })).toBe(420);
    expect(startOf(video, { chapter: 'nowhere' })).toBe(0);
    expect(chapterAt(video.chapters, 100)).toBe(1);
    expect(chapterAt([{ start: 10 }], 2)).toBe(-1);
  });

  it('says a moment with the chapter it is in', () => {
    expect(momentWords(video, { at: 210 })).toBe('3:30 — The Bridge');
    expect(momentWords(video, { chapter: 'ember-keepers-hall' })).toBe(
      '7:00 — Ember Keeper’s Hall',
    );
    expect(momentWords({}, { at: 61 })).toBe('1:01');
  });

  it('plays only a kept MP4 file', () => {
    expect(isPlayable({ file: 'videos/a.mp4' })).toBe(true);
    expect(isPlayable({})).toBe(false);
  });
});
