import { downloadPercent } from '../components/downloadFormat';
import type { JobEntry } from '../desktop';
import { useDownloadsView } from './downloadsView';
import { isJobRun, runWhyItWaits, useImport, type ImportPhase } from './importing';
import { foundText, waitingForPerson, type RunState } from './importRun';
import { useVideoImport, videosGoing, type VideoImportState } from './videoImport';

/**
 * What goes on now, in words: the pages being read, the videos of a video
 * guide, the download running. The status chip at the top of the Import
 * workspace, Downloads and the strip under the Library say the same.
 */

/** ". Why it waits: …" for the page of the run the window waits on, when it has waited long enough to say; else nothing. */
export const whyText = (run: RunState) => {
  const why = runWhyItWaits(run);
  return why ? `. ${why.replace(/\.$/u, '')}` : '';
};

/**
 * Whether a download of pictures fetches photos of a map's locations: the
 * shell names such a job "Location photos of …", and a job of the pictures
 * of a wiki's or guide's pages "Pictures of …".
 */
const locationPhotos = (entry: JobEntry) =>
  entry.kind === 'photos' && !entry.job.title.startsWith('Pictures of ');

/**
 * What a download fetches, in a sentence: "map images", "photos" (of
 * locations), "pictures", or "offline site pictures" (those the data files
 * of a game's offline copy of its site name).
 */
export const noun = (entry: JobEntry) =>
  entry.kind === 'offline'
    ? 'offline site pictures'
    : entry.kind !== 'photos'
      ? 'map images'
      : locationPhotos(entry)
        ? 'photos'
        : 'pictures';

/** What a download fetches, as a label: "Map images", "Location photos", "Pictures" or "Offline site pictures". */
export const downloadLabel = (entry: JobEntry) =>
  entry.kind === 'offline'
    ? 'Offline site pictures'
    : entry.kind !== 'photos'
      ? 'Map images'
      : locationPhotos(entry)
        ? 'Location photos'
        : 'Pictures';

/** The game's title, without the "Location photos of", "Pictures of" or "Offline site pictures of" the shell puts before a job of pictures. */
export function gameTitle(entry: JobEntry): string {
  return entry.kind !== 'images'
    ? entry.job.title.replace(/^(?:Location photos|Pictures|Offline site pictures) of /u, '')
    : entry.job.title;
}

/** The run of pages being read, when it reads now. */
export function runningRun(phase: ImportPhase): RunState | null {
  return (phase.kind === 'run' || phase.kind === 'listing') && phase.run.status === 'running'
    ? phase.run
    : null;
}

/**
 * The run of a session of Add going now, if any: not the run of a job that
 * Add shows (pages read now from Add), which is counted and listed with the
 * jobs of Downloads.
 */
export function sessionRun(phase: ImportPhase): RunState | null {
  return isJobRun(phase) ? null : runningRun(phase);
}

/** Of a run, the pages dealt with. */
export function runDone(run: RunState): number {
  return run.pages.filter(
    (page) =>
      page.state.kind !== 'waiting' &&
      page.state.kind !== 'open' &&
      page.state.kind !== 'converting',
  ).length;
}

/** The videos of a video guide being read, in a line, with how far the one in hand is. */
export function videosNowText(videos: VideoImportState): { text: string; share: number } {
  const ticked = videos.rows.filter((row) => row.ticked);
  const current = videos.current === null ? null : videos.rows[videos.current];
  const at = current
    ? ticked.indexOf(current) + 1
    : ticked.filter((r) => r.state !== 'waiting').length;
  const progress = videos.progress;
  const share = progress && progress.total > 0 ? progress.done / progress.total : 0;
  const how =
    videos.step === 'saving'
      ? ', saving the guide'
      : videos.pausing !== null
        ? `, the next in ${videos.pausing} s`
        : progress && progress.total > 0
          ? `, ${Math.round(share * 100)}%`
          : '';
  return {
    text: `Downloading video ${Math.max(1, at)} of ${ticked.length} for “${videos.title}”${how}${videos.stopRequested ? ', stopping' : ''}`,
    share,
  };
}

export const moves = (entry: JobEntry) =>
  entry.job.state === 'running' || entry.job.state === 'queued' || entry.job.state === 'waiting';

/** What goes on now, in one line: the pages being read, the videos, or the download running. */
export interface NowLine {
  text: string;
  /** How far it is, from 0 to 1; null when nothing is measured. */
  share: number | null;
  /** The run of pages reading now. */
  run: RunState | null;
  /** A video guide's videos are being downloaded. */
  videos: boolean;
  /** The download that is next. */
  next: JobEntry | null;
  /** Downloads that stopped and wait for the person. */
  stopped: number;
  /** Something goes on that "Pause everything" pauses. */
  moving: boolean;
  /** A wiki is being browsed, with its pages kept. */
  browsing: Extract<ImportPhase, { kind: 'browse' }> | null;
}

/** What goes on now, as the strip under the Library and the status chip say it. */
export function useNowLine(): NowLine {
  const jobs = useDownloadsView((s) => s.jobs);
  const phase = useImport((s) => s.phase);
  const run = runningRun(phase);
  const videos = useVideoImport((v) => (videosGoing(v) ? v : null));
  const now = jobs.find((entry) => entry.job.state === 'running');
  const next =
    jobs.find((entry) => entry.job.state === 'queued' || entry.job.state === 'waiting') ?? null;
  const stopped = jobs.filter((entry) => entry.job.state === 'stopped').length;
  let text: string;
  let share: number | null = null;
  if (videos && !run) {
    const words = videosNowText(videos);
    text = words.text;
    share = words.share;
  } else if (run) {
    const done = runDone(run);
    const found = foundText(run);
    text = `Reading page ${Math.min(done + 1, run.pages.length)} of ${run.pages.length}${found ? `, ${found}` : ''}${run.stopRequested ? ', stopping after this page' : ''}${waitingForPerson(run) ? `. The page window is waiting for you${whyText(run)}` : ''}`;
    share = done / Math.max(1, run.pages.length);
  } else if (phase.kind === 'browse' && !phase.ended) {
    const last = phase.kept.at(-1);
    const kept = phase.kept.length;
    text = `browsing ${phase.site}${last ? `. Kept: ${last.title}` : ''}, ${kept === 1 ? '1 page kept' : `${kept.toLocaleString('en')} pages kept`}`;
  } else if (now) {
    text = `Downloading ${noun(now)} of ${gameTitle(now)}, ${downloadPercent(now.job)}%`;
    share = now.job.done / Math.max(1, now.job.total);
  } else {
    text = 'Nothing is downloading or being read.';
  }
  return {
    text,
    share,
    run,
    videos: videos !== null,
    next,
    stopped,
    moving: run !== null || jobs.some(moves),
    browsing: phase.kind === 'browse' && !phase.ended ? phase : null,
  };
}
