/**
 * What this app does when a site does not answer a request with what was
 * asked for: an error code (400 to 599), no answer at all (a network
 * error), or a page that asks to confirm the reader is a person.
 *
 * Each code has a rule ({@link AnswerRule}), one of four:
 *
 * - `skip`: the page is not read and is kept as one that could not be
 *   read; the session goes on with the next page.
 * - `retry`: this app waits and asks for the same address again, up to
 *   `tries` more times, the wait doubling each time; then the page is
 *   skipped.
 * - `pause`: every page of the site waits (the whole session on that
 *   site), then this app asks again, up to `tries` more times, the wait
 *   doubling each time; then the session stops.
 * - `stop`: the session stops at once and reads no more pages.
 *
 * A wait is never shorter than the site's `Retry-After`, when the answer
 * has one, and never longer than {@link MAX_ANSWER_WAIT_MS}: a site that
 * asks for a longer wait is skipped (`retry`) or stops the session
 * (`pause`). A `Retry-After` on an answer that is not an error (a 200,
 * say) means nothing here: it never makes a page or a session wait.
 *
 * The rules come from the person's Settings ({@link DEFAULT_ANSWER_RULES}
 * is the table the app ships with), and the site's rules file can set
 * its own for any code (`reading.answers`): the file's rule wins. Within
 * each, a rule for the code itself wins over the rule of its class
 * (`4xx`, `5xx`). 429 and 503 are the two answers that ask a reader to
 * slow down or say the site is not serving: their rule can only pause or
 * stop, never skip or retry, and a class rule never applies to them.
 *
 * A page that asks to confirm the reader is a person has no rule to
 * choose: this app never answers it. Read by itself, the session stops,
 * since the site would ask again for every page; read in a window, the
 * page waits for the person to answer it there.
 */

import { z } from 'zod';

/** What this app does after an answer. */
export type AnswerAction = 'skip' | 'retry' | 'pause' | 'stop';

/** Every action, in the order the app offers them. */
export const ANSWER_ACTIONS: readonly AnswerAction[] = ['skip', 'retry', 'pause', 'stop'];

/** The actions of the answers that ask to slow down (429) or say the site is not serving (503). */
export const SLOW_DOWN_ACTIONS: readonly AnswerAction[] = ['pause', 'stop'];

/** The codes whose rule can only pause or stop ({@link SLOW_DOWN_ACTIONS}). */
export const SLOW_DOWN_CODES: readonly string[] = ['429', '503'];

/** How many more times a page may be asked for, at most. */
export const ANSWER_TRIES = { min: 1, max: 10 } as const;

/** The first wait before asking again, in milliseconds: at most 30 minutes. */
export const ANSWER_WAIT_MS = { min: 0, max: 30 * 60_000 } as const;

/** The longest wait between two tries, whatever the backoff or `Retry-After` say. */
export const MAX_ANSWER_WAIT_MS = ANSWER_WAIT_MS.max;

/** The tries and the first wait of a rule that does not give them. */
export const ANSWER_RULE_DEFAULTS: Record<'retry' | 'pause', { tries: number; waitMs: number }> = {
  retry: { tries: 2, waitMs: 10_000 },
  pause: { tries: 3, waitMs: 60_000 },
};

/** One rule: what this app does, and for `retry` and `pause` how often and how long it waits. */
export interface AnswerRule {
  do: AnswerAction;
  /** More tries after the first, for `retry` and `pause`. */
  tries?: number;
  /** The wait before the first try again, in milliseconds; it doubles each time. */
  waitMs?: number;
}

/** Rules by code: `400` to `599`, a class (`4xx`, `5xx`) or `network`. */
export type AnswerRules = Record<string, AnswerRule>;

/** A key of a rule: a code, a class of codes, or no answer at all. */
export const ANSWER_KEY = /^(?:[45]\d\d|4xx|5xx|network)$/u;

/**
 * The rules the app ships with, as Settings shows them. Only 429 and 503
 * stop a session, and only after pausing and asking again; any other
 * refusal leaves that one page unread.
 */
