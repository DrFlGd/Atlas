import { useEffect, useState } from 'react';
import { DeleteImagesConfirm } from '../components/DeleteImagesConfirm';
import { ProblemReportButton } from '../components/ProblemReport';
import { UiIcon } from '../components/icons';
import { desktop, type GameStorage, type PreviousCopies, type PreviousCopy } from '../desktop';
import { notify } from '../state/actions';
import {
  STORAGE_PARTS,
  measureGame,
  roomWords,
  shareOf,
  stopMeasuring,
  useGameStorage,
  type StoragePart,
} from '../state/gameStorage';
import { loadGameFacts } from '../state/gameFacts';
import { applyListing } from '../state/library';
import { showImportTab } from '../state/libraryView';
import { removePageVideos } from '../state/pageVideos';
import {
  changesInWords,
  copyDate,
  countChanges,
  goBackToCopy,
  loadCopiesSetting,
  useCopiesSetting,
  whyInWords,
} from '../state/previousCopies';
import { packWritten } from '../state/shownGameRefresh';
import { Card, Heading } from './ui';
import type { ImportRow } from './useImports';

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Whether the import is being read or downloaded now: its files are not changed then. */
function busyOf(row: ImportRow): boolean {
  return (
    row.live.state === 'reading' ||
    row.facts.downloads.some((one) => one.job.state === 'running' || one.job.state === 'queued')
  );
}

/** "Problem report", on an import's Overview: a report with this import's parts. */
export function ProblemReportCard({ row }: { row: ImportRow }) {
  if (!desktop?.safety) return null;
  return (
    <Card label="Problem report" testId="import-problem-card">
      <div className="imp-heading imp-heading-2">
        <UiIcon name="details" size={18} />
        <h2>Problem report</h2>
        <span className="imp-grow" />
        <span className="imp-heading-line">One file to send when something went wrong</span>
      </div>
      <p className="imp-note-line">
        It holds the app’s version, the last part of the activity log, the site’s rules file in use,
        this import’s jobs and the files it keeps about itself. Your home folder and your own things
        are left out. It is saved on this computer only.
      </p>
      <div className="imp-row">
        <ProblemReportButton
          screen="Import page"
          compact
          testId="import-problem-report"
          game={{
            packId: row.pack.id,
            title: row.pack.title,
            url: row.url ?? null,
            importerId: row.pack.imported?.importerId ?? null,
            pages: (row.pack.pages ?? []).map((page) => page.url),
          }}
        />
      </div>
    </Card>
  );
}

/**
 * "Earlier copy", on an import's Overview (the Importer): the copy of the
 * game kept before its last session or build, what differs from now, and
 * "Go back to the copy of <date>", which asks first.
 */
