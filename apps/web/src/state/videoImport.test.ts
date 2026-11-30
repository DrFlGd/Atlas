import { describe, expect, it } from 'vitest';
import { captionLanguagesOf } from './addingDefaults';
import { captionLimits, captionsFor, captionsOf, limitsFor } from './videoImport';
import { ownCaptionLanguages, type VideoSiteRules } from './videoInfo';

/** The captions a video import asks yt-dlp for, and how the pack lists them. */

const site = (limits: VideoSiteRules['limits']): VideoSiteRules => ({
  key: 'clips',
  site: 'Clips',
  hosts: ['clips.example.org'],
  limits,
  replaces: null,
  own: false,
});

const NONE = site({});
const OWN = site({ subtitles: ['en', 'de'] });
const AUTO = site({ subtitles: ['en', 'de'], autoSubtitles: true });

describe('the captions an import may choose', () => {
  it('offers only what the site’s file allows', () => {
    expect(captionsFor(null)).toEqual(['none']);
    expect(captionsFor(NONE)).toEqual(['none']);
    expect(captionsFor(OWN)).toEqual(['none', 'own']);
    expect(captionsFor(AUTO)).toEqual(['none', 'own', 'auto']);
  });

  it('asks for the languages chosen that the file lists, automatic ones only where both allow', () => {
    expect(captionLimits(AUTO, 'none', 'en')).toEqual({ subtitles: [], autoSubtitles: false });
    expect(captionLimits(AUTO, 'own', 'en')).toEqual({ subtitles: ['en'], autoSubtitles: false });
    expect(captionLimits(AUTO, 'auto', 'en, DE, fr')).toEqual({
      subtitles: ['en', 'de'],
      autoSubtitles: true,
    });
    // A file that keeps the maker's own only.
    expect(captionLimits(OWN, 'auto', 'en')).toEqual({ subtitles: ['en'], autoSubtitles: false });
    // A file that keeps none, or no language of those chosen.
    expect(captionLimits(NONE, 'auto', 'en')).toEqual({ subtitles: [], autoSubtitles: false });
    expect(captionLimits(AUTO, 'auto', 'fr')).toEqual({ subtitles: [], autoSubtitles: false });
    expect(limitsFor(AUTO, '720', 'auto', 'en')).toMatchObject({
      quality: 720,
      subtitles: ['en'],
      autoSubtitles: true,
    });
    expect(limitsFor(AUTO, '720')).toMatchObject({ subtitles: [], autoSubtitles: false });
  });

  it('reads a languages field as codes, each once', () => {
    expect(captionLanguagesOf('en')).toEqual(['en']);
    expect(captionLanguagesOf(' EN , pt-br;de de  x1 ')).toEqual(['en', 'pt-BR', 'de']);
    expect(captionLanguagesOf('English')).toEqual([]);
  });
});

describe('the captions a download kept', () => {
  const info = JSON.stringify({
    id: 'abc',
    subtitles: { en: [{ ext: 'vtt' }] },
    automatic_captions: { en: [{ ext: 'vtt' }], de: [{ ext: 'vtt' }] },
  });
  const got = {
    info,
    files: {
      video: 'video.mp4',
      bytes: 10,
      info: 'video.info.json',
      thumbnail: null,
      subtitles: [
        ['video.de.vtt', 'de'],
        ['video.en.vtt', 'en'],
      ] as [string, string][],
    },
  };

  it('marks as automatic those in no language the maker made captions in', () => {
    expect(ownCaptionLanguages(info)).toEqual(new Set(['en']));
    expect(ownCaptionLanguages('not json')).toBeNull();
    expect(captionsOf(got, 'abc', true)).toEqual([
      { file: 'video.de.vtt', to: 'videos/abc.de.vtt', language: 'de', automatic: true },
      { file: 'video.en.vtt', to: 'videos/abc.en.vtt', language: 'en', automatic: false },
    ]);
  });

  it('marks none as automatic when none were asked for, or the details cannot be read', () => {
    expect(captionsOf(got, 'abc', false).map((one) => one.automatic)).toEqual([false, false]);
    expect(captionsOf({ ...got, info: null }, 'abc', true).map((one) => one.automatic)).toEqual([
      false,
      false,
    ]);
  });
});
