import {
  DEFAULT_ANSWER_RULES,
  answerKeyOrder,
  answerRuleProblem,
  answerRulesOf,
  type AnswerRule,
  type AnswerRuleLayers,
  type AnswerRules,
} from '@atlas/importer-api';
import { create } from 'zustand';
import { SETTINGS, progressStore } from './services';

/**
 * Settings, "When a site answers with an error": what this app does for
 * each error code, or when a site does not answer, as a table the person
 * can change (see `answers.ts` in the importer contract). The table starts
 * as {@link DEFAULT_ANSWER_RULES}; a code can be added, an added code
 * removed, and "Back to the defaults" puts the shipped table back. Only
 * the rules that differ from the shipped ones are kept. A site's rules
 * file can set its own rule for a code, which wins for that site.
 */

interface AnswerRulesState {
  /** The whole table: the shipped rules with the person's changes. */
  rules: AnswerRules;
  loaded: boolean;
}

export const useAnswerRules = create<AnswerRulesState>()(() => ({
  rules: { ...DEFAULT_ANSWER_RULES },
  loaded: false,
}));

const get = useAnswerRules.getState;
const set = useAnswerRules.setState;

const sameRule = (a: AnswerRule, b: AnswerRule | undefined) =>
  a.do === b?.do &&
  (a.do === 'skip' || a.do === 'stop' || (a.tries === b.tries && a.waitMs === b.waitMs));

/** The rules of a table that differ from the shipped ones: the ones kept. */
export function changedRules(rules: AnswerRules): AnswerRules {
  return Object.fromEntries(
    Object.entries(rules).filter(([key, rule]) => !sameRule(rule, DEFAULT_ANSWER_RULES[key])),
  );
}

/** The table a stored value makes: the shipped rules with the usable ones stored over them. */
export function tableOf(stored: unknown): AnswerRules {
  return { ...DEFAULT_ANSWER_RULES, ...answerRulesOf(stored) };
}

/** The keys of a table in the order Settings lists them. */
export const tableKeys = (rules: AnswerRules): string[] => Object.keys(rules).sort(answerKeyOrder);

/** What a decision looks at besides the site's rules file: the table, and which rules were changed. */
export function settingsLayers(rules: AnswerRules = get().rules): Omit<AnswerRuleLayers, 'site'> {
  return { settings: rules, changed: new Set(Object.keys(changedRules(rules))) };
}

/** Reads the table as it is kept; an unreadable one is the shipped table. */
export async function loadAnswerRules(): Promise<AnswerRules> {
  try {
    const rules = tableOf(await progressStore().getSetting(SETTINGS.answerRules));
    set({ rules, loaded: true });
    return rules;
  } catch {
    set({ loaded: true });
    return get().rules;
  }
}

/** Sets the rule of one key, when it is one the key can have; says why not otherwise. */
export async function setAnswerRule(key: string, rule: AnswerRule): Promise<string | null> {
  const problem = answerRuleProblem(key, rule);
  if (problem) return problem;
  const checked = answerRulesOf({ [key]: rule })[key];
  if (!checked) return 'This rule cannot be used.';
  await keep({ ...get().rules, [key]: checked });
  return null;
}

/** Adds a code to the table, with the rule its class has now; nothing when it is there already. */
export async function addAnswerCode(code: string): Promise<string | null> {
  const key = code.trim();
  if (!/^[45]\d\d$/u.test(key)) return 'Type a code from 400 to 599, such as 418.';
  const rules = get().rules;
  if (rules[key]) return null;
  const like = rules[key.startsWith('5') ? '5xx' : '4xx'] ?? { do: 'skip' };
  await keep({ ...rules, [key]: like });
  return null;
}

/** Removes a code the person added; a shipped one stays. */
export async function removeAnswerCode(key: string): Promise<void> {
  if (DEFAULT_ANSWER_RULES[key]) return;
  const { [key]: _gone, ...rest } = get().rules;
  await keep(rest);
}

/** "Back to the defaults": the shipped table. */
export async function resetAnswerRules(): Promise<void> {
  await keep({ ...DEFAULT_ANSWER_RULES });
}

async function keep(rules: AnswerRules): Promise<void> {
  set({ rules });
  try {
    await progressStore().putSetting(SETTINGS.answerRules, changedRules(rules));
  } catch {
    // Kept until the app closes.
  }
}
