import type { PackData } from '@atlas/schema';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { notePackSaved } from './packTurns';
import {
  MAX_KEPT_PACKS,
  forgetSavedPacks,
  keepSavedPack,
  keepsSavedPack,
  takeSavedPack,
} from './savedPacks';

const manifest = {
  schemaVersion: 2,
  gameId: 'wiki',
  title: 'The Wiki',
  packVersion: '1.0.0',
  gamePatch: '1',
  attribution: [],
  idMigrations: {},
};
const pack = {
  manifest: { ...manifest, title: 'Before' },
  guides: [{ id: 'a' }],
} as unknown as PackData;
const answer = (body: unknown, ok = true) =>
  vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status: ok ? 200 : 404 })));

describe('the pack a page just saved', () => {
  afterEach(() => {
    forgetSavedPacks();
  });

  it('is given to the next page, with its manifest as on disk now, once', async () => {
    notePackSaved('wiki');
    keepSavedPack('wiki', pack);
    const fetch = answer(manifest);
    const taken = await takeSavedPack('wiki', 'atlas-pack://localhost/wiki', fetch);
    expect(taken?.guides).toBe(pack.guides);
    expect(taken?.manifest.title).toBe('The Wiki');
    expect(String((fetch.mock.calls[0] as unknown[])[0])).toBe(
      'atlas-pack://localhost/wiki/manifest.json',
    );
    // Taken: the next asks open the pack.
    await expect(takeSavedPack('wiki', 'atlas-pack://localhost/wiki/', fetch)).resolves.toBeNull();
  });

  it('is not used once anything else saved the game, or when its manifest cannot be read', async () => {
    keepSavedPack('wiki', pack);
    notePackSaved('wiki');
    await expect(
      takeSavedPack('wiki', 'atlas-pack://localhost/wiki/', answer(manifest)),
    ).resolves.toBeNull();
    keepSavedPack('wiki', pack);
    await expect(
      takeSavedPack('wiki', 'atlas-pack://localhost/wiki/', answer({}, false)),
    ).resolves.toBeNull();
    keepSavedPack('wiki', pack);
    await expect(
      takeSavedPack('wiki', 'atlas-pack://localhost/wiki/', answer({ schemaVersion: 99 })),
    ).resolves.toBeNull();
  });

  it('is kept for a few games at most', () => {
    const ids = Array.from({ length: MAX_KEPT_PACKS + 1 }, (_, index) => `game-${index}`);
    for (const id of ids) keepSavedPack(id, pack);
    expect(ids.map(keepsSavedPack)).toEqual([false, ...ids.slice(1).map(() => true)]);
  });
});
