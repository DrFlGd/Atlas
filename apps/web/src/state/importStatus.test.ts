import { describe, expect, it } from 'vitest';
import { importStatusOf } from './importStatus';

const QUIET = {
  session: null,
  sessionStopped: false,
  browsing: false,
  videos: false,
  jobs: [],
  downloads: [],
};

describe('importStatusOf', () => {
  it('counts nothing while nothing goes on', () => {
    expect(importStatusOf(QUIET)).toEqual({ reading: 0, downloading: 0, needsYou: 0, waiting: 0 });
  });

  it('counts the session, browsing, videos and running jobs as reading', () => {
    expect(
      importStatusOf({
        ...QUIET,
        session: { needsYou: false },
        browsing: true,
        videos: true,
        jobs: [
          { status: 'running', shown: false },
          { status: 'pausing', shown: false },
          { status: 'queued', shown: false },
        ],
      }),
    ).toEqual({ reading: 5, downloading: 0, needsYou: 0, waiting: 1 });
  });

  it('counts a job that runs through the steps of adding once, not with its session', () => {
    expect(
      importStatusOf({
        ...QUIET,
        session: { needsYou: false },
        jobs: [{ status: 'running', shown: true }],
      }).reading,
    ).toBe(1);
  });

  it('counts what waits for the person: a page, a stopped session, a job, a stopped download', () => {
    expect(
      importStatusOf({
        ...QUIET,
        session: { needsYou: true },
        sessionStopped: true,
        jobs: [{ status: 'needs-you', shown: false }],
        downloads: ['stopped', 'running', 'queued', 'waiting', 'paused', 'done'],
      }),
    ).toEqual({ reading: 0, downloading: 1, needsYou: 4, waiting: 3 });
  });
});
