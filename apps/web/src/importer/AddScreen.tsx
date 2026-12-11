import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import {
  AddPhaseBody,
  AddressBox,
  BrowseGames,
  ImporterNames,
  UnfinishedSessions,
} from '../components/AddFlow';
import { useAddingBusy, useAddressTyped } from '../state/addingNow';
import { AddingForm, UsedDefaults } from '../components/AddingChoices';
import { GameFilesButton } from '../components/GameFilesFlow';
import { SaveAsJob } from '../components/ImportJobs';
import { MeasureFromPage } from '../components/MeasureFromPage';
import { UiIcon } from '../components/icons';
import { downloadsOffered, sitesOffered } from '../features';
import {
  PICTURES_DEFAULT_LABELS,
  VIDEO_QUALITIES,
  VIDEO_QUALITY_LABELS,
  clearThisTime,
  loadAddingDefaults,
  setThisTime,
  useAdding,
  useUsedAdding,
  type VideoQuality,
} from '../state/addingDefaults';
import {
  closeAdding,
  isJobRun,
  resetImport,
  submitAddresses,
  useImport,
  type ImportPhase,
} from '../state/importing';
import { saveAddressesAsJob, useImportJobs } from '../state/importJobs';
import { openSiteRules } from '../state/libraryView';
import {
  WAY_WORDS,
  atOnceWords,
  holdsOfAll,
  hostOf,
  pauseWords,
  siteFactsOf,
  useAddressRefusals,
  useAddressesWhat,
  useSiteFacts,
  type AddressWhat,
  type SiteFacts,
} from '../state/siteFacts';
import type { FoundHolds } from '@atlas/importer-api';
import { showLibraryAdd } from '../state/libraryView';
import { useGameFiles } from '../state/gameFiles';
import { openSiteSetup } from '../state/siteSetup';
import { localDay, pickPackFile } from '../state/packFile';
import { useAtlas } from '../state/store';
import { BulkAddresses, SiteList } from './BulkAdd';
import { Card, Chip, Heading, InfoTip, StageLine, Switch, Tabs, type Stage } from './ui';

/** The four ways to add, as the tabs of the Add screen. */
export type AddWay = 'one' | 'several' | 'list' | 'file';

const useAddWay = create<{ way: AddWay; listReading: boolean }>(() => ({
  way: 'one',
  listReading: false,
}));

/** Shows a way to add (the steps of one address take over when an import starts). */
function showAddWay(way: AddWay): void {
  useAddWay.setState({ way });
}

/**
 * Add, in the Import workspace: one address in three steps (the address,
 * what to read, when the pages are read) with what will happen and the
 * site's limits beside them; several addresses, checked and sorted by site;
 * a site's whole list; and a file. Nothing is read until the person
 * presses a button that says so.
 */
