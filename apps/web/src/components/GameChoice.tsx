import { useEffect, useId, useState, type ReactNode } from 'react';
import { HOME_PAGE_KIND, MAP_KIND, SECTION_PAGE_KIND } from '@atlas/importer-api';
import { numberFormat } from '../state/derived';
import {
  choicePageKeys,
  chosenPages,
  filterGames,
  overCap,
  pageAnswers,
  goRoom,
  pagesLeft,
  planPick,
  type Choice,
  type ChoicePage,
  type GamePick,
} from '../state/gameChoice';
import {
  confirmChoice,
  confirmUpdateGames,
  readPickedGames,
  resetImport,
  setCatalogueQuery,
  siteNoticeOf,
  stopRun,
  tickCatalogueGames,
  tickChoiceFrom,
  tickChoicePages,
  tickUpdateGames,
  toggleCatalogueGame,
  toggleChoice,
  toggleChoiceGroup,
  toggleUpdateGame,
  updateCatalogue,
  type ImportPhase,
  type ListingPurpose,
} from '../state/importing';
import { MAX_RUN_ADDRESSES, stopReasonText, type RunState } from '../state/importRun';
import { planGames } from '../state/gameSession';
import {
  addChoiceToDownloads,
  jobReadingSiteOf,
  saveChoiceAsJob,
  useImportJobs,
} from '../state/importJobs';
import { SaveAsJob } from './ImportJobs';
import { selectShown, shownCount } from '../state/selectShown';
import { FollowLinksChoice } from './FollowLinks';
import { MeasureFromPage } from './MeasureFromPage';
import { localDate } from './packFileText';
import { SelectShown } from './SelectShown';
import { InfoTip } from '../importer/ui';
import { UsedDefaults } from './AddingChoices';

/**
 * The steps of Add a map that come before pages are added: reading game
 * pages or a site's list of games, ticking games, and ticking pages.
 */

const plural = (count: number, one: string, many: string) =>
  `${numberFormat.format(count)} ${count === 1 ? one : many}`;

const LISTING_HEAD: Record<ListingPurpose, (count: number, site: string) => string> = {
  game: () => 'Reading the list of the game’s pages…',
  update: (count) =>
    count === 1
      ? 'Reading the game page, to see which maps it lists now…'
      : `Reading ${count} game pages, one at a time, to see which maps they list now…`,
  catalogue: () => 'Reading the list of games…',
  'catalogue-games': (count) =>
    count === 1
      ? 'Reading the game page of the game you ticked…'
      : `Reading the game pages of ${count} games, one at a time…`,
  'finder-list': (count, site) =>
    count === 1
      ? `Reading the list of ${site}…`
      : `Reading the list of ${site}, ${count} pages so far, one at a time…`,
  'finder-search': (_count, site) => `Searching ${site}…`,
};

/** Game pages or a list of games being read, one at a time. */
export function Listing({
  run,
  purpose,
  site = 'the site',
  PageState,
}: {
  run: RunState;
  purpose: ListingPurpose;
  /** The site whose list or search is read. */
  site?: string | undefined;
  PageState: (props: { state: RunState['pages'][number]['state'] }) => ReactNode;
}) {
  const finding = purpose === 'finder-list' || purpose === 'finder-search';
  const running = run.status === 'running';
  return (
    <section
      className="dialog-section"
      aria-busy={running}
      data-testid="add-map-listing"
      data-purpose={purpose}
      data-status={run.status}
    >
      <p role="status">
        <strong>{LISTING_HEAD[purpose](run.pages.length, site)}</strong>{' '}
        {running && run.pausing ? (
          <span className="muted">Opening the next page in a moment.</span>
        ) : null}
      </p>
      <p className="muted small">
        {finding
          ? 'At the pace the site’s rules file sets. If a page opens in a window and asks you to confirm you are a person, do that there: this app does not answer it. Nothing is added until you tick what to add.'
          : 'Each page opens in a window of its own. If it asks you to sign in or to confirm you are a person, do that there. Nothing is added until you have chosen what to add.'}
      </p>
      {run.stopReason && run.stopReason !== 'cancelled' ? (
        <p className="download-note" data-testid="add-map-stopped">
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
          <li key={page.url} data-testid="add-map-listing-page" data-state={page.state.kind}>
            <span className="add-map-url">{page.url}</span>
            <PageState state={page.state} />
          </li>
        ))}
      </ol>
      {running && run.pages.length > 1 ? (
        <div className="row-actions">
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
        </div>
      ) : null}
    </section>
  );
}

