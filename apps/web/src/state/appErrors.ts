import { create } from 'zustand';
import { desktop, type AppErrorEntry } from '../desktop';

/**
 * Errors of the web app: a part of a screen that stopped working (caught by
 * its `SectionBoundary`), and errors nothing caught (`error` and
 * `unhandledrejection` of the window). Each is written to the activity log
 * with the screen it came from, in the desktop apps, and the last ones are
 * kept here for "Save a problem report…" (`problemReport.ts`).
 *
 * Nothing floods the log: an identical line is written at most once a
 * minute and at most twenty lines a minute in all (the shell keeps the
 * same limits, `activity::ErrorGate`), and the list here holds the last
 * {@link MAX_KEPT} only.
 */

/** Errors kept for a problem report at most (the last). */
export const MAX_KEPT = 100;
/** The longest message kept. */
const MAX_MESSAGE = 2000;
/** Identical lines written at most once in this time. */
export const REPEAT_MS = 60_000;
/** Lines written at most in {@link REPEAT_MS}, all together. */
export const MAX_LINES_A_MINUTE = 20;

interface AppErrorsState {
  errors: AppErrorEntry[];
}

export const useAppErrors = create<AppErrorsState>()(() => ({ errors: [] }));

/**
 * Whether a line is written now: an identical line at most once in
 * {@link REPEAT_MS}, at most {@link MAX_LINES_A_MINUTE} in all.
 */
export class ErrorGate {
  private seen: { at: number; line: string }[] = [];

  pass(line: string, now: number): boolean {
    this.seen = this.seen.filter((one) => now - one.at < REPEAT_MS);
    if (this.seen.some((one) => one.line === line)) return false;
    if (this.seen.length >= MAX_LINES_A_MINUTE) return false;
    this.seen.push({ at: now, line });
    return true;
  }
}

let gate = new ErrorGate();
/** What names the screen shown now (set by the layout); "App" until then. */
let screenNow: () => string = () => 'App';

/** Says how the screen shown now is named, for the errors that come without one. */
export function nameScreensBy(namer: () => string): void {
  screenNow = namer;
}

/** The screen shown now, by its name. */
export function currentScreen(): string {
  try {
    return screenNow();
  } catch {
    return 'App';
  }
}

/** An error's text, on one line, without its long stack. */
export function errorWords(error: unknown): string {
  let text: string;
  if (error instanceof Error) {
    text = error.message ? `${error.name}: ${error.message}` : error.name;
  } else if (typeof error === 'string') {
    text = error;
  } else {
    try {
      // `undefined` and functions have no JSON.
      const json = JSON.stringify(error) as string | undefined;
      text = json ?? String(error);
    } catch {
      text = String(error);
    }
  }
  const line = text.replace(/\s+/gu, ' ').trim();
  return (line || 'An error with no message').slice(0, MAX_MESSAGE);
}

/**
 * Notes an error of the screen `screen`: kept for a problem report, and
 * written to the activity log unless the same line was written lately.
 * Never throws.
 */
export function noteAppError(
  screen: string,
  error: unknown,
  { level = 'error', at = new Date() }: { level?: 'warn' | 'error'; at?: Date } = {},
): void {
  const message = errorWords(error);
  const line = `${screen}\n${message}`;
  if (!gate.pass(line, at.getTime())) return;
  const entry: AppErrorEntry = { at: at.toISOString(), screen, message };
  useAppErrors.setState((state) => ({ errors: [...state.errors, entry].slice(-MAX_KEPT) }));
  const bridge = desktop?.safety;
  if (bridge) void bridge.logError(level, screen, message).catch(() => undefined);
}

/**
 * Listens to the window's errors nothing caught, and to promises that
 * failed with nothing to catch them: each is noted with the screen shown.
 * Returns what stops listening.
 */
export function followAppErrors(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window,
): () => void {
  const onError = (event: ErrorEvent) => {
    // A picture or a script that did not load is not an error of the app.
    if (!event.error && !event.message) return;
    noteAppError(currentScreen(), event.error ?? event.message);
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    noteAppError(currentScreen(), event.reason, { level: 'warn' });
  };
  target.addEventListener('error', onError as EventListener);
  target.addEventListener('unhandledrejection', onRejection as EventListener);
  return () => {
    target.removeEventListener('error', onError as EventListener);
    target.removeEventListener('unhandledrejection', onRejection as EventListener);
  };
}

/** For tests: as when the app starts. */
export function resetAppErrors(): void {
  gate = new ErrorGate();
  screenNow = () => 'App';
  useAppErrors.setState({ errors: [] });
}
