import {
  answerFactsOf,
  decideAnswer,
  type AnswerDecision,
  type AnswerFacts,
  type AnswerRuleLayers,
} from '@atlas/importer-api';

/**
 * Asking for one address and following the rule of its answer (see
 * `answers.ts` in the importer contract), apart from how the app asks,
 * waits and keeps the log, so it can be tested on its own. `importing.ts`
 * asks every address it reads by itself this way.
 */

/** What one address's asking needs from the app. */
export interface AnswerLoop<T> {
  /** Asks once: the answer, null when the session ended meanwhile; throws when there was no answer. */
  once(): Promise<T | null>;
  layers: AnswerRuleLayers;
  /** The answer is a page: one that asks to confirm the reader is a person stops the session. */
  page?: boolean;
  /** Waits `ms`; false when the session ended or Stop was pressed meanwhile. */
  wait(ms: number): Promise<boolean>;
  /** Every address of the site waits `ms` too (a rule that pauses the session). */
  holdSite(ms: number): void;
  /** Keeps an answer that was not a success, with the rule that decided, in the activity log. */
  log(facts: AnswerFacts, decision: AnswerDecision): void;
  /** Shown while it waits to ask again: what the site answered and how long it waits; null after. */
  note?(text: string | null): void;
  /** Whether the session is still the one that asked (an error after a cancel is no answer). */
  current(): boolean;
  now?(): number;
}

/** How asking ended. */
export type LoopEnd<T> =
  /** An answer to use: a success, or an error code its rule skips (`skipped` says so, in words). */
  | { kind: 'answer'; answer: T; skipped: string | null }
  /** No answer, after the tries its rule allows. */
  | { kind: 'failed'; message: string }
  /** Its rule stops the session. */
  | { kind: 'stop'; message: string }
  /** The session ended, or Stop was pressed, before an answer to use came. */
  | { kind: 'ended' };

/** The facts of what came back: a status, `Retry-After` and, for a page, whether it is a check. */
function factsOf(answer: unknown, page: boolean): AnswerFacts {
  if (typeof answer !== 'object' || answer === null || !('status' in answer)) {
    return { status: 200, retryAfter: null, personCheck: false, networkError: null };
  }
  const { status, retryAfter, text } = answer as {
    status: unknown;
    retryAfter?: unknown;
    text?: unknown;
  };
  if (typeof status !== 'number') {
    return { status: 200, retryAfter: null, personCheck: false, networkError: null };
  }
  return answerFactsOf({
    status,
    retryAfter: typeof retryAfter === 'string' ? retryAfter : null,
    ...(page && typeof text === 'string' ? { text } : {}),
  });
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Asks for one address and follows the rule of each answer that is an
 * error code, no answer, or a page that asks to confirm the reader is a
 * person: every such answer is logged; a rule that retries asks again
 * after its wait, one that pauses makes the whole site wait as long first,
 * one that skips hands the answer back as skipped (or fails, when there
 * was no answer), and one that stops ends here. A success or a redirect is
 * handed back as it is, whatever its headers say.
 */
export async function askFollowingRules<T>(loop: AnswerLoop<T>): Promise<LoopEnd<T>> {
  let noted = false;
  const note = (text: string | null) => {
    if (text === null && !noted) return;
    noted = text !== null;
    loop.note?.(text);
  };
  for (let attempt = 1; ; attempt++) {
    let answer: T | null = null;
    let facts: AnswerFacts;
    try {
      answer = await loop.once();
      if (answer === null) return { kind: 'ended' };
      facts = factsOf(answer, loop.page === true);
    } catch (error) {
      if (!loop.current()) return { kind: 'ended' };
      facts = {
        status: null,
        retryAfter: null,
        personCheck: false,
        networkError: errorText(error),
      };
    }
    const decision = decideAnswer(facts, attempt, loop.layers, loop.now?.() ?? Date.now());
    if (!decision) {
      note(null);
      return { kind: 'answer', answer: answer as T, skipped: null };
    }
    loop.log(facts, decision);
    if (decision.next === 'stop') {
      note(null);
      return { kind: 'stop', message: decision.message };
    }
    if (decision.next === 'skip') {
      note(null);
      return answer === null || facts.status === null
        ? { kind: 'failed', message: decision.message }
        : { kind: 'answer', answer, skipped: decision.message };
    }
    note(decision.message);
    if (decision.pauseAll) loop.holdSite(decision.waitMs);
    if (!(await loop.wait(decision.waitMs))) return { kind: 'ended' };
  }
}
