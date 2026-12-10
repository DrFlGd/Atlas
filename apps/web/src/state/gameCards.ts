import { coverPlan, type CoverPlan, type PackEntry } from '@atlas/core';
import { create } from 'zustand';
import { useAtlas, type LoadedGame } from './store';

/**
 * What a game's cover says and shows, read from the game's own files on
 * this device: how many maps it has, whether it has pages to read (a wiki,
 * or a guide read in order), and a picture made of its own data: a piece
 * of its first map, else the first picture of its pages. No art is
 * fetched from anywhere: a game with neither shows a drawn cover with its
 * first letter (see `GameCover.tsx`).
 *
 * Only small files are read (the manifest, the lists of maps and layers,
 * a few tiles of the first map; for a game without a map, its list of
 * pictures), once for each game while the app is open.
 */

export interface GameCard {
  id: string;
  title: string;
  maps: { id: string; name: string }[];
  /** How many pages it has, where its manifest says; null when it does not say. */
  pages: number | null;
  /** Its pages are a guide, read in order; else a wiki. */
  inOrder: boolean;
  /** It is a video guide: its pages are videos (its pack was made by the reader of videos). */
  video?: boolean;
  /** The address of its cover's picture; null when it has none of its own. */
  cover: string | null;
}

export const useGameCards = create<{
  byId: Readonly<Record<string, GameCard>>;
  /** A small picture of each map of the game shown, by `mapThumbKey`; null where none can be drawn. */
  mapThumbs: Readonly<Record<string, string | null>>;
}>()(() => ({
  byId: {},
  mapThumbs: {},
}));

/** The key of a map's small picture. */
export const mapThumbKey = (gameId: string, mapId: string) => `${gameId}\n${mapId}`;

const known = new Map<string, Promise<GameCard>>();

/** The importer a video guide's pack is saved under (see `videoImport.ts`). */
const VIDEO_IMPORTER_ID = 'atlas-videos';

/** The id of the importer a manifest says made its pack, where it says. */
function importerId(manifest: Record<string, unknown>): unknown {
  const source = isRecord(manifest.source) ? manifest.source : null;
  return source && isRecord(source.importer) ? source.importer.id : undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

async function json(entry: PackEntry, name: string): Promise<unknown> {
  try {
    const response = await fetch(new URL(name, entry.url));
    return response.ok ? ((await response.json()) as unknown) : null;
  } catch {
    return null;
  }
}

const resolve = (entry: PackEntry, relative: string) => new URL(relative, entry.url).href;

/** Draws the tiles of a cover into one picture; null where nothing can be drawn (no tile is there). */
async function drawCover(
  plan: CoverPlan,
  source: { type: 'pmtiles' | 'xyz'; url: string },
): Promise<string | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null;
  // The map code is loaded when a picture is first drawn, not with this file.
  const { readTile } = await import('@atlas/core/mapview');
  // The first tile alone first: a map whose images are not here is asked for one tile, not for all.
  const [lead, ...others] = plan.tiles;
  if (!lead) return null;
  const first = await readTile(source, lead.z, lead.x, lead.y);
  if (first === null) return null;
  const blobs = [
    first,
    ...(await Promise.all(others.map((tile) => readTile(source, tile.z, tile.x, tile.y)))),
  ];
  const canvas = document.createElement('canvas');
  canvas.width = plan.width;
  canvas.height = plan.height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  let drawn = 0;
  await Promise.all(
    plan.tiles.map(async (tile, n) => {
      const blob = blobs[n];
      if (!blob) return;
      try {
        const image = await createImageBitmap(blob);
        context.drawImage(image, tile.left, tile.top);
        image.close();
        drawn += 1;
      } catch {
        // A tile that is no picture: the cover goes without it.
      }
    }),
  );
  if (drawn === 0) return null;
  const blob = await new Promise<Blob | null>((done) => {
    canvas.toBlob(done, 'image/webp', 0.85);
  });
  return blob ? URL.createObjectURL(blob) : null;
}

/** The cover of a game with a map: a piece of its first map, from its first layer's tiles. */
async function mapCover(entry: PackEntry, maps: readonly unknown[]): Promise<string | null> {
  const first = maps.find(isRecord);
  const layers = await json(entry, 'layers.json');
  if (!first || !Array.isArray(layers)) return null;
  const layer = layers.filter(isRecord).find((candidate) => candidate.mapId === first.id);
  const tiles = isRecord(layer?.tiles) ? layer.tiles : null;
  if (!layer || !tiles || typeof tiles.url !== 'string') return null;
  if (tiles.type !== 'pmtiles' && tiles.type !== 'xyz') return null;
  const number = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const plan = coverPlan({
    width: number(first.width, 0),
    height: number(first.height, 0),
    tileSize: number(layer.tileSize, 256),
    minZoom: number(layer.minZoom, 0),
    maxZoom: number(layer.maxZoom, 0),
  });
  if (!plan) return null;
  return drawCover(plan, { type: tiles.type, url: resolve(entry, tiles.url) });
}

/** Whether a picture's file is in the pack: it loads as a picture. */
function loads(address: string): Promise<boolean> {
  if (typeof Image === 'undefined') return Promise.resolve(false);
  return new Promise((done) => {
    const image = new Image();
    image.onload = () => {
      done(image.naturalWidth >= 64 && image.naturalHeight >= 64);
    };
    image.onerror = () => {
      done(false);
    };
    image.src = address;
  });
}

