import {
  MAX_OWN_NAME_LENGTH,
  MAX_OWN_NOTE_LENGTH,
  type CategoryGroup,
  type Layer,
  type Location,
  type OwnLocation,
  type OwnLocations,
  type PackData,
} from '@atlas/schema';
import { newOwnId } from '../checklists/ownLists';
import {
  OWN_TYPE_COLOURS,
  newOwnType,
  newOwnTypeGroup,
  putOwnType,
  takenRecordIds,
} from '../pack/ownLocations';
import { csvNumber, type CsvTable } from './csv';

/**
 * "Add locations from a spreadsheet…" in Edit locations: the rows of a
 * spreadsheet (CSV) become locations of the person's own. Which column
 * holds what is guessed from the header row, with names as people write
 * them (`Name`, `X coordinate`, `Category`, `Level`…), and the person can
 * choose otherwise. Then, as when taking locations from another pack, what
 * would be added is shown first: what lands off its map, what is there
 * already (a location of the same name within a couple of pixels, or a row
 * the file has twice), and the types made as the person's own.
 */

export type SheetField = 'name' | 'type' | 'map' | 'layer' | 'x' | 'y' | 'note';

export const SHEET_FIELDS: readonly { field: SheetField; label: string; required: boolean }[] = [
  { field: 'name', label: 'Name', required: true },
  { field: 'type', label: 'Type', required: false },
  { field: 'map', label: 'Map', required: false },
  { field: 'layer', label: 'Level', required: false },
  { field: 'x', label: 'X', required: true },
  { field: 'y', label: 'Y', required: true },
  { field: 'note', label: 'Note', required: false },
];

/** Which column holds each field: its index, or null for none. */
export type SheetColumns = Record<SheetField, number | null>;

const SAYINGS: Record<SheetField, readonly string[]> = {
  name: ['name', 'locationname', 'location', 'title', 'label', 'nom', 'nombre'],
  type: ['type', 'category', 'categoryname', 'typename', 'kind', 'icon'],
  map: ['map', 'mapname', 'mapid', 'world', 'zone'],
  layer: ['layer', 'level', 'floor', 'layername', 'levelname'],
  x: ['x', 'xcoordinate', 'xcoord', 'posx', 'positionx', 'xpx', 'xpixel', 'mapx'],
  y: ['y', 'ycoordinate', 'ycoord', 'posy', 'positiony', 'ypx', 'ypixel', 'mapy'],
  note: ['note', 'notes', 'description', 'comment', 'comments', 'details', 'text'],
};

const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/gu, '');

/** The columns guessed from a header row: each field the first column named as it is. */
export function guessColumns(header: readonly string[]): SheetColumns {
  const names = header.map(plain);
  const used = new Set<number>();
  const columns = {} as SheetColumns;
  for (const { field } of SHEET_FIELDS) {
    const sayings = SAYINGS[field];
    let found: number | null = null;
    for (const saying of sayings) {
      const at = names.findIndex((name, i) => !used.has(i) && name === saying);
      if (at >= 0) {
        found = at;
        break;
      }
    }
    if (found !== null) used.add(found);
    columns[field] = found;
  }
  return columns;
}

/** Whether every field a location needs has a column. */
export function columnsReady(columns: SheetColumns): boolean {
  return SHEET_FIELDS.every(({ field, required }) => !required || columns[field] !== null);
}

/** The game, as the rows are put on it. */
export interface SheetTarget {
  maps: readonly { id: string; name: string; width: number; height: number }[];
  layersOf: (mapId: string) => readonly Layer[];
  /** The map shown: rows without a map go there. */
  shownMapId: string | null;
  shownLayerId: string | null;
  /** The game's locations and the person's own. */
  existing: readonly Pick<Location, 'name' | 'x' | 'y' | 'mapId'>[];
  /** The names of the types there are, the game's and the person's own. */
  typeNames: readonly string[];
}

/** A row that becomes a location. */
export interface SheetCandidate {
  /** Its row in the file, counted from 1 for the header. */
  row: number;
  name: string;
  typeName: string;
  mapId: string;
  mapName: string;
  layerId: string;
  x: number;
  y: number;
  note?: string;
}

export interface SheetRowLeft {
  row: number;
  name: string;
}

/** What adding a spreadsheet's rows would do, before anything is added. */
export interface SheetPlan {
  inside: SheetCandidate[];
  /** Rows whose position is off their map. */
  outside: (SheetRowLeft & { mapName: string })[];
  /** Rows on their map already (or twice in the file). */
  already: (SheetRowLeft & { mapName: string })[];
  /** Rows that name a map the game does not have. */
  noMap: (SheetRowLeft & { map: string })[];
  /** Rows without a name, or without a number for x or y. */
  unusable: SheetRowLeft[];
  /** Types the rows name that the game does not have: made as the person's own. */
  newTypes: string[];
}

/** Two locations of one name this near (in map pixels) are the same one. */
export const SHEET_SAME_SPOT_PX = 2;
/** The type of a row that names none. */
export const SHEET_DEFAULT_TYPE = 'Location';

const key = (name: string) => name.trim().toLocaleLowerCase();

