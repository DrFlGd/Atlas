import { LibraryStorage } from './SafetySettings';
import { SectionBoundary } from '../components/SectionBoundary';
import type { PackEntry, TitleRow } from '@atlas/core';
import { memo, useEffect } from 'react';
import { GamesListBar, GamesSections, TagChips } from '../components/GameListTools';
import { useRowWords, useGamesList } from '../state/gamesList';
import { BrowseStrip } from '../components/SiteReading';
import { UiIcon } from '../components/icons';
import { downloadsOffered, readsPackFilesOnly } from '../features';
import {
  gameKind,
  KIND_LABEL,
  loadAllGameFacts,
  statusLine,
  useGameFacts,
} from '../state/gameFacts';
import { followDownloads, useDownloadsView } from '../state/downloadsView';
import { runWhyItWaits, stopRun, updateAll, useImport } from '../state/importing';
import { checkForChanges } from '../state/importJobs';
import { foundText, waitingForPerson } from '../state/importRun';
import {
  openLibraryGame,
  setDownloadsOpen,
  setMoreOpen,
  showLibraryAdd,
  useLibrary,
  useOpenGameId,
  workspacesOffered,
} from '../state/libraryView';
import { reveal } from '../state/library';
import { ownGamesOffered } from '../state/ownGames';
import { pickPackFile } from '../state/packFile';
import { useAtlas } from '../state/store';
import { SourcesLine } from '../components/GameTitles';
import type { TagGroup, TaggedRow } from '../state/gameTags';
import { sourceToOpenNow, useTitleRows } from '../state/gameGroups';
import type { ListedPack, PackDetails } from '../desktop';
import { wikiPageCounts } from '../state/importsView';
import { listedPages, loadWikiNotes, useWikiNotes, type WikiNotes } from '../state/wikiNotes';
import { NewGameButton } from '../touch/OwnGames';
import { MagazinesButton } from '../guidebook/Magazines';
import { useHasMagazines } from '../state/magazines';
import { GamePane } from './GamePane';
import { GameCover } from '../components/GameCover';
import { CarryOn, FoundLine, OpenHomeButton } from './LibraryCovers';
import { useLibraryCovers } from '../touch/gameSwitching';
import { DownloadsPanel, DownloadsStrip } from './DownloadsPanel';
import { KeptPacksLine } from './KeptPacks';
import { useUpdatable } from './updatable';
import '../styles/library.css';

/**
 * The Library, in the desktop app: the games on this computer on the
 * left, each with what it is and one line on its state (with covers, a
 * grid of cards that takes the room); on the right the game open (see
 * `GamePane.tsx`). It is a section of the layout. In an app that adds from
 * sites (`workspacesOffered`), adding and Downloads are screens of the
 * Import workspace, and the Library holds the games alone.
 */
