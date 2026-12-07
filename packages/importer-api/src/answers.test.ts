import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ANSWER_RULES,
  MAX_ANSWER_WAIT_MS,
  answerFactsOf,
  answerKeyName,
  answerRuleFor,
  answerRulesOf,
  answerRulesSchema,
  checkSiteRules,
  decideAnswer,
  isPersonCheck,
  retryAfterMs,
  statusText,
  type AnswerFacts,
  type AnswerRuleLayers,
} from './index';

const SHIPPED: AnswerRuleLayers = { settings: { ...DEFAULT_ANSWER_RULES } };

const status = (code: number, retryAfter: string | null = null): AnswerFacts => ({
  status: code,
  retryAfter,
  personCheck: false,
  networkError: null,
});

const noAnswer = (why: string): AnswerFacts => ({
  status: null,
  retryAfter: null,
  personCheck: false,
  networkError: why,
});

const NOW = Date.parse('2026-12-07T10:00:00Z');

describe('the words of a code', () => {
  it('says each code with its standard reason', () => {
    expect(statusText(400)).toBe('400 Bad Request');
    expect(statusText(403)).toBe('403 Forbidden');
    expect(statusText(429)).toBe('429 Too Many Requests');
    expect(statusText(503)).toBe('503 Service Unavailable');
    expect(statusText(520)).toBe('520');
    expect(answerKeyName('5xx')).toBe('Other 5xx');
    expect(answerKeyName('network')).toBe('No answer');
  });
});

describe('what this app does after an answer, as shipped', () => {
  it('never counts a success or a redirect, whatever its Retry-After says', () => {
    for (const code of [200, 204, 301, 304]) {
      expect(decideAnswer(status(code, '120'), 1, SHIPPED, NOW)).toBeNull();
    }
  });

  it('skips a page the site refused or does not have, and goes on', () => {
    for (const code of [400, 401, 403, 404, 410, 451, 418]) {
      const decision = decideAnswer(status(code), 1, SHIPPED, NOW)!;
      expect(decision.next, String(code)).toBe('skip');
      expect(decision.message).toBe(
        `The site answered ${statusText(code)}, so this page was not read.`,
      );
    }
  });

  it('pauses the session on 429 and 503, honouring Retry-After, then stops', () => {
    const first = decideAnswer(status(429, '120'), 1, SHIPPED, NOW)!;
    expect(first).toMatchObject({ next: 'again', pauseAll: true, waitMs: 120_000, key: '429' });
    expect(first.message).toBe(
      'The site answered 429 Too Many Requests: it asks this app to slow down. Every page of this site waits 2 min, then asks again (try 2 of 4).',
    );
    // Without Retry-After the wait doubles from a minute.
    expect(decideAnswer(status(503), 1, SHIPPED, NOW)!.waitMs).toBe(60_000);
    expect(decideAnswer(status(503), 2, SHIPPED, NOW)!.waitMs).toBe(120_000);
    expect(decideAnswer(status(503), 3, SHIPPED, NOW)!.waitMs).toBe(240_000);
    const last = decideAnswer(status(503), 4, SHIPPED, NOW)!;
    expect(last.next).toBe('stop');
    expect(last.message).toBe(
      'The site answered 503 Service Unavailable 4 times in a row: it is not serving pages just now, so this app stopped and read no more pages. You can read the rest later.',
    );
  });

  it('stops at once when a site asks for a longer wait than this app waits', () => {
    const decision = decideAnswer(status(429, '7200'), 1, SHIPPED, NOW)!;
    expect(decision.next).toBe('stop');
    expect(decision.message).toContain('asked this app to wait 120 min, longer than it waits');
  });

  it('reads Retry-After as seconds or as a date', () => {
    expect(retryAfterMs('30', NOW)).toBe(30_000);
    expect(retryAfterMs('Mon, 07 Dec 2026 10:01:00 GMT', NOW)).toBe(60_000);
    expect(retryAfterMs('Mon, 07 Dec 2026 09:00:00 GMT', NOW)).toBe(0);
    expect(retryAfterMs('soon', NOW)).toBeNull();
    expect(retryAfterMs(null, NOW)).toBeNull();
  });

  it('tries a server error again a few times, then skips the page', () => {
    for (const code of [500, 502, 504, 520]) {
      const first = decideAnswer(status(code), 1, SHIPPED, NOW)!;
      expect(first).toMatchObject({ next: 'again', pauseAll: false, waitMs: 10_000 });
      expect(decideAnswer(status(code), 2, SHIPPED, NOW)!.waitMs).toBe(20_000);
      expect(decideAnswer(status(code), 3, SHIPPED, NOW)!.next).toBe('skip');
    }
    expect(decideAnswer(status(520), 1, SHIPPED, NOW)!.key).toBe('5xx');
  });

  it('tries again when the site did not answer, then skips the page', () => {
    const first = decideAnswer(noAnswer('The site did not answer in time.'), 1, SHIPPED, NOW)!;
    expect(first).toMatchObject({ next: 'again', key: 'network' });
    expect(first.message).toBe(
      'The site gave no answer (the site did not answer in time). This app waits 10 s, then asks again (try 2 of 3).',
    );
    expect(decideAnswer(noAnswer('reset'), 3, SHIPPED, NOW)!.next).toBe('skip');
  });

  it('stops at a page that asks to confirm the reader is a person, whatever its code', () => {
    const page = '<html><head><title>Just a moment...</title></head></html>';
    for (const code of [200, 403, 429, 503]) {
      const decision = decideAnswer(answerFactsOf({ status: code, text: page }), 1, SHIPPED, NOW)!;
      expect(decision.key).toBe('person-check');
      expect(decision.next).toBe('stop');
      expect(decision.message).toContain('asks to confirm you are a person');
      expect(decision.message).not.toContain('slow down');
    }
    expect(isPersonCheck('<p>An article about the words just a moment and captchas.</p>')).toBe(
      false,
    );
  });
});