export const DEFAULT_ANSWER_RULES: Readonly<AnswerRules> = {
  '400': { do: 'skip' },
  '401': { do: 'skip' },
  '403': { do: 'skip' },
  '404': { do: 'skip' },
  '408': { do: 'retry', tries: 2, waitMs: 10_000 },
  '410': { do: 'skip' },
  '429': { do: 'pause', tries: 3, waitMs: 60_000 },
  '451': { do: 'skip' },
  '500': { do: 'retry', tries: 2, waitMs: 10_000 },
  '502': { do: 'retry', tries: 2, waitMs: 10_000 },
  '503': { do: 'pause', tries: 3, waitMs: 60_000 },
  '504': { do: 'retry', tries: 2, waitMs: 10_000 },
  '4xx': { do: 'skip' },
  '5xx': { do: 'retry', tries: 2, waitMs: 10_000 },
  network: { do: 'retry', tries: 2, waitMs: 10_000 },
};

/** The order Settings lists rules in: codes by number, then the classes, then `network`. */
export function answerKeyOrder(a: string, b: string): number {
  const rank = (key: string) =>
    /^\d+$/u.test(key) ? Number(key) : key === '4xx' ? 1000 : key === '5xx' ? 1001 : 1002;
  return rank(a) - rank(b);
}

// ---------------------------------------------------------------------------
// The words of codes

const REASONS: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  402: 'Payment Required',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  406: 'Not Acceptable',
  407: 'Proxy Authentication Required',
  408: 'Request Timeout',
  409: 'Conflict',
  410: 'Gone',
  411: 'Length Required',
  412: 'Precondition Failed',
  413: 'Content Too Large',
  414: 'URI Too Long',
  415: 'Unsupported Media Type',
  416: 'Range Not Satisfiable',
  417: 'Expectation Failed',
  418: "I'm a teapot",
  421: 'Misdirected Request',
  422: 'Unprocessable Content',
  423: 'Locked',
  424: 'Failed Dependency',
  425: 'Too Early',
  426: 'Upgrade Required',
  428: 'Precondition Required',
  429: 'Too Many Requests',
  431: 'Request Header Fields Too Large',
  451: 'Unavailable For Legal Reasons',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
  505: 'HTTP Version Not Supported',
  506: 'Variant Also Negotiates',
  507: 'Insufficient Storage',
  508: 'Loop Detected',
  510: 'Not Extended',
  511: 'Network Authentication Required',
};

/** The standard reason of a status code ("Forbidden"), or an empty text for a code without one. */
export const statusReason = (status: number): string => REASONS[status] ?? '';

/** A code with its reason: "403 Forbidden", or "520" for a code without a standard reason. */
export function statusText(status: number): string {
  const reason = statusReason(status);
  return reason ? `${status} ${reason}` : String(status);
}

/** What each rule's key means, in plain words, for Settings. */
const MEANINGS: Record<string, string> = {
  '400': 'The site did not take the request as this app made it.',
  '401': 'The site wants a sign-in.',
  '403': 'The site will not serve the page to this app.',
  '404': 'There is no page at this address.',
  '408': 'The site gave up waiting for the request.',
  '410': 'The page was removed.',
  '429': 'The site asks this app to slow down.',
  '451': 'The page is not shown for legal reasons.',
  '500': 'The site had an error.',
  '502': 'A server in front of the site got no good answer from it.',
  '503': 'The site is not serving pages just now: busy, or under maintenance.',
  '504': 'A server in front of the site got no answer from it in time.',
  '4xx': 'Any other code from 400 to 499.',
  '5xx': 'Any other code from 500 to 599.',
  network: 'No answer: the connection failed or took too long.',
};

/** What a rule's key means, in a sentence; the code's reason for a code without one. */
export function answerKeyMeaning(key: string): string {
  const said = MEANINGS[key];
  if (said) return said;
  const reason = statusReason(Number(key));
  return reason ? `The site answered “${reason}”.` : 'A code without a standard name.';
}

/** A rule's key as Settings names it: "403 Forbidden", "Other 4xx", "No answer". */
export function answerKeyName(key: string): string {
  if (key === '4xx') return 'Other 4xx';
  if (key === '5xx') return 'Other 5xx';
  if (key === 'network') return 'No answer';
  return statusText(Number(key));
}

