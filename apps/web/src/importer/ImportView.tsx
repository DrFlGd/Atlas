import { useEffect, useId, useMemo, useState } from 'react';
import { displayTime, parseLogLine, type LogEntry } from '../activityLog';
import { DeleteImagesConfirm } from '../components/DeleteImagesConfirm';
import { DeletePackConfirm } from '../components/DeletePackConfirm';
import { ShowWithAnotherForm } from '../components/GameTitles';
import { TagsDialog } from '../components/GameListTools';
import { UiIcon } from '../components/icons';
import {
  CloseEditingConfirm,
  OpenForEditingConfirm,
  WritePackFileConfirm,
} from '../components/MadePackConfirm';
import { RestartWikiConfirm } from '../components/RestartWikiConfirm';
import { desktop } from '../desktop';
import { downloadsOffered, sitesOffered } from '../features';
import { ContentsCard, ImagesCard, MapIconsCard, PhotosCard } from '../library/GamePane';
import { MapNamesCard } from '../library/MapNamesCard';
import { MoreMenu, type MoreConfirm } from '../library/MoreMenu';
import { useUpdatable } from '../library/updatable';
import { WikiScreen } from '../library/WikiScreen';
import { openActivityLog } from '../state/activityLog';
import { notify } from '../state/actions';
import { KIND_LABEL, loadGameFacts, refreshChangedGames } from '../state/gameFacts';
import { useTitleOf } from '../state/gameGroups';
import { pauseJob } from '../state/importJobs';
import { readWikiPages, stopRun, wikiSourceOf, type WikiSource } from '../state/importing';
import { failuresByCode, liveWord } from '../state/importsView';
import { isActive, type OpenPage } from '../state/jobQueue';
import {
  setMoreOpen,
  showGame,
  showImportPane,
  showImportTab,
  useLibrary,
  type ImportTab,
} from '../state/libraryView';
import { openExport } from '../state/packFile';
import { REPORT_BUTTON, exportOfflineReport, reportSavedLine } from '../state/offlineReport';
import { pageKey } from '@atlas/importer-api';
import { atOnceWords, useSiteFacts } from '../state/siteFacts';
import { useAtlas } from '../state/store';
import { loadImportVideos, useImportVideoRows, videoCounts } from '../state/importVideos';
import { usePageVideos } from '../state/pageVideos';
import type { WikiFailure } from '../state/wikiNotes';
import { ReaderRows } from './DownloadsScreen';
import { ChangesCard } from './ChangesCard';
import { PreviousCopyCard, ProblemReportCard, StorageCard } from './SafetyCards';
import { SiteSettingsTab } from './SiteSettingsTab';
import { VideosTab } from './VideosTab';
import {
  Card,
  Chip,
  Code,
  Heading,
  ProgressBar,
  Ring,
  SplitBar,
  StageLine,
  StateChip,
  StateDot,
  Tabs,
  type Stage,
  type TabItem,
} from './ui';
import type { ImportRow } from './useImports';

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