export function LibraryScreen() {
  const pane = useLibrary((s) => s.pane);
  const openId = useOpenGameId();
  const updatable = useUpdatable();
  const catalog = useAtlas((s) => s.catalog);
  const library = useAtlas((s) => s.library);

  const downloads = useAtlas(downloadsOffered);
  const downloadsOpen = useLibrary((s) => s.downloads);
  const reader = useAtlas(readsPackFilesOnly);
  const magazines = useHasMagazines();
  // With the Import workspace, adding and Downloads are its screens.
  const workspaces = useAtlas(workspacesOffered);
  const importing = useLibrary((s) => s.workspace === 'import') && workspaces;

  useEffect(() => {
    void loadAllGameFacts();
  }, [catalog, library]);

  // The jobs of the shell, followed while the Library is open.
  useEffect(() => {
    if (!__ATLAS_DOWNLOADS__ || !downloads) return;
    return followDownloads();
  }, [downloads]);

  // Esc closes the More menu or the Downloads panel.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open]')) return;
      const { more, downloads } = useLibrary.getState();
      if (more || downloads) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (more) setMoreOpen(false);
        else setDownloadsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
    };
  }, []);

  return (
    <div
      className="library"
      data-testid="library"
      data-pane={pane}
      data-workspace={workspaces ? (importing ? 'import' : 'library') : undefined}
      aria-label="Library"
    >
      <div className="library-columns">
        <aside className="library-side" aria-label="Games">
          <header className="library-side-head">
            <h1 className="library-heading">Library</h1>
          </header>
          <div className="library-side-body touch-scroll" data-scroll-root>
            <AddArea />
            <GameList openId={pane === 'game' ? openId : null} />
            {magazines ? (
              <div className="library-side-tools-block">
                <MagazinesButton variant="library" />
              </div>
            ) : null}
            <SideTools updatable={updatable.size > 0} />
            {__ATLAS_DOWNLOADS__ && downloads ? <LibraryStorage /> : null}
          </div>
        </aside>
        <main className="library-main">
          {openId ? (
            <GamePane key={openId} id={openId} updatable={updatable.has(openId)} />
          ) : (
            <p className="muted library-empty" data-testid="library-empty">
              Choose a game on the left.
              {reader
                ? ' To add a map, wiki or guide for a game, add its pack file (.atlaspack) with Add a pack file, put the file into the packs folder, or open it from your file manager.'
                : ''}
            </p>
          )}
        </main>
      </div>
      {workspaces ? (
        __ATLAS_DOWNLOADS__ && downloads && !importing ? (
          <KeptPacksLine />
        ) : null
      ) : __ATLAS_DOWNLOADS__ && downloads ? (
        <>
          {downloadsOpen ? (
            <SectionBoundary part="Downloads">
              <DownloadsPanel />
            </SectionBoundary>
          ) : null}
          <KeptPacksLine />
          <DownloadsStrip />
        </>
      ) : (
        <LibraryStrip />
      )}
    </div>
  );
}

/** In the desktop app without downloads: the pack files it reads its games from. */
function AddArea() {
  const reader = useAtlas(readsPackFilesOnly);
  return reader ? <PackFilesBox /> : null;
}

/**
 * Where the maps, wikis and guides of the desktop app without downloads
 * come from: pack files, in the packs folder, opened from the file
 * manager or added with Add a pack file (copied into the packs folder).
 */
function PackFilesBox() {
  return (
    <div className="library-side-tools-block" data-testid="library-pack-files">
      <button
        type="button"
        className="button button-block"
        data-testid="add-pack-file"
        onClick={() => void pickPackFile()}
      >
        Add a pack file…
      </button>
      <button
        type="button"
        className="button button-block"
        data-testid="open-packs-folder"
        onClick={() => {
          reveal({ kind: 'packs-folder' });
        }}
      >
        Open packs folder
      </button>
      <p className="muted small">
        Maps, wikis and guides for a game come in pack files (.atlaspack). Atlas reads every pack
        file in the packs folder, and one you open from your file manager. Add a pack file copies
        one into the packs folder.
      </p>
    </div>
  );
}

/**
 * The games on this computer, each with its type and one line on its state.
 * Games shown under one title are one row (see `state/gameGroups.ts`).
 */