/** A rule in a few words: "Skip the page", "Try again up to 2 times, from 10 s". */
export function answerRuleText(rule: AnswerRule): string {
  const { tries, waitMs } = triesOf(rule);
  switch (rule.do) {
    case 'skip':
      return 'Skip the page';
    case 'stop':
      return 'Stop the session';
    case 'retry':
      return `Try again up to ${tries} ${tries === 1 ? 'time' : 'times'}, waiting ${durationText(waitMs)} at first, then skip the page`;
    case 'pause':
      return `Pause the session and try again up to ${tries} ${tries === 1 ? 'time' : 'times'}, waiting ${durationText(waitMs)} at first, then stop`;
  }
}

/** A wait in words: "800 ms", "10 s", "2 min", "1 min 30 s". */
export function durationText(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest === 0 ? `${minutes} min` : `${minutes} min ${rest} s`;
}

// ---------------------------------------------------------------------------
// Checking rules

/** One rule of a site rules file's `reading.answers`, or of Settings. */
export const answerRuleSchema = z.strictObject({
  do: z.enum(ANSWER_ACTIONS as readonly [AnswerAction, ...AnswerAction[]]),
  tries: z.number().int().min(ANSWER_TRIES.min).max(ANSWER_TRIES.max).optional(),
  waitMs: z.number().int().min(ANSWER_WAIT_MS.min).max(ANSWER_WAIT_MS.max).optional(),
});

/**
 * `reading.answers` of a site rules file: a rule by code (`403`), class
 * (`4xx`, `5xx`) or `network`. 429 and 503 can only pause or stop.
 */
export const answerRulesSchema = z
  .record(
    z.string().regex(ANSWER_KEY, 'must be a code from 400 to 599, 4xx, 5xx or network'),
    answerRuleSchema,
  )
  .superRefine((rules, ctx) => {
    for (const [key, rule] of Object.entries(rules)) {
      const problem = answerRuleProblem(key, rule);
      if (problem) ctx.addIssue({ code: 'custom', path: [key, 'do'], message: problem });
    }
  });

/** Why a rule cannot be used for `key`, in plain words; null when it can. */
export function answerRuleProblem(key: string, rule: AnswerRule): string | null {
  if (SLOW_DOWN_CODES.includes(key) && !SLOW_DOWN_ACTIONS.includes(rule.do)) {
    return `${key} asks this app to slow down or says the site is not serving, so its rule can only pause or stop`;
  }
  return null;
}

/** The rules of a stored or given value that can be used, each checked; others are left out. */
export function answerRulesOf(value: unknown): AnswerRules {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const out: AnswerRules = {};
  for (const [key, given] of Object.entries(value)) {
    if (!ANSWER_KEY.test(key)) continue;
    const rule = answerRuleSchema.safeParse(given);
    if (rule.success && answerRuleProblem(key, rule.data) === null) out[key] = rule.data;
  }
  return out;
}

/** The tries and first wait a rule uses: its own, or those of its action. */
export function triesOf(rule: AnswerRule): { tries: number; waitMs: number } {
  if (rule.do !== 'retry' && rule.do !== 'pause') return { tries: 0, waitMs: 0 };
  const base = ANSWER_RULE_DEFAULTS[rule.do];
  return { tries: rule.tries ?? base.tries, waitMs: rule.waitMs ?? base.waitMs };
}

// ---------------------------------------------------------------------------
// Deciding

/**
 * A page that asks to confirm the reader is a person, or to wait: a check
 * page, seen by its own title or the elements only such a page has, never
 * by a word anywhere in the text (an article about such checks, or a
 * site's own check script on an ordinary page, is still read).
 */
