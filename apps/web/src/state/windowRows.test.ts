import { describe, expect, it } from 'vitest';
import type { OpenPage } from './jobQueue';
import { freeRowWords, placeWindowRows } from './windowRows';

const page = (url: string, since = 0): OpenPage => ({ url, since, waiting: false });
const urls = (rows: ReturnType<typeof placeWindowRows>) => rows.map((row) => row.page?.url ?? null);

describe('the rows of a job’s windows', () => {
  it('shows one row for each window the site allows, from the start, with or without pages', () => {
    expect(urls(placeWindowRows([], [], 2, 0))).toEqual([null, null]);
    expect(urls(placeWindowRows([], [page('a')], 2, 0))).toEqual(['a', null]);
    expect(urls(placeWindowRows([], [], 0, 0))).toEqual([null]);
  });

  it('keeps a page in its row while it is open, and a new page takes the first free row', () => {
    let rows = placeWindowRows([], [page('a'), page('b')], 2, 0);
    expect(urls(rows)).toEqual(['a', 'b']);
    // The first page is done: its row waits, the second stays where it is.
    rows = placeWindowRows(rows, [page('b')], 2, 1000);
    expect(urls(rows)).toEqual([null, 'b']);
    expect(rows[0]!.freeSince).toBe(1000);
    rows = placeWindowRows(rows, [page('b'), page('c')], 2, 2000);
    expect(urls(rows)).toEqual(['c', 'b']);
    // Between pages, every row stays.
    rows = placeWindowRows(rows, [], 2, 3000);
    expect(urls(rows)).toEqual([null, null]);
  });

  it('gives a page beyond the site’s number a row of its own while it is open', () => {
    let rows = placeWindowRows([], [page('a'), page('b'), page('c')], 2, 0);
    expect(urls(rows)).toEqual(['a', 'b', 'c']);
    rows = placeWindowRows(rows, [page('a'), page('b')], 2, 10);
    expect(urls(rows)).toEqual(['a', 'b']);
  });

  it('says the site’s pause left between pages, else that the window is idle', () => {
    const rows = placeWindowRows(placeWindowRows([], [page('a')], 1, 0), [], 1, 5000);
    expect(freeRowWords(rows[0]!, 3000, 5000)).toBe('Waits 3.0 s (the site’s pause)');
    expect(freeRowWords(rows[0]!, 3000, 6500)).toBe('Waits 1.5 s (the site’s pause)');
    expect(freeRowWords(rows[0]!, 3000, 8000)).toBe('Idle');
    expect(freeRowWords(rows[0]!, null, 5000)).toBe('Idle');
    expect(freeRowWords({ page: null, freeSince: null }, 3000, 5000)).toBe('Idle');
  });

  it('knows a row is in the site’s pause from the pages ended, when it never saw the page open', () => {
    let rows = placeWindowRows([], [], 2, 0);
    rows = placeWindowRows(rows, [], 2, 4000, 1);
    expect(rows.map((row) => row.freeSince)).toEqual([4000, null]);
    expect(freeRowWords(rows[0]!, 3000, 4500)).toBe('Waits 2.5 s (the site’s pause)');
    // A page seen ending counts as one of them.
    rows = placeWindowRows(placeWindowRows(rows, [page('a')], 2, 5000), [], 2, 6000, 1);
    expect(rows.map((row) => row.freeSince)).toEqual([6000, null]);
  });
});
