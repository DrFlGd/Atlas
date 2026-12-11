import { cleanRoutes } from '../routes/routes';
import {
  ID_KINDS,
  parseId,
  COLLECTION_NAMES,
  MANIFEST_FILE,
  MAP_COLLECTIONS,
  PACK_COLLECTIONS,
  SUPPORTED_SCHEMA_VERSIONS,
  WIKI_LOOK_FILE,
  checkPackIntegrity,
  readWikiLook,
  packReadSchemas,
  type CollectionName,
  type PackData,
  type PackManifest,
} from '@atlas/schema';
import { type z } from 'zod';
import { indexPack, type LoadedPack } from './loadedPack';

/** Raised when a pack cannot be fetched, parsed or validated. */
export class PackLoadError extends Error {
  override readonly name = 'PackLoadError';
  constructor(
    message: string,
    /** Pack-relative file the problem was found in, when there is one. */
    readonly file: string | null,
    /** Individual problems, one per line. */
    readonly issues: readonly string[] = [],
  ) {
    super(issues.length > 0 ? `${message}\n${issues.map((i) => `  - ${i}`).join('\n')}` : message);
  }
}

export interface LoadPackOptions {
  /** Fetch implementation; defaults to the global `fetch`. */
  fetch?: typeof fetch;
  signal?: AbortSignal;
}

/** Highest number of issues listed in a {@link PackLoadError}. */
const MAX_LISTED_ISSUES = 20;

/** Whether a raw list of records (locations, entries) names any photo. */
function namesPhotos(raw: unknown): boolean {
  return (
    Array.isArray(raw) &&
    raw.some((record: unknown) => {
      const photos = (record as { photos?: unknown } | null)?.photos;
      return Array.isArray(photos) && photos.length > 0;
    })
  );
}

/**
 * Whether a raw list of guides names a video: a page of a video guide
 * (`video`), or a page that shows or links to one (`:video:` in its text).
 */
function namesVideos(raw: unknown): boolean {
  return (
    Array.isArray(raw) &&
    raw.some((record: unknown) => {
      const guide = record as { video?: unknown; body?: unknown } | null;
      return (
        typeof guide?.video === 'string' ||
        (typeof guide?.body === 'string' && guide.body.includes(':video:'))
      );
    })
  );
}

/** Whether a raw list of types names a picture of its own. */
function namesPictures(raw: unknown): boolean {
  return (
    Array.isArray(raw) &&
    raw.some(
      (record: unknown) => typeof (record as { picture?: unknown } | null)?.picture === 'string',
    )
  );
}

/**
 * The types without a picture that names no picture of the pack: read
 * leniently, as a field the app could not use, so the pack still opens.
 */
function withoutLostPictures(
  categories: PackData['categories'],
  pictures: PackData['pictures'],
): PackData['categories'] {
  if (!categories.some((category) => category.picture !== undefined)) return categories;
  const known = new Set((pictures ?? []).map((picture) => picture.id));
  return categories.map((category) => {
    if (category.picture === undefined || known.has(category.picture)) return category;
    const { picture: _lost, ...rest } = category;
    return rest;
  });
}

/**
 * The kinds of content this app reads into a pack: every kind of id but
 * media (`media.json`, which no part of the app reads yet). A link or
 * another name of content of any other kind (one a newer tool added) is
 * read leniently: left out, so the pack still opens.
 */
const READ_KINDS: ReadonlySet<string> = new Set(
  Object.values(ID_KINDS).filter((kind) => kind !== ID_KINDS.media),
);

const isReadKind = (id: string): boolean => READ_KINDS.has(parseId(id)?.kind ?? '');

function withoutUnreadMigrations(manifest: PackManifest): PackManifest {
  const entries = Object.entries(manifest.idMigrations);
  const kept = entries.filter(([from, to]) => isReadKind(from) && isReadKind(to));
  return kept.length === entries.length
    ? manifest
    : { ...manifest, idMigrations: Object.fromEntries(kept) };
}

/**
 * The guides without a video that names no video of the pack: a video of
 * `videos.json` that could not be read is left out (see `PACK_COLLECTIONS`),
 * and its page is then shown as its text, as an app before videos shows it.
 */
function withoutLostVideos(
  guides: PackData['guides'],
  videos: PackData['videos'],
): PackData['guides'] {
  if (!guides.some((guide) => guide.video !== undefined)) return guides;
  const known = new Set((videos ?? []).map((video) => video.id));
  return guides.map((guide) => {
    if (guide.video === undefined || known.has(guide.video)) return guide;
    const { video: _lost, ...rest } = guide;
    return rest;
  });
}

/**
 * Loads, validates and indexes the data pack at `packUrl`. The URL must be
 * absolute and point at the pack root folder (the one holding
 * `manifest.json`); relative paths inside the pack resolve against it.
 *
 * A game with no map may leave out every map file (`MAP_COLLECTIONS`); they
 * then load as empty. Leaving out only some of them is an error.
 *
 * The pack is read tolerantly (`packReadSchemas`): fields this app does not
 * know, and values of optional enum fields it does not know, are skipped,
 * so a pack made by a newer tool still opens. Everything else is checked.
 */
