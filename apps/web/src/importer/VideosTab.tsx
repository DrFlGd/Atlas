import { useState } from 'react';
import { UiIcon } from '../components/icons';
import { notify } from '../state/actions';
import {
  VIDEO_QUALITIES,
  VIDEO_QUALITY_LABELS,
  useAdding,
  usedAdding,
  type VideoQuality,
} from '../state/addingDefaults';
import { startPageVideos } from '../state/importing';
import {
  keptWords,
  useImportVideoRows,
  useImportVideos,
  videoCounts,
  type ImportVideoRow,
  type ImportVideoState,
} from '../state/importVideos';
import { showImportPane } from '../state/libraryView';
import { queueImportVideos, type WantedVideo } from '../state/pageVideos';
import { Card, Chip, Heading, SplitBar } from './ui';
import type { ImportRow } from './useImports';

/**
 * The Videos tab of an import (Importer only): every video its pages show
 * from video sites, made from the pack alone (see `importVideos.ts`), with
 * how many are kept, and the way to download them, again at another
 * quality too. Whatever it asks runs as the job of the game's videos in
 * Downloads, one video at a time, under each video site's rules file.
 */

const STATE_WORDS: Record<ImportVideoState, string> = {
  kept: 'Kept',
  notKept: 'Not kept',
  notYet: 'Not downloaded yet',
  waiting: 'Waits in Downloads',
  downloading: 'Downloading',
};

const STATE_TONE: Record<ImportVideoState, 'ok' | 'bad' | 'accent' | undefined> = {
  kept: 'ok',
  notKept: 'bad',
  notYet: undefined,
  waiting: 'accent',
  downloading: 'accent',
};

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

