import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_SHELL_WAIT_MS, waitFor } from './shellWait';

describe('the pauses of a session', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('wait with the shell’s timer, in parts it takes', async () => {
    const asked: number[] = [];
    await waitFor(MAX_SHELL_WAIT_MS * 2 + 5, (ms) => {
      asked.push(ms);
      return Promise.resolve();
    });
    expect(asked).toEqual([MAX_SHELL_WAIT_MS, MAX_SHELL_WAIT_MS, 5]);
  });

  it('wait with a timer of the page where the shell has none, or does not answer', async () => {
    vi.useFakeTimers();
    let over = false;
    void waitFor(1000, null).then(() => {
      over = true;
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(over).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(over).toBe(true);
    over = false;
    void waitFor(1000, () => Promise.reject(new Error('Unknown command app_wait'))).then(() => {
      over = true;
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(over).toBe(true);
  });
});
