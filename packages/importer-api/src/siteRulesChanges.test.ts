import { describe, expect, it } from 'vitest';
import committedSchema from '../site-rules/atlas-site-rules-changes.schema.json?raw';
import {
  changedFields,
  changesBetween,
  changesFileName,
  changesFileText,
  checkChangesFile,
  checkOwnSiteRules,
  layChanges,
  parseOwnSiteRules,
  shippedMark,
  siteRulesChangesJsonSchema,
  type ShippedBase,
  type SiteRulesChanges,
} from './siteRulesChanges';
import { checkSiteRules, isSiteFile } from './siteRules';

/** A made-up shipped file with two parts. */
const SHIPPED = {
  format: 'atlas-site-rules',
  version: 1,
  site: {
    id: 'lantern-wiki',
    name: 'Lantern Wiki',
    game: 'Lantern Quest',
    hosts: ['lantern.example.org'],
    notice: 'A made-up wiki.',
  },
  parts: [
    {
      type: 'wiki',
      reader: 'example-engine',
      start: '/',
      reading: { ways: ['fetch', 'window'], pauseMs: 2000 },
    },
    { type: 'guide', reader: 'example-engine', start: '/guides/' },
  ],
};

const BASE: ShippedBase = {
  name: 'lantern-wiki.atlas-site.json',
  value: SHIPPED,
  version: '1.2.0',
};

const changesFile = (changes: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  format: 'atlas-site-rules',
  version: 1,
  minor: 3,
  buildsOn: 'site:lantern-wiki',
  changes,
  ...extra,
});

const checkedChanges = (changes: Record<string, unknown>): SiteRulesChanges => {
  const checked = checkChangesFile(changesFile(changes));
  if (!checked.ok) throw new Error(JSON.stringify(checked.problems));
  return checked.changes;
};

