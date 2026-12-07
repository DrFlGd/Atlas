import { describe, expect, it } from 'vitest';
import { readTile } from '../mapview/readTile';
import { coverPlan, tileAddress } from './coverTiles';

describe('a cover made of a map’s own tiles', () => {
  it('takes the lowest level at which the map is larger than one tile', () => {
    // 8192 px at zoom 5 is 256 px at zoom 0 and 512 px at zoom 1.
    const plan = coverPlan({ width: 8192, height: 8192, tileSize: 256, minZoom: 0, maxZoom: 5 });
    expect(plan).toEqual({
      width: 512,
      height: 512,
      tileSize: 256,
      tiles: [
        { z: 1, x: 0, y: 0, left: 0, top: 0 },
        { z: 1, x: 1, y: 0, left: 256, top: 0 },
        { z: 1, x: 0, y: 1, left: 0, top: 256 },
        { z: 1, x: 1, y: 1, left: 256, top: 256 },
      ],
    });
  });

  it('takes the middle tiles of a map that is many tiles wide at its lowest level', () => {
    const plan = coverPlan({ width: 4096, height: 1024, tileSize: 256, minZoom: 2, maxZoom: 2 });
    expect(plan?.tiles.map((tile) => [tile.x, tile.y])).toEqual([
      [7, 1],
      [8, 1],
      [7, 2],
      [8, 2],
    ]);
    expect(plan).toMatchObject({ width: 512, height: 512 });
  });

  it('is as large as the map where the map is smaller than a tile', () => {
    const plan = coverPlan({ width: 200, height: 120, tileSize: 256, minZoom: 0, maxZoom: 0 });
    expect(plan).toEqual({
      width: 200,
      height: 120,
      tileSize: 256,
      tiles: [{ z: 0, x: 0, y: 0, left: 0, top: 0 }],
    });
  });

  it('has none for a layer with no size', () => {
    expect(coverPlan({ width: 0, height: 10, tileSize: 256, minZoom: 0, maxZoom: 1 })).toBeNull();
    expect(coverPlan({ width: 10, height: 10, tileSize: 256, minZoom: 3, maxZoom: 1 })).toBeNull();
  });

  it('reads a tile of a tile folder, and gives none for a tile that is not there', async () => {
    expect(tileAddress('https://packs.example.org/t/{z}/{x}/{y}.webp', 2, 3, 1)).toBe(
      'https://packs.example.org/t/2/3/1.webp',
    );
    const asked: string[] = [];
    const fetchFn = ((address: string) => {
      asked.push(address);
      return Promise.resolve(
        address.endsWith('/1/0/0.png')
          ? new Response(new Blob(['tile']))
          : new Response(null, { status: 404 }),
      );
    }) as typeof fetch;
    const source = { type: 'xyz' as const, url: 'https://packs.example.org/t/{z}/{x}/{y}.png' };
    expect(await (await readTile(source, 1, 0, 0, fetchFn))?.text()).toBe('tile');
    expect(await readTile(source, 1, 1, 0, fetchFn)).toBeNull();
    expect(asked).toEqual([
      'https://packs.example.org/t/1/0/0.png',
      'https://packs.example.org/t/1/1/0.png',
    ]);
  });
});
