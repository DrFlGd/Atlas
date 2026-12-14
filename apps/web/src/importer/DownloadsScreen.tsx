import { pageKey } from '@atlas/importer-api';
import { useEffect, useMemo, useState } from 'react';
import { downloadPercent, formatBytes, roughDuration } from '../components/downloadFormat';
import { ChangeJob, RenameJob } from '../components/ImportJobs';
import { PictureFailures } from '../components/PictureFailures';
import { picturesLine } from '../components/pictureFailureText';
import { UiIcon } from '../components/icons';
import { localDate } from '../components/packFileText';
import { BrowseStrip } from '../components/SiteReading';
import type { JobEntry } from '../desktop';
import { openActivityLog } from '../state/activityLog';
import { loadAddingDefaults, useAdding, usedAdding } from '../state/addingDefaults';
import { numberFormat } from '../state/derived';
import {
  cancelJob as cancelDownload,
  endedToday,
  moveJob as moveDownload,
  pauseEverything,
  pauseJob as pauseDownload,
  resumeJob as resumeDownload,
  retryJob as retryDownload,
  useDownloadsView,
} from '../state/downloadsView';
import { FOLLOW_CHOICES, isFollowLinks } from '../state/followLinks';
import {
  checkForChanges,
  jobText,
  loadJobs,
  moveJob,
  pauseJob,
  readFailedAgain,
  resumeAllInterrupted,
  showJobWindow,
  removeJob,
  resumeJob,
  setJobOptions,
  startJob,
  startJobNow,
  unqueueJob,
  useImportJobs,
  whyJobNeedsPerson,
  type ImportJob,
} from '../state/importJobs';
import { showSessionWindow, stopRun, useImport } from '../state/importing';
import { foundText, stopReasonText, waitingForPerson, type RunState } from '../state/importRun';
import { runWhyItWaits } from '../state/pageWindow';
import {
  freeRowWords,
  placeWindowRows,
  setWindowsFolded,
  windowsFolded,
} from '../state/windowRows';
import { useImportStatus } from '../state/importStatus';
import { isActive, isOver, type OpenPage, type QueueEntry } from '../state/jobQueue';
import { shownJobName, useJobSites } from '../state/jobSites';
import { JOB_STATUS_WORDS, diagnosticsLines, sitesList, type JobSite } from '../state/jobWords';
import { openSiteRules, showLibraryAdd } from '../state/libraryView';
import { downloadLabel, gameTitle, runDone, sessionRun, videosNowText } from '../state/nowLine';
import { WAY_WORDS, atOnceWords, hostOf, pauseWords, useSiteFacts } from '../state/siteFacts';
import { useAtlas } from '../state/store';
import { stopVideos, useVideoImport, videosGoing } from '../state/videoImport';
import { stoppedWithLeft, usePageVideos, type PageVideoJob } from '../state/pageVideos';
import { ProblemReportButton } from '../components/ProblemReport';
import { JobTitle } from './JobTitle';
import { PageVideoDone, PageVideoRow } from './PageVideoRow';
import { useTick, type ShownState } from './shown';
import { Chip, Code, Heading, InfoTip, ProgressBar, Ring, Seg, StateChip } from './ui';

/**
 * Downloads, as a screen of its own: what runs now, what needs the person,
 * what is next and what is done today. Jobs are sorted by site, because
 * that is how they run: different sites side by side, the jobs of one site
 * one after another (`state/jobQueue.ts`). A running job shows a row for
 * each page it has open (a reader, or a window of this app), with its
 * counts on one line. Saved jobs wait under "Not started" until the person
 * starts them; the downloads of map images and pictures are listed with
 * their game's site.
 */

const count = (value: number) => numberFormat.format(value);
const plural = (value: number, one: string, many: string) =>
  `${count(value)} ${value === 1 ? one : many}`;

/** The address without its site, for a row of a reader. */
function pathOf(url: string): string {
  try {
    const at = new URL(url);
    return `${at.pathname}${at.search}` || '/';
  } catch {
    return url;
  }
}

/** The state shown for a job of the queue. */
function shownState(status: QueueEntry['status']): ShownState {
  if (status === 'needs-you') return 'needs-you';
  if (status === 'running' || status === 'pausing') return 'reading';
  if (status === 'done') return 'finished';
  if (status === 'stopped' || status === 'failed') return 'stopped';
  return 'waiting';
}

/** One site's jobs, as a band. */
interface Band {
  host: string;
  /** An address on the site, to read its limits by. */
  address: string | null;
  /** The session of the steps of adding, when it reads this site. */
  session: RunState | null;
  queued: { job: ImportJob; entry: QueueEntry }[];
  downloads: JobEntry[];
  /** The downloads of the videos games' pages show, by the site of the game's pages. */
  pageVideos: PageVideoJob[];
}

const OTHER = 'This computer';