function GameList({ openId }: { openId: string | null }) {
  const rows = useTitleRows();
  const games = useGamesList(rows, 'In the maps folder');
  const packs = useAtlas((s) => s.library?.packs);
  const shown = useAtlas((s) => s.game?.entry.id ?? null);
  const downloads = useAtlas(downloadsOffered);
  const facts = useGameFacts((s) => s.byId);
  const jobs = useDownloadsView((s) => s.jobs);
  const wikiNotes = useWikiNotes((s) => s.byImporter);
  const compact = games.view === 'compact';
  // Covers: each card with its game's cover, in a grid that takes the room (see `library.css`).
  const covers = games.view === 'covers';
  useLibraryCovers();
  // The notes on wikis' pages, for "38 of 412 pages read": read from this computer only.
  const importerIds = [
    ...new Set((packs ?? []).flatMap((pack) => (pack.imported ? [pack.imported.importerId] : []))),
  ].join(' ');
  useEffect(() => {
    for (const importerId of importerIds.split(' ').filter(Boolean)) {
      void loadWikiNotes(importerId);
    }
  }, [importerIds]);
  const words = useRowWords(compact ? games.items : NO_ROWS, 'In the maps folder');
  const titleIds = (row: TitleRow<PackEntry>) =>
    row.kind === 'title' ? row.entries.map((entry) => entry.id) : [row.entry.id];
  const skip = games.groupBy?.id ?? null;
  const cardList = (items: TaggedRow[]) => (
    <ul
      className={covers ? 'library-list library-covers' : 'library-list'}
      data-testid="library-list"
    >
      {items.map(cardRow)}
    </ul>
  );
  const compactList = (items: TaggedRow[], label: string) => (
    <ul className="library-compact-list" aria-label={label} data-testid="library-list">
      {items.map((item) => {
        const ids = titleIds(item.row);
        const said = words.get(item.id);
        return (
          <LibraryCompactRow
            key={item.id}
            item={item}
            tagGroups={games.tagGroups}
            skip={skip}
            current={openId !== null && ids.includes(openId)}
            shown={shown !== null && ids.includes(shown)}
            sources={said?.sources ?? ''}
            holds={said?.holds ?? null}
          />
        );
      })}
    </ul>
  );
  function cardRow(item: TaggedRow) {
    const { row } = item;
    const chips = (
      <TagChips
        tags={item.tags}
        tagGroups={games.tagGroups}
        skip={skip}
        className="library-row-line library-tags"
      />
    );
    if (row.kind === 'title') {
      const { group } = row;
      const ids = row.entries.map((entry) => entry.id);
      return (
        <li key={group.id}>
          <button
            type="button"
            className="library-row"
            aria-current={openId !== null && ids.includes(openId) ? 'true' : undefined}
            data-testid="library-title"
            data-group={group.id}
            onClick={() => {
              openLibraryGame(sourceToOpenNow(group) ?? ids[0]!);
            }}
          >
            {covers ? (
              <GameCover
                id={sourceToOpenNow(group) ?? ids[0]!}
                title={group.title}
                className="library-cover"
              />
            ) : null}
            <span className="library-row-top">
              <span className="library-row-title">{group.title}</span>
              {shown !== null && ids.includes(shown) ? (
                <span className="badge badge-done">Shown</span>
              ) : null}
            </span>
            <span className="library-row-line">
              <span className="library-kind library-kind-title">One title</span>
              <SourcesLine group={group} className="library-status" />
            </span>
            {chips}
            {covers ? <FoundLine ids={ids} /> : null}
          </button>
          {covers ? (
            <OpenHomeButton id={sourceToOpenNow(group) ?? ids[0]!} title={group.title} />
          ) : null}
        </li>
      );
    }
    const { entry } = row;
    const listed = packs?.find((p) => p.id === entry.id);
    const own = facts[entry.id];
    const kind = gameKind(listed, own?.details ?? null);
    const line = statusLine({
      kind,
      facts: own,
      jobs: {
        images:
          jobs.find((job) => job.packId === entry.id && job.kind === 'images')?.job ??
          own?.images?.job ??
          null,
        photos:
          jobs.find((job) => job.packId === entry.id && job.kind === 'photos')?.job ??
          own?.photos?.job ??
          null,
      },
      downloads: __ATLAS_DOWNLOADS__ && downloads,
      wikiPages:
        kind === 'wiki' && own?.details ? wikiPagesOf(listed, own.details, wikiNotes) : null,
    });
    return (
      <li key={entry.id}>
        <button
          type="button"
          className="library-row"
          aria-current={entry.id === openId ? 'true' : undefined}
          data-testid="library-game"
          data-pack={entry.id}
          onClick={() => {
            openLibraryGame(entry.id);
          }}
        >
          {covers ? (
            <GameCover id={entry.id} title={entry.title} className="library-cover" />
          ) : null}
          <span className="library-row-top">
            <span className="library-row-title">{entry.title}</span>
            {listed?.personalUse ? (
              <span className="badge" data-testid="library-personal-use">
                For personal use
              </span>
            ) : null}
            {entry.id === shown ? <span className="badge badge-done">Shown</span> : null}
          </span>
          <span className="library-row-line">
            <span className={`library-kind library-kind-${kind}`}>{KIND_LABEL[kind]}</span>
            {line.text ? (
              <span
                className={`library-status library-status-${line.tone}`}
                data-testid="library-status"
              >
                {line.text}
              </span>
            ) : null}
          </span>
          {chips}
          {line.progress !== undefined ? (
            <span className="meter meter-small" aria-hidden="true">
              <span className="meter-fill" style={{ width: `${line.progress * 100}%` }} />
            </span>
          ) : null}
          {covers ? <FoundLine ids={[entry.id]} /> : null}
        </button>
        {covers ? <OpenHomeButton id={entry.id} title={entry.title} /> : null}
      </li>
    );
  }
  return (
    <section className="library-list-section" aria-labelledby="library-games-heading">
      <h2 className="library-group-title" id="library-games-heading">
        Games on this computer
      </h2>
      {rows.length > 1 ? (
        <GamesListBar
          filter={games.filter}
          onFilter={games.setFilter}
          view={games.view}
          groupBy={games.groupBy}
          tagGroups={games.tagGroups}
          total={rows.length}
          shown={games.shown.length}
        />
      ) : null}
      {covers ? <CarryOn /> : null}
      <div className="library-games" data-view={games.view} data-testid="library-games">
        <GamesSections
          sections={games.sections}
          groupBy={games.groupBy}
          shown={games.shown}
          folded={games.folded}
          finding={games.finding}
          list={compact ? compactList : cardList}
        />
      </div>
    </section>
  );
}

