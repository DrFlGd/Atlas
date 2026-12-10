import { describe, expect, it } from 'vitest';
import { BUSY_PAUSES_MS, GAME_BUSY_START, gameBusy, saveWhenFree } from './gameBusy';

const busy = `${GAME_BUSY_START} another Atlas window or app has been working on its files for 2 minutes.`;

describe('saving while the game is busy', () => {
  it('tries again after a pause while the shell says the game is busy', async () => {
    const answers: (string | Error)[] = [busy, 'saved'];
    const waits: number[] = [];
    const saved = await saveWhenFree(
      () => {
        const answer = answers.shift();
        // Tauri rejects with the command's error value, a string.
        return typeof answer === 'string' && answer !== 'saved'
          ? // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
            Promise.reject(answer)
          : Promise.resolve(answer);
      },
      (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    );
    expect(saved).toBe('saved');
    expect(waits).toEqual([BUSY_PAUSES_MS[0]]);
  });

  it('gives up after its pauses, and at once for any other answer or a session stopped', async () => {
    let tries = 0;
    const always = () => {
      tries++;
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      return Promise.reject(busy);
    };
    await expect(saveWhenFree(always, () => Promise.resolve())).rejects.toBe(busy);
    expect(tries).toBe(BUSY_PAUSES_MS.length + 1);
    tries = 0;
    await expect(
      saveWhenFree(
        always,
        () => Promise.resolve(),
        () => true,
      ),
    ).rejects.toBe(busy);
    expect(tries).toBe(1);
    await expect(
      saveWhenFree(() => Promise.reject(new Error('The page data is too large.'))),
    ).rejects.toThrow('too large');
    expect(gameBusy(new Error(busy))).toBe(true);
    expect(gameBusy('The pack is too large.')).toBe(false);
  });
});