export function VideosTab({ row }: { row: ImportRow }) {
  const id = row.pack.id;
  const rows = useImportVideoRows(id);
  const error = useImportVideos((s) => s.byId[id]?.error ?? null);
  const defaultQuality = useAdding((s) => usedAdding(s).videoQuality);
  const [quality, setQuality] = useState<VideoQuality>(defaultQuality);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const counts = rows ? videoCounts(rows) : { kept: 0, notKept: 0, notYet: 0 };
  const toGet = (rows ?? []).filter((one) => one.state === 'notYet' || one.state === 'notKept');
  const picked = (rows ?? []).filter((one) => chosen.has(one.url));
  const label = VIDEO_QUALITY_LABELS[quality];

  const ask = (videos: readonly ImportVideoRow[]) => {
    const wanted: WantedVideo[] = videos
      .filter((one) => one.state !== 'downloading')
      .map((one) => ({
        url: one.url,
        words: one.item?.words ?? one.title,
        ...(one.kept ? { again: true } : {}),
      }));
    if (wanted.length === 0) return;
    setAsking(true);
    startPageVideos();
    void queueImportVideos(id, row.pack.title, row.url ?? wanted[0]!.url, wanted, quality)
      .then(() => {
        notify(
          `${plural(wanted.length, 'video', 'videos')} of ${row.pack.title} at ${label}: in Downloads, one at a time.`,
          'info',
        );
        setChosen(new Set());
      })
      .catch((caught: unknown) => {
        notify(caught instanceof Error ? caught.message : String(caught), 'error');
      })
      .finally(() => {
        setAsking(false);
      });
  };

  if (rows === null) {
    return (
      <div className="import-cards touch-scroll" data-scroll-root>
        <p className="imp-empty muted">Reading the pages of this import…</p>
      </div>
    );
  }
  const all = rows.length;
  const allChosen = all > 0 && picked.length === all;
  return (
    <div className="import-cards touch-scroll" data-scroll-root data-testid="import-videos">
      <Card label="Videos" testId="import-videos-card">
        <Heading
          level={2}
          line={
            all === 0
              ? 'The pages of this import show no videos from video sites.'
              : `${plural(all, 'video', 'videos')} the pages show, from video sites`
          }
          info={
            <>
              <p>
                The videos a wiki’s or guide’s pages show from a video site, listed from the pages
                this import keeps. Nothing is asked of any site to list them.
              </p>
              <p>
                A video kept plays in its page in place of its link. Downloading runs in Downloads,
                one video at a time, under each video site’s rules file, with the captions Settings,
                Adding gives.
              </p>
            </>
          }
        >
          Videos
        </Heading>
        {error ? (
          <p className="library-status-problem" role="alert">
            {error}
          </p>
        ) : null}
        {all > 0 ? (
          <>
            <SplitBar
              label={`${counts.kept} kept, ${counts.notKept} not kept, ${counts.notYet} not downloaded yet`}
              parts={[
                { id: 'read', count: counts.kept },
                { id: 'failed', count: counts.notKept },
                { id: 'unread', count: counts.notYet },
              ]}
            />
            <ul className="imp-legend" data-testid="import-video-counts">
              <li className="imp-legend-read">
                Kept <strong>{counts.kept.toLocaleString('en')}</strong>
              </li>
              <li className="imp-legend-failed">
                Not kept <strong>{counts.notKept.toLocaleString('en')}</strong>
              </li>
              <li className="imp-legend-unread">
                Not downloaded yet <strong>{counts.notYet.toLocaleString('en')}</strong>
              </li>
            </ul>
            <div className="imp-row">
              <label className="import-videos-quality">
                Quality{' '}
                <select
                  className="select"
                  data-testid="import-videos-quality"
                  value={quality}
                  onChange={(event) => {
                    setQuality(event.target.value as VideoQuality);
                  }}
                >
                  {VIDEO_QUALITIES.map((one) => (
                    <option key={one} value={one}>
                      {VIDEO_QUALITY_LABELS[one]}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="button button-small button-primary"
                data-testid="import-videos-download"
                disabled={asking || toGet.length === 0}
                title="Downloads every video not kept yet, at the quality chosen"
                onClick={() => {
                  ask(toGet);
                }}
              >
                <UiIcon name="download" size={14} />
                {toGet.length > 0
                  ? `Download the videos (${toGet.length.toLocaleString('en')})`
                  : 'Download the videos'}
              </button>
              <button
                type="button"
                className="link-button"
                data-testid="import-videos-see-downloads"
                onClick={() => {
                  showImportPane('downloads');
                }}
              >
                See Downloads
              </button>
            </div>
          </>
        ) : null}
      </Card>
      {all > 0 ? (
        <Card label="Each video" testId="import-videos-list">
          <div className="imp-row import-videos-choose">
            <label className="checkbox-row">
              <input
                type="checkbox"
                data-testid="import-videos-choose-all"
                checked={allChosen}
                ref={(box) => {
                  if (box) box.indeterminate = picked.length > 0 && !allChosen;
                }}
                onChange={() => {
                  setChosen(allChosen ? new Set() : new Set(rows.map((one) => one.url)));
                }}
              />
              <span>
                {picked.length > 0
                  ? `${plural(picked.length, 'video', 'videos')} chosen`
                  : 'Choose videos'}
              </span>
            </label>
            <span className="imp-grow" />
            <button
              type="button"
              className="button button-small"
              data-testid="import-videos-again"
              disabled={asking || picked.length === 0}
              title="Downloads the videos chosen at this quality. A video kept stays until the new one is kept."
              onClick={() => {
                ask(picked);
              }}
            >
              <UiIcon name="download" size={14} />
              Download again at {label}
            </button>
          </div>
          <ul className="import-videos-list">
            {rows.map((one) => (
              <VideoRow
                key={one.url}
                video={one}
                chosen={chosen.has(one.url)}
                quality={label}
                busy={asking}
                onChoose={(on) => {
                  const next = new Set(chosen);
                  if (on) next.add(one.url);
                  else next.delete(one.url);
                  setChosen(next);
                }}
                onAsk={() => {
                  ask([one]);
                }}
              />
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

function VideoRow({
  video,
  chosen,
  quality,
  busy,
  onChoose,
  onAsk,
}: {
  video: ImportVideoRow;
  chosen: boolean;
  quality: string;
  busy: boolean;
  onChoose: (on: boolean) => void;
  onAsk: () => void;
}) {
  const { state, kept, item } = video;
  const facts = [
    video.host,
    kept ? keptWords(kept) : null,
    video.pages > 1 ? `on ${video.pages.toLocaleString('en')} pages` : null,
    video.pages === 0 ? 'no page shows it now' : null,
  ].filter(Boolean);
  const action =
    state === 'kept'
      ? `Download again at ${quality}`
      : state === 'notKept'
        ? 'Try again'
        : state === 'notYet'
          ? 'Download'
          : null;
  return (
    <li className="import-video" data-testid="import-video" data-state={state} data-url={video.url}>
      <input
        type="checkbox"
        aria-label={`Choose ${video.title}`}
        data-testid="import-video-choose"
        checked={chosen}
        onChange={(event) => {
          onChoose(event.target.checked);
        }}
      />
      <span className="import-video-text">
        <strong className="import-video-title" title={video.url}>
          {video.title}
        </strong>
        <span className="muted small" data-testid="import-video-facts">
          {facts.join(' · ')}
        </span>
        {state === 'notKept' && item?.reason ? (
          <span className="import-video-why small" data-testid="import-video-why">
            {item.reason}
            {item.said ? (
              <span className="muted" data-testid="import-video-said">
                {' '}
                yt-dlp said: “{item.said}”
              </span>
            ) : null}
          </span>
        ) : null}
        {video.againFailed && item?.reason ? (
          <span className="import-video-why small" data-testid="import-video-why">
            Downloading it again did not work: {item.reason} The video kept before stays.
          </span>
        ) : null}
      </span>
      <Chip tone={STATE_TONE[state]} testId="import-video-state">
        {STATE_WORDS[state]}
      </Chip>
      {action ? (
        <button
          type="button"
          className="button button-small"
          data-testid="import-video-action"
          disabled={busy}
          onClick={onAsk}
        >
          {action}
        </button>
      ) : (
        <span className="import-video-action-space" aria-hidden="true" />
      )}
    </li>
  );
}
