import { beforeEach, describe, expect, it } from 'vitest';
import type { DesktopBridge, OfflineWindowClosed } from '../desktop';
import {
  bringOfflineSiteBack,
  isOut,
  leaveOfflineSite,
  popOutOfflineSite,
  showOfflineSite,
  useOfflineView,
  type OfflineShown,
} from './offlineView';

const SITE = 'https://builds.example.org/lq';

/** A made-up shell: its window of its own, and the calls asked of it. */
function fakeShell(held: string[]) {
  const calls: string[] = [];
  let window: { serial: number; packId: string; url: string } | null = null;
  let serial = 0;
  let closed: ((closed: OfflineWindowClosed) => void) | null = null;
  const shell = {
    offlineSite: {
      popOut: (packId: string, url: string, title: string) => {
        calls.push(`popOut ${url} ${title}`);
        if (!held.includes(url)) return Promise.reject(new Error('not held'));
        if (window?.packId !== packId) serial += 1;
        window = { serial, packId, url };
        return Promise.resolve(serial);
      },
      closeWindow: () => {
        calls.push('closeWindow');
        const was = window;
        window = null;
        return Promise.resolve({
          closed: was !== null,
          packId: was?.packId ?? null,
          url: was?.url ?? null,
        });
      },
    },
    events: {
      offlineWindowClosed: (handler: (closed: OfflineWindowClosed) => void) => {
        closed = handler;
        return Promise.resolve(() => undefined);
      },
    },
  } as unknown as Pick<DesktopBridge, 'offlineSite' | 'events'>;
  return {
    shell,
    calls,
    /** The window, moved on to `url` by the person. */
    goTo(url: string) {
      if (window) window = { ...window, url };
    },
    /** The person closes the window: the shell says which. */
    close() {
      const was = window;
      window = null;
      if (was) closed?.({ serial: was.serial, packId: was.packId, url: was.url });
    },
    serial: () => window?.serial ?? null,
  };
}

const shown = (url: string, visit = 1): OfflineShown => ({
  packId: 'lq',
  url,
  gameId: 'lq',
  visit,
  title: 'Lantern Quest',
});

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the offline site in a window of its own', () => {
  beforeEach(() => {
    useOfflineView.setState({ shown: null, out: null, areas: 0 });
  });

  it('pops out what the reader shows, and sends pages there while it is open', async () => {
    const fake = fakeShell([`${SITE}/a`, `${SITE}/b`]);
    showOfflineSite(shown(`${SITE}/a`), fake.shell);
    expect(isOut()).toBe(false);
    expect(fake.calls).toEqual([]);

    await popOutOfflineSite(fake.shell);
    expect(isOut()).toBe(true);
    expect(useOfflineView.getState().out).toEqual({ packId: 'lq', url: `${SITE}/a`, serial: 1 });
    expect(fake.calls).toEqual([`popOut ${SITE}/a Lantern Quest`]);

    // Another page, in another visit: to the window, which stays the same.
    leaveOfflineSite();
    showOfflineSite(shown(`${SITE}/b`, 2), fake.shell);
    await settled();
    expect(fake.calls.at(-1)).toBe(`popOut ${SITE}/b Lantern Quest`);
    expect(useOfflineView.getState()).toMatchObject({
      shown: { url: `${SITE}/b`, visit: 2 },
      out: { url: `${SITE}/b`, serial: 1 },
    });
  });

  it('brings back the page the window was on', async () => {
    const fake = fakeShell([`${SITE}/a`, `${SITE}/b`]);
    showOfflineSite(shown(`${SITE}/a`), fake.shell);
    await popOutOfflineSite(fake.shell);
    fake.goTo(`${SITE}/b`);
    await bringOfflineSiteBack(fake.shell);
    expect(fake.calls.at(-1)).toBe('closeWindow');
    expect(useOfflineView.getState()).toMatchObject({ out: null, shown: { url: `${SITE}/b` } });
  });

  it('shows the reader’s own page again when the window closes by itself', async () => {
    const fake = fakeShell([`${SITE}/a`]);
    showOfflineSite(shown(`${SITE}/a`), fake.shell);
    await popOutOfflineSite(fake.shell);
    fake.close();
    expect(useOfflineView.getState()).toMatchObject({ out: null, shown: null });
  });

  it('says why when the window cannot open, and the reader goes on showing the page', async () => {
    const fake = fakeShell([]);
    showOfflineSite(shown(`${SITE}/gone`), fake.shell);
    await popOutOfflineSite(fake.shell);
    expect(isOut()).toBe(false);
    expect(useOfflineView.getState().shown).toMatchObject({ url: `${SITE}/gone` });
  });
});
