/**
 * A small picture of a map, made of the tiles the pack already holds: what
 * a game's cover shows where the game has a map. Nothing is fetched from
 * anywhere but the pack itself. The tiles are read by the map view module
 * (`readTile` in `@atlas/core/mapview`).
 */

/** What of a map and its first layer a cover is made from. */
export interface CoverLayer {
  /** The map's size in pixels at the layer's `maxZoom`. */
  width: number;
  height: number;
  tileSize: number;
  minZoom: number;
  maxZoom: number;
}

/** One tile of a cover, and where it is drawn on the cover's picture, in pixels. */
export interface CoverTile {
  z: number;
  x: number;
  y: number;
  left: number;
  top: number;
}

/** The tiles a cover is made of, and the size of its picture. */
export interface CoverPlan {
  width: number;
  height: number;
  tileSize: number;
  tiles: CoverTile[];
}

/** A cover is at most this many tiles wide and tall. */
const COVER_TILES = 2;

/**
 * The tiles of a map's cover: the lowest level of the layer at which the
 * map is wider or taller than one tile (else its lowest level), and of it
 * the middle {@link COVER_TILES} tiles each way. Null for a layer with no
 * size to draw.
 */
export function coverPlan(layer: CoverLayer): CoverPlan | null {
  const { tileSize, minZoom, maxZoom } = layer;
  if (!(layer.width > 0) || !(layer.height > 0) || !(tileSize > 0) || maxZoom < minZoom) {
    return null;
  }
  const sizeAt = (z: number) => {
    const scale = 2 ** (maxZoom - z);
    return { width: Math.ceil(layer.width / scale), height: Math.ceil(layer.height / scale) };
  };
  let z = minZoom;
  while (z < maxZoom && Math.max(sizeAt(z).width, sizeAt(z).height) <= tileSize) z += 1;
  const size = sizeAt(z);
  const columns = Math.ceil(size.width / tileSize);
  const rows = Math.ceil(size.height / tileSize);
  const across = Math.min(columns, COVER_TILES);
  const down = Math.min(rows, COVER_TILES);
  const firstX = Math.floor((columns - across) / 2);
  const firstY = Math.floor((rows - down) / 2);
  const tiles: CoverTile[] = [];
  for (let row = 0; row < down; row++) {
    for (let column = 0; column < across; column++) {
      tiles.push({
        z,
        x: firstX + column,
        y: firstY + row,
        left: column * tileSize,
        top: row * tileSize,
      });
    }
  }
  return {
    width: Math.min(size.width - firstX * tileSize, across * tileSize),
    height: Math.min(size.height - firstY * tileSize, down * tileSize),
    tileSize,
    tiles,
  };
}

/** The address of one tile of a tile folder. */
export function tileAddress(template: string, z: number, x: number, y: number): string {
  return template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}
