import { afterEach, describe, expect, it, vi } from 'vitest';

/** What the stand-in shell wrote to the activity log. */
const logged = vi.hoisted(() => [] as { level: string; screen: string; message: string }[]);

vi.mock('../desktop', () => ({
  desktop: {
    safety: {
      logError: (level: string, screen: string, message: string) => {
        logged.push({ level, screen, message });
        return Promise.resolve(true);
      },
    },
  },
}));

const {
  ErrorGate,
  MAX_LINES_A_MINUTE,
  REPEAT_MS,
  currentScreen,
  errorWords,
  followAppErrors,
  nameScreensBy,
  noteAppError,
  resetAppErrors,
  useAppErrors,
} = await import('./appErrors');

afterEach(() => {
  resetAppErrors();
  logged.length = 0;
});

describe('ErrorGate', () => {
  it('lets an identical line through once a minute', () => {
    const gate = new ErrorGate();
    expect(gate.pass('a', 0)).toBe(true);
    expect(gate.pass('a', 1000)).toBe(false);
    expect(gate.pass('b', 1000)).toBe(true);
    expect(gate.pass('a', REPEAT_MS + 1)).toBe(true);
  });

  it('lets at most twenty lines through a minute', () => {
    const gate = new ErrorGate();
    const passed = Array.from({ length: 50 }, (_, n) => gate.pass(`line ${n}`, n)).filter(Boolean);
    expect(passed).toHaveLength(MAX_LINES_A_MINUTE);
    expect(gate.pass('one more', REPEAT_MS + 100)).toBe(true);
  });
});

describe('errorWords', () => {
  it('says an error by its name and message, on one line', () => {
    expect(errorWords(new TypeError('x is\nnot a function'))).toBe(
      'TypeError: x is not a function',
    );
    expect(errorWords('plain')).toBe('plain');
    expect(errorWords('  ')).toBe('An error with no message');
    expect(errorWords({ code: 7 })).toBe('{"code":7}');
  });
});

describe('noteAppError', () => {
  it('keeps the error for a report and writes it to the log once', () => {
    const at = new Date('2026-12-10T09:00:00Z');
    noteAppError('Lists', new Error('broke'), { at });
    noteAppError('Lists', new Error('broke'), { at });
    expect(useAppErrors.getState().errors).toEqual([
      { at: '2026-12-10T09:00:00.000Z', screen: 'Lists', message: 'Error: broke' },
    ]);
    expect(logged).toEqual([{ level: 'error', screen: 'Lists', message: 'Error: broke' }]);
  });

  it('names the screen shown when the error comes without one', () => {
    expect(currentScreen()).toBe('App');
    nameScreensBy(() => 'Progress');
    expect(currentScreen()).toBe('Progress');
    nameScreensBy(() => {
      throw new Error('no screen');
    });
    expect(currentScreen()).toBe('App');
  });
});

describe('followAppErrors', () => {
  it('notes the window’s errors and failed promises with the screen shown, and stops', () => {
    const target = new EventTarget();
    nameScreensBy(() => 'Map');
    const stop = followAppErrors(target);
    const error = Object.assign(new Event('error'), {
      error: new Error('drawn wrong'),
      message: 'drawn wrong',
    });
    target.dispatchEvent(error);
    // A picture that did not load: no error and no message.
    target.dispatchEvent(Object.assign(new Event('error'), { error: null, message: '' }));
    target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: 'no answer' }));
    expect(logged).toEqual([
      { level: 'error', screen: 'Map', message: 'Error: drawn wrong' },
      { level: 'warn', screen: 'Map', message: 'no answer' },
    ]);
    stop();
    target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: 'later' }));
    expect(logged).toHaveLength(2);
  });
});