const PERSON_CHECK =
  /<title[^>]*>\s*(?:just a moment|attention required|verify you are human|are you a robot|ddos-guard)|\bid=["'](?:challenge-form|challenge-running|cf-wrapper)["']/iu;

/** Whether an answer's text is a page that asks to confirm the reader is a person. */
export const isPersonCheck = (text: string): boolean => PERSON_CHECK.test(text.slice(0, 200_000));

/** What came back for one request, as far as rules go. */
export interface AnswerFacts {
  /** The status code; null when there was no answer. */
  status: number | null;
  /** The `Retry-After` header, as the site sent it. */
  retryAfter: string | null;
  /** The answer is a page that asks to confirm the reader is a person. */
  personCheck: boolean;
  /** Why there was no answer, when there was none. */
  networkError: string | null;
}

/** Where a rule came from, for the log. */
export type AnswerRuleSource = 'site' | 'settings' | 'shipped' | 'fixed';

/** What to do after one answer, and why. */
export interface AnswerDecision {
  /** The rule's key that decided: `429`, `5xx`, `network`, or `person-check`. */
  key: string;
  rule: AnswerRule;
  from: AnswerRuleSource;
  /**
   * `again`: wait {@link waitMs}, then ask again (`pauseAll`: every page
   * of the site waits too); `skip`: the page is not read; `stop`: the
   * session stops.
   */
  next: 'again' | 'skip' | 'stop';
  pauseAll: boolean;
  waitMs: number;
  /** This answer was the `attempt`th try; `tries` more were allowed. */
  attempt: number;
  tries: number;
  /** "The site answered 403 Forbidden" (no full stop). */
  said: string;
  /** A sentence or two for the person. */
  message: string;
  /** The rule in words, with where it came from, for the log. */
  ruleText: string;
}

/** The rules a decision looks at, the site's first. */
export interface AnswerRuleLayers {
  /** The site's rules file (`reading.answers`). */
  site?: AnswerRules | undefined;
  /** The whole table of Settings: the shipped rules with the person's changes. */
  settings: AnswerRules;
  /** The keys the person changed in Settings, to say so in the log. */
  changed?: ReadonlySet<string>;
}

const classOf = (status: number) => (status >= 500 ? '5xx' : '4xx');

/**
 * The rule for a code or `network`: the site's rule for it, then the
 * site's rule for its class, then Settings' the same way; a class never
 * covers 429 or 503. Skip when nothing covers it.
 */
export function answerRuleFor(
  key: string,
  layers: AnswerRuleLayers,
): { key: string; rule: AnswerRule; from: AnswerRuleSource } {
  const status = Number(key);
  const classKey =
    Number.isInteger(status) && !SLOW_DOWN_CODES.includes(key) ? classOf(status) : null;
  const settingsFrom = (found: string): AnswerRuleSource =>
    layers.changed?.has(found) ? 'settings' : 'shipped';
  const usable = (rule: AnswerRule | undefined) =>
    rule !== undefined && answerRuleProblem(key, rule) === null ? rule : undefined;
  const keys = classKey === null ? [key] : [key, classKey];
  for (const found of keys) {
    const rule = usable(layers.site?.[found]);
    if (rule) return { key: found, rule, from: 'site' };
  }
  for (const found of keys) {
    const rule = usable(layers.settings[found]) ?? usable(DEFAULT_ANSWER_RULES[found]);
    if (rule) return { key: found, rule, from: settingsFrom(found) };
  }
  // 429 and 503 always have a rule in the shipped table; anything else is skipped.
  return { key, rule: { do: 'skip' }, from: 'shipped' };
}

/**
 * `Retry-After` in milliseconds from `now`: seconds, or an HTTP date;
 * null when it is neither.
 */
export function retryAfterMs(value: string | null, now: number = Date.now()): number | null {
  if (value === null) return null;
  const text = value.trim();
  if (/^\d+$/u.test(text)) return Number(text) * 1000;
  const at = Date.parse(text);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/**
 * "The site answered 403 Forbidden", or why there was no answer; with
 * "4 times in a row" when it was the answer of the last of `times` tries.
 */
export function answerSaid(facts: AnswerFacts, times = 1): string {
  const often = times > 1 ? ` ${times} times in a row` : '';
  if (facts.status === null) {
    const error = (facts.networkError ?? '').trim().replace(/[.\s]+$/u, '');
    const why = error ? ` (${error.charAt(0).toLowerCase()}${error.slice(1)})` : '';
    return `The site gave no answer${often}${why}`;
  }
  if (facts.personCheck) {
    return `The site showed a page that asks to confirm you are a person (it answered ${statusText(facts.status)})`;
  }
  const why =
    facts.status === 429
      ? ': it asks this app to slow down'
      : facts.status === 503
        ? ': it is not serving pages just now'
        : '';
  return `The site answered ${statusText(facts.status)}${often}${why}`;
}

const SOURCE_WORDS: Record<AnswerRuleSource, string> = {
  site: 'in the site’s rules file',
  settings: 'in Settings',
  shipped: 'in Settings, as shipped',
  fixed: 'fixed in this app',
};

const keyWords = (key: string) =>
  key === 'person-check' ? 'a page that asks to confirm you are a person' : answerKeyName(key);

/**
 * What to do after the `attempt`th try of an address answered as `facts`
 * say (the first try is 1): null when the answer is not one rules are
 * for (a success or a redirect, whatever headers it has).
 */
export function decideAnswer(
  facts: AnswerFacts,
  attempt: number,
  layers: AnswerRuleLayers,
  now: number = Date.now(),
): AnswerDecision | null {
  const said = answerSaid(facts);
  if (facts.personCheck) {
    return {
      key: 'person-check',
      rule: { do: 'stop' },
      from: 'fixed',
      next: 'stop',
      pauseAll: false,
      waitMs: 0,
      attempt,
      tries: 0,
      said,
      message: `${said}. This app never answers that for you, so it stopped and read no more pages.`,
      ruleText: `${keyWords('person-check')}, ${SOURCE_WORDS.fixed}: stop the session`,
    };
  }
  const key =
    facts.status === null
      ? 'network'
      : facts.status >= 400 && facts.status <= 599
        ? String(facts.status)
        : null;
  if (key === null) return null;
  const found = answerRuleFor(key, layers);
  const { rule } = found;
  const { tries, waitMs: firstWait } = triesOf(rule);
  const ruleText = `${keyWords(found.key)} ${SOURCE_WORDS[found.from]}: ${answerRuleText(rule).toLowerCase()}`;
  const base = { key: found.key, rule, from: found.from, attempt, tries, said, ruleText };
  const often = answerSaid(facts, attempt);
  if (rule.do === 'skip') {
    return {
      ...base,
      next: 'skip',
      pauseAll: false,
      waitMs: 0,
      message: `${often}, so this page was not read.`,
    };
  }
  if (rule.do === 'stop') {
    return {
      ...base,
      next: 'stop',
      pauseAll: false,
      waitMs: 0,
      message: `${often}, so this app stopped and read no more pages.`,
    };
  }
  const pauseAll = rule.do === 'pause';
  const giveUp = (said: string): AnswerDecision => ({
    ...base,
    next: pauseAll ? 'stop' : 'skip',
    pauseAll: false,
    waitMs: 0,
    message: pauseAll
      ? `${said}, so this app stopped and read no more pages. You can read the rest later.`
      : `${said}, so this page was not read.`,
  });
  if (attempt > tries) return giveUp(often);
  const asked = retryAfterMs(facts.retryAfter, now);
  if (asked !== null && asked > MAX_ANSWER_WAIT_MS) {
    return giveUp(
      `${said}, and asked this app to wait ${durationText(asked)}, longer than it waits`,
    );
  }
  const backoff = Math.min(MAX_ANSWER_WAIT_MS, firstWait * 2 ** (attempt - 1));
  const wait = Math.max(backoff, asked ?? 0);
  return {
    ...base,
    next: 'again',
    pauseAll,
    waitMs: wait,
    message: `${said}. ${pauseAll ? 'Every page of this site waits' : 'This app waits'} ${durationText(wait)}, then asks again (try ${attempt + 1} of ${tries + 1}).`,
  };
}

/** The facts of an answer the shell handed back: its status, `Retry-After` and, for a page, whether it is a check. */
export function answerFactsOf(answer: {
  status: number;
  retryAfter?: string | null;
  text?: string;
}): AnswerFacts {
  return {
    status: answer.status,
    retryAfter: typeof answer.retryAfter === 'string' ? answer.retryAfter : null,
    personCheck: typeof answer.text === 'string' && isPersonCheck(answer.text),
    networkError: null,
  };
}
