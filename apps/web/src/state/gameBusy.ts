/**
 * Saving a page while its game is busy (L6): the shell waits for the
 * game's folder for a while itself (a pack file being made, another
 * window's work; map images and pictures give way to the save), and when
 * it is still busy it answers a sentence that starts with
 * {@link GAME_BUSY_START}. The page is then saved again after a pause, a
 * few times, before it counts as failed.
 */

/** How the shell's answer starts when the game stayed busy (`library::GAME_BUSY_START`). */
export const GAME_BUSY_START = 'This game is busy:';

/** The pauses before each new try of a save the shell answered "busy" (ms). */
export const BUSY_PAUSES_MS = [30_000, 60_000] as const;

const text = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Whether the shell answered that the game is busy. */
export const gameBusy = (error: unknown): boolean => text(error).startsWith(GAME_BUSY_START);

/**
 * Saves with `save`, and when the game is busy tries again after each of
 * {@link BUSY_PAUSES_MS} (unless `stopped` says the session was stopped);
 * any other answer, or the last busy one, is thrown as it came.
 */
export async function saveWhenFree<T>(
  save: () => Promise<T>,
  wait: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
  stopped: () => boolean = () => false,
  onWait?: (ms: number) => void,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await save();
    } catch (error) {
      const pause = BUSY_PAUSES_MS[attempt];
      if (pause === undefined || !gameBusy(error) || stopped()) throw error;
      onWait?.(pause);
      await wait(pause);
    }
  }
}

/**
 * How the shell's answer starts when the game is at one of its size limits
 * (`library::GAME_FULL_START`): the page was not added, and every page
 * after it would stop there too, so the session stops.
 */
export const GAME_FULL_START = 'This game is full:';

/** Whether the shell answered that the game is full. */
export const gameFull = (message: string): boolean => message.startsWith(GAME_FULL_START);
