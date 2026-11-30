import {
  chapterNames,
  clockText,
  momentTitle,
  momentWords,
  parseClock,
  type VideoMoment,
} from '@atlas/core';
import { useId, useState } from 'react';
import { playerTimeOf } from '../../state/videoPlayer';
import type { LinkMark } from '../../markdownEdit/inline';
import { guidesOf } from '../../state/guides';
import type { LoadedGame } from '../../state/store';
import { Modal } from './PageDialogs';

/**
 * "Link to a moment of a video" in the page editor: a video of the game or
 * of a video guide read with it, then where it plays from: its start, a
 * chapter, a time, or the moment its player shows now. The link is written
 * as `[words](<video id> "@12:34")` or `[words](<video id> "#chapter")`
 * (see `videos.ts` in `@atlas/core`).
 */
export function VideoLinkDialog({
  game,
  onClose,
  onLink,
}: {
  game: LoadedGame;
  onClose: () => void;
  onLink: (link: LinkMark, text: string) => void;
}) {
  const videos = [...guidesOf(game).videos.values()];
  const videoId = useId();
  const fromId = useId();
  const chapterId = useId();
  const timeId = useId();
  const [chosen, setChosen] = useState(videos[0]?.video.id ?? '');
  const [from, setFrom] = useState<'start' | 'chapter' | 'time'>('start');
  const [chapter, setChapter] = useState(0);
  const [time, setTime] = useState('');
  const [error, setError] = useState<string | null>(null);
  const shown = videos.find((v) => v.video.id === chosen) ?? videos[0];
  const chapters = shown?.video.chapters ?? [];
  const now = shown ? playerTimeOf(shown.video.id) : null;
  if (!shown) {
    return (
      <Modal title="Link to a moment of a video" onClose={onClose} testId="video-link-dialog">
        <p>
          This game has no videos, and no video guide is read with it. Add a video guide in the
          Importer, then read it with this game in Guides.
        </p>
        <footer className="own-dialog-foot">
          <span className="own-space" />
          <button type="button" className="own-pill-button" onClick={onClose}>
            Close
          </button>
        </footer>
      </Modal>
    );
  }
  return (
    <Modal title="Link to a moment of a video" onClose={onClose} testId="video-link-dialog">
      <form
        className="pe-form"
        onSubmit={(event) => {
          event.preventDefault();
          let moment: VideoMoment | null = null;
          if (from === 'chapter' && chapters[chapter]) {
            moment = { chapter: chapterNames(chapters)[chapter]! };
          } else if (from === 'time') {
            const at = parseClock(time);
            if (at === null) {
              setError('Write the time as minutes and seconds, such as 12:34, or as 1:02:03.');
              return;
            }
            moment = { at };
          }
          onClose();
          const words = moment
            ? from === 'chapter'
              ? chapters[chapter]!.title
              : `${shown.video.title} at ${clockText(startOfMoment(moment))}`
            : shown.video.title;
          onLink(
            { href: shown.video.id, ...(moment ? { title: momentTitle(moment) } : {}) },
            words,
          );
        }}
      >
        <label htmlFor={videoId}>Video</label>
        <select
          id={videoId}
          className="own-input"
          data-testid="video-link-video"
          value={shown.video.id}
          onChange={(event) => {
            setChosen(event.target.value);
            setChapter(0);
            if (from === 'chapter') setFrom('start');
          }}
        >
          {videos.map((v) => (
            <option key={v.video.id} value={v.video.id}>
              {v.video.title}
            </option>
          ))}
        </select>
        <label htmlFor={fromId}>It plays from</label>
        <select
          id={fromId}
          className="own-input"
          data-testid="video-link-from"
          value={from}
          onChange={(event) => {
            setFrom(event.target.value as typeof from);
            setError(null);
          }}
        >
          <option value="start">Its start</option>
          {chapters.length > 0 ? <option value="chapter">A chapter</option> : null}
          <option value="time">A time</option>
        </select>
        {from === 'chapter' ? (
          <>
            <label htmlFor={chapterId}>Chapter</label>
            <select
              id={chapterId}
              className="own-input"
              data-testid="video-link-chapter"
              value={chapter}
              onChange={(event) => {
                setChapter(Number(event.target.value));
              }}
            >
              {chapters.map((c, i) => (
                <option key={`${c.start}-${c.title}`} value={i}>
                  {clockText(c.start)} {c.title}
                </option>
              ))}
            </select>
          </>
        ) : null}
        {from === 'time' ? (
          <>
            <label htmlFor={timeId}>Time, such as 12:34</label>
            <input
              id={timeId}
              className="own-input"
              inputMode="numeric"
              autoComplete="off"
              data-testid="video-link-time"
              value={time}
              onChange={(event) => {
                setTime(event.target.value);
                setError(null);
              }}
            />
            {now !== null ? (
              <button
                type="button"
                className="own-pill-button"
                data-testid="video-link-now"
                onClick={() => {
                  setTime(clockText(now));
                }}
              >
                The moment its player shows now ({momentWords(shown.video, { at: now })})
              </button>
            ) : null}
          </>
        ) : null}
        {error ? (
          <p className="pe-error" role="alert">
            {error}
          </p>
        ) : null}
        <footer className="own-dialog-foot">
          <span className="own-space" />
          <button type="button" className="own-pill-button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="own-pill-button own-pill-primary"
            data-testid="video-link-save"
          >
            Link
          </button>
        </footer>
      </form>
    </Modal>
  );
}

const startOfMoment = (moment: VideoMoment) => ('at' in moment ? moment.at : 0);