export function PreviousCopyCard({ row }: { row: ImportRow }) {
  const id = row.pack.id;
  const keep = useCopiesSetting((s) => s.keep);
  const [copies, setCopies] = useState<PreviousCopies | null>(null);
  const [asking, setAsking] = useState<PreviousCopy | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const state = row.live.state;
  useEffect(() => {
    void loadCopiesSetting();
  }, []);
  useEffect(() => {
    let current = true;
    const list = desktop?.safety?.listCopies;
    if (!list) return;
    list(id).then(
      (found) => {
        if (current) setCopies(found);
      },
      () => {
        if (current)
          setCopies({ copies: [], current: { pages: 0, pictures: 0, locations: 0, maps: 0 } });
      },
    );
    return () => {
      current = false;
    };
    // Looked at again when a session or job ends, and after a change here.
  }, [id, state, round]);
  if (!__ATLAS_DOWNLOADS__ || !desktop?.safety?.listCopies || !copies) return null;
  const newest = copies.copies[0] ?? null;
  const busy = busyOf(row);

  const goBack = (copy: PreviousCopy) => {
    setWorking(true);
    setError(null);
    goBackToCopy(id, copy.name).then(
      (done) => {
        applyListing(done.listing);
        packWritten(id);
        void loadGameFacts(id, true);
        notify(
          `${row.pack.title} is back as it was on ${copyDate(copy.keptAt)}. The game as it was a moment ago is kept as a copy, so you can go back to it.`,
          'info',
        );
        setAsking(null);
        setWorking(false);
        setRound((n) => n + 1);
      },
      (caught: unknown) => {
        setError(errorText(caught));
        setWorking(false);
      },
    );
  };
  const remove = () => {
    const removeCopies = desktop?.safety?.removeCopies;
    if (!removeCopies) return;
    setWorking(true);
    removeCopies(id, null).then(
      (freed) => {
        notify(
          `Removed the earlier copies of ${row.pack.title}: ${roomWords(freed)} freed.`,
          'info',
        );
        setWorking(false);
        setRound((n) => n + 1);
      },
      (caught: unknown) => {
        setError(errorText(caught));
        setWorking(false);
      },
    );
  };

  return (
    <Card label="Earlier copy" testId="import-previous-card">
      <Heading
        level={2}
        line={
          keep === 0
            ? 'No copy is kept before a session (Settings, Adding).'
            : `A copy of the game is kept before each session or build writes it (${keep === 1 ? 'the last one' : `the last ${keep}`}).`
        }
        info={
          <>
            <p>
              Before a session or “Build again from saved pages” changes this game, the Importer
              keeps the game as it was. If the session made it worse, go back to that copy.
            </p>
            <p>
              The copy shares the files that did not change with the game, so it takes little room.
              On a drive that cannot share files (some USB and network drives) it takes as much room
              again as the game.
            </p>
          </>
        }
      >
        Earlier copy
      </Heading>
      {newest ? (
        <>
          <p className="imp-note-line" data-testid="import-previous-line">
            {whyInWords(newest)}, on {copyDate(newest.keptAt)}.{' '}
            {changesInWords(copies.current, newest.counts)}{' '}
            {newest.extraBytes > 0
              ? `It takes ${roomWords(newest.extraBytes)} more room.`
              : 'It takes no more room: it shares its files with the game.'}
          </p>
          <table className="previous-counts" data-testid="import-previous-counts">
            <thead>
              <tr>
                <th scope="col" />
                <th scope="col">Now</th>
                <th scope="col">In the copy</th>
              </tr>
            </thead>
            <tbody>
              {countChanges(copies.current, newest.counts).map((one) => (
                <tr key={one.what} data-changed={one.now !== one.copy ? '' : undefined}>
                  <th scope="row">{one.what}</th>
                  <td>{one.now.toLocaleString('en')}</td>
                  <td>{one.copy.toLocaleString('en')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {asking ? (
            <div className="safety-confirm" role="group" data-testid="import-previous-confirm">
              <p>
                <strong>Go back to the copy of {copyDate(asking.keptAt)}?</strong>{' '}
                {changesInWords(copies.current, asking.counts)} The game as it is now is kept as a
                copy first, so you can come back to it.
              </p>
              {error ? (
                <p className="library-status-problem" role="alert">
                  {error}
                </p>
              ) : null}
              <div className="imp-row">
                <button
                  type="button"
                  className="button button-small button-primary"
                  data-testid="import-previous-confirm-go"
                  disabled={working || busy}
                  onClick={() => {
                    goBack(asking);
                  }}
                >
                  {working ? 'Going back…' : 'Go back'}
                </button>
                <button
                  type="button"
                  className="button button-small"
                  data-testid="import-previous-cancel"
                  disabled={working}
                  onClick={() => {
                    setAsking(null);
                    setError(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="imp-row">
              <button
                type="button"
                className="button button-small"
                data-testid="import-previous-go"
                disabled={busy || working}
                title={
                  busy
                    ? 'Wait until its session and downloads are done'
                    : 'Asks first, then puts this copy in place of the game'
                }
                onClick={() => {
                  setAsking(newest);
                }}
              >
                <UiIcon name="recenter" size={14} /> Go back to the copy of{' '}
                {copyDate(newest.keptAt)}
              </button>
              <button
                type="button"
                className="link-button"
                data-testid="import-previous-remove"
                disabled={busy || working}
                onClick={remove}
              >
                Remove{' '}
                {copies.copies.length === 1 ? 'the copy' : `the ${copies.copies.length} copies`}
              </button>
            </div>
          )}
          {error && !asking ? (
            <p className="library-status-problem" role="alert">
              {error}
            </p>
          ) : null}
          {busy ? (
            <p className="muted small" data-testid="import-previous-busy">
              It is being read or downloaded now: go back once that is done.
            </p>
          ) : null}
        </>
      ) : (
        <p className="imp-note-line muted" data-testid="import-previous-none">
          {keep === 0
            ? 'No earlier copy. Copies are turned off in Settings, Adding.'
            : 'No earlier copy yet. One is kept when a session or a build next changes this game.'}
        </p>
      )}
    </Card>
  );
}

/** What a part of a game's room can be done about. */
type PartAction = 'videos' | 'offline' | 'images' | 'previous';

const ACTION_OF: Partial<Record<StoragePart, PartAction>> = {
  videos: 'videos',
  offline: 'offline',
  mapImages: 'images',
  previous: 'previous',
};

/** What removing a part says first. */
const ASK_WORDS: Record<Exclude<PartAction, 'images'>, { ask: string; button: string }> = {
  videos: {
    ask: 'Remove the videos its pages show? The pages show their links again. You can download them again from its Videos tab. Videos of a video guide stay.',
    button: 'Remove the videos',
  },
  offline: {
    ask: 'Remove the offline copy of its site? Pages kept as “Offline site only” stay listed but cannot be opened until a session keeps the copy again.',
    button: 'Remove the offline copy',
  },
  previous: {
    ask: 'Remove the earlier copies of this game? You cannot go back to them afterwards.',
    button: 'Remove the earlier copies',
  },
};

/**
 * "Storage", on an import's Overview (the Importer): the room the game
 * takes on this computer, part by part, each with what can be done about
 * it. Measured from its folder when the card shows; a large folder can be
 * stopped.
 */
export function StorageCard({ row }: { row: ImportRow }) {
  const id = row.pack.id;
  const measured = useGameStorage((s) => s.byId[id] ?? null);
  const [asking, setAsking] = useState<PartAction | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = row.live.state;
  useEffect(() => {
    if (!desktop?.safety?.measure) return;
    void measureGame(id);
    return () => {
      stopMeasuring(id);
    };
  }, [id, state]);
  if (!__ATLAS_DOWNLOADS__ || !desktop?.safety?.measure) return null;
  const busy = busyOf(row);
  const figures: GameStorage | null = measured?.kind === 'done' ? measured.figures : null;

  const act = (what: Exclude<PartAction, 'images'>) => {
    const safety = desktop?.safety;
    setWorking(true);
    setError(null);
    const work: Promise<string> =
      what === 'videos'
        ? removePageVideos(id).then((gone) =>
            gone === 0
              ? 'No video its pages show was kept.'
              : `Removed ${gone.toLocaleString('en')} ${gone === 1 ? 'video' : 'videos'} of ${row.pack.title}.`,
          )
        : what === 'offline'
          ? (safety?.removeOfflineCopy?.(id) ?? Promise.resolve(0)).then(
              (freed) =>
                `Removed the offline copy of ${row.pack.title}: ${roomWords(freed)} freed.`,
            )
          : (safety?.removeCopies?.(id, null) ?? Promise.resolve(0)).then(
              (freed) =>
                `Removed the earlier copies of ${row.pack.title}: ${roomWords(freed)} freed.`,
            );
    work.then(
      (line) => {
        notify(line, 'info');
        setAsking(null);
        setWorking(false);
        void measureGame(id);
      },
      (caught: unknown) => {
        setError(errorText(caught));
        setWorking(false);
      },
    );
  };

  return (
    <Card label="Storage" testId="import-storage-card">
      <Heading
        level={2}
        line={
          figures
            ? `${roomWords(figures.total)} on this computer${figures.stopped ? ' (measuring was stopped)' : ''}`
            : measured?.kind === 'failed'
              ? measured.message
              : 'Measuring…'
        }
        info={
          <p>
            The room this game takes in the maps folder, measured from its files. The earlier copy
            counts only the room it takes beyond the game.
          </p>
        }
      >
        Storage
      </Heading>
      {measured?.kind === 'measuring' ? (
        <div className="imp-row">
          <span className="muted small">Measuring its files…</span>
          <button
            type="button"
            className="link-button"
            data-testid="import-storage-stop"
            onClick={() => {
              stopMeasuring(id);
            }}
          >
            Stop
          </button>
        </div>
      ) : null}
      {figures ? (
        <ul className="storage-parts" data-testid="import-storage-parts">
          {STORAGE_PARTS.filter((part) => figures[part.id] > 0 || part.id === 'pages').map(
            (part) => {
              const action = ACTION_OF[part.id];
              return (
                <li key={part.id} data-part={part.id}>
                  <span className="storage-part-name">{part.label}</span>
                  <span className="storage-part-bar" aria-hidden="true">
                    <span
                      style={{
                        width: `${Math.max(1, Math.round(shareOf(figures, part.id) * 100))}%`,
                      }}
                    />
                  </span>
                  <span className="storage-part-size">{roomWords(figures[part.id])}</span>
                  <span className="storage-part-action">
                    {action === 'videos' ? (
                      <>
                        <button
                          type="button"
                          className="link-button"
                          data-testid="import-storage-videos-quality"
                          onClick={() => {
                            showImportTab('videos');
                          }}
                        >
                          Lower quality…
                        </button>{' '}
                      </>
                    ) : null}
                    {action ? (
                      <button
                        type="button"
                        className="link-button"
                        data-testid={`import-storage-remove-${part.id}`}
                        disabled={busy || working}
                        title={busy ? 'Wait until its session and downloads are done' : undefined}
                        onClick={() => {
                          setError(null);
                          setAsking(action);
                        }}
                      >
                        Remove…
                      </button>
                    ) : null}
                  </span>
                </li>
              );
            },
          )}
        </ul>
      ) : null}
      {asking === 'images' ? (
        <div className="safety-confirm" data-testid="import-storage-confirm">
          <DeleteImagesConfirm
            id={id}
            title={row.pack.title}
            onClose={() => {
              setAsking(null);
              void measureGame(id);
            }}
          />
        </div>
      ) : asking ? (
        <div className="safety-confirm" role="group" data-testid="import-storage-confirm">
          <p>{ASK_WORDS[asking].ask}</p>
          {error ? (
            <p className="library-status-problem" role="alert">
              {error}
            </p>
          ) : null}
          <div className="imp-row">
            <button
              type="button"
              className="button button-small button-primary"
              data-testid="import-storage-confirm-go"
              disabled={working}
              onClick={() => {
                act(asking);
              }}
            >
              {ASK_WORDS[asking].button}
            </button>
            <button
              type="button"
              className="button button-small"
              data-testid="import-storage-cancel"
              disabled={working}
              onClick={() => {
                setAsking(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}
