import { NO_OWN_LOCATIONS } from '@atlas/schema';
import { describe, expect, it } from 'vitest';
import { ChecklistIndex } from '../checklists/checklists';
import { makeTestPack } from '../testing/packs';
import { csvNumber, parseCsv, toCsv } from './csv';
import {
  listRows,
  locationRows,
  tableCsv,
  tableFileName,
  tablesJson,
  type TableSource,
} from './gameTables';
import {
  guessColumns,
  planSheet,
  sheetIntoOwn,
  columnsReady,
  type SheetTarget,
} from './sheetLocations';

describe('spreadsheets (CSV)', () => {
  it('are written as Excel on Windows reads them', () => {
    const text = toCsv(
      ['name', 'x', 'note'],
      [
        ['Old "well", north', 12.5, 'line one\nline two'],
        ['=SUM(A1)', -3, null],
        ['Café', 0, true],
      ],
    );
    expect(text.startsWith('\uFEFF')).toBe(true);
    expect(text).toContain('\r\n');
    expect(text).toContain('"Old ""well"", north",12.5,"line one\nline two"');
    // A formula is never run: it is text.
    expect(text).toContain(`"'=SUM(A1)",-3,`);
    expect(text).toContain('"Café",0,yes');
  });

  it('read back what they wrote', () => {
    const rows = [
      ['Old "well", north', '12.5', 'line one\r\nline two'],
      ['=SUM(A1)', '-3', ''],
      ['-Edge', '4', 'é'],
    ];
    const table = parseCsv(toCsv(['name', 'x', 'note'], rows));
    expect(table.header).toEqual(['name', 'x', 'note']);
    expect(table.rows).toEqual(rows);
    expect(table.delimiter).toBe(',');
  });

  it('read semicolons, tabs, decimal commas, line ends of every kind and no BOM', () => {
    const semi = parseCsv('Name;X;Y\r\nGate;12,5;7\rTower;"1;2";3\n\n');
    expect(semi.delimiter).toBe(';');
    expect(semi.rows).toEqual([
      ['Gate', '12,5', '7'],
      ['Tower', '1;2', '3'],
    ]);
    expect(csvNumber('12,5')).toBe(12.5);
    expect(csvNumber(' 1 024 ')).toBe(1024);
    expect(csvNumber('1,2,3')).toBeNull();
    expect(csvNumber('twelve')).toBeNull();
    expect(csvNumber('')).toBeNull();
    const tabs = parseCsv('name\tx\ty\nGate\t1\t2');
    expect(tabs.delimiter).toBe('\t');
    expect(tabs.rows).toEqual([['Gate', '1', '2']]);
  });
});

function source(): TableSource {
  const pack = makeTestPack();
  const isTrackable = (id: string) =>
    pack.categories.get(pack.locations.get(id)?.categoryId ?? '')?.trackable === true;
  const checklists = new ChecklistIndex(pack, isTrackable);
  const found = new Set(['demo:loc:0003']);
  return {
    pack,
    lists: checklists.checklists,
    isDone: (id) => found.has(id),
    isTrackable,
    noteOf: (id) => (id === 'demo:loc:0003' ? 'Needs the key' : undefined),
  };
}

describe('a game as tables', () => {
  it('lists every location with its type, map, level, area, note and whether it is found', () => {
    const rows = locationRows(source());
    const chest = rows.find((r) => r.id === 'demo:loc:0003')!;
    expect(chest).toMatchObject({
      name: 'Gilded chest',
      type: 'Chest',
      x: 700,
      y: 100,
      note: 'Needs the key',
      found: true,
    });
    expect(chest.map).not.toBe('');
    // A type that is not tracked has no found mark.
    expect(rows.find((r) => r.id === 'demo:loc:0004')!.found).toBeNull();
    const csv = tableCsv('locations', source());
    expect(csv.split('\r\n')[0]).toBe(
      '\uFEFF"id","name","type","map","layer","x","y","region","note","found"',
    );
    expect(csv).toContain('"Gilded chest","Chest"');
  });

  it('lists the entries of every list with their ticks, and the types with counts', () => {
    const lists = listRows(source());
    expect(lists.length).toBeGreaterThan(0);
    expect(lists.every((r) => typeof r.done === 'boolean')).toBe(true);
    const json = tablesJson(source(), 'Playthrough 1', new Date('2026-12-13T00:00:00Z'));
    expect(json).toMatchObject({ format: 'atlas-game-tables', version: 1, gameId: 'demo' });
    expect(json.types.find((t) => t.name === 'Chest')).toMatchObject({ locations: 2, found: 1 });
    expect(
      tableFileName('demo', 'locations', 'Playthrough 1', new Date('2026-12-13T00:00:00Z'), 'csv'),
    ).toBe('demo-locations-playthrough-1-2026-12-13.csv');
  });
});

