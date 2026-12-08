import { ORIGINAL_MARKS } from './originalText';

/**
 * What the app adds to an original page (see `OriginalPage.tsx`), as it
 * adds them to its own pages: after each link to a location, or to a page
 * that stands for locations, a mark that shows them on the map; for one
 * location that is counted, a tick that marks it found; for a location
 * with a note of the person's, a mark that opens it with its note.
 *
 * The app writes them into the frame from outside, with a small sheet of
 * its own (the frame runs nothing). Each is an element of the app's own,
 * marked `data-atlas-mark`, which is taken out and written again when
 * what it shows changes. A press on one is caught by the app (see
 * {@link markAt}); a tick changes by itself, and the app reads it.
 */

/** What the marks of a page need from the game shown. */
export interface MarksOf {
  /** The locations a link's target stands for: a location, or a page linked to locations. */
  locationsOf: (target: string) => readonly string[];
  /** Whether a location is counted, so it can be marked found. */
  trackable: (id: string) => boolean;
  /** Whether the person marked a location found. */
  found: (id: string) => boolean;
  /** Whether a location has a note of the person's. */
  noted: (id: string) => boolean;
  /** A location's name, for what the marks say. */
  nameOf: (id: string) => string;
}

/** The attribute every element of the app's own in the page has. */
export const ATLAS_MARK = 'data-atlas-mark';

/** The app's own sheet in the frame: its marks, whatever the wiki's sheets say of buttons. */
export const ATLAS_MARKS_SHEET = `
.atlas-marks, .atlas-marks button, .atlas-marks label, .atlas-marks input { all: revert !important; }
.atlas-marks {
  display: inline-flex !important; align-items: center !important; gap: 3px !important;
  margin: 0 0 0 4px !important; padding: 0 !important; vertical-align: middle !important;
  font: 12px/1 system-ui, sans-serif !important;
}
.atlas-marks button, .atlas-marks label {
  display: inline-flex !important; align-items: center !important; justify-content: center !important;
  box-sizing: border-box !important; min-width: 20px !important; height: 20px !important;
  margin: 0 !important; padding: 0 3px !important; border: 1px solid #6b7280 !important;
  border-radius: 4px !important; background: #ffffff !important; color: #1f2937 !important;
  cursor: pointer !important; font: inherit !important;
}
.atlas-marks button:hover, .atlas-marks label:hover { background: #e5e7eb !important; }
.atlas-marks button:focus-visible, .atlas-marks input:focus-visible {
  outline: 2px solid #2563eb !important; outline-offset: 1px !important;
}
.atlas-marks input { margin: 0 !important; width: 13px !important; height: 13px !important; }
.atlas-marks svg { width: 14px !important; height: 14px !important; display: block !important; }
.atlas-marks .atlas-mark-noted { background: #fef3c7 !important; }
`;

/** A folded map. */
const MAP_ICON =
  '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M2.5 5l5-2l5 2l5-2v12l-5 2l-5-2l-5 2zM7.5 3v12M12.5 5v12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
/** A note. */
const NOTE_ICON =
  '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M5 3h7l3 3v11H5zM12 3v3h3M7.5 10h5M7.5 13h5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';

/** The most links of one page that get marks. */
const MAX_MARKED_LINKS = 2000;

/** What a mark does when pressed: show locations on the map, or open a location with its note. */
export type MarkPress = { kind: 'map'; ids: string[] } | { kind: 'note'; id: string };

/** The press an event happened in on a mark of the app's, if any. */
export function markAt(target: EventTarget | null): MarkPress | null {
  const el = target as { closest?: (selector: string) => Element | null } | null;
  const mark = typeof el?.closest === 'function' ? el.closest('[data-atlas-press]') : null;
  if (!mark) return null;
  const ids = (mark.getAttribute('data-atlas-ids') ?? '').split(' ').filter(Boolean);
  if (ids.length === 0) return null;
  return mark.getAttribute('data-atlas-press') === 'note'
    ? { kind: 'note', id: ids[0]! }
    : { kind: 'map', ids };
}

/** The location a tick of the app's that changed marks found, and whether it is ticked now. */
export function tickAt(target: EventTarget | null): { id: string; found: boolean } | null {
  const input = target as {
    getAttribute?: (name: string) => string | null;
    checked?: boolean;
  } | null;
  if (typeof input?.getAttribute !== 'function') return null;
  const id = input.getAttribute('data-atlas-found');
  return id ? { id, found: input.checked === true } : null;
}

/**
 * Writes the app's marks into the page in `doc` again, as `marks` says
 * now: those written before are taken out first.
 */
export function addAtlasMarks(doc: Document, marks: MarksOf): void {
  for (const old of Array.from(doc.querySelectorAll(`[${ATLAS_MARK}]`))) old.remove();
  const links = Array.from(doc.querySelectorAll(`a[${ORIGINAL_MARKS.target}]`)).slice(
    0,
    MAX_MARKED_LINKS,
  );
  for (const link of links) {
    const ids = [...marks.locationsOf(link.getAttribute(ORIGINAL_MARKS.target) ?? '')];
    if (ids.length === 0) continue;
    const label = ids.length === 1 ? marks.nameOf(ids[0]!) : link.textContent.trim();
    const box = doc.createElement('span');
    box.className = 'atlas-marks';
    box.setAttribute(ATLAS_MARK, '');
    const map = doc.createElement('button');
    map.type = 'button';
    map.setAttribute('data-atlas-press', 'map');
    map.setAttribute('data-atlas-ids', ids.join(' '));
    map.setAttribute('aria-label', `Show ${label} on the map`);
    map.title = 'Show on the map';
    map.insertAdjacentHTML('afterbegin', MAP_ICON);
    box.append(map);
    if (ids.length === 1 && marks.trackable(ids[0]!)) {
      const tick = doc.createElement('label');
      tick.title = 'Found';
      const input = doc.createElement('input');
      input.type = 'checkbox';
      input.checked = marks.found(ids[0]!);
      input.setAttribute('data-atlas-found', ids[0]!);
      input.setAttribute('aria-label', `Found: ${label}`);
      tick.append(input);
      box.append(tick);
    }
    const noted = ids.find((id) => marks.noted(id));
    if (noted) {
      const note = doc.createElement('button');
      note.type = 'button';
      note.className = 'atlas-mark-noted';
      note.setAttribute('data-atlas-press', 'note');
      note.setAttribute('data-atlas-ids', noted);
      note.setAttribute('aria-label', `Your note on ${marks.nameOf(noted)}`);
      note.title = 'Your note';
      note.insertAdjacentHTML('afterbegin', NOTE_ICON);
      box.append(note);
    }
    link.after(box);
  }
}
