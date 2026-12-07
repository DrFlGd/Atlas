import { useEffect, useId, useRef, useState } from 'react';
import { openGuide } from '../state/checklists';
import { openSiteSetup } from '../state/siteSetup';
import { SiteSetup } from './SiteSetup';
import { numberFormat } from '../state/derived';
import { filingText } from './filingText';
import { downloadsOffered } from '../features';
import {
  STILL_WAITING_SECONDS,
  whyItWaits,
  browseGames,
  cancelImport,
  catalogueImporters,
  chooseHow,
  closeAdding,
  confirmChecked,
  continueQueue,
  forgetQueue,
  forgetQueuedWiki,
  pictureText,
  queuedGames,
  resetImport,
  siteMemory,
  setDraft,
  stopRun,
  submitAddresses,
  useImport,
  type ImportPhase,
  type QueuedGame,
} from '../state/importing';
import {
  focusAddBox,
  leaveLibrary,
  openLibraryGame,
  showLibraryAdd,
  useLibrary,
} from '../state/libraryView';
import {
  MAX_RUN_ADDRESSES,
  foundByLinks,
  foundText,
  parseAddresses,
  runSummary,
  stopReasonText,
  type RunPageState,
  type RunState,
} from '../state/importRun';
import { titleFromAddress } from '../state/gameChoice';
import { layoutText } from '../state/pageLayouts';
import { useAtlas } from '../state/store';
import { chooseTypePictures, typePictureCount, useTypePictures } from '../state/typePictures';
import { formatDuration } from './downloadFormat';
import { CataloguePick, ChoosePages, Listing, UpdateGames } from './GameChoice';
import { GamesBar, GamesDone, GamesGoing, GamesPlan, KeptGames } from './GameSession';
import { SaveAsJob } from './ImportJobs';
import { saveAddressesAsJob } from '../state/importJobs';
import { SameTitleOfferCard } from './GameTitles';
import { UiIcon } from './icons';
import { MeasureFromPage } from './MeasureFromPage';
import { GameFilesButton, GameFilesFlow } from './GameFilesFlow';
import { useGameFiles } from '../state/gameFiles';
import { SITE_MEMORY } from './removalText';
import { BrowseKeep, CHOOSE_HOW, ChooseHowOffer, HowStep, LicenceQuestion } from './SiteReading';
import { Advanced } from './Advanced';
import { ThisTimeChoices, UsedDefaults } from './AddingChoices';
import { FindResults, FoundAddingBar } from './FindResults';
import { VideoFlow } from './VideoFlow';
import { useVideoImport, videosGoing } from '../state/videoImport';
import { loadAddingDefaults, useAdding } from '../state/addingDefaults';
import { findByName, isNameTyped } from '../state/findSources';
import { useFoundAdding } from '../state/foundAdding';

/**
 * "Add a map, wiki or guide for a game", in desktop builds that include importers: the
 * address box on the left of the Library ({@link AddBox}), and the steps
 * of adding on its right ({@link AddFlow}): waiting while each page loads
 * in its own window or is read, and what was added. A game's address, a
 * wiki's start page or a site's list of games first lists what there is
 * to choose from (see `GameChoice.tsx`).
 */

/**
 * The box where the person adds: a game's name, to find its maps, wikis
 * and guides on the sites this app reads (`findSources.ts`), or one page
 * address or several, added as they always were. The default settings of
 * adding are named under it, and the rest of the choices sit under
 * Advanced: those settings for this time, measuring the map picture,
 * saving as a job, several addresses and the sites' lists of games.
 */
