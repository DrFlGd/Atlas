import { useDownloadsView } from './downloadsView';
import { useImportJobs } from './importJobs';
import { useImport } from './importing';
import { waitingForPerson } from './importRun';
import { isActive } from './jobQueue';
import { runningRun } from './nowLine';
import { usePageVideos } from './pageVideos';
import { useVideoImport, videosGoing } from './videoImport';

/**
 * How much goes on now, as counts: what the status chip at the top of the
 * Import workspace and the mark on Downloads in its rail show.
 */
export interface ImportStatus {
  /** Sessions and jobs reading pages (or videos) now. */
  reading: number;
  /** Downloads of map images and pictures running now. */
  downloading: number;
  /** Sessions, jobs and downloads that wait for the person. */
  needsYou: number;
  /** Jobs and downloads waiting their turn. */
  waiting: number;
}

/** The counts, worked out from what is given (see {@link useImportStatus}). */
export function importStatusOf(options: {
  /** The session of the steps of adding reads now, and whether it waits for the person. */
  session: { needsYou: boolean } | null;
  /** That session stopped because the site refused or a page gave nothing: it waits for the person. */
  sessionStopped: boolean;
  browsing: boolean;
  videos: boolean;
  /** The statuses of the jobs started, with whether each runs through the steps of adding. */
  jobs: readonly { status: string; shown: boolean }[];
  /** The states of the downloads. */
  downloads: readonly string[];
}): ImportStatus {
  const { session, jobs, downloads } = options;
  // A job of a site's list runs through the steps of adding: it and its session are one.
  const shownJob = jobs.some(
    (job) => job.shown && (job.status === 'running' || job.status === 'pausing'),
  );
  const sessionReads = session !== null && !session.needsYou && !shownJob;
  return {
    reading:
      (sessionReads ? 1 : 0) +
      (options.browsing ? 1 : 0) +
      (options.videos ? 1 : 0) +
      jobs.filter((job) => job.status === 'running' || job.status === 'pausing').length,
    downloading: downloads.filter((state) => state === 'running').length,
    needsYou:
      (session?.needsYou ? 1 : 0) +
      (options.sessionStopped ? 1 : 0) +
      jobs.filter((job) => job.status === 'needs-you').length +
      downloads.filter((state) => state === 'stopped').length,
    waiting:
      jobs.filter((job) => job.status === 'queued' || job.status === 'paused').length +
      downloads.filter((state) => state === 'queued' || state === 'waiting' || state === 'paused')
        .length,
  };
}

/** The counts of what goes on now, followed as it changes. */
export function useImportStatus(): ImportStatus {
  const phase = useImport((s) => s.phase);
  const licence = useImport((s) => s.licenceAsk !== null);
  const queue = useImportJobs((s) => s.queue);
  const downloads = useDownloadsView((s) => s.jobs);
  const videos = useVideoImport(videosGoing);
  const pageVideos = usePageVideos((s) => s.jobs);
  const run = runningRun(phase);
  return importStatusOf({
    session: run ? { needsYou: waitingForPerson(run) || licence } : null,
    sessionStopped:
      phase.kind === 'run' &&
      phase.run.status === 'stopped' &&
      (phase.run.stopReason === 'refused' || phase.run.stopReason === 'no-data'),
    browsing: phase.kind === 'browse' && !phase.ended,
    videos,
    jobs: queue.map((entry) => ({
      status: entry.status,
      shown: entry.lane === 'shown' && isActive(entry.status),
    })),
    // The downloads of the videos pages show count as downloads too.
    downloads: [
      ...downloads.map((entry) => entry.job.state),
      ...pageVideos.flatMap((job) => (job.state === 'done' ? [] : [job.state])),
    ],
  });
}
