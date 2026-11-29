import { useMemo } from 'react';
import {
  askSite,
  foundGames,
  leaveFind,
  notAsked,
  tickFound,
  toggleFound,
  useFind,
  type FindSite,
  type FoundGame,
  type FoundSource,
} from '../state/findSources';
import {
  addFound,
  closeFound,
  stopFound,
  useFoundAdding,
  type QueuedSource,
} from '../state/foundAdding';
import { useImport } from '../state/importing';
import { openLibraryGame } from '../state/libraryView';
import { useAtlas } from '../state/store';
import { HOLDS_WORDS, keptText, listNote, searchNote } from './findText';
import { UiIcon } from './icons';

/**
 * What was found for a game's name (`state/findSources.ts`): the maps,
 * wikis and guides this app knows of, grouped by game, each with a tick
 * box; "Add the ticked"; and below them the sites not asked yet, each with
 * its button. Nothing here reads a page until a button is pressed.
 */
export function FindResults() {
  const name = useFind((s) => s.name);
  const sites = useFind((s) => s.sites);
  const kept = useFind((s) => s.kept);
  const searched = useFind((s) => s.searched);
  const guessed = useFind((s) => s.guessed);
  const packIds = useFind((s) => s.packIds);
  const ticked = useFind((s) => s.ticked);
  const going = useFoundAdding((s) => s.going);
  const library = useAtlas((s) => s.library);
  const checkedAt = useFind((s) => s.checkedAt);
  const games = useMemo(
    () => foundGames({ ...useFind.getState(), sites, kept, searched, guessed, packIds }),
    // The Library counts too: a source added is "already in the Library".
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sites, kept, searched, guessed, packIds, library, name, checkedAt],
  );
  const shown = games.flatMap((game) => game.sources.map((source) => source.key));
  const chosen = ticked.filter((key) => shown.includes(key));
  const count = shown.length;
  return (
    <div className="dialog-section find-results" data-testid="find-results">
      <p data-testid="find-summary">
        {count === 0
          ? `This app knows of no map, wiki or guide for “${name}” yet. Ask the sites below.`
          : `For “${name}”, this app knows of ${count === 1 ? 'one map, wiki or guide' : `${count} maps, wikis and guides`}${games.length > 1 ? ` for ${games.length} games` : ''}. Tick the ones to add.`}
      </p>
      {games.map((game) => (
        <FoundGameGroup key={game.key} game={game} ticked={ticked} />
      ))}
      <div className="row-actions wrap">
        <button
          type="button"
          className="button button-primary"
          data-testid="find-add"
          disabled={chosen.length === 0 || going}
          onClick={() => void addFound(games, chosen)}
        >
          {chosen.length > 1 ? `Add the ticked (${chosen.length})` : 'Add the ticked'}
        </button>
        {count > 1 ? (
          <button
            type="button"
            className="button"
            data-testid="find-tick-all"
            disabled={going}
            onClick={() => {
              tickFound(shown, chosen.length < count);
            }}
          >
            {chosen.length < count ? 'Tick all' : 'Untick all'}
          </button>
        ) : null}
        <button type="button" className="button" data-testid="find-back" onClick={leaveFind}>
          Back
        </button>
      </div>
      <FindSites />
    </div>
  );
}

function FoundGameGroup({ game, ticked }: { game: FoundGame; ticked: readonly string[] }) {
  return (
    <section className="find-game" data-testid="find-game" data-game={game.key}>
      <h3 className="find-game-name">{game.name}</h3>
      <ul className="find-sources">
        {game.sources.map((source) => (
          <FoundRow key={source.key} source={source} ticked={ticked.includes(source.key)} />
        ))}
      </ul>
    </section>
  );
}