export function AddScreen() {
  const phase = useImport((s) => s.phase);
  const chosen = useAddWay((s) => s.way);
  const downloads = useAtlas((s) => __ATLAS_DOWNLOADS__ && downloadsOffered(s));
  const gameFiles = useGameFiles((s) => s.step.kind !== 'off');
  // A site's list read from its own tab stays there: its reading is no import yet.
  const listReading = useAddWay((s) => s.listReading);
  const under = phase.kind !== 'idle' && !(listReading && chosen === 'list');
  // An import under way shows its steps, whichever tab was open.
  const way = under || gameFiles ? 'one' : chosen;
  const loaded = useAdding((s) => s.loaded);
  useEffect(() => {
    if (!loaded) void loadAddingDefaults();
  }, [loaded]);
  // Its steps are those of one address: once they end, what was kept for later is offered there.
  useEffect(() => {
    if (under) showAddWay('one');
  }, [under]);
  // While steps of adding are shown, another way waits for Done: its tab says so. Pages read
  // now are a job of Downloads: Add is free beside them, and another way leaves them going.
  const jobShown = isJobRun(phase);
  const busy = phase.kind !== 'idle' && !jobShown;
  const waits = busy ? { disabled: true, title: 'Press Done first to add another way' } : {};
  const tabs = [
    { id: 'one' as const, label: 'One address', icon: 'link' as const, ...waits },
    ...(downloads
      ? [
          {
            id: 'several' as const,
            label: 'Several addresses',
            icon: 'bullets' as const,
            ...waits,
          },
        ]
      : []),
    { id: 'list' as const, label: 'A site’s whole list', icon: 'grid' as const, ...waits },
    { id: 'file' as const, label: 'From a file', icon: 'folder' as const, ...waits },
  ];
  return (
    <section
      className="add-screen"
      aria-label="Adding"
      data-testid="library-flow"
      data-way={way}
      data-phase={phase.kind}
      data-run={phase.kind === 'run' || phase.kind === 'listing' ? phase.run.status : undefined}
    >
      <header className="page-head">
        <Heading
          level={1}
          line="Nothing is read until you press a button that says so."
          infoLabel="How adding works"
          infoTestId="add-info"
          info={
            <>
              <span className="imp-pop-line">
                A map page opens in a window of its own; if it asks you to sign in or to confirm you
                are a person, do that there. This app reads the map data once the page shows it, and
                then closes the window.
              </span>
              <span className="imp-pop-line">
                A game’s own page, where the site lists its maps, or a wiki’s start page lists its
                pages for you to choose from. Each page is read once, at the pace the site’s rules
                file sets.
              </span>
              <ImporterNames />
            </>
          }
        >
          Add a map, wiki or guide for a game
        </Heading>
        <span className="page-head-actions">
          {phase.kind !== 'idle' ? (
            <button
              type="button"
              className="button"
              data-testid="library-flow-close"
              disabled={phase.kind === 'converting'}
              title="Leaves the steps of adding; pages being read go on, and Downloads shows them"
              onClick={closeAdding}
            >
              Done
            </button>
          ) : null}
        </span>
      </header>
      <Tabs
        label="Ways to add"
        testId="add-way"
        tabs={tabs}
        value={way}
        onChange={(next) => {
          if (busy) return;
          if (jobShown) resetImport();
          showAddWay(next);
        }}
      />
      {way === 'one' ? <OneAddress /> : null}
      {way === 'several' && __ATLAS_DOWNLOADS__ ? <BulkAddresses /> : null}
      {way === 'list' ? (
        __ATLAS_DOWNLOADS__ && downloads ? (
          <SiteList
            browse={<BrowseGames />}
            reading={phase.kind !== 'idle' ? <AddPhaseBody /> : null}
            onReading={(on) => {
              useAddWay.setState({ listReading: on });
            }}
          />
        ) : (
          <div className="page-body touch-scroll" data-scroll-root>
            <div className="sitelist-browse" data-testid="add-site-list">
              <p className="imp-note-line">
                A site’s list of games opens in a window of its own the first time. You tick the
                games to add, and each game’s pages are read at the pace the site’s rules file sets.
              </p>
              <BrowseGames />
            </div>
          </div>
        )
      ) : null}
      {way === 'file' ? <FromAFile /> : null}
    </section>
  );
}

/** A step of adding: its number (a tick once done), its title and what it holds. */
function Step({
  n,
  title,
  line,
  state,
  children,
  testId,
}: {
  n: number;
  title: string;
  line?: ReactNode;
  state: 'done' | 'now' | 'todo';
  children: ReactNode;
  testId: string;
}) {
  return (
    <section className="add-step imp-card" data-state={state} data-testid={testId}>
      <span className="add-step-mark" aria-hidden="true">
        {state === 'done' ? <UiIcon name="check" size={16} /> : n}
      </span>
      <div className="add-step-body">
        <div className="imp-heading imp-heading-2">
          <h2>
            <span className="visually-hidden">Step {n}: </span>
            {title}
          </h2>
          {line ? <span className="imp-heading-line">{line}</span> : null}
        </div>
        {children}
      </div>
    </section>
  );
}

/** The pages a phase reads or would read, and how many are read: for "What will happen". */
function pagesOf(phase: ImportPhase): { total: number; done: number } | null {
  if (phase.kind === 'choose') {
    const ticked = phase.choice.games.reduce(
      (sum, game) => sum + game.pages.filter((page) => page.checked && page.supported).length,
      0,
    );
    return { total: ticked, done: 0 };
  }
  if (phase.kind === 'run' || phase.kind === 'listing') {
    const pages = phase.run.pages;
    const done = pages.filter(
      (page) =>
        page.state.kind !== 'waiting' &&
        page.state.kind !== 'open' &&
        page.state.kind !== 'converting',
    ).length;
    return { total: pages.length, done };
  }
  return null;
}

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

