import { chapterAt, clockText } from '@atlas/core';
import { useEffect, useId, useRef, useState } from 'react';
import {
  captionKey,
  captionName,
  chooseCaptions,
  loadCaptionChoice,
  shownCaption,
  useCaptionChoice,
} from '../state/captionChoice';
import type { ShownVideo } from '../state/guides';
import { takeSeek, usePlayerTimes, useVideoSeek } from '../state/videoPlayer';
import { UiIcon } from './icons';
import '../styles/videos.css';

/**
 * The player of a page of a video guide: the video, a bar with its
 * chapters marked on it, play and pause, its captions (CC, with a menu of
 * their languages when it has several; see `captionChoice.ts`), its
 * chapters as a list to jump to, and its credit with a way to its own
 * page on the web. A video whose
 * file was not kept, or that this app cannot play, is a tile that opens
 * it on the web instead.
 */

export function VideoPlayer({ shown }: { shown: ShownVideo }) {
  const { video } = shown;
  const playable = shown.url !== null && video.file?.toLowerCase().endsWith('.mp4') === true;
  if (!playable) return <VideoTile shown={shown} />;
  return <Player shown={shown} />;
}

function Player({ shown }: { shown: ShownVideo }) {
  const { video } = shown;
  // This window could not play the file (a computer without the means to play H.264, say).
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(video.duration ?? 0);
  const [playing, setPlaying] = useState(false);
  const request = useVideoSeek((s) => s.request);
  const chapters = video.chapters ?? [];
  const current = chapterAt(chapters, time);
  const captionChoice = useCaptionChoice();
  const captionShown = shownCaption(shown.subtitles, captionChoice);

  useEffect(() => {
    void loadCaptionChoice();
  }, []);

  // The captions chosen are shown, the others not.
  useEffect(() => {
    const tracks = ref.current?.textTracks;
    if (!tracks) return;
    for (let i = 0; i < tracks.length; i++) {
      tracks[i]!.mode = i === captionShown ? 'showing' : 'disabled';
    }
  }, [captionShown, shown.subtitles]);

  // A link to a moment of this video, or a search: start there. The time
  // shown says where it starts at once, before the file says how long it is.
  useEffect(() => {
    const element = ref.current;
    const asked = takeSeek(video.id);
    if (!element || !asked) return;
    setTime(asked.at);
    const go = () => {
      element.currentTime = asked.at;
      setTime(asked.at);
      void element.play().catch(() => undefined);
    };
    if (element.readyState >= 1) go();
    else element.addEventListener('loadedmetadata', go, { once: true });
  }, [request, video.id]);

  const seek = (seconds: number) => {
    const element = ref.current;
    if (!element) return;
    element.currentTime = seconds;
    setTime(seconds);
    usePlayerTimes.setState({ [video.id]: Math.floor(seconds) });
  };
  const toggle = () => {
    const element = ref.current;
    if (!element) return;
    if (element.paused) void element.play().catch(() => undefined);
    else element.pause();
  };
  const length = (duration > 0 ? duration : video.duration) ?? 0;

  return (
    <section
      className="video-player"
      aria-label={`Video: ${video.title}`}
      data-testid="video-player"
    >
      <div className="video-frame">
        <video
          ref={ref}
          src={shown.url ?? undefined}
          poster={shown.posterUrl ?? undefined}
          preload="metadata"
          playsInline
          data-testid="video-element"
          onClick={toggle}
          onPlay={() => {
            setPlaying(true);
          }}
          onPause={() => {
            setPlaying(false);
          }}
          onLoadedMetadata={(event) => {
            const seconds = event.currentTarget.duration;
            if (Number.isFinite(seconds) && seconds > 0) setDuration(seconds);
          }}
          onTimeUpdate={(event) => {
            const now = event.currentTarget.currentTime;
            setTime(now);
            if (Math.floor(now) !== usePlayerTimes.getState()[video.id]) {
              usePlayerTimes.setState({ [video.id]: Math.floor(now) });
            }
          }}
          onError={() => {
            setFailed(true);
          }}
        >
          {shown.subtitles.map((subtitle) => (
            <track
              key={subtitle.url}
              kind="subtitles"
              src={subtitle.url}
              srcLang={subtitle.language}
              label={captionName(subtitle)}
            />
          ))}
        </video>
      </div>
      <div className="video-controls">
        <button
          type="button"
          className="touch-button video-play"
          data-testid="video-play"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={toggle}
        >
          <UiIcon name={playing ? 'pause' : 'play'} size={18} />
        </button>
        <span className="video-time" data-testid="video-time">
          {clockText(time)} / {clockText(length)}
        </span>
        <div className="video-bar">
          <input
            type="range"
            className="video-position"
            aria-label="Position"
            aria-valuetext={`${clockText(time)} of ${clockText(length)}${current >= 0 ? `, ${chapters[current]!.title}` : ''}`}
            data-testid="video-position"
            min={0}
            max={Math.max(1, length)}
            step={1}
            value={Math.min(time, Math.max(1, length))}
            onChange={(event) => {
              seek(Number(event.target.value));
            }}
          />
          {length > 0 ? (
            <span className="video-marks" aria-hidden="true">
              {chapters.slice(1).map((chapter) => (
                <span
                  key={`${chapter.start}-${chapter.title}`}
                  className="video-mark"
                  style={{ left: `${(chapter.start / length) * 100}%` }}
                  title={chapter.title}
                />
              ))}
            </span>
          ) : null}
        </div>
        {shown.subtitles.length > 0 ? <CaptionsButton shown={shown} index={captionShown} /> : null}
        <button
          type="button"
          className="touch-button video-full"
          aria-label="Full screen"
          onClick={() => {
            void ref.current?.requestFullscreen().catch(() => undefined);
          }}
        >
          <UiIcon name="expand" size={18} />
        </button>
      </div>
      {failed ? (
        <p className="video-failed small" role="status" data-testid="video-failed">
          This window cannot play the video’s file. Its chapters are below, and Open on the web
          plays it on its site.
        </p>
      ) : null}
      {current >= 0 ? (
        <p className="video-now muted small" data-testid="video-chapter-now">
          {chapters[current]!.title}
        </p>
      ) : null}
      {chapters.length > 0 ? (
        <nav className="video-chapters" aria-label="Chapters" data-testid="video-chapters">
          <h2 className="video-chapters-title">Chapters</h2>
          <ol>
            {chapters.map((chapter, index) => (
              <li key={`${chapter.start}-${chapter.title}`}>
                <button
                  type="button"
                  className="video-chapter"
                  data-testid="video-chapter"
                  aria-current={index === current ? 'true' : undefined}
                  onClick={() => {
                    seek(chapter.start);
                    void ref.current?.play().catch(() => undefined);
                  }}
                >
                  <span className="video-chapter-time">{clockText(chapter.start)}</span>
                  <span>{chapter.title}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>
      ) : null}
      <VideoCredit shown={shown} />
    </section>
  );
}

/**
 * CC: turns the video's captions on and off; with captions in several
 * languages, a menu to choose them, or none.
 */
function CaptionsButton({ shown, index }: { shown: ShownVideo; index: number }) {
  const tracks = shown.subtitles;
  const [open, setOpen] = useState(false);
  const menu = useId();
  const root = useRef<HTMLSpanElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const several = tracks.length > 1;
  useEffect(() => {
    if (!open) return;
    items.current[index + 1]?.focus();
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('pointerdown', onDown);
    };
    // Focus the captions shown only when the menu opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const label = index >= 0 ? `Captions: ${captionName(tracks[index]!)}` : 'Captions: off';
  const choices = [null, ...tracks];
  return (
    <span
      ref={root}
      className="video-captions"
      onKeyDown={(event) => {
        if (!open) return;
        const at = items.current.findIndex((item) => item === document.activeElement);
        if (event.key === 'Escape') {
          event.stopPropagation();
          setOpen(false);
          root.current?.querySelector<HTMLButtonElement>('button')?.focus();
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          const step = event.key === 'ArrowDown' ? 1 : choices.length - 1;
          items.current[(Math.max(at, 0) + step) % choices.length]?.focus();
        }
      }}
    >
      <button
        type="button"
        className="touch-button video-cc"
        aria-label={label}
        title={label}
        data-testid="video-captions"
        aria-pressed={several ? undefined : index >= 0}
        aria-haspopup={several ? 'menu' : undefined}
        aria-expanded={several ? open : undefined}
        aria-controls={several && open ? menu : undefined}
        data-on={index >= 0 ? 'true' : 'false'}
        onClick={() => {
          if (several) setOpen(!open);
          else chooseCaptions(index < 0, captionKey(tracks[0]!));
        }}
      >
        <UiIcon name="captions" size={18} />
      </button>
      {several && open ? (
        <div
          id={menu}
          className="video-captions-menu"
          role="menu"
          aria-label="Captions"
          data-testid="video-captions-menu"
        >
          {choices.map((track, n) => {
            const checked = track === null ? index < 0 : n - 1 === index;
            return (
              <button
                key={track ? track.url : 'off'}
                ref={(button) => {
                  items.current[n] = button;
                }}
                type="button"
                role="menuitemradio"
                aria-checked={checked}
                className="video-captions-item"
                data-testid="video-captions-choice"
                onClick={() => {
                  if (track) chooseCaptions(true, captionKey(track));
                  else chooseCaptions(false);
                  setOpen(false);
                }}
              >
                <span className="video-captions-check" aria-hidden="true">
                  {checked ? <UiIcon name="check" size={16} /> : null}
                </span>
                {track ? captionName(track) : 'Off'}
              </button>
            );
          })}
        </div>
      ) : null}
    </span>
  );
}

/** Why a video is not played here, in words. */
function notKeptWords(shown: ShownVideo): string {
  switch (shown.video.notKept) {
    case 'tooLarge':
      return 'This video was larger than its site’s file or your settings let a video be, so it was not kept.';
    case 'refused':
      return 'Its site did not let this app keep it.';
    case 'notPlayable':
      return 'Its site has no form of it this app plays.';
    case 'leftOut':
      return 'It was left out of the pack file this game came in.';
    case 'failed':
      return 'It could not be downloaded.';
    default:
      return shown.url ? 'This app cannot play this video.' : 'Its file is not here.';
  }
}

/** A video not played here: its picture and title, and a way to its own page on the web. */
export function VideoTile({ shown }: { shown: ShownVideo }) {
  const { video } = shown;
  return (
    <section className="video-player video-player-tile" data-testid="video-tile">
      <a
        className="guide-video-tile"
        href={video.source.url}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="video-tile-open"
      >
        {shown.posterUrl ? <img src={shown.posterUrl} alt="" loading="lazy" /> : null}
        <span className="guide-video-tile-words">
          <strong>{video.title}</strong>
          <span>Open on the web · {video.source.site}</span>
        </span>
      </a>
      <p className="muted small" data-testid="video-tile-why">
        {notKeptWords(shown)}
        {video.notKeptReason ? ` ${video.notKeptReason}` : ''}
      </p>
      {video.chapters && video.chapters.length > 0 ? (
        <nav className="video-chapters" aria-label="Chapters">
          <h2 className="video-chapters-title">Chapters</h2>
          <ol>
            {video.chapters.map((chapter) => (
              <li key={`${chapter.start}-${chapter.title}`} className="video-chapter">
                <span className="video-chapter-time">{clockText(chapter.start)}</span>
                <span>{chapter.title}</span>
              </li>
            ))}
          </ol>
        </nav>
      ) : null}
      <VideoCredit shown={shown} />
    </section>
  );
}

/** "By Made-up Maker on Clips · Published 1 November 2026 · Open on the web" */
function VideoCredit({ shown }: { shown: ShownVideo }) {
  const { source } = shown.video;
  return (
    <p className="video-credit muted small" data-testid="video-credit">
      {source.credit ? (
        <>
          By{' '}
          {source.creditUrl ? (
            <a href={source.creditUrl} target="_blank" rel="noopener noreferrer">
              {source.credit}
            </a>
          ) : (
            source.credit
          )}{' '}
          on {source.site}
        </>
      ) : (
        <>From {source.site}</>
      )}
      {source.license ? (
        <>
          {' · '}
          {source.license.url ? (
            <a href={source.license.url} target="_blank" rel="noopener noreferrer">
              {source.license.name}
            </a>
          ) : (
            source.license.name
          )}
        </>
      ) : null}
      {source.publishedOn ? ` · Published ${source.publishedOn}` : ''}
      {' · '}
      <a href={source.url} target="_blank" rel="noopener noreferrer" data-testid="video-open-web">
        Open on the web
      </a>
    </p>
  );
}
