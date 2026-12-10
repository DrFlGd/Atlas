import { desktop } from '../desktop';

/**
 * Waits for the pauses of a session (between the pages of a site, and the
 * looks at a page window): in the desktop app with the shell's timer, which
 * runs on while the app's window is hidden or minimised, where a timer of
 * the page would be slowed down to about once a minute (L8 of the review);
 * elsewhere, or when the shell does not answer, with a timer of the page.
 */

/** The longest one wait of the shell lasts (its `app_wait`); longer waits ask again. */
export const MAX_SHELL_WAIT_MS = 10 * 60 * 1000;

/** Browsers cannot schedule a timer longer than a signed 32-bit integer. */
const MAX_TIMER_MS = 2_147_483_647;

const pageTimer = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** Waits `ms` milliseconds, with `shellWait` when there is one, split into parts it takes. */
export async function waitFor(
  ms: number,
  shellWait: ((ms: number) => Promise<void>) | null = desktop
    ? (wait) => desktop!.wait(wait)
    : null,
): Promise<void> {
  let left = ms;
  while (left > 0) {
    const part = Math.min(left, shellWait ? MAX_SHELL_WAIT_MS : MAX_TIMER_MS);
    if (shellWait) {
      const started = Date.now();
      try {
        await shellWait(part);
      } catch {
        // An older shell without the command: the page's timer, for the rest of this part.
        await pageTimer(Math.max(0, part - (Date.now() - started)));
      }
    } else {
      await pageTimer(part);
    }
    left -= part;
  }
}