describe('where a rule comes from', () => {
  it('takes the site’s rule over Settings, and a code’s rule over its class', () => {
    const layers: AnswerRuleLayers = {
      site: { '5xx': { do: 'skip' }, '403': { do: 'stop' } },
      settings: { ...DEFAULT_ANSWER_RULES, '404': { do: 'stop' } },
      changed: new Set(['404']),
    };
    expect(answerRuleFor('502', layers)).toEqual({
      key: '5xx',
      rule: { do: 'skip' },
      from: 'site',
    });
    expect(answerRuleFor('403', layers).from).toBe('site');
    expect(answerRuleFor('404', layers)).toEqual({
      key: '404',
      rule: { do: 'stop' },
      from: 'settings',
    });
    expect(answerRuleFor('410', layers).from).toBe('shipped');
    const decision = decideAnswer(status(502), 1, layers, NOW)!;
    expect(decision.ruleText).toBe('Other 5xx in the site’s rules file: skip the page');
  });

  it('never lets a class cover 429 or 503, nor a rule skip or retry them', () => {
    const layers: AnswerRuleLayers = {
      site: { '5xx': { do: 'skip' }, '4xx': { do: 'retry' }, '429': { do: 'skip' } },
      settings: { ...DEFAULT_ANSWER_RULES },
    };
    expect(answerRuleFor('503', layers).rule.do).toBe('pause');
    expect(answerRuleFor('429', layers).rule.do).toBe('pause');
    expect(answerRulesOf({ '429': { do: 'retry' }, '503': { do: 'stop' } })).toEqual({
      '503': { do: 'stop' },
    });
  });

  it('keeps only usable rules from a stored value', () => {
    expect(
      answerRulesOf({
        '404': { do: 'stop' },
        '200': { do: 'stop' },
        '500': { do: 'retry', tries: 99 },
        '502': { do: 'jump' },
        network: { do: 'skip' },
      }),
    ).toEqual({ '404': { do: 'stop' }, network: { do: 'skip' } });
    expect(answerRulesOf(null)).toEqual({});
  });
});

describe('answers in a site rules file', () => {
  const file = (answers: unknown) => ({
    format: 'atlas-site-rules',
    version: 1,
    site: { id: 'made-up-wiki', name: 'Made-up wiki', hosts: ['wiki.example.org'] },
    parts: [
      {
        type: 'wiki',
        reader: 'mediawiki',
        reading: { ways: ['fetch'], answers },
      },
    ],
  });

  it('takes rules by code, class and network', () => {
    const answers = {
      '403': { do: 'stop' },
      '5xx': { do: 'retry', tries: 3, waitMs: 5000 },
      network: { do: 'skip' },
      '429': { do: 'pause', tries: 5, waitMs: 120_000 },
    };
    expect(answerRulesSchema.safeParse(answers).success).toBe(true);
    expect(checkSiteRules(file(answers)).ok).toBe(true);
  });

  it('refuses a rule that skips 429 or 503, an unknown code and a wait too long', () => {
    for (const answers of [
      { '429': { do: 'skip' } },
      { '503': { do: 'retry' } },
      { '302': { do: 'skip' } },
      { '404': { do: 'later' } },
      { '500': { do: 'retry', waitMs: MAX_ANSWER_WAIT_MS + 1 } },
      { '500': { do: 'retry', tries: 0 } },
    ]) {
      const checked = checkSiteRules(file(answers));
      expect(checked.ok, JSON.stringify(answers)).toBe(false);
    }
    const checked = checkSiteRules(file({ '429': { do: 'skip' } }));
    expect(!checked.ok && JSON.stringify(checked.problems)).toContain('can only pause or stop');
  });
});
