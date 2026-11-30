import {
  chapterNames,
  clockText,
  momentWords,
  parseClock,
  startOf,
  type VideoMoment,
} from '@atlas/core';
import type { GuideEntry } from '@atlas/schema';
import { useId, useState } from 'react';
import { UiIcon } from '../components/icons';
import { notify } from '../state/actions';
import { canChangeGuideLinks, useGuideLinks } from '../state/guideLinks';
import { guidesOf, type ShownVideo } from '../state/guides';
import type { LoadedGame } from '../state/store';
import { momentsAt, type Moment } from '../state/videoMoments';
import { playerTimeOf, seekVideo } from '../state/videoPlayer';
import { linkMomentAt, unlinkPageAt } from '../state/wikiSearch';
import { openPlace } from './reader';
import { showSection } from './state';
import '../styles/videos.css';

/**
 * "Watch at 12:34 — The bridge" on a location's card: the moments of the
 * videos of video guides read with the game that are linked to the
 * location (`location` targets with `at` or `chapter`, version 3 of the
 * guide links file), each opening its page with the video playing from
 * there; and "Add a moment of a video…", which links one: a video, then a
 * chapter of it or a time, or the moment its player shows now.
 */

/** Opens a video's page with its player at a moment. */
function watch(moment: Moment): void {
  seekVideo(moment.shown.video.id, startOf(moment.shown.video, moment.moment));
  openPlace({ kind: 'page', guideId: moment.guide.id });
  showSection('guides');
}

/** The videos a moment can be added from: those of a page of a video guide read with the game. */
function videosToLink(game: LoadedGame): { guide: GuideEntry; shown: ShownVideo }[] {
  const { contents, videos } = guidesOf(game);
  return [...videos.values()].flatMap((shown) => {
    const guide = shown.guideId ? contents.guide(shown.guideId) : undefined;
    return guide && contents.isPage(guide.id) ? [{ guide, shown }] : [];
  });
}

