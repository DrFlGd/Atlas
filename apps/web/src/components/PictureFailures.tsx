import { useState } from 'react';
import { desktop, type DownloadSnapshot } from '../desktop';
import { numberFormat } from '../state/derived';
import { openActivityLog } from '../state/activityLog';
import { notify } from '../state/actions';
import { failureText } from './pictureFailureText';

const count = (value: number) => numberFormat.format(value);

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The pictures of a download of pictures (a wiki's pictures, or location
 * photos): how many were dealt with, how many could not be kept, and those
 * that could not, each with its address and why, as the activity log has
 * them. "Try these again" asks for those once more, as a download of their
 * own. A picture the site answered for but that could not be kept does
 * not stop the download: it is skipped and listed here.
 */

/** Whether a download is not over: running, waiting its turn, or paused. */
const notOver = (job: DownloadSnapshot) =>
  job.state === 'running' ||
  job.state === 'queued' ||
  job.state === 'waiting' ||
  job.state === 'paused';

export function PictureFailures({
  packId,
  job,
  onRetried,
}: {
  packId: string;
  job: DownloadSnapshot;
  /** After "Try these again" was pressed and the download started (or failed to). */
  onRetried?: () => void;
}) {
  const [pending, setPending] = useState(false);
  const failures = job.failures ?? [];
  if (job.failed === 0 || failures.length === 0) return null;
  const more = job.failed - failures.length;
  const bridge = desktop;
  return (
    <details className="picture-failures" data-testid="picture-failures">
      <summary>
        {job.failed === 1
          ? '1 picture could not be kept'
          : `${count(job.failed)} pictures could not be kept`}
      </summary>
      <ul className="picture-failures-list" data-testid="picture-failures-list">
        {failures.map((failure) => (
          <li key={failure.url} data-testid="picture-failure">
            <span className="picture-failure-address">{failure.url}</span>
            <span className="picture-failure-why muted">{failureText(failure)}</span>
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <p className="muted small">
          And {count(more)} more: the activity log lists every one, with its address and answer.
        </p>
      ) : null}
      <div className="row-actions wrap">
        {bridge && !notOver(job) ? (
          <button
            type="button"
            className="button button-small"
            data-testid="picture-failures-retry"
            disabled={pending}
            title="Asks the site once more for each of these pictures, one at a time with the pause set for downloads"
            onClick={() => {
              setPending(true);
              void bridge.tiles
                .photosRetry(
                  packId,
                  failures.map((failure) => failure.url),
                )
                .catch((error: unknown) => {
                  notify(errorText(error), 'error');
                })
                .finally(() => {
                  setPending(false);
                  onRetried?.();
                });
            }}
          >
            Try these again
          </button>
        ) : null}
        <button
          type="button"
          className="link-button"
          onClick={() => {
            openActivityLog();
          }}
        >
          Activity log
        </button>
      </div>
    </details>
  );
}