/** "About 3 minutes", from the pause and how many pages are read at a time. */
function aboutHowLong(pages: number, facts: SiteFacts | null): string | null {
  if (!facts || pages === 0) return null;
  // The pause, and a few seconds for each page to load and be read.
  const seconds = (pages * (facts.pauseMs + 2000)) / 1000 / Math.max(1, facts.atOnce);
  if (seconds < 50) return 'Less than a minute';
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `About ${plural(minutes, 'minute', 'minutes')}`;
  return `About ${plural(Math.round(minutes / 60), 'hour', 'hours')}`;
}

/** One address: the three steps, with what will happen and the site's limits beside them. */
function OneAddress() {
  const phase = useImport((s) => s.phase);
  const draft = useImport((s) => s.draft);
  const { typed, addresses } = useAddressTyped();
  const busy = useAddingBusy();
  const downloads = useAtlas((s) => __ATLAS_DOWNLOADS__ && downloadsOffered(s));
  const first = typed === 'address' ? (addresses[0] ?? null) : null;
  const facts = useSiteFacts(first);
  const gameFiles = useGameFiles((s) => s.step.kind !== 'off');
  const idle = phase.kind === 'idle' && !gameFiles;
  const reading = phase.kind === 'run' || phase.kind === 'done' || phase.kind === 'converting';
  const ended = phase.kind === 'done' || (phase.kind === 'run' && phase.run.status !== 'running');
  // What the addresses typed are, known without reading them: for the words of steps 2 and 3.
  const what = useAddressesWhat(typed === 'address' ? addresses : []);
  const holds = typed === 'address' ? holdsOfAll(what) : null;
  return (
    <div className="add-one" data-testid="library-add-box" data-typed={typed}>
      <div className="page-body add-columns touch-scroll" data-scroll-root>
        <div className="add-main">
          <Step n={1} title="The address" state={idle ? 'now' : 'done'} testId="add-step-address">
            <AddressBox />
            {first ? <SiteLine url={first} facts={facts} count={addresses.length} /> : null}
          </Step>
          <Step
            n={2}
            title="What to read"
            line={idle ? 'Atlas lists what the address has, and you tick what to read.' : undefined}
            state={idle ? 'todo' : reading ? 'done' : 'now'}
            testId="add-step-what"
          >
            {idle ? (
              <WhatTheAddressHas typed={typed} what={typed === 'address' ? what : []} />
            ) : (
              <AddPhaseBody />
            )}
          </Step>
          <Step
            n={3}
            title="When the pages are read"
            state={idle ? 'todo' : ended ? 'done' : 'now'}
            testId="add-step-after"
          >
            <AfterChoices
              urls={typed === 'address' ? addresses : []}
              holds={holds}
              picturesWithPages={what?.some((one) => one.picturesWithPages) ?? false}
              pageVideos={what?.some((one) => one.pageVideos) ?? false}
            />
          </Step>
          {/* Sessions of earlier addresses: reachable here, never in place of the address typed now. */}
          {idle ? <UnfinishedSessions /> : null}
        </div>
        <aside className="add-side" aria-label="What will happen">
          <WhatWillHappen
            phase={phase}
            facts={facts}
            downloads={downloads}
            holds={holds}
            picturesWithPages={what?.some((one) => one.picturesWithPages) ?? false}
          />
          {facts ? <SiteLimits facts={facts} /> : null}
        </aside>
      </div>
      {idle ? (
        <footer className="page-foot" data-testid="add-foot">
          <span className="page-foot-line" data-testid="add-foot-line">
            {typed === 'name'
              ? 'Find asks nothing of a site until you press its button.'
              : typed === 'address'
                ? `${plural(addresses.length, 'address', 'addresses')}${facts ? ` on ${facts.title}` : ''}.`
                : 'Type a game’s name or paste an address to start.'}
          </span>
          <SaveAsJob
            testId="add-map-save-job"
            disabled={typed !== 'address' || busy}
            onSave={() => saveAddressesAsJob(draft)}
          />
        </footer>
      ) : null}
    </div>
  );
}

