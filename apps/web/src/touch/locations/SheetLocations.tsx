import {
  columnsReady,
  guessColumns,
  parseCsv,
  planSheet,
  SHEET_FIELDS,
  sheetIntoOwn,
  type CsvTable,
  type SheetColumns,
  type SheetField,
  type SheetPlan,
  type SheetTarget,
} from '@atlas/core';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { UiIcon } from '../../components/icons';
import { desktop } from '../../desktop';
import { notify } from '../../state/actions';
import { numberFormat } from '../../state/derived';
import { changeOwnAll } from '../../state/ownLocations';
import { useAtlas, type LoadedGame } from '../../state/store';
import { openSide, undoLocationChange } from './locationEditorState';

/*
 * "Add locations from a spreadsheet…", in Edit locations (see `tables/sheetLocations.ts`
 * in core): a spreadsheet (CSV) is chosen, then which of its columns holds
 * what, and what would be added is shown, as for taking locations from
 * another pack, before anything is.
 */

/** How many names a list of the review shows before "and n more". */
const NAMES_SHOWN = 8;

type Step =
  | { kind: 'file' }
  | { kind: 'columns'; name: string; table: CsvTable; columns: SheetColumns }
  | { kind: 'review'; name: string; plan: SheetPlan; table: CsvTable; columns: SheetColumns };

const count = (n: number, one: string, many: string) =>
  n === 1 ? `one ${one}` : `${numberFormat.format(n)} ${many}`;
