import { useId } from 'react';
import {
  VIDEO_CAPTIONS_LABELS,
  VIDEO_QUALITY_LABELS,
  type VideoCaptions,
  type VideoQuality,
} from '../state/addingDefaults';
import { openLibraryGame } from '../state/libraryView';
import { useAtlas } from '../state/store';
import { lengthWords, sizeWords } from '../state/videoInfo';
import {
  captionLimits,
  captionsFor,
  getVideoTools,
  goVideos,
  qualitiesFor,
  readAddress,
  rowWords,
  setCaptionLanguages,
  setReadWith,
  setVideoCaptions,
  setVideoQuality,
  stopVideos,
  tickAllVideos,
  tickVideo,
  tickedSize,
  useVideoImport,
  type VideoRow,
} from '../state/videoImport';
import { CaptionLanguagesField } from './AddingChoices';
import { VideoToolsList } from './VideoTools';
import '../styles/videos.css';

/**
 * The steps of adding a video guide, on the right of the Library (see
 * `state/videoImport.ts`): the video tools when they are not here yet, the
 * videos found at the address with a tick box and a size each, the quality
 * and the captions of this import and the game the guide is read with,
 * then each video as it downloads, and what was added.
 */
export function VideoFlow() {
  const step = useVideoImport((s) => s.step);
  return (
    <div className="dialog-section video-flow" data-testid="video-flow" data-step={step}>
      {step === 'tools' ? <ToolsStep /> : null}
      {step === 'reading' ? (
        <p className="muted" data-testid="video-reading">
          Reading what the address holds with yt-dlp. Nothing is downloaded yet.
        </p>
      ) : null}
      {step === 'choose' || step === 'going' || step === 'saving' ? <VideosFound /> : null}
      {step === 'done' ? <Done /> : null}
      {step === 'failed' ? <Failed /> : null}
    </div>
  );
}

function ToolsStep() {
  const getting = useVideoImport((s) => s.gettingTools);
  const tools = useVideoImport((s) => s.tools);
  return (
    <div data-testid="video-tools-step">
      <p>
        This app reads videos with yt-dlp, a separate program, and joins their picture and sound
        with FFmpeg. Neither is here yet. Get video tools downloads them from their own releases
        into this app’s folder, checks each against the checksums its makers publish, and keeps them
        there for the next time.
      </p>
      {tools ? <VideoToolsList tools={tools} /> : null}
      <div className="row-actions wrap">
        <button
          type="button"
          className="button button-primary"
          data-testid="video-get-tools"
          disabled={getting}
          onClick={() => {
            void getVideoTools().then((ready) => {
              if (ready) void readAddress();
            });
          }}
        >
          {getting ? 'Getting video tools…' : 'Get video tools'}
        </button>
      </div>
    </div>
  );
}

