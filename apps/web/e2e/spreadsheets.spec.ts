import { readFile } from 'node:fs/promises';
import { expect, test } from './layout';
import { collectErrors, demoLocations, openMap } from './helpers';

/**
 * Locations and lists in and out as spreadsheets, in a browser on the demo
 * game: "Export to a spreadsheet" in Lists saves CSV files Excel opens
 * (UTF-8 with a BOM, quoted fields) and one JSON file; "Add locations from
 * a spreadsheet…" in Edit locations reads a CSV (semicolons too), guesses
 * its columns, shows what would be added as taking locations from another
 * pack does, and adds them as one change. Every name is made up.
 */

test.use({ layout: 'standard' });

test('Lists exports the locations, types and lists as spreadsheets and as JSON', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await openMap(page);
  await page.getByTestId('section-lists').click();
  await page.getByTestId('lists-export').click();
  const dialog = page.getByTestId('tables-dialog');
  await expect(dialog.getByRole('heading', { name: 'Export to a spreadsheet' })).toBeVisible();
  await expect(dialog.getByTestId('tables-profile')).toHaveValue(/.+/);

  const saved = async (testId: string) => {
    const download = page.waitForEvent('download');
    await dialog.getByTestId(testId).click();
    const file = await download;
    return { name: file.suggestedFilename(), text: await readFile(await file.path(), 'utf8') };
  };
  const locations = await saved('tables-save-locations');
  expect(locations.name).toMatch(/^demo-locations-playthrough-1-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(
    locations.text.startsWith(
      '\uFEFF"id","name","type","map","layer","x","y","region","note","found"\r\n',
    ),
  ).toBe(true);
  expect(locations.text.split('\r\n').length).toBeGreaterThan(5000);

  const lists = await saved('tables-save-lists');
  expect(lists.text).toContain('"list id","list","section","item id","item","done"');
  const types = await saved('tables-save-types');
  expect(types.text).toContain('"id","name","group","color","icon","tracked","locations","found"');

  const json = await saved('tables-save-json');
  const file = JSON.parse(json.text) as { format: string; locations: unknown[]; lists: unknown[] };
  expect(file.format).toBe('atlas-game-tables');
  expect(file.locations.length).toBeGreaterThan(5000);
  expect(errors).toEqual([]);
});

test('Edit locations adds locations from a spreadsheet, with a column step and a review', async ({
  page,
  request,
}) => {
  const errors = collectErrors(page);
  const known = (await demoLocations(request)).find(
    (l) => l.mapId === 'demo:map:world' && l.x > 1000 && l.x < 7000 && l.y > 1000 && l.y < 7000,
  )!;
  const x = Math.round(known.x);
  const y = Math.round(known.y);
  await openMap(page);
  await page.getByTestId('edit-locations').click();
  await page.getByTestId('sheet-locations').click();
  const panel = page.getByTestId('sheet-panel');
  await expect(panel).toHaveAttribute('data-step', 'file');

  // Saved from a spreadsheet where the comma is the decimal mark: semicolons between fields.
  const csv = [
    'Location Name;Category;X coordinate;Y;Notes',
    `Mossy lantern;Lantern post;${x + 40},5;${y + 40};Lit at night`,
    `Second lantern;Lantern post;${x + 80};${y + 40};`,
    `${known.name};Whatever;${known.x};${known.y};`,
    'Beyond the edge;Lantern post;99999;5;',
    ';Lantern post;1;1;',
  ].join('\r\n');
  await panel.getByTestId('sheet-file').setInputFiles({
    name: 'lanterns.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`\uFEFF${csv}`, 'utf8'),
  });
  await expect(panel).toHaveAttribute('data-step', 'columns');
  await expect(panel.getByTestId('sheet-column-name')).toHaveValue('0');
  await expect(panel.getByTestId('sheet-column-type')).toHaveValue('1');
  await expect(panel.getByTestId('sheet-column-map')).toHaveValue('');
  await expect(panel.getByTestId('sheet-column-x')).toHaveValue('2');
  await expect(panel.getByTestId('sheet-column-note')).toHaveValue('4');
  await panel.getByTestId('sheet-next').click();

  await expect(panel).toHaveAttribute('data-step', 'review');
  await expect(panel.getByTestId('sheet-summary')).toContainText(
    '2 locations from “lanterns.csv” can be added',
  );
  await expect(panel.getByTestId('sheet-new-type-names')).toContainText('Lantern post');
  await expect(panel.getByTestId('sheet-outside-names')).toContainText('Beyond the edge');
  await expect(panel.getByTestId('sheet-already')).toContainText(
    'One location is on the map already',
  );
  await expect(panel.getByTestId('sheet-unusable')).toContainText('One row has no name');
  await panel.getByTestId('sheet-confirm').click();
  await expect(page.getByTestId('toast')).toContainText('Added 2 locations from “lanterns.csv”.');
  await expect(page.getByTestId('own-locations')).toContainText('Mossy lantern');
  await expect(page.getByTestId('own-locations')).toContainText('Second lantern');
  expect(errors).toEqual([]);
});