export function DownloadsScreen() {
  const jobs = useImportJobs((s) => s.jobs);
  const loaded = useImportJobs((s) => s.loaded);
  const queue = useImportJobs((s) => s.queue);
  const downloads = useDownloadsView((s) => s.jobs);
  const pending = useDownloadsView((s) => s.pending);
  const phase = useImport((s) => s.phase);
  const packs = useAtlas((s) => s.library?.packs);
  const videos = useVideoImport((v) => (videosGoing(v) ? v : null));
  const pageVideoJobs = usePageVideos((s) => s.jobs);
  const status = useImportStatus();
  const atOnce = useAdding((s) => usedAdding(s).jobsAtOnce);
  const [view, setView] = useState<'sites' | 'list'>('sites');
  useEffect(() => {
    void loadJobs();
    void loadAddingDefaults();
  }, []);

  const session = sessionRun(phase);
  const sessionStopped =
    phase.kind === 'run' &&
    phase.run.status === 'stopped' &&
    (phase.run.stopReason === 'refused' || phase.run.stopReason === 'no-data')
      ? phase.run.stopReason
      : null;
  const browsing = phase.kind === 'browse' && !phase.ended ? phase : null;

  // Which import a job or a download belongs to: by the pages each game was made from.
  const packOfPage = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const pack of packs ?? []) {
      for (const page of pack.pages ?? []) byKey.set(pageKey(page.url), pack.id);
    }
    return byKey;
  }, [packs]);
  const siteOfPack = useMemo(() => {
    const byId = new Map<string, string>();
    for (const pack of packs ?? []) {
      const first = pack.pages?.[0]?.url;
      if (first) byId.set(pack.id, first);
    }
    return byId;
  }, [packs]);
  const packOfJob = (job: ImportJob): string | null => {
    if (job.what.kind !== 'pages') return null;
    for (const page of job.what.pages) {
      const id = packOfPage.get(pageKey(page.url));
      if (id) return id;
    }
    return null;
  };

  const started = queue.flatMap((entry) => {
    const job = jobs.find((one) => one.id === entry.id);
    return job && !isOver(entry.status) ? [{ job, entry }] : [];
  });
  const over = queue.flatMap((entry) => {
    const job = jobs.find((one) => one.id === entry.id);
    return job && isOver(entry.status) ? [{ job, entry }] : [];
  });
  const notQueued = jobs.filter((job) => !queue.some((entry) => entry.id === job.id));
  // Those Atlas was running when it closed, in the order they had, then those never started.
  const interrupted = notQueued
    .filter((job) => job.interrupted !== undefined)
    .sort((a, b) => (a.interrupted ?? 0) - (b.interrupted ?? 0));
  const saved = notQueued.filter((job) => job.interrupted === undefined);
  const live = downloads.filter(
    (entry) => entry.job.state !== 'done' && entry.job.state !== 'cancelled',
  );
  const today = downloads.filter(
    (entry) => (entry.job.state === 'done' || entry.job.state === 'cancelled') && endedToday(entry),
  );
  // A job the person stopped with videos left stays listed, with "Download the rest", until removed.
  const pageVideosLive = pageVideoJobs.filter(
    (job) => job.state !== 'done' || stoppedWithLeft(job),
  );
  const pageVideosToday = pageVideoJobs.filter(
    (job) =>
      job.state === 'done' &&
      !stoppedWithLeft(job) &&
      job.finishedAt !== undefined &&
      new Date(job.finishedAt).toDateString() === new Date().toDateString(),
  );

  const bands = useMemo(() => {
    const byHost = new Map<string, Band>();
    const band = (address: string | null, name?: string): Band => {
      const host = name ?? (address ? hostOf(address) : OTHER);
      let found = byHost.get(host);
      if (!found) {
        found = { host, address, session: null, queued: [], downloads: [], pageVideos: [] };
        byHost.set(host, found);
      }
      return found;
    };
    if (session) band(session.pages[0]?.url ?? null).session = session;
    for (const one of started) {
      const address =
        one.job.what.kind === 'pages'
          ? (one.job.what.pages[0]?.url ?? null)
          : one.job.what.catalogue;
      band(address, address ? undefined : one.entry.site).queued.push(one);
    }
    for (const entry of live) band(siteOfPack.get(entry.packId) ?? null).downloads.push(entry);
    for (const job of pageVideosLive) band(job.page).pageVideos.push(job);
    return view === 'sites'
      ? [...byHost.values()]
      : byHost.size > 0
        ? [
            {
              host: 'All jobs',
              address: null,
              session,
              queued: started,
              downloads: live,
              pageVideos: pageVideosLive,
            } satisfies Band,
          ]
        : [];
    // The lists are made anew with every change of what they are made from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, queue, jobs, downloads, siteOfPack, view, pageVideoJobs]);

  const moving =
    session !== null ||
    started.some(({ entry }) => entry.status !== 'paused') ||
    live.some(
      (entry) =>
        entry.job.state === 'running' ||
        entry.job.state === 'queued' ||
        entry.job.state === 'waiting',
    ) ||
    pageVideosLive.some((job) => job.state === 'running' || job.state === 'queued');
  const nothing =
    bands.length === 0 &&
    saved.length === 0 &&
    over.length === 0 &&
    today.length === 0 &&
    pageVideosToday.length === 0 &&
    !videos &&
    !browsing &&
    !sessionStopped;
  const doneToday =
    today.length +
    pageVideosToday.length +
    over.filter(({ entry }) => entry.status === 'done').length;

  return (
    <section className="downloads-screen" aria-label="Downloads" data-testid="downloads-panel">
      <header className="page-head">
        <Heading level={1}>Downloads</Heading>
        <div className="page-head-actions">
          <Seg
            label="How the jobs are listed"
            testId="downloads-view"
            value={view}
            onChange={setView}
            choices={[
              { id: 'sites', label: 'By site', testId: 'downloads-view-sites' },
              { id: 'list', label: 'One list', testId: 'downloads-view-list' },
            ]}
          />
          <button
            type="button"
            className="button"
            data-testid="check-all-games"
            title="Asks the site of each wiki and guide which pages changed, and reads only those and the new ones: one job for each site"
            onClick={() => void checkForChanges()}
          >
            <UiIcon name="search" size={16} />
            Check all my games
          </button>
          <button
            type="button"
            className="button"
            data-testid="pause-everything"
            disabled={pending || !moving}
            title="Pauses every download and every job, and stops reading pages after the page open now"
            onClick={() => {
              for (const { entry } of started) {
                if (entry.status !== 'paused' && entry.status !== 'pausing') pauseJob(entry.id);
              }
              void pauseEverything();
            }}
          >
            <UiIcon name="pause" size={16} />
            Pause everything
          </button>
        </div>
      </header>
      <div className="page-body downloads-body">
        <div className="downloads-tiles">
          <div className="downloads-tile" data-testid="downloads-tile-reading">
            <Ring
              share={status.reading + status.downloading > 0 ? 0.7 : 0}
              state={status.reading + status.downloading > 0 ? 'reading' : 'waiting'}
              size={40}
              label={`${status.reading + status.downloading} running now`}
            />
            <span className="imp-stat">
              <strong>{status.reading + status.downloading}</strong>
              <span>Running now</span>
            </span>
          </div>
          <div
            className={
              status.needsYou > 0 ? 'downloads-tile downloads-tile-need' : 'downloads-tile'
            }
            data-testid="downloads-tile-needs-you"
          >
            <UiIcon name="user" size={22} />
            <span className="imp-stat">
              <strong>{status.needsYou}</strong>
              <span>Needs you</span>
            </span>
          </div>
          <div className="downloads-tile" data-testid="downloads-tile-next">
            <UiIcon name="numbered" size={22} />
            <span className="imp-stat">
              <strong>{status.waiting}</strong>
              <span>Next</span>
            </span>
          </div>
          <div className="downloads-tile" data-testid="downloads-tile-done">
            <UiIcon name="check" size={22} />
            <span className="imp-stat">
              <strong>{doneToday}</strong>
              <span>Done today</span>
            </span>
          </div>
          <p className="downloads-rule muted" data-testid="downloads-jobs-summary">
            Different sites run side by side. Jobs on one site wait their turn.
            <InfoTip label="How jobs run" testId="downloads-rule-info">
              <p>
                Up to {atOnce} jobs on different sites run at the same time. Settings, Adding,
                changes that number.
              </p>
              <p>
                Jobs on one site run one after another, with the site’s pause between them. Each
                site’s rules file sets how many of its pages are read at once, and the pause between
                them.
              </p>
              <p>
                A job whose page waits for you in its window shows Needs you. It does not hold up
                the jobs of other sites.
              </p>
              <p>One download of map images or pictures runs at a time, in the order listed.</p>
            </InfoTip>
          </p>
        </div>
        <div className="downloads-columns">
          <div className="downloads-main">
            {browsing ? <BrowseStrip phase={browsing} testId="downloads-browsing" /> : null}
            {nothing ? (
              <div className="imp-empty" data-testid="downloads-empty">
                <p>Nothing is being read, nothing waits its turn, and nothing was done today.</p>
                <button type="button" className="button button-primary" onClick={showLibraryAdd}>
                  <UiIcon name="plus" size={16} />
                  Add a map, wiki or guide
                </button>
              </div>
            ) : null}
            {videos ? (
              <section className="downloads-band" data-testid="downloads-videos">
                <div className="downloads-job">
                  <div className="downloads-job-head">
                    <strong className="imp-grow">{videosNowText(videos).text}</strong>
                    <ProgressBar share={videosNowText(videos).share} label="Videos downloaded" />
                    <button
                      type="button"
                      className="button button-small"
                      data-testid="strip-videos-stop"
                      disabled={videos.stopRequested}
                      title="Stops the video being downloaded; the videos kept so far are saved"
                      onClick={stopVideos}
                    >
                      Stop the videos
                    </button>
                  </div>
                </div>
              </section>
            ) : null}
            {sessionStopped ? (
              <section
                className="downloads-band downloads-band-need"
                data-testid="downloads-needs-you"
              >
                <div className="imp-note" role="status">
                  <UiIcon name="user" size={18} />
                  <span className="imp-note-text">
                    <strong>Reading pages stopped.</strong> {stopReasonText(sessionStopped)}
                  </span>
                  <button type="button" className="button button-need" onClick={showLibraryAdd}>
                    See the pages
                  </button>
                </div>
              </section>
            ) : null}
            {bands.map((band) => (
              <SiteBand
                key={band.host}
                band={band}
                queue={queue}
                packOfJob={packOfJob}
                plain={view === 'list'}
              />
            ))}
            {loaded && interrupted.length > 0 ? (
              <section
                className="downloads-band downloads-band-need"
                aria-label="Interrupted"
                data-testid="downloads-interrupted"
              >
                <header className="downloads-band-head">
                  <UiIcon name="pause" size={18} />
                  <Heading
                    level={2}
                    line="Atlas closed while these jobs ran or waited their turn. The pages they read are kept: Resume reads the rest."
                  >
                    Interrupted
                  </Heading>
                  <span className="imp-grow" />
                  {interrupted.length > 1 ? (
                    <button
                      type="button"
                      className="button button-small button-primary"
                      data-testid="downloads-resume-all"
                      onClick={() => void resumeAllInterrupted()}
                    >
                      Resume them all
                    </button>
                  ) : null}
                </header>
                <ul className="downloads-rows">
                  {interrupted.map((job) => (
                    <JobItem
                      key={job.id}
                      job={job}
                      entry={null}
                      ahead={0}
                      order={null}
                      packId={packOfJob(job)}
                    />
                  ))}
                </ul>
              </section>
            ) : null}
            {loaded && saved.length > 0 ? (
              <section
                className="downloads-band"
                aria-label="Not started"
                data-testid="downloads-saved-jobs"
              >
                <header className="downloads-band-head">
                  <UiIcon name="save" size={18} />
                  <Heading level={2} line="Saved jobs. Nothing is read until you press Start.">
                    Not started
                  </Heading>
                </header>
                <ul className="downloads-rows">
                  {saved.map((job, index) => (
                    <JobItem
                      key={job.id}
                      job={job}
                      entry={null}
                      ahead={0}
                      order={index + 1}
                      packId={packOfJob(job)}
                    />
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
          <aside className="downloads-side" aria-label="Done today">
            <section className="imp-card" data-testid="downloads-today">
              <div className="imp-row">
                <Heading level={2}>Done today</Heading>
                <span className="imp-grow" />
                <button
                  type="button"
                  className="link-button"
                  data-testid="downloads-open-log"
                  onClick={() => {
                    openActivityLog();
                  }}
                >
                  Activity log
                </button>
              </div>
              {over.length + today.length + pageVideosToday.length === 0 ? (
                <p className="muted">Nothing yet today.</p>
              ) : (
                <ul className="downloads-done">
                  {over.map(({ job, entry }) => (
                    <DoneJob key={job.id} job={job} entry={entry} packId={packOfJob(job)} />
                  ))}
                  {today.map((entry) => (
                    <li
                      key={entry.key}
                      className="downloads-done-row"
                      data-testid="downloads-job"
                      data-key={entry.key}
                      data-state={entry.job.state}
                    >
                      <UiIcon name={entry.job.state === 'done' ? 'check' : 'pause'} size={16} />
                      <span className="imp-grow">
                        <JobTitle packId={entry.packId} tab="pictures">
                          {gameTitle(entry)}
                        </JobTitle>{' '}
                        <span className="muted">{downloadLabel(entry)}</span>
                        <span className="downloads-done-line muted">
                          {entry.job.state === 'cancelled'
                            ? `Stopped, ${count(entry.job.saved)} kept`
                            : `${count(entry.job.saved)} downloaded${entry.job.bytes ? `, ${formatBytes(entry.job.bytes)}` : ''}`}
                          {entry.kind !== 'images' && entry.job.failed > 0
                            ? `, ${count(entry.job.failed)} could not be kept`
                            : ''}
                        </span>
                        {entry.kind === 'photos' ? (
                          <PictureFailures packId={entry.packId} job={entry.job} />
                        ) : null}
                      </span>
                    </li>
                  ))}
                  {pageVideosToday.map((job) => (
                    <PageVideoDone key={job.id} job={job} />
                  ))}
                </ul>
              )}
            </section>
          </aside>
        </div>
      </div>
    </section>
  );
}

/** One site: its limits from its rules file, the job running on it, and those that wait for it. */
function SiteBand({
  band,
  queue,
  packOfJob,
  plain,
}: {
  band: Band;
  queue: readonly QueueEntry[];
  packOfJob: (job: ImportJob) => string | null;
  /** "One list": no site head. */
  plain: boolean;
}) {
  const facts = useSiteFacts(plain ? null : band.address);
  const needs =
    (band.session !== null && waitingForPerson(band.session)) ||
    band.queued.some(({ entry }) => entry.status === 'needs-you') ||
    band.downloads.some((entry) => entry.job.state === 'stopped') ||
    band.pageVideos.some((job) => job.state === 'stopped');
  const reads =
    band.session !== null ||
    band.queued.some(({ entry }) => isActive(entry.status)) ||
    band.downloads.some((entry) => entry.job.state === 'running') ||
    band.pageVideos.some((job) => job.state === 'running');
  const state: ShownState = needs ? 'needs-you' : reads ? 'reading' : 'waiting';
  const waitingJobs = band.queued.filter(({ entry }) => !isActive(entry.status));
  const waitingDownloads = band.downloads.filter((entry) => entry.job.state !== 'running');
  const waitingVideos = band.pageVideos.filter((job) => job.state !== 'running');
  let order = 0;
  return (
    <section
      className={needs ? 'downloads-band downloads-band-need' : 'downloads-band'}
      aria-label={band.host}
      data-testid="downloads-site"
      data-site={band.host}
      data-state={state}
    >
      <header className="downloads-band-head">
        {plain ? (
          <Heading level={2}>{band.host}</Heading>
        ) : (
          <>
            <span className="downloads-site-letter" aria-hidden="true">
              {(facts?.title ?? band.host).charAt(0).toUpperCase()}
            </span>
            <Heading level={2} line={facts && facts.title !== band.host ? band.host : undefined}>
              {facts?.title ?? band.host}
            </Heading>
            {facts ? (
              <>
                <Chip testId="downloads-site-way">{WAY_WORDS[facts.way]}</Chip>
                <Chip testId="downloads-site-at-once">{atOnceWords(facts)}</Chip>
                <Chip testId="downloads-site-pause">{pauseWords(facts.pauseMs)}</Chip>
              </>
            ) : null}
            {__ATLAS_DOWNLOADS__ && band.address ? (
              <button
                type="button"
                className="icon-button downloads-site-settings"
                aria-label={`Site rules of ${facts?.title ?? band.host}`}
                title="Opens this site’s rules file in Site rules"
                data-testid="downloads-site-settings"
                onClick={() => {
                  openSiteRules(band.host);
                }}
              >
                <UiIcon name="filters" size={16} />
              </button>
            ) : null}
          </>
        )}
        <span className="imp-grow" />
        <StateChip state={state} testId="downloads-site-state" />
      </header>
      {band.session ? (
        <SessionRow
          run={band.session}
          window={facts?.way === 'window'}
          atOnce={facts?.atOnce ?? null}
          pauseMs={facts?.pauseMs ?? null}
        />
      ) : null}
      <ul className="downloads-rows" data-testid="downloads-now">
        {band.queued
          .filter(({ entry }) => isActive(entry.status))
          .map(({ job, entry }) => (
            <JobItem
              key={job.id}
              job={job}
              entry={entry}
              ahead={0}
              order={null}
              packId={packOfJob(job)}
              window={facts?.way === 'window'}
              atOnce={facts?.atOnce ?? null}
              pauseMs={facts?.pauseMs ?? null}
            />
          ))}
        {band.downloads
          .filter((entry) => entry.job.state === 'running')
          .map((entry) => (
            <DownloadItem key={entry.key} entry={entry} order={null} queued={[]} />
          ))}
        {band.pageVideos
          .filter((job) => job.state === 'running')
          .map((job) => (
            <PageVideoRow key={job.id} job={job} order={null} />
          ))}
      </ul>
      {waitingJobs.length + waitingDownloads.length + waitingVideos.length > 0 ? (
        <ol className="downloads-rows downloads-rows-waiting" data-testid="downloads-next">
          {waitingJobs.map(({ job, entry }) => (
            <JobItem
              key={job.id}
              job={job}
              entry={entry}
              order={++order}
              packId={packOfJob(job)}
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
          {waitingDownloads.map((entry) => (
            <DownloadItem
              key={entry.key}
              entry={entry}
              order={++order}
              queued={waitingDownloads.filter((one) => one.job.state === 'queued')}
            />
          ))}
          {waitingVideos.map((job) => (
            <PageVideoRow key={job.id} job={job} order={++order} />
          ))}
        </ol>
      ) : null}
    </section>
  );
}

/**
 * The rows of a job's windows (or readers): one for each page its site's
 * rules file lets it read at once, from the start of the job to its end,
 * whether a page is open in it or not (see `windowRows.ts`), in a group
 * that folds, as the person left it for that job.
 */
export function ReaderRows({
  pages,
  window,
  lastStatus,
  slots,
  pauseMs,
  foldKey,
  done,
}: {
  pages: readonly OpenPage[];
  window: boolean;
  lastStatus: number | null;
  /** How many pages its site's rules file lets it read at once. */
  slots: number;
  /** The site's pause between pages, when known (ms). */
  pauseMs: number | null;
  /** The job (or session) the group is of, for whether it is folded. */
  foldKey: string;
  /** How many pages it has read: a page read by itself may open and end between two looks. */
  done: number;
}) {
  const now = useTick(true, 500);
  const count = Math.max(1, slots);
  const [placed, setPlaced] = useState(() => ({
    pages,
    count,
    done,
    rows: placeWindowRows([], pages, count, now),
  }));
  let rows = placed.rows;
  if (placed.pages !== pages || placed.count !== count || placed.done !== done) {
    rows = placeWindowRows(placed.rows, pages, count, now, Math.max(0, done - placed.done));
    setPlaced({ pages, count, done, rows });
  }
  const [open, setOpen] = useState(() => !windowsFolded(foldKey));
  const name = window ? 'Window' : 'Reader';
  return (
    <details
      className="downloads-readers-group"
      data-testid="downloads-readers"
      open={open}
      onToggle={(event) => {
        const on = event.currentTarget.open;
        setOpen(on);
        setWindowsFolded(foldKey, !on);
      }}
    >
      <summary data-testid="downloads-readers-fold">
        {window ? 'Windows' : 'Readers'} ({rows.length.toLocaleString('en')})
      </summary>
      <ul className="downloads-readers">
        {rows.map((row, index) => {
          const page = row.page;
          return (
            <li
              key={index}
              className="downloads-reader"
              data-testid="downloads-reader"
              data-state={page ? (page.waiting ? 'waiting' : 'open') : 'free'}
              data-waiting={page?.waiting ?? false}
            >
              <Chip tone={page ? (page.waiting ? 'need' : 'accent') : undefined}>
                <UiIcon name="layout" size={14} />
                {name} {index + 1}
              </Chip>
              {page ? (
                <span className="imp-mono downloads-reader-path" title={page.url}>
                  {pathOf(page.url)}
                </span>
              ) : (
                <span className="muted downloads-reader-path" data-testid="downloads-reader-free">
                  {freeRowWords(row, pauseMs, now)}
                </span>
              )}
              <span className="muted downloads-reader-time">
                {page
                  ? page.waiting
                    ? 'waits for you'
                    : `${(Math.max(0, now - page.since) / 1000).toLocaleString('en', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} s`
                  : ''}
              </span>
              {page && index === 0 && lastStatus !== null ? (
                <Code>{lastStatus}</Code>
              ) : (
                <Code>
                  <span aria-hidden="true">…</span>
                  <span className="visually-hidden">no answer yet</span>
                </Code>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/**
 * A page that waits in its window: the window wants the person's
 * attention, and "Show its window" brings it to the front. Neutral: it
 * never says what the page shows, only what its reader or the window said
 * (`why`, in their own words), when they said something.
 */
function WaitingNote({ why }: { why: string | null }) {
  return (
    <>
      The page’s window wants attention: press Show its window.{why ? ` ${why}` : ''} Whatever the
      page shows, this app never answers it for you.
    </>
  );
}

/** "Show its window": brings the page window of a job (or of the session shown) to the front. */
function ShowWindow({ show, testId }: { show: () => void; testId: string }) {
  return (
    <button type="button" className="button button-small" data-testid={testId} onClick={show}>
      Show its window
    </button>
  );
}

/** The session of the steps of adding, reading pages now. */
function SessionRow({
  run,
  window,
  atOnce,
  pauseMs,
}: {
  run: RunState;
  window: boolean;
  atOnce: number | null;
  pauseMs: number | null;
}) {
  const done = runDone(run);
  const total = run.pages.length;
  const found = foundText(run);
  const needs = waitingForPerson(run);
  const open = run.pages.flatMap((page): OpenPage[] =>
    page.state.kind === 'open'
      ? [{ url: page.url, since: page.state.startedAt, waiting: page.state.attention === true }]
      : [],
  );
  return (
    <div className="downloads-job" data-kind="pages" data-testid="downloads-session">
      <div className="downloads-job-head">
        <strong>The pages you are adding: {plural(total, 'page', 'pages')}</strong>
        <span className="muted">
          {count(Math.min(done + (run.status === 'running' ? 1 : 0), total))} of {count(total)}
        </span>
        <ProgressBar
          share={done / Math.max(1, total)}
          state={needs ? 'needs-you' : 'reading'}
          label={`${done} of ${total} pages read`}
        />
        <button
          type="button"
          className="button button-small"
          data-testid="library-strip-stop"
          disabled={run.stopRequested}
          title="Stops after the page that is open now; what was read is kept"
          onClick={stopRun}
        >
          <UiIcon name="pause" size={14} />
          {run.stopRequested ? 'Stopping after this page' : 'Stop after this page'}
        </button>
        <button type="button" className="link-button" onClick={showLibraryAdd}>
          See the pages
        </button>
      </div>
      {found ? <p className="downloads-diagnostics muted">{found}</p> : null}
      {needs ? (
        <div className="imp-note" role="status" data-testid="downloads-session-needs-you">
          <UiIcon name="user" size={18} />
          <span className="imp-note-text">
            <WaitingNote why={runWhyItWaits(run)} />
          </span>
          <ShowWindow
            testId="downloads-session-show-window"
            show={() => {
              void showSessionWindow();
            }}
          />
        </div>
      ) : null}
      <ReaderRows
        pages={open}
        window={window}
        lastStatus={null}
        slots={atOnce ?? 1}
        pauseMs={pauseMs}
        foldKey="session"
        done={done}
      />
    </div>
  );
}

/** Whether the last session of a job stopped short (the site refused, or it was stopped). */
function jobStopped(job: ImportJob): boolean {
  return (
    (job.left !== undefined && job.left.length > 0) ||
    (job.last !== undefined &&
      /\b(stopped|refused|could not|cannot|not added|not run|held)\b/iu.test(job.last.text))
  );
}

/** A job: running with its readers and counts, waiting with its place, or saved and not started. */
function JobItem({
  job,
  entry,
  ahead,
  order,
  packId,
  window = false,
  atOnce = null,
  pauseMs = null,
}: {
  job: ImportJob;
  entry: QueueEntry | null;
  ahead: number;
  /** Its place among those that wait; null for a job that runs. */
  order: number | null;
  packId: string | null;
  window?: boolean;
  atOnce?: number | null;
  /** The site's pause between pages (ms), when its rules file is known. */
  pauseMs?: number | null;
}) {
  const status = entry?.status ?? null;
  const active = status !== null && isActive(status);
  const inQueue = status === 'queued' || status === 'paused' || active;
  const [more, setMore] = useState(false);
  const [editing, setEditing] = useState<'name' | 'what' | null>(null);
  const [removing, setRemoving] = useState(false);
  const [person, setPerson] = useState<string | null>(null);
  const autoPack = useAdding((s) => job.autoPack ?? usedAdding(s).autoPack);
  useEffect(() => {
    let live = true;
    whyJobNeedsPerson(job.what).then(
      (why) => {
        if (live) setPerson(why);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [job.what]);
  const d = entry?.diagnostics ?? null;
  const lines = entry
    ? diagnosticsLines(entry, ahead, job.what.kind === 'games' ? 'game' : 'page')
    : [];
  const left =
    d?.pagesPerMinute && d.pagesFound > d.pagesDone
      ? roughDuration(((d.pagesFound - d.pagesDone) / d.pagesPerMinute) * 60)
      : null;
  const answers = d ? Object.entries(d.answers).sort(([a], [b]) => a.localeCompare(b)) : [];
  const failedCount = job.failed?.length ?? 0;
  const sites = useJobSites(job.what);
  const name = shownJobName(job, sites);
  const several = sites !== null && sites.length > 1;
  return (
    <li
      className={active ? 'downloads-job' : 'downloads-job downloads-job-waiting'}
      data-testid="saved-job"
      data-id={job.id}
      data-state={status ?? 'idle'}
    >
      <div className="downloads-job-head">
        {order !== null ? (
          <span className="downloads-order" aria-label={`Number ${order}`}>
            {order}
          </span>
        ) : null}
        {editing === 'name' ? (
          <RenameJob
            job={job}
            shown={name}
            onDone={() => {
              setEditing(null);
            }}
          />
        ) : (
          <JobTitle
            packId={packId}
            testId="saved-job-name"
            about={several ? sitesList(sites).join('\n') : undefined}
            otherwise={() => {
              setMore(true);
            }}
          >
            {name}
          </JobTitle>
        )}
        {active && d && d.pagesFound > 0 ? (
          <>
            <span className="muted">
              {count(d.pagesDone)} of {count(d.pagesFound)}
            </span>
            <ProgressBar
              share={d.pagesDone / Math.max(1, d.pagesFound)}
              state={status === 'needs-you' ? 'needs-you' : 'reading'}
              label={`${d.pagesDone} of ${d.pagesFound} read`}
            />
            {/* Room kept for it from the start, so the buttons beside it do not move once it is known. */}
            <span className="muted downloads-job-left" data-testid="saved-job-left">
              {left ? `${left} left` : ''}
            </span>
          </>
        ) : (
          <span className="imp-grow" />
        )}
        {status && !active ? (
          <span className="muted" data-testid="saved-job-status">
            {status === 'queued' && ahead > 0 ? 'Waits for this site' : JOB_STATUS_WORDS[status]}
          </span>
        ) : status ? (
          <span className="visually-hidden" data-testid="saved-job-status">
            {JOB_STATUS_WORDS[status]}
          </span>
        ) : null}
        {!inQueue ? (
          <button
            type="button"
            className="button button-small"
            data-testid="saved-job-start"
            disabled={person !== null}
            title={
              job.interrupted !== undefined
                ? 'Puts it back in the queue: it reads the pages it had left'
                : 'Puts it in the queue: it starts when its site and the jobs at once allow'
            }
            onClick={() => void startJob(job.id)}
          >
            <UiIcon name="play" size={14} />
            {job.interrupted !== undefined ? 'Resume' : 'Start'}
          </button>
        ) : null}
        {!inQueue && failedCount > 0 ? (
          <button
            type="button"
            className="button button-small"
            data-testid="saved-job-read-failed"
            disabled={person !== null}
            onClick={() => void readFailedAgain(job.id)}
          >
            {readFailedWords(job)}
          </button>
        ) : null}
        {status === 'queued' || status === 'paused' ? (
          <button
            type="button"
            className="button button-small"
            data-testid="saved-job-start-now"
            title="Starts it now, even beyond the jobs at once. A job of its own site still goes first"
            onClick={() => void startJobNow(job.id)}
          >
            <UiIcon name="play" size={14} />
            Start now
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
        {status === 'running' || status === 'needs-you' || status === 'queued' ? (
          <button
            type="button"
            className="button button-small"
            data-testid="saved-job-pause"
            title="Stops after the pages being read. The pages left are kept for Resume"
            onClick={() => {
              pauseJob(job.id);
            }}
          >
            <UiIcon name="pause" size={14} />
            {active ? 'Stop after this page' : 'Pause'}
          </button>
        ) : null}
        {status === 'queued' || status === 'paused' ? (
          <>
            <button
              type="button"
              className="icon-button"
              data-testid="saved-job-up"
              aria-label={`Move ${name} earlier`}
              title="Earlier"
              onClick={() => {
                moveJob(job.id, -1);
              }}
            >
              <UiIcon name="arrowUp" size={16} />
            </button>
            <button
              type="button"
              className="icon-button"
              data-testid="saved-job-down"
              aria-label={`Move ${name} later`}
              title="Later"
              onClick={() => {
                moveJob(job.id, 1);
              }}
            >
              <UiIcon name="arrowDown" size={16} />
            </button>
          </>
        ) : null}
        <button
          type="button"
          className="icon-button"
          aria-expanded={more}
          aria-label={`More about ${name}`}
          title="What it reads, its choices, Rename, Change and Remove"
          data-testid="saved-job-more"
          onClick={() => {
            setMore(!more);
          }}
        >
          <UiIcon name="more" size={16} />
        </button>
      </div>
      {active && d ? (
        <p className="downloads-diagnostics muted" data-testid="saved-job-diagnostics">
          {d.pagesPerMinute !== null ? (
            <span>{d.pagesPerMinute.toLocaleString('en')} pages a minute</span>
          ) : null}
          {answers.length > 0 ? (
            <span className="downloads-answers">
              Answers:
              {answers.map(([code, times]) => (
                <span key={code}>
                  <Code>{code}</Code> {count(times)}
                </span>
              ))}
            </span>
          ) : d.lastStatus !== null ? (
            <span>
              Last answer: <Code>{d.lastStatus}</Code>
            </span>
          ) : null}
          {window ? (
            <span data-testid="saved-job-windows">
              Windows open: {d.windows}
              {atOnce ? ` of ${atOnce}` : ''}
            </span>
          ) : null}
          {d.step ? <span>{d.step}</span> : null}
        </p>
      ) : null}
      {status === 'needs-you' ? (
        <div className="imp-note" role="status" data-testid="saved-job-needs-you">
          <UiIcon name="user" size={18} />
          <span className="imp-note-text">
            <WaitingNote why={d?.openPages.find((page) => page.waiting)?.why ?? null} />
          </span>
          <ShowWindow
            testId="saved-job-show-window"
            show={() => {
              void showJobWindow(job.id);
            }}
          />
          <button
            type="button"
            className="button button-small"
            onClick={() => {
              pauseJob(job.id);
            }}
          >
            Stop this job
          </button>
        </div>
      ) : null}
      {active && d ? (
        <ReaderRows
          pages={d.openPages}
          window={window}
          lastStatus={d.lastStatus}
          slots={atOnce ?? 1}
          pauseMs={pauseMs}
          foldKey={job.id}
          done={d.pagesDone}
        />
      ) : null}
      {lines.length > 0 ? (
        <span
          className={active ? 'visually-hidden' : 'downloads-job-lines muted'}
          role="status"
          data-testid="saved-job-now"
        >
          {lines.map((line) => (
            <span key={line} className="saved-job-line">
              {line}
            </span>
          ))}
        </span>
      ) : null}
      {person ? (
        <p className="downloads-job-lines" data-testid="saved-job-person">
          It cannot run as a job. {person}
        </p>
      ) : null}
      {entry?.message && !active ? (
        <p className="downloads-job-lines muted" data-testid="saved-job-message">
          {entry.message}
        </p>
      ) : null}
      {!active || more ? (
        <p className="downloads-job-lines muted" data-testid="saved-job-text">
          {jobText(job.what, sites)}
          {job.left && job.left.length > 0 && !active
            ? ` ${count(job.left.length)} left from last time: it reads those when it runs again.`
            : ''}
        </p>
      ) : null}
      {job.interrupted !== undefined && !inQueue ? (
        <p className="downloads-job-lines" data-testid="saved-job-interrupted">
          {interruptedWords(job)}
        </p>
      ) : null}
      {failedCount > 0 && (more || !inQueue) && !active ? <FailedPages job={job} /> : null}
      {!inQueue && (failedCount > 0 || job.interrupted !== undefined || jobStopped(job)) ? (
        <div className="downloads-job-lines">
          <ProblemReportButton
            screen="Downloads"
            job={job}
            compact
            testId="saved-job-problem-report"
            game={
              packId
                ? {
                    packId,
                    title: job.name,
                    url: job.what.kind === 'pages' ? (job.what.pages[0]?.url ?? null) : null,
                    importerId: null,
                  }
                : null
            }
          />
        </div>
      ) : null}
      {more || editing === 'what' || removing ? (
        <div className="downloads-job-more" data-testid="saved-job-details">
          {several ? <JobSites sites={sites} /> : null}
          {job.last && !active ? (
            <p className="muted" data-testid="saved-job-last">
              Last session {localDate(job.last.at)}: {job.last.text}
            </p>
          ) : null}
          {entry && entry.diagnostics.errors.length > 0 ? (
            <details data-testid="saved-job-errors">
              <summary>{`What went wrong (${entry.diagnostics.errors.length})`}</summary>
              <ul>
                {entry.diagnostics.errors.map((error, index) => (
                  <li key={index}>{error}</li>
                ))}
              </ul>
            </details>
          ) : null}
          <div className="imp-row">
            {job.what.kind === 'pages' ? (
              <label>
                Also read{' '}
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
            <label className="checkbox-row">
              <input
                type="checkbox"
                data-testid="saved-job-autopack"
                checked={autoPack}
                disabled={active}
                onChange={(event) => {
                  setJobOptions(job.id, { autoPack: event.target.checked });
                }}
              />
              <span>Make a pack file when it is done</span>
            </label>
          </div>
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
            <div className="imp-row">
              {status === 'queued' || status === 'paused' ? (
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
            </div>
          )}
        </div>
      ) : null}
    </li>
  );
}

/** "Read the failed pages again", with how many. */
function readFailedWords(job: ImportJob): string {
  const failed = job.failed?.length ?? 0;
  return job.what.kind === 'games'
    ? `Read the failed games again (${count(failed)})`
    : `Read the failed pages again (${count(failed)})`;
}

/** What an interrupted job says: how far it got before Atlas closed. */
function interruptedWords(job: ImportJob): string {
  const what = job.what.kind === 'games' ? ['game', 'games'] : ['page', 'pages'];
  const [one, many] = what as [string, string];
  const got = job.progress
    ? ` It had read ${count(job.progress.done)} of ${plural(job.progress.found, one, many)}.`
    : '';
  const left =
    job.left && job.left.length > 0
      ? ` Resume reads the ${plural(job.left.length, one, many)} left.`
      : ' Resume starts it again.';
  return `Atlas closed before it was done.${got}${left}`;
}

/** The pages (games) a job could not read in its last sessions, and why. */
function FailedPages({ job }: { job: ImportJob }) {
  const failed = job.failed ?? [];
  const games = job.what.kind === 'games' ? job.what.games : [];
  const name = (item: string) => games.find((game) => game.id === item)?.name ?? item;
  return (
    <details className="downloads-job-lines" data-testid="saved-job-failed">
      <summary>
        {job.what.kind === 'games'
          ? `${plural(failed.length, 'game', 'games')} failed`
          : `${plural(failed.length, 'page', 'pages')} failed`}
      </summary>
      <ul>
        {failed.slice(0, 200).map((one) => (
          <li key={one.item}>
            {name(one.item)}: {one.message}
          </li>
        ))}
        {failed.length > 200 ? <li>…and {count(failed.length - 200)} more.</li> : null}
      </ul>
    </details>
  );
}

/** Every site (and game) a job of several reads, with its pages: under More, as under the pointer. */
function JobSites({ sites }: { sites: readonly JobSite[] }) {
  return (
    <ul className="downloads-job-sites muted" data-testid="saved-job-sites" aria-label="Its sites">
      {sitesList(sites).map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/** A job that is over, under "Done today": what it brought, and the way to its import. */
function DoneJob({
  job,
  entry,
  packId,
}: {
  job: ImportJob;
  entry: QueueEntry;
  packId: string | null;
}) {
  const state = shownState(entry.status);
  const packMade = (entry.message ?? '').includes('Pack file written');
  // A job with no import yet: its title shows what it read.
  const [more, setMore] = useState(false);
  const sites = useJobSites(job.what);
  const several = sites !== null && sites.length > 1;
  return (
    <li
      className="downloads-done-row"
      data-testid="saved-job"
      data-id={job.id}
      data-state={entry.status}
    >
      <UiIcon name={entry.status === 'done' ? 'check' : 'pause'} size={16} />
      <span className="imp-grow">
        <JobTitle
          packId={packId}
          testId="saved-job-name"
          about={several ? sitesList(sites).join('\n') : undefined}
          otherwise={() => {
            setMore(!more);
          }}
        >
          {shownJobName(job, sites)}
        </JobTitle>
        <span className="visually-hidden" data-testid="saved-job-status">
          {JOB_STATUS_WORDS[entry.status]}
        </span>
        {/* What its last session did is said once, by the line below, when both say the same. */}
        {entry.message && entry.message !== job.last?.text ? (
          <span className="downloads-done-line muted" data-testid="saved-job-message">
            {entry.message}
          </span>
        ) : null}
        {job.last ? (
          <span className="downloads-done-line muted" data-testid="saved-job-last">
            Last session {localDate(job.last.at)}: {job.last.text}
          </span>
        ) : null}
        {more ? (
          <span className="downloads-done-line muted" data-testid="saved-job-text">
            {jobText(job.what, sites)}
          </span>
        ) : null}
        {more && several
          ? sitesList(sites).map((line) => (
              <span key={line} className="downloads-done-line muted" data-testid="saved-job-site">
                {line}
              </span>
            ))
          : null}
        <span className="imp-row downloads-done-actions">
          {state !== 'finished' ? <StateChip state={state} /> : null}
          {packMade ? <Chip tone="ok">Pack file made</Chip> : null}
          {entry.status !== 'done' ? (
            <button
              type="button"
              className="link-button"
              data-testid="saved-job-start"
              onClick={() => void startJob(job.id)}
            >
              {job.left && job.left.length > 0
                ? `Read the other ${count(job.left.length)}`
                : 'Try it again'}
            </button>
          ) : null}
          {job.failed && job.failed.length > 0 ? (
            <button
              type="button"
              className="link-button"
              data-testid="saved-job-read-failed"
              onClick={() => void readFailedAgain(job.id)}
            >
              {readFailedWords(job)}
            </button>
          ) : null}
          <button
            type="button"
            className="link-button"
            data-testid="saved-job-unqueue"
            title="Back to Not started, to change or start again"
            onClick={() => {
              unqueueJob(job.id);
            }}
          >
            Keep for later
          </button>
        </span>
      </span>
    </li>
  );
}

/** A download of map images or pictures: running, waiting its turn, paused, or stopped. */
function DownloadItem({
  entry,
  order,
  queued,
}: {
  entry: JobEntry;
  order: number | null;
  /** The downloads waiting their turn here, in order, for Earlier and Later. */
  queued: readonly JobEntry[];
}) {
  const pending = useDownloadsView((s) => s.pending);
  const [cancelling, setCancelling] = useState(false);
  const { job } = entry;
  const what = downloadLabel(entry);
  const at = queued.indexOf(entry);
  return (
    <li
      className={job.state === 'running' ? 'downloads-job' : 'downloads-job downloads-job-waiting'}
      data-testid="downloads-job"
      data-key={entry.key}
      data-state={job.state}
    >
      <div className="downloads-job-head">
        {order !== null ? (
          <span className="downloads-order" aria-label={`Number ${order}`}>
            {order}
          </span>
        ) : null}
        <JobTitle packId={entry.packId} tab="pictures">
          {gameTitle(entry)}: {what.toLowerCase()}
        </JobTitle>
        {job.state === 'running' ? (
          <>
            <span className="muted" data-testid="downloads-job-count">
              {entry.kind !== 'images'
                ? picturesLine(job)
                : `${count(job.done)} of ${count(job.total)}`}
              , {downloadPercent(job)}%
            </span>
            <ProgressBar
              share={job.done / Math.max(1, job.total)}
              label={`${what} downloaded, ${downloadPercent(job)}%`}
            />
            {job.secondsLeft !== null ? (
              <span className="muted">{roughDuration(job.secondsLeft)} left</span>
            ) : null}
          </>
        ) : (
          <>
            <span className="imp-grow" />
            <span
              className={job.state === 'stopped' ? 'library-status-problem' : 'muted'}
              data-testid={job.state === 'stopped' ? 'downloads-reason' : undefined}
            >
              {job.state === 'paused'
                ? `Paused at ${downloadPercent(job)}%`
                : job.state === 'waiting'
                  ? 'Waits for another Atlas app on this computer'
                  : job.state === 'stopped'
                    ? (job.reason ?? 'It stopped.')
                    : 'Waits its turn'}
            </span>
          </>
        )}
        {cancelling ? (
          <span className="library-confirm-inline" role="group" aria-label="Stop the download?">
            <span>Stop it? What came so far is kept.</span>
            <button
              type="button"
              className="button button-small button-danger"
              data-testid="downloads-stop-confirm"
              disabled={pending}
              onClick={() => {
                setCancelling(false);
                void cancelDownload(entry);
              }}
            >
              Stop
            </button>
            <button
              type="button"
              className="button button-small"
              onClick={() => {
                setCancelling(false);
              }}
            >
              Cancel
            </button>
          </span>
        ) : (
          <>
            {job.state === 'running' ? (
              <button
                type="button"
                className="button button-small"
                data-testid="downloads-pause"
                disabled={pending}
                title="Holds the download where it is, to resume later"
                onClick={() => void pauseDownload(entry)}
              >
                <UiIcon name="pause" size={14} />
                Pause
              </button>
            ) : null}
            {job.state === 'paused' ? (
              <button
                type="button"
                className="button button-small button-primary"
                data-testid="downloads-resume"
                disabled={pending}
                title="Puts it back in line, at the end"
                onClick={() => void resumeDownload(entry)}
              >
                Resume
              </button>
            ) : null}
            {job.state === 'stopped' ? (
              <ProblemReportButton
                screen="Downloads"
                compact
                testId="downloads-problem-report"
                game={{
                  packId: entry.packId,
                  title: gameTitle(entry),
                  url: null,
                  importerId: null,
                }}
              />
            ) : null}
            {job.state === 'stopped' ? (
              <button
                type="button"
                className="button button-small button-need"
                data-testid="downloads-retry"
                disabled={pending}
                title="Starts the same download; only what is missing is fetched"
                onClick={() => void retryDownload(entry)}
              >
                Try again
              </button>
            ) : null}
            {job.state === 'queued' ? (
              <>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Move ${gameTitle(entry)} earlier`}
                  title="Earlier"
                  data-testid="downloads-earlier"
                  disabled={pending || at <= 0}
                  onClick={() => void moveDownload(entry, true)}
                >
                  <UiIcon name="arrowUp" size={16} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Move ${gameTitle(entry)} later`}
                  title="Later"
                  data-testid="downloads-later"
                  disabled={pending || at < 0 || at >= queued.length - 1}
                  onClick={() => void moveDownload(entry, false)}
                >
                  <UiIcon name="arrowDown" size={16} />
                </button>
              </>
            ) : null}
            {job.state !== 'stopped' ? (
              <button
                type="button"
                className="icon-button"
                aria-label={
                  job.state === 'running'
                    ? `Stop the download of ${gameTitle(entry)}`
                    : `Remove ${gameTitle(entry)} from the line`
                }
                title={
                  job.state === 'running'
                    ? 'Stop: ends it and keeps what came'
                    : 'Remove: takes it out of the line and keeps what it downloaded'
                }
                data-testid={job.state === 'running' ? 'downloads-stop' : 'downloads-remove'}
                onClick={() => {
                  setCancelling(true);
                }}
              >
                <UiIcon name="close" size={16} />
              </button>
            ) : null}
          </>
        )}
      </div>
      {entry.kind === 'photos' ? <PictureFailures packId={entry.packId} job={job} /> : null}
    </li>
  );
}
