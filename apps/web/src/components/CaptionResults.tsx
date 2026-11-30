import { clockText } from '@atlas/core';
import type { ReactNode } from 'react';
import { playFrom, type CaptionResult } from '../state/videoCaptions';
import { UiIcon } from './icons';
import '../styles/videos.css';

/**
 * "Said in videos": the moments of a game's videos whose captions have
 * the words looked for, each with its video's title, the moment and the
 * words said there; pressing one opens its page with the video playing
 * from that moment (`open`). In Guides' search, and fewer in the map's.
 */
export function CaptionResults({
  results,
  open,
  compact = false,
}: {
  results: readonly CaptionResult[];
  /** Opens the page of the result's video (after its player was asked to start at the moment). */
  open: (result: CaptionResult) => void;
  /** Fewer, in the search of the map. */
  compact?: boolean;
}) {
  if (results.length === 0) return null;
  const shown = compact ? results.slice(0, 5) : results;
  return (
    <section className="caption-results" aria-label="Said in videos" data-testid="caption-results">
      <h2 className="touch-group-title">Said in videos</h2>
      <ul className="touch-plain-list guides-entries">
        {shown.map((result) => (
          <li key={`${result.shown.video.id}|${result.start}`} className="guides-result-row">
            <button
              type="button"
              className="guides-entry guides-result caption-result"
              data-testid="caption-result"
              data-start={Math.floor(result.start)}
              onClick={() => {
                playFrom(result);
                open(result);
              }}
            >
              <span className="guides-result-title caption-result-title">
                <UiIcon name="video" size={16} />
                <span>{result.shown.video.title}</span>
                <span className="caption-result-time" data-testid="caption-result-time">
                  {clockText(result.start)}
                </span>
              </span>
              <span className="guides-result-line">
                <Marked text={result.snippet} marks={result.marks} />
              </span>
            </button>
          </li>
        ))}
      </ul>
      {results.length > shown.length ? (
        <p className="guidebooks-lead">
          {results.length - shown.length} more{' '}
          {results.length - shown.length === 1 ? 'moment' : 'moments'} in videos. Search in Guides
          lists them all.
        </p>
      ) : null}
    </section>
  );
}

function Marked({ text, marks }: { text: string; marks: readonly [number, number][] }) {
  const parts: ReactNode[] = [];
  let at = 0;
  marks.forEach(([start, end], i) => {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(<mark key={i}>{text.slice(start, end)}</mark>);
    at = end;
  });
  parts.push(text.slice(at));
  return <>{parts}</>;
}
