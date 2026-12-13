import type { ChecklistEntry, IsDone } from '../checklists/checklists';
import { itemState } from '../checklists/checklists';
import type { LoadedPack } from '../pack/loadedPack';
import { toCsv, type CsvValue } from './csv';

/**
 * A game's locations, types and lists as tables, to look at or work on in a
 * spreadsheet: each as a CSV file Excel opens (see `csv.ts`), or all three
 * in one JSON file (`atlas-game-tables`, see `docs/file-formats.md`). What
 * is found or done is that of the profile chosen.
 */
export const TABLES_FORMAT = 'atlas-game-tables';
export const TABLES_VERSION = 1;

/** What the tables are made from. */
export interface TableSource {
  pack: LoadedPack;
  /** The game's lists, its own and the person's, in order. */
  lists: readonly ChecklistEntry[];
  /** Whether a location is found, or a list entry with a mark of its own done, in the profile chosen. */
  isDone: IsDone;
  /** Whether a location's type is tracked (can be found). */
  isTrackable: (locationId: string) => boolean;
  /** The person's note of a location, if it has one. */
  noteOf: (locationId: string) => string | undefined;
}

export interface LocationRow {
  id: string;
  name: string;
  type: string;
  map: string;
  layer: string;
  x: number;
  y: number;
  region: string;
  note: string;
  /** Null for a location whose type is not tracked. */
  found: boolean | null;
}

export interface TypeRow {
  id: string;
  name: string;
  group: string;
  color: string;
  icon: string;
  tracked: boolean;
  locations: number;
  found: number;
}

export interface ListRow {
  listId: string;
  list: string;
  section: string;
  itemId: string;
  item: string;
  done: boolean;
  optional: boolean;
  /** The names of its locations. */
  locations: string[];
  note: string;
}

export function locationRows(source: TableSource): LocationRow[] {
  const { pack } = source;
  return pack.data.locations.map((location) => {
    const tracked = source.isTrackable(location.id);
    return {
      id: location.id,
      name: location.name,
      type: pack.categories.get(location.categoryId)?.name ?? location.categoryId,
      map: pack.maps.get(location.mapId)?.name ?? location.mapId,
      layer: pack.layers.get(location.layerId)?.name ?? location.layerId,
      x: Math.round(location.x * 100) / 100,
      y: Math.round(location.y * 100) / 100,
      region: location.regionId ? (pack.regions.get(location.regionId)?.name ?? '') : '',
      note: source.noteOf(location.id) ?? '',
      found: tracked ? source.isDone(location.id) : null,
    };
  });
}

export function typeRows(source: TableSource): TypeRow[] {
  const { pack } = source;
  const counts = new Map<string, { all: number; found: number }>();
  for (const location of pack.data.locations) {
    const count = counts.get(location.categoryId) ?? { all: 0, found: 0 };
    count.all++;
    if (source.isTrackable(location.id) && source.isDone(location.id)) count.found++;
    counts.set(location.categoryId, count);
  }
  return pack.data.categories.map((type) => ({
    id: type.id,
    name: type.name,
    group: pack.categoryGroups.get(type.groupId)?.name ?? '',
    color: type.color,
    icon: type.icon,
    tracked: type.trackable,
    locations: counts.get(type.id)?.all ?? 0,
    found: counts.get(type.id)?.found ?? 0,
  }));
}

export function listRows(source: TableSource): ListRow[] {
  const { pack } = source;
  return source.lists.flatMap((entry) =>
    entry.items.map((item) => ({
      listId: entry.checklist.id,
      list: entry.checklist.name,
      section: item.item.section ?? '',
      itemId: item.item.id,
      item: item.item.name,
      done: itemState(item, source.isDone).done,
      optional: item.item.optional === true,
      locations: item.places.map((id) => pack.locations.get(id)?.name ?? id),
      note: item.item.note ?? '',
    })),
  );
}

export type TableKind = 'locations' | 'types' | 'lists';

/** One table as a spreadsheet (CSV), with its header row. */
export function tableCsv(kind: TableKind, source: TableSource): string {
  const yes = (value: boolean | null): CsvValue => (value === null ? '' : value ? 'yes' : 'no');
  switch (kind) {
    case 'locations':
      return toCsv(
        ['id', 'name', 'type', 'map', 'layer', 'x', 'y', 'region', 'note', 'found'],
        locationRows(source).map((r) => [
          r.id,
          r.name,
          r.type,
          r.map,
          r.layer,
          r.x,
          r.y,
          r.region,
          r.note,
          yes(r.found),
        ]),
      );
    case 'types':
      return toCsv(
        ['id', 'name', 'group', 'color', 'icon', 'tracked', 'locations', 'found'],
        typeRows(source).map((r) => [
          r.id,
          r.name,
          r.group,
          r.color,
          r.icon,
          yes(r.tracked),
          r.locations,
          r.found,
        ]),
      );
    case 'lists':
      return toCsv(
        ['list id', 'list', 'section', 'item id', 'item', 'done', 'optional', 'locations', 'note'],
        listRows(source).map((r) => [
          r.listId,
          r.list,
          r.section,
          r.itemId,
          r.item,
          yes(r.done),
          yes(r.optional),
          r.locations.join('; '),
          r.note,
        ]),
      );
  }
}

/** The three tables in one JSON file. */
export interface GameTablesFile {
  format: typeof TABLES_FORMAT;
  version: typeof TABLES_VERSION;
  gameId: string;
  title: string;
  /** The profile whose marks `found` and `done` are. */
  profile: string;
  exportedAt: string;
  locations: LocationRow[];
  types: TypeRow[];
  lists: ListRow[];
}

export function tablesJson(source: TableSource, profile: string, now: Date): GameTablesFile {
  return {
    format: TABLES_FORMAT,
    version: TABLES_VERSION,
    gameId: source.pack.manifest.gameId,
    title: source.pack.manifest.title,
    profile,
    exportedAt: now.toISOString(),
    locations: locationRows(source),
    types: typeRows(source),
    lists: listRows(source),
  };
}

/** A file name for a table, such as `demo-locations-playthrough-1-2026-12-13.csv`. */
export function tableFileName(
  gameId: string,
  what: TableKind | 'tables',
  profile: string,
  now: Date,
  extension: 'csv' | 'json',
): string {
  const slug =
    profile
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'profile';
  return `${gameId}-${what}-${slug}-${now.toISOString().slice(0, 10)}.${extension}`;
}