/** "7 Dec 2026", from an ISO time; an empty text when there is none. */
function dayOf(iso: string | undefined): string {
  if (!iso) return '';
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? ''
    : at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The pages of a wiki that could not be read, of those its contents list. */
function failuresOf(row: ImportRow): WikiFailure[] {
  if (row.kind !== 'wiki' || !row.notes) return [];
  const read = new Set((row.pack.pages ?? []).map((page) => pageKey(page.url)));
  const listed = new Set(
    Object.values(row.notes.contents)
      .filter((contents) => contents.pages.some((page) => read.has(pageKey(page.url))))
      .flatMap((contents) => contents.pages.map((page) => pageKey(page.url))),
  );
  return Object.entries(row.notes.failed)
    .filter(([key]) => listed.has(key) && !read.has(key))
    .map(([, failure]) => failure);
}

/** The lines of the activity log that are about one import: they name its site or its game. */
function useActivity(row: ImportRow): LogEntry[] | null {
  const [entries, setEntries] = useState<LogEntry[] | null>(null);
  const state = row.live.state;
  useEffect(() => {
    let live = true;
    if (!desktop) return;
    desktop.activityLog.read().then(
      (log) => {
        if (!live) return;
        const host = row.host;
        const title = row.pack.title;
        setEntries(
          log.lines
            .map(parseLogLine)
            .filter(
              (entry) =>
                (entry.area === 'import' || entry.area === 'download') &&
                ((host !== null && entry.message.includes(host)) ||
                  entry.message.includes(title) ||
                  entry.message.includes(row.pack.id)),
            )
            .reverse(),
        );
      },
      () => {
        if (live) setEntries([]);
      },
    );
    return () => {
      live = false;
    };
    // Read again when its state changes: a session ended, or a download did.
  }, [row.host, row.pack.title, row.pack.id, state]);
  return entries;
}

/**
 * One import: its name and site at the top, and its tabs. Overview says
 * where it stands; Pages lists its pages to tick and read; Pictures holds
 * its downloads; Videos lists the videos its pages show, to download;
 * Site settings is the shortcut to its site's rules file; Activity lists
 * what the activity log says of it.
 */
export function ImportView({ row, rows }: { row: ImportRow; rows: readonly ImportRow[] }) {
  const { pack, kind, live } = row;
  const id = pack.id;
  const asked = useLibrary((s) => s.importTab);
  const sites = useAtlas((s) => __ATLAS_DOWNLOADS__ && sitesOffered(s));
  const downloads = useAtlas((s) => __ATLAS_DOWNLOADS__ && downloadsOffered(s));
  const library = useAtlas((s) => s.library);
  const shown = useAtlas((s) => s.game?.entry.id === id);
  const panelId = useId();
  const [wiki, setWiki] = useState<WikiSource | null>(null);
  const [pagesFilter, setPagesFilter] = useState<'failed' | null>(null);
  const activity = useActivity(row);
  const failures = useMemo(() => failuresOf(row), [row]);
  // The site as its rules file names it, where it has one that is on.
  const siteFacts = useSiteFacts(row.url);

  useEffect(() => {
    let current = true;
    void wikiSourceOf(id).then((source) => {
      if (current) setWiki(source);
    });
    return () => {
      current = false;
    };
  }, [id]);
  // Its facts in full (its pictures' and map images' plans too, which look at every file) when
  // it opens, when its Pictures are shown and when its session or job ends; while a job
  // writes to it, only its details, at most every few seconds (`refreshChangedGames`).
  const picturesShown = asked === 'pictures';
  useEffect(() => {
    void loadGameFacts(id, true);
  }, [id, picturesShown, live.state]);
  useEffect(() => {
    if (library) refreshChangedGames(library.packs, id);
  }, [id, library]);

  // "More": its menu opens here, under the button; what it asks first shows under the head.
  const more = useLibrary((s) => s.more);
  // What a row asked first, for the import it was asked on: another import asks nothing.
  const [moreAsked, setMoreAsked] = useState<{ id: string; what: MoreConfirm } | null>(null);
  const confirming = moreAsked?.id === id ? moreAsked.what : null;
  const updatable = useUpdatable();
  const busy = useAtlas((s) => s.library?.busy.includes(id) ?? false);
  const several = useAtlas((s) => s.catalog.length > 1);
  const group = useTitleOf(id);
  const closeConfirm = () => {
    setMoreAsked(null);
  };
  // Esc closes the menu, as it does in the Library.
  useEffect(() => {
    if (!more) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setMoreOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, [more]);

  const tab: ImportTab = asked === 'site' && !sites ? 'overview' : asked;
  // The videos its pages show, read from its files when it opens, when its Videos are shown,
  // when its session or job ends and when a video is kept (never from a site).
  const videoRows = useImportVideoRows(id);
  const videosShown = downloads && asked === 'videos';
  const keptVideos = usePageVideos((s) =>
    s.jobs
      .filter((job) => job.packId === id)
      .reduce((sum, job) => sum + job.items.filter((item) => item.state === 'kept').length, 0),
  );
  useEffect(() => {
    if (downloads) void loadImportVideos(id, pack.url);
  }, [id, pack.url, downloads, videosShown, live.state, keptVideos]);
  const pages = row.facts.pages;
  const photos = row.game?.photos ?? null;
  const warnings = activity?.filter((entry) => entry.level !== 'info').length ?? 0;
  const tabs: TabItem<ImportTab>[] = [
    { id: 'overview', label: 'Overview' },
    {
      id: 'pages',
      label: kind === 'wiki' ? 'Pages' : 'Maps',
      count:
        kind === 'wiki'
          ? (pages?.total ?? pack.pages?.length ?? 0).toLocaleString('en')
          : (row.game?.details?.contents.maps ?? pack.pages?.length ?? 0).toLocaleString('en'),
    },
    ...(downloads
      ? [
          {
            id: 'pictures' as const,
            label: 'Pictures',
            ...(photos && photos.total > 0
              ? {
                  count: `${(photos.total - photos.remaining).toLocaleString('en')} of ${photos.total.toLocaleString('en')}`,
                }
              : {}),
          },
        ]
      : []),
    ...(downloads
      ? [
          {
            id: 'videos' as const,
            label: 'Videos',
            ...(videoRows && videoRows.length > 0
              ? {
                  count: `${videoCounts(videoRows).kept.toLocaleString('en')} of ${videoRows.length.toLocaleString('en')}`,
                }
              : {}),
          },
        ]
      : []),
    ...(sites ? [{ id: 'site' as const, label: 'Site settings' }] : []),
    {
      id: 'activity',
      label: 'Activity',
      ...(warnings > 0 ? { count: warnings, bad: true } : {}),
    },
  ];
  const shownTab = tabs.some((one) => one.id === tab) ? tab : 'overview';
  return (
    <section
      className="import-view"
      aria-label={pack.title}
      data-testid="import-view"
      data-pack={id}
      data-state={live.state}
      data-tab={shownTab}
    >
      <header className="import-head">
        <span className="import-cover" aria-hidden="true">
          {pack.title.slice(0, 1).toUpperCase()}
        </span>
        <div className="import-head-text">
          <div className="import-head-top">
            <h1 data-testid="import-title">{pack.title}</h1>
            <Chip tone="accent" testId="import-kind">
              {KIND_LABEL[kind]}
            </Chip>
            <StateChip state={live.state} testId="import-state">
              {liveWord(live)}
            </StateChip>
          </div>
          <div className="import-head-line">
            <button
              type="button"
              className="import-site-chip"
              data-testid="import-site-chip"
              disabled={!sites}
              title={sites ? 'Opens the settings of this site’s rules file' : undefined}
              onClick={() => {
                showImportTab('site');
              }}
            >
              <strong>{siteFacts?.title ?? pack.imported?.importerTitle ?? 'A site'}</strong>
              {row.host ? <span>{row.host}</span> : null}
              {sites ? (
                <span className="import-site-chip-mark">
                  <UiIcon name="filters" size={14} />
                </span>
              ) : null}
            </button>
            {dayOf(row.game?.details?.source.oldestPageAt) ? (
              <span className="muted">Added {dayOf(row.game?.details?.source.oldestPageAt)}</span>
            ) : null}
            {pack.personalUse ? <Chip>For personal use</Chip> : null}
          </div>
        </div>
        <span className="page-head-actions">
          <button
            type="button"
            className="button button-large"
            data-testid="import-show"
            title={shown ? 'Goes to this game, which is shown' : 'Shows this game and goes to it'}
            onClick={() => void showGame(id)}
          >
            <UiIcon name={kind === 'wiki' ? 'book' : 'map'} size={16} />
            {kind === 'wiki' ? 'Read it in the Library' : 'Show the map'}
          </button>
          <button
            type="button"
            className="button button-large"
            data-testid="import-more"
            aria-expanded={more}
            aria-haspopup="menu"
            title="More for this import: tags, the pack file, its folder, delete"
            onClick={() => {
              setMoreOpen(!more);
            }}
          >
            <UiIcon name="more" size={16} />
            More
          </button>
        </span>
        {more ? (
          <MoreMenu
            id={id}
            title={pack.title}
            listed={pack}
            updatable={updatable.has(id) && !busy}
            // Pages (a wiki's) or Maps (a map's contents card) offers checking for changes.
            checkOnCard={!(kind === 'wiki' && wiki) && Boolean(row.game?.details)}
            groupable={several}
            grouped={group !== undefined}
            kind={kind}
            wikiStart={kind === 'wiki' && wiki ? wiki.start : null}
            onConfirm={(what) => {
              setMoreAsked({ id, what });
            }}
          />
        ) : null}
      </header>
      {confirming === 'tags' ? (
        <TagsDialog gameId={id} title={pack.title} onClose={closeConfirm} />
      ) : confirming ? (
        <div className="import-confirm" data-testid="import-confirm">
          {confirming === 'pack' ? (
            <DeletePackConfirm id={id} title={pack.title} onClose={closeConfirm} />
          ) : confirming === 'images' ? (
            <DeleteImagesConfirm id={id} title={pack.title} onClose={closeConfirm} />
          ) : confirming === 'restart' && wiki ? (
            <RestartWikiConfirm
              id={id}
              title={pack.title}
              start={wiki.start}
              onClose={closeConfirm}
            />
          ) : confirming === 'title' ? (
            <ShowWithAnotherForm gameId={id} onClose={closeConfirm} />
          ) : confirming === 'write' ? (
            <WritePackFileConfirm id={id} onClose={closeConfirm} />
          ) : confirming === 'open' ? (
            <OpenForEditingConfirm id={id} onClose={closeConfirm} />
          ) : confirming === 'close' ? (
            <CloseEditingConfirm id={id} onClose={closeConfirm} />
          ) : null}
        </div>
      ) : null}
      <Tabs
        label="This import"
        testId="import-tab"
        tabs={tabs}
        value={shownTab}
        panelId={panelId}
        onChange={(next) => {
          setPagesFilter(null);
          showImportTab(next);
        }}
      />
      <div
        className={`import-panel import-panel-${shownTab}`}
        id={panelId}
        role="tabpanel"
        data-testid={`import-panel-${shownTab}`}
      >
        {shownTab === 'overview' ? (
          <Overview
            row={row}
            wiki={wiki}
            failures={failures}
            activity={activity}
            downloads={downloads}
            onSeeFailed={() => {
              setPagesFilter('failed');
              showImportTab('pages');
            }}
          />
        ) : null}
        {shownTab === 'pages' ? (
          kind === 'wiki' && wiki ? (
            <WikiScreen
              id={id}
              title={pack.title}
              source={wiki}
              listed={pack}
              details={row.game?.details ?? null}
              startFilter={pagesFilter ?? undefined}
            />
          ) : (
            <MapsTab row={row} />
          )
        ) : null}
        {shownTab === 'pictures' && __ATLAS_DOWNLOADS__ ? <PicturesTab row={row} /> : null}
        {shownTab === 'videos' && __ATLAS_DOWNLOADS__ ? <VideosTab row={row} /> : null}
        {shownTab === 'site' && __ATLAS_DOWNLOADS__ ? (
          <SiteSettingsTab row={row} rows={rows} />
        ) : null}
        {shownTab === 'activity' ? (
          <ActivityTab entries={activity} row={kind === 'wiki' && wiki ? row : null} />
        ) : null}
      </div>
    </section>
  );
}

/** The four stages of an import, with how far each is. */
function stagesOf(row: ImportRow, downloads: boolean): Stage[] {
  const { kind, facts, live, pack } = row;
  const wiki = kind === 'wiki';
  const pages = facts.pages;
  const read = pages?.read ?? pack.pages?.length ?? 0;
  const total = pages?.total ?? read;
  const reading = live.state === 'reading' && (facts.run !== null || facts.job !== null);
  const allRead = total > 0 && read >= total && !reading;
  const photos = row.game?.photos ?? null;
  const images = row.game?.images ?? null;
  const here = photos ? photos.total - photos.remaining : 0;
  const fetching = facts.downloads.some((one) => one.job.state === 'running');
  const stages: Stage[] = [
    {
      id: 'find',
      title: wiki ? 'Find the pages' : 'Find the maps',
      note: wiki
        ? pages
          ? `${plural(pages.total, 'page', 'pages')} found`
          : 'Its contents were not read yet'
        : plural(pack.pages?.length ?? 0, 'map page', 'map pages'),
      state: 'done',
      icon: 'search',
    },
    {
      id: 'read',
      title: wiki ? 'Read the pages' : 'Read the maps',
      note: wiki
        ? `${read.toLocaleString('en')} of ${total.toLocaleString('en')} read`
        : plural(row.game?.details?.contents.locations ?? 0, 'location', 'locations'),
      state: allRead || !wiki ? 'done' : reading ? 'now' : 'todo',
      icon: 'book',
    },
  ];
  if (downloads) {
    stages.push({
      id: 'pictures',
      title: wiki ? 'Download the pictures' : 'Download the map images',
      note: wiki
        ? photos && photos.total > 0
          ? photos.remaining === 0
            ? `All ${plural(photos.total, 'picture', 'pictures')} here`
            : `${here.toLocaleString('en')} of ${photos.total.toLocaleString('en')} here`
          : 'None listed yet'
        : images?.job
          ? `${images.job.done.toLocaleString('en')} of ${images.job.total.toLocaleString('en')}`
          : // Maps made whole when read (from one picture, say) have no images to download.
            row.game?.details && !row.game.details.layers.some((layer) => layer.downloadable)
            ? 'None to download'
            : 'When you choose',
      state:
        photos && photos.total > 0 && photos.remaining === 0 ? 'done' : fetching ? 'now' : 'todo',
      icon: 'image',
    });
    stages.push({
      id: 'pack',
      title: 'Make the pack file',
      note: 'When you ask, or when its job is done',
      state: 'todo',
      icon: 'cube',
    });
  }
  return stages;
}

function Overview({
  row,
  wiki,
  failures,
  activity,
  downloads,
  onSeeFailed,
}: {
  row: ImportRow;
  wiki: WikiSource | null;
  failures: readonly WikiFailure[];
  activity: LogEntry[] | null;
  downloads: boolean;
  onSeeFailed: () => void;
}) {
  const { pack, kind, facts, live } = row;
  const pages = facts.pages;
  const photos = row.game?.photos ?? null;
  const details = row.game?.details ?? null;
  const groups = failuresByCode(failures);
  const [trying, setTrying] = useState(false);
  const share = pages && pages.total > 0 ? pages.read / pages.total : null;
  const notRead = pages ? Math.max(0, pages.total - pages.read - pages.failed) : 0;
  const leftOut = row.notes?.leftOut.length ?? 0;
  const tryAgain = () => {
    if (!wiki) return;
    setTrying(true);
    readWikiPages(
      wiki,
      pack.title,
      failures.map((failure) => ({ url: failure.url, title: failure.url })),
      'ticked',
    )
      .catch((error: unknown) => {
        notify(error instanceof Error ? error.message : String(error), 'error');
      })
      .finally(() => {
        setTrying(false);
      });
  };
  return (
    <div className="overview touch-scroll" data-scroll-root>
      <Card label="Stages" className="overview-stages">
        <StageLine stages={stagesOf(row, downloads)} testId="import-stages" />
      </Card>
      <div className="overview-grid">
        <Card label={kind === 'wiki' ? 'Pages' : 'Maps'} testId="import-pages-card">
          {kind === 'wiki' ? (
            <div className="overview-pages">
              <Ring
                share={share}
                state={live.state === 'finished' ? 'finished' : 'reading'}
                size={132}
                label={`${Math.round((share ?? 0) * 100)} percent of the pages read`}
              >
                <strong>{Math.round((share ?? 0) * 100)}%</strong>
                <small>read</small>
              </Ring>
              <div className="overview-pages-text">
                <Heading level={2}>Pages</Heading>
                <SplitBar
                  label={`${pages?.read ?? 0} read, ${notRead} not read, ${pages?.failed ?? 0} could not be read`}
                  parts={[
                    { id: 'read', count: pages?.read ?? 0 },
                    { id: 'failed', count: pages?.failed ?? 0 },
                    { id: 'unread', count: notRead },
                  ]}
                />
                <ul className="imp-legend" data-testid="import-page-counts">
                  <li className="imp-legend-read">
                    Read <strong>{(pages?.read ?? 0).toLocaleString('en')}</strong>
                  </li>
                  <li className="imp-legend-unread">
                    Not read <strong>{notRead.toLocaleString('en')}</strong>
                  </li>
                  <li className="imp-legend-failed">
                    Could not be read <strong>{(pages?.failed ?? 0).toLocaleString('en')}</strong>
                  </li>
                  <li className="imp-legend-left-out">
                    Left out <strong>{leftOut.toLocaleString('en')}</strong>
                  </li>
                </ul>
                <div className="imp-row">
                  <button
                    type="button"
                    className={
                      groups.length === 0 && notRead > 0
                        ? 'button button-small button-primary'
                        : 'button button-small'
                    }
                    data-testid="import-see-pages"
                    onClick={() => {
                      showImportTab('pages');
                    }}
                  >
                    <UiIcon name="bullets" size={14} />{' '}
                    {notRead > 0
                      ? `See the ${plural(notRead, 'page', 'pages')} not read`
                      : 'See the pages'}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <Heading level={2}>Maps</Heading>
              <div className="imp-stats">
                <span className="imp-stat">
                  <strong>{(details?.contents.maps ?? 0).toLocaleString('en')}</strong>
                  <small>maps</small>
                </span>
                <span className="imp-stat">
                  <strong>{(details?.contents.locations ?? 0).toLocaleString('en')}</strong>
                  <small>locations</small>
                </span>
                <span className="imp-stat">
                  <strong>{(details?.contents.categories ?? 0).toLocaleString('en')}</strong>
                  <small>types</small>
                </span>
              </div>
              <div className="imp-row">
                <button
                  type="button"
                  className="button button-small"
                  data-testid="import-see-pages"
                  onClick={() => {
                    showImportTab('pages');
                  }}
                >
                  <UiIcon name="map" size={14} /> See the maps
                </button>
              </div>
            </>
          )}
        </Card>
        {groups.length > 0 ? (
          <Card label="Needs a look" testId="import-needs-a-look">
            <div className="imp-heading imp-heading-2">
              <StateDot state="stopped" />
              <h2>Needs a look</h2>
            </div>
            <ul className="overview-failures">
              {groups.map((group) => (
                <li key={group.code ?? 'none'} data-code={group.code ?? 'none'}>
                  {group.code ? <Code>{group.code}</Code> : null}
                  <span>{group.line}</span>
                </li>
              ))}
            </ul>
            <div className="imp-row">
              <button
                type="button"
                className="button button-small button-primary"
                data-testid="import-try-again"
                disabled={trying || !wiki || live.state === 'reading'}
                title="Reads these pages once more, at the pace the site’s rules file sets"
                onClick={tryAgain}
              >
                <UiIcon name="recenter" size={14} /> Try the {failures.length.toLocaleString('en')}{' '}
                again
              </button>
              <button
                type="button"
                className="button button-small"
                data-testid="import-see-failed"
                onClick={onSeeFailed}
              >
                See them
              </button>
            </div>
          </Card>
        ) : (
          <Lately entries={activity} />
        )}
        <Session row={row} />
        {kind === 'wiki' && wiki && downloads ? (
          <ChangesCard row={row} importerId={wiki.importerId} />
        ) : null}
        {groups.length > 0 ? <Lately entries={activity} /> : null}
        {downloads && photos && photos.total > 0 ? (
          <Card label="Pictures" testId="import-pictures-card">
            <div className="imp-heading imp-heading-2">
              <UiIcon name="image" size={18} />
              <h2>Pictures</h2>
              <span className="imp-grow" />
              <span className="imp-heading-line">
                {(photos.total - photos.remaining).toLocaleString('en')} of{' '}
                {photos.total.toLocaleString('en')} on this computer
              </span>
            </div>
            <ProgressBar
              share={(photos.total - photos.remaining) / Math.max(1, photos.total)}
              label="Pictures on this computer"
              state={photos.remaining === 0 ? 'finished' : 'reading'}
            />
            <div className="imp-row">
              <button
                type="button"
                className="button button-small"
                data-testid="import-see-pictures"
                onClick={() => {
                  showImportTab('pictures');
                }}
              >
                <UiIcon name="download" size={14} />{' '}
                {photos.remaining > 0 ? 'Download them' : 'See the pictures'}
              </button>
            </div>
          </Card>
        ) : null}
        {downloads ? <OfflineReportCard row={row} /> : null}
        {downloads ? <PreviousCopyCard row={row} /> : null}
        {downloads ? <StorageCard row={row} /> : null}
        <ProblemReportCard row={row} />
        <Card label="Pack file" testId="import-pack-card">
          <div className="imp-heading imp-heading-2">
            <UiIcon name="cube" size={18} />
            <h2>Pack file</h2>
            <span className="imp-grow" />
            <span className="imp-heading-line">One file, for another computer or Android</span>
          </div>
          <div className="imp-row">
            <button
              type="button"
              className="button button-small"
              data-testid="import-make-pack"
              onClick={() => {
                openExport(pack.id, pack.title);
              }}
            >
              <UiIcon name="save" size={14} /> Make the pack file…
            </button>
          </div>
        </Card>
      </div>
    </div>
  );
}

/**
 * "Offline site", for a game that keeps an offline copy of its site (a
 * build with downloads): "Export a report of the offline copy…" saves one
 * ZIP file with what the copy holds, for whoever writes or fixes the site's
 * rules file (`offlineReport.ts`). Nothing is sent anywhere.
 */
function OfflineReportCard({ row }: { row: ImportRow }) {
  const { pack, live } = row;
  const url = row.url ?? pack.url;
  const [kept, setKept] = useState(false);
  const [state, setState] = useState<
    | { kind: 'idle' }
    | { kind: 'saving' }
    | { kind: 'saved'; line: string }
    | { kind: 'failed'; message: string }
  >({ kind: 'idle' });
  useEffect(() => {
    let current = true;
    if (!desktop || !url) return;
    desktop.offlineSite.facts(pack.id, url).then(
      (facts) => {
        if (current) setKept(facts.kept);
      },
      () => {
        if (current) setKept(false);
      },
    );
    return () => {
      current = false;
    };
    // Looked at again when a session or job ends: it may have kept a copy.
  }, [pack.id, url, live.state]);
  if (!__ATLAS_DOWNLOADS__ || !kept) return null;
  const save = () => {
    setState({ kind: 'saving' });
    exportOfflineReport({
      packId: pack.id,
      title: pack.title,
      url: row.url,
      importerId: pack.imported?.importerId ?? null,
    }).then(
      (saved) => {
        setState(saved ? { kind: 'saved', line: reportSavedLine(saved) } : { kind: 'idle' });
      },
      (error: unknown) => {
        setState({
          kind: 'failed',
          message: error instanceof Error ? error.message : String(error),
        });
      },
    );
  };
  return (
    <Card label="Offline site" testId="import-offline-card">
      <div className="imp-heading imp-heading-2">
        <UiIcon name="layers" size={18} />
        <h2>Offline site</h2>
        <span className="imp-grow" />
        <span className="imp-heading-line">A copy of the site’s pages and their data</span>
      </div>
      <p className="imp-note-line">
        To have a site’s rules file written or fixed, save a report of what the copy holds and send
        it to whoever writes the file. It holds the copy’s list of addresses, its data files, the
        pages kept as “Offline site only”, the rules file in use and the activity log’s lines about
        the copy. It is saved on this computer only.
      </p>
      <div className="imp-row">
        <button
          type="button"
          className="button button-small"
          data-testid="import-offline-report"
          disabled={state.kind === 'saving'}
          onClick={save}
        >
          <UiIcon name="save" size={14} /> {REPORT_BUTTON}
        </button>
      </div>
      {state.kind === 'saving' ? (
        <p className="imp-note-line" role="status" data-testid="import-offline-report-state">
          Making the report…
        </p>
      ) : state.kind === 'saved' ? (
        <div
          className="imp-note imp-note-accent"
          role="status"
          data-testid="import-offline-report-state"
        >
          <UiIcon name="check" size={18} />
          <span className="imp-note-text">{state.line}</span>
        </div>
      ) : state.kind === 'failed' ? (
        <p className="download-error" role="alert" data-testid="import-offline-report-state">
          {state.message}
        </p>
      ) : null}
    </Card>
  );
}

/** "This session": the session or job reading this import now, with a row for each page open. */
function Session({ row }: { row: ImportRow }) {
  const facts = useSiteFacts(row.url);
  const run = row.run?.status === 'running' ? row.run : null;
  const job = row.job && isActive(row.job.entry.status) ? row.job : null;
  if (!run && !job) return null;
  const open: OpenPage[] = run
    ? run.pages.flatMap((page): OpenPage[] =>
        page.state.kind === 'open'
          ? [{ url: page.url, since: page.state.startedAt, waiting: page.state.attention === true }]
          : [],
      )
    : (job?.entry.diagnostics.openPages ?? []);
  const done = run ? (row.facts.run?.done ?? 0) : (job?.entry.diagnostics.pagesDone ?? 0);
  const total = run ? run.pages.length : Math.max(job?.entry.diagnostics.pagesFound ?? 0, done);
  const perMinute = job?.entry.diagnostics.pagesPerMinute ?? null;
  const stopping = run ? run.stopRequested : job?.entry.status === 'pausing';
  return (
    <Card label="This session" testId="import-session">
      <div className="imp-heading imp-heading-2">
        <StateDot state="reading" />
        <h2>This session</h2>
        <span className="imp-grow" />
        <button
          type="button"
          className="button button-small"
          data-testid="import-session-stop"
          disabled={stopping}
          title="Stops after the pages open now; what was read is kept"
          onClick={() => {
            if (run) stopRun();
            else if (job) pauseJob(job.job.id);
          }}
        >
          <UiIcon name="pause" size={14} />
          {stopping ? 'Stopping after this page' : 'Stop after this page'}
        </button>
      </div>
      <div className="imp-stats imp-stats-left">
        <span className="imp-stat">
          <strong>
            {done.toLocaleString('en')} <small>of {total.toLocaleString('en')}</small>
          </strong>
          <small>pages in this session</small>
        </span>
        {perMinute !== null ? (
          <span className="imp-stat">
            <strong>{perMinute.toLocaleString('en')}</strong>
            <small>pages a minute</small>
          </span>
        ) : null}
        {facts ? (
          <>
            <span className="imp-stat">
              <strong>{facts.atOnce}</strong>
              <small>{atOnceWords(facts).replace(/^\d+ /u, '')}</small>
            </span>
            <span className="imp-stat">
              <strong>{facts.pauseMs.toLocaleString('en')} ms</strong>
              <small>between pages</small>
            </span>
          </>
        ) : null}
      </div>
      <ReaderRows
        pages={open}
        window={facts?.way === 'window'}
        lastStatus={job?.entry.diagnostics.lastStatus ?? null}
        slots={facts?.atOnce ?? 1}
        pauseMs={facts?.pauseMs ?? null}
        foldKey={job ? job.job.id : 'session'}
        done={done}
      />
    </Card>
  );
}

/** One line of the activity log, as a row: its time, its answer code when it names one, its words. */
function LogRow({ entry }: { entry: LogEntry }) {
  const code = /\b([45]\d\d)\b/u.exec(entry.message)?.[1] ?? null;
  return (
    <li className={`activity-row activity-row-${entry.level ?? 'info'}`} data-level={entry.level}>
      <span className="imp-mono muted">{entry.time ? displayTime(entry.time) : ''}</span>
      {code ? <Code>{code}</Code> : null}
      <span>{entry.message}</span>
    </li>
  );
}

function Lately({ entries }: { entries: LogEntry[] | null }) {
  return (
    <Card label="Lately" testId="import-lately">
      <Heading level={2}>Lately</Heading>
      {entries && entries.length > 0 ? (
        <ul className="activity-rows">
          {entries.slice(0, 4).map((entry, index) => (
            <LogRow key={`${index} ${entry.line}`} entry={entry} />
          ))}
        </ul>
      ) : (
        <p className="imp-note-line">The activity log says nothing of this import yet.</p>
      )}
      <button
        type="button"
        className="link-button"
        data-testid="import-see-activity"
        onClick={() => {
          showImportTab('activity');
        }}
      >
        See all activity <UiIcon name="forward" size={14} />
      </button>
    </Card>
  );
}

/** The Activity tab: what the activity log says of this import, newest first. */
function ActivityTab({ entries, row }: { entries: LogEntry[] | null; row: ImportRow | null }) {
  const downloads = useAtlas((s) => __ATLAS_DOWNLOADS__ && downloadsOffered(s));
  return (
    <div className="import-activity touch-scroll" data-scroll-root>
      {row && downloads ? (
        <ChangesCard row={row} importerId={row.pack.imported?.importerId ?? null} />
      ) : null}
      <Card label="Activity" testId="import-activity">
        <Heading
          level={2}
          line="What the activity log says of this import, newest first."
          info="The activity log is a text file on this computer. It holds addresses, counts and answer codes, never the text of a page. Open it to filter it, copy lines or find its folder."
        >
          Activity
        </Heading>
        {entries === null ? null : entries.length === 0 ? (
          <p className="imp-empty">Nothing yet.</p>
        ) : (
          <ul className="activity-rows" data-testid="import-activity-rows">
            {entries.slice(0, 200).map((entry, index) => (
              <LogRow key={`${index} ${entry.line}`} entry={entry} />
            ))}
          </ul>
        )}
        <div className="imp-row">
          <button
            type="button"
            className="button button-small"
            data-testid="import-open-log"
            onClick={() => {
              openActivityLog('import');
            }}
          >
            Open the activity log
          </button>
        </div>
      </Card>
    </div>
  );
}

/** A map import's maps: what it holds, checking for changes, and its maps' names. */
function MapsTab({ row }: { row: ImportRow }) {
  const updatable = useUpdatable();
  const busy = useAtlas((s) => s.library?.busy.includes(row.pack.id) ?? false);
  return (
    <div className="import-cards touch-scroll" data-scroll-root>
      <ContentsCard
        id={row.pack.id}
        kind={row.kind}
        listed={row.pack}
        facts={row.game}
        updatable={updatable.has(row.pack.id) && !busy}
      />
      {row.kind !== 'wiki' ? <MapNamesCard id={row.pack.id} /> : null}
      <Card label="The pages it was added from" testId="import-source-pages">
        <Heading level={2} line={plural(row.pack.pages?.length ?? 0, 'page', 'pages')}>
          The pages it was added from
        </Heading>
        <ul className="import-source-pages">
          {(row.pack.pages ?? []).slice(0, 200).map((page) => (
            <li key={page.url} className="imp-mono">
              {page.url}
            </li>
          ))}
        </ul>
        <div className="imp-row">
          <button
            type="button"
            className="button button-small"
            onClick={() => {
              showImportPane('add');
            }}
          >
            <UiIcon name="plus" size={14} /> Add more
          </button>
        </div>
      </Card>
    </div>
  );
}

/** The downloads of an import: its map images, its pictures or photos, its map's icons. */
function PicturesTab({ row }: { row: ImportRow }) {
  const shown = useAtlas((s) => s.game?.entry.id === row.pack.id);
  const game = row.game;
  const nothing =
    !game?.details?.layers.some((layer) => layer.downloadable) &&
    !(game?.photos && game.photos.total > 0);
  return (
    <div className="import-cards touch-scroll" data-scroll-root>
      {game?.details ? <ImagesCard id={row.pack.id} facts={game} shown={shown} /> : null}
      {game?.photos && game.photos.total > 0 ? (
        <PhotosCard id={row.pack.id} facts={game} kind={row.kind} />
      ) : null}
      <MapIconsCard id={row.pack.id} facts={game} />
      {nothing ? (
        <p className="imp-empty" data-testid="import-no-pictures">
          This import lists no pictures to download.
        </p>
      ) : null}
    </div>
  );
}
