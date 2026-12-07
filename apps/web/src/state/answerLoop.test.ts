import { DEFAULT_ANSWER_RULES, type AnswerRuleLayers } from '@atlas/importer-api';
import { describe, expect, it } from 'vitest';
import { askFollowingRules, type AnswerLoop } from './answerLoop';

interface Answer {
  status: number;
  retryAfter: string | null;
  text: string;
}

const SHIPPED: AnswerRuleLayers = { settings: { ...DEFAULT_ANSWER_RULES } };
const NOW = Date.parse('2026-12-07T10:00:00Z');

/** A site that answers each try in turn (an Error: no answer), with what the loop did. */
function site(answers: (Answer | Error)[], layers: AnswerRuleLayers = SHIPPED, page = true) {
  const seen = {
    tries: 0,
    waits: [] as number[],
    held: [] as number[],
    logged: [] as { status: number | null; next: string; rule: string }[],
    notes: [] as (string | null)[],
  };
  const loop: AnswerLoop<Answer> = {
    once: () => {
      const next = answers[seen.tries++];
      if (!next) throw new Error('no more answers in the test');
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    },
    layers,
    page,
    wait: (ms) => {
      seen.waits.push(ms);
      return Promise.resolve(true);
    },
    holdSite: (ms) => seen.held.push(ms),
    log: (facts, decision) =>
      seen.logged.push({ status: facts.status, next: decision.next, rule: decision.ruleText }),
    note: (text) => seen.notes.push(text),
    current: () => true,
    now: () => NOW,
  };
  return { loop, seen };
}

const answer = (status: number, retryAfter: string | null = null, text = '<p>A page</p>') => ({
  status,
  retryAfter,
  text,
});

describe('following the rule of each answer', () => {
  it('hands a success back at once, even with a Retry-After, and logs nothing', async () => {
    const { loop, seen } = site([answer(200, '3600')]);
    expect(await askFollowingRules(loop)).toEqual({
      kind: 'answer',
      answer: answer(200, '3600'),
      skipped: null,
    });
    expect(seen).toMatchObject({ tries: 1, waits: [], held: [], logged: [], notes: [] });
  });

  it('skips a page the site refuses, says its code, and does not ask again', async () => {
    const { loop, seen } = site([answer(403)]);
    const end = await askFollowingRules(loop);
    expect(end).toMatchObject({
      kind: 'answer',
      skipped: 'The site answered 403 Forbidden, so this page was not read.',
    });
    expect(seen.tries).toBe(1);
    expect(seen.logged).toEqual([
      { status: 403, next: 'skip', rule: '403 Forbidden in Settings, as shipped: skip the page' },
    ]);
  });

  it('pauses the whole site on 429, honouring Retry-After, and goes on once it answers', async () => {
    const { loop, seen } = site([answer(429, '90'), answer(200)]);
    const end = await askFollowingRules(loop);
    expect(end).toMatchObject({ kind: 'answer', skipped: null });
    expect(seen.waits).toEqual([90_000]);
    expect(seen.held).toEqual([90_000]);
    expect(seen.notes[0]).toContain('The site answered 429 Too Many Requests');
    expect(seen.notes.at(-1)).toBeNull();
  });

  it('stops the session after 503 four times in a row', async () => {
    const { loop, seen } = site([answer(503), answer(503), answer(503), answer(503)]);
    const end = await askFollowingRules(loop);
    expect(end).toEqual({
      kind: 'stop',
      message:
        'The site answered 503 Service Unavailable 4 times in a row: it is not serving pages just now, so this app stopped and read no more pages. You can read the rest later.',
    });
    expect(seen.waits).toEqual([60_000, 120_000, 240_000]);
    expect(seen.logged.map((line) => line.next)).toEqual(['again', 'again', 'again', 'stop']);
  });

  it('tries a server error again, then skips the page without stopping', async () => {
    const { loop, seen } = site([answer(502), answer(502), answer(500)]);
    const end = await askFollowingRules(loop);
    expect(end).toMatchObject({
      kind: 'answer',
      skipped:
        'The site answered 500 Internal Server Error 3 times in a row, so this page was not read.',
    });
    expect(seen.waits).toEqual([10_000, 20_000]);
    expect(seen.held).toEqual([]);
  });

  it('tries again when there is no answer, then fails the page with why', async () => {
    const { loop } = site([new Error('The site did not answer in time.'), answer(200)]);
    expect(await askFollowingRules(loop)).toMatchObject({ kind: 'answer', skipped: null });
    const { loop: gone } = site([new Error('reset'), new Error('reset'), new Error('reset')]);
    expect(await askFollowingRules(gone)).toEqual({
      kind: 'failed',
      message: 'The site gave no answer 3 times in a row (reset), so this page was not read.',
    });
  });

  it('stops at a check page, whatever its code, and only for a page', async () => {
    const check = '<title>Verify you are human</title>';
    const { loop } = site([answer(503, '5', check)]);
    const end = await askFollowingRules(loop);
    expect(end.kind).toBe('stop');
    expect(end.kind === 'stop' && end.message).toContain('asks to confirm you are a person');
    const { loop: sheet } = site([answer(200, null, check)], SHIPPED, false);
    expect(await askFollowingRules(sheet)).toMatchObject({ kind: 'answer', skipped: null });
  });

  it('follows the site’s own rule over Settings', async () => {
    const layers: AnswerRuleLayers = { ...SHIPPED, site: { '404': { do: 'stop' } } };
    const { loop, seen } = site([answer(404)], layers);
    expect((await askFollowingRules(loop)).kind).toBe('stop');
    expect(seen.logged[0]!.rule).toBe('404 Not Found in the site’s rules file: stop the session');
  });

  it('ends without an answer when the session ends while it waits', async () => {
    const { loop } = site([answer(429)]);
    loop.wait = () => Promise.resolve(false);
    expect(await askFollowingRules(loop)).toEqual({ kind: 'ended' });
  });
});
