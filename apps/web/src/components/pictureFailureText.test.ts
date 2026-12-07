import { describe, expect, it } from 'vitest';
import type { DownloadSnapshot } from '../desktop';
import { failureText, picturesLine } from './pictureFailureText';

const job = (done: number, total: number, failed: number) =>
  ({ done, total, failed }) as DownloadSnapshot;

describe('the pictures of a download, in words', () => {
  it('says how many were dealt with and how many could not be kept', () => {
    expect(picturesLine(job(12, 340, 0))).toBe('12 of 340 pictures');
    expect(picturesLine(job(1200, 1340, 3))).toBe('1,200 of 1,340 pictures, 3 could not be kept');
    expect(picturesLine(job(2, 5, 1), 'photos')).toBe('2 of 5 photos, 1 could not be kept');
  });

  it('says why one picture was not kept, with its answer code', () => {
    const failure = { url: 'https://example.test/a.svg', noAnswer: false };
    expect(failureText({ ...failure, reason: 'HTTP 406', status: 406 })).toBe('HTTP 406');
    expect(failureText({ ...failure, reason: 'not a picture', status: 200 })).toBe(
      'Answer 200: not a picture',
    );
    expect(failureText({ ...failure, reason: 'not a picture', status: null })).toBe(
      'not a picture',
    );
    expect(failureText({ ...failure, reason: 'timed out', status: null, noAnswer: true })).toBe(
      'No answer: timed out',
    );
  });
});
