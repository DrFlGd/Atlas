import { useEffect, useId, useState } from 'react';
import { downloadsOffered } from '../features';
import { loadAddingDefaults, useAdding, usedAdding } from '../state/addingDefaults';
import { FOLLOW_CHOICES, isFollowLinks, type FollowLinks } from '../state/followLinks';
import { pagesOfAddresses } from '../state/importing';
import {
  addBulkJobs,
  bulkFromList,
  bulkFromText,
  changeJob,
  jobReadsInAWindow,
  jobText,
  listSites,
  loadJobs,
  moveJob,
  pauseJob,
  removeJob,
  renameJob,
  resumeJob,
  setJobOptions,
  startJob,
  startJobNow,
  unqueueJob,
  useImportJobs,
  whyJobNeedsPerson,
  type BulkCandidate,
  type ImportJob,
  type JobWhat,
} from '../state/importJobs';
import { isActive, type QueueEntry } from '../state/jobQueue';
import { shownJobName, useJobSites } from '../state/jobSites';
import { JOB_STATUS_WORDS, diagnosticsLines, sitesList } from '../state/jobWords';
import { useAtlas } from '../state/store';
import { localDate } from './packFileText';

/**
 * Jobs (see `state/importJobs.ts`): "Save as a job" beside the buttons that
 * start an import, and the list of jobs in Downloads, each with where it is
 * and what it does now (`state/jobWords.ts`), Start, Pause, Resume, Start
 * now, Move up and down, Rename, Change and Remove; and "Add several jobs".
 * A plain list, to check the jobs work: the design of Downloads may show
 * the same state another way.
 */

/** "Save as a job", in an app that downloads, where the jobs are listed in Downloads. */
export function SaveAsJob({
  onSave,
  disabled = false,
  testId,
}: {
  onSave: () => unknown;
  disabled?: boolean;
  testId: string;
}) {
  const offered = useAtlas((s) => __ATLAS_DOWNLOADS__ && downloadsOffered(s));
  if (!offered) return null;
  return (
    <button
      type="button"
      className="button"
      data-testid={testId}
      title="Keeps what this would read, to start it later from Downloads; nothing is read now"
      disabled={disabled}
      onClick={() => void onSave()}
    >
      Add to Downloads for later
    </button>
  );
}

