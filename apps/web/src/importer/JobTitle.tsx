import type { ReactNode } from 'react';
import { openImport, type ImportTab } from '../state/libraryView';

/**
 * A job's title in Downloads, as a button: it opens the job's import (on
 * the tab given), or, for a job with no import yet, does what `otherwise`
 * does (its More details). It looks like the title it is, underlined
 * under the pointer.
 */
export function JobTitle({
  children,
  packId,
  tab = 'overview',
  otherwise,
  testId,
  about,
}: {
  children: ReactNode;
  packId: string | null;
  tab?: ImportTab;
  otherwise?: () => void;
  testId?: string;
  /** Said first under the pointer: every site and game it reads, say, where the title names a few. */
  about?: string;
}) {
  const opens = packId !== null || otherwise !== undefined;
  const does = packId !== null ? 'Opens its import' : opens ? 'Shows more about it' : undefined;
  return (
    <button
      type="button"
      className="downloads-job-title"
      data-testid={testId}
      data-opens={packId !== null ? 'import' : opens ? 'details' : undefined}
      disabled={!opens}
      title={about ? (does ? `${about}\n\n${does}` : about) : does}
      onClick={() => {
        if (packId !== null) openImport(packId, tab);
        else otherwise?.();
      }}
    >
      {children}
    </button>
  );
}
