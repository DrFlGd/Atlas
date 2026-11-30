import { describe, expect, it } from 'vitest';
import { captionKey, captionName, parseCaptionChoice, shownCaption } from './captionChoice';

/** A video's captions in the player: which are shown, and what each is called. */

const TRACKS = [
  { language: 'en' },
  { language: 'en', automatic: true },
  { language: 'de', automatic: true },
];

describe('the captions shown', () => {
  it('shows none until they are turned on, then the first', () => {
    expect(shownCaption(TRACKS, { on: false, track: 'de:automatic' })).toBe(-1);
    expect(shownCaption(TRACKS, { on: true, track: null })).toBe(0);
    expect(shownCaption([], { on: true, track: null })).toBe(-1);
  });

  it('shows the ones chosen last, else the same language, else the first', () => {
    expect(shownCaption(TRACKS, { on: true, track: 'de:automatic' })).toBe(2);
    expect(shownCaption(TRACKS, { on: true, track: 'en:automatic' })).toBe(1);
    expect(shownCaption([{ language: 'de' }, ...TRACKS], { on: true, track: 'de:automatic' })).toBe(
      3,
    );
    expect(
      shownCaption([TRACKS[0]!, { language: 'de' }], { on: true, track: 'de:automatic' }),
    ).toBe(1);
    expect(shownCaption(TRACKS, { on: true, track: 'fr' })).toBe(0);
  });

  it('keeps the choice, and reads anything else as off', () => {
    expect(captionKey(TRACKS[2]!)).toBe('de:automatic');
    expect(parseCaptionChoice({ on: true, track: 'en' })).toEqual({ on: true, track: 'en' });
    expect(parseCaptionChoice({ on: 'yes', track: 3 })).toEqual({ on: false, track: null });
    expect(parseCaptionChoice(null)).toEqual({ on: false, track: null });
  });
});

describe('the names of captions', () => {
  it('names a language, and automatic ones as automatic', () => {
    expect(captionName({ language: 'en' })).toBe('English');
    expect(captionName({ language: 'en', automatic: true })).toBe('English (automatic)');
    expect(captionName({ language: 'de', automatic: true })).toBe('German (automatic)');
    expect(captionName({ language: 'en', label: 'Made-up words' })).toBe('Made-up words');
    expect(captionName({ language: 'qqq' })).toBe('qqq');
  });
});
