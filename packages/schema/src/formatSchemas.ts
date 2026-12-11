import { z } from 'zod';
import { manifestSchema } from './entities';
import { PACK_COLLECTIONS, MANIFEST_FILE } from './files';
import { guideLinksFileSchema } from './guideLinks';
import { MEDIA_FILE, mediaListSchema } from './media';

/**
 * The JSON Schema of each file of a pack folder, made from the schemas
 * packs are written with (strict): what `docs/schemas/` holds, one file per
 * pack file, so another tool sees every field, its form and its bounds
 * without reading this code. A test keeps the committed files the same as
 * these. Checks that need more than one file (ids that must exist, files
 * that must be there) are `checkPackIntegrity` and `checkMedia`; the
 * meaning of each field is in `docs/file-formats.md`.
 *
 * A schema here is the strict one a writer is held to: a reader takes
 * more (see "Reading and writing" in `docs/file-formats.md`).
 */
export function formatJsonSchemas(): Record<string, Record<string, unknown>> {
  const files: [string, z.ZodType, string][] = [
    [MANIFEST_FILE, manifestSchema, 'The manifest of an Atlas pack folder.'],
    ...Object.values(PACK_COLLECTIONS).map(({ file, schema }): [string, z.ZodType, string] => [
      file,
      schema as z.ZodType,
      `${file} of an Atlas pack folder.`,
    ]),
    [MEDIA_FILE, mediaListSchema, 'media.json of an Atlas pack folder: media other than videos.'],
    [
      'guide-links.json',
      guideLinksFileSchema,
      'The guide links file of one game (<game id>.guide-links.json).',
    ],
  ];
  return Object.fromEntries(
    files.map(([file, schema, description]) => {
      const name = file.replace(/\.json$/u, '.schema.json');
      const made = z.toJSONSchema(schema, {
        target: 'draft-2020-12',
        io: 'input',
        unrepresentable: 'any',
      });
      return [
        name,
        {
          $schema: 'https://json-schema.org/draft/2020-12/schema',
          $id: name,
          title: `Atlas ${file}`,
          description: `${description} Written strictly; see docs/file-formats.md.`,
          ...Object.fromEntries(Object.entries(made).filter(([key]) => key !== '$schema')),
        },
      ];
    }),
  );
}
