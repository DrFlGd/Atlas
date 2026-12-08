import { DEFAULT_ANSWER_RULES } from '@atlas/importer-api';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  addAnswerCode,
  changedRules,
  loadAnswerRules,
  removeAnswerCode,
  resetAnswerRules,
  setAnswerRule,
  settingsLayers,
  tableKeys,
  tableOf,
  useAnswerRules,
} from './answerRules';
import { SETTINGS, openProgressStore, progressStore } from './services';

beforeAll(async () => {
  // No IndexedDB here: the store kept in memory, as in a browser that allows none.
  await openProgressStore();
});

describe('the table of answers in Settings', () => {
  it('starts as shipped, codes first, then the classes and no answer', async () => {
    const rules = await loadAnswerRules();
    expect(rules).toEqual(DEFAULT_ANSWER_RULES);
    expect(tableKeys(rules)).toEqual([
      '400',
      '401',
      '403',
      '404',
      '408',
      '410',
      '429',
      '451',
      '500',
      '502',
      '503',
      '504',
      '4xx',
      '5xx',
      'network',
    ]);
  });

  it('keeps only what differs from the shipped table, and reads it back', async () => {
    expect(await setAnswerRule('403', { do: 'stop' })).toBeNull();
    expect(await setAnswerRule('5xx', { do: 'retry', tries: 4, waitMs: 5000 })).toBeNull();
    expect(await progressStore().getSetting(SETTINGS.answerRules)).toEqual({
      '403': { do: 'stop' },
      '5xx': { do: 'retry', tries: 4, waitMs: 5000 },
    });
    useAnswerRules.setState({ rules: { ...DEFAULT_ANSWER_RULES }, loaded: false });
    const rules = await loadAnswerRules();
    expect(rules['403']).toEqual({ do: 'stop' });
    expect(settingsLayers(rules).changed).toEqual(new Set(['403', '5xx']));
  });

  it('never lets 429 or 503 skip or retry', async () => {
    expect(await setAnswerRule('429', { do: 'skip' })).toMatch(/can only pause or stop/);
    expect(await setAnswerRule('503', { do: 'retry' })).toMatch(/can only pause or stop/);
    expect(useAnswerRules.getState().rules['429']).toEqual(DEFAULT_ANSWER_RULES['429']);
    expect(tableOf({ '429': { do: 'skip' } })['429']).toEqual(DEFAULT_ANSWER_RULES['429']);
  });

  it('adds a code with its class’s rule, removes only added codes, and resets', async () => {
    expect(await addAnswerCode('42')).toMatch(/from 400 to 599/);
    expect(await addAnswerCode('520')).toBeNull();
    expect(useAnswerRules.getState().rules['520']).toEqual(useAnswerRules.getState().rules['5xx']);
    await removeAnswerCode('404');
    expect(useAnswerRules.getState().rules['404']).toEqual({ do: 'skip' });
    await removeAnswerCode('520');
    expect(useAnswerRules.getState().rules['520']).toBeUndefined();
    await resetAnswerRules();
    expect(useAnswerRules.getState().rules).toEqual(DEFAULT_ANSWER_RULES);
    expect(changedRules(useAnswerRules.getState().rules)).toEqual({});
    expect(await progressStore().getSetting(SETTINGS.answerRules)).toEqual({});
  });
});
