import { SectionBoundary } from '../components/SectionBoundary';
import { useEffect, useMemo, useState } from 'react';
import { UiIcon } from '../components/icons';
import { downloadsOffered } from '../features';
import { followDownloads } from '../state/downloadsView';
import { KIND_LABEL, loadAllGameFacts, refreshChangedGames } from '../state/gameFacts';
import { loadJobs } from '../state/importJobs';
import {
  IMPORT_FILTERS,
  liveWord,
  matchesImportFilter,
  type ImportFilter,
} from '../state/importsView';
import { openImport, showImportPane, useLibrary } from '../state/libraryView';
import { useAtlas } from '../state/store';
import { ImportView } from './ImportView';
import { Chip, Ring, StateDot } from './ui';
import { useImports, type ImportRow } from './useImports';

/**
 * Imports, in the Import workspace: every map, wiki or guide added from a
 * site, each with a ring and one line on where it stands, and the import
 * chosen beside the list (see `ImportView.tsx`). Opening it reads files on
 * this computer only.
 */
export function ImportsScreen() {
  const rows = useImports();
  const chosen = useLibrary((s) => s.importId);
  const catalog = useAtlas((s) => s.catalog);
  const library = useAtlas((s) => s.library);
  const downloads = useAtlas(downloadsOffered);
  const [filter, setFilter] = useState<ImportFilter>('all');
  const [query, setQuery] = useState('');

  // Every game's facts once, when the screen opens or the games listed change; after that,
  // a game's details are read again when its pack changes, at most every few seconds while
  // a job writes to it, and nothing else of it is looked at (see `refreshChangedGames`).
  const listed = catalog.map((entry) => entry.id).join('\u0000');
  useEffect(() => {
    void loadAllGameFacts();
    refreshChangedGames(useAtlas.getState().library?.packs ?? []);
  }, [listed]);
  useEffect(() => {
    if (library) refreshChangedGames(library.packs);
  }, [library]);
  useEffect(() => {
    void loadJobs();
    if (!__ATLAS_DOWNLOADS__ || !downloads) return;
    return followDownloads();
  }, [downloads]);

  const words = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      rows.filter(
        (row) =>
          matchesImportFilter(row.live.state, filter) &&
          (!words ||
            row.pack.title.toLowerCase().includes(words) ||
            (row.pack.imported?.importerTitle.toLowerCase().includes(words) ?? false) ||
            (row.host?.includes(words) ?? false)),
      ),
    [rows, filter, words],
  );
  const open = rows.find((row) => row.pack.id === chosen) ?? shown[0] ?? rows[0] ?? null;

  if (rows.length === 0) {
    return (
      <div className="imports" data-testid="imports" data-count={0}>
        <div className="imp-empty imports-empty" data-testid="imports-empty">
          <h1>Imports</h1>
          <p>Nothing was added from a site yet.</p>
          <button
            type="button"
            className="button button-primary button-large"
            data-testid="imports-add"
            onClick={() => {
              showImportPane('add');
            }}
          >
            <UiIcon name="plus" size={16} /> Add a map, wiki or guide
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="imports" data-testid="imports" data-count={rows.length}>
      <aside className="imports-side" aria-label="Imports">
        <header className="imports-side-head">
          <h1>Imports</h1>
          <button
            type="button"
            className="button button-primary button-small"
            data-testid="imports-add"
            onClick={() => {
              showImportPane('add');
            }}
          >
            <UiIcon name="plus" size={14} /> Add
          </button>
        </header>
        <label className="imp-find">
          <UiIcon name="search" size={16} />
          <span className="visually-hidden">Find by game or site</span>
          <input
            type="search"
            placeholder="Find by game or site"
            data-testid="imports-find"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
          />
        </label>
        <div className="imports-filters" role="group" aria-label="Show">
          {IMPORT_FILTERS.map((one) => {
            const count = rows.filter((row) => matchesImportFilter(row.live.state, one.id)).length;
            return (
              <button
                key={one.id}
                type="button"
                className="imp-filter"
                aria-pressed={filter === one.id}
                data-testid={`imports-filter-${one.id}`}
                onClick={() => {
                  setFilter(one.id);
                }}
              >
                {one.label} <span>{count}</span>
              </button>
            );
          })}
        </div>
        <ul className="imports-list touch-scroll" data-testid="imports-list" data-scroll-root>
          {shown.map((row) => (
            <ImportListRow key={row.pack.id} row={row} current={row.pack.id === open?.pack.id} />
          ))}
          {shown.length === 0 ? (
            <li className="imp-empty" data-testid="imports-none">
              No import matches.
            </li>
          ) : null}
        </ul>
      </aside>
      {open ? (
        <SectionBoundary key={open.pack.id} part="Import page">
          <ImportView row={open} rows={rows} />
        </SectionBoundary>
      ) : null}
    </div>
  );
}

/** One import in the list: its ring, its name and type, its site, and one line on its state. */
function ImportListRow({ row, current }: { row: ImportRow; current: boolean }) {
  const { pack, live } = row;
  const share = live.share ?? (live.state === 'finished' ? 1 : 0);
  return (
    <li>
      <button
        type="button"
        className="imports-row"
        aria-current={current ? 'true' : undefined}
        data-testid="import-row"
        data-pack={pack.id}
        data-state={live.state}
        onClick={() => {
          openImport(pack.id, useLibrary.getState().importTab);
        }}
      >
        <Ring
          share={share}
          state={live.state}
          size={44}
          label={`${Math.round(share * 100)} percent done`}
        >
          {live.state === 'finished' || live.share === null ? undefined : (
            <>{Math.round(share * 100)}</>
          )}
        </Ring>
        <span className="imports-row-text">
          <span className="imports-row-top">
            <strong>{pack.title}</strong>
            <Chip>{KIND_LABEL[row.kind]}</Chip>
          </span>
          <span className="imports-row-site">{pack.imported?.importerTitle ?? ''}</span>
          <span className="imports-row-state" data-testid="import-row-state">
            <StateDot state={live.state} />
            <span className="visually-hidden">{liveWord(live)}: </span>
            {live.line}
          </span>
        </span>
      </button>
    </li>
  );
}
