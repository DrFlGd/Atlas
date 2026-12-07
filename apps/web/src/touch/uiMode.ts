/**
 * What the app's layout is made for: fingers, or a mouse and keyboard.
 *
 * The app has one layout (`src/touch/`): a rail of sections, one panel and
 * the map. In the Android app it is made for fingers. Elsewhere the setting
 * "Controls" chooses: for fingers, for a mouse and keyboard (names on
 * hover, zoom buttons, right-click to mark), or Automatic, which decides by
 * the screen and follows a touch (see `controls.ts`).
 *
 * The address can ask for one of the two for previews and tests, and that
 * is then kept for the rest of the session: `?ui=touch` (made for fingers,
 * as on Android) or `?ui=standard` (as the setting "Controls" gives).
 * `?ui=classic` and `?ui=desktop` asked for the earlier layout, which is
 * gone: an address that still says so shows the app as `?ui=standard` does.
 */

/** What the address can ask for. */
export type UiRequest = 'touch' | 'standard';

/** What is shown: the kind of pointer the layout is made for. */
export interface ShownUi {
  input: 'touch' | 'mouse';
}

const KEY = 'atlas-ui';

const REQUESTS: ReadonlyMap<string, UiRequest> = new Map([
  ['touch', 'touch'],
  ['standard', 'standard'],
  // The earlier layout's names, in addresses kept from before it went.
  ['classic', 'standard'],
  ['desktop', 'standard'],
]);

/** A request by its name in the address, or null for anything else. */
const requestNamed = (value: string | null): UiRequest | null =>
  value === null ? null : (REQUESTS.get(value) ?? null);

/** What the address asks for, or null when it says nothing (or something unknown). */
export function uiFromSearch(search: string): UiRequest | null {
  return requestNamed(new URLSearchParams(search).get('ui'));
}

type SessionStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * The layout asked for: in the address now, or earlier in this session.
 * Remembers what the address asks for.
 */
export function requestedUi(search: string, storage: SessionStore | null): UiRequest | null {
  const asked = uiFromSearch(search);
  try {
    if (asked) {
      storage?.setItem(KEY, asked);
      return asked;
    }
    return requestNamed(storage?.getItem(KEY) ?? null);
  } catch {
    // Storage can be refused; the address still counts.
    return asked;
  }
}

/**
 * What to show. The Android app is always made for fingers, and so is the
 * app where the address asks for it; otherwise the layout is made for what
 * the setting "Controls" gives (`input`, see `controls.ts`).
 */
export function shownUi(options: {
  android: boolean;
  requested: UiRequest | null;
  input: 'touch' | 'mouse';
}): ShownUi {
  const { android, requested, input } = options;
  if (android || requested === 'touch') return { input: 'touch' };
  return { input };
}

/** Whether the screen is a touch screen without a mouse, such as a phone's or a tablet's. */
export function coarsePointer(): boolean {
  try {
    return window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/** The session's storage, where the browser allows it. */
export function sessionStore(): SessionStore | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}
