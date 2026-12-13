import type { ChecklistEntry, TableKind } from '@atlas/core';
import { useEffect, useId, useRef, useState } from 'react';
import { notify } from '../state/actions';
import { numberFormat } from '../state/derived';
import { exportTable } from '../state/gameTables';
import { useAtlas, type LoadedGame } from '../state/store';
import { UiIcon } from './icons';

/**
 * "Export to a spreadsheet", from Lists: the game's locations, its types
 * and its lists with their ticks, each as a spreadsheet (CSV) Excel opens,
 * or all three in one JSON file; what is found or done is that of the
 * profile chosen (see `state/gameTables.ts`).
 */
export function TablesDialog({
  game,
  lists,
  onClose,
}: {
  game: LoadedGame;
  lists: readonly ChecklistEntry[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const profileField = useId();
  const profiles = useAtlas((s) => s.profiles);
  const active = useAtlas((s) => s.profileId);
  const [profileId, setProfileId] = useState(active ?? profiles[0]?.id ?? '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const profile = profiles.find((p) => p.id === profileId) ?? profiles[0];
  const entries = lists.reduce((sum, list) => sum + list.items.length, 0);
  const rows: { kind: TableKind; name: string; count: string; text: string }[] = [
    {
      kind: 'locations',
      name: 'Locations',
      count: numberFormat.format(game.pack.data.locations.length),
      text: 'Name, type, map, level, x and y, area, your note, and whether it is found.',
    },
    {
      kind: 'types',
      name: 'Types',
      count: numberFormat.format(game.pack.data.categories.length),
      text: 'Each type with its group, colour, how many locations it has and how many are found.',
    },
    {
      kind: 'lists',
      name: 'Lists',
      count: numberFormat.format(entries),
      text: 'Every entry of every list, with its section, its locations and whether it is ticked.',
    },
  ];
  const save = (kind: TableKind | null) => {
    if (!profile) return;
    setBusy(true);
    exportTable(game, lists, profile, kind).then(
      (saved) => {
        setBusy(false);
        if (saved) {
          notify(
            kind === null
              ? `Saved the locations, types and lists of ${game.pack.manifest.title} as JSON.`
              : `Saved the ${kind} of ${game.pack.manifest.title} as a spreadsheet.`,
          );
        }
      },
      (reason: unknown) => {
        setBusy(false);
        notify(reason instanceof Error ? reason.message : String(reason), 'error');
      },
    );
  };

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={titleId}
      data-testid="tables-dialog"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) ref.current.close();
      }}
    >
      <div className="dialog-body">
        <header className="dialog-head">
          <h2 id={titleId}>Export to a spreadsheet</h2>
          <button
            type="button"
            className="icon-button"
            aria-label="Close"
            onClick={() => {
              ref.current?.close();
            }}
          >
            <UiIcon name="close" />
          </button>
        </header>
        <section className="dialog-section">
          <p className="muted small">
            Each table is saved as a CSV file that Excel and other spreadsheets open. JSON keeps all
            three in one file, for other programs.
          </p>
          <label className="tables-profile" htmlFor={profileField}>
            <span>Found and ticked in</span>
            <select
              id={profileField}
              className="select"
              data-testid="tables-profile"
              value={profile?.id ?? ''}
              onChange={(event) => {
                setProfileId(event.target.value);
              }}
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        </section>
        <section className="dialog-section">
          <ul className="tables-rows">
            {rows.map((row) => (
              <li key={row.kind} className="tables-row">
                <span className="tables-row-text">
                  <strong>
                    {row.name} ({row.count})
                  </strong>
                  <span className="muted small">{row.text}</span>
                </span>
                <button
                  type="button"
                  className="button"
                  data-testid={`tables-save-${row.kind}`}
                  disabled={busy || !profile}
                  onClick={() => {
                    save(row.kind);
                  }}
                >
                  <UiIcon name="download" size={16} /> CSV
                </button>
              </li>
            ))}
          </ul>
          <div className="row-actions">
            <button
              type="button"
              className="button"
              data-testid="tables-save-json"
              disabled={busy || !profile}
              onClick={() => {
                save(null);
              }}
            >
              <UiIcon name="download" size={16} /> All three as JSON
            </button>
          </div>
        </section>
      </div>
    </dialog>
  );
}