function FoundRow({ source, ticked }: { source: FoundSource; ticked: boolean }) {
  const going = useFoundAdding((s) => s.going);
  const note = source.inLibrary
    ? 'Already in the Library.'
    : source.way === 'guess'
      ? 'Its address was made from the name and was not checked.'
      : null;
  return (
    <li
      className="find-source"
      data-testid="find-source"
      data-way={source.way}
      data-holds={source.entry.holds}
      data-address={source.entry.address}
      data-in-library={source.inLibrary ? 'true' : 'false'}
    >
      <label className="find-source-main">
        <input
          type="checkbox"
          data-testid="find-source-tick"
          checked={ticked}
          disabled={going}
          onChange={() => {
            toggleFound(source.key);
          }}
        />
        <span className="find-source-name">{source.entry.title ?? source.entry.name}</span>
      </label>
      <span className="find-source-holds" data-testid="find-source-holds">
        {HOLDS_WORDS[source.entry.holds]}
      </span>
      <span className="find-source-site muted small" title={source.entry.address}>
        {source.site}
        {source.entry.system ? ` · ${source.entry.system}` : ''}
      </span>
      {note ? (
        <span className="find-source-note muted small" data-testid="find-source-note">
          {note}
          {source.inLibrary ? (
            <>
              {' '}
              <button
                type="button"
                className="link-button"
                data-testid="find-source-open"
                onClick={() => {
                  openLibraryGame(source.inLibrary!);
                }}
              >
                Open it
              </button>
            </>
          ) : null}
        </span>
      ) : null}
    </li>
  );
}

