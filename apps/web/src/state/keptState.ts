import { useCallback } from 'react';
import { create } from 'zustand';

/**
 * What the person has typed and ticked in Add's "Several addresses" and "A
 * site's whole list" (L2): kept in a store, not in the screen, so that
 * switching to another way of adding, a job starting, or the screen being
 * drawn again never loses it. Kept while the app runs; nothing is saved.
 */
interface KeptState {
  values: Record<string, unknown>;
}

export const useKeptState = create<KeptState>()(() => ({ values: {} }));

type Update<T> = T | ((before: T) => T);

/** Sets a kept value, as React's `useState` does. */
export function setKept<T>(key: string, update: Update<T>, initial: T): void {
  useKeptState.setState((state) => {
    const before = (key in state.values ? state.values[key] : initial) as T;
    const next = typeof update === 'function' ? (update as (before: T) => T)(before) : update;
    return { values: { ...state.values, [key]: next } };
  });
}

/** A kept value: `[value, set]`, as React's `useState`, under `key`. */
export function useKept<T>(key: string, initial: T): [T, (update: Update<T>) => void] {
  const value = useKeptState((state) => (key in state.values ? (state.values[key] as T) : initial));
  // The same function for as long as the key is: it can go in an effect's dependencies.
  const set = useCallback(
    (update: Update<T>) => {
      setKept(key, update, initial);
    },
    [key, initial],
  );
  return [value, set];
}

/** Forgets every value kept (for tests). */
export function forgetKept(): void {
  useKeptState.setState({ values: {} });
}