/** How many of a wiki's pictures are tried for its cover, at most. */
const PICTURES_TRIED = 6;

/** The cover of a game without a map: the first picture of its pages whose file is here. */
async function pictureCover(entry: PackEntry): Promise<string | null> {
  const pictures = await json(entry, 'pictures.json');
  if (!Array.isArray(pictures)) return null;
  let tried = 0;
  for (const picture of pictures) {
    if (!isRecord(picture) || typeof picture.file !== 'string') continue;
    // Small marks (an icon beside a word) make no cover.
    if (typeof picture.width === 'number' && picture.width < 200) continue;
    if (tried++ >= PICTURES_TRIED) break;
    const address = resolve(entry, picture.file);
    if (await loads(address)) return address;
  }
  return null;
}

function cardOf(entry: PackEntry): Promise<GameCard> {
  const key = `${entry.id}\n${entry.url}`;
  let card = known.get(key);
  if (!card) {
    card = (async () => {
      const manifest = await json(entry, 'manifest.json');
      const record = isRecord(manifest) ? manifest : {};
      const contents = isRecord(record.contents) ? record.contents : null;
      const counts = contents && isRecord(contents.counts) ? contents.counts : null;
      // A game of pages has no maps file: its manifest says so where it can.
      const raw = counts?.maps === 0 ? [] : await json(entry, 'maps.json');
      const maps = Array.isArray(raw) ? raw.filter(isRecord) : [];
      const pages =
        typeof counts?.guides === 'number'
          ? counts.guides
          : typeof record.homePage === 'string'
            ? null
            : maps.length > 0
              ? 0
              : null;
      const cover = maps.length > 0 ? await mapCover(entry, maps) : await pictureCover(entry);
      return {
        id: entry.id,
        title: typeof record.title === 'string' ? record.title : entry.title,
        maps: maps.flatMap((map) =>
          typeof map.id === 'string' && typeof map.name === 'string'
            ? [{ id: map.id, name: map.name }]
            : [],
        ),
        pages,
        inOrder: record.pagesInOrder === true,
        ...(importerId(record) === VIDEO_IMPORTER_ID ? { video: true } : {}),
        cover,
      };
    })();
    known.set(key, card);
  }
  return card;
}

/** Games read at once, so a long Library does not ask for every file together. */
const AT_ONCE = 4;

/** Reads the cards of games not read yet, a few at a time. Files of this device only. */
export async function loadGameCards(entries: readonly PackEntry[]): Promise<void> {
  const missing = entries.filter((entry) => !useGameCards.getState().byId[entry.id]);
  for (let start = 0; start < missing.length; start += AT_ONCE) {
    const cards = await Promise.all(missing.slice(start, start + AT_ONCE).map(cardOf));
    useGameCards.setState({
      byId: {
        ...useGameCards.getState().byId,
        ...Object.fromEntries(cards.map((card) => [card.id, card])),
      },
    });
  }
}

/** Maps of one game drawn small at most: a game's home page shows its first maps. */
const MAPS_DRAWN = 12;
const thumbsAsked = new Set<string>();

/**
 * Draws a small picture of each map of the game shown, from the tiles of
 * its first level, for the game's home page. Each map is drawn once.
 */
export async function loadMapThumbs(game: LoadedGame): Promise<void> {
  const { pack, entry } = game;
  for (const map of pack.data.maps.slice(0, MAPS_DRAWN)) {
    const key = mapThumbKey(entry.id, map.id);
    if (thumbsAsked.has(key)) continue;
    thumbsAsked.add(key);
    const layer = pack.layersOf(map.id)[0];
    const plan = layer
      ? coverPlan({
          width: map.width,
          height: map.height,
          tileSize: layer.tileSize,
          minZoom: layer.minZoom,
          maxZoom: layer.maxZoom,
        })
      : null;
    const picture =
      layer && plan
        ? await drawCover(plan, {
            type: layer.tiles.type,
            url: pack.resolveUrl(layer.tiles.url),
          }).catch(() => null)
        : null;
    useGameCards.setState({ mapThumbs: { ...useGameCards.getState().mapThumbs, [key]: picture } });
  }
}

/**
 * What a game holds, in a few words: "Wiki, 2 maps". Its pages go by their
 * type, as everywhere: "Wiki", "Guide" or "Video guide". Empty when nothing
 * is known.
 */
export function cardWords(
  card: Pick<GameCard, 'maps' | 'pages' | 'inOrder' | 'video'> | undefined,
): string {
  if (!card) return '';
  const words: string[] = [];
  if (card.pages === null ? card.maps.length === 0 : card.pages > 0) {
    words.push(card.video ? 'Video guide' : card.inOrder ? 'Guide' : 'Wiki');
  }
  if (card.maps.length > 0)
    words.push(card.maps.length === 1 ? '1 map' : `${card.maps.length} maps`);
  return words.join(', ');
}

// A game read again (an import, a new map) may have other maps and another cover now.
useAtlas.subscribe((state, before) => {
  if (state.library === before.library) return;
  known.clear();
  for (const card of Object.values(useGameCards.getState().byId)) {
    if (card.cover?.startsWith('blob:')) URL.revokeObjectURL(card.cover);
  }
  for (const picture of Object.values(useGameCards.getState().mapThumbs)) {
    if (picture?.startsWith('blob:')) URL.revokeObjectURL(picture);
  }
  thumbsAsked.clear();
  useGameCards.setState({ byId: {}, mapThumbs: {} });
});