/** {@link count} at the start of a sentence. */
const Count = (n: number, one: string, many: string) => {
  const text = count(n, one, many);
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Names of some rows, the first few and how many more. */
function RowNames({ items, testId }: { items: { row: number; name: string }[]; testId: string }) {
  const shown = items.slice(0, NAMES_SHOWN);
  const more = items.length - shown.length;
  return (
    <ul className="take-names" data-testid={testId}>
      {shown.map((item) => (
        <li key={item.row}>{item.name}</li>
      ))}
      {more > 0 ? <li className="take-more">and {numberFormat.format(more)} more</li> : null}
    </ul>
  );
}

/** The game as rows are put on it: rows without a map go on the map shown. */
function useTarget(game: LoadedGame): SheetTarget {
  const mapId = useAtlas((s) => s.mapId);
  const layerId = useAtlas((s) => s.layerId);
  return useMemo(
    () => ({
      maps: game.pack.data.maps,
      layersOf: (id: string) => game.pack.layersOf(id),
      shownMapId: mapId,
      shownLayerId: layerId,
      existing: game.pack.data.locations,
      typeNames: game.pack.data.categories.map((type) => type.name),
    }),
    [game, mapId, layerId],
  );
}

export function SheetLocationsPanel({ game }: { game: LoadedGame }) {
  const id = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const fileInput = useId();
  const target = useTarget(game);
  const mapName = target.maps.find((map) => map.id === target.shownMapId)?.name ?? 'the map shown';
  const [step, setStep] = useState<Step>({ kind: 'file' });
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  const close = () => {
    openSide(null);
  };

  const read = (name: string, text: string) => {
    const table = parseCsv(text);
    if (table.header.length === 0 || table.rows.length === 0) {
      setProblem(`${name} has no rows under its first row, so there is nothing to add.`);
      return;
    }
    setProblem(
      table.cut > 0
        ? `Only the first ${numberFormat.format(table.rows.length)} rows are read; ${numberFormat.format(table.cut)} more are left out.`
        : null,
    );
    setStep({ kind: 'columns', name, table, columns: guessColumns(table.header) });
  };

  const pick = () => {
    if (!desktop) return;
    setProblem(null);
    desktop.tableFiles.open().then(
      (opened) => {
        if (opened) read(opened.name, opened.contents);
      },
      (error: unknown) => {
        setProblem(error instanceof Error ? error.message : String(error));
      },
    );
  };

  const add = (name: string, plan: SheetPlan) => {
    const done = changeOwnAll(
      ({ gameId, data, own }) =>
        sheetIntoOwn({
          gameId,
          data,
          own,
          inside: plan.inside,
          fileTitle: name,
          now: new Date(),
        }).own,
      `Added ${count(plan.inside.length, 'location', 'locations')} from “${name}”`,
    );
    if (!done) return;
    openSide(null);
    notify(`Added ${count(plan.inside.length, 'location', 'locations')} from “${name}”.`, 'info', {
      action: { label: 'Undo', run: undoLocationChange },
    });
  };

  const head = (
    <header className="editor-side-head">
      <h2 id={`${id}-title`} ref={titleRef} className="editor-side-title" tabIndex={-1}>
        Add locations from a spreadsheet
      </h2>
      <button
        type="button"
        className="touch-icon-button editor-side-icon"
        aria-label="Close without adding any"
        data-testid="close-side"
        onClick={close}
      >
        <UiIcon name="close" size={22} strokeWidth={1.8} />
      </button>
    </header>
  );

  if (step.kind === 'review') {
    const { plan, name } = step;
    const ready = plan.inside.length;
    const maps = new Set(plan.inside.map((c) => c.mapName));
    return (
      <aside
        className="editor-side"
        aria-labelledby={`${id}-title`}
        data-testid="sheet-panel"
        data-step="review"
      >
        {head}
        <div className="editor-side-body" data-testid="sheet-review">
          <p className="editor-side-line editor-side-lead" data-testid="sheet-summary">
            {ready === 0
              ? `None of the rows of “${name}” can be added.`
              : `${Count(ready, 'location', 'locations')} from “${name}” can be added to ${[...maps].join(', ')}, as your own.`}
          </p>
          {plan.newTypes.length > 0 ? (
            <section className="take-group" data-testid="sheet-new-types">
              <h3 className="own-label">
                New types of your own: {numberFormat.format(plan.newTypes.length)}
              </h3>
              <p className="editor-side-line">
                This game has no type of {plan.newTypes.length === 1 ? 'this name' : 'these names'},
                so {plan.newTypes.length === 1 ? 'it is' : 'they are'} made as your own, in a group
                named after the file.
              </p>
              <RowNames
                items={plan.newTypes.map((type, i) => ({ row: i, name: type }))}
                testId="sheet-new-type-names"
              />
            </section>
          ) : null}
          {plan.outside.length > 0 ? (
            <section className="take-group" data-testid="sheet-outside">
              <h3 className="own-label">
                Off their map: {count(plan.outside.length, 'location', 'locations')}
              </h3>
              <p className="editor-side-line">
                Their x or y is beyond the edge of their map, and they are left out.
              </p>
              <RowNames items={plan.outside} testId="sheet-outside-names" />
            </section>
          ) : null}
          {plan.noMap.length > 0 ? (
            <section className="take-group" data-testid="sheet-no-map">
              <h3 className="own-label">
                No such map: {count(plan.noMap.length, 'location', 'locations')}
              </h3>
              <p className="editor-side-line">
                They name a map this game does not have (
                {[...new Set(plan.noMap.map((r) => r.map))].slice(0, 3).join(', ')}), and are left
                out.
              </p>
              <RowNames items={plan.noMap} testId="sheet-no-map-names" />
            </section>
          ) : null}
          {plan.already.length > 0 ? (
            <p className="editor-side-line" data-testid="sheet-already">
              {Count(plan.already.length, 'location is', 'locations are')} on the map already, or
              twice in the file, and left out.
            </p>
          ) : null}
          {plan.unusable.length > 0 ? (
            <p className="editor-side-line" data-testid="sheet-unusable">
              {Count(plan.unusable.length, 'row has', 'rows have')} no name, or no number for x or
              y, and {plan.unusable.length === 1 ? 'is' : 'are'} left out.
            </p>
          ) : null}
          {ready > 0 ? (
            <p className="editor-side-line">
              Types of the same name as this game’s are used. Undo takes all of them back.
            </p>
          ) : null}
        </div>
        <footer className="editor-side-foot">
          <button
            type="button"
            className="own-pill-button"
            onClick={() => {
              setStep({ kind: 'columns', name, table: step.table, columns: step.columns });
            }}
          >
            Back
          </button>
          <span className="own-space" />
          <button type="button" className="own-pill-button" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="own-pill-button own-pill-primary"
            data-testid="sheet-confirm"
            disabled={ready === 0}
            onClick={() => {
              add(name, plan);
            }}
          >
            {ready === 1 ? 'Add it' : `Add ${numberFormat.format(ready)}`}
          </button>
        </footer>
      </aside>
    );
  }

  if (step.kind === 'columns') {
    const { table, columns, name } = step;
    const setColumn = (field: SheetField, value: string) => {
      setStep({ ...step, columns: { ...columns, [field]: value === '' ? null : Number(value) } });
    };
    const example = (at: number | null) =>
      at === null ? '' : (table.rows.find((row) => (row[at] ?? '').trim() !== '')?.[at] ?? '');
    return (
      <aside
        className="editor-side"
        aria-labelledby={`${id}-title`}
        data-testid="sheet-panel"
        data-step="columns"
      >
        {head}
        <div className="editor-side-body">
          <p className="editor-side-line">
            “{name}” has {count(table.rows.length, 'row', 'rows')}. Choose which column holds what.
            X and y are pixels of the map, from its top left corner, as “Export to a spreadsheet”
            writes them. A row with no map goes on {mapName}.
          </p>
          {problem ? (
            <p className="own-problem" role="alert">
              {problem}
            </p>
          ) : null}
          {SHEET_FIELDS.map(({ field, label, required }) => (
            <div className="own-field" key={field}>
              <label className="own-label" htmlFor={`${id}-${field}`}>
                {label}
                {required ? '' : ' (if any)'}
              </label>
              <select
                id={`${id}-${field}`}
                className="own-input locations-select"
                data-testid={`sheet-column-${field}`}
                value={columns[field] ?? ''}
                onChange={(event) => {
                  setColumn(field, event.target.value);
                }}
              >
                <option value="">{required ? 'Choose a column' : 'None'}</option>
                {table.header.map((header, i) => (
                  <option key={i} value={i}>
                    {header || `Column ${i + 1}`}
                  </option>
                ))}
              </select>
              {columns[field] !== null && example(columns[field]) ? (
                <span className="editor-type-line">For example: {example(columns[field])}</span>
              ) : null}
            </div>
          ))}
        </div>
        <footer className="editor-side-foot">
          <button
            type="button"
            className="own-pill-button"
            onClick={() => {
              setProblem(null);
              setStep({ kind: 'file' });
            }}
          >
            Back
          </button>
          <span className="own-space" />
          <button type="button" className="own-pill-button" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="own-pill-button own-pill-primary"
            data-testid="sheet-next"
            disabled={!columnsReady(columns)}
            onClick={() => {
              setStep({
                kind: 'review',
                name,
                table,
                columns,
                plan: planSheet(table, columns, target),
              });
            }}
          >
            Next
          </button>
        </footer>
      </aside>
    );
  }

  return (
    <aside
      className="editor-side"
      aria-labelledby={`${id}-title`}
      data-testid="sheet-panel"
      data-step="file"
    >
      {head}
      <div className="editor-side-body">
        <p className="editor-side-line">
          Each row of a spreadsheet becomes a location of your own. It needs a name, an x and a y; a
          type, a map, a level and a note are taken when it has them. Save it as CSV from Excel or
          another spreadsheet first.
        </p>
        {problem ? (
          <p className="own-problem" role="alert">
            {problem}
          </p>
        ) : null}
        {desktop ? (
          <button
            type="button"
            className="own-pill-button locations-new"
            data-testid="sheet-choose"
            onClick={pick}
          >
            <UiIcon name="upload" size={18} strokeWidth={1.8} />
            Choose a spreadsheet…
          </button>
        ) : (
          <>
            <label className="own-pill-button locations-new file-button" htmlFor={fileInput}>
              <UiIcon name="upload" size={18} strokeWidth={1.8} />
              Choose a spreadsheet…
            </label>
            <input
              id={fileInput}
              className="visually-hidden"
              type="file"
              accept=".csv,text/csv,.txt,text/plain"
              data-testid="sheet-file"
              onChange={(event) => {
                const input = event.target;
                const chosen = input.files?.[0];
                input.value = '';
                if (!chosen) return;
                setProblem(null);
                void chosen.text().then((text) => {
                  read(chosen.name, text);
                });
              }}
            />
          </>
        )}
      </div>
      <footer className="editor-side-foot">
        <span className="own-space" />
        <button type="button" className="own-pill-button" onClick={close}>
          Cancel
        </button>
      </footer>
    </aside>
  );
}
