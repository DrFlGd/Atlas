import { describe, expect, it } from 'vitest';
import {
  answerCodeOf,
  answerWords,
  failuresByCode,
  finishedWhen,
  importLive,
  liveWord,
  matchesImportFilter,
  type ImportFacts,
} from './importsView';

const NOTHING: ImportFacts = { pages: null, run: null, job: null, downloads: [], readAt: null };

describe('importLive', () => {
  it('says an import with nothing going on is finished, with its last day', () => {
    const now = new Date(2026, 11, 7, 12, 0);
    const live = importLive({ ...NOTHING, readAt: new Date(2026, 11, 6, 9, 0).toISOString() }, now);
    expect(live).toEqual({ state: 'finished', line: 'Finished yesterday', share: 1 });
  });

  it('puts a page that waits for the person before everything else', () => {
    const live = importLive({
      ...NOTHING,
      pages: { total: 10, read: 4, failed: 0 },
      run: { status: 'running', done: 1, total: 3, needsYou: true },
      downloads: [
        { noun: 'map images', job: { state: 'running', done: 1, total: 2, reason: null } },
      ],
    });
    expect(live.state).toBe('needs-you');
    expect(live.line).toBe('Needs you: a page waits in its window');
    expect(live.share).toBeCloseTo(0.4);
  });

  it('names the page a session or a job reads now', () => {
    expect(
      importLive({ ...NOTHING, run: { status: 'running', done: 2, total: 5, needsYou: false } }),
    ).toEqual({ state: 'reading', line: 'Reading page 3 of 5', share: 0.4 });
    expect(importLive({ ...NOTHING, job: { status: 'running', done: 5, total: 5 } }).line).toBe(
      'Reading page 5 of 5',
    );
    expect(importLive({ ...NOTHING, job: { status: 'pausing', done: 1, total: 5 } }).line).toBe(
      'Pausing after this page',
    );
  });

  it('says a download runs, stopped, or waits', () => {
    const one = (state: 'running' | 'stopped' | 'queued' | 'paused') =>
      importLive({
        ...NOTHING,
        downloads: [{ noun: 'pictures', job: { state, done: 1, total: 4, reason: null } }],
      });
    expect(one('running')).toEqual({
      state: 'reading',
      line: 'Downloading pictures, 25%',
      share: 0.25,
    });
    expect(one('stopped').state).toBe('needs-you');
    expect(one('stopped').line).toBe('Needs you: the download of pictures stopped');
    expect(one('queued')).toMatchObject({ state: 'waiting', line: 'Waiting to download pictures' });
    expect(one('paused')).toMatchObject({
      state: 'waiting',
      word: 'Paused',
      line: 'Download of pictures paused',
    });
    expect(liveWord(one('queued'))).toBe('Waiting');
    expect(liveWord(one('paused'))).toBe('Paused');
  });

  it('says a job waits its turn or is paused', () => {
    expect(importLive({ ...NOTHING, job: { status: 'queued', done: 0, total: 0 } })).toMatchObject({
      state: 'waiting',
      line: 'Waiting its turn in Downloads',
    });
    expect(
      importLive({ ...NOTHING, job: { status: 'paused', done: 1200, total: 3000 } }),
    ).toMatchObject({
      state: 'waiting',
      word: 'Paused',
      line: 'Paused at 1,200 of 3,000',
      share: 0.4,
    });
  });

  it('says where a session stopped, and counts pages that could not be read', () => {
    expect(
      importLive({ ...NOTHING, run: { status: 'stopped', done: 2, total: 8, needsYou: false } }),
    ).toEqual({ state: 'stopped', line: 'Stopped at 2 of 8', share: 0.25 });
    expect(importLive({ ...NOTHING, pages: { total: 8, read: 7, failed: 1 } })).toMatchObject({
      state: 'stopped',
      line: '1 page could not be read',
    });
    expect(importLive({ ...NOTHING, pages: { total: 8, read: 6, failed: 0 } })).toMatchObject({
      state: 'waiting',
      line: '6 of 8 pages read',
      share: 0.75,
    });
  });

  it('says "Not finished", not "Waiting", for pages left unread with nothing waiting to read them', () => {
    const live = importLive({ ...NOTHING, pages: { total: 8, read: 5, failed: 0 } });
    expect(liveWord(live)).toBe('Not finished');
    // What waits its turn still says so.
    const queued = importLive({
      ...NOTHING,
      pages: { total: 8, read: 5, failed: 0 },
      job: { status: 'queued', done: 0, total: 3 },
    });
    expect(liveWord(queued)).toBe('Waiting');
  });
});

describe('finishedWhen', () => {
  const now = new Date(2026, 11, 7, 12, 0);
  it('says only "Finished" without a time it can read', () => {
    expect(finishedWhen(null, now)).toBe('Finished');
    expect(finishedWhen('not a time', now)).toBe('Finished');
  });
  it('names today with its time, yesterday, and an older day by its date', () => {
    expect(finishedWhen(new Date(2026, 11, 7, 9, 7).toISOString(), now)).toMatch(
      /^Finished today, 9:07/u,
    );
    expect(finishedWhen(new Date(2026, 11, 6, 23, 0).toISOString(), now)).toBe(
      'Finished yesterday',
    );
    expect(finishedWhen(new Date(2026, 11, 3, 9, 0).toISOString(), now)).toBe('Finished 3 Dec');
    expect(finishedWhen(new Date(2025, 10, 3, 9, 0).toISOString(), now)).toBe(
      'Finished 3 Nov 2025',
    );
  });
});

describe('the filters of the list of imports', () => {
  it('counts waiting and stopped imports as not finished', () => {
    expect(matchesImportFilter('waiting', 'not-finished')).toBe(true);
    expect(matchesImportFilter('stopped', 'not-finished')).toBe(true);
    expect(matchesImportFilter('finished', 'not-finished')).toBe(false);
    expect(matchesImportFilter('reading', 'not-finished')).toBe(false);
    expect(matchesImportFilter('needs-you', 'needs-you')).toBe(true);
    expect(matchesImportFilter('finished', 'all')).toBe(true);
  });
});

describe('pages that could not be read, by the site’s answer', () => {
  it('finds the answer code a message names', () => {
    expect(answerCodeOf('The site answered 404 Not Found')).toBe('404');
    expect(answerCodeOf('It answered 503 after 3 tries')).toBe('503');
    expect(answerCodeOf('The page has no article')).toBeNull();
    // A number that is no answer code is not one.
    expect(answerCodeOf('Read 200 of 1234 pages')).toBeNull();
  });

  it('says a code in plain words, and claims no answer where the message names none', () => {
    expect(answerWords('404')).toBe('Not on the site');
    expect(answerWords('403')).toBe('Refused by the site');
    expect(answerWords('429')).toBe('The site asked to slow down');
    expect(answerWords('502')).toBe('The site had a problem');
    expect(answerWords('418')).toBe('Not read');
    expect(answerWords(null)).toBe('Could not be read');
  });

  it('counts failures by code, the most frequent first', () => {
    expect(
      failuresByCode([
        { message: 'The site answered 404 Not Found' },
        { message: 'The page has no article' },
        { message: 'The site answered 404' },
      ]),
    ).toEqual([
      { code: '404', count: 2, line: '2 pages: not on the site' },
      { code: null, count: 1, line: '1 page: could not be read' },
    ]);
  });
});
