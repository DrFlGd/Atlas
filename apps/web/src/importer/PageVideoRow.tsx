import { useState } from 'react';
import { formatBytes } from '../components/downloadFormat';
import { UiIcon } from '../components/icons';
import {
  choiceWords,
  forgetPageVideos,
  hostOf,
  jobLine,
  jobStateWords,
  pausePageVideos,
  resumePageVideos,
  stopPageVideos,
  stoppedWithLeft,
  usePageVideos,
  type PageVideoJob,
} from '../state/pageVideos';
import { getVideoTools, useVideoImport } from '../state/videoImport';
import { JobTitle } from './JobTitle';
import { ProgressBar } from './ui';

/**
 * A job of Downloads that downloads the videos a game's pages show (see
 * `pageVideos.ts`): how far it is, the video being downloaded, Pause,
 * Resume, Stop and Try again, and each video that was not kept, with why.
 */
export function PageVideoRow({ job, order }: { job: PageVideoJob; order: number | null }) {
  const progress = usePageVideos((s) => (job.state === 'running' ? s.progress : null));
  const pausing = usePageVideos((s) => (job.state === 'running' ? s.pausing : null));
  const gettingTools = useVideoImport((s) => s.gettingTools);
  const [stopping, setStopping] = useState(false);
  const now = job.items.find((item) => item.state === 'downloading');
  const over = job.items.filter((item) => item.state === 'kept' || item.state === 'notKept').length;
  const share = progress && progress.total > 0 ? Math.min(1, progress.done / progress.total) : 0;
  const notKept = job.items.filter((item) => item.state === 'notKept');
  // Ended by Stop with videos left: listed until removed, with "Download the rest".
  const rest = stoppedWithLeft(job);
  return (
    <li
      className={job.state === 'running' ? 'downloads-job' : 'downloads-job downloads-job-waiting'}
      data-testid="downloads-page-videos"
      data-job={job.id}
      data-state={job.state}
    >
      <div className="downloads-job-head">
        {order !== null ? (
          <span className="downloads-order" aria-label={`Number ${order}`}>
            {order}
          </span>
        ) : null}
        <JobTitle packId={job.packId} tab="videos" testId="page-videos-title">
          {job.game}: the pages’ videos
        </JobTitle>
        <span className="muted" data-testid="page-videos-count">
          {jobLine(job)}
        </span>
        {job.state === 'running' ? (
          <ProgressBar
            share={(over + share) / Math.max(1, job.items.length)}
            label={`Videos of the pages downloaded: ${jobLine(job)}`}
          />
        ) : (
          <>
            <span className="imp-grow" />
            <span
              className={job.state === 'stopped' || rest ? 'library-status-problem' : 'muted'}
              data-testid={job.state === 'stopped' ? 'page-videos-reason' : 'page-videos-state'}
            >
              {jobStateWords(job)}
            </span>
          </>
        )}
        {stopping ? (
          <span className="library-confirm-inline" role="group" aria-label="Stop the videos?">
            <span>Stop? The videos kept stay; the others stay links.</span>
            <button
              type="button"
              className="button button-small button-danger"
              data-testid="page-videos-stop-confirm"
              onClick={() => {
                setStopping(false);
                stopPageVideos(job.id);
              }}
            >
              Stop
            </button>
            <button
              type="button"
              className="button button-small"
              onClick={() => {
                setStopping(false);
              }}
            >
              Cancel
            </button>
          </span>
        ) : (
          <>
            {job.state === 'running' || job.state === 'queued' ? (
              <button
                type="button"
                className="button button-small"
                data-testid="page-videos-pause"
                title="Holds the videos where they are, to resume later"
                onClick={() => {
                  pausePageVideos(job.id);
                }}
              >
                <UiIcon name="pause" size={14} />
                Pause
              </button>
            ) : null}
            {job.state === 'paused' ? (
              <button
                type="button"
                className="button button-small button-primary"
                data-testid="page-videos-resume"
                onClick={() => {
                  resumePageVideos(job.id);
                }}
              >
                Resume
              </button>
            ) : null}
            {job.state === 'stopped' && job.needsTools ? (
              <button
                type="button"
                className="button button-small button-need"
                data-testid="page-videos-tools"
                disabled={gettingTools}
                onClick={() => {
                  void getVideoTools().then((ready) => {
                    if (ready) resumePageVideos(job.id, true);
                  });
                }}
              >
                Get video tools
              </button>
            ) : null}
            {rest ? (
              <button
                type="button"
                className="button button-small button-primary"
                data-testid="page-videos-rest"
                title="Downloads the videos left, and tries again those not kept"
                onClick={() => {
                  resumePageVideos(job.id, true);
                }}
              >
                <UiIcon name="download" size={14} />
                Download the rest
              </button>
            ) : null}
            {job.state === 'stopped' ? (
              <button
                type="button"
                className="button button-small button-need"
                data-testid="page-videos-retry"
                title="Asks the site again for the videos left"
                onClick={() => {
                  resumePageVideos(job.id, true);
                }}
              >
                Try again
              </button>
            ) : null}
            {job.state !== 'done' ? (
              <button
                type="button"
                className="icon-button"
                aria-label={`Stop the videos of ${job.game}`}
                title="Stop: ends it; the videos kept stay"
                data-testid="page-videos-stop"
                onClick={() => {
                  setStopping(true);
                }}
              >
                <UiIcon name="close" size={16} />
              </button>
            ) : (
              <button
                type="button"
                className="icon-button"
                aria-label={`Take the videos of ${job.game} off the list`}
                title="Takes it off the list; the videos kept stay. The import’s Videos tab can download the others later"
                data-testid="page-videos-remove"
                onClick={() => {
                  forgetPageVideos(job.id);
                }}
              >
                <UiIcon name="close" size={16} />
              </button>
            )}
          </>
        )}
      </div>
      <p className="downloads-job-line muted small" data-testid="page-videos-now">
        {now
          ? `Now: “${now.words}” from ${hostOf(now.url)}${
              progress && progress.total > 0 ? `, ${Math.round(share * 100)}%` : ''
            }`
          : pausing !== null
            ? `The site’s pause: ${pausing} s before the next video`
            : null}
        {now || pausing !== null ? ' · ' : ''}
        {choiceWords(job.choice)}
      </p>
      {job.said ? (
        <p className="muted small" data-testid="page-videos-said">
          yt-dlp said: “{job.said}”
        </p>
      ) : null}
      {notKept.length > 0 ? (
        <details className="downloads-job-failures" data-testid="page-videos-not-kept">
          <summary>
            {notKept.length === 1
              ? '1 video not kept: it stays a link'
              : `${notKept.length} videos not kept: they stay links`}
          </summary>
          <ul>
            {notKept.map((item) => (
              <li key={item.url} data-testid="page-video-not-kept">
                <strong>{item.title ?? item.words}</strong>{' '}
                <span className="muted">({hostOf(item.url)})</span>: {item.reason ?? 'Not kept.'}
                {item.said ? (
                  <span className="muted" data-testid="page-video-said">
                    {' '}
                    yt-dlp said: “{item.said}”
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </li>
  );
}

/** A job of the pages' videos that is over, under "Done today". */
export function PageVideoDone({ job }: { job: PageVideoJob }) {
  const bytes = job.items.reduce((sum, item) => sum + (item.bytes ?? 0), 0);
  const notKept = job.items.filter((item) => item.state === 'notKept');
  return (
    <li className="downloads-done-row" data-testid="downloads-page-videos-done" data-job={job.id}>
      <UiIcon name="check" size={16} />
      <span className="imp-grow">
        <JobTitle packId={job.packId} tab="videos" testId="page-videos-title">
          {job.game}
        </JobTitle>{' '}
        <span className="muted">The pages’ videos</span>
        <span className="downloads-done-line muted">
          {jobLine(job)}
          {bytes > 0 ? `, ${formatBytes(bytes)}` : ''}
        </span>
        {notKept.length > 0 ? (
          <span className="downloads-done-line muted">
            Not kept, still links:{' '}
            {notKept
              .map(
                (item) =>
                  `${item.title ?? item.words} (${item.reason ?? 'not kept'}${
                    item.said ? ` yt-dlp said: “${item.said}”` : ''
                  })`,
              )
              .join('; ')}
          </span>
        ) : null}
      </span>
      <button
        type="button"
        className="icon-button"
        aria-label={`Take the videos of ${job.game} off the list`}
        title="Takes it off the list; the videos kept stay"
        onClick={() => {
          forgetPageVideos(job.id);
        }}
      >
        <UiIcon name="close" size={14} />
      </button>
    </li>
  );
}