export function AddBox() {
  const address = useImport((s) => s.draft);
  const phase = useImport((s) => s.phase);
  const focus = useLibrary((s) => s.addFocus);
  const input = useRef<HTMLTextAreaElement>(null);
  const inputId = useId();
  const hintId = useId();
  const { addresses } = parseAddresses(address);
  const name = isNameTyped(address);
  const count = addresses.length;
  const loaded = useAdding((s) => s.loaded);
  const busy =
    phase.kind === 'waiting' ||
    phase.kind === 'converting' ||
    (phase.kind === 'games' && phase.step === 'going') ||
    (phase.kind === 'browse' && !phase.ended) ||
    ((phase.kind === 'run' || phase.kind === 'listing') && phase.run.status === 'running');
  const foundGoing = useFoundAdding((s) => s.going);
  const videos = useVideoImport(videosGoing);
  const adding = foundGoing || videos;
  useEffect(() => {
    if (focus > 0) input.current?.focus();
  }, [focus]);
  useEffect(() => {
    if (!loaded) void loadAddingDefaults();
  }, [loaded]);
  const submit = () => {
    if (count === 0 || busy || adding) return;
    showLibraryAdd();
    if (name) void findByName(address);
    else void submitAddresses(address);
  };
  return (
    <form
      className="library-add"
      aria-labelledby={`${inputId}-label`}
      data-testid="library-add-box"
      data-typed={name ? 'name' : count > 0 ? 'address' : 'none'}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <label htmlFor={inputId} id={`${inputId}-label`} className="library-add-title">
        Add a map, wiki or guide for a game
      </label>
      <div className="library-add-row">
        <textarea
          ref={input}
          id={inputId}
          className="library-input"
          rows={count > 1 && !name ? Math.min(6, count + 1) : 1}
          autoComplete="off"
          spellCheck={false}
          placeholder="A game’s name, or a page address"
          aria-describedby={hintId}
          data-testid="add-map-url"
          value={address}
          onFocus={() => {
            if (useLibrary.getState().pane !== 'add') showLibraryAdd();
          }}
          onChange={(event) => {
            setDraft(event.target.value);
            if (useImport.getState().phase.kind === 'failed') resetImport();
          }}
          onKeyDown={(event) => {
            // Enter adds, as in a one-line field; Shift+Enter starts a new line.
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <button
          type="submit"
          className="button button-primary"
          data-testid="add-map-start"
          disabled={count === 0 || busy || adding}
        >
          {name ? 'Find' : count > 1 ? `Add ${count} maps` : 'Add'}
        </button>
      </div>
      <p className="library-hint" id={hintId}>
        {name
          ? 'Find looks for this game’s maps, wikis and guides on the sites this app reads. Nothing is read from a site until you press its button.'
          : 'Type a game’s name to find its maps, wikis and guides, or paste the address of a map page, a game’s page, a wiki’s start page, or a video or a list of videos for a video guide.'}
      </p>
      <UsedDefaults part="add" />
      {__ATLAS_DOWNLOADS__ ? <GameFilesButton /> : null}
      <Advanced part="add" testId="add-advanced">
        <ThisTimeChoices />
        {__ATLAS_DOWNLOADS__ ? <MeasureFromPage urls={name ? [] : addresses} /> : null}
        <div className="adding-advanced-row">
          <SaveAsJob
            testId="add-map-save-job"
            disabled={count === 0 || name}
            onSave={() => saveAddressesAsJob(address)}
          />
        </div>
        <p className="muted small" data-testid="add-map-several">
          For several map pages, put one address on each line (up to {MAX_RUN_ADDRESSES}). Add opens
          or reads them one at a time, in the order given, with a short pause between them.
        </p>
        <BrowseGames />
      </Advanced>
    </form>
  );
}

/** The steps of adding, on the right of the Library. */
export function AddFlow() {
  const phase = useImport((s) => s.phase);
  const asking = useImport((s) => s.licenceAsk !== null);
  const busy = phase.kind === 'waiting' || phase.kind === 'converting';
  const gameFiles = useGameFiles((s) => s.step.kind !== 'off');
  const running =
    ((phase.kind === 'run' || phase.kind === 'listing') && phase.run.status === 'running') ||
    (phase.kind === 'games' && phase.step === 'going') ||
    (phase.kind === 'browse' && !phase.ended);
  return (
    <section
      className="library-pane library-flow"
      aria-label="Adding"
      data-testid="library-flow"
      data-phase={phase.kind}
      data-run={phase.kind === 'run' || phase.kind === 'listing' ? phase.run.status : undefined}
    >
      <header className="library-pane-head">
        <div className="library-pane-title">
          <h2>Add a map, wiki or guide for a game</h2>
          <p className="library-facts">
            {busy || running
              ? 'Pages are read one at a time. You can open another game meanwhile; the strip at the bottom shows how far it is.'
              : 'Nothing is read from a site until you press Add or one of its buttons, and each page only once.'}
          </p>
        </div>
        <button
          type="button"
          className="button"
          data-testid="library-flow-close"
          disabled={phase.kind === 'converting'}
          onClick={closeAdding}
        >
          Done
        </button>
      </header>
      <div className="library-pane-body touch-scroll" data-scroll-root>
        <LicenceQuestion />
        <SiteSetup />
        <FoundAddingBar />
        <GameFilesFlow />
        {phase.kind === 'idle' && !gameFiles ? <AddHelp /> : null}
        {phase.kind === 'find' ? <FindResults /> : null}
        {phase.kind === 'videos' ? <VideoFlow /> : null}
        {phase.kind === 'how' ? <HowStep phase={phase} /> : null}
        {phase.kind === 'browse' ? <BrowseKeep phase={phase} /> : null}
        {phase.kind === 'failed' ? (
          <Failure message={phase.message} how={phase.how} setUp={phase.setUp} />
        ) : null}
        {phase.kind === 'check' ? <Check phase={phase} /> : null}
        {phase.kind === 'listing' || phase.kind === 'run' ? <GamesBar /> : null}
        {busy && !asking ? <Progress phase={phase} /> : null}
        {phase.kind === 'done' ? <Result phase={phase} /> : null}
        {phase.kind === 'run' ? (
          <Run run={phase.run} shownPackId={phase.shownPackId} update={phase.update} />
        ) : null}
        {phase.kind === 'listing' ? (
          <Listing
            run={phase.run}
            purpose={phase.purpose}
            site={phase.site}
            PageState={PageState}
          />
        ) : null}
        {phase.kind === 'catalogue' ? <CataloguePick pick={phase.pick} /> : null}
        {phase.kind === 'update-games' ? <UpdateGames phase={phase} /> : null}
        {phase.kind === 'choose' ? <ChoosePages choice={phase.choice} /> : null}
        {phase.kind === 'games' && phase.step === 'plan' ? <GamesPlan /> : null}
        {phase.kind === 'games' && phase.step === 'going' ? <GamesGoing /> : null}
        {phase.kind === 'games' && phase.step === 'done' ? <GamesDone /> : null}
      </div>
    </section>
  );
}

/** Before anything is added: how adding works, pages kept from earlier, and the sites this app reads. */
function AddHelp() {
  const importers = useAtlas((s) => s.config?.importers ?? []);
  return (
    <div className="dialog-section" data-testid="add-map-help">
      <p>
        Type a game’s name in the box on the left and press Find: this app shows the maps, wikis and
        guides for it that it knows of, and the sites you can ask. Or paste a page’s address and
        press Add.
      </p>
      <QueuedPages />
      <KeptGames />
      <Advanced part="add-help" title="How adding works" testId="add-help-more">
        <p className="muted small">
          A map page opens in a window of its own; if it asks you to sign in or to confirm you are a
          person, do that there. This app reads the map data once the page shows it, and then closes
          the window.
        </p>
        <p className="muted small">
          A game’s own page, where the site lists its maps, or a wiki’s start page lists its pages
          for you to choose from. Several map pages are opened one at a time, in the order given,
          with a short pause between them.
        </p>
        {importers.length > 0 ? (
          <div className="muted small">
            <p>This app can add maps and pages from:</p>
            <ul className="importer-list">
              {importers.map((importer) => (
                <li key={importer.id}>
                  <strong>{importer.title}</strong>
                  {importer.description ? ` — ${importer.description}` : ''}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Advanced>
    </div>
  );
}

/** Why nothing was added, with the way back to the address box. */
function Failure({
  message,
  how,
  setUp,
}: {
  message: string;
  how?: string | undefined;
  setUp?: string | undefined;
}) {
  return (
    <div className="dialog-section">
      <p className="download-error" role="alert" data-testid="add-map-error">
        {message}
      </p>
      {setUp ? (
        <div className="row-actions">
          <p className="muted small">
            No rules file covers this site yet. A few short questions make one for you.
          </p>
          <button
            type="button"
            className="button button-primary"
            data-testid="add-map-set-up"
            onClick={() => void openSiteSetup(setUp)}
          >
            Set up this site
          </button>
        </div>
      ) : null}
      {how ? (
        <div className="row-actions">
          <button
            type="button"
            className="button"
            data-testid="add-map-how"
            onClick={() => void chooseHow(how)}
          >
            {CHOOSE_HOW}
          </button>
        </div>
      ) : (
        <p className="muted small">
          Change the address in the box on the left and press Add again.
        </p>
      )}
    </div>
  );
}

/** "Browse a site's list of games": one button for each list of games an importer offers. */
function BrowseGames() {
  const [entries, setEntries] = useState<Awaited<ReturnType<typeof catalogueImporters>>>([]);
  useEffect(() => {
    let live = true;
    catalogueImporters().then(
      (found) => {
        if (live) setEntries(found);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  if (entries.length === 0) return null;
  return (
    <div className="library-browse" data-testid="add-map-browse">
      {entries.map((entry) => (
        <button
          key={`${entry.id}\n${entry.address}`}
          type="button"
          className="library-button-row"
          data-testid="add-map-browse-games"
          data-importer={entry.id}
          title={entry.address}
          onClick={() => {
            showLibraryAdd();
            void browseGames(entry.id, entry.address);
          }}
        >
          <UiIcon name="search" size={18} />
          <span>
            {entries.length === 1 ? 'Browse a site’s list of games' : entry.label}
            <span className="library-button-note">
              {entries.length === 1 ? `${entry.label}. ` : ''}Tick the games to add; the list opens
              in a window of its own the first time.
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** Pages chosen in an earlier go that it did not reach: read them, or forget them. */
function QueuedPages() {
  const version = useImport((s) => s.queueVersion);
  const [games, setGames] = useState<QueuedGame[]>([]);
  useEffect(() => {
    let live = true;
    queuedGames().then(
      (found) => {
        if (live) setGames(found);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [version]);
  if (games.length === 0) return null;
  return (
    <div className="add-map-browse" data-testid="add-map-queued">
      <p className="muted small">
        Pages you chose earlier that were not read: the session was stopped, or the site asked this
        app to wait. Read them reads them all now, in one session, at the pace its rules file sets.
        Forget them drops the list; nothing that was read is deleted. Forget this wiki, for a wiki
        with no page in the Library, also forgets everything this app remembers of its site.
      </p>
      <ul className="add-map-pick-list">
        {games.map((game) => (
          <QueuedGameRow key={`${game.importerId} ${game.key}`} game={game} />
        ))}
      </ul>
    </div>
  );
}

/**
 * One game with pages kept for later. For a wiki with no game in the
 * Library (its sessions kept no page), forgetting it forgets everything
 * this app keeps of its site too, as deleting a wiki does, after asking.
 */
function QueuedGameRow({ game }: { game: QueuedGame }) {
  const library = useAtlas((s) => s.library);
  const [away, setAway] = useState<{ key: string } | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    let live = true;
    siteMemory(game.importerId, game.key).then(
      (memory) => {
        if (live) setAway(memory && !memory.inLibrary ? { key: memory.key } : null);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [game.importerId, game.key, library]);
  const left = game.pages.length;
  return (
    <li data-testid="add-map-queued-game">
      <span>
        <strong>{game.game}</strong>{' '}
        <span className="muted small">
          {left} {left === 1 ? 'page' : 'pages'} left
          {away ? '. No page of this wiki is in the Library yet.' : ''}
        </span>
      </span>
      <span className="row-actions">
        <button
          type="button"
          className="button"
          data-testid="add-map-queued-continue"
          onClick={() => void continueQueue(game.importerId, game.key)}
        >
          {left === 1 ? 'Read it' : `Read them (${left.toLocaleString('en')})`}
        </button>
        {away ? (
          <button
            type="button"
            className="button"
            data-testid="add-map-queued-forget-wiki"
            onClick={() => {
              setAsking(true);
            }}
          >
            Forget this wiki
          </button>
        ) : (
          <button
            type="button"
            className="button"
            data-testid="add-map-queued-forget"
            onClick={() => void forgetQueue(game.importerId, game.key)}
          >
            Forget them
          </button>
        )}
      </span>
      {away && asking ? (
        <div
          className="download-confirm removal-confirm"
          role="group"
          aria-label={`Forget ${game.game}?`}
          data-testid="queued-forget-confirm"
        >
          <p>
            <strong>Forget {game.game}?</strong>
          </p>
          <p className="removal-detail">
            No page of this wiki is in the Library. This app forgets the {left}{' '}
            {left === 1 ? 'page' : 'pages'} kept for later and what it remembers of the wiki’s site,{' '}
            {away.key}: {SITE_MEMORY}. Nothing else is deleted, and adding the wiki again asks again
            how its pages are read. This cannot be undone.
          </p>
          <div className="row-actions">
            <button
              type="button"
              className="button button-danger"
              data-testid="queued-forget-confirm-button"
              onClick={() => void forgetQueuedWiki(game.importerId, game.key)}
            >
              Forget it
            </button>
            <button
              type="button"
              className="button"
              onClick={() => {
                setAsking(false);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

/** Several addresses, some of which cannot be added: shown before anything opens. */
function Check({ phase }: { phase: Extract<ImportPhase, { kind: 'check' }> }) {
  const usable = phase.addresses.filter((address) => address.importer !== null).length;
  const leftOut = phase.addresses.length - usable;
  return (
    <section className="dialog-section" data-testid="add-map-check">
      <p role="status">
        {usable === 0 ? (
          <strong>None of these addresses can be added.</strong>
        ) : (
          <>
            <strong>
              {leftOut === 1
                ? 'One address cannot be added.'
                : `${leftOut} addresses cannot be added.`}
            </strong>{' '}
            {usable === 1
              ? 'The other one can.'
              : `The other ${usable} can, one at a time, in this order.`}
          </>
        )}
      </p>
      <ol className="add-map-run-list">
        {phase.addresses.map((address) => (
          <li
            key={address.url}
            data-testid="add-map-check-address"
            data-state={address.importer ? 'ready' : 'left-out'}
          >
            <span className="add-map-url">{address.url}</span>
            <span className={address.importer ? 'muted small' : 'add-map-row-problem small'}>
              {address.importer
                ? `Ready to add, with ${address.importer}.`
                : `Left out: ${address.problem ?? ''}`}
            </span>
          </li>
        ))}
      </ol>
      {phase.importers.length > 0 ? (
        <p className="muted small">This app can add maps from: {phase.importers.join(', ')}.</p>
      ) : (
        <p className="muted small">
          This app has no importers, so it cannot add maps from web pages.
        </p>
      )}
      <div className="row-actions wrap">
        {usable > 0 ? (
          <button
            type="button"
            className="button button-primary"
            data-testid="add-map-confirm"
            onClick={() => void confirmChecked()}
          >
            {usable === 1 ? 'Add the other map' : `Add the other ${usable}`}
          </button>
        ) : null}
        <button
          type="button"
          className="button"
          data-testid="add-map-edit"
          onClick={() => {
            resetImport();
          }}
        >
          Change the addresses
        </button>
      </div>
    </section>
  );
}

/** A page waiting for its turn to change a game (see `packTurns.ts`). */
const WAITING_TURN =
  'This game is being changed by another step, such as being built again from its saved pages. This page is added as soon as that is done, so nothing either of them adds is lost.';

export function Progress({
  phase,
}: {
  phase: Extract<ImportPhase, { kind: 'waiting' | 'converting' }>;
}) {
  if (phase.kind === 'converting') {
    return (
      <section className="dialog-section" aria-busy="true" data-testid="add-map-progress">
        {phase.waiting ? (
          <p role="status" data-testid="add-map-waiting-turn">
            <strong>Waiting for another change to this game…</strong> {WAITING_TURN}
          </p>
        ) : phase.measuring ? (
          <p role="status">
            <strong>Measuring the map picture…</strong> Atlas is asking the image server which map
            images exist, so that the map is as large as its picture. This can take a minute.
          </p>
        ) : phase.savedPages !== undefined ? (
          <SavedPagesProgress
            importer={phase.importer}
            total={phase.savedPages}
            done={phase.savedDone}
            layingOut={phase.layingOut === true}
          />
        ) : phase.pages ? (
          <p role="status" data-testid="add-map-writing-page">
            <strong>Writing the page into its game…</strong> {phase.importer} is adding the page to
            the game’s pages. No map is built.
          </p>
        ) : (
          <p role="status">
            <strong>Building the map…</strong> {phase.importer} is turning the page data into a map
            pack.
            {__ATLAS_DOWNLOADS__
              ? ' When a map’s size changes, the map images you already downloaded are fitted to it, which can take a minute.'
              : null}
          </p>
        )}
      </section>
    );
  }
  const elapsed = Math.max(0, Math.round((phase.now - phase.startedAt) / 1000));
  const left = Math.max(0, phase.waitSeconds - elapsed);
  if (phase.asking) {
    return (
      <section className="dialog-section" aria-busy="true" data-testid="add-map-progress">
        <p role="status">
          <strong>Waiting to ask the site again…</strong>
        </p>
        <p className="muted small add-map-url">{phase.url}</p>
        <p className="download-note" data-testid="add-map-asking-again">
          {phase.note}
        </p>
        <div className="row-actions">
          <button
            type="button"
            className="button"
            data-testid="add-map-cancel"
            onClick={() => void cancelImport()}
          >
            Cancel
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className="dialog-section" aria-busy="true" data-testid="add-map-progress">
      <p role="status">
        <strong>
          {phase.measuring
            ? 'Measuring the map picture from the page…'
            : phase.loading
              ? 'Opening the page…'
              : 'Waiting for the map data…'}
        </strong>{' '}
        <span className="muted">{formatDuration(elapsed)} so far</span>
      </p>
      <p className="muted small add-map-url">{phase.url}</p>
      {phase.measuring ? (
        <p className="download-note" data-testid="add-map-measuring">
          The map data has been read. This app is now zooming the page out with the page’s own
          zoom-out button and noting which map images it loads. Leave the page window as it is; it
          closes by itself, in two minutes at most.
        </p>
      ) : elapsed >= STILL_WAITING_SECONDS ? (
        <p className="download-note" data-testid="add-map-still-waiting">
          Still waiting. Look at the page window: if it asks you to sign in, to confirm you are a
          person or to wait, deal with it there, or cancel. This app waits{' '}
          {left > 60 ? `about ${Math.ceil(left / 60)} more minutes` : 'less than a minute more'}.
          <WhyItWaits waiting={phase} />
        </p>
      ) : null}
      <div className="row-actions">
        <button
          type="button"
          className="button"
          data-testid="add-map-cancel"
          onClick={() => void cancelImport()}
        >
          Cancel
        </button>
      </div>
    </section>
  );
}

function Result({ phase }: { phase: Extract<ImportPhase, { kind: 'done' }> }) {
  const { summary } = phase;
  const filed = phase.filing ? filingText(phase.filing) : null;
  const downloadable = useAtlas(
    (s) =>
      __ATLAS_DOWNLOADS__ &&
      downloadsOffered(s) &&
      s.game?.entry.id === phase.packId &&
      s.downloads.packFolder !== null,
  );
  return (
    <section className="dialog-section" data-testid="add-map-result">
      <p role="status">
        <strong>
          {phase.rebuilt
            ? `Rebuilt ${summary.game}.`
            : summary.refreshed
              ? `Updated ${summary.map} in ${summary.game}.`
              : `Added ${summary.map} to ${summary.game}.`}
        </strong>
      </p>
      {phase.guideId && !phase.rebuilt ? (
        <p className="muted" data-testid="add-map-guide">
          It is a page of the game’s guides now, with the credit of the site it came from.
          {phase.pictures ? ` ${PICTURES_COMING}` : ''}
        </p>
      ) : summary.checklist && !phase.rebuilt ? (
        <ChecklistResult checklist={summary.checklist} />
      ) : phase.guideId && summary.maps === 0 ? (
        // A game of pages built again: it has no map to give figures of.
        <p className="muted" data-testid="add-map-rebuilt-pages">
          {phase.writtenAgain && phase.writtenAgain.length > 0
            ? `Its ${numberFormat.format(phase.writtenAgain.length + 1)} saved pages were written again from what is kept on this computer.`
            : 'It was built again from what is kept on this computer.'}{' '}
          Nothing was downloaded.
          {phase.layout ? (
            <>
              {' '}
              <span data-testid="add-map-layout">{layoutText(phase.layout)}</span>
            </>
          ) : null}
          {filed ? (
            <>
              {' '}
              <span data-testid="add-map-filing">{filed}</span> Pages you moved yourself stay where
              you put them.
            </>
          ) : null}
        </p>
      ) : (
        <MapFigures phase={phase} downloadable={downloadable} />
      )}
      {phase.photos ? (
        <p className="muted small" data-testid="add-map-photos-note">
          {PHOTOS_COMING}
        </p>
      ) : null}
      <MapIconsChoice packId={phase.packId} />
      <SameTitleOfferCard gameId={phase.packId} />
      <div className="row-actions wrap">
        {phase.guideId && !phase.rebuilt ? (
          <button
            type="button"
            className="button button-primary"
            onClick={() => {
              const id = phase.guideId;
              closeAdding();
              leaveLibrary();
              if (id) openGuide(id);
            }}
          >
            Read it in Guides
          </button>
        ) : null}
        {__ATLAS_DOWNLOADS__ && downloadable && !summary.leftOut ? (
          <button
            type="button"
            className="button button-primary"
            data-testid="add-map-download"
            onClick={() => {
              closeAdding();
              openLibraryGame(phase.packId);
            }}
          >
            <UiIcon name="download" size={16} /> Download map images…
          </button>
        ) : null}
        <button
          type="button"
          className="button"
          onClick={() => {
            setDraft('');
            resetImport();
            focusAddBox();
          }}
        >
          Add another
        </button>
        <button
          type="button"
          className="button"
          data-testid="add-map-done"
          onClick={() => {
            closeAdding();
            openLibraryGame(phase.packId);
          }}
        >
          Open {summary.game}
        </button>
      </div>
    </section>
  );
}

/**
 * "Use this map's icons", for a game just added whose types name the icons
 * of the map it was read from: ticked, as the game's choice is until the
 * person turns it off (here or in the Library).
 */
function MapIconsChoice({ packId }: { packId: string }) {
  const game = useAtlas((s) => (s.game?.entry.id === packId ? s.game : null));
  const on = useTypePictures((s) => (s.gameId === packId ? s.on : true));
  if (!game || typePictureCount(game) === 0) return null;
  return (
    <label className="checkbox-row" data-testid="add-map-icons">
      <input
        type="checkbox"
        checked={on}
        onChange={(event) => {
          void chooseTypePictures(packId, event.target.checked);
        }}
      />
      <span>
        Use this map’s icons
        <span className="muted small pack-file-hint">
          Its types are drawn with the icons of the map it was read from, kept for your own use,
          once they are downloaded with its photos. Untick this for Atlas’s own icons.
        </span>
      </span>
    </label>
  );
}

/** Said when the location photos of a map just added are fetched (see `mapPhotos.ts`). */
const PHOTOS_COMING =
  'Its location photos are downloading now, one at a time with the pause set for downloads. When you download its map images, they go first and the photos go on after them. The Location photos card of the game in the Library shows how far it is.';

/** Said when the pictures of pages just added are being fetched (see `pagePictures.ts`). */
const PICTURES_COMING =
  'Its pictures are downloading now, one at a time, and show on the page as they arrive.';

/** The figures of a map that was added. */
function MapFigures({
  phase,
  downloadable,
}: {
  phase: Extract<ImportPhase, { kind: 'done' }>;
  downloadable: boolean;
}) {
  const { summary } = phase;
  return (
    <>
      <dl className="add-map-figures">
        <dt>Game</dt>
        <dd data-testid="add-map-game">{summary.game}</dd>
        <dt>Map</dt>
        <dd>{summary.map}</dd>
        <dt>Locations on this map</dt>
        <dd data-testid="add-map-locations">{numberFormat.format(summary.mapLocations)}</dd>
        <dt>Maps in this game</dt>
        <dd>{numberFormat.format(summary.maps)}</dd>
        <dt>Locations in this game</dt>
        <dd>{numberFormat.format(summary.locations)}</dd>
        <dt>Types</dt>
        <dd>{numberFormat.format(summary.categories)}</dd>
      </dl>
      {summary.picture ? (
        <p className="small" data-testid="add-map-picture">
          {pictureText(summary.picture)}
        </p>
      ) : null}
      {summary.leftOut ? (
        <LeftOut sentences={summary.leftOut} />
      ) : (
        <p className="muted small">
          {__ATLAS_DOWNLOADS__ && downloadable
            ? 'Its map images are not downloaded yet, so the markers show on a blank map until you download them.'
            : 'Its map images are not installed, so the markers show on a plain background.'}
        </p>
      )}
    </>
  );
}

/**
 * For maps made from the site's whole pictures (`ImportSummary.leftOut`):
 * their map images are made on this computer as the pictures are read,
 * and what was left out, one sentence each.
 */
function LeftOut({ sentences }: { sentences: readonly string[] }) {
  return (
    <>
      <p className="muted small" data-testid="add-map-cut">
        Its map images were made on this computer from the site’s pictures, so they are ready to
        use.
      </p>
      {sentences.length > 0 ? (
        <ul className="small" data-testid="add-map-left-out">
          {sentences.map((sentence, index) => (
            <li key={index}>{sentence}</li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** What a checklist page became. */
function ChecklistResult({ checklist }: { checklist: { items: number; leftOut: number } }) {
  return (
    <p data-testid="add-map-checklist">
      {checklist.items === 1
        ? 'It has 1 item'
        : `It has ${numberFormat.format(checklist.items)} items`}
      {checklist.leftOut > 0
        ? `. ${checklist.leftOut === 1 ? '1 row was' : `${numberFormat.format(checklist.leftOut)} rows were`} left out, because their locations are on maps that are not in this app yet; they are added when you add those maps.`
        : ', each one a location on the maps of this game.'}
    </p>
  );
}

/** "12 seconds so far", and after a while what may be holding the page up. */
/** A game of pages being built again from its saved pages: what happens, and how far it is. */
function SavedPagesProgress({
  importer,
  total,
  done,
  layingOut,
}: {
  importer: string;
  total: number;
  done: number | undefined;
  /** Each page is laid out as a browser shows it before it is written. */
  layingOut: boolean;
}) {
  const pages = `${numberFormat.format(total)} saved ${total === 1 ? 'page' : 'pages'}`;
  const figure =
    done === undefined
      ? 'Starting…'
      : done >= total
        ? `All ${numberFormat.format(total)} written. Saving the game…`
        : layingOut
          ? `Laying out page ${numberFormat.format(done + 1)} of ${numberFormat.format(total)}`
          : `${numberFormat.format(done)} of ${numberFormat.format(total)} pages`;
  return (
    <div data-testid="add-map-saved-pages">
      {layingOut ? (
        <p role="status">
          <strong>Laying out and writing the saved pages again…</strong> {importer} is building this
          game again from its {pages}, each laid out first as a browser shows it, with the wiki’s
          style sheets kept on this computer. Nothing is downloaded. With many pages this can take a
          few minutes.
        </p>
      ) : (
        <p role="status">
          <strong>Writing the saved pages again…</strong> {importer} is building this game again
          from its {pages}. Nothing is downloaded. With many pages this can take a few minutes.
        </p>
      )}
      <span
        className="meter"
        role="progressbar"
        aria-label="Saved pages written again"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done ?? 0}
        aria-valuetext={figure}
      >
        <span
          className="meter-fill"
          style={{ width: `${((done ?? 0) / Math.max(1, total)) * 100}%` }}
        />
      </span>
      <p className="muted small" data-testid="add-map-saved-pages-figure">
        {figure}
      </p>
    </div>
  );
}

/**
 * " Why it waits: <note>." after the words that say the page window waits,
 * once the page has waited long enough or asked for the person (see
 * `whyItWaits`). The note is the page's and the importer's text: shown as
 * plain text only.
 */
function WhyItWaits({ waiting }: { waiting: Parameters<typeof whyItWaits>[0] }) {
  const why = whyItWaits(waiting);
  return why ? (
    <>
      {' '}
      <span data-testid="add-map-why-it-waits">{why}</span>
    </>
  ) : null;
}

function OpenPage({ state }: { state: Extract<RunPageState, { kind: 'open' }> }) {
  const elapsed = Math.max(0, Math.round((state.now - state.startedAt) / 1000));
  const left = Math.max(0, state.waitSeconds - elapsed);
  if (state.asking) {
    return (
      <>
        <span className="small">
          <strong>Waiting to ask the site again</strong>
        </span>
        <span className="download-note small" data-testid="add-map-asking-again">
          {state.note}
        </span>
      </>
    );
  }
  return (
    <>
      <span className="small">
        <strong>
          {state.measuring
            ? 'Open: measuring the map picture from the page…'
            : state.attention
              ? 'Open: the page window is waiting for you'
              : state.loading
                ? 'Open: the page is loading…'
                : 'Open: waiting for the map data…'}
        </strong>{' '}
        <span className="muted">{formatDuration(elapsed)} so far</span>
      </span>
      {state.measuring ? null : state.attention ? (
        <span className="download-note small" data-testid="add-map-window-waiting">
          The page has loaded but has not provided its data. Look at the page window: if it asks you
          to sign in or to confirm you are a person, deal with it there, or close the window to
          stop. This app does not answer it for you, and it did not bring the window to the front.
          It waits{' '}
          {left > 60 ? `about ${Math.ceil(left / 60)} more minutes` : 'less than a minute more'}.
          <WhyItWaits waiting={state} />
        </span>
      ) : elapsed >= STILL_WAITING_SECONDS ? (
        <span className="download-note small" data-testid="add-map-still-waiting">
          Look at the page window: if it asks you to sign in, to confirm you are a person or to
          wait, deal with it there, or close the window to stop. This app waits{' '}
          {left > 60 ? `about ${Math.ceil(left / 60)} more minutes` : 'less than a minute more'}.
          <WhyItWaits waiting={state} />
        </span>
      ) : null}
    </>
  );
}

/** The state of one page of a run, in words. */
export function PageState({ state }: { state: RunPageState }) {
  switch (state.kind) {
    case 'waiting':
      return <span className="muted small">Waiting</span>;
    case 'open':
      return <OpenPage state={state} />;
    case 'converting':
      return state.waiting ? (
        <span className="small" data-testid="add-map-waiting-turn">
          <strong>Waiting for another change to this game…</strong>{' '}
          <span className="muted">{WAITING_TURN}</span>
        </span>
      ) : (
        <span className="small">
          <strong>
            {state.measuring
              ? 'Measuring the map picture…'
              : state.of === 'pages'
                ? 'Writing the page into its game…'
                : state.of === 'list'
                  ? 'Reading the list…'
                  : 'Building the map…'}
          </strong>
        </span>
      );
    case 'added':
      return (
        <span className="small">
          {state.refreshed ? 'Refreshed' : 'Added'} “{state.map}”{' '}
          <span className="muted">
            {state.refreshed ? 'in' : 'to'} {state.game}
            {state.guide ? ', a page of its guides' : ''}
            {state.checklist
              ? `, a checklist of ${state.checklist.items} ${state.checklist.items === 1 ? 'item' : 'items'}${
                  state.checklist.leftOut > 0
                    ? ` (${state.checklist.leftOut} left out until their maps are added)`
                    : ''
                }`
              : ''}
            {state.picture
              ? state.picture.page?.used
                ? `; map picture measured from the page (${state.picture.page.images} map images)`
                : state.picture.measured
                  ? `; map picture measured${state.picture.tiles === undefined ? '' : ` (${state.picture.tiles} map images)`}`
                  : '; map picture not measured, sized from the locations'
              : ''}
            {state.leftOut ? `. ${state.leftOut.join(' ')}` : ''}
          </span>
        </span>
      );
    case 'listed':
      return (
        <span className="small" data-testid="add-map-listed">
          {state.found
            ? `Read the page: ${numberFormat.format(state.count)} ${state.count === 1 ? 'map, wiki or guide' : 'maps, wikis and guides'}.`
            : state.game
              ? `Read the list of “${state.game}”: ${state.count} ${state.count === 1 ? 'page' : 'pages'} this app can add${
                  state.other > 0 ? `, ${state.other} it cannot add yet` : ''
                }.`
              : `Read the list: ${numberFormat.format(state.count)} ${state.count === 1 ? 'game' : 'games'}.`}
        </span>
      );
    case 'failed':
      return <span className="add-map-row-problem small">Not added: {state.message}</span>;
    case 'not-started':
      return <span className="muted small">Not started</span>;
  }
}

/** Several pages, one after another: each with its state, then a summary. */
function Run({
  run,
  shownPackId,
  update,
}: {
  run: RunState;
  shownPackId: string | null;
  update: boolean;
}) {
  const running = run.status === 'running';
  // The games maps were added to, by pack id.
  const games = new Map(
    run.pages.flatMap(({ state }) =>
      state.kind === 'added' ? [[state.packId, state.game] as const] : [],
    ),
  );
  const shownGame = (shownPackId && games.get(shownPackId)) ?? 'this game';
  const downloadable = useAtlas(
    (s) =>
      __ATLAS_DOWNLOADS__ &&
      downloadsOffered(s) &&
      shownPackId !== null &&
      s.game?.entry.id === shownPackId &&
      s.downloads.packFolder !== null,
  );
  const done = run.pages.filter(
    ({ state }) => state.kind === 'added' || state.kind === 'failed',
  ).length;
  // The game Open opens: the one shown, else the last one a page was added to.
  const lastAdded = run.pages.findLast(({ state }) => state.kind === 'added')?.state;
  const openId = shownPackId ?? (lastAdded?.kind === 'added' ? lastAdded.packId : null);
  const openTitle = openId ? games.get(openId) : undefined;
  const guides = run.pages.some(({ state }) => state.kind === 'added' && state.guide);
  const found = foundText(run);
  const foundCount = foundByLinks(run);
  return (
    <section
      className="dialog-section"
      aria-busy={running}
      data-testid="add-map-run"
      data-status={run.status}
    >
      {running ? (
        <p role="status">
          <strong>
            {update ? 'Updating' : 'Adding'} {run.pages.length}{' '}
            {run.pages.length === 1 ? 'page' : 'pages'}, one page at a time: {done} of{' '}
            {run.pages.length} done{found ? `, ${found}` : ''}.
          </strong>{' '}
          {found ? (
            <span className="muted" data-testid="add-map-run-found">
              The pages found by links were added to this session as the pages linking to them were
              read.
            </span>
          ) : null}{' '}
          {run.pausing ? <span className="muted">Opening the next page in a moment.</span> : null}
        </p>
      ) : (
        <p role="status" data-testid="add-map-summary">
          <strong>{runSummary(run)}.</strong>
          {foundCount > 0
            ? ` ${foundCount === 1 ? '1 of the pages was' : `${foundCount.toLocaleString('en')} of the pages were`} found by links on the pages read.`
            : ''}
        </p>
      )}
      {run.stopReason ? (
        <p
          className={run.stopReason === 'no-data' ? 'download-error' : 'download-note'}
          data-testid="add-map-stopped"
        >
          {stopReasonText(run.stopReason)}
        </p>
      ) : null}
      {running && run.stopRequested ? (
        <p className="download-note" data-testid="add-map-stopping">
          This app stops after the page that is open now. To stop at once, close the page window.
        </p>
      ) : null}
      <ol className="add-map-run-list">
        {run.pages.map((page) => (
          <li
            key={page.url}
            data-testid="add-map-run-page"
            data-state={page.state.kind}
            data-found={page.foundOn ? '' : undefined}
          >
            <span className="add-map-url">{page.url}</span>
            {page.foundOn ? (
              <span className="muted small">
                Found by a link on {titleFromAddress(page.foundOn)}
              </span>
            ) : null}
            <PageState state={page.state} />
          </li>
        ))}
      </ol>
      {run.leftOut > 0 ? (
        <p className="muted small">
          {run.leftOut === 1
            ? 'One address was left out, because this app cannot add maps from it.'
            : `${run.leftOut} addresses were left out, because this app cannot add maps from them.`}
        </p>
      ) : null}
      {/* No page kept: the person can choose another way to read the wiki. */}
      {!running && !update && games.size === 0 && run.pages[0] ? (
        <ChooseHowOffer page={run.pages[0].url} />
      ) : null}
      {/* Pages chosen beyond this go: how many are left, and the next go. */}
      {!running ? <QueuedPages /> : null}
      {!running
        ? [...games.keys()].map((packId) => <SameTitleOfferCard key={packId} gameId={packId} />)
        : null}
      {!running && run.pages.some(({ state }) => state.kind === 'added' && state.pictures) ? (
        <p className="muted small" data-testid="add-map-pictures-note">
          The pictures of these pages are downloading now, one at a time, and show on the pages as
          they arrive. The strip at the bottom of the Library shows how far it is.
        </p>
      ) : null}
      {!running && run.pages.some(({ state }) => state.kind === 'added' && state.photos) ? (
        <p className="muted small" data-testid="add-map-photos-note">
          The location photos of these maps are downloading now, one at a time with the pause set
          for downloads. When you download the map images of a game, they go first and its photos go
          on after them. The Location photos card of each game in the Library shows how far it is.
        </p>
      ) : null}
      {!running && run.pages.some(({ state }) => state.kind === 'added' && !state.guide) ? (
        <p className="muted small" data-testid="add-map-images-note">
          {__ATLAS_DOWNLOADS__ && downloadable
            ? games.size === 1
              ? `Map images of ${shownGame} are not downloaded yet, so the markers show on a blank map until you download them.`
              : `Map images are not downloaded with the maps. ${shownGame} is shown now; to download the images of another game, open that game in the Library.`
            : games.size === 1
              ? 'Its map images are not installed, so the markers show on a plain background.'
              : 'Their map images are not installed, so the markers show on a plain background.'}
        </p>
      ) : null}
      <p className="muted small">
        {running
          ? 'Stop ends the run after the page that is open now; the pages done stay added.'
          : `Add more empties the address box.${
              openTitle
                ? guides
                  ? ` Open ${openTitle} shows its pages here in the Library, to tick and read more of them.`
                  : ` Open ${openTitle} shows the game here in the Library.`
                : ' Done goes back to the Library.'
            }`}
      </p>
      <div className="row-actions wrap">
        {running ? (
          <button
            type="button"
            className="button"
            data-testid="add-map-stop"
            disabled={run.stopRequested}
            onClick={() => {
              stopRun();
            }}
          >
            Stop
          </button>
        ) : (
          <>
            {__ATLAS_DOWNLOADS__ && downloadable ? (
              <button
                type="button"
                className="button button-primary"
                data-testid="add-map-download"
                onClick={() => {
                  closeAdding();
                  if (shownPackId) openLibraryGame(shownPackId);
                }}
              >
                <UiIcon name="download" size={16} />{' '}
                {games.size === 1 ? 'Download map images…' : `Download map images of ${shownGame}…`}
              </button>
            ) : null}
            <button
              type="button"
              className="button"
              onClick={() => {
                setDraft('');
                resetImport();
                focusAddBox();
              }}
            >
              Add more
            </button>
            <button
              type="button"
              className="button"
              data-testid="add-map-done"
              onClick={() => {
                closeAdding();
                if (openId) openLibraryGame(openId);
              }}
            >
              {openTitle ? `Open ${openTitle}` : 'Done'}
            </button>
          </>
        )}
      </div>
    </section>
  );
}