/**
 * A wiki's "5 of 8 pages read", counted as Imports counts it: the pages its
 * contents list (less those left out) and those found by links, read or not.
 * Without its contents on this computer, only the pages read.
 */
function wikiPagesOf(
  listed: ListedPack | undefined,
  details: PackDetails,
  notesBy: Record<string, WikiNotes>,
): { read: number; listed: number | null } {
  const read = details.contents.guides;
  const notes = listed?.imported ? notesBy[listed.imported.importerId] : undefined;
  const pages = listed?.pages ?? [];
  if (listedPages(notes, pages) === null) return { read, listed: null };
  const counts = wikiPageCounts({ pages }, notes, read);
  return counts ? { read: counts.read, listed: counts.total } : { read, listed: null };
}

const NO_ROWS: TaggedRow[] = [];

/**
 * A game, or a title, as one short row: its name, where it came from and
 * what it holds in small text, a few of its tags, and More. Drawn again only
 * when what it shows changes.
 */
const LibraryCompactRow = memo(function LibraryCompactRow({
  item,
  tagGroups,
  skip,
  current,
  shown,
  sources,
  holds,
}: {
  item: TaggedRow;
  tagGroups: readonly TagGroup[];
  /** The group the games are grouped by: its tags are not repeated under its heading. */
  skip: string | null;
  current: boolean;
  shown: boolean;
  sources: string;
  holds: string | null;
}) {
  const { row } = item;
  const title = row.kind === 'title' ? row.group.title : row.entry.title;
  const open = () => {
    if (row.kind === 'title') {
      openLibraryGame(sourceToOpenNow(row.group) ?? row.entries[0]!.id);
    } else openLibraryGame(row.entry.id);
  };
  const line = holds ? `${sources} · ${holds}` : sources;
  return (
    <li className="library-compact" data-current={current}>
      <button
        type="button"
        className="library-compact-main"
        aria-current={current ? 'true' : undefined}
        data-testid={row.kind === 'title' ? 'library-title' : 'library-game'}
        data-pack={row.kind === 'game' ? row.entry.id : undefined}
        data-group={row.kind === 'title' ? row.group.id : undefined}
        onClick={open}
      >
        <span className="library-compact-top">
          <span className="library-compact-name">{title}</span>
          {shown ? <span className="badge badge-done">Shown</span> : null}
          <TagChips
            tags={item.tags}
            tagGroups={tagGroups}
            skip={skip}
            limit={2}
            className="library-compact-tags"
          />
        </span>
        <span className="library-compact-line" title={line} data-testid="library-compact-line">
          {line}
        </span>
      </button>
      <button
        type="button"
        className="icon-button library-compact-more"
        aria-label={`More for ${title}`}
        title="Opens the game here with its More menu"
        aria-haspopup="menu"
        data-testid="library-compact-more"
        onClick={() => {
          open();
          setMoreOpen(true);
          // The menu is beside the list: the focus goes to its first row.
          requestAnimationFrame(() => {
            document
              .querySelector<HTMLElement>('[data-testid="library-more-menu"] [role="menuitem"]')
              ?.focus();
          });
        }}
      >
        <UiIcon name="more" size={18} />
      </button>
    </li>
  );
});

