import type { OpenPage } from './jobQueue';

/**
 * The rows of a running job's windows (or readers) in Downloads: one for
 * each page its site's rules file lets it read at once, from the start of
 * the job to its end, so the card keeps its height and its buttons stay
 * where they are. A page keeps its row while it is open; a new page takes
 * the first row with none; a row between pages says the site's pause, or
 * that it is idle.
 */

export interface WindowRow {
  /** The page open in it now; null between pages. */
  page: OpenPage | null;
  /** When its last page left it (ms); null when none did yet. */
  freeSince: number | null;
}

/**
 * The rows as they are now, from the rows before and the pages open now.
 * `ended` is how many pages the job finished since the rows before: a
 * page read by itself may open and end between two looks, so its row is
 * known to be in the site's pause from that count, not from its page.
 */
export function placeWindowRows(
  previous: readonly WindowRow[],
  pages: readonly OpenPage[],
  count: number,
  now: number,
  ended = 0,
): WindowRow[] {
  const open = new Map(pages.map((page) => [page.url, page]));
  let left = ended;
  const rows: WindowRow[] = previous.map((row) => {
    if (row.page && open.has(row.page.url)) {
      const page = open.get(row.page.url)!;
      open.delete(row.page.url);
      return { page, freeSince: null };
    }
    if (row.page) left--;
    return { page: null, freeSince: row.page ? now : row.freeSince };
  });
  const wanted = Math.max(1, count, pages.length);
  while (rows.length < wanted) rows.push({ page: null, freeSince: null });
  for (const page of open.values()) {
    const free = rows.findIndex((row) => row.page === null);
    if (free >= 0) rows[free] = { page, freeSince: null };
    else rows.push({ page, freeSince: null });
  }
  // Pages that ended unseen: the free rows idle the longest were theirs.
  const free = rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.page === null && row.freeSince !== now)
    .sort((a, b) => (a.row.freeSince ?? -Infinity) - (b.row.freeSince ?? -Infinity));
  for (const { index } of free.slice(0, Math.max(0, left))) {
    rows[index] = { page: null, freeSince: now };
  }
  // Rows beyond those the site allows go once they are free.
  while (rows.length > wanted && rows[rows.length - 1]!.page === null) rows.pop();
  return rows;
}

/** What a row between pages says: the site's pause left, when known, else that it is idle. */
export function freeRowWords(row: WindowRow, pauseMs: number | null, now: number): string {
  if (pauseMs !== null && pauseMs > 0 && row.freeSince !== null) {
    const left = pauseMs - (now - row.freeSince);
    if (left > 0) {
      const seconds = (left / 1000).toLocaleString('en', {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      });
      return `Waits ${seconds} s (the site’s pause)`;
    }
  }
  return 'Idle';
}

/** Whether the group of a job's windows is folded, by job, as the person left it while the app runs. */
const folded = new Set<string>();

export const windowsFolded = (key: string): boolean => folded.has(key);

export function setWindowsFolded(key: string, on: boolean): void {
  if (on) folded.add(key);
  else folded.delete(key);
}
