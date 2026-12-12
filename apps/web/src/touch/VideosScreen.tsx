import { clockText } from '@atlas/core';
import { useEffect, useId, useRef } from 'react';
import { goToLocation } from '../state/actions';
import { useGuideLinks } from '../state/guideLinks';
import { useOwnPages } from '../state/ownPages';
import { useAtlas, type LoadedGame } from '../state/store';
import {
  browserFor,
  filterVideos,
  setVideoBrowser,
  sitesOf,
  useVideoBrowser,
  videosOf,
  type BrowsedVideo,
  type VideoGroup,
} from '../state/videoBrowser';
import { seekVideo } from '../state/videoPlayer';
import { UiIcon } from '../components/icons';
import { VideoPlayer } from '../components/VideoPlayer';
import { GameChip } from './GameSwitcher';
import { openPlace } from './reader';
import { showSection } from './state';
import '../styles/videos.css';

/**
 * The Videos section: every video of the game shown and of the sources of
 * its title, as stills in a grid (see `videoBrowser.ts`), in two groups
 * never mixed: "Video guides", added by their own link, and "From the
 * pages", the videos the pages of its wikis and guides show. Newest first,
 * with a search and a choice of site. Pressing a video plays it in the
 * player pages use (chapters, captions), with the pages that show it and
 * the locations they are linked to, each a way there; a video that was
 * not downloaded opens on the web instead.
 */

const GROUPS: { id: VideoGroup; label: string; empty: string }[] = [
  {
    id: 'guides',
    label: 'Video guides',
    empty: 'No video guide is read with this game. A video guide is added by its own link.',
  },
  {
    id: 'pages',
    label: 'From the pages',
    empty: 'The pages of this game’s wikis and guides show no videos.',
  },
];

export function VideosScreen() {
  const game = useAtlas((s) => s.game);
  if (!game) return null;
  return <Videos game={game} />;
}