/** Under the list: checking every game for changes, and making a map for a game from a picture. */
function SideTools({ updatable }: { updatable: boolean }) {
  const canMake = useAtlas(ownGamesOffered);
  const downloads = useAtlas((s) => __ATLAS_DOWNLOADS__ && downloadsOffered(s));
  if (!updatable && !canMake) return null;
  return (
    <div className="library-side-tools-block">
      {updatable && downloads ? (
        <>
          <button
            type="button"
            className="button button-block"
            data-testid="check-all-games"
            onClick={() => void checkForChanges()}
          >
            Check all my games
          </button>
          <p className="muted small">
            Asks the site of each wiki and guide which pages changed, and reads only those and the
            new ones, as jobs in Downloads.
          </p>
        </>
      ) : null}
      {updatable ? (
        <>
          <button
            type="button"
            className="button button-block"
            data-testid="update-all"
            onClick={() => void updateAll()}
          >
            Check every game for changes…
          </button>
          <p className="muted small">
            Lists the games added from web pages, all ticked. Their pages are read only after you
            press Check, one at a time.
          </p>
        </>
      ) : null}
      {canMake ? <NewGameButton /> : null}
    </div>
  );
}

/**
 * The strip at the bottom of the Library: the pages being read now, with
 * Stop, and a way back to them. Map image and photo jobs show on their
 * games' cards and lines.
 */
function LibraryStrip() {
  const phase = useImport((s) => s.phase);
  const pane = useLibrary((s) => s.pane);
  if (phase.kind === 'browse' && !phase.ended) return <BrowseStrip phase={phase} />;
  if ((phase.kind !== 'run' && phase.kind !== 'listing') || phase.run.status !== 'running') {
    return null;
  }
  const pages = phase.run.pages;
  const done = pages.filter(
    (page) =>
      page.state.kind !== 'waiting' &&
      page.state.kind !== 'open' &&
      page.state.kind !== 'converting',
  ).length;
  const total = pages.length;
  const found = foundText(phase.run);
  // Why the page window waits, when the page open now has waited long enough to say.
  const why = runWhyItWaits(phase.run);
  return (
    <footer className="library-strip" data-testid="library-strip" aria-label="Now">
      <span className="library-strip-now">
        <strong>Now:</strong> reading page {Math.min(done + 1, total)} of {total}
        {found ? `, ${found}` : ''}
        {phase.run.stopRequested ? ', stopping after this page' : ''}
        {waitingForPerson(phase.run) ? '. The page window is waiting for you' : ''}
        {waitingForPerson(phase.run) && why ? `. ${why.replace(/\.$/u, '')}` : ''}
      </span>
      <span className="meter meter-small library-strip-meter" aria-hidden="true">
        <span className="meter-fill" style={{ width: `${(done / Math.max(1, total)) * 100}%` }} />
      </span>
      {pane !== 'add' ? (
        <button type="button" className="button button-small" onClick={showLibraryAdd}>
          See the pages
        </button>
      ) : null}
      <button
        type="button"
        className="button button-small"
        data-testid="library-strip-stop"
        disabled={phase.run.stopRequested}
        title="Stops after the page that is open now; what was read is kept"
        onClick={stopRun}
      >
        Stop
      </button>
    </footer>
  );
}