describe('adding locations from a spreadsheet', () => {
  const pack = makeTestPack();
  const target: SheetTarget = {
    maps: pack.data.maps,
    layersOf: (mapId) => pack.layersOf(mapId),
    shownMapId: 'demo:map:caves',
    shownLayerId: 'demo:layer:lower',
    existing: pack.data.locations,
    typeNames: pack.data.categories.map((c) => c.name),
  };

  it('guesses the columns from the names people give them', () => {
    const columns = guessColumns([
      'Location Name',
      'Category',
      'Map',
      'X coordinate',
      'Y',
      'Notes',
      'Level',
    ]);
    expect(columns).toEqual({ name: 0, type: 1, map: 2, layer: 6, x: 3, y: 4, note: 5 });
    expect(columnsReady(columns)).toBe(true);
    expect(columnsReady(guessColumns(['Name', 'Where']))).toBe(false);
  });

  it('says what is added, off its map, there already, twice in the file and made as own types', () => {
    const table = parseCsv(
      [
        'name;type;map;x;y;note',
        'Damp chest;Chest;Caves;100;100;', // there already
        'New gate;Gate;Caves;10,5;20;Opens at night',
        'New gate;Gate;Caves;11;20;', // twice in the file
        'Far rock;Chest;Caves;9000;20;', // off the map
        'Lost;Chest;Moon;1;1;', // no such map
        ';Chest;Caves;1;1;', // no name
        'Shown map one;;;5;5;', // the map shown, the default type
      ].join('\n'),
    );
    const plan = planSheet(table, guessColumns(table.header), target);
    expect(plan.inside.map((c) => [c.name, c.typeName, c.x, c.layerId])).toEqual([
      ['New gate', 'Gate', 10.5, 'demo:layer:lower'],
      ['Shown map one', 'Location', 5, 'demo:layer:lower'],
    ]);
    expect(plan.already.map((r) => r.name)).toEqual(['Damp chest', 'New gate']);
    expect(plan.outside.map((r) => r.name)).toEqual(['Far rock']);
    expect(plan.noMap.map((r) => [r.name, r.map])).toEqual([['Lost', 'Moon']]);
    expect(plan.unusable.map((r) => r.row)).toEqual([7]);
    expect(plan.newTypes).toEqual(['Gate', 'Location']);

    const { own, types } = sheetIntoOwn({
      gameId: 'demo',
      data: pack.data,
      own: NO_OWN_LOCATIONS,
      inside: plan.inside,
      fileTitle: 'gates.csv',
      now: new Date('2026-12-13T00:00:00Z'),
    });
    expect(types).toBe(2);
    expect(own.categoryGroups.map((g) => g.name)).toEqual(['From gates.csv']);
    expect(own.categories.map((c) => c.name)).toEqual(['Gate', 'Location']);
    expect(own.locations.map((l) => [l.name, l.note])).toEqual([
      ['New gate', 'Opens at night'],
      ['Shown map one', undefined],
    ]);
  });

  it('takes back what was exported: every location is there already', () => {
    const table = parseCsv(tableCsv('locations', source()));
    const plan = planSheet(table, guessColumns(table.header), target);
    expect(plan.inside).toEqual([]);
    expect(plan.already.length).toBe(pack.data.locations.length);
  });
});
