import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createMemoryStore } from './memoryStore';
import {
  buildProgressFile,
  emptyTwinProfiles,
  planFileMerge,
  planRestore,
  progressFileSchema,
  progressFileSummary,
  readProgressFile,
  writeProgressFile,
} from './progressFile';
import { newProfile, newUserPreset, progressRow, resolveProgress } from './resolve';
import type { StoreSnapshot } from './store';

const NOW = new Date('2026-12-13T12:00:00.000Z');

function local(): StoreSnapshot {
  return {
    profiles: [
      newProfile('demo', 'Main run', 1, 'main'),
      newProfile('other', 'Elsewhere', 1, 'else'),
      { ...newProfile('demo', 'Gone', 1, 'gone'), deleted: true, updatedAt: 5 },
    ],
    progress: [
      progressRow('main', 'demo:loc:0001', true, 10),
      progressRow('main', 'demo:loc:0002', false, 11),
      progressRow('else', 'other:loc:1', true, 12),
    ],
    presets: [
      newUserPreset('demo', 'Herbs', ['demo:cat:herb'], 20, 'herbs'),
      newUserPreset('other', 'Other', [], 21, 'other-preset'),
    ],
  };
}

const read = (text: string) => {
  const result = readProgressFile(text);
  if (!result.ok) throw new Error(result.error);
  return result;
};

describe('the progress file of a game', () => {
  it('holds only that game, tombstones included, and reads back the same', () => {
    const file = buildProgressFile(local(), 'demo', NOW, 'Atlas 1.0.0');
    expect(file.profiles.map((p) => p.id)).toEqual(['gone', 'main']);
    expect(file.progress).toHaveLength(2);
    expect(file.presets.map((p) => p.id)).toEqual(['herbs']);
    const back = read(writeProgressFile(file));
    expect(back).toMatchObject({
      gameId: 'demo',
      skipped: 0,
      newer: false,
      savedBy: 'Atlas 1.0.0',
    });
    expect(back.records.profiles).toEqual(file.profiles);
    expect(back.records.progress).toEqual(file.progress);
  });

  it('is written strictly: a field the format does not name is refused', () => {
    const file = buildProgressFile(local(), 'demo', NOW);
    expect(() => writeProgressFile({ ...file, extra: 1 } as never)).toThrow();
    expect(progressFileSchema.safeParse(file).success).toBe(true);
  });

  it('is read tolerantly: unknown fields are ignored and unreadable rows left out', () => {
    const file = JSON.parse(writeProgressFile(buildProgressFile(local(), 'demo', NOW))) as {
      progress: unknown[];
      later?: unknown;
    };
    file.later = { anything: true };
    file.progress.push({ profileId: 'main', targetId: 'demo:loc:9', state: 'heard' });
    file.progress.push({ ...(file.progress[0] as object), targetId: 'demo:sound:1', note: 'x' });
    const back = read(`\uFEFF${JSON.stringify(file)}`);
    expect(back.skipped).toBe(1);
    expect(back.records.progress.map((r) => r.targetId)).toContain('demo:sound:1');
  });

  it('reads a file of a newer version as far as it can, and says it is newer', () => {
    const file = { ...buildProgressFile(local(), 'demo', NOW), version: 2 };
    const back = read(JSON.stringify(file));
    expect(back.newer).toBe(true);
    expect(back.records.profiles.length).toBe(2);
  });

  it('refuses what is not a progress file, so it is never taken as one', () => {
    for (const text of [
      '',
      '{"format":"atlas-progress-file"',
      '[]',
      '{"format":"atlas-progress","version":1}',
      '{"format":"atlas-progress-file","version":0,"gameId":"demo"}',
      '{"format":"atlas-progress-file","version":1}',
      '{"format":"atlas-progress-file","version":1,"gameId":"demo","progress":{}}',
    ]) {
      expect(readProgressFile(text).ok, text).toBe(false);
    }
  });

  it('leaves out records of another game', () => {
    const file = buildProgressFile(local(), 'demo', NOW);
    const mixed = {
      ...file,
      profiles: [...file.profiles, newProfile('other', 'Sneaky', 3, 'sneaky')],
      progress: [...file.progress, progressRow('sneaky', 'other:loc:2', true, 30)],
    };
    const back = read(JSON.stringify(mixed));
    expect(back.records.profiles.map((p) => p.id)).not.toContain('sneaky');
    expect(back.skipped).toBe(2);
  });
});