/** "A map page", "A wiki's contents, which lists its pages": what an address is, before it is read. */
function addressWords(one: AddressWhat): string {
  const what = one.holds;
  if (one.reads === 'catalogue') {
    return what === 'map' ? 'A map site’s list of games' : 'A site’s list of games';
  }
  if (one.reads === 'game') {
    if (what === 'map') return 'A game’s page on a map site, which lists its maps';
    if (what === 'wiki') return 'A wiki’s contents, which lists its pages';
    if (what === 'guide') return 'A guide’s contents, which lists its pages in order';
    return 'A page that lists pages to choose from';
  }
  if (what === 'map') return 'A map page';
  if (what === 'wiki') return 'A page of a wiki';
  if (what === 'guide') return 'A page of a guide';
  return 'A page';
}

/**
 * Step 2 before anything is read: what the address typed now has, as far
 * as Atlas knows without reading it, and the button that reads its list
 * of pages. Once read, the pages to tick take its place (`AddPhaseBody`).
 * Sessions of earlier addresses are not here: they are under Unfinished
 * sessions, below the steps.
 */
function WhatTheAddressHas({
  typed,
  what,
}: {
  typed: 'name' | 'address' | 'none';
  what: readonly AddressWhat[] | null;
}) {
  const draft = useImport((s) => s.draft);
  const busy = useAddingBusy();
  const { addresses } = useAddressTyped();
  const refusals = useAddressRefusals(typed === 'address' ? addresses : []);
  if (typed === 'none') {
    return (
      <p className="imp-note-line" data-testid="add-what-empty">
        Type a game’s name or paste an address in step 1: what it has shows here.
      </p>
    );
  }
  if (typed === 'name') {
    return (
      <p className="imp-note-line" data-testid="add-what-find">
        Press Find to look for this game’s maps, wikis and guides on the sites this app reads. What
        is found shows here, for you to tick.
      </p>
    );
  }
  if (what === null) {
    return (
      <p className="imp-note-line muted" data-testid="add-what-looking">
        Looking up the address…
      </p>
    );
  }
  const known = new Set(what.map((one) => one.url));
  const unknown = addresses.filter((url) => !known.has(url));
  // An address an importer refuses is never read, whoever recognises it: said here, as Add says it.
  const read = what.filter((one) => refusals[one.url] === undefined);
  const lists = read.some((one) => one.reads !== 'page');
  const shown = what.slice(0, 25);
  const refused = (url: string) => (
    <li key={url} data-testid="add-what-address" data-reads="none" data-refused="true">
      <strong>Atlas does not read this address</strong>
      <span className="add-what-why" data-testid="add-what-refused">
        {refusals[url]}
      </span>
      <span className="imp-mono add-what-url">{url}</span>
    </li>
  );
  return (
    <div className="add-what" data-testid="add-what">
      <ul className="add-what-list" data-testid="add-what-list">
        {shown.map((one) =>
          refusals[one.url] !== undefined ? (
            refused(one.url)
          ) : (
            <li
              key={one.url}
              data-testid="add-what-address"
              data-reads={one.reads}
              data-holds={one.holds ?? undefined}
            >
              <strong>{addressWords(one)}</strong>{' '}
              <span className="muted small">read by {one.importer}</span>
              <span className="imp-mono add-what-url">{one.url}</span>
            </li>
          ),
        )}
        {unknown.slice(0, Math.max(0, 25 - shown.length)).map((url) =>
          refusals[url] !== undefined ? (
            refused(url)
          ) : (
            <li key={url} data-testid="add-what-address" data-reads="none">
              <strong>No importer of this app reads this address</strong>
              <span className="imp-mono add-what-url">{url}</span>
            </li>
          ),
        )}
      </ul>
      {what.length + unknown.length > 25 ? (
        <p className="muted small">
          And {plural(what.length + unknown.length - 25, 'more address', 'more addresses')}.
        </p>
      ) : null}
      {read.length === 0 ? null : lists ? (
        <p className="add-what-next" data-testid="add-what-next">
          <span>
            Atlas reads {read.length === 1 ? 'this address' : 'these addresses'} to list{' '}
            {read.length === 1 ? 'its' : 'their'} pages; then they show here, for you to tick.
            Nothing else is read until you say so.
          </span>
          <button
            type="button"
            className="button button-primary"
            data-testid="add-what-list-pages"
            disabled={busy}
            onClick={() => {
              showLibraryAdd();
              void submitAddresses(draft);
            }}
          >
            List what it has
          </button>
        </p>
      ) : (
        <p className="imp-note-line" data-testid="add-what-next">
          {read.length === 1
            ? 'This page is read as it is, so there is nothing to tick. Press Add in step 1 to read it.'
            : 'These pages are read as they are, in this order, so there is nothing to tick. Press Add in step 1 to read them.'}
        </p>
      )}
    </div>
  );
}

