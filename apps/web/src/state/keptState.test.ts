import { beforeEach, describe, expect, it } from 'vitest';
import { forgetKept, setKept, useKeptState } from './keptState';

const valueOf = (key: string) => useKeptState.getState().values[key];

describe('what Add keeps of the ticks and the text typed', () => {
  beforeEach(forgetKept);

  it('keeps a value, and changes it from the one before', () => {
    expect(valueOf('bulk.ticked')).toBeUndefined();
    setKept('bulk.ticked', new Set(['a']), new Set<string>());
    setKept<Set<string>>('bulk.ticked', (before) => new Set([...before, 'b']), new Set());
    expect([...(valueOf('bulk.ticked') as Set<string>)]).toEqual(['a', 'b']);
    setKept('bulk.text', 'https://a.example/x', '');
    expect(valueOf('bulk.text')).toBe('https://a.example/x');
  });

  it('changes from the first value when none is kept yet', () => {
    setKept<number>('count', (before) => before + 1, 41);
    expect(valueOf('count')).toBe(42);
  });
});