/** The jobs, in Downloads: those started first, in the order of the queue, then the others. */
export function JobsList() {
  const jobs = useImportJobs((s) => s.jobs);
  const loaded = useImportJobs((s) => s.loaded);
  const queue = useImportJobs((s) => s.queue);
  const atOnce = useAdding((s) => s.defaults.jobsAtOnce);
  useEffect(() => {
    void loadJobs();
    void loadAddingDefaults();
  }, []);
  if (!loaded) return null;
  const queued = queue.flatMap((entry) => {
    const job = jobs.find((one) => one.id === entry.id);
    return job ? [{ job, entry }] : [];
  });
  const others = jobs.filter((job) => !queue.some((entry) => entry.id === job.id));
  const running = queue.filter((entry) => entry.status === 'running' || entry.status === 'pausing');
  const needsYou = queue.filter((entry) => entry.status === 'needs-you').length;
  const waiting = queue.filter((entry) => entry.status === 'queued').length;
  return (
    <section className="library-downloads-group" data-testid="downloads-saved-jobs">
      <h3>Jobs</h3>
      <BulkJobs />
      {jobs.length === 0 ? (
        <p className="muted small" data-testid="downloads-saved-jobs-empty">
          No jobs yet. Save as a job, beside Add, keeps an import to start later; nothing is read
          until you start it.
        </p>
      ) : (
        <>
          <p className="muted small" data-testid="downloads-jobs-summary">
            {`${running.length} running, ${needsYou} needing you, ${waiting} waiting. Up to ${atOnce} jobs on different sites run at once (Settings, Adding); jobs on one site run one after another.`}
          </p>
          <ul className="saved-jobs">
            {queued.map(({ job, entry }) => (
              <JobRow
                key={job.id}
                job={job}
                entry={entry}
                ahead={
                  queue.filter(
                    (other) =>
                      other.site === entry.site &&
                      other.id !== entry.id &&
                      queue.indexOf(other) < queue.indexOf(entry) &&
                      (other.status === 'queued' || isActive(other.status)),
                  ).length
                }
              />
            ))}
            {others.map((job) => (
              <JobRow key={job.id} job={job} entry={null} ahead={0} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function JobRow({
  job,
  entry,
  ahead,
}: {
  job: ImportJob;
  entry: QueueEntry | null;
  ahead: number;
}) {
  const status = entry?.status ?? null;
  const active = status !== null && isActive(status);
  const inQueue = status === 'queued' || status === 'paused' || active;
  const [editing, setEditing] = useState<'name' | 'what' | null>(null);
  const [removing, setRemoving] = useState(false);
  const [person, setPerson] = useState<string | null>(null);
  const [window, setWindow] = useState(false);
  const autoPack = useAdding((s) => job.autoPack ?? usedAdding(s).autoPack);
  useEffect(() => {
    let live = true;
    whyJobNeedsPerson(job.what).then(
      (why) => {
        if (live) setPerson(why);
      },
      () => undefined,
    );
    jobReadsInAWindow(job.what).then(
      (yes) => {
        if (live) setWindow(yes);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [job.what]);
  const lines = entry
    ? diagnosticsLines(entry, ahead, job.what.kind === 'games' ? 'game' : 'page')
    : [];
  const sites = useJobSites(job.what);
  const name = shownJobName(job, sites);
  return (
    <li
      className="saved-job"
      data-testid="saved-job"
      data-id={job.id}
      data-state={status ?? 'idle'}
    >
      <span className="row-actions wrap">
        {editing === 'name' ? (
          <RenameJob
            job={job}
            shown={name}
            onDone={() => {
              setEditing(null);
            }}
          />
        ) : (
          <span
            className="library-job-title"
            data-testid="saved-job-name"
            title={sites && sites.length > 1 ? sitesList(sites).join('\n') : undefined}
          >
            {name}
          </span>
        )}
        {status ? (
          <span
            className={status === 'needs-you' ? 'download-note small' : 'muted small'}
            data-testid="saved-job-status"
          >
            {JOB_STATUS_WORDS[status]}
          </span>
        ) : null}
      </span>
      <span className="muted small" data-testid="saved-job-text">
        {jobText(job.what, sites)}
        {job.left && job.left.length > 0 && !active
          ? ` ${job.left.length.toLocaleString('en')} left from last time: it reads those when it runs again.`
          : ''}
      </span>
      {window && !person ? (
        <span className="muted small" data-testid="saved-job-window">
          It reads in a window of this app. If a page’s window wants attention, the job shows Needs
          you, with Show its window; other sites’ jobs go on.
        </span>
      ) : null}
      {person ? (
        <span className="download-note small" data-testid="saved-job-person">
          It cannot run as a job. {person}
        </span>
      ) : null}
      {lines.length > 0 ? (
        <span className="small" role="status" data-testid="saved-job-now">
          {lines.map((line) => (
            <span key={line} className="saved-job-line">
              {line}
            </span>
          ))}
        </span>
      ) : null}
      {entry && entry.diagnostics.errors.length > 0 ? (
        <details className="small" data-testid="saved-job-errors">
          <summary>{`What went wrong (${entry.diagnostics.errors.length})`}</summary>
          <ul>
            {entry.diagnostics.errors.map((error, index) => (
              <li key={index}>{error}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {entry?.message && !active ? (
        <span className="muted small" data-testid="saved-job-message">
          {entry.message}
        </span>
      ) : null}
      {job.last && !active ? (
        <span className="muted small" data-testid="saved-job-last">
          Last session {localDate(job.last.at)}: {job.last.text}
        </span>
      ) : null}
      <span className="row-actions wrap">
        {job.what.kind === 'pages' ? (
          <label className="small">
            Pages read{' '}
            <select
              className="select"
              data-testid="saved-job-follow"
              value={job.follow ?? 'ticked'}
              disabled={active}
              onChange={(event) => {
                const value = event.target.value;
                if (isFollowLinks(value)) setJobOptions(job.id, { follow: value });
              }}
            >
              {FOLLOW_CHOICES.map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.id === 'ticked' ? 'Only its pages' : choice.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="checkbox-row small">
          <input
            type="checkbox"
            data-testid="saved-job-autopack"
            checked={autoPack}
            disabled={active}
            onChange={(event) => {
              setJobOptions(job.id, { autoPack: event.target.checked });
            }}
          />
          <span>Make the .atlaspack file when it is done</span>
        </label>
      </span>
      {editing === 'what' ? (
        <ChangeJob
          job={job}
          onDone={() => {
            setEditing(null);
          }}
        />
      ) : null}
      {removing ? (
        <span className="library-confirm-inline" role="group" aria-label="Remove the job?">
          <span>Remove this job? What it added stays.</span>
          <button
            type="button"
            className="button button-small button-danger"
            data-testid="saved-job-remove-confirm"
            onClick={() => {
              setRemoving(false);
              removeJob(job.id);
            }}
          >
            Remove
          </button>
          <button
            type="button"
            className="button button-small"
            onClick={() => {
              setRemoving(false);
            }}
          >
            Cancel
          </button>
        </span>
      ) : (
        <span className="row-actions wrap">
          {!inQueue ? (
            <button
              type="button"
              className="button button-small button-primary"
              data-testid="saved-job-start"
              disabled={person !== null}
              onClick={() => void startJob(job.id)}
            >
              Start
            </button>
          ) : null}
          {status === 'running' || status === 'needs-you' || status === 'queued' ? (
            <button
              type="button"
              className="button button-small"
              data-testid="saved-job-pause"
              title="Stops after the pages being read; the pages left are kept"
              onClick={() => {
                pauseJob(job.id);
              }}
            >
              Pause
            </button>
          ) : null}
          {status === 'paused' ? (
            <button
              type="button"
              className="button button-small button-primary"
              data-testid="saved-job-resume"
              onClick={() => {
                resumeJob(job.id);
              }}
            >
              Resume
            </button>
          ) : null}
          {status === 'queued' || status === 'paused' ? (
            <>
              <button
                type="button"
                className="button button-small"
                data-testid="saved-job-now"
                title="Starts it now, even beyond the jobs at once; a job of its own site still goes first"
                onClick={() => void startJobNow(job.id)}
              >
                Start now
              </button>
              <button
                type="button"
                className="button button-small"
                data-testid="saved-job-up"
                aria-label="Move up"
                onClick={() => {
                  moveJob(job.id, -1);
                }}
              >
                ↑
              </button>
              <button
                type="button"
                className="button button-small"
                data-testid="saved-job-down"
                aria-label="Move down"
                onClick={() => {
                  moveJob(job.id, 1);
                }}
              >
                ↓
              </button>
              <button
                type="button"
                className="button button-small"
                data-testid="saved-job-unqueue"
                onClick={() => {
                  unqueueJob(job.id);
                }}
              >
                Take out of the queue
              </button>
            </>
          ) : null}
          <button
            type="button"
            className="button button-small"
            data-testid="saved-job-rename"
            disabled={editing !== null}
            onClick={() => {
              setEditing('name');
            }}
          >
            Rename…
          </button>
          <button
            type="button"
            className="button button-small"
            data-testid="saved-job-change"
            disabled={editing !== null || inQueue}
            onClick={() => {
              setEditing('what');
            }}
          >
            Change…
          </button>
          <button
            type="button"
            className="button button-small"
            data-testid="saved-job-remove"
            onClick={() => {
              setRemoving(true);
            }}
          >
            Remove…
          </button>
        </span>
      )}
    </li>
  );
}

/**
 * "Add several jobs": a list of addresses, pasted or loaded from a text
 * file, or a site's own list of maps, wikis and guides (or games), each
 * address a job, shown with tick boxes before anything is made.
 */
function BulkJobs() {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [candidates, setCandidates] = useState<BulkCandidate[] | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [follow, setFollow] = useState<FollowLinks>('ticked');
  const defaultPack = useAdding((s) => usedAdding(s).autoPack);
  const [autoPack, setAutoPack] = useState<boolean | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sites, setSites] = useState<Awaited<ReturnType<typeof listSites>>>([]);
  const [site, setSite] = useState('');
  useEffect(() => {
    if (!open) return;
    let live = true;
    listSites().then(
      (found) => {
        if (!live) return;
        setSites(found);
        setSite((now) => (now === '' ? (found[0]?.id ?? '') : now));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [open]);
  const show = (found: BulkCandidate[]) => {
    setCandidates(found);
    setTicked(new Set(found.filter((one) => one.kind !== null).map((one) => one.url)));
  };
  const fromList = async (again: boolean) => {
    setBusy(true);
    setProblem(null);
    try {
      const found = await bulkFromList(site, again);
      if ('problem' in found) setProblem(found.problem);
      else show(found.candidates);
      setSites(await listSites());
    } finally {
      setBusy(false);
    }
  };
  if (!open) {
    return (
      <button
        type="button"
        className="button button-small"
        data-testid="bulk-jobs-open"
        onClick={() => {
          setOpen(true);
        }}
      >
        Add several jobs…
      </button>
    );
  }
  const usable = candidates?.filter((one) => one.kind !== null) ?? [];
  const chosen = usable.filter((one) => ticked.has(one.url));
  const chosenSite = sites.find((one) => one.id === site);
  return (
    <div className="saved-job saved-job-form" data-testid="bulk-jobs">
      <label htmlFor={id} className="field-label">
        Addresses, one a line: each becomes a job
      </label>
      <textarea
        id={id}
        className="library-input add-map-addresses"
        rows={4}
        spellCheck={false}
        data-testid="bulk-jobs-addresses"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
      <span className="row-actions wrap">
        <label className="button button-small">
          Load a text file…
          <input
            type="file"
            accept=".txt,.csv,text/plain"
            className="visually-hidden"
            data-testid="bulk-jobs-file"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void file.text().then(setText);
              event.target.value = '';
            }}
          />
        </label>
        <button
          type="button"
          className="button button-small button-primary"
          data-testid="bulk-jobs-list"
          disabled={busy || !text.trim()}
          onClick={() => {
            setProblem(null);
            void bulkFromText(text).then(show);
          }}
        >
          List them
        </button>
      </span>
      {sites.length > 0 ? (
        <span className="row-actions wrap">
          <label className="small">
            Or from a site’s own list{' '}
            <select
              className="select"
              data-testid="bulk-jobs-site"
              value={site}
              onChange={(event) => {
                setSite(event.target.value);
              }}
            >
              {sites.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.site}
                  {one.kept !== null ? ` (${one.kept.toLocaleString('en')} kept)` : ''}
                </option>
              ))}
            </select>
          </label>
          {chosenSite?.kept !== null && chosenSite?.kept !== undefined ? (
            <button
              type="button"
              className="button button-small"
              data-testid="bulk-jobs-site-kept"
              disabled={busy}
              onClick={() => void fromList(false)}
            >
              Use the list kept
            </button>
          ) : null}
          <button
            type="button"
            className="button button-small"
            data-testid="bulk-jobs-site-read"
            disabled={busy || !site}
            title="Reads the site’s list now, as looking for a game by its name reads it, with the site’s pause"
            onClick={() => void fromList(true)}
          >
            {busy ? 'Reading…' : 'Read its list'}
          </button>
        </span>
      ) : null}
      {problem ? (
        <p className="download-error small" role="alert">
          {problem}
        </p>
      ) : null}
      {candidates ? (
        <>
          <span className="row-actions wrap">
            <span className="small">{`${chosen.length} of ${usable.length} ticked`}</span>
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setTicked(new Set(usable.map((one) => one.url)));
              }}
            >
              Tick all
            </button>
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setTicked(new Set());
              }}
            >
              Untick all
            </button>
          </span>
          <ul className="saved-job-games" data-testid="bulk-jobs-candidates">
            {candidates.map((one) => (
              <li key={one.url}>
                <label className="checkbox-row" data-testid="bulk-job-candidate">
                  <input
                    type="checkbox"
                    disabled={one.kind === null}
                    checked={one.kind !== null && ticked.has(one.url)}
                    onChange={(event) => {
                      const on = event.target.checked;
                      setTicked((now) => {
                        const next = new Set(now);
                        if (on) next.add(one.url);
                        else next.delete(one.url);
                        return next;
                      });
                    }}
                  />
                  <span>
                    {`${one.site}: ${one.title}`}
                    {one.kind === 'games' ? ' (its maps)' : ''}
                    {one.problem ? <span className="muted small"> {one.problem}</span> : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <span className="row-actions wrap">
            <label className="small">
              Pages read{' '}
              <select
                className="select"
                data-testid="bulk-jobs-follow"
                value={follow}
                onChange={(event) => {
                  const value = event.target.value;
                  if (isFollowLinks(value)) setFollow(value);
                }}
              >
                {FOLLOW_CHOICES.map((choice) => (
                  <option key={choice.id} value={choice.id}>
                    {choice.id === 'ticked' ? 'Only the page given' : choice.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="checkbox-row small">
              <input
                type="checkbox"
                data-testid="bulk-jobs-autopack"
                checked={autoPack ?? defaultPack}
                onChange={(event) => {
                  setAutoPack(event.target.checked);
                }}
              />
              <span>Make the .atlaspack file when each is done</span>
            </label>
          </span>
        </>
      ) : null}
      <span className="row-actions wrap">
        {candidates ? (
          <button
            type="button"
            className="button button-small button-primary"
            data-testid="bulk-jobs-add"
            disabled={chosen.length === 0}
            onClick={() => {
              void addBulkJobs(chosen, {
                follow,
                autoPack: autoPack ?? defaultPack,
                start: true,
              }).then(() => {
                setCandidates(null);
                setText('');
                setOpen(false);
              });
            }}
          >
            {`Make ${chosen.length} ${chosen.length === 1 ? 'job' : 'jobs'} and start them`}
          </button>
        ) : null}
        <button
          type="button"
          className="button button-small"
          data-testid="bulk-jobs-close"
          onClick={() => {
            setOpen(false);
            setCandidates(null);
          }}
        >
          Close
        </button>
      </span>
    </div>
  );
}

export function RenameJob({
  job,
  onDone,
  shown = job.name,
}: {
  job: ImportJob;
  onDone: () => void;
  /** The name it is shown with (its sites and pages, unless the person named it): the field's start. */
  shown?: string;
}) {
  const id = useId();
  const [name, setName] = useState(shown);
  return (
    <form
      className="saved-job-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) return;
        // Unchanged, the name it is given keeps naming its sites as they are.
        if (name.trim() !== shown) renameJob(job.id, name);
        onDone();
      }}
    >
      <label htmlFor={id} className="visually-hidden">
        Name of the job
      </label>
      <input
        id={id}
        className="text-input"
        maxLength={100}
        autoFocus
        data-testid="saved-job-name-input"
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onDone();
          }
        }}
      />
      <span className="row-actions">
        <button
          type="submit"
          className="button button-small button-primary"
          data-testid="saved-job-name-save"
          disabled={!name.trim()}
        >
          Rename
        </button>
        <button type="button" className="button button-small" onClick={onDone}>
          Cancel
        </button>
      </span>
    </form>
  );
}

/** What a job reads, to change: its pages' addresses, or its games and their system. */
export function ChangeJob({ job, onDone }: { job: ImportJob; onDone: () => void }) {
  const id = useId();
  const what = job.what;
  const [text, setText] = useState(
    what.kind === 'pages' ? what.pages.map((page) => page.url).join('\n') : '',
  );
  const [system, setSystem] = useState(what.kind === 'games' ? what.system : '');
  const [kept, setKept] = useState<string[]>(
    what.kind === 'games' ? what.games.map((game) => game.id) : [],
  );
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    let next: JobWhat;
    if (what.kind === 'pages') {
      const found = await pagesOfAddresses(text);
      if ('problem' in found) {
        setProblem(found.problem);
        return;
      }
      // A page kept keeps the title it had.
      const titles = new Map(what.pages.map((page) => [page.url, page.title]));
      next = {
        ...what,
        pages: found.pages.map((page) => ({ ...page, title: titles.get(page.url) ?? page.title })),
      };
    } else {
      const games = what.games.filter((game) => kept.includes(game.id));
      if (games.length === 0) {
        setProblem('Keep at least one game, or remove the job.');
        return;
      }
      next = { ...what, games, system: system.trim().slice(0, 80) };
    }
    changeJob(job.id, next);
    onDone();
  };
  return (
    <form
      className="saved-job-form"
      data-testid="saved-job-change-form"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {what.kind === 'pages' ? (
        <>
          <label htmlFor={id} className="field-label">
            Map pages, one address per line
          </label>
          <textarea
            id={id}
            className="library-input add-map-addresses"
            rows={Math.min(8, Math.max(3, what.pages.length + 1))}
            spellCheck={false}
            data-testid="saved-job-pages"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setProblem(null);
            }}
          />
        </>
      ) : (
        <>
          <label htmlFor={id} className="field-label">
            System
          </label>
          <input
            id={id}
            className="text-input"
            maxLength={80}
            data-testid="saved-job-system"
            value={system}
            onChange={(event) => {
              setSystem(event.target.value);
            }}
          />
          <fieldset className="saved-job-games">
            <legend className="field-label">Games</legend>
            {what.games.map((game) => (
              <label key={game.id} className="checkbox-row" data-testid="saved-job-game">
                <input
                  type="checkbox"
                  checked={kept.includes(game.id)}
                  onChange={(event) => {
                    const on = event.target.checked;
                    setKept((now) =>
                      on ? [...now, game.id] : now.filter((other) => other !== game.id),
                    );
                    setProblem(null);
                  }}
                />
                <span>{game.name}</span>
              </label>
            ))}
          </fieldset>
        </>
      )}
      {problem ? (
        <p className="download-error small" role="alert">
          {problem}
        </p>
      ) : null}
      <span className="row-actions">
        <button
          type="submit"
          className="button button-small button-primary"
          data-testid="saved-job-change-save"
        >
          Save the job
        </button>
        <button type="button" className="button button-small" onClick={onDone}>
          Cancel
        </button>
      </span>
    </form>
  );
}
