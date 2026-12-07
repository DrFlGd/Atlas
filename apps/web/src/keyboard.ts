import { useEffect } from 'react';
import { jumpToNearestUnfound, toggleFound, undo } from './state/actions';
import { isKeyOf } from './input/bindings';
import { reticleTarget } from './input/padState';

/** Whether a key event comes from somewhere the user types, where shortcuts must not fire. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) {
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(
      target.type,
    );
  }
  return false;
}

/**
 * What the layout (`src/touch/`) does for some keys, set while it is shown:
 * the keys that open or close something of it.
 */
export interface ShortcutOverrides {
  /** `/`: go to search. */
  search: () => void;
  /** `C`: open or close the checklists and guides. */
  checklists: () => void;
  /** `Escape`: close what is on top. */
  escape: () => void;
  /** `?`: show the list of keys. */
  keys: () => void;
  /** `F`, before it marks the selection: returns true when the layout used the key itself. */
  found?: () => boolean;
  /** `N`, before it goes to the nearest place: returns true when the layout used the key itself. */
  nearest?: () => boolean;
}

let overrides: ShortcutOverrides | null = null;

/** Lets the layout handle its keys (see {@link ShortcutOverrides}); null while it is not shown. */
export function setShortcutOverrides(next: ShortcutOverrides | null): void {
  overrides = next;
}

/**
 * Global shortcuts: `F` marks the selection found (or not), `Z` undoes,
 * `/` focuses search, `N` jumps to the nearest unfound visible marker, `C`
 * opens or closes the lists, and `Escape` closes what is on top. None fire
 * while typing or inside a dialog. The keys that open or close something
 * are the layout's (see {@link setShortcutOverrides}), and do nothing
 * while it is not shown.
 */
export function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || isTypingTarget(event.target)) return;
      // A modal dialog has its own keys; its close event can lag behind the keypress.
      if (document.querySelector('dialog[open]')) return;
      const key = event.key.toLowerCase();
      const command = event.ctrlKey || event.metaKey;
      if (command) {
        if (key === 'z' && !event.shiftKey) {
          event.preventDefault();
          undo();
        }
        return;
      }
      // The keys are those of the table of keys and buttons (`input/bindings.ts`).
      if (isKeyOf('mark-found', key)) {
        event.preventDefault();
        // The location the controller's crosshair holds, while it shows; else the selection.
        if (!overrides?.found?.()) toggleFound(reticleTarget()?.marker.id ?? undefined);
      } else if (isKeyOf('undo', key)) {
        event.preventDefault();
        undo();
      } else if (isKeyOf('search', key)) {
        event.preventDefault();
        overrides?.search();
      } else if (isKeyOf('keys-guide', key)) {
        if (!overrides) return;
        event.preventDefault();
        overrides.keys();
      } else if (isKeyOf('nearest', key)) {
        event.preventDefault();
        if (!overrides?.nearest?.()) jumpToNearestUnfound();
      } else if (isKeyOf('lists', key)) {
        event.preventDefault();
        overrides?.checklists();
      } else if (isKeyOf('back', event.key)) {
        overrides?.escape();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);
}
