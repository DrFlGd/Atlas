import { useEffect, useState } from 'react';
import { desktop, type Leftover } from '../desktop';
import { notify } from '../state/actions';
import {
  leftoverWords,
  measureLibrary,
  roomWords,
  stopMeasuring,
  useGameStorage,
} from '../state/gameStorage';
import { useImportJobs } from '../state/importJobs';
import { usePageVideos } from '../state/pageVideos';
import {
  KEEP_CHOICES,
  loadCopiesSetting,
  setCopiesKeep,
  useCopiesSetting,
} from '../state/previousCopies';
import { useAtlas } from '../state/store';

/**
 * Settings, Adding (the Importer): how many earlier copies of a game are
 * kept, before a session or a build writes it (see `previousCopies.ts`).
 */
export function PreviousCopiesSetting() {
  const keep = useCopiesSetting((s) => s.keep);
  useEffect(() => {
    void loadCopiesSetting();
  }, []);
  if (!__ATLAS_DOWNLOADS__ || !desktop?.safety?.keepCopy) return null;
  return (
    <section
      className="settings-group"
      aria-label="Earlier copies"
      data-testid="settings-previous-copies"
    >
      <h2 className="settings-group-title">Earlier copies</h2>
      <p className="muted small">
        Before a session or “Build again from saved pages” changes a game, keep the game as it was,
        so you can go back to it from the import’s Overview. A copy shares the files that did not
        change, so it takes little room; on a drive that cannot share files (some USB and network
        drives) it takes as much room again as the game.
      </p>
      <label className="settings-row">
        <span>Copies kept of each game</span>
        <select
          className="select"
          data-testid="settings-previous-copies-keep"
          value={keep}
          onChange={(event) => {
            void setCopiesKeep(Number(event.target.value));
          }}
        >
          {KEEP_CHOICES.map((one) => (
            <option key={one} value={one}>
              {one === 0 ? 'None (turned off)' : one === 1 ? '1 (the last one)' : String(one)}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}

/** Whether a session, a job or a video download is under way: the working folders stay then. */
function useBusy(): boolean {
  const jobs = useImportJobs((s) => s.jobs.some((job) => job.going !== undefined));
  const videos = usePageVideos((s) =>
    s.jobs.some((job) =>
      job.items.some((item) => item.state === 'waiting' || item.state === 'downloading'),
    ),
  );
  const adding = useAtlas((s) => s.library?.busy.length ?? 0) > 0;
  return jobs || videos || adding;
}

/**
 * In the Library (the Importer): the room all games take on this computer,
 * measured when asked, and "Find files no game uses" in the maps folder,
 * listed, asked about, then removed.
 */
export function LibraryStorage() {
  const packs = useAtlas((s) => s.library?.packs ?? []);
  const total = useGameStorage((s) => s.total);
  const busy = useBusy();
  const [leftovers, setLeftovers] = useState<Leftover[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [asking, setAsking] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!__ATLAS_DOWNLOADS__ || !desktop?.safety?.measure) return null;
  const imported = packs.filter((pack) => pack.imported && !pack.packFile && !pack.bundled);
  const bytes = (leftovers ?? []).reduce((sum, one) => sum + one.bytes, 0);

  const look = () => {
    const find = desktop?.safety?.leftovers;
    if (!find) return;
    setLooking(true);
    setError(null);
    setAsking(false);
    find(busy).then(
      (found) => {
        setLeftovers(found);
        setLooking(false);
      },
      (caught: unknown) => {
        setError(caught instanceof Error ? caught.message : String(caught));
        setLooking(false);
      },
    );
  };
  const remove = () => {
    const removeLeftovers = desktop?.safety?.removeLeftovers;
    if (!removeLeftovers || !leftovers) return;
    setWorking(true);
    removeLeftovers(
      leftovers.map((one) => one.name),
      busy,
    ).then(
      (done) => {
        notify(
          done.kept.length > 0
            ? `Removed what no game uses: ${roomWords(done.freed)} freed. ${done.kept.length} could not be removed now.`
            : `Removed what no game uses: ${roomWords(done.freed)} freed.`,
          'info',
        );
        setWorking(false);
        setAsking(false);
        look();
      },
      (caught: unknown) => {
        setError(caught instanceof Error ? caught.message : String(caught));
        setWorking(false);
      },
    );
  };

  return (
    <section className="library-storage" aria-label="Storage" data-testid="library-storage">
      <div className="library-storage-head">
        <h2>Storage</h2>
        <span className="muted" data-testid="library-storage-total">
          {total === null
            ? 'How much room your games take on this computer.'
            : total.kind === 'measuring'
              ? `Measuring… ${total.done} of ${total.of} games, ${roomWords(total.bytes)} so far`
              : `${roomWords(total.bytes)} for ${total.games} ${total.games === 1 ? 'game' : 'games'}${total.stopped ? ' (measuring was stopped)' : ''}`}
        </span>
        <span className="imp-grow" />
        {total?.kind === 'measuring' ? (
          <button
            type="button"
            className="button button-small"
            data-testid="library-storage-stop"
            onClick={() => {
              stopMeasuring(null);
            }}
          >
            Stop
          </button>
        ) : (
          <button
            type="button"
            className="button button-small"
            data-testid="library-storage-measure"
            disabled={imported.length === 0}
            onClick={() => void measureLibrary(imported.map((pack) => pack.id))}
          >
            {total === null ? 'Measure' : 'Measure again'}
          </button>
        )}
        <button
          type="button"
          className="button button-small"
          data-testid="library-storage-find"
          disabled={looking}
          title="Looks in the maps folder for what the apps left that no game uses. Nothing is removed before you say."
          onClick={look}
        >
          {looking ? 'Looking…' : 'Find files no game uses'}
        </button>
      </div>
      {error ? (
        <p className="library-status-problem" role="alert">
          {error}
        </p>
      ) : null}
      {leftovers !== null ? (
        leftovers.length === 0 ? (
          <p className="muted small" data-testid="library-storage-none">
            Nothing left over: every file in the maps folder belongs to a game or is your own.
            {busy ? ' What a session or download is working on now was not looked at.' : ''}
          </p>
        ) : (
          <div data-testid="library-storage-leftovers">
            <p className="small">
              {leftovers.length} {leftovers.length === 1 ? 'thing' : 'things'} no game uses,{' '}
              {roomWords(bytes)}. Your own files and anything the app does not recognise are never
              listed.
            </p>
            <ul className="library-storage-list">
              {leftovers.map((one) => (
                <li key={one.name} data-kind={one.kind}>
                  <code>{one.name}</code>
                  <span className="muted">{leftoverWords(one)}</span>
                  <span>{roomWords(one.bytes)}</span>
                </li>
              ))}
            </ul>
            {asking ? (
              <div className="safety-confirm" role="group" data-testid="library-storage-confirm">
                <p>
                  Remove {leftovers.length === 1 ? 'it' : `these ${leftovers.length}`} from the maps
                  folder? This frees {roomWords(bytes)} and cannot be undone.
                </p>
                <div className="imp-row">
                  <button
                    type="button"
                    className="button button-small button-primary"
                    data-testid="library-storage-confirm-go"
                    disabled={working}
                    onClick={remove}
                  >
                    Remove
                  </button>
                  <button
                    type="button"
                    className="button button-small"
                    data-testid="library-storage-cancel"
                    disabled={working}
                    onClick={() => {
                      setAsking(false);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="button button-small"
                data-testid="library-storage-remove"
                onClick={() => {
                  setAsking(true);
                }}
              >
                Remove them…
              </button>
            )}
          </div>
        )
      ) : null}
    </section>
  );
}