describe('a file of changes laid over the shipped file', () => {
  it('merges objects by key, replaces lists and values, and removes with null', () => {
    const laid = layChanges(
      SHIPPED,
      checkedChanges({
        site: { name: 'Lantern Wiki, slower', notice: null },
        parts: { '0': { reading: { pauseMs: 5000, ways: ['window'] } } },
      }),
    );
    expect(laid.ok).toBe(true);
    if (!laid.ok) return;
    expect(laid.value).toEqual({
      format: 'atlas-site-rules',
      version: 1,
      site: {
        id: 'lantern-wiki',
        name: 'Lantern Wiki, slower',
        game: 'Lantern Quest',
        hosts: ['lantern.example.org'],
      },
      parts: [
        {
          type: 'wiki',
          reader: 'example-engine',
          start: '/',
          reading: { ways: ['window'], pauseMs: 5000 },
        },
        SHIPPED.parts[1],
      ],
    });
    // The order of keys is the shipped file's, with minor after version.
    expect(Object.keys(laid.value)).toEqual(['format', 'version', 'site', 'parts']);
    // A minor version the changes give follows the version.
    const later = layChanges(SHIPPED, checkedChanges({ minor: 2 }));
    expect(later.ok && Object.keys(later.value).slice(0, 3)).toEqual([
      'format',
      'version',
      'minor',
    ]);
    expect(checkSiteRules(laid.value).ok).toBe(true);
  });

  it('removes a part with null and adds one just after the last', () => {
    const laid = layChanges(
      SHIPPED,
      checkedChanges({
        parts: { '1': null, '2': { type: 'wiki', reader: 'example-engine', start: '/maps/' } },
      }),
    );
    expect(laid.ok && (laid.value.parts as unknown[]).length).toBe(2);
    expect(laid.ok && (laid.value.parts as { start: string }[])[1]!.start).toBe('/maps/');
    const gap = layChanges(SHIPPED, checkedChanges({ parts: { '4': { type: 'wiki' } } }));
    expect(gap.ok).toBe(false);
    expect(!gap.ok && gap.problems[0]!.field).toBe('changes.parts.4');
  });

  it('gives back the edited file from the changes between the two, and nothing for the same file', () => {
    const edited = structuredClone(SHIPPED) as Record<string, unknown> & typeof SHIPPED;
    edited.site.name = 'Mine';
    delete (edited.site as { notice?: string }).notice;
    edited.parts[0]!.reading!.pauseMs = 9000;
    (edited as Record<string, unknown>).notes = 'My notes';
    const changes = changesBetween(SHIPPED, edited);
    expect(changes).toEqual({
      site: { name: 'Mine', notice: null },
      parts: { '0': { reading: { pauseMs: 9000 } } },
      notes: 'My notes',
    });
    expect(changedFields(changes)).toEqual([
      { field: 'site.name', removed: false },
      { field: 'site.notice', removed: true },
      { field: 'notes', removed: false },
      { field: 'parts[0].reading.pauseMs', removed: false },
    ]);
    const back = layChanges(SHIPPED, checkedChanges(changes));
    expect(back.ok && back.value).toEqual(edited);
    expect(changesBetween(SHIPPED, structuredClone(SHIPPED))).toEqual({});
  });

  it('reads a file of changes over the current shipped file, and refuses one whose file is gone', () => {
    const text = changesFileText({
      buildsOn: 'site:lantern-wiki',
      changes: { parts: { '0': { reading: { pauseMs: 4000 } } } },
      madeOn: { version: '1.1.0', mark: shippedMark(SHIPPED) },
    });
    const read = parseOwnSiteRules(text, (key) => (key === 'site:lantern-wiki' ? BASE : null));
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(isSiteFile(read.rules) && read.rules.parts[0]!.reading?.pauseMs).toBe(4000);
    expect(read.changes?.base.version).toBe('1.2.0');
    // A newer shipped file's fix reaches the person, under their change.
    const newer = structuredClone(SHIPPED);
    newer.parts[1]!.start = '/guide/';
    const again = parseOwnSiteRules(text, () => ({ ...BASE, value: newer }));
    expect(again.ok && isSiteFile(again.rules) && again.rules.parts[1]!.start).toBe('/guide/');
    expect(shippedMark(newer)).not.toBe(shippedMark(SHIPPED));
    // Gone: not read, said in one sentence.
    const gone = parseOwnSiteRules(text, () => null);
    expect(gone.ok).toBe(false);
    expect(!gone.ok && gone.missing).toBe('site:lantern-wiki');
    expect(!gone.ok && gone.problems[0]!.message).toContain(
      'no importer of this app comes with it now',
    );
    // A full file is read as before.
    expect(parseOwnSiteRules(JSON.stringify(SHIPPED), () => null).ok).toBe(true);
  });

  it('checks the file laid over strictly, naming the field', () => {
    const bad = checkOwnSiteRules(
      changesFile({ parts: { '0': { reading: { pauseMs: 'slow' } } } }),
      () => BASE,
    );
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.problems[0]!.field).toBe('parts[0].reading.pauseMs');
    expect(!bad.ok && bad.problems[0]!.message).toContain(
      'with your changes laid over the shipped file',
    );
    const unknown = checkOwnSiteRules(changesFile({ site: { laterField: 1 } }), () => BASE);
    expect(unknown.ok).toBe(false);
  });

  it('refuses a file of changes of the wrong form on its own', () => {
    expect(checkChangesFile(changesFile({}, { minor: 2 })).ok).toBe(false);
    expect(checkChangesFile(changesFile({ site: { id: 'other' } })).ok).toBe(false);
    expect(checkChangesFile(changesFile({ readerDefaults: {} })).ok).toBe(false);
    expect(checkChangesFile(changesFile({}, { buildsOn: 'lantern-wiki' })).ok).toBe(false);
    expect(checkChangesFile(changesFile({ parts: { first: {} } })).ok).toBe(false);
    expect(checkChangesFile(changesFile({}, { extra: true })).ok).toBe(false);
    expect(
      checkChangesFile({
        ...changesFile({}),
        buildsOn: 'reader:example-engine',
        changes: { readerDefaults: { reader: 'x' } },
      }).ok,
    ).toBe(false);
    expect(checkChangesFile(changesFile({}, { minor: 9 })).ok).toBe(false);
    expect(checkChangesFile(changesFile({})).ok).toBe(true);
  });

  it('is kept under the name of a full copy of the file it builds on', () => {
    expect(changesFileName('site:lantern-wiki')).toBe('lantern-wiki.atlas-site.json');
    expect(changesFileName('reader:example-engine')).toBe('example-engine.reader.atlas-site.json');
  });

  it('marks a shipped file the same whatever the order of its keys', () => {
    const reordered = {
      parts: SHIPPED.parts,
      site: SHIPPED.site,
      version: 1,
      format: 'atlas-site-rules',
    };
    expect(shippedMark(reordered)).toBe(shippedMark(SHIPPED));
    expect(shippedMark(SHIPPED)).toMatch(/^[0-9a-f]{16}$/u);
  });
});

describe('the JSON Schema of a file of changes', () => {
  it('is the one the format makes (run with ATLAS_WRITE_SITE_RULES_SCHEMA=1 to write it)', async () => {
    const made = siteRulesChangesJsonSchema();
    const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process
      ?.env;
    if (env?.ATLAS_WRITE_SITE_RULES_SCHEMA === '1') {
      const name = ['node:fs', 'promises'].join('/');
      const fs = (await import(/* @vite-ignore */ name)) as {
        writeFile(path: URL, text: string): Promise<void>;
      };
      await fs.writeFile(
        new URL('../site-rules/atlas-site-rules-changes.schema.json', import.meta.url),
        `${JSON.stringify(made, null, 2)}\n`,
      );
      return;
    }
    expect(JSON.parse(committedSchema)).toEqual(made);
  });
});