/** A site's list of games: search it and tick the games to add. */
export function CataloguePick({ pick }: { pick: GamePick }) {
  const searchId = useId();
  const shown = filterGames(pick.games, pick.query);
  // "Tick all" and "Tick none": the games the search shows.
  const selection = selectShown(
    shown.map((game) => game.id),
    pick.ticked,
  );
  const searching = pick.query.trim() !== '';
  const plan = planPick(pick);
  const ticked = pick.ticked.length;
  const reading = plan.games.filter((game) => !game.direct).length;
  return (
    <section className="dialog-section" data-testid="add-map-catalogue">
      <p>
        <strong>
          {plural(pick.games.length, 'game', 'games')} on {pick.site ?? pick.importerTitle}.
        </strong>{' '}
        Tick the games to add. This app then opens the game page of each, one at a time, and lists
        their maps for you to choose from.
      </p>
      {pick.keptFrom !== null ? (
        <p className="muted small" data-testid="add-map-catalogue-kept">
          This is the list as this app read it on {localDate(pick.keptFrom)}. Games the site added
          since then are not in it. Update the list reads the site’s list again, one page.{' '}
          <button
            type="button"
            className="link-button"
            data-testid="add-map-catalogue-update"
            onClick={() => void updateCatalogue()}
          >
            Update the list
          </button>
        </p>
      ) : null}
      <label htmlFor={searchId} className="field-label">
        Find a game
      </label>
      <input
        id={searchId}
        type="search"
        className="text-input"
        autoComplete="off"
        spellCheck={false}
        placeholder="Name of a game"
        data-testid="add-map-catalogue-search"
        value={pick.query}
        autoFocus
        onChange={(event) => {
          setCatalogueQuery(event.target.value);
        }}
      />
      {shown.length === 0 ? (
        <p className="muted small" data-testid="add-map-catalogue-none">
          No game matches “{pick.query}”.
        </p>
      ) : (
        <SelectShown
          selection={selection}
          label={searching ? 'Select the games this search shows' : 'Select the games listed'}
          testId="add-map-catalogue-select"
          text={`${searching ? 'This search shows' : 'The list has'} ${shownCount(selection, 'game', 'games')}.`}
          onTick={tickCatalogueGames}
        />
      )}
      {shown.length === 0 ? null : (
        <ul className="add-map-pick-list" data-testid="add-map-catalogue-list">
          {shown.map((game) => {
            const id = `${searchId}-${game.id}`;
            return (
              <li key={game.id} data-testid="add-map-catalogue-game" data-game={game.id}>
                <label htmlFor={id} className="checkbox-row">
                  <input
                    id={id}
                    type="checkbox"
                    checked={pick.ticked.includes(game.id)}
                    onChange={() => {
                      toggleCatalogueGame(game.id);
                    }}
                  />
                  <span>{game.name}</span>
                </label>
                {game.added ? <span className="badge badge-done">In your maps folder</span> : null}
                {game.maps !== undefined ? (
                  <span className="muted small">{plural(game.maps, 'map', 'maps')}</span>
                ) : game.direct ? (
                  <span className="muted small">One map</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {plan.leftOut.length > 0 ? (
        <p className="download-note" data-testid="add-map-catalogue-cap">
          This app opens at most {MAX_RUN_ADDRESSES} pages at a time
          {pick.keptFrom === null ? ', and the list of games was one of them' : ''}. Each game needs
          its game page and at least one map, so only the first{' '}
          {plural(plan.games.length, 'ticked game fits', 'ticked games fit')} in this session. These
          are left for afterwards: {plan.leftOut.map((game) => game.name).join(', ')}. Add the
          ticked games one at a time adds them all, one game after another.
        </p>
      ) : null}
      <div className="row-actions wrap">
        <button
          type="button"
          className="button button-primary"
          data-testid="add-map-catalogue-confirm"
          disabled={plan.games.length === 0}
          onClick={() => void readPickedGames()}
        >
          {ticked === 0
            ? 'Tick the games to add'
            : reading === 0
              ? `List the maps of ${plural(plan.games.length, 'game', 'games')}`
              : `Read ${plural(reading, 'game page', 'game pages')}`}
        </button>
        {ticked > 1 ? (
          <button
            type="button"
            className="button"
            data-testid="add-map-catalogue-session"
            onClick={() => void planGames(pick)}
          >
            Add the ticked games one at a time
          </button>
        ) : null}
        <button
          type="button"
          className="button"
          onClick={() => {
            resetImport();
          }}
        >
          Back
        </button>
      </div>
    </section>
  );
}

/** "Update all…": the games to update, all ticked, before anything opens. */
export function UpdateGames({ phase }: { phase: Extract<ImportPhase, { kind: 'update-games' }> }) {
  const baseId = useId();
  const ticked = phase.games.filter((game) => phase.ticked.includes(game.packId));
  const reading = ticked.filter((game) => game.address !== null).length;
  const selection = selectShown(
    phase.games.map((game) => game.packId),
    phase.ticked,
  );
  if (phase.games.length === 0) {
    return (
      <section className="dialog-section" data-testid="add-map-update-games">
        <p role="status">
          <strong>There is nothing to update.</strong> No game in your maps folder was added from
          web pages that this app can read.
        </p>
        <div className="row-actions">
          <button
            type="button"
            className="button"
            onClick={() => {
              resetImport();
            }}
          >
            Back
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className="dialog-section" data-testid="add-map-update-games">
      <p>
        <strong>Update games from their site.</strong> This app opens the game page of each ticked
        game, one at a time, and then lists its maps, new ones included, for you to choose which to
        refresh or add. Nothing is changed until you have chosen.
      </p>
      <SelectShown
        selection={selection}
        label="Select the games to update"
        testId="add-map-update-select"
        text={`The list has ${shownCount(selection, 'game', 'games')}.`}
        onTick={tickUpdateGames}
      />
      <ul className="add-map-pick-list">
        {phase.games.map((game) => {
          const id = `${baseId}-${game.packId}`;
          return (
            <li key={game.packId} data-testid="add-map-update-game" data-pack={game.packId}>
              <label htmlFor={id} className="checkbox-row">
                <input
                  id={id}
                  type="checkbox"
                  checked={phase.ticked.includes(game.packId)}
                  onChange={() => {
                    toggleUpdateGame(game.packId);
                  }}
                />
                <span>{game.title}</span>
              </label>
              <span className="muted small">
                {game.address
                  ? `Reads its game page on ${game.importerTitle}.`
                  : `${game.importerTitle} gives no game page for it, so the ${plural(game.recorded.length, 'page', 'pages')} it was made from are listed.`}
              </span>
            </li>
          );
        })}
      </ul>
      {reading > pagesLeft(0) - 1 ? (
        <p className="download-note" role="alert">
          That is {plural(reading, 'game page', 'game pages')}, and this app opens at most{' '}
          {MAX_RUN_ADDRESSES} pages at a time. Untick some games and update them afterwards.
        </p>
      ) : null}
      <div className="row-actions wrap">
        <button
          type="button"
          className="button button-primary"
          data-testid="add-map-update-confirm"
          disabled={ticked.length === 0 || reading > pagesLeft(0) - 1}
          onClick={() => void confirmUpdateGames()}
        >
          {reading === 0
            ? `List the maps of ${plural(ticked.length, 'game', 'games')}`
            : `Read ${plural(reading, 'game page', 'game pages')}`}
        </button>
        <button
          type="button"
          className="button"
          onClick={() => {
            resetImport();
          }}
        >
          Cancel
        </button>
      </div>
    </section>
  );
}

/** The state of a page in the choice, in words. */
function pageNote(page: ChoicePage): { text: string; tone: 'new' | 'added' | 'off' } {
  if (!page.supported) return { text: 'Not supported yet', tone: 'off' };
  if (page.added) {
    return {
      text: page.unlisted
        ? 'Already added (will be refreshed); its game page no longer lists it'
        : 'Already added (will be refreshed)',
      tone: 'added',
    };
  }
  return { text: 'New', tone: 'new' };
}

/** What a kind of page is called in the list. */
const kindLabel = (kind: string) =>
  kind === MAP_KIND
    ? 'Map'
    : kind === HOME_PAGE_KIND
      ? 'Home page'
      : kind === SECTION_PAGE_KIND
        ? 'Section'
        : kind;

/** What the importer says about reading a listed game's site, above its pages. */
function ChoiceNotice({ importerId, url }: { importerId: string; url: string | null }) {
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    (url === null ? Promise.resolve(null) : siteNoticeOf(importerId, url)).then(
      (found) => {
        if (live) setNotice(found);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [importerId, url]);
  return notice ? (
    <p className="site-notice" data-testid="add-map-choose-notice">
      {notice}
    </p>
  ) : null;
}

/** The pages of one or more games, with tick boxes. */
export function ChoosePages({ choice }: { choice: Choice }) {
  const baseId = useId();
  const [query, setQuery] = useState('');
  const searching = query.trim() !== '';
  const pageCount = choice.games.reduce((sum, game) => sum + game.pages.length, 0);
  const chosen = chosenPages(choice);
  const maps = chosen.length;
  // A job in Downloads reads the site of the pages ticked: Add offers to queue them after it.
  const busyJob = useImportJobs((s) =>
    jobReadingSiteOf(
      chosen.map((page) => page.url),
      s.queue,
    ),
  );
  const over = overCap(choice);
  // With nothing ticked, what the list offers says whether these are maps or pages.
  const counted = (page: ChoicePage) => (maps === 0 ? page.supported : page.checked);
  const allMaps = choice.games.every((game) =>
    game.pages.every((page) => !counted(page) || page.kind === MAP_KIND),
  );
  const noun = allMaps ? ['map', 'maps'] : ['page', 'pages'];
  const verb = choice.mode === 'update' ? 'Update' : 'Add';
  const queues = choice.games.some((game) => game.queues);
  // A wiki read page by page: how far the go follows the links of its pages.
  const followFor = choice.games.find((game) => game.queues)?.importerId ?? null;
  const windowed = choice.games.some((game) => game.inWindow);
  const left = goRoom(choice);
  // "Tick all" and "Tick none": every page of every game listed that this app can add, that the find box shows.
  const keys = choicePageKeys(choice, query);
  const selection = selectShown(keys.shown, keys.ticked);
  const unsupported = choice.games.some((game) => game.pages.some((page) => !page.supported));
  return (
    <section className="dialog-section" data-testid="add-map-choose" data-mode={choice.mode}>
      <p>
        <strong>
          {choice.mode === 'update'
            ? `Choose the ${noun[1]} to refresh or add.`
            : choice.games.length === 1
              ? `Choose what to add from ${choice.games[0]!.title}.`
              : 'Choose what to add.'}
        </strong>{' '}
        {queues
          ? 'Tick the pages to read; this app reads them at the pace the site’s rules file sets.'
          : 'Everything this app can add is ticked to start with, maps first.'}
      </p>
      <UsedDefaults part="add" testId="choose-defaults-line" />
      {choice.capped > 0 ? (
        <p className="download-note" data-testid="add-map-choose-capped">
          This app opens at most {MAX_RUN_ADDRESSES} pages at a time
          {choice.opened > 0
            ? `, and ${plural(choice.opened, 'page was', 'pages were')} opened already to read the lists`
            : ''}
          , so {plural(choice.capped, 'page was', 'pages were')} left unticked. Add them afterwards.
        </p>
      ) : null}
      {choice.leftOut.length > 0 ? (
        <p className="download-note" data-testid="add-map-choose-left-out">
          These games did not fit in this session, so their game pages were not read:{' '}
          {choice.leftOut.join(', ')}. Add them afterwards.
        </p>
      ) : null}
      {pageCount > 1 ? (
        <>
          <label htmlFor={`${baseId}-find`} className="field-label">
            Find a page
          </label>
          <input
            id={`${baseId}-find`}
            type="search"
            className="text-input"
            autoComplete="off"
            spellCheck={false}
            placeholder="Words of its name or section"
            data-testid="add-map-choose-search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
          />
        </>
      ) : null}
      {searching && selection.shown === 0 ? (
        <p className="muted small" data-testid="add-map-choose-none">
          No page matches “{query}”.
        </p>
      ) : null}
      {selection.shown > 0 ? (
        <SelectShown
          selection={selection}
          label={searching ? 'Select the pages this search shows' : 'Select the pages listed'}
          testId="add-map-choose-select"
          text={`${
            searching
              ? 'This search shows'
              : choice.games.length > 1
                ? `The ${numberFormat.format(choice.games.length)} games listed have`
                : 'The list has'
          } ${shownCount(selection, 'page', 'pages')}.${
            unsupported ? ' Pages this app cannot add yet are never ticked.' : ''
          }`}
          onTick={tickChoicePages}
        />
      ) : null}
      {choice.games.map((game) => {
        const pages = game.pages.filter((page) => pageAnswers(page, query));
        if (searching && pages.length === 0) return null;
        return (
          <fieldset
            key={game.key}
            className="add-map-choice-game"
            data-testid="add-map-choose-game"
            data-game={game.key}
            data-source={game.source}
          >
            <legend>
              <strong>{game.title}</strong>
            </legend>
            {game.note ? <p className="muted small">{game.note}</p> : null}
            <ChoiceNotice importerId={game.importerId} url={game.pages[0]?.url ?? null} />
            {pages.length === 0 ? (
              <p className="muted small">There are no pages to choose from.</p>
            ) : (
              <ul className="add-map-pick-list">
                {pages.map((page, index) => {
                  const id = `${baseId}-${game.key}-${index}`;
                  const note = pageNote(page);
                  const group = page.group && page.group !== pages[index - 1]?.group;
                  return (
                    <li
                      key={page.url}
                      data-testid="add-map-choose-page"
                      data-kind={page.kind}
                      data-state={note.tone}
                      data-url={page.url}
                    >
                      {group && game.queues ? (
                        <button
                          type="button"
                          className="link-button add-map-choice-group small"
                          data-testid="add-map-choose-group"
                          title={`Tick or untick every page under ${page.group}`}
                          onClick={() => {
                            toggleChoiceGroup(game.key, page.group);
                          }}
                        >
                          {page.group}
                        </button>
                      ) : group ? (
                        <span className="add-map-choice-group small">{page.group}</span>
                      ) : null}
                      <label htmlFor={id} className="checkbox-row">
                        <input
                          id={id}
                          type="checkbox"
                          checked={page.checked}
                          disabled={!page.supported}
                          onChange={() => {
                            toggleChoice(game.key, page.url);
                          }}
                        />
                        <span>{page.title}</span>
                      </label>
                      <span className="muted small">
                        {kindLabel(page.kind)} ·{' '}
                        <span className={note.tone === 'new' ? 'badge' : undefined}>
                          {note.text}
                        </span>
                        {game.queues && page.supported ? (
                          <>
                            {' · '}
                            <button
                              type="button"
                              className="link-button"
                              data-testid="add-map-choose-from"
                              onClick={() => {
                                tickChoiceFrom(game.key, page.url);
                              }}
                            >
                              From here on
                            </button>
                          </>
                        ) : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </fieldset>
        );
      })}
      {over ? (
        <p className="download-error" role="alert" data-testid="add-map-choose-over">
          {over}
        </p>
      ) : null}
      <div className="choose-bar" data-testid="choose-advanced" data-open="true">
        {followFor ? <FollowLinksChoice importerId={followFor} /> : null}
        <InfoTip label="About choosing pages" testId="add-map-choose-how">
          {queues && windowed ? (
            <>
              A section’s name ticks or unticks every page under it; “From here on” ticks a page and
              every page after it. This site shows its pages only to a person, so this app opens the
              pages you tick in a window of its own, at the pace the site’s rules file sets; the
              window comes to the front for the first page only, so you can put it aside. If a page
              asks you to confirm you are a person, do that in the window. If you stop it or close
              the window, it keeps the rest, and Add offers to continue with them another time.
            </>
          ) : queues ? (
            <>
              A section’s name ticks or unticks every page under it; “From here on” ticks a page and
              every page after it. This app reads the pages you tick in one session, at the pace the
              site’s rules file sets. If you stop it or the site asks it to wait, it keeps the rest,
              and Add offers to continue with them another time. Once pages are read, the import’s
              Pages tab lists all of the wiki’s pages, to tick and read more.
            </>
          ) : (
            <>
              Pages this app cannot add yet are listed so you know they are there. Adding a page
              that is already in the Library refreshes it.
            </>
          )}
        </InfoTip>
        {__ATLAS_DOWNLOADS__ ? <MeasureFromPage urls={chosen.map((page) => page.url)} /> : null}
      </div>
      {busyJob ? (
        <p className="muted small" role="status" data-testid="add-map-choose-job-busy">
          A job in Downloads reads this site now, and a site is read by one session at a time. Press
          Add to Downloads: these pages are read when that job is done.
        </p>
      ) : null}
      <div className="row-actions wrap">
        <SaveAsJob
          testId="add-map-choose-save-job"
          disabled={maps === 0}
          onSave={saveChoiceAsJob}
        />
        {busyJob ? (
          <button
            type="button"
            className="button button-primary"
            data-testid="add-map-choose-to-downloads"
            disabled={maps === 0}
            onClick={() => void addChoiceToDownloads()}
          >
            Add to Downloads
          </button>
        ) : null}
        <button
          type="button"
          className={busyJob ? 'button' : 'button button-primary'}
          data-testid="add-map-choose-confirm"
          disabled={maps === 0 || over !== null || busyJob !== null}
          onClick={() => void confirmChoice()}
        >
          {maps === 0
            ? `Tick the ${noun[1]} to ${verb.toLowerCase()}`
            : queues && maps > left
              ? `Read ${left} now, keep ${maps - left} for later`
              : `${verb} ${plural(maps, noun[0]!, noun[1]!)}`}
        </button>
        <button
          type="button"
          className="button"
          onClick={() => {
            resetImport();
          }}
        >
          Cancel
        </button>
      </div>
    </section>
  );
}
