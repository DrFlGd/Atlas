import {
  ownNoteId,
  resolveProgress,
  tableCsv,
  tableFileName,
  tablesJson,
  type ChecklistEntry,
  type TableKind,
  type TableSource,
} from '@atlas/core';
import { desktop } from '../desktop';
import { noteAt } from './ownNotes';
import { progressStore } from './services';
import { useAtlas, type LoadedGame } from './store';

/**
 * "Export to a spreadsheet" in Lists: the game's locations, types and lists
 * as CSV files Excel opens, or all three as one JSON file (see `tables/` in
 * core), with what is found or done in the profile chosen.
 */

/** The source of the tables: the game shown, its lists and the marks of a profile. */
export async function tableSource(
  game: LoadedGame,
  lists: readonly ChecklistEntry[],
  profileId: string,
): Promise<TableSource> {
  const state = useAtlas.getState();
  const { pack, counter } = game;
  const found =
    profileId === state.profileId
      ? state.found
      : resolveProgress(
          await progressStore().listProgress(profileId, { includeDeleted: true }),
          pack.currentId,
        );
  const guides = new Map(pack.data.guides.map((guide) => [guide.id, guide]));
  return {
    pack,
    lists,
    isDone: (id) => found.has(id),
    isTrackable: (id) => counter.isTrackable(id),
    noteOf: (id) => {
      const mine = noteAt(game, id)?.note.text;
      if (mine) return mine;
      const location = pack.locations.get(id);
      // A location of the person's own has its note as its own guide.
      return location?.guideId && location.guideId === ownNoteId(id)
        ? guides.get(location.guideId)?.body
        : undefined;
    },
  };
}

/** Saves a text as a file: the system's save dialog in the apps, a download in a browser. False when closed. */
export async function saveTable(name: string, text: string, type: string): Promise<boolean> {
  if (desktop) return (await desktop.tableFiles.save(name, text)) !== null;
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
  return true;
}

/** One table, as CSV, or every table as JSON (`kind` null). Whether it was saved. */
export async function exportTable(
  game: LoadedGame,
  lists: readonly ChecklistEntry[],
  profile: { id: string; name: string },
  kind: TableKind | null,
): Promise<boolean> {
  const source = await tableSource(game, lists, profile.id);
  const now = new Date();
  const gameId = game.pack.manifest.gameId;
  if (kind === null) {
    const text = `${JSON.stringify(tablesJson(source, profile.name, now), null, 2)}\n`;
    return saveTable(
      tableFileName(gameId, 'tables', profile.name, now, 'json'),
      text,
      'application/json',
    );
  }
  return saveTable(
    tableFileName(gameId, kind, profile.name, now, 'csv'),
    tableCsv(kind, source),
    'text/csv;charset=utf-8',
  );
}
