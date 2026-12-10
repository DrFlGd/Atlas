import { describe, expect, it } from 'vitest';
import { MAX_SHARED_ANSWERS, MAX_SHARED_ANSWER_CHARS, SharedAnswers } from './sharedAnswers';

const INFO = 'https://wiki.example.org/api.php?action=query&meta=siteinfo';
const answer = (status = 200, text = '{"query":{}}') => ({
  url: INFO,
  finalUrl: INFO,
  status,
  contentType: 'application/json',
  text,
});

describe('answers kept for the pages of a session', () => {
  it('hands the next page of the session the answer kept, and no other session', () => {
    const live = new Set([1, 2]);
    const kept = new SharedAnswers((id) => live.has(id));
    expect(kept.get(1, INFO)).toBeUndefined();
    kept.keep(1, INFO, answer());
    expect(kept.get(1, INFO)).toEqual(answer());
    expect(kept.get(2, INFO)).toBeUndefined();
    kept.forget(1);
    expect(kept.get(1, INFO)).toBeUndefined();
  });

  it('keeps only a whole answer of status 200 that is not too long', () => {
    const kept = new SharedAnswers(() => true);
    kept.keep(1, INFO, answer(429));
    kept.keep(1, `${INFO}&a`, { ...answer(), cut: true });
    kept.keep(1, `${INFO}&b`, answer(200, 'x'.repeat(MAX_SHARED_ANSWER_CHARS + 1)));
    expect(kept.get(1, INFO)).toBeUndefined();
    expect(kept.get(1, `${INFO}&a`)).toBeUndefined();
    expect(kept.get(1, `${INFO}&b`)).toBeUndefined();
  });

  it('keeps at most a few answers a session, and forgets a session over', () => {
    const live = new Set([1]);
    const kept = new SharedAnswers((id) => live.has(id));
    for (let n = 0; n <= MAX_SHARED_ANSWERS; n++) kept.keep(1, `${INFO}&n=${n}`, answer());
    expect(kept.get(1, `${INFO}&n=${MAX_SHARED_ANSWERS}`)).toBeUndefined();
    expect(kept.get(1, `${INFO}&n=0`)).toBeDefined();
    live.delete(1);
    live.add(2);
    kept.keep(2, INFO, answer());
    expect(kept.sessions).toBe(1);
    kept.keep(3, INFO, answer());
    expect(kept.get(3, INFO)).toBeUndefined();
  });
});
