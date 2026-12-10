import { create } from 'zustand';
import { desktop } from '../desktop';

/**
 * Closing Atlas while jobs of Downloads have not finished: the shell keeps
 * the window open and says how many there are (`events.closeAsked`), and
 * the app asks the person whether to close (`CloseAskDialog`). Their pages
 * read so far are kept either way, and the jobs show "Interrupted" with
 * Resume when Atlas opens again (see `afterRestart` of `importJobs.ts`).
 */
export const useCloseAsk = create<{ jobs: number | null }>()(() => ({ jobs: null }));

/** The person closed the window: ask, saying how many jobs have not finished. */
export function askBeforeClose(jobs: number): void {
  useCloseAsk.setState({ jobs: Math.max(1, Math.floor(jobs)) });
}

/** Done with the question: Atlas stays open (or is ending). */
export function stopAsking(): void {
  useCloseAsk.setState({ jobs: null });
}

/** Listens for the shell's question; returns how to stop. Only where jobs can run. */
export function followCloseAsk(): () => void {
  const shell = desktop;
  if (!shell || !__ATLAS_DOWNLOADS__) return () => undefined;
  let stop: (() => void) | null = null;
  let stopped = false;
  void shell.events
    .closeAsked((jobs) => {
      askBeforeClose(jobs);
    })
    .then(
      (unlisten) => {
        if (stopped) unlisten();
        else stop = unlisten;
      },
      () => undefined,
    );
  return () => {
    stopped = true;
    stop?.();
  };
}

/** What the question says, in a sentence. */
export function closeAskText(jobs: number): string {
  return jobs === 1
    ? 'A job in Downloads has not finished. If Atlas closes now, it stops where it is. The pages it read are kept, and Downloads offers Resume when Atlas opens again.'
    : `${jobs.toLocaleString('en')} jobs in Downloads have not finished. If Atlas closes now, they stop where they are. The pages they read are kept, and Downloads offers Resume when Atlas opens again.`;
}
