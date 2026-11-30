import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ADDING,
  addingDefaultsOf,
  changedDefaults,
  clearThisTime,
  defaultsInWords,
  followFor,
  picturesFor,
  setThisTime,
  useAdding,
  usedAdding,
  usedDefaultsLine,
  wayFor,
} from './addingDefaults';

/** The default settings of adding: kept, checked, and never wider than a site's file. */

describe('the default settings as kept', () => {
  it('keeps each setting that is one, and the shipped value for anything else', () => {
    expect(addingDefaultsOf(undefined)).toEqual(DEFAULT_ADDING);
    expect(addingDefaultsOf('all')).toEqual(DEFAULT_ADDING);
    expect(
      addingDefaultsOf({
        way: 'window',
        askFirst: true,
        follow: 'everything',
        pictures: 'huge',
        licence: 'none',
        downloadImages: 'yes',
        oneTitle: false,
        look: 'every',
        take: 'all',
        other: 1,
      }),
    ).toEqual({
      ...DEFAULT_ADDING,
      way: 'window',
      askFirst: true,
      licence: 'none',
      oneTitle: false,
      look: 'every',
      take: 'all',
    });
  });

  it('keeps the captions of videos and their languages, written the way they are kept', () => {
    expect(DEFAULT_ADDING.videoCaptions).toBe('own');
    expect(DEFAULT_ADDING.videoCaptionLanguages).toBe('en');
    expect(
      addingDefaultsOf({ videoCaptions: 'auto', videoCaptionLanguages: 'EN,pt-br' }),
    ).toMatchObject({ videoCaptions: 'auto', videoCaptionLanguages: 'en, pt-BR' });
    expect(
      addingDefaultsOf({ videoCaptions: 'all', videoCaptionLanguages: 'English' }),
    ).toMatchObject({ videoCaptions: 'own', videoCaptionLanguages: 'en' });
    expect(
      defaultsInWords(
        { ...DEFAULT_ADDING, videoCaptions: 'auto', videoCaptionLanguages: 'en, de' },
        { downloads: true },
      ),
    ).toEqual(['automatic video captions too', 'video captions in en, de']);
    expect(
      defaultsInWords({ ...DEFAULT_ADDING, videoCaptions: 'none' }, { downloads: true }),
    ).toEqual(['no video captions']);
    expect(
      defaultsInWords({ ...DEFAULT_ADDING, videoCaptions: 'none' }, { downloads: false }),
    ).toEqual([]);
  });

  it('stores only what differs from the shipped settings', () => {
    expect(changedDefaults({ ...DEFAULT_ADDING })).toEqual({});
    expect(changedDefaults({ ...DEFAULT_ADDING, measure: true, follow: 'ticked' })).toEqual({
      measure: true,
      follow: 'ticked',
    });
  });
});

describe('how a site is read', () => {
  const file = { ways: ['fetch', 'window'] as const };

  it('uses the way chosen for the site, where its file still offers it', () => {
    expect(wayFor({ ways: [...file.ways] }, 'window', 'site')).toBe('window');
    expect(wayFor({ ways: [...file.ways] }, 'browse', 'site')).toBe('fetch');
  });

  it('prefers the default’s way only where the file offers it, else the file’s first', () => {
    expect(wayFor({ ways: [...file.ways] }, undefined, 'window')).toBe('window');
    expect(wayFor({ ways: [...file.ways] }, undefined, 'browse')).toBe('fetch');
    expect(wayFor({ ways: ['browse'] }, undefined, 'fetch')).toBe('browse');
    expect(wayFor({ ways: [...file.ways] }, undefined, 'site')).toBe('fetch');
  });

  it('a choice for the site wins over the default', () => {
    expect(wayFor({ ways: [...file.ways] }, 'fetch', 'window')).toBe('fetch');
    expect(picturesFor('shown', 'full')).toBe('shown');
    expect(picturesFor(undefined, 'shown')).toBe('shown');
    expect(picturesFor(undefined, 'site')).toBe('full');
    expect(followFor('all', 'ticked')).toBe('all');
    expect(followFor(null, 'ticked')).toBe('ticked');
  });
});

describe('the line that names the settings used', () => {
  it('says the shipped settings in one sentence', () => {
    expect(usedDefaultsLine({ ...DEFAULT_ADDING }, {}, { downloads: true })).toBe(
      'Default settings: each site is read as its file says first, the pages that ticked pages link to are read too, a site that states no licence asks you, and you tick what is added.',
    );
  });

  it('names what differs, and says when it is for this time', () => {
    const used = { ...DEFAULT_ADDING, follow: 'ticked' as const, take: 'all' as const };
    expect(usedDefaultsLine(used, { take: 'all' }, { downloads: true })).toBe(
      'For this time: only the pages ticked are read; everything listed is added.',
    );
  });

  it('leaves out what a build without downloads does not do', () => {
    const used = { ...DEFAULT_ADDING, pictures: 'shown' as const, measure: true };
    expect(defaultsInWords(used, { downloads: false })).toEqual([]);
    expect(defaultsInWords(used, { downloads: true })).toEqual([
      'pictures as the page shows them',
      'map pictures measured from the page',
    ]);
  });
});

describe('for this time only', () => {
  it('counts over the defaults until it is forgotten, and keeps nothing equal to them', () => {
    useAdding.setState({ defaults: { ...DEFAULT_ADDING, look: 'every' }, thisTime: {} });
    setThisTime('take', 'all');
    setThisTime('look', 'every');
    expect(useAdding.getState().thisTime).toEqual({ take: 'all' });
    expect(usedAdding()).toMatchObject({ take: 'all', look: 'every' });
    setThisTime('take', 'tick');
    expect(useAdding.getState().thisTime).toEqual({});
    setThisTime('oneTitle', false);
    clearThisTime();
    expect(usedAdding().oneTitle).toBe(true);
  });
});