function VideosFound() {
  const step = useVideoImport((s) => s.step);
  const site = useVideoImport((s) => s.site);
  const kind = useVideoImport((s) => s.kind);
  const title = useVideoImport((s) => s.title);
  const rows = useVideoImport((s) => s.rows);
  const quality = useVideoImport((s) => s.quality);
  const adding = useVideoImport((s) => s.adding);
  const readWith = useVideoImport((s) => s.readWith);
  const stopRequested = useVideoImport((s) => s.stopRequested);
  const shown = useAtlas((s) => s.game);
  const qualityId = useId();
  const choosing = step === 'choose';
  const ticked = rows.filter((row) => row.ticked);
  const size = tickedSize(rows);
  const shownMap =
    shown && shown.pack.data.maps.length > 0
      ? { id: shown.pack.manifest.gameId, title: shown.pack.manifest.title }
      : null;
  return (
    <div data-testid="videos-found" data-kind={kind ?? undefined}>
      <h3 className="video-flow-title">{title}</h3>
      <p data-testid="videos-summary">
        {kind === 'list'
          ? `A list of ${rows.length === 1 ? 'one video' : `${rows.length} videos`} on ${site?.site ?? 'the site'}. Each video you tick is one page of the guide, in this order.`
          : `A video on ${site?.site ?? 'the site'}. It is one page, and its chapters are its contents.`}
        {adding ? ' It is in the Library already: what you tick is added to its guide.' : ''}
      </p>
      {site?.own && site.replaces ? (
        <p className="download-note" data-testid="videos-own-file">
          Your site rules file for {site.site} is used in place of the shipped file of{' '}
          {site.replaces}.
        </p>
      ) : null}
      <div className="video-choices">
        <div className="settings-grid">
          <label htmlFor={qualityId}>Quality for this import</label>
          <select
            id={qualityId}
            className="select"
            data-testid="videos-quality"
            value={quality}
            disabled={!choosing}
            onChange={(event) => {
              setVideoQuality(event.target.value as VideoQuality);
            }}
          >
            {qualitiesFor(site).map((one) => (
              <option key={one} value={one}>
                {VIDEO_QUALITY_LABELS[one]}
              </option>
            ))}
          </select>
        </div>
        <CaptionsChoice choosing={choosing} />
        <p className="muted small" data-testid="videos-total">
          {ticked.length === 0
            ? 'Nothing is ticked.'
            : `${ticked.length === 1 ? 'One video' : `${ticked.length} videos`}, about ${sizeWords(size.bytes)}${size.unknown > 0 ? ` and ${size.unknown === 1 ? 'one' : size.unknown} of a size the site does not say` : ''}.`}
          {site?.limits.quality !== undefined
            ? ` The site’s file keeps at most ${site.limits.quality}p.`
            : ''}
        </p>
        {shownMap ? (
          <label className="checkbox-row">
            <input
              type="checkbox"
              data-testid="videos-read-with"
              checked={readWith === shownMap.id}
              disabled={!choosing}
              onChange={(event) => {
                setReadWith(event.target.checked ? shownMap.id : null);
              }}
            />
            <span>Read the guide with {shownMap.title}</span>
          </label>
        ) : null}
      </div>
      <ul className="add-map-pick-list video-rows" data-testid="videos-list">
        {rows.map((row, index) => (
          <VideoRowItem key={`${row.id}-${index}`} row={row} index={index} choosing={choosing} />
        ))}
      </ul>
      <Going />
      <p className="muted small">
        Videos are kept on this computer for your own use. A pack file you share leaves them out
        unless you tick Include videos when you make it.
      </p>
      <div className="row-actions wrap">
        {choosing ? (
          <>
            <button
              type="button"
              className="button button-primary"
              data-testid="videos-go"
              disabled={ticked.length === 0}
              onClick={() => void goVideos()}
            >
              {ticked.length === 1 && rows.length === 1
                ? 'Download the video'
                : `Download the ticked (${ticked.length})`}
            </button>
            {rows.length > 1 ? (
              <button
                type="button"
                className="button"
                data-testid="videos-tick-all"
                onClick={() => {
                  tickAllVideos(ticked.length < rows.length);
                }}
              >
                {ticked.length < rows.length ? 'Tick all' : 'Untick all'}
              </button>
            ) : null}
          </>
        ) : (
          <button
            type="button"
            className="button"
            data-testid="videos-stop"
            disabled={stopRequested || step === 'saving'}
            onClick={stopVideos}
          >
            {stopRequested ? 'Stopping…' : 'Stop'}
          </button>
        )}
      </div>
    </div>
  );
}

/** The captions kept in this import, and their languages: never more than the site's file allows. */
function CaptionsChoice({ choosing }: { choosing: boolean }) {
  const site = useVideoImport((s) => s.site);
  const captions = useVideoImport((s) => s.captions);
  const languages = useVideoImport((s) => s.captionLanguages);
  const captionsId = useId();
  const offered = captionsFor(site);
  const allowed = site?.limits.subtitles ?? [];
  const asked = site ? (captionLimits(site, captions, languages).subtitles ?? []) : [];
  const note =
    allowed.length === 0
      ? 'The site’s file keeps no captions.'
      : captions !== 'none' && asked.length === 0
        ? `The site’s file keeps captions in ${allowed.join(', ')} only, so none of these languages is kept.`
        : `The site’s file keeps captions in ${allowed.join(', ')}${site?.limits.autoSubtitles === true ? ', its automatic ones too' : ', the maker’s own only'}.`;
  return (
    <div className="video-captions-choice" data-testid="videos-captions-choice">
      <div className="settings-grid">
        <label htmlFor={captionsId}>Captions</label>
        <select
          id={captionsId}
          className="select"
          data-testid="videos-captions"
          value={captions}
          disabled={!choosing || offered.length < 2}
          onChange={(event) => {
            setVideoCaptions(event.target.value as VideoCaptions);
          }}
        >
          {offered.map((one) => (
            <option key={one} value={one}>
              {VIDEO_CAPTIONS_LABELS[one]}
            </option>
          ))}
        </select>
        {captions !== 'none' ? (
          <CaptionLanguagesField
            label="Languages"
            value={languages}
            testId="videos-caption-languages"
            disabled={!choosing}
            onChange={setCaptionLanguages}
          />
        ) : null}
      </div>
      <p className="muted small" data-testid="videos-captions-note">
        {note}
      </p>
    </div>
  );
}

