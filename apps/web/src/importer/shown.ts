import { useEffect, useState } from 'react';

/** The five states of an import or a job, each with its word and its colour. */
export type ShownState = 'reading' | 'needs-you' | 'waiting' | 'finished' | 'stopped';

export const STATE_WORDS: Record<ShownState, string> = {
  reading: 'Reading',
  'needs-you': 'Needs you',
  waiting: 'Waiting',
  finished: 'Finished',
  stopped: 'Stopped',
};

/** The time now, read again every `ms` while `on`: for times that count up on screen. */
export function useTick(on: boolean, ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, ms);
    return () => {
      window.clearInterval(timer);
    };
  }, [on, ms]);
  return now;
}
