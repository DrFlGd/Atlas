import { z } from 'zod';
import { anyIdReadSchema, anyIdSchema, gameIdSchema, idOf, isOwnId, OWN_ID_PREFIX } from './ids';
import { mapLinksReadSchema, mapLinksWriteSchema } from './mapLinks';
import { toolLinksReadSchema, toolLinksWriteSchema } from './toolLinks';
import { PAGE_LAYOUTS } from './pageLayout';
import { MAX_SITE_WIDTH, MIN_SITE_WIDTH, PAGE_WIDTHS } from './pageWidth';
import { heightRangeSchema, sceneSchemas } from './scene';

/**
 * The pack schema version this package writes. Version 2 adds the optional
 * descriptive fields of the manifest (see {@link manifestSchema}); version 1
 * packs, which have none of them, are still read.
 */
export const SCHEMA_VERSION = 2;

/** The longest section another name of a page may lead to (`idSections` of the manifest). */
export const MAX_ID_SECTION_LENGTH = 200;
/** The longest site name a manifest's `source.site` may have. */
export const MAX_SITE_NAME_LENGTH = 200;
/** The most pages a guide's `filedUnder` names (see the guide entry). */
export const MAX_FILED_UNDER = 20;

/** Every pack schema version this package reads. */
export const SUPPORTED_SCHEMA_VERSIONS: readonly number[] = [1, 2];

const nonEmpty = z.string().trim().min(1);
const nonNegativeInt = z.int().nonnegative();
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'must be a #rrggbb colour');
const semver = z
  .string()
  .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, 'must be a semantic version such as 1.2.0');

/** A point in map image pixels, origin top-left: `[x, y]`. */
export const pointSchema = z.tuple([z.number(), z.number()]);

const hasTileTemplate = (url: string) =>
  url.includes('{z}') && url.includes('{x}') && url.includes('{y}') && !url.includes('{-y}');

/**
 * A remote tile template: `{z}`, `{x}`, and the row as `{y}` (counted from
 * the top) or as `{-y}` (counted from the bottom), never both.
 */
const hasRemoteTileTemplate = (url: string) =>
  url.includes('{z}') && url.includes('{x}') && url.includes('{y}') !== url.includes('{-y}');

const LOOPBACK_HTTP = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//;

/** `https`, or plain `http` to this computer only. The desktop shell checks the same. */
export const isAllowedRemoteUrl = (url: string) =>
  url.startsWith('https://') || LOOPBACK_HTTP.test(url);

const isoTime = z.iso.datetime({ offset: true });