export function VideoMoments({ game, locationId }: { game: LoadedGame; locationId: string }) {
  // The links and the games read with this one change what is linked here.
  useGuideLinks((s) => s.links.choices);
  useGuideLinks((s) => s.others);
  const canChange = useGuideLinks((s) => canChangeGuideLinks(s));
  const [adding, setAdding] = useState(false);
  const moments = momentsAt(game, locationId);
  const offered = videosToLink(game);
  if (moments.length === 0 && (offered.length === 0 || !canChange)) return null;
  return (
    <section className="place-wiki place-moments" aria-label="Videos" data-testid="video-moments">
      {moments.length > 0 ? (
        <>
          <h3 className="place-wiki-heading">In the videos</h3>
          <ul className="touch-plain-list place-lists">
            {moments.map((moment) => (
              <li
                key={`${moment.guide.id} ${JSON.stringify(moment.target)}`}
                className="place-moment"
              >
                <button
                  type="button"
                  className="place-list-row"
                  data-testid="video-moment"
                  onClick={() => {
                    watch(moment);
                  }}
                >
                  <UiIcon name="video" size={20} />
                  <span className="place-list-row-text">
                    <span>
                      Watch {moment.moment ? 'at' : 'from'}{' '}
                      {moment.moment ? momentWords(moment.shown.video, moment.moment) : 'the start'}
                    </span>
                    <span className="muted small-text">{moment.shown.video.title}</span>
                  </span>
                </button>
                {canChange && moment.target.to === 'location' ? (
                  <button
                    type="button"
                    className="touch-text-button"
                    data-testid="video-moment-remove"
                    aria-label={`Take the moment of ${moment.shown.video.title} off this location`}
                    onClick={() => {
                      unlinkPageAt(moment.guide, {
                        target: moment.target,
                        what: 'location',
                        label: 'this location',
                        locations: [locationId],
                      });
                    }}
                  >
                    <UiIcon name="close" size={16} />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {canChange && offered.length > 0 ? (
        adding ? (
          <MomentForm
            offered={offered}
            locationId={locationId}
            onClose={() => {
              setAdding(false);
            }}
          />
        ) : (
          <div className="place-wiki-find">
            <button
              type="button"
              className="touch-text-button"
              data-testid="add-video-moment"
              onClick={() => {
                setAdding(true);
              }}
            >
              <UiIcon name="plus" size={18} />
              Add a moment of a video…
            </button>
          </div>
        )
      ) : null}
    </section>
  );
}

/** Choosing a video and a moment of it: a chapter, a time, or the moment its player shows now. */
function MomentForm({
  offered,
  locationId,
  onClose,
}: {
  offered: { guide: GuideEntry; shown: ShownVideo }[];
  locationId: string;
  onClose: () => void;
}) {
  const videoId = useId();
  const chapterId = useId();
  const timeId = useId();
  const [chosen, setChosen] = useState(offered[0]!.shown.video.id);
  const [chapter, setChapter] = useState('');
  const [time, setTime] = useState('');
  const [wrong, setWrong] = useState(false);
  const one = offered.find((o) => o.shown.video.id === chosen) ?? offered[0]!;
  const chapters = one.shown.video.chapters ?? [];
  const names = chapterNames(chapters);
  const now = playerTimeOf(one.shown.video.id);
  const save = () => {
    let moment: VideoMoment | null = null;
    if (chapter !== '') moment = { chapter };
    else if (time.trim() !== '') {
      const at = parseClock(time);
      if (at === null) {
        setWrong(true);
        return;
      }
      moment = { at };
    }
    const problem = linkMomentAt(one.guide.id, locationId, moment);
    if (problem) {
      notify(problem, 'error');
      return;
    }
    notify(
      `Linked ${one.shown.video.title} to this location${moment ? ` at ${momentWords(one.shown.video, moment)}` : ''}.`,
    );
    onClose();
  };
  return (
    <form
      className="moment-form"
      data-testid="video-moment-form"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <h3 className="place-wiki-heading">Add a moment of a video</h3>
      <label htmlFor={videoId}>Video</label>
      <select
        id={videoId}
        className="own-input"
        data-testid="video-moment-video"
        value={chosen}
        onChange={(event) => {
          setChosen(event.target.value);
          setChapter('');
          setTime('');
        }}
      >
        {offered.map((o) => (
          <option key={o.shown.video.id} value={o.shown.video.id}>
            {o.shown.video.title}
          </option>
        ))}
      </select>
      {chapters.length > 0 ? (
        <>
          <label htmlFor={chapterId}>Chapter</label>
          <select
            id={chapterId}
            className="own-input"
            data-testid="video-moment-chapter"
            value={chapter}
            onChange={(event) => {
              setChapter(event.target.value);
              if (event.target.value !== '') setTime('');
            }}
          >
            <option value="">A time instead</option>
            {chapters.map((c, i) => (
              <option key={`${c.start}-${c.title}`} value={names[i]}>
                {clockText(c.start)} {c.title}
              </option>
            ))}
          </select>
        </>
      ) : null}
      {chapter === '' ? (
        <>
          <label htmlFor={timeId}>Time, such as 12:34 (empty: from the start)</label>
          <input
            id={timeId}
            className="touch-text-input"
            inputMode="numeric"
            autoComplete="off"
            data-testid="video-moment-time"
            value={time}
            onChange={(event) => {
              setTime(event.target.value);
              setWrong(false);
            }}
          />
          {wrong ? (
            <p className="small" role="alert">
              Write the time as minutes and seconds, such as 12:34, or as 1:02:03.
            </p>
          ) : null}
          {now !== null ? (
            <button
              type="button"
              className="touch-text-button"
              data-testid="video-moment-now"
              onClick={() => {
                setTime(clockText(now));
              }}
            >
              The moment its player shows now ({clockText(now)})
            </button>
          ) : null}
        </>
      ) : null}
      <div className="row-actions">
        <button type="submit" className="touch-button" data-testid="video-moment-save">
          Link the moment
        </button>
        <button type="button" className="touch-text-button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
