import { create } from 'zustand';
import { saveSetting } from '../state/actions';
import { SETTINGS, progressStore } from '../state/services';

/**
 * How the text of guide pages is shown in Guides, as the person chose in
 * "Text size and spacing" in the head of Guides: how large it is and how
 * far apart its lines are. One choice for every game, kept on this device
 * (a phone and a computer each keep their own), so it suits the screen it
 * is read on. Pages are shown as before until the person chooses.
 */

/** The sizes offered, in percent of the usual size. */
export const TEXT_SIZES = [90, 100, 110, 125, 150] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

/** The spacings of lines offered. */
export const LINE_SPACINGS = ['less', 'normal', 'more'] as const;
export type LineSpacing = (typeof LINE_SPACINGS)[number];

/** Each spacing's name, and the height of a line of the page's text, in lines of text. */
export const LINE_SPACING_NAMES: Record<LineSpacing, { name: string; height: number }> = {
  less: { name: 'Less', height: 1.4 },
  normal: { name: 'Normal', height: 1.6 },
  more: { name: 'More', height: 1.9 },
};

export interface ReadingComfort {
  size: TextSize;
  spacing: LineSpacing;
}

export const DEFAULT_COMFORT: ReadingComfort = { size: 100, spacing: 'normal' };

export const useReadingComfort = create<ReadingComfort & { chosen: boolean }>()(() => ({
  ...DEFAULT_COMFORT,
  chosen: false,
}));

/** What is kept, read tolerantly: a size or spacing not offered is the usual one. */
export function parseComfort(value: unknown): ReadingComfort {
  const kept = (typeof value === 'object' && value !== null ? value : {}) as Record<
    string,
    unknown
  >;
  const size = TEXT_SIZES.find((offered) => offered === kept.size) ?? DEFAULT_COMFORT.size;
  const spacing =
    LINE_SPACINGS.find((offered) => offered === kept.spacing) ?? DEFAULT_COMFORT.spacing;
  return { size, spacing };
}

/** Reads the choice kept on this device. */
export async function loadReadingComfort(): Promise<void> {
  let saved: unknown;
  try {
    saved = await progressStore().getSetting(SETTINGS.readingComfort);
  } catch {
    return;
  }
  if (!useReadingComfort.getState().chosen) useReadingComfort.setState(parseComfort(saved));
}

/** Changes the size or the spacing, and keeps it on this device. */
export function chooseComfort(change: Partial<ReadingComfort>): void {
  const now = useReadingComfort.getState();
  const next: ReadingComfort = {
    size: change.size ?? now.size,
    spacing: change.spacing ?? now.spacing,
  };
  useReadingComfort.setState({ ...next, chosen: true });
  saveSetting(SETTINGS.readingComfort, next);
}

/** The next size up (`1`) or down (`-1`), or the same at either end. */
export function stepSize(size: TextSize, step: 1 | -1): TextSize {
  const at = TEXT_SIZES.indexOf(size);
  return TEXT_SIZES[Math.min(TEXT_SIZES.length - 1, Math.max(0, at + step))]!;
}

/** Whether the choice is the usual one. */
export const isUsualComfort = (comfort: ReadingComfort) =>
  comfort.size === DEFAULT_COMFORT.size && comfort.spacing === DEFAULT_COMFORT.spacing;