/** A web address (`http` or `https`), such as a page a guide was read from. */
const webUrl = z
  .string()
  .trim()
  .max(2048)
  .regex(/^https?:\/\/[^\s/?#@]+(?:[/?#]\S*)?$/i, 'must be a web address');

/** Where a picture lives in a pack: a file directly in its `pictures/` folder. */
export const PICTURE_PATH_PATTERN =
  /^pictures\/[A-Za-z0-9][A-Za-z0-9_.-]{0,120}\.(?:png|jpe?g|webp|gif)$/;
const picturePath = z
  .string()
  .regex(PICTURE_PATH_PATTERN, 'must be pictures/<name>.png, .jpg, .jpeg, .webp or .gif');

/**
 * Where a video's file lives in a pack: an MP4 file directly in its
 * `videos/` folder. Only MP4 (H.264 video, AAC sound) is kept, the one
 * format every window of the app plays.
 */
export const VIDEO_PATH_PATTERN = /^videos\/[A-Za-z0-9][A-Za-z0-9_.-]{0,120}\.mp4$/;
/** Where a video's subtitles live in a pack: a WebVTT file beside it in `videos/`. */
export const SUBTITLE_PATH_PATTERN = /^videos\/[A-Za-z0-9][A-Za-z0-9_.-]{0,120}\.vtt$/;
/** The folder that holds a pack's videos and their subtitles (see `videos.json`). */
export const VIDEOS_DIR = 'videos';
/** The longest video a pack may describe, in seconds (100 hours). */
export const MAX_VIDEO_SECONDS = 360_000;
/** The most chapters one video may have. */
export const MAX_CHAPTERS = 500;
/** The most subtitle files one video may have. */
export const MAX_SUBTITLES = 20;
/** The most addresses pages may link to one video by (a video's `pageLinks`). */
export const MAX_PAGE_LINKS_OF_VIDEO = 20;
/**
 * Why a video's file is not in the pack, when it is not (see the video's
 * `notKept`):
 *
 * - `tooLarge`: it is larger than the site's rules file or the person's
 *   settings let a video be;
 * - `refused`: the site refused it (it asks for a sign-in, or whether the
 *   reader is a person, which the app never answers);
 * - `failed`: reading it failed for another reason;
 * - `notPlayable`: the site had no MP4 of it the app can play;
 * - `leftOut`: it was left out of a pack file ("Include videos" not ticked);
 * - `notAsked`: the person did not tick it to be kept, only listed.
 */
export const VIDEO_NOT_KEPT = [
  'tooLarge',
  'refused',
  'failed',
  'notPlayable',
  'leftOut',
  'notAsked',
] as const;

/** The widest and tallest a picture's cut (`cut`) may be, and where it may start, in pixels. */
export const MAX_CUT_SIDE = 16_384;

/** The most photos a location or a list entry may have. */
export const MAX_PHOTOS = 20;

/** Where a picture can be downloaded from (see the picture's `remote`). */
const remotePictureUrl = z
  .string()
  .trim()
  .max(2048)
  .regex(/^https?:\/\/[^\s/?#@]+(?:[/?#]\S*)?$/i, 'must be a web address')
  .refine(isAllowedRemoteUrl, 'must be an https address');

/**
 * Descriptive fields are informational: a value that does not have the
 * expected shape is dropped rather than making the whole pack unreadable,
 * and the app never relies on the numbers being current.
 */
const descriptive = <T extends z.ZodType>(schema: T) => schema.optional().catch(undefined);

/**
 * Where the licence of a guide's text comes from (its source's
 * `licenseBasis`):
 *
 * - `stated`: the page states it.
 * - `confirmed`: the page states none, and the person confirmed a known
 *   licence for its site.
 * - `permission`: the page states none, and the person filled in what they
 *   have instead, such as permission from the site's owner: the words, and
 *   optionally who gave it, when, the address of its terms and a note.
 * - `none`: the page states none, and the person recorded nothing; the
 *   page is kept for their own use (see {@link NO_LICENCE_RECORDED}).
 *
 * A game with a page of `permission` or `none` is kept for personal use
 * (the manifest's `personalUse`, see {@link isForPersonalUse}).
 */
export const licenseBasisSchema = z.enum(['stated', 'confirmed', 'permission', 'none']);

/** The licence name of a page read with `none` as its licence basis, as it is shown. */
export const NO_LICENCE_RECORDED = 'No licence recorded. Kept for personal use.';

/** What a list of items is to its reader, for grouping lists in the app (older packs). */
export const checklistKindSchema = z.enum(['checklist', 'guide']);

/**
 * What a list is, which decides how the app shows it (see the checklist's
 * `type`). The app's views are "By area", "By type" and "In order".
 *
 * - `collection`: find everything of a set. Views: By area, By type.
 * - `secrets`: a collection whose notes are solutions, with hidden text
 *   (`||like this||`) and places named in the text. Views: By area, By type.
 * - `photos`: a collection shown with a photo per entry. Until photos are
 *   shown, it behaves as a collection.
 * - `route`: steps followed in order, with places. Views: In order (the
 *   default), By area, By type; it has a next step.
 * - `build`: ordered steps of items, places and bosses, each with a reason.
 *   View: In order only; it has a next step.
 * - `plain`: things to do, shown as written, with no choice of view and no
 *   next step.
 */
export const checklistTypeSchema = z.enum([
  'collection',
  'secrets',
  'photos',
  'route',
  'build',
  'plain',
]);

/**
 * How a schema treats what it does not know. Packs are made strictly and
 * read tolerantly:
 *
 * - `write` (packs being made: the demo pack builder, pack checks, an
 *   importer's result): an unknown key on any record is an error, so a typo
 *   is caught where the pack is made.
 * - `read` (packs being shown: the app's loader): unknown keys are dropped,
 *   and an unknown value of an optional enum field (such as a list `type`
 *   added after this app was made) counts as if the field were absent. A
 *   pack written by a newer tool therefore still opens, without the parts
 *   this app cannot use.
 *
 * Everything else (required fields, ids, numbers, references) is checked the
 * same way in both.
 */
export type SchemaMode = 'write' | 'read';

function packSchemas(mode: SchemaMode, { ownIds = false }: { ownIds?: boolean } = {}) {
  const reading = mode === 'read';

  /** A pack record: strict when writing; unknown keys are dropped when reading. */
  const record = <T extends z.core.$ZodLooseShape>(shape: T) =>
    reading
      ? z.object(shape)
      : (z.strictObject(shape) as unknown as ReturnType<typeof z.object<T>>);

  /**
   * An optional enum field. When reading, a value it does not list (one a
   * newer pack may use) reads as absent; any other wrong value is an error.
   */
  /**
   * An optional field added after a version of the app was made: when
   * reading, a value that cannot be read counts as absent, so the record
   * is still read.
   */
  const lenient = <T extends z.ZodType>(schema: T) =>
    reading
      ? (schema.optional().catch(undefined) as unknown as z.ZodOptional<T>)
      : schema.optional();

  const optionalEnum = <T extends z.ZodEnum>(values: T) =>
    reading
      ? (z
          .union([values, z.string().transform((): undefined => undefined)])
          .optional() as unknown as z.ZodOptional<T>)
      : values.optional();

  /**
   * The id of a pack's record of a kind a person can also make: lists and
   * their entries, locations, types, type groups, areas and notes. A pack
   * being written may not use the ids kept for what people make (see
   * `OWN_ID_PREFIX`); reading takes any.
   */
  const packId = (
    kind:
      | 'checklist'
      | 'checkitem'
      | 'loc'
      | 'cat'
      | 'catgroup'
      | 'region'
      | 'guide'
      | 'picture'
      | 'video',
  ) =>
    reading || ownIds
      ? idOf(kind)
      : idOf(kind).refine(
          (id) => !isOwnId(id),
          `must not start with ${OWN_ID_PREFIX}, which is kept for what people make in the app`,
        );

  // ---------------------------------------------------------------------------
  // Manifest

  const attributionSchema = record({
    name: nonEmpty,
    url: z.url().optional(),
    license: nonEmpty.optional(),
  });

  /**
   * Maps ids that existed in an earlier pack version to the id that replaces
   * them, so saved progress keyed by an old id can be carried forward.
   */
  const anyId = reading ? anyIdReadSchema : anyIdSchema;
  const idMigrationsSchema = z.record(anyId, anyId);

  /**
   * Where another name of a page leads inside the page: by a guide id of
   * `idMigrations`, the section of the page it opens at (a heading's name,
   * see `sections.ts` in `@atlas/core`), as a site forwards a name to a
   * part of a page. A name `idMigrations` does not have is never reached.
   * Optional; an app that does not know it opens the page at its top. Read
   * leniently: one that cannot be read is left out.
   */
  const idSectionsSchema = z.record(
    idOf('guide'),
    z.string().trim().min(1).max(MAX_ID_SECTION_LENGTH),
  );

  /**
   * The pack's home page: the guide that is the site's own home page (a
   * wiki's main page), from which its main areas branch off. Guides opens
   * on it, above the menu (see `contents.ts` in `@atlas/core`). Optional; an app that does not know it opens on the
   * contents. Read leniently: a value that cannot be read is left out, and
   * one that names no guide of the pack is not used.
   */
  const homePageSchema = idOf('guide');

  /**
   * The width the pack's guide pages are shown at on a computer or a tablet
   * (see `pageWidth.ts`): the default of the site they were read from, as
   * its rules file gives it. The person's own choice, kept with their own
   * pages, wins over it. Optional; an app that does not know it shows the
   * pages as a column of text. Read leniently: a value that cannot be read
   * is left out.
   */
  const pageWidthSchema = z.enum(PAGE_WIDTHS);

  /**
   * The width of the site's own pages, in CSS pixels: the width of their
   * text column as the site's own style sheets lay it out in a computer's
   * window, measured as the pages were read or built again (see
   * `layoutNotes.ts` in `@atlas/importer-api`), or as the site's rules file
   * gives it (`layout.siteWidth`). The page width `site` shows the pages
   * at it (see `pageWidth.ts`); a pack without it has no such width to
   * show. Optional; an app that does not know it never shows it. Read
   * leniently: a value that cannot be read is left out. Added without a
   * schema version change, as `pageWidth` was.
   */
  const siteWidthSchema = z.int().min(MIN_SITE_WIDTH).max(MAX_SITE_WIDTH);

  /**
   * The layout the pack's guide pages are shown in (see `pageLayout.ts`):
   * `guide` for a site whose menu is a bar across the top of its pages, as
   * its rules file says (`menu.from` is `top`). The person's own choice,
   * kept on the device, wins over it. Optional; an app that does not know
   * it shows the pages as a wiki's. Read leniently: a value that cannot be
   * read is left out. Added without a schema version change, as
   * `pageWidth` was.
   */
  const pageLayoutSchema = z.enum(PAGE_LAYOUTS);

  /**
   * Which web links in the pack's pages name a location of a map by the id
   * its site gives it (see `mapLinks.ts`): as the site's rules file gives
   * them. Optional; an app that does not know it shows such links as web
   * links. Read leniently: an entry that cannot be read is left out.
   */
  const mapLinksSchema = reading ? mapLinksReadSchema : mapLinksWriteSchema.optional();

  /**
   * Which web links in the pack's pages lead to a tool of the game's site
   * (a planner, a database; see `toolLinks.ts`): as the site's rules file
   * gives them. Optional; an app that does not know it shows such links as
   * web links. Read leniently: an entry that cannot be read is left out.
   */
  const toolLinksSchema = reading ? toolLinksReadSchema : toolLinksWriteSchema.optional();

  /**
   * The pack's pages are one guide, read in order: each page leads on to
   * the next in the order of the contents (Previous and Next), as the
   * guide's own site orders them. Only `true`; left out for pages that are
   * not read in order (a wiki). Optional; an app that does not know it
   * shows the pages without Previous and Next. Read leniently: a value
   * that cannot be read is left out.
   */
  const pagesInOrderSchema = z.literal(true);

  /**
   * The pack keeps its wiki's own look (`look.json`, see `wikiLook.ts`):
   * only `true`, set by the app when it writes the look, so an app asks
   * for the file only when there is one. Optional; an app that does not
   * know it never asks. Read leniently: a value that cannot be read is
   * left out.
   */
  const lookKeptSchema = z.literal(true);

  /**
   * The pack's `videos.json` holds videos its pages show in place of a
   * link (a video's `pageLinks`): only `true`, set by the app when it
   * writes such videos, so an app asks for the file for such a pack too,
   * whose pages name no video by id. Optional; an app that does not know
   * it shows the links. Read leniently: a value that cannot be read is
   * left out.
   */
  const pageVideosKeptSchema = z.literal(true);

  /**
   * The pack has media other than videos (`media.json`, see `media.ts`):
   * only `true`, set by the tool that writes the list, so an app asks for
   * the file only when there is one. Optional; an app that does not know
   * it never asks. Read leniently: a value that cannot be read is left
   * out. Added without a schema version change.
   */
  const mediaKeptSchema = z.literal(true);

  const manifestBase = {
    gameId: gameIdSchema,
    /** Display name of the pack. */
    title: nonEmpty,
    packVersion: semver,
    /** Game version or patch the content describes, free-form (e.g. "1.4.2"). */
    gamePatch: nonEmpty,
    attribution: z.array(attributionSchema),
    idMigrations: idMigrationsSchema,
    idSections: reading ? descriptive(idSectionsSchema) : idSectionsSchema.optional(),
    homePage: reading ? descriptive(homePageSchema) : homePageSchema.optional(),
    pageWidth: reading ? descriptive(pageWidthSchema) : pageWidthSchema.optional(),
    siteWidth: reading ? descriptive(siteWidthSchema) : siteWidthSchema.optional(),
    pageLayout: reading ? descriptive(pageLayoutSchema) : pageLayoutSchema.optional(),
    mapLinks: mapLinksSchema,
    toolLinks: toolLinksSchema,
    pagesInOrder: reading ? descriptive(pagesInOrderSchema) : pagesInOrderSchema.optional(),
    look: reading ? descriptive(lookKeptSchema) : lookKeptSchema.optional(),
    pageVideos: reading ? descriptive(pageVideosKeptSchema) : pageVideosKeptSchema.optional(),
    media: reading ? descriptive(mediaKeptSchema) : mediaKeptSchema.optional(),
  };

  /** The program that wrote a pack: an app or a command-line tool, and its version. */
  const writtenBySchema = record({
    name: nonEmpty.max(100),
    version: nonEmpty.max(50),
  });

  /** Where an imported pack's content came from. Absent for packs built by hand or by a tool. */
  const packSourceSchema = record({
    importer: record({ id: nonEmpty.max(64), title: nonEmpty.max(200) }),
    /** One entry per imported page, in the order the maps appear. */
    pages: z.array(
      record({
        url: z.url(),
        /** The map the page became. */
        mapId: idOf('map').optional(),
        importedAt: isoTime,
      }),
    ),
    /**
     * The name of the site the pages were read from, as the importer shows
     * it to the person (such as the name a site rules file gives), so that
     * an app can name the site without guessing from the importer or the
     * addresses. Informational: nothing depends on it. Added without a
     * schema version change; apps before it drop it when reading.
     */
    site: descriptive(z.string().trim().min(1).max(MAX_SITE_NAME_LENGTH)),
  });

  /** The map images of one layer that are in the pack folder, as last recorded. */
  const layerImagesSchema = record({
    /** Complete pyramid levels. */
    levels: z.array(nonNegativeInt.max(24)),
    /** Every level from `minZoom` to `maxZoom` is complete. */
    complete: z.boolean(),
    /** Image files and their bytes, when last counted. */
    files: nonNegativeInt.optional(),
    bytes: nonNegativeInt.optional(),
    updatedAt: isoTime,
  });

  /** A summary of what the pack holds, for people and tools that read the manifest alone. */
  const packContentsSchema = record({
    counts: record({
      maps: nonNegativeInt,
      layers: nonNegativeInt,
      locations: nonNegativeInt,
      categories: nonNegativeInt,
      regions: nonNegativeInt,
      guides: nonNegativeInt,
    }),
    maps: z.array(
      record({
        id: idOf('map'),
        name: nonEmpty,
        width: z.int().positive(),
        height: z.int().positive(),
        locations: nonNegativeInt,
        layers: z.array(
          record({
            id: idOf('layer'),
            name: nonEmpty,
            minZoom: nonNegativeInt,
            maxZoom: nonNegativeInt.max(24),
            /** How the tiles are stored: one archive, or a `{z}/{x}/{y}` folder. */
            tiles: z.enum(['pmtiles', 'xyz']),
            /** The folder's images can be downloaded from a remote source. */
            downloadable: z.boolean(),
            images: layerImagesSchema.optional(),
          }),
        ),
      }),
    ),
  });

  /** A version 1 manifest: identity, versions and attribution only. */
  const manifestV1Schema = record({
    schemaVersion: z.literal(1),
    ...manifestBase,
  });

  /**
   * A version 2 manifest: the same fields plus an optional description of the
   * pack, so a pack folder says what it is without the app (see the root
   * README, "Data packs").
   */
  const manifestV2Schema = record({
    schemaVersion: z.literal(2),
    ...manifestBase,
    /** When the pack was first written, and when its content last changed. */
    created: descriptive(isoTime),
    updated: descriptive(isoTime),
    writtenBy: descriptive(writtenBySchema),
    source: descriptive(packSourceSchema),
    contents: descriptive(packContentsSchema),
    /**
     * The game was made in the app (New game): its maps are pictures the
     * person chose, and its locations, types and areas are their own, kept
     * beside it (see `ownLocations.ts`). Absent for packs made any other way.
     */
    madeInApp: descriptive(z.literal(true)),
    /**
     * A page of the game was read under a licence the person filled in, or
     * with none recorded (a guide source's `licenseBasis` of `permission`
     * or `none`): the game is kept for their own use. Worked out from the
     * guides whenever the manifest is described (`describePack`), so it
     * goes where the pack goes. Absent for any other pack. Added without a
     * schema version change; apps before it drop it when reading.
     */
    personalUse: descriptive(z.literal(true)),
    /**
     * The system the game is for, such as the name of a console, as the
     * site it was read from names it. Informational: nothing depends on it.
     * Added without a schema version change; apps before it drop it when
     * reading.
     */
    system: descriptive(z.string().trim().min(1).max(80)),
  });

  const manifestSchema = z.discriminatedUnion('schemaVersion', [
    manifestV1Schema,
    manifestV2Schema,
  ]);

  // ---------------------------------------------------------------------------
  // Maps and layers

  /**
   * Affine transform from map image pixels to in-game world coordinates, in the
   * canvas/SVG matrix order: `worldX = a*x + c*y + e`, `worldY = b*x + d*y + f`.
   */
  const worldTransformSchema = record({
    a: z.number(),
    b: z.number(),
    c: z.number(),
    d: z.number(),
    e: z.number(),
    f: z.number(),
  });

  const mapSchema = record({
    id: idOf('map'),
    name: nonEmpty,
    /** Full-resolution map image width in pixels. */
    width: z.int().positive(),
    /** Full-resolution map image height in pixels. */
    height: z.int().positive(),
    /** Optional mapping to in-game coordinates; absent means none is known. */
    worldTransform: worldTransformSchema.optional(),
    /**
     * The map's 3D model (see `scene.ts`). Needs a `worldTransform`. Added
     * in pack file version 11; apps before it drop it when reading and
     * show the map in 2D.
     */
    scene: lenient(sceneSchemas(mode).sceneSchema),
  });

  /**
   * A remote tile server that an `xyz` layer's tiles can be copied from for
   * offline use. The desktop app offers this as "Download map images"; the
   * tiles are saved unchanged at the layer's own `url`.
   */
  const remoteTileSourceSchema = record({
    /**
     * `https` URL template of the remote tiles, with `{z}`, `{x}` (column) and
     * `{y}` (row) in whatever order the source uses: `{z}/{y}/{x}` for one that
     * names the row first. A source that counts its rows from the bottom of
     * the zoom's whole grid of 2^z rows (often called TMS) has `{-y}` in place
     * of `{y}`: the row 2^z - 1 - y. The layer's own tiles, and everything
     * else in a pack, count rows from the top. Plain `http` is accepted only
     * for this computer (`127.0.0.1` or `localhost`), for tests and local
     * mirrors.
     */
    urlTemplate: z
      .string()
      .trim()
      .refine(isAllowedRemoteUrl, 'must be an https URL')
      .refine(hasRemoteTileTemplate, 'must contain {z}, {x} and one of {y} and {-y}'),
    /**
     * The pyramid levels that are remote tiles under other numbers: the layer's
     * tile (z, x, y) is the remote tile (sourceZ, x + offsetX, y + offsetY).
     * Listed lowest first, consecutive, ending at the layer's `maxZoom`. Levels
     * of the layer below the first one listed are made by shrinking it.
     */
    levels: z
      .array(
        record({
          z: nonNegativeInt.max(24),
          sourceZ: nonNegativeInt.max(30),
          offsetX: nonNegativeInt,
          offsetY: nonNegativeInt,
        }),
      )
      .min(1)
      .refine(
        (levels) => levels.every((level, i) => i === 0 || level.z === levels[i - 1]!.z + 1),
        'levels must be consecutive, lowest first',
      ),
  });

  /** Where a layer's tile pyramid lives, relative to the pack root. */
  const tileSourceSchema = z.discriminatedUnion('type', [
    record({
      /** A single PMTiles v3 archive, read with HTTP range requests. */
      type: z.literal('pmtiles'),
      url: nonEmpty,
    }),
    record({
      /**
       * A folder of tiles addressed by a URL template with `{z}`, `{x}`
       * (column) and `{y}` (row), usually `{z}/{x}/{y}`; the order is free.
       */
      type: z.literal('xyz'),
      url: nonEmpty.refine(hasTileTemplate, 'must contain {z}, {x} and {y}'),
      /** Where the tiles can be downloaded from when they are not in the pack yet. */
      remote: remoteTileSourceSchema.optional(),
    }),
  ]);

  const layerSchema = record({
    id: idOf('layer'),
    mapId: idOf('map'),
    name: nonEmpty,
    tiles: tileSourceSchema,
    /** Lowest pyramid level present. */
    minZoom: nonNegativeInt,
    /**
     * Highest pyramid level present. At this level one tile pixel equals one
     * pixel of the full-resolution map image.
     */
    maxZoom: nonNegativeInt.max(24),
    /** Tile edge length in pixels; a power of two. */
    tileSize: z
      .int()
      .min(64)
      .max(1024)
      .refine((n) => (n & (n - 1)) === 0, 'must be a power of two'),
    /**
     * `[min, max]`: the heights of the world this layer shows, which makes
     * it a floor of its map (see `scene.ts`). Floors are shown as a stack,
     * lowest first, in 2D and in 3D. Added in pack file version 11; apps
     * before it drop it when reading.
     */
    heights: lenient(heightRangeSchema),
  })
    .refine((layer) => layer.minZoom <= layer.maxZoom, {
      message: 'minZoom must not exceed maxZoom',
      path: ['minZoom'],
    })
    .refine(
      (layer) => {
        if (layer.tiles.type !== 'xyz' || !layer.tiles.remote) return true;
        const { levels } = layer.tiles.remote;
        return levels[0]!.z >= layer.minZoom && levels[levels.length - 1]!.z === layer.maxZoom;
      },
      {
        message: 'remote levels must start at or above minZoom and end at maxZoom',
        path: ['tiles', 'remote', 'levels'],
      },
    );

  /**
   * A named area of a map. Locations name the region they are in, and the app
   * counts progress per region (a region includes its sub-regions).
   *
   * Both geometry fields are optional and independent. A region can have an
   * outline, a centre, both or neither: one without either still groups its
   * locations for progress, but the app cannot show where it is.
   */
  const regionSchema = record({
    id: packId('region'),
    mapId: idOf('map'),
    /** Enclosing region, or null for a top-level region. */
    parentId: idOf('region').nullable(),
    name: nonEmpty,
    /** Outline in map image pixels; implicitly closed. Absent when the region has none. */
    polygon: z.array(pointSchema).min(3).optional(),
    /**
     * The point the map goes to for this region, in map image pixels. When
     * absent, the app goes to the middle of the outline, if there is one.
     */
    center: pointSchema.optional(),
  });

  // ---------------------------------------------------------------------------
  // Categories

  const categoryGroupSchema = record({
    id: packId('catgroup'),
    name: nonEmpty,
    /** Sort order within the pack, ascending. */
    order: z.int(),
  });

  const categorySchema = record({
    id: packId('cat'),
    groupId: idOf('catgroup'),
    name: nonEmpty,
    /** Icon name from the app's icon set. */
    icon: nonEmpty,
    color: hexColor,
    /** Whether locations in this category can be checked off. */
    trackable: z.boolean(),
    /** Whether the category is shown before the user changes any filter. */
    defaultVisible: z.boolean(),
    /**
     * The type's own picture, as the map it was read from draws it: the id
     * of a picture in `pictures.json`, drawn in place of `icon` where the
     * person chose to use the map's icons. `icon` is still given, and is
     * drawn wherever the picture is not (an older app, a picture not
     * downloaded, the person's choice). Such a picture is kept for the
     * person's own use (`shareable: false`). Added without a schema version
     * change; apps before it drop it when reading. When reading, one that
     * names no picture of the pack is left out.
     */
    picture: reading ? idOf('picture').optional().catch(undefined) : idOf('picture').optional(),
  });

  // ---------------------------------------------------------------------------
  // Locations and content

  /**
   * A photo of a location or a list entry: the id of a picture in
   * `pictures.json` (or, in a person's own files, one of their own
   * pictures), and whether it gives something away, which keeps it blurred
   * until the reader asks for it.
   */
  const photoSchema = record({
    picture: idOf('picture'),
    spoiler: z.boolean().optional(),
  });

  /**
   * The photos of a location or an entry, first shown first. Added without
   * a schema version change; Atlas 0.4.4 and earlier refuse a pack whose
   * locations or entries have them. When reading, photos that cannot be
   * read are left out rather than the pack.
   */
  const photosSchema = reading
    ? (z
        .array(z.unknown())
        .transform((list) =>
          list.flatMap((value) => {
            const photo = photoSchema.safeParse(value);
            return photo.success ? [photo.data] : [];
          }),
        )
        .optional()
        .catch(undefined) as unknown as z.ZodOptional<z.ZodArray<typeof photoSchema>>)
    : z.array(photoSchema).max(MAX_PHOTOS).optional();

  const locationSchema = record({
    id: packId('loc'),
    mapId: idOf('map'),
    layerId: idOf('layer'),
    /** Map image pixel, origin top-left. */
    x: z.number(),
    y: z.number(),
    categoryId: idOf('cat'),
    regionId: idOf('region').nullable(),
    name: nonEmpty,
    entityIds: z.array(idOf('entity')),
    guideId: idOf('guide').nullable(),
    /** Pack version in which the location first appeared. */
    since: semver,
    /** Game save-file flag that marks this location as done, when known. */
    flagId: nonEmpty.optional(),
    /** Photos of the location, shown on its card. */
    photos: photosSchema,
    /**
     * Its height in the game's world, in the units of its map's
     * `worldTransform` (see `scene.ts`); with `x` and `y` it places the
     * location in 3D. Absent: it sits on the model's surface below it.
     * Added in pack file version 11; apps before it drop it when reading.
     */
    height: lenient(z.number()),
  });

  /** Something in the game world that locations or checklist items refer to: an item, a character, an enemy. */
  const entitySchema = record({
    id: idOf('entity'),
    name: nonEmpty,
    /** Free-form kind such as "item", "npc" or "enemy". */
    kind: nonEmpty,
    description: z.string().optional(),
  });

  /**
   * A titled list of items. `kind` and `type` are optional and were added
   * without a schema version change: Atlas 0.3.3 and earlier refuse a pack
   * whose checklists have `kind`, and 0.4.4 and earlier one whose checklists
   * have `type`. Later apps read packs tolerantly (see {@link SchemaMode}).
   */
  const checklistSchema = record({
    id: packId('checklist'),
    name: nonEmpty,
    description: z.string().optional(),
    order: z.int(),
    /**
     * `checklist` (the default when absent): things to do or collect.
     * `guide`: a route or guide that is a list of places. Apps that do not
     * know `type` list the two under separate headings; both work the same
     * way. Kept for them; `type`, when present, decides.
     */
    kind: optionalEnum(checklistKindSchema),
    /**
     * What the list is, and so how it is shown (see {@link checklistTypeSchema}).
     * When absent, the app works it out: a list of `kind: 'guide'` is a
     * route, a list with no places is plain, and any other is a collection.
     */
    type: optionalEnum(checklistTypeSchema),
  });

  /**
   * One entry of a checklist. An item that names locations is done when every
   * one of them that can be marked found is found; an item without such
   * locations (a step, a quest stage) has a done mark of its own.
   *
   * `section` and `note` are optional and were added without a schema version
   * change; Atlas 0.3.3 and earlier refuse a pack whose items have them.
   */
  const checklistItemSchema = record({
    id: packId('checkitem'),
    checklistId: idOf('checklist'),
    name: nonEmpty,
    order: z.int(),
    locationIds: z.array(idOf('loc')),
    entityIds: z.array(idOf('entity')),
    /**
     * The heading the item is listed under. Items in `order` that share a
     * section are shown together under one heading.
     */
    section: nonEmpty.max(200).optional(),
    /** A short note in Markdown, shown under the item's name. */
    note: z.string().optional(),
    /**
     * A step that may be left out: "Next up" passes over it without
     * waiting for it, and it does not count against the list being done.
     * Added without a schema version change; Atlas 0.4.4 and earlier
     * refuse a pack whose items have it.
     */
    optional: z.boolean().optional(),
    /** Photos of the entry, shown under it; the Photo guide puts them first. */
    photos: photosSchema,
  });

  // ---------------------------------------------------------------------------
  // Guides read as pages: where a guide was read, the contents, pictures

  /** A licence by name, with the address of its text. */
  const licenseSchema = record({
    name: nonEmpty.max(200),
    url: webUrl.optional(),
  });

  /**
   * Where a guide's text was read: a page of a wiki or another site whose
   * licence allows it. Shown as the credit under the page.
   */
  const guideSourceSchema = record({
    /** The original page. */
    url: webUrl,
    /** The site's own name, such as "Example Wiki". */
    site: nonEmpty.max(200),
    license: licenseSchema,
    /** The credit line the site asks for, such as "By the Example Wiki's contributors". */
    credit: nonEmpty.max(500).optional(),
    /** When the page was read: a date (`2026-11-13`) or a time. */
    readAt: z.union([z.iso.date(), isoTime]),
    /** The text was changed from the original (for example converted to Markdown). */
    adapted: z.boolean().optional(),
    /**
     * The page stated no licence, and the person who read it confirmed
     * `license` as the licence of its site. Shown with the credit.
     */
    licenseConfirmed: z.boolean().optional(),
    /**
     * Where `license` comes from (see {@link licenseBasisSchema}). Absent:
     * `confirmed` with `licenseConfirmed`, else `stated`. Added without a
     * schema version change; apps before it drop it when reading and show
     * `license` as any licence, which is why `license.name` is always
     * filled: the words the person filled in, or {@link NO_LICENCE_RECORDED}.
     */
    licenseBasis: optionalEnum(licenseBasisSchema),
    /** With `permission`, optional: who gave it, as the person wrote it. */
    licenseGivenBy: nonEmpty.max(200).optional(),
    /** With `permission`, optional: when it was given (`2026-11-16`). */
    licenseGivenOn: z.iso.date().optional(),
    /** With `permission`, optional: the person's own note on it. */
    licenseNote: nonEmpty.max(1000).optional(),
  });

  /**
   * A section of the pack's contents: guides and further sections, in the
   * order the source lists them. A section that no other section lists is
   * at the top of the contents, in file order. A section is listed by one
   * section at most; a guide may be listed by several.
   *
   * A section marked `unheaded` is no heading of its own: the contents
   * shows what it holds in its place, in its order, beside its neighbours.
   * So the top of the contents (or a section) holds pages and sections in
   * one order, as a guide's own table of contents has them: pages that
   * stand alone at the top are kept in an unheaded section between the
   * sections they stand between. Its title is what an app before it shows
   * (it shows the section as any other). Never with `placeByLinks`.
   */
  const sectionSchema = record({
    id: idOf('section'),
    title: nonEmpty.max(200),
    /** The ids of the guides and sections in it, in order. */
    items: z.array(z.union([idOf('guide'), idOf('section')])),
    /**
     * The pages in it are pages the source's menu does not name: the
     * pages outside the menu. The app never shows the section in the menu
     * (the bar beside a page); it lists its pages under "All pages", every
     * page of the source from A to Z, and the person may move any of them
     * into the menu by hand (see `contents.ts` in the core package). The
     * app files none of them under another page by itself. Added without a
     * schema version change; apps before it drop it when reading and show
     * the section as it is.
     */
    placeByLinks: reading ? z.boolean().optional().catch(undefined) : z.literal(true).optional(),
    /**
     * What it holds stands in its place (see above). Added without a
     * schema version change; apps before it drop it when reading and show
     * the section with its title. An importer writes it only when the app
     * says it keeps it (`keepsUnheadedSections` of the import context).
     */
    unheaded: reading ? z.boolean().optional().catch(undefined) : z.literal(true).optional(),
  });

  /** A smaller copy of a picture for page text (see the picture's `pageCopy`). */
  /**
   * The part of a downloaded file that is the picture, for a picture that is
   * one of many on one sheet (a site's sheet of type icons): the rectangle
   * in the file's pixels, from its top left. An app that downloads the
   * file keeps only that part.
   */
  const pictureCutSchema = record({
    x: z.int().min(0).max(MAX_CUT_SIDE),
    y: z.int().min(0).max(MAX_CUT_SIDE),
    width: z.int().positive().max(MAX_CUT_SIDE),
    height: z.int().positive().max(MAX_CUT_SIDE),
  });

  const pageCopySchema = record({
    file: picturePath,
    width: z.int().positive().max(10_000),
    height: z.int().positive().max(10_000).optional(),
  });

  /**
   * A picture in the pack's `pictures/` folder. Guide Markdown shows one by
   * its id (`![what it shows](demo:picture:gate)`), and locations and list
   * entries name theirs as photos (`photos`); nothing else is ever loaded
   * as a picture, and only from the pack's own folder (or a person's own
   * pictures), never from a web address.
   */
  const pictureSchema = record({
    id: packId('picture'),
    /** `pictures/<name>.<png|jpg|jpeg|webp|gif>`, relative to the pack root. */
    file: picturePath,
    caption: z.string().trim().max(500).optional(),
    /** Who made the picture. */
    credit: nonEmpty.max(500).optional(),
    license: licenseSchema.optional(),
    /** Where the picture was taken from. */
    source: webUrl.optional(),
    /**
     * Where the picture's file can be downloaded from when it is not in the
     * pack's folder yet: `https`, or plain `http` to this computer only.
     * Only an app built with downloads fetches it: when the person asks
     * ("Download location photos"), or with the page it is on for an
     * importer whose pages come with their pictures. Any other app shows
     * what the picture is in words in its place. A downloaded picture is shrunk and stored in the format its
     * `file` names. When reading, an address that cannot be used is left out.
     */
    remote: reading ? remotePictureUrl.optional().catch(undefined) : remotePictureUrl.optional(),
    /**
     * Where the picture's page showed it from, when `remote` is a larger
     * file of the same picture (its full file): asked for once in its
     * place, by the same download, when the full file is refused, not
     * there or cannot be kept. Never asked for when the full file was kept.
     * Added without a schema version change; apps before it drop it when
     * reading, and fetch `remote` as any picture's.
     */
    shownAt: reading ? remotePictureUrl.optional().catch(undefined) : remotePictureUrl.optional(),
    /**
     * A smaller copy of the picture for the text of a page, where the file
     * may be much larger than a page shows it: its own file in the
     * `pictures/` folder, and the largest size a page shows the picture at
     * (`width`, and `height` when known, in CSS pixels). An app that
     * downloads the picture makes this copy itself from the file it
     * downloaded (at most twice that size, so it stays sharp on a fine
     * screen; never a request of its own). Pages show the copy when it is
     * there, else `file`; the larger view of a picture always shows
     * `file`. It is never in a map pack file. Added without a schema
     * version change; apps before it drop it when reading and show `file`.
     */
    pageCopy: reading ? descriptive(pageCopySchema) : pageCopySchema.optional(),
    /**
     * For a picture that is a part of the file at `remote` (a type's icon on
     * a sheet of icons): the part to keep when it is downloaded. Added
     * without a schema version change; apps before it drop it when reading
     * and keep the whole file, which only a type's picture names, and
     * those apps do not draw.
     */
    cut: reading ? pictureCutSchema.optional().catch(undefined) : pictureCutSchema.optional(),
    /**
     * Whether the picture may be passed on: `false` for one kept for the
     * person's own use, which a map pack file leaves out.
     */
    shareable: z.boolean(),
    width: z.int().positive().optional(),
    height: z.int().positive().optional(),
  });

  // ---------------------------------------------------------------------------
  // Videos: the pages of a video guide, and clips shown in any page

  /** A chapter of a video, as its site lists it: its title and where it starts and ends, in seconds. */
  const chapterSchema = record({
    title: nonEmpty.max(300),
    start: z.number().min(0).max(MAX_VIDEO_SECONDS),
    end: z.number().min(0).max(MAX_VIDEO_SECONDS).optional(),
  });

  /**
   * A subtitle file of a video, and its language (`en`, `pt-BR`); with
   * `automatic`, captions its site made itself rather than its maker.
   */
  const subtitleSchema = record({
    file: z.string().regex(SUBTITLE_PATH_PATTERN, 'must be videos/<name>.vtt'),
    language: z
      .string()
      .regex(
        /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8}){0,3}$/u,
        'must be a language such as en or pt-BR',
      ),
    label: nonEmpty.max(100).optional(),
    automatic: lenient(z.boolean()),
  });

  /**
   * Where a video was read: its page on the site, the site's name, who
   * made it (the uploader, shown as the credit), the licence its site's
   * rules file states (none when it states none), and when it was read.
   */
  const videoSourceSchema = record({
    /** The video's own page, which "Open on the web" opens. */
    url: webUrl,
    /** The site's name, as its rules file gives it. */
    site: nonEmpty.max(200),
    /** Who made it, as the site names them: the credit under it. */
    credit: nonEmpty.max(500).optional(),
    /** The page of who made it on the site. */
    creditUrl: webUrl.optional(),
    /** The licence the site's rules file states; none when it states none. */
    license: licenseSchema.optional(),
    /** The day the site says it was published. */
    publishedOn: z.iso.date().optional(),
    /** When it was read: a date (`2026-11-30`) or a time. */
    readAt: z.union([z.iso.date(), isoTime]),
  });

  /**
   * A video of the pack (`videos.json`): a page of a video guide shows one
   * (the guide's `video`), and any page can show one where its Markdown
   * names it as a picture (`![the boss fight](demo:video:boss)`). Its file
   * is in the pack's `videos/` folder when it was kept; one whose file was
   * not kept (`notKept` says why) keeps its entry and shows as a tile that
   * opens its page on the web. Added without a schema version change; apps
   * before it never read `videos.json` and show a video guide's pages as
   * their text (the video's description).
   */
  const videoSchema = record({
    id: packId('video'),
    title: nonEmpty.max(500),
    /** `videos/<name>.mp4`, relative to the pack root; absent when the file was not kept. */
    file: z.string().regex(VIDEO_PATH_PATTERN, 'must be videos/<name>.mp4').optional(),
    /** The file's size in bytes, when it is kept. */
    bytes: nonNegativeInt.optional(),
    /** How long it is, in seconds. */
    duration: z.number().positive().max(MAX_VIDEO_SECONDS).optional(),
    width: z.int().positive().max(16_384).optional(),
    height: z.int().positive().max(16_384).optional(),
    /** The picture shown before it plays: a picture of `pictures.json`. */
    poster: idOf('picture').optional(),
    /** Its chapters, in order, as its site lists them. */
    chapters: reading
      ? descriptive(z.array(chapterSchema).max(MAX_CHAPTERS))
      : z.array(chapterSchema).max(MAX_CHAPTERS).optional(),
    /** Its subtitles, when the site's rules file asks for them. */
    subtitles: reading
      ? descriptive(z.array(subtitleSchema).max(MAX_SUBTITLES))
      : z.array(subtitleSchema).max(MAX_SUBTITLES).optional(),
    source: videoSourceSchema,
    /** Why its file is not here, when it is not (see {@link VIDEO_NOT_KEPT}). */
    notKept: optionalEnum(z.enum(VIDEO_NOT_KEPT)),
    /** What the site or the app said, in a sentence, when its file is not here. */
    notKeptReason: z.string().trim().max(500).optional(),
    /**
     * For a video a page of the pack showed from a video site, downloaded
     * after the page was read: the addresses the pages' text links to it
     * by, as written there. A page shows the video in place of such a
     * link, where the link stands on a line of its own, while its file is
     * here; else the link stays. Added without a schema version change;
     * apps before it leave it out and show the link.
     */
    pageLinks: lenient(z.array(webUrl).min(1).max(MAX_PAGE_LINKS_OF_VIDEO)),
  });

  /**
   * A guide in Markdown. A guide that belongs to exactly one location is that
   * location's note; any other guide (a walkthrough page, a chapter) is listed
   * on its own.
   *
   * `order` is optional and was added without a schema version change; Atlas
   * 0.3.3 and earlier refuse a pack whose guides have it. So is `source`;
   * Atlas 0.4.4 and earlier refuse a pack whose guides have it. So is
   * `filedUnder`; Atlas 0.5.0 and later read a pack tolerantly and open
   * one whose guides have it, without it (an importer writes it only when
   * the app says it keeps it, `keepsFiledUnder` of the import context).
   */
  const filedUnderSchema = z.array(idOf('guide')).max(MAX_FILED_UNDER);

  const guideEntrySchema = record({
    id: packId('guide'),
    title: nonEmpty,
    /** Markdown text. */
    body: z.string(),
    locationIds: z.array(idOf('loc')),
    /** Place in the list of guides, ascending; guides without one follow, by title. */
    order: z.int().optional(),
    /** Where the text was read, for a guide taken from a site under an open licence. */
    source: guideSourceSchema.optional(),
    /**
     * The guides the source itself files this guide under, as it says so
     * (a wiki's categories that are pages of the wiki, the title of a
     * navigation box at the foot of the page), the most fitting first. A
     * guide the pack does not have (not read yet) is no error: it is left
     * out. It is read only for the line above a page outside the menu,
     * which names the pages the source files it under (see `outsideTrail`
     * in `contents.ts` in the core package); the menu never shows a page
     * under another by it. Optional; read leniently: one that cannot be
     * read is left out.
     */
    filedUnder: reading ? descriptive(filedUnderSchema) : filedUnderSchema.optional(),
    /**
     * The page is a video of a video guide (a video of `videos.json`): it
     * shows the video, with its chapters beside it, and its body is the
     * video's description, as its site gave it. Added without a schema
     * version change; apps before it drop it when reading and show the
     * description. Read leniently: one that cannot be read is left out.
     */
    video: reading ? descriptive(idOf('video')) : idOf('video').optional(),
    /**
     * The page is kept only in the game's offline copy of its site (see
     * `import/offline/`): a page of a site whose rules file keeps every
     * page (`offline.everyPage`) that has no text where the file says,
     * such as a planner or a database a script draws. Only `true`. Its
     * `source.url` is the address the copy holds it at, its title the
     * page's own, and its body a line that says so (what an app that does
     * not know the field shows). Atlas lists it marked "Offline site only"
     * and opens it in the Offline site where the system shows one. Added
     * without a schema version change; apps before it drop it when reading
     * and show the body. Read leniently: one that cannot be read is left
     * out.
     */
    offlineOnly: reading ? descriptive(z.literal(true)) : z.literal(true).optional(),
  });

  /** A directed relation between two pieces of content, e.g. a portal between two locations. */
  const linkSchema = record({
    id: idOf('link'),
    fromId: anyId,
    toId: anyId,
    /** Free-form relation kind such as "portal" or "requires". */
    kind: nonEmpty,
    label: z.string().optional(),
  });

  /** A named set of visible categories. */
  const presetSchema = record({
    id: idOf('preset'),
    name: nonEmpty,
    categoryIds: z.array(idOf('cat')),
  });

  return {
    attributionSchema,
    idMigrationsSchema,
    idSectionsSchema,
    homePageSchema,
    pageWidthSchema,
    siteWidthSchema,
    pageLayoutSchema,
    writtenBySchema,
    packSourceSchema,
    layerImagesSchema,
    packContentsSchema,
    manifestV1Schema,
    manifestV2Schema,
    manifestSchema,
    worldTransformSchema,
    mapSchema,
    remoteTileSourceSchema,
    tileSourceSchema,
    layerSchema,
    regionSchema,
    categoryGroupSchema,
    categorySchema,
    photoSchema,
    locationSchema,
    entitySchema,
    checklistSchema,
    checklistItemSchema,
    guideEntrySchema,
    linkSchema,
    presetSchema,
    licenseSchema,
    guideSourceSchema,
    sectionSchema,
    pictureSchema,
    chapterSchema,
    subtitleSchema,
    videoSourceSchema,
    videoSchema,
  };
}

/** The schemas packs are written with: strict (see {@link SchemaMode}). */
export const {
  attributionSchema,
  idMigrationsSchema,
  idSectionsSchema,
  homePageSchema,
  pageWidthSchema,
  siteWidthSchema,
  pageLayoutSchema,
  writtenBySchema,
  packSourceSchema,
  layerImagesSchema,
  packContentsSchema,
  manifestV1Schema,
  manifestV2Schema,
  manifestSchema,
  worldTransformSchema,
  mapSchema,
  remoteTileSourceSchema,
  tileSourceSchema,
  layerSchema,
  regionSchema,
  categoryGroupSchema,
  categorySchema,
  photoSchema,
  locationSchema,
  entitySchema,
  checklistSchema,
  checklistItemSchema,
  guideEntrySchema,
  linkSchema,
  presetSchema,
  licenseSchema,
  guideSourceSchema,
  sectionSchema,
  pictureSchema,
  chapterSchema,
  subtitleSchema,
  videoSourceSchema,
  videoSchema,
} = packSchemas('write');

/**
 * The same schemas for reading a pack: unknown keys and unknown values of
 * optional enum fields are skipped (see {@link SchemaMode}). Their output
 * types are those of the written schemas.
 */
export const packReadSchemas = packSchemas('read');

/**
 * The strict list and entry schemas for a person's own lists, which are
 * kept apart from packs and use the ids packs may not (see `ownLists.ts`).
 */
export const ownEntryWriteSchemas = (({ checklistSchema, checklistItemSchema, pictureSchema }) => ({
  checklistSchema,
  checklistItemSchema,
  pictureSchema,
}))(packSchemas('write', { ownIds: true }));

/**
 * The strict type, type group and area schemas for a person's own
 * locations, types and areas, kept apart from packs with the ids packs may
 * not use (see `ownLocations.ts`).
 */
export const ownRecordWriteSchemas = (({
  categorySchema,
  categoryGroupSchema,
  regionSchema,
  photoSchema,
  pictureSchema,
}) => ({
  categorySchema,
  categoryGroupSchema,
  regionSchema,
  photoSchema,
  pictureSchema,
}))(packSchemas('write', { ownIds: true }));

export type Attribution = z.infer<typeof attributionSchema>;
export type PackManifest = z.infer<typeof manifestSchema>;
export type PackManifestV2 = z.infer<typeof manifestV2Schema>;
export type PackContents = z.infer<typeof packContentsSchema>;
export type PackSource = z.infer<typeof packSourceSchema>;
export type LayerImages = z.infer<typeof layerImagesSchema>;
export type WrittenBy = z.infer<typeof writtenBySchema>;
export type WorldTransform = z.infer<typeof worldTransformSchema>;
export type MapDef = z.infer<typeof mapSchema>;
export type TileSource = z.infer<typeof tileSourceSchema>;
export type RemoteTileSource = z.infer<typeof remoteTileSourceSchema>;
export type Layer = z.infer<typeof layerSchema>;
export type Region = z.infer<typeof regionSchema>;
export type CategoryGroup = z.infer<typeof categoryGroupSchema>;
export type Category = z.infer<typeof categorySchema>;
export type Location = z.infer<typeof locationSchema>;
export type Entity = z.infer<typeof entitySchema>;
export type Checklist = z.infer<typeof checklistSchema>;
export type ChecklistKind = z.infer<typeof checklistKindSchema>;
export type ChecklistType = z.infer<typeof checklistTypeSchema>;
export type ChecklistItem = z.infer<typeof checklistItemSchema>;
export type GuideEntry = z.infer<typeof guideEntrySchema>;
export type Link = z.infer<typeof linkSchema>;
export type Preset = z.infer<typeof presetSchema>;
export type Point = z.infer<typeof pointSchema>;
export type License = z.infer<typeof licenseSchema>;
export type GuideSource = z.infer<typeof guideSourceSchema>;
export type LicenseBasis = z.infer<typeof licenseBasisSchema>;
export type Section = z.infer<typeof sectionSchema>;
export type Picture = z.infer<typeof pictureSchema>;
export type Photo = z.infer<typeof photoSchema>;
export type Video = z.infer<typeof videoSchema>;
export type VideoChapter = z.infer<typeof chapterSchema>;
export type VideoSubtitle = z.infer<typeof subtitleSchema>;
export type VideoSource = z.infer<typeof videoSourceSchema>;
export type VideoNotKept = (typeof VIDEO_NOT_KEPT)[number];
