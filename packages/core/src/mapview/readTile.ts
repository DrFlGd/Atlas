import { PMTiles } from 'pmtiles';
import { tileAddress } from '../pack/coverTiles';
import type { TileSourceRef } from '../pack/tileProbe';

/**
 * Reads one tile of a layer from the pack: its bytes, or null when it is
 * not there (a map whose images were not downloaded) or cannot be read.
 */
export async function readTile(
  source: TileSourceRef,
  z: number,
  x: number,
  y: number,
  fetchFn: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<Blob | null> {
  try {
    if (source.type === 'pmtiles') {
      const tile = await new PMTiles(source.url).getZxy(z, x, y);
      return tile ? new Blob([tile.data]) : null;
    }
    const response = await fetchFn(tileAddress(source.url, z, x, y));
    return response.ok ? await response.blob() : null;
  } catch {
    return null;
  }
}