/** Under the address: whether a rules file covers its site, and the way to make one. */
function SiteLine({ url, facts, count }: { url: string; facts: SiteFacts | null; count: number }) {
  const sites = useAtlas((s) => __ATLAS_DOWNLOADS__ && sitesOffered(s));
  const [checked, setChecked] = useState<string | null>(null);
  // "Not seen" only once the site was looked up, not while it is.
  useEffect(() => {
    let live = true;
    void siteFactsOf(url).then(() => {
      if (live) setChecked(url);
    });
    return () => {
      live = false;
    };
  }, [url]);
  if (facts) {
    return (
      <p className="add-site-line" data-testid="add-site-line" data-known="true">
        <Chip tone="ok">
          <UiIcon name="check" size={14} />
          Atlas knows this site
        </Chip>
        <span>
          <strong>{facts.title}</strong>
          {count > 1 ? `, and ${plural(count - 1, 'more address', 'more addresses')}` : ''}.{' '}
          {WAY_WORDS[facts.way]}, {atOnceWords(facts)}.
        </span>
      </p>
    );
  }
  if (checked !== url) return null;
  return (
    <p className="add-site-line" data-testid="add-site-line" data-known="false">
      <Chip tone="need">Atlas has not seen this site</Chip>
      <span>No rules file covers {hostOf(url)} yet.</span>
      {sites ? (
        <button
          type="button"
          className="button button-small button-need"
          data-testid="add-site-set-up"
          onClick={() => void openSiteSetup(url)}
        >
          Set up this site
        </button>
      ) : null}
    </p>
  );
}

/**
 * Step 3: what happens once the pages are read, as switches, and the
 * other settings of adding for this time. Settings, Adding, changes them
 * for good.
 */