export async function loadPack(
  packUrl: string | URL,
  options: LoadPackOptions = {},
): Promise<LoadedPack> {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const baseUrl = new URL(packUrl);
  if (!baseUrl.pathname.endsWith('/')) baseUrl.pathname += '/';

  const readJson = async (file: string, required: boolean): Promise<unknown> => {
    const url = new URL(file, baseUrl);
    let response: Response;
    try {
      response = await doFetch(url, options.signal ? { signal: options.signal } : {});
    } catch (error) {
      throw new PackLoadError(`Could not fetch ${url.href}: ${String(error)}`, file);
    }
    if (response.status === 404 && !required) return undefined;
    if (!response.ok) {
      throw new PackLoadError(`Could not fetch ${url.href}: HTTP ${response.status}`, file);
    }
    try {
      return await response.json();
    } catch (error) {
      throw new PackLoadError(`${file} is not valid JSON: ${String(error)}`, file);
    }
  };

  const rawManifest = await readJson(MANIFEST_FILE, true);
  const version = (rawManifest as { schemaVersion?: unknown } | null)?.schemaVersion;
  if (typeof version !== 'number' || !SUPPORTED_SCHEMA_VERSIONS.includes(version)) {
    throw new PackLoadError(
      `Unsupported pack schema version ${JSON.stringify(version)}; this app reads versions ${SUPPORTED_SCHEMA_VERSIONS.join(' and ')}`,
      MANIFEST_FILE,
    );
  }
  const manifest: PackManifest = parseWith(
    packReadSchemas.manifestSchema,
    rawManifest,
    MANIFEST_FILE,
  );

  // A game with no map may leave out every map file, but not some of them.
  const mapFiles: readonly CollectionName[] = MAP_COLLECTIONS;
  const read = (name: CollectionName) => {
    const spec = PACK_COLLECTIONS[name];
    return readJson(spec.file, spec.required && !mapFiles.includes(name));
  };
  // The contents belong to the guides, and the pictures to the guides and
  // to the photos of locations and entries, and the videos to the pages
  // that show them: a pack without them is not asked for those files, so
  // older packs cause no extra requests.
  const guides = read('guides');
  const locations = read('locations');
  const items = read('checklistItems');
  const types = read('categories');
  const hasGuides = guides.then((raw) => Array.isArray(raw) && raw.length > 0);
  // The wiki's own look (see `wikiLook.ts` in the schema package): only for a
  // pack of pages whose manifest says it keeps one, and read leniently, so a
  // look that cannot be read is none.
  const look = hasGuides.then((yes) =>
    yes && manifest.look === true
      ? readJson(WIKI_LOOK_FILE, false).then(readWikiLook, () => null)
      : null,
  );
  const raws = await Promise.all(
    COLLECTION_NAMES.map((name) => {
      if (name === 'guides') return guides;
      if (name === 'locations') return locations;
      if (name === 'checklistItems') return items;
      if (name === 'categories') return types;
      if (name === 'sections') return hasGuides.then((yes) => (yes ? read(name) : undefined));
      if (name === 'videos') {
        // Also for a pack whose pages show videos in place of their links.
        return guides.then((raw) =>
          namesVideos(raw) || manifest.pageVideos === true ? read(name) : undefined,
        );
      }
      if (name === 'pictures') {
        return Promise.all([hasGuides, locations, items, types]).then(([yes, l, i, t]) =>
          yes || namesPhotos(l) || namesPhotos(i) || namesPictures(t) ? read(name) : undefined,
        );
      }
      return read(name);
    }),
  );
  const noMap = COLLECTION_NAMES.every(
    (name, i) => !mapFiles.includes(name) || raws[i] === undefined,
  );
  const entries = COLLECTION_NAMES.map((name, i) => {
    const spec = PACK_COLLECTIONS[name];
    const raw = raws[i];
    if (raw === undefined && spec.required && !noMap) {
      throw new PackLoadError(
        `Could not fetch ${new URL(spec.file, baseUrl).href}: HTTP 404`,
        spec.file,
      );
    }
    const parsed = raw === undefined ? [] : parseWith(spec.readSchema, raw, spec.file);
    return [name, parsed] as const;
  });
  const collections = Object.fromEntries(entries) as { [K in CollectionName]: PackData[K] };
  const wikiLook = await look;
  const data: PackData = cleanRoutes({
    manifest: withoutUnreadMigrations(withoutLostHomePage(manifest, collections.guides)),
    ...collections,
    links: collections.links.filter((link) => isReadKind(link.fromId) && isReadKind(link.toId)),
    categories: withoutLostPictures(collections.categories, collections.pictures),
    guides: withoutLostVideos(collections.guides, collections.videos),
    ...(wikiLook ? { look: wikiLook } : {}),
  });

  const issues = checkPackIntegrity(data);
  if (issues.length > 0) {
    throw new PackLoadError(
      `Pack ${manifest.gameId} ${manifest.packVersion} is inconsistent (${issues.length} issue${issues.length === 1 ? '' : 's'})`,
      null,
      issues.slice(0, MAX_LISTED_ISSUES).map((issue) => `${issue.path}: ${issue.message}`),
    );
  }

  return indexPack(data, baseUrl);
}

function parseWith<S extends z.ZodType>(schema: S, value: unknown, file: string): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new PackLoadError(
    `${file} does not match the pack schema`,
    file,
    result.error.issues
      .slice(0, MAX_LISTED_ISSUES)
      .map((issue) => `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`),
  );
}

/**
 * The manifest without a home page that names no guide of the pack: read
 * leniently, as a field the app could not use, so the pack still opens.
 */
function withoutLostHomePage(manifest: PackManifest, guides: PackData['guides']): PackManifest {
  const home = manifest.homePage;
  if (home === undefined || guides.some((guide) => guide.id === home)) return manifest;
  const { homePage: _lost, ...rest } = manifest;
  return rest;
}
