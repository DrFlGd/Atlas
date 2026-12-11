import { describe, expect, it } from 'vitest';
import { formatJsonSchemas } from './formatSchemas';

interface Fs {
  readFile(path: string, encoding: 'utf8'): Promise<string>;
  writeFile(path: string, text: string): Promise<void>;
  mkdir(path: string, options: { recursive: true }): Promise<unknown>;
}

// The tests run in the package's folder.
const folder = '../../docs/schemas/';

describe('the JSON Schemas of the pack files in docs/schemas', () => {
  it('are the ones the schemas make (run with ATLAS_WRITE_FORMAT_SCHEMAS=1 to write them)', async () => {
    const made = formatJsonSchemas();
    // Only through a name, so the package needs no Node types.
    const name = ['node:fs', 'promises'].join('/');
    const fs = (await import(/* @vite-ignore */ name)) as Fs;
    const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process
      ?.env;
    if (env?.ATLAS_WRITE_FORMAT_SCHEMAS === '1') {
      // Written as JSON, to be formatted by Prettier afterwards.
      await fs.mkdir(folder, { recursive: true });
      for (const [file, schema] of Object.entries(made)) {
        await fs.writeFile(`${folder}${file}`, `${JSON.stringify(schema, null, 2)}\n`);
      }
      return;
    }
    for (const [file, schema] of Object.entries(made)) {
      const committed = JSON.parse(await fs.readFile(`${folder}${file}`, 'utf8')) as unknown;
      expect(committed, file).toEqual(schema);
    }
  });

  it('refuse fields a writer does not name', () => {
    const made = formatJsonSchemas();
    const manifest = made['manifest.schema.json'] as { oneOf?: unknown; anyOf?: unknown };
    expect(JSON.stringify(manifest)).toContain('"additionalProperties":false');
    const media = made['media.schema.json'] as { items: { additionalProperties?: unknown } };
    expect(media.items.additionalProperties).toBe(false);
  });
});