function AfterChoices({
  urls,
  holds,
  picturesWithPages,
  pageVideos,
}: {
  urls: readonly string[];
  /** What the addresses typed add, when that is one thing and known. */
  holds: FoundHolds | null;
  /** The pictures of their pages come with them as they are read. */
  picturesWithPages: boolean;
  /** Their pages may show videos of video sites (their site's rules file reads them). */
  pageVideos: boolean;
}) {
  const used = useUsedAdding();
  const changed = useAdding((s) => Object.keys(s.thisTime).length > 0);
  const downloads = useAtlas((s) => __ATLAS_DOWNLOADS__ && downloadsOffered(s));
  const [more, setMore] = useState(false);
  return (
    <div className="add-after" data-testid="add-advanced" data-open="true">
      {downloads ? (
        <>
          {holds === 'wiki' || holds === 'guide' ? (
            // A wiki or a guide has no map images: its pictures are its pages'.
            <div className="add-after-row" data-testid="this-time-pictures">
              <span className="add-after-note">
                <strong>The {holds}’s pictures</strong>
                <small>
                  {picturesWithPages
                    ? `Downloaded with its pages as they are read, for your own use, at the size set under Pictures.`
                    : `Chosen under Pictures of its import, once its pages are read.`}
                </small>
              </span>
            </div>
          ) : (
            <div className="add-after-row">
              <Switch
                checked={used.downloadImages}
                testId="this-time-downloadImages"
                onChange={(on) => {
                  setThisTime('downloadImages', on);
                }}
              >
                <strong>
                  {holds === 'map' ? 'Download the map’s images' : 'Download map images'}
                </strong>
                <small>
                  {holds === 'map'
                    ? 'As soon as the map is added, for your own use.'
                    : 'For a map, as soon as it is added, for your own use. The pictures of a wiki or guide come with its pages.'}
                </small>
              </Switch>
              <InfoTip label="About downloading map images">
                {holds === 'map'
                  ? 'Off, the map is added without its images, and its card in Imports offers to download them.'
                  : 'Off, a map is added without its images, and its card in Imports offers to download them. This does not change the pictures of a wiki or guide: those are chosen under Pictures.'}
              </InfoTip>
            </div>
          )}
          {pageVideos ? (
            <div className="add-after-row" data-testid="this-time-page-videos">
              <Switch
                checked={used.pageVideos}
                testId="this-time-pageVideos"
                onChange={(on) => {
                  setThisTime('pageVideos', on);
                }}
              >
                <strong>The pages’ videos</strong>
                <small>
                  {used.pageVideos
                    ? 'Downloaded in Downloads after the session, for your own use; the pages then play them in place.'
                    : 'Off: the pages keep a link to each video.'}
                </small>
              </Switch>
              {used.pageVideos ? (
                <label className="add-after-quality">
                  <span>Quality</span>
                  <select
                    className="select"
                    data-testid="this-time-pageVideos-quality"
                    value={used.videoQuality}
                    onChange={(event) => {
                      setThisTime('videoQuality', event.target.value as VideoQuality);
                    }}
                  >
                    {VIDEO_QUALITIES.map((quality) => (
                      <option key={quality} value={quality}>
                        {VIDEO_QUALITY_LABELS[quality]}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <InfoTip label="About the pages’ videos" testId="add-page-videos-info">
                A page that shows a video of a video site keeps a link to it. On, the videos are
                downloaded once the pages are read, one at a time, under the video site’s rules
                file, at the quality chosen here (or the best the site’s file allows) and with the
                captions set under Settings, Adding. A video that cannot be downloaded stays a link,
                and the activity log says why.
              </InfoTip>
            </div>
          ) : null}
          <div className="add-after-row">
            <Switch
              checked={used.autoPack}
              testId="this-time-autoPack"
              onChange={(on) => {
                setThisTime('autoPack', on);
              }}
            >
              <strong>Make a pack file</strong>
              <small>
                <span className="imp-mono">{`Game - Site - ${localDay()}.atlaspack`}</span> in the
                packs folder, when a job from Downloads is done and its pictures are here.
              </small>
            </Switch>
            <InfoTip label="About the pack file" testId="add-pack-info">
              A pack file (.atlaspack) holds one map, wiki or guide for a game, to read in Atlas on
              another computer or on Android. This switch counts for what you add to Downloads for
              later. An import started here is kept in the Library; its Overview makes its pack file
              when you ask.
            </InfoTip>
          </div>
        </>
      ) : null}
      <div className="add-after-row add-after-used">
        <UsedDefaults part="add" change={false} />
        <button
          type="button"
          className="button button-small"
          aria-expanded={more}
          data-testid="add-more-choices"
          onClick={() => {
            setMore(!more);
          }}
        >
          {more ? 'Fewer choices' : 'All choices for this time'}
        </button>
        {changed ? (
          <button
            type="button"
            className="button button-small"
            data-testid="this-time-reset"
            onClick={clearThisTime}
          >
            Back to the defaults
          </button>
        ) : null}
      </div>
      {more ? (
        <div className="adding-this-time" data-testid="adding-this-time">
          <AddingForm
            values={used}
            testPrefix="this-time"
            only={[
              'way',
              'follow',
              'pictures',
              'oneTitle',
              'look',
              'take',
              'videoSize',
              'videoRate',
            ]}
            change={(key, value) => {
              setThisTime(key, value);
            }}
          />
          <p className="imp-note-line">
            A setting changed here counts for what you add until you press Done. Settings, Adding,
            changes it for good. Pictures now:{' '}
            {PICTURES_DEFAULT_LABELS[used.pictures].toLowerCase()}.
          </p>
        </div>
      ) : null}
      {__ATLAS_DOWNLOADS__ ? <MeasureFromPage urls={urls} /> : null}
    </div>
  );
}

/** What "Download the pictures" says, for what is added: a map's images, or a wiki's or guide's pictures. */
function picturesNote(holds: FoundHolds | null, mapImages: boolean, withPages: boolean): string {
  if (holds === 'wiki' || holds === 'guide') {
    return withPages
      ? `The ${holds}’s pictures come with its pages as they are read.`
      : `The ${holds}’s pictures wait for you to choose them under Pictures of its import.`;
  }
  if (holds === 'map') {
    return mapImages
      ? 'The map’s images follow as soon as it is added.'
      : 'Not now: its import offers them afterwards.';
  }
  return mapImages
    ? 'A map’s images follow as soon as it is added. The pictures of a wiki or guide come as its import says.'
    : 'Not now: its import offers them afterwards.';
}

/** "What will happen": the stages of this import, with how far each is. */
function WhatWillHappen({
  phase,
  facts,
  downloads,
  holds,
  picturesWithPages,
}: {
  phase: ImportPhase;
  facts: SiteFacts | null;
  downloads: boolean;
  holds: FoundHolds | null;
  picturesWithPages: boolean;
}) {
  const queue = useImportJobs((s) => s.queue);
  const pages = pagesOf(phase);
  const used = useUsedAdding();
  const stages = useMemo((): Stage[] => {
    const finding =
      phase.kind === 'find' ||
      phase.kind === 'how' ||
      phase.kind === 'check' ||
      phase.kind === 'waiting' ||
      phase.kind === 'listing' ||
      phase.kind === 'catalogue' ||
      phase.kind === 'failed';
    const found =
      phase.kind === 'choose' ||
      phase.kind === 'run' ||
      phase.kind === 'converting' ||
      phase.kind === 'done' ||
      phase.kind === 'games';
    const running = phase.kind === 'run' && phase.run.status === 'running';
    const read = phase.kind === 'done' || (phase.kind === 'run' && phase.run.status !== 'running');
    const pace = facts ? `${atOnceWords(facts)}, ${pauseWords(facts.pauseMs)}.` : null;
    const long = pages ? aboutHowLong(pages.total - pages.done, facts) : null;
    const list: Stage[] = [
      {
        id: 'find',
        title: 'Find the pages',
        note: found
          ? 'Done: the address was read.'
          : finding
            ? phase.kind === 'failed'
              ? 'Stopped: step 2 says why.'
              : 'Reading the address now.'
            : 'Atlas reads the address and lists what it has.',
        state: found ? 'done' : finding ? 'now' : 'todo',
        icon: 'search',
      },
      {
        id: 'read',
        title:
          pages && pages.total > 0
            ? read || running
              ? `Reading ${plural(pages.total, 'page', 'pages')}`
              : `Read ${plural(pages.total, 'page', 'pages')}`
            : 'Read the pages you tick',
        note: read
          ? pages
            ? `Done: ${plural(pages.done, 'page', 'pages')} read.`
            : 'Done.'
          : running
            ? `${pages?.done ?? 0} of ${pages?.total ?? 0} read. ${pace ?? ''}`
            : [pace ?? 'At the pace the site’s rules file sets.', long ? `${long}.` : '']
                .filter(Boolean)
                .join(' '),
        state: read ? 'done' : running || phase.kind === 'converting' ? 'now' : 'todo',
        icon: 'book',
      },
    ];
    if (downloads) {
      list.push({
        id: 'pictures',
        title: 'Download the pictures',
        note: picturesNote(holds, used.downloadImages, picturesWithPages),
        state: 'todo',
        icon: 'image',
      });
      list.push({
        id: 'pack',
        title: 'Make the pack file',
        note: used.autoPack
          ? 'For a job from Downloads: when it is done.'
          : 'Not now: its import makes one when you ask.',
        state: 'todo',
        icon: 'cube',
      });
    }
    return list;
  }, [
    phase,
    facts,
    pages,
    downloads,
    used.downloadImages,
    used.autoPack,
    holds,
    picturesWithPages,
  ]);
  // Whether another job reads the same site now: then a job added waits its turn.
  const sameSite = facts
    ? queue.find(
        (entry) =>
          (entry.status === 'running' || entry.status === 'pausing') &&
          (entry.site === facts.key || entry.site === facts.host),
      )
    : undefined;
  return (
    <Card label="What will happen" testId="add-what-will-happen">
      <Heading level={2}>What will happen</Heading>
      <StageLine upright stages={stages} testId="add-stages" />
      {/* Before a session starts: once pages are read, the steps above say how far they are. */}
      {facts && (phase.kind === 'idle' || phase.kind === 'choose') ? (
        <p className="imp-note imp-note-accent" data-testid="add-can-start">
          <UiIcon name="sparkle" size={16} />
          {sameSite
            ? `A job is reading ${facts.title} now. Added to Downloads, this one waits its turn; jobs on one site run one after another.`
            : `It can start now: no other job is reading ${facts.title}.`}
        </p>
      ) : null}
    </Card>
  );
}

/**
 * "This site's limits": the three numbers its rules file sets, and the way
 * to the file in Site rules. Not to an import's Site settings tab: nothing
 * of the site may be imported yet, and the tab shows the same file.
 */
function SiteLimits({ facts }: { facts: SiteFacts }) {
  const sites = useAtlas((s) => __ATLAS_DOWNLOADS__ && sitesOffered(s));
  return (
    <Card label="This site’s limits" testId="add-site-limits">
      <Heading
        level={2}
        infoLabel="About a site’s limits"
        info="A site’s rules file sets how its pages are read, how many at a time, and the pause between them. Atlas keeps to them for every import from the site. A file you add wins over a shipped file."
      >
        This site’s limits
      </Heading>
      <div className="imp-stats">
        <span className="imp-stat" data-testid="add-limit-at-once">
          <strong>{facts.atOnce}</strong>
          <small>
            {facts.way === 'window' ? 'window' : 'page'}
            {facts.atOnce === 1 ? '' : 's'} at a time
          </small>
        </span>
        <span className="imp-stat" data-testid="add-limit-pause">
          <strong>{facts.pauseMs.toLocaleString('en')} ms</strong>
          <small>between pages</small>
        </span>
        <span className="imp-stat" data-testid="add-limit-way">
          <strong>{WAY_WORDS[facts.way]}</strong>
          <small>way of reading</small>
        </span>
      </div>
      <p className="add-limits-foot">
        <span data-testid="add-limits-from">
          {facts.fromFile
            ? `From the rules file for ${facts.title}.`
            : `Set by the importer ${facts.title}: no rules file names this site.`}
        </span>
        {sites ? (
          <button
            type="button"
            className="link-button"
            title="Opens this site’s rules file in Site rules"
            data-testid="add-site-settings"
            onClick={() => {
              openSiteRules(facts.host);
            }}
          >
            <UiIcon name="filters" size={14} /> Open in Site rules
          </button>
        ) : null}
      </p>
    </Card>
  );
}

/** From a file: a pack file, a list of addresses, or a game's own files. */
function FromAFile() {
  const downloads = useAtlas((s) => __ATLAS_DOWNLOADS__ && downloadsOffered(s));
  return (
    <div className="page-body touch-scroll" data-scroll-root>
      <div className="add-files" data-testid="add-from-file">
        <Card label="A pack file">
          <Heading level={2} line="One map, wiki or guide for a game, in one file.">
            A pack file
          </Heading>
          <p className="imp-note-line">
            Atlas copies the file (.atlaspack) into its folders and lists its game in the Library.
            Nothing is read from a site.
          </p>
          <button
            type="button"
            className="button button-primary"
            data-testid="add-pack-file"
            onClick={() => void pickPackFile()}
          >
            <UiIcon name="folder" size={16} /> Choose a pack file…
          </button>
        </Card>
        {downloads ? (
          <Card label="A list of addresses">
            <Heading level={2} line="A text file with one address on each line.">
              A list of addresses
            </Heading>
            <p className="imp-note-line">
              Atlas sorts the addresses by site and shows what it can add before anything is read.
            </p>
            <button
              type="button"
              className="button"
              data-testid="add-list-file"
              onClick={() => {
                showAddWay('several');
              }}
            >
              <UiIcon name="bullets" size={16} /> Go to Several addresses
            </button>
          </Card>
        ) : null}
        {__ATLAS_DOWNLOADS__ ? <GameFilesButton /> : null}
      </div>
    </div>
  );
}
