import { describe, expect, it } from 'vitest';
import {
  checkDifferences,
  checkFactsFrom,
  checkFactsOf,
  shippedChecksOf,
  textBandOf,
} from './siteChecks';
import type { SiteTrial } from './siteTrial';

const TRIAL: SiteTrial = {
  part: 0,
  type: 'wiki',
  title: 'Welcome',
  page: '# Welcome\n\nSee [the harbour](https://wiki.example.net/wiki/Harbour) and ![a boat](trial:picture:1).',
  headings: 1,
  pictures: 1,
  fullPictures: 0,
  tables: 0,
  chapters: 0,
  problems: [],
};

describe('the facts a check keeps', () => {
  it('are read from a trial, links without pictures, text in bands', () => {
    expect(checkFactsOf(TRIAL)).toEqual({
      read: true,
      part: 0,
      title: 'Welcome',
      headings: 1,
      pictures: 1,
      links: 1,
      tables: 0,
      chapters: 0,
      contents: 0,
      text: 'short',
    });
    expect(checkFactsOf(null).read).toBe(false);
    expect(textBandOf(0)).toBe('none');
    expect(textBandOf(4_999)).toBe('medium');
    expect(textBandOf(60_000)).toBe('very long');
  });

  it('say what reads differently, in words', () => {
    const before = checkFactsOf(TRIAL);
    const now = checkFactsOf({ ...TRIAL, title: 'Home', headings: 3 });
    expect(checkDifferences(before, now)).toEqual([
      { fact: 'title', name: 'Title', expected: '“Welcome”', now: '“Home”' },
      { fact: 'headings', name: 'Headings', expected: '1', now: '3' },
    ]);
    expect(checkDifferences(before, before)).toEqual([]);
  });

  it('are read back tolerantly, and checks of another form are left out', () => {
    const facts = checkFactsOf(TRIAL);
    expect(checkFactsFrom({ ...facts, later: 1 })).toEqual(facts);
    expect(checkFactsFrom({ read: 'yes' })).toBeNull();
    expect(
      shippedChecksOf([
        {
          file: 'a.atlas-site.json',
          name: 'a.html',
          address: 'https://a.example.org/',
          html: '<p>',
          expected: facts,
        },
        {
          file: 'b.atlas-site.json',
          name: 'b.html',
          address: 'https://b.example.org/',
          expected: facts,
        },
        'not a check',
      ]).map((check) => check.file),
    ).toEqual(['a.atlas-site.json']);
  });
});