function Videos({ game }: { game: LoadedGame }) {
  // The sources read with the game, the person's own pages and their links change what is listed.
  useGuideLinks((s) => s.others);
  useGuideLinks((s) => s.links.choices);
  useOwnPages((s) => s.own);
  const gameId = game.entry.id;
  const state = browserFor(gameId, useVideoBrowser());
  const videos = videosOf(game);
  const group: VideoGroup =
    state.group ?? (videos.guides.length === 0 && videos.pages.length > 0 ? 'pages' : 'guides');
  const list = videos[group];
  const open = state.open
    ? ([...videos.guides, ...videos.pages].find((video) => video.key === state.open) ?? null)
    : null;
  const sites = sitesOf(list);
  const site = state.site !== null && sites.includes(state.site) ? state.site : null;
  const shown = filterVideos(list, state.query, site);
  const tabs = useId();

  return (
    <div className="touch-page videos-screen" data-testid="videos-screen">
      <header className="touch-page-head videos-head">
        <GameChip />
        <h1 className="touch-page-title">Videos</h1>
      </header>
      {open ? (
        <OpenVideo
          video={open}
          onClose={() => {
            setVideoBrowser(gameId, { open: null });
          }}
        />
      ) : (
        <>
          <div className="videos-tabs" role="tablist" aria-label="Videos">
            {GROUPS.map((one) => (
              <button
                key={one.id}
                type="button"
                role="tab"
                id={`${tabs}-${one.id}`}
                aria-selected={one.id === group}
                aria-controls={`${tabs}-panel`}
                className="videos-tab"
                data-testid={`videos-tab-${one.id}`}
                onClick={() => {
                  setVideoBrowser(gameId, { group: one.id, site: null });
                }}
              >
                {one.label}
                <span className="videos-tab-count">{videos[one.id].length}</span>
              </button>
            ))}
          </div>
          <div
            className="touch-scroll videos-body"
            id={`${tabs}-panel`}
            role="tabpanel"
            aria-labelledby={`${tabs}-${group}`}
            data-scroll-root
          >
            {list.length > 0 ? (
              <div className="videos-tools">
                <label className="videos-search">
                  <UiIcon name="search" size={18} />
                  <span className="visually-hidden">Search videos</span>
                  <input
                    type="search"
                    value={state.query}
                    placeholder="Search videos"
                    data-testid="videos-search"
                    onChange={(event) => {
                      setVideoBrowser(gameId, { query: event.target.value });
                    }}
                  />
                </label>
                {sites.length > 1 ? (
                  <label className="videos-site">
                    <span className="visually-hidden">Site</span>
                    <select
                      value={site ?? ''}
                      data-testid="videos-site"
                      onChange={(event) => {
                        setVideoBrowser(gameId, { site: event.target.value || null });
                      }}
                    >
                      <option value="">All sites</option>
                      {sites.map((one) => (
                        <option key={one} value={one}>
                          {one}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
            ) : null}
            {list.length === 0 ? (
              <p className="touch-empty" data-testid="videos-empty">
                {GROUPS.find((one) => one.id === group)!.empty}
              </p>
            ) : shown.length === 0 ? (
              <p className="touch-empty" data-testid="videos-empty">
                No videos match.
              </p>
            ) : (
              <ul className="touch-plain-list videos-grid" data-testid="videos-grid">
                {shown.map((video) => (
                  <li key={video.key}>
                    <VideoCard
                      video={video}
                      onOpen={() => {
                        setVideoBrowser(gameId, { open: video.key });
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** "12:34" for a video's length, or nothing. */
const lengthOf = (video: BrowsedVideo) =>
  video.duration !== null ? clockText(video.duration) : null;

/** One video of the grid: its still, length, title, site and maker. */
function VideoCard({ video, onOpen }: { video: BrowsedVideo; onOpen: () => void }) {
  const length = lengthOf(video);
  const notHere = video.shown?.url ? 'Cannot be played here' : 'Not downloaded';
  const inside = (
    <>
      <span className="videos-still">
        {video.posterUrl ? (
          <img src={video.posterUrl} alt="" loading="lazy" />
        ) : (
          <UiIcon name="video" size={36} />
        )}
        {length ? <span className="videos-length">{length}</span> : null}
        {video.playable ? null : (
          <span className="videos-not-here" data-testid="videos-not-downloaded">
            {notHere}
          </span>
        )}
      </span>
      <span className="videos-card-title">{video.title}</span>
      <span className="videos-card-line muted">
        {video.site}
        {video.maker ? ` · ${video.maker}` : ''}
      </span>
    </>
  );
  // Not here: its own page on the web (the desktop app sends it to the browser).
  if (!video.playable) {
    return (
      <a
        className="videos-card"
        href={video.url}
        target="_blank"
        rel="noopener noreferrer"
        title={`${notHere}. Opens on the web.`}
        data-testid="videos-card"
        data-video={video.key}
      >
        {inside}
      </a>
    );
  }
  return (
    <button
      type="button"
      className="videos-card"
      data-testid="videos-card"
      data-video={video.key}
      onClick={onOpen}
    >
      {inside}
    </button>
  );
}

/** A video open: its player, the pages that show it and the locations they are linked to. */
function OpenVideo({ video, onClose }: { video: BrowsedVideo; onClose: () => void }) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    back.current?.focus({ preventScroll: true });
  }, [video.key]);
  return (
    <div
      className="touch-scroll videos-open"
      data-testid="videos-open"
      data-scroll-root
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="videos-open-inner">
        <button
          ref={back}
          type="button"
          className="touch-text-button videos-back"
          data-testid="videos-back"
          onClick={onClose}
        >
          <UiIcon name="back" size={18} />
          All videos
        </button>
        <h2 className="videos-open-title">{video.title}</h2>
        {video.shown ? <VideoPlayer shown={video.shown} /> : null}
        {video.pages.length > 0 ? (
          <section className="videos-where" aria-label="Pages that show it">
            <h3 className="place-wiki-heading">
              {video.pages.length === 1 ? 'Shown on this page' : 'Shown on these pages'}
            </h3>
            <ul className="touch-plain-list place-lists" data-testid="videos-pages">
              {video.pages.map((page) => (
                <li key={page.id}>
                  <button
                    type="button"
                    className="place-list-row"
                    data-testid="videos-page"
                    onClick={() => {
                      openPlace({ kind: 'page', guideId: page.id });
                      showSection('guides');
                    }}
                  >
                    <UiIcon name="book" size={20} />
                    <span className="place-list-row-text">{page.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {video.places.length > 0 ? (
          <section className="videos-where" aria-label="Locations">
            <h3 className="place-wiki-heading">Locations</h3>
            <ul className="touch-plain-list place-lists" data-testid="videos-places">
              {video.places.map((place) => (
                <li key={`${place.locationId} ${place.momentWords ?? ''}`} className="place-moment">
                  <button
                    type="button"
                    className="place-list-row"
                    data-testid="videos-place"
                    onClick={() => {
                      goToLocation(place.locationId);
                      showSection('map');
                    }}
                  >
                    <UiIcon name="pin" size={20} />
                    <span className="place-list-row-text">
                      <span>{place.name}</span>
                      {place.momentWords ? (
                        <span className="muted small-text">Seen at {place.momentWords}</span>
                      ) : null}
                    </span>
                  </button>
                  {place.moment && video.playable ? (
                    <button
                      type="button"
                      className="touch-text-button"
                      data-testid="videos-place-play"
                      aria-label={`Play from ${clockText(place.at)}`}
                      title={`Play from ${clockText(place.at)}`}
                      onClick={() => {
                        seekVideo(video.key, place.at);
                      }}
                    >
                      <UiIcon name="play" size={16} />
                      {clockText(place.at)}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
