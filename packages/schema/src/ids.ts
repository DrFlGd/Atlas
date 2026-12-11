import { z } from 'zod';

/**
 * Content ids are stable, prefixed strings: `<gameId>:<kind>:<localId>`,
 * for example `demo:loc:0412`. The kind segment is fixed per entity type so an
 * id alone says what it refers to.
 */
export const ID_KINDS = {
  map: 'map',
  layer: 'layer',
  region: 'region',
  categoryGroup: 'catgroup',
  category: 'cat',
  location: 'loc',
  entity: 'entity',
  checklist: 'checklist',
  checklistItem: 'checkitem',
  guide: 'guide',
  link: 'link',
  preset: 'preset',
  // Guides read as pages: the sections of their contents, and their pictures.
  section: 'section',
  picture: 'picture',
  // Routes: an ordered path on the maps, with a short guide at each step.
  route: 'route',
  // Video guides: the videos their pages show (see `videos.json`).
  video: 'video',
  // Media other than videos (audio now; see `media.json` and `media.ts`).
  // One kind for every type of media, so a type added later needs no new
  // kind of id.
  media: 'media',
} as const;

export type IdKind = (typeof ID_KINDS)[keyof typeof ID_KINDS];

const GAME_ID_SOURCE = '[a-z0-9][a-z0-9-]*';
const LOCAL_ID_SOURCE = '[A-Za-z0-9][A-Za-z0-9_.-]*';
const KIND_SOURCE = Object.values(ID_KINDS).join('|');

export const GAME_ID_PATTERN = new RegExp(`^${GAME_ID_SOURCE}$`);
export const ANY_ID_PATTERN = new RegExp(
  `^(${GAME_ID_SOURCE}):(${KIND_SOURCE}):(${LOCAL_ID_SOURCE})$`,
);

export const gameIdSchema = z
  .string()
  .regex(GAME_ID_PATTERN, 'must be lowercase letters, digits and dashes');

/** Any content id, whatever its kind. */
export const anyIdSchema = z
  .string()
  .regex(ANY_ID_PATTERN, 'must look like <gameId>:<kind>:<localId>');

/**
 * Any content id as a reader takes it: the kind may also be one this app
 * does not know (`[a-z][a-z0-9-]*`), so a pack or a file that names a kind
 * of content added later (a link to it, another name of it, progress on
 * it) is still read. What the id names is then simply not found. Writers
 * use {@link anyIdSchema}.
 */
export const ANY_ID_READ_PATTERN = new RegExp(
  `^(${GAME_ID_SOURCE}):([a-z][a-z0-9-]{0,39}):(${LOCAL_ID_SOURCE})$`,
);
export const anyIdReadSchema = z
  .string()
  .regex(ANY_ID_READ_PATTERN, 'must look like <gameId>:<kind>:<localId>');

/** A content id that must be of one specific kind, e.g. `idOf('loc')`. */
export function idOf(kind: IdKind) {
  const pattern = new RegExp(`^${GAME_ID_SOURCE}:${kind}:${LOCAL_ID_SOURCE}$`);
  return z.string().regex(pattern, `must look like <gameId>:${kind}:<localId>`);
}

export interface ParsedId {
  gameId: string;
  kind: IdKind;
  localId: string;
}

/** Splits a content id into its parts, or returns null when it is malformed. */
export function parseId(id: string): ParsedId | null {
  const match = ANY_ID_PATTERN.exec(id);
  if (!match) return null;
  const [, gameId, kind, localId] = match;
  if (gameId === undefined || kind === undefined || localId === undefined) return null;
  return { gameId, kind: kind as IdKind, localId };
}

/** Builds a content id from its parts. */
export function makeId(gameId: string, kind: IdKind, localId: string): string {
  return `${gameId}:${kind}:${localId}`;
}

// ---------------------------------------------------------------------------
// Ids of lists a person makes

/**
 * The start of the local id of every list, entry and heading a person makes
 * in the app (see `ownLists.ts`), such as `demo:checklist:own.k3f9a2c1`.
 * Packs may not use it for their lists and entries (the strict schemas
 * refuse it), so a person's ids never collide with a pack's.
 */
export const OWN_ID_PREFIX = 'own.';

/** Whether an id is one of a person's own (see {@link OWN_ID_PREFIX}). */
export function isOwnId(id: string): boolean {
  return parseId(id)?.localId.startsWith(OWN_ID_PREFIX) ?? false;
}
