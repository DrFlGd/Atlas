import { create } from 'zustand';
import { saveSetting } from './actions';
import { SETTINGS, progressStore } from './services';

/**
 * A video's captions in the player (see `components/VideoPlayer.tsx`):
 * whether they are shown, and which, as the viewer last chose, kept on
 * this device for every video. Off until the viewer turns them on with
 * the CC button; then the captions of the language chosen last, else the
 * video's first.
 */

/** One of a video's caption files, as the player has it. */
export interface CaptionTrackInfo {
  language: string;
  label?: string;
  automatic?: boolean;
}

export interface CaptionChoice {
  on: boolean;
  /** The captions chosen last ({@link captionKey}); null for a video's first. */
  track: string | null;
}

export const useCaptionChoice = create<CaptionChoice & { chosen: boolean }>()(() => ({
  on: false,
  track: null,
  chosen: false,
}));

/** Which captions a file is, for the choice: its language, and whether they are automatic. */
export const captionKey = (track: CaptionTrackInfo): string =>
  `${track.language}${track.automatic ? ':automatic' : ''}`;

/** The choice as kept; off for anything else. */
export function parseCaptionChoice(value: unknown): CaptionChoice {
  if (typeof value !== 'object' || value === null) return { on: false, track: null };
  const kept = value as Record<string, unknown>;
  return {
    on: kept.on === true,
    track: typeof kept.track === 'string' && kept.track.length <= 40 ? kept.track : null,
  };
}

/**
 * The captions shown of a video's files, by their place in the list: the
 * ones chosen last, else those of the same language, else the first; -1
 * when they are off or the video has none.
 */
export function shownCaption(tracks: readonly CaptionTrackInfo[], choice: CaptionChoice): number {
  if (!choice.on || tracks.length === 0) return -1;
  if (choice.track === null) return 0;
  const exact = tracks.findIndex((track) => captionKey(track) === choice.track);
  if (exact >= 0) return exact;
  const language = choice.track.split(':')[0]!.toLowerCase();
  const same = tracks.findIndex((track) => track.language.toLowerCase() === language);
  return same >= 0 ? same : 0;
}

let names: Intl.DisplayNames | null | undefined;

/** "English", "English (automatic)", or the file's own label; the code where no name is known. */
export function captionName(track: CaptionTrackInfo): string {
  if (track.label) return track.label;
  if (names === undefined) {
    try {
      names = new Intl.DisplayNames(['en'], { type: 'language' });
    } catch {
      names = null;
    }
  }
  let name = track.language;
  try {
    name = names?.of(track.language) ?? track.language;
  } catch {
    // A code Intl does not know: the code.
  }
  return track.automatic ? `${name} (automatic)` : name;
}

let loading: Promise<void> | null = null;

/** Reads the choice kept on this device, once. */
export function loadCaptionChoice(): Promise<void> {
  loading ??= (async () => {
    let saved: unknown;
    try {
      saved = await progressStore().getSetting(SETTINGS.captions);
    } catch {
      return;
    }
    if (!useCaptionChoice.getState().chosen) {
      useCaptionChoice.setState({ ...parseCaptionChoice(saved) });
    }
  })();
  return loading;
}

/** Shows captions, these ones (`track`, a {@link captionKey}) or the video's first; or turns them off. */
export function chooseCaptions(on: boolean, track?: string | null): void {
  const next: CaptionChoice = {
    on,
    track: track === undefined ? useCaptionChoice.getState().track : track,
  };
  useCaptionChoice.setState({ ...next, chosen: true });
  saveSetting(SETTINGS.captions, next);
}