describe('merging a progress file into the store', () => {
  it('takes only what is newer, deletions included, and changes nothing the second time', async () => {
    const store = createMemoryStore();
    await store.write(local());
    // The other app found 0003, took back 0001, and renamed the profile.
    const theirs: StoreSnapshot = {
      profiles: [{ ...newProfile('demo', 'Main run (renamed)', 1, 'main'), updatedAt: 40 }],
      progress: [
        progressRow('main', 'demo:loc:0001', false, 41),
        progressRow('main', 'demo:loc:0002', true, 5),
        progressRow('main', 'demo:loc:0003', true, 42),
      ],
      presets: [],
    };
    const merge = planFileMerge(await store.snapshot(), theirs);
    expect(merge.changed).toBe(3);
    expect(merge.newProfiles).toEqual([]);
    await store.write(merge.batch);
    const rows = await store.listProgress('main', { includeDeleted: true });
    expect([...resolveProgress(rows).keys()].sort()).toEqual(['demo:loc:0003']);
    expect((await store.listProfiles('demo'))[0]!.name).toBe('Main run (renamed)');
    expect(planFileMerge(await store.snapshot(), theirs).changed).toBe(0);
  });

  it('two apps that each write their own marks end with both', () => {
    const atlas = local();
    const importer: StoreSnapshot = {
      profiles: [newProfile('demo', 'Main run', 1, 'main')],
      progress: [progressRow('main', 'demo:loc:0007', true, 50)],
      presets: [],
    };
    // Atlas writes its file; the Importer merges it in, then writes its own.
    const atlasFile = read(writeProgressFile(buildProgressFile(atlas, 'demo', NOW))).records;
    const intoImporter = planFileMerge(importer, atlasFile).batch;
    const importerNow: StoreSnapshot = {
      profiles: [...importer.profiles, ...intoImporter.profiles],
      progress: [...importer.progress, ...intoImporter.progress],
      presets: [...intoImporter.presets],
    };
    const shared = read(writeProgressFile(buildProgressFile(importerNow, 'demo', NOW))).records;
    const intoAtlas = planFileMerge(atlas, shared).batch;
    const found = resolveProgress([
      ...atlas.progress.filter((r) => r.profileId === 'main'),
      ...intoAtlas.progress,
    ]);
    expect([...found.keys()].sort()).toEqual(['demo:loc:0001', 'demo:loc:0007']);
  });

  it('removes a first profile one app made on its own when the other has the same one', () => {
    const snapshot: StoreSnapshot = {
      profiles: [
        newProfile('demo', 'Playthrough 1', 100, 'mine'),
        newProfile('demo', 'Playthrough 1', 200, 'theirs'),
        newProfile('demo', 'Playthrough 2', 300, 'two'),
      ],
      progress: [progressRow('theirs', 'demo:loc:0001', true, 210)],
      presets: [],
    };
    const removed = emptyTwinProfiles(snapshot, 'demo', 999);
    expect(removed.map((p) => [p.id, p.deleted, p.updatedAt])).toEqual([['mine', true, 999]]);
    // Both empty: the older stays.
    const bothEmpty = { ...snapshot, progress: [] };
    expect(emptyTwinProfiles(bothEmpty, 'demo', 999).map((p) => p.id)).toEqual(['theirs']);
    // A renamed profile is the person's: never removed.
    const renamed = {
      ...bothEmpty,
      profiles: [{ ...snapshot.profiles[0]!, updatedAt: 150 }, snapshot.profiles[1]!],
    };
    expect(emptyTwinProfiles(renamed, 'demo', 999).map((p) => p.id)).toEqual(['theirs']);
  });
});

describe('going back to a backup', () => {
  it('makes the game exactly what the backup holds, newer than anything before', async () => {
    const store = createMemoryStore();
    await store.write(local());
    await store.write({
      profiles: [newProfile('demo', 'Later', 60, 'later')],
      progress: [progressRow('main', 'demo:loc:0005', true, 61)],
    });
    const backup = read(writeProgressFile(buildProgressFile(local(), 'demo', NOW))).records;
    const plan = planRestore(await store.snapshot(), 'demo', backup, 1000);
    await store.write(plan.batch);
    expect((await store.listProfiles('demo')).map((p) => p.id)).toEqual(['main']);
    const rows = await store.listProgress('main', { includeDeleted: true });
    expect([...resolveProgress(rows).keys()]).toEqual(['demo:loc:0001']);
    expect(rows.every((r) => r.updatedAt === 1000)).toBe(true);
    // Another game is not touched.
    expect((await store.listProfiles('other')).map((p) => p.id)).toEqual(['else']);
    expect(progressFileSummary(backup)).toEqual({
      profiles: [{ id: 'main', name: 'Main run', marks: 1 }],
      marks: 1,
    });
  });
});

interface Fs {
  readFile(path: string, encoding: 'utf8'): Promise<string>;
  writeFile(path: string, text: string): Promise<void>;
}

describe('the JSON Schema of the progress file in docs/schemas', () => {
  it('is the one the schema makes (run with ATLAS_WRITE_FORMAT_SCHEMAS=1 to write it)', async () => {
    const made = z.toJSONSchema(progressFileSchema, {
      target: 'draft-2020-12',
      io: 'input',
      unrepresentable: 'any',
    });
    const schema = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $id: 'progress-file.schema.json',
      title: 'Atlas <game id>.progress.json',
      description:
        'The progress file of one game, beside its folder in the maps folder. Written strictly; see docs/file-formats.md.',
      ...Object.fromEntries(Object.entries(made).filter(([key]) => key !== '$schema')),
    };
    const path = '../../docs/schemas/progress-file.schema.json';
    const name = ['node:fs', 'promises'].join('/');
    const fs = (await import(/* @vite-ignore */ name)) as Fs;
    const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process
      ?.env;
    if (env?.ATLAS_WRITE_FORMAT_SCHEMAS === '1') {
      await fs.writeFile(path, `${JSON.stringify(schema, null, 2)}\n`);
      return;
    }
    expect(JSON.parse(await fs.readFile(path, 'utf8'))).toEqual(schema);
  });
});