/** The sites that can be asked for the name: their lists and searches, and what came of them. */
function FindSites() {
  const sites = useFind((s) => s.sites);
  const kept = useFind((s) => s.kept);
  const searched = useFind((s) => s.searched);
  const askable = sites.filter((site) => site.list !== null || site.search !== null);
  if (askable.length === 0) return null;
  const left = askable.filter((site) => {
    const what = notAsked(site, { kept, searched });
    return what.list || what.search;
  });
  const asked = askable.filter((site) => !left.includes(site));
  return (
    <div className="find-sites" data-testid="find-sites">
      {left.length > 0 ? (
        <>
          <h3 className="settings-subtitle">Sites not asked yet</h3>
          <p className="muted small">
            Each site is asked only when you press its button: one page at a time, with a pause
            between pages. A site that refuses, or asks you to confirm you are a person, stops it.
          </p>
          <ul className="find-site-list">
            {left.map((site) => (
              <FindSiteRow key={site.id} site={site} />
            ))}
          </ul>
        </>
      ) : null}
      {asked.length > 0 ? (
        <>
          <h3 className="settings-subtitle">Sites asked</h3>
          <ul className="find-site-list">
            {asked.map((site) => (
              <FindSiteRow key={site.id} site={site} />
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

/** One site to ask: "Read its list" or "Update the list", and "Search <site>". */
export function FindSiteRow({ site, quiet = false }: { site: FindSite; quiet?: boolean }) {
  const kept = useFind((s) => s.kept[site.id]);
  const searched = useFind((s) => s.searched[site.id]);
  const failed = useFind((s) => s.failed[site.id]);
  const asking = useFind((s) => s.asking);
  const askingAll = useFind((s) => s.askingAll);
  const phase = useImport((s) => s.phase);
  const going = useFoundAdding((s) => s.going);
  const busy =
    asking !== null ||
    askingAll ||
    going ||
    phase.kind === 'waiting' ||
    phase.kind === 'converting' ||
    ((phase.kind === 'run' || phase.kind === 'listing') && phase.run.status === 'running') ||
    (phase.kind === 'games' && phase.step === 'going') ||
    (phase.kind === 'browse' && !phase.ended);
  const now = asking?.siteId === site.id ? asking.what : null;
  return (
    <li className="find-site" data-testid="find-site" data-site={site.id}>
      <div className="find-site-head">
        <strong>{site.site}</strong>
        <span className="muted small">
          {' '}
          {site.holds.map((holds) => HOLDS_WORDS[holds].toLowerCase() + 's').join(', ')}
        </span>
      </div>
      {site.notice ? <p className="muted small">{site.notice}</p> : null}
      {site.list ? (
        <div className="find-site-way">
          <button
            type="button"
            className="button"
            data-testid={kept ? 'find-site-update' : 'find-site-list'}
            disabled={busy}
            onClick={() => void askSite(site.id, 'list', { quiet })}
          >
            {now === 'list' ? 'Reading…' : kept ? 'Update the list' : 'Read its list'}
          </button>
          {quiet ? null : (
            <span className="muted small" data-testid="find-site-list-note">
              {kept ? keptText(site, kept) : listNote(site.list)}
            </span>
          )}
        </div>
      ) : null}
      {site.search && !quiet ? (
        <div className="find-site-way">
          <button
            type="button"
            className="button"
            data-testid="find-site-search"
            disabled={busy || searched !== undefined}
            onClick={() => void askSite(site.id, 'search')}
          >
            {now === 'search' ? 'Searching…' : `Search ${site.site}`}
          </button>
          <span className="muted small" data-testid="find-site-search-note">
            {searched !== undefined
              ? `Searched for this name: ${searched.length === 0 ? 'nothing was found' : `${searched.length} found`}.`
              : searchNote(site.search)}
          </span>
        </div>
      ) : null}
      {failed ? (
        <p className="download-error small" role="alert" data-testid="find-site-failed">
          {failed}
        </p>
      ) : null}
    </li>
  );
}

const SOURCE_STATE_WORDS: Record<QueuedSource['state'], string> = {
  waiting: 'Waiting',
  going: 'Adding',
  added: 'Added',
  skipped: 'Not added',
  failed: 'Not added',
};

/**
 * The ticked sources being added one after another, or what came of them:
 * above the steps of the source open now, and over what was found at the end.
 */
export function FoundAddingBar() {
  const sources = useFoundAdding((s) => s.sources);
  const going = useFoundAdding((s) => s.going);
  const stopped = useFoundAdding((s) => s.stopped);
  const titles = useFoundAdding((s) => s.titles);
  const done = useFoundAdding((s) => s.done);
  const nextAt = useFoundAdding((s) => s.nextAt);
  if (sources.length === 0) return null;
  const at = sources.findIndex((one) => one.state === 'going');
  const added = sources.filter((one) => one.state === 'added').length;
  const joined = Object.values(titles).filter((one) => one.kind === 'joined');
  return (
    <div
      className="dialog-section found-adding"
      data-testid="found-adding"
      data-going={going ? 'true' : 'false'}
      data-done={done ? 'true' : 'false'}
    >
      <p data-testid="found-adding-head">
        {going
          ? at >= 0
            ? `Adding the ticked, one after another: ${at + 1} of ${sources.length}, ${sources[at]!.name}.`
            : nextAt !== null
              ? `Adding the ticked, one after another: a short pause before the next one.`
              : `Adding the ticked, one after another.`
          : `Added ${added} of the ${sources.length} ticked.`}
      </p>
      {going ? (
        <p className="muted small">
          Each one goes through its own steps below. When a step asks you to choose, choose there;
          the next one starts after it.
        </p>
      ) : null}
      <ul className="found-adding-list">
        {sources.map((source) => (
          <li
            key={source.key}
            className="found-adding-row"
            data-testid="found-adding-row"
            data-state={source.state}
          >
            <UiIcon
              name={
                source.state === 'added'
                  ? 'check'
                  : source.state === 'going'
                    ? 'forward'
                    : source.state === 'waiting'
                      ? 'pause'
                      : 'close'
              }
              size={14}
            />
            <span>
              {source.name}{' '}
              <span className="muted small">
                ({HOLDS_WORDS[source.holds]}, {source.site})
              </span>
            </span>
            <span className="muted small">
              {SOURCE_STATE_WORDS[source.state]}
              {source.message ? `: ${source.message}` : ''}
            </span>
          </li>
        ))}
      </ul>
      {stopped ? (
        <p className="small" role="status" data-testid="found-adding-stopped">
          {stopped}
        </p>
      ) : null}
      {joined.length > 0 ? (
        <p className="small" data-testid="found-adding-titles">
          {joined.length === 1
            ? `They are shown under one title, ${joined[0]!.title}.`
            : `They are shown under ${joined.length} titles, one for each game.`}
        </p>
      ) : null}
      <div className="row-actions">
        {going ? (
          <button
            type="button"
            className="button"
            data-testid="found-adding-stop"
            onClick={stopFound}
          >
            Stop after this one
          </button>
        ) : (
          <button
            type="button"
            className="button"
            data-testid="found-adding-close"
            onClick={closeFound}
          >
            Close
          </button>
        )}
      </div>
    </div>
  );
}