/** Where each row of a spreadsheet would land (see the top of this file). */
export function planSheet(table: CsvTable, columns: SheetColumns, target: SheetTarget): SheetPlan {
  const plan: SheetPlan = {
    inside: [],
    outside: [],
    already: [],
    noMap: [],
    unusable: [],
    newTypes: [],
  };
  const cell = (row: readonly string[], field: SheetField) => {
    const at = columns[field];
    return at === null ? '' : (row[at] ?? '').trim();
  };
  const mapsByName = new Map<string, (typeof target.maps)[number]>();
  for (const map of target.maps) {
    mapsByName.set(key(map.id), map);
    if (!mapsByName.has(key(map.name))) mapsByName.set(key(map.name), map);
  }
  const shown = target.maps.find((map) => map.id === target.shownMapId) ?? target.maps[0];
  const here = new Map<string, { x: number; y: number }[]>();
  for (const location of target.existing) {
    const at = `${location.mapId}\u0000${key(location.name)}`;
    here.set(at, [...(here.get(at) ?? []), location]);
  }
  const knownTypes = new Set(target.typeNames.map(key));
  const newTypes = new Map<string, string>();
  table.rows.forEach((row, i) => {
    const line = i + 2;
    const name = cell(row, 'name').slice(0, MAX_OWN_NAME_LENGTH).trim();
    const x = csvNumber(cell(row, 'x'));
    const y = csvNumber(cell(row, 'y'));
    if (!name || x === null || y === null) {
      plan.unusable.push({ row: line, name: name || `Row ${line}` });
      return;
    }
    const mapText = cell(row, 'map');
    const map = mapText ? mapsByName.get(key(mapText)) : shown;
    if (!map) {
      plan.noMap.push({ row: line, name, map: mapText });
      return;
    }
    if (x < 0 || y < 0 || x > map.width || y > map.height) {
      plan.outside.push({ row: line, name, mapName: map.name });
      return;
    }
    const at = `${map.id}\u0000${key(name)}`;
    const same = here.get(at) ?? [];
    if (same.some((other) => Math.hypot(other.x - x, other.y - y) <= SHEET_SAME_SPOT_PX)) {
      plan.already.push({ row: line, name, mapName: map.name });
      return;
    }
    here.set(at, [...same, { x, y }]);
    const layers = target.layersOf(map.id);
    const layerText = key(cell(row, 'layer'));
    const layer =
      (layerText
        ? layers.find((l) => key(l.name) === layerText || key(l.id) === layerText)
        : undefined) ??
      layers.find((l) => l.id === target.shownLayerId) ??
      layers[0];
    if (!layer) {
      plan.noMap.push({ row: line, name, map: map.name });
      return;
    }
    const typeName = (cell(row, 'type') || SHEET_DEFAULT_TYPE).slice(0, MAX_OWN_NAME_LENGTH);
    if (!knownTypes.has(key(typeName)) && !newTypes.has(key(typeName))) {
      newTypes.set(key(typeName), typeName);
    }
    const note = cell(row, 'note').slice(0, MAX_OWN_NOTE_LENGTH);
    plan.inside.push({
      row: line,
      name,
      typeName,
      mapId: map.id,
      mapName: map.name,
      layerId: layer.id,
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      ...(note ? { note } : {}),
    });
  });
  plan.newTypes = [...newTypes.values()];
  return plan;
}

/**
 * The person's own records with the rows added: each as a location of
 * their own, of the type of its name (the game's or their own), or of a
 * new type of their own in a group named after the file (`fileTitle`).
 */
export function sheetIntoOwn(input: {
  gameId: string;
  data: PackData;
  own: OwnLocations;
  inside: readonly SheetCandidate[];
  fileTitle: string;
  now: Date;
}): { own: OwnLocations; types: number } {
  const { gameId, data, inside, fileTitle, now } = input;
  let own = input.own;
  const byName = new Map<string, string>();
  for (const type of [...data.categories, ...own.categories]) {
    if (!byName.has(key(type.name))) byName.set(key(type.name), type.id);
  }
  let group: CategoryGroup | null = null;
  let made = 0;
  const typeFor = (name: string): string => {
    const known = byName.get(key(name));
    if (known) return known;
    group ??= newOwnTypeGroup(gameId, `From ${fileTitle}`.slice(0, MAX_OWN_NAME_LENGTH), data, own);
    const fresh = newOwnType(
      gameId,
      {
        name,
        color: OWN_TYPE_COLOURS[made % OWN_TYPE_COLOURS.length]!,
        icon: 'pin',
        groupId: group.id,
      },
      data,
      own,
    );
    made++;
    own = putOwnType(own, fresh, group);
    byName.set(key(name), fresh.id);
    return fresh.id;
  };
  const types = inside.map((candidate) => typeFor(candidate.typeName));
  const time = now.toISOString();
  const taken = takenRecordIds(data, own);
  const locations: OwnLocation[] = inside.map((candidate, i) => {
    const id = newOwnId(gameId, 'loc', taken);
    taken.add(id);
    return {
      id,
      mapId: candidate.mapId,
      layerId: candidate.layerId,
      x: candidate.x,
      y: candidate.y,
      categoryId: types[i]!,
      regionId: null,
      name: candidate.name,
      ...(candidate.note ? { note: candidate.note } : {}),
      createdAt: time,
      updatedAt: time,
    };
  });
  return { own: { ...own, locations: [...own.locations, ...locations] }, types: made };
}