function VideoRowItem({
  row,
  index,
  choosing,
}: {
  row: VideoRow;
  index: number;
  choosing: boolean;
}) {
  const id = useId();
  const facts = [
    lengthWords(row.duration ?? row.info?.duration ?? null),
    row.bytes !== null ? `about ${sizeWords(row.bytes)}` : 'size not known',
  ].filter(Boolean);
  return (
    <li
      className="video-row"
      data-testid="videos-row"
      data-state={row.state}
      data-ticked={row.ticked ? 'true' : 'false'}
    >
      <label htmlFor={id} className="checkbox-row">
        <input
          id={id}
          type="checkbox"
          checked={row.ticked}
          disabled={!choosing}
          onChange={(event) => {
            tickVideo(index, event.target.checked);
          }}
        />
        <span className="video-row-title">{row.title}</span>
      </label>
      <span className="muted small">{facts.join(' · ')}</span>
      {!choosing && row.ticked ? (
        <span
          className={`small video-row-state${row.state === 'notKept' ? ' library-status-problem' : ''}`}
          data-testid="videos-row-state"
        >
          {rowWords(row)}
        </span>
      ) : null}
    </li>
  );
}

function Going() {
  const step = useVideoImport((s) => s.step);
  const progress = useVideoImport((s) => s.progress);
  const current = useVideoImport((s) => s.current);
  const pausing = useVideoImport((s) => s.pausing);
  const rows = useVideoImport((s) => s.rows);
  const message = useVideoImport((s) => s.message);
  if (step !== 'going' && step !== 'saving') return null;
  const ticked = rows.filter((row) => row.ticked);
  const at = current === null ? -1 : ticked.indexOf(rows[current]!);
  const share = progress && progress.total > 0 ? progress.done / progress.total : 0;
  return (
    <div className="video-going" data-testid="videos-going" aria-live="polite">
      {step === 'saving' ? (
        <p>Saving the guide…</p>
      ) : pausing !== null ? (
        <p>The next video in {pausing} s: the site’s file asks for a pause between videos.</p>
      ) : current !== null ? (
        <>
          <p>
            Downloading {at + 1} of {ticked.length}: {rows[current]!.title}
            {progress && progress.total > 0
              ? ` — ${Math.round(share * 100)}%${progress.speed > 0 ? `, ${sizeWords(progress.speed)} a second` : ''}${progress.eta > 0 ? `, ${lengthWords(progress.eta)} left` : ''}`
              : progress?.stage
                ? ` — ${progress.stage}`
                : ''}
          </p>
          <span className="meter meter-small" aria-hidden="true">
            <span className="meter-fill" style={{ width: `${share * 100}%` }} />
          </span>
        </>
      ) : null}
      {message ? (
        <p className="download-error" role="alert">
          {message}
        </p>
      ) : null}
    </div>
  );
}

function Done() {
  const title = useVideoImport((s) => s.title);
  const summary = useVideoImport((s) => s.summary);
  const packId = useVideoImport((s) => s.packId);
  const rows = useVideoImport((s) => s.rows);
  const message = useVideoImport((s) => s.message);
  const said = useVideoImport((s) => s.said);
  const left = rows.filter((row) => row.ticked && row.state === 'notKept');
  return (
    <div data-testid="videos-done">
      <p>
        Added the video guide “{title}”: {summary}.
      </p>
      {message ? (
        <p className="download-error" role="alert" data-testid="videos-stopped">
          {message}
        </p>
      ) : null}
      {said ? <Said said={said} /> : null}
      {left.length > 0 ? (
        <>
          <p>Not kept; each is a tile on its page that opens it on the web:</p>
          <ul className="sites-problems" data-testid="videos-not-kept">
            {left.map((row) => (
              <li key={row.id}>
                {row.title}: {row.problem?.reason ?? 'not kept'}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <div className="row-actions">
        <button
          type="button"
          className="button"
          data-testid="videos-open"
          onClick={() => {
            openLibraryGame(packId);
          }}
        >
          Show it in the Library
        </button>
      </div>
    </div>
  );
}

function Failed() {
  const message = useVideoImport((s) => s.message);
  const said = useVideoImport((s) => s.said);
  return (
    <div data-testid="videos-failed">
      <p className="download-error" role="alert" data-testid="videos-failed-message">
        {message}
      </p>
      {said ? <Said said={said} /> : null}
      <p className="muted small">Change the address in the box on the left and press Add again.</p>
    </div>
  );
}

/** What the site said, in its own words, as yt-dlp passed them on. */
function Said({ said }: { said: string }) {
  return (
    <p className="muted small" data-testid="videos-said">
      The site said: <q>{said}</q>
    </p>
  );
}
