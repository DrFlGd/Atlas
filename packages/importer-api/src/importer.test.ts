import { describe, expect, it } from 'vitest';
import demo from '../demo/demo-importer.js';
import {
  MAX_CATALOGUE_GAMES,
  MAX_LISTED_PAGES,
  PAGE_MAX_ADDRESS_CHARS,
  PAGE_MAX_ANSWERS,
  PAGE_MEASURE_MAX_SECONDS,
  PAGE_MEASURE_MAX_STEPS,
  PICTURE_MAX_REQUESTS,
  PICTURE_MAX_ZOOM,
  asImporter,
  canAddPage,
  catalogueAt,
  cataloguesOf,
  checkCatalogue,
  checkGameListing,
  checkOutcome,
  checkPageObservations,
  checkPictureTiles,
  checkSceneModelRequest,
  findCatalogueImporter,
  findGameImporter,
  findImporter,
  findReader,
  gameAddressOf,
  gamePageReaderOf,
  isAllowedPageUrl,
  isAllowedPictureTemplate,
  isPictureRequest,
  pageKey,
  pageMeasureStep,
  pageTilesFit,
  pageVideosOf,
  sceneBuildsOf,
  sameSite,
  siteNameOf,
  tileAddressReader,
  type AtlasImporter,
  type ImportContext,
  type PageObservations,
  type PageTiles,
  type PictureTilesRequest,
  type SavedSource,
  type SiteCatalogue,
} from './index';

const page = (
  map: string,
  places: { id: number; kind: string }[] = [{ id: 1, kind: 'beacon' }],
) => ({
  world: { slug: 'test-valley', name: 'Test Valley' },
  map: {
    slug: map,
    name: `Map ${map}`,
    width: 1024,
    height: 768,
    maxZoom: 2,
    tiles: `http://127.0.0.1:4432/tiles/${map}/{z}/{x}/{y}.png`,
  },
  places: places.map((p) => ({ ...p, name: `Place ${p.id}`, x: 10 * p.id, y: 20 })),
});

function context(saved: SavedSource[] = [], bundled: string[] = []): ImportContext {
  return {
    url: 'http://127.0.0.1:4432/demo-maps/test-valley/east',
    importedAt: '2026-11-10T12:00:00Z',
    app: { name: 'Atlas', version: '0.3.0' },
    savedSources: () => Promise.resolve(saved),
    existingPack: () => Promise.resolve(null),
    isBundled: (id) => bundled.includes(id),
  };
}

describe('page URLs', () => {
  it('accepts https and loopback http only', () => {
    expect(isAllowedPageUrl('https://maps.example.com/a/b')).toBe(true);
    expect(isAllowedPageUrl(' http://127.0.0.1:4432/x ')).toBe(true);
    expect(isAllowedPageUrl('http://localhost/x')).toBe(true);
    for (const bad of [
      'http://example.com/',
      'http://127.0.0.2/',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'ftp://example.com/',
      'https://user:secret@example.com/',
      'not a url',
      '',
    ]) {
      expect(isAllowedPageUrl(bad), bad).toBe(false);
    }
  });

  it('finds the importer that recognises a URL', () => {
    const throwing = {
      matches: () => {
        throw new Error('boom');
      },
    };
    expect(findImporter([throwing, demo], 'http://127.0.0.1:4432/demo-maps/w/m')).toBe(demo);
    expect(findImporter([demo], 'http://127.0.0.1:4432/elsewhere')).toBeNull();
    expect(findImporter([demo], 'http://example.com/demo-maps/w/m')).toBeNull();
  });
});

describe('importer modules', () => {
  it('accepts the demo importer', () => {
    expect(asImporter(demo).id).toBe('demo-maps');
  });

  it('rejects modules that do not follow the contract', () => {
    expect(() => asImporter({ ...demo, id: 'Bad Id' })).toThrow(/not an Atlas importer/);
    expect(() => asImporter({ ...demo, apiVersion: 2 })).toThrow();
    expect(() => asImporter({ ...demo, convert: 'nope' })).toThrow();
    expect(() => asImporter({ ...demo, pageReader: 'x'.repeat(70_000) })).toThrow();
    expect(() => asImporter(null)).toThrow();
  });
});

describe('the demo importer', () => {
  it('reads only what it needs from the page', () => {
    // Evaluates the reader's source text, as the app does in the page.
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const reader = new Function(`return (${demo.pageReader})();`) as () => unknown;
    const site = { ...page('east'), loaded: true, account: { token: 'secret' } };
    (globalThis as Record<string, unknown>).demoMaps = undefined;
    expect(reader()).toBeNull();
    (globalThis as Record<string, unknown>).demoMaps = site;
    const data = reader();
    expect(JSON.stringify(data)).not.toContain('secret');
    expect(data).toEqual(page('east'));
    delete (globalThis as Record<string, unknown>).demoMaps;
  });

  it('builds a valid pack and merges maps of one world', async () => {
    const first = checkOutcome(await demo.convert(page('east'), context()));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.packId).toBe('test-valley');
    expect(first.summary).toMatchObject({ maps: 1, locations: 1, refreshed: false });

    const saved: SavedSource[] = [
      { key: 'east', url: 'u', importedAt: '2026-11-10T12:00:00Z', data: page('east') },
    ];
    const second = checkOutcome(
      await demo.convert(
        page('west', [
          { id: 1, kind: 'camp' },
          { id: 2, kind: 'cave' },
        ]),
        context(saved),
      ),
    );
    expect(second.ok && second.pack.maps.map((m) => m.id)).toEqual([
      'test-valley:map:east',
      'test-valley:map:west',
    ]);
    expect(second.ok && second.summary).toMatchObject({ maps: 2, locations: 3, mapLocations: 2 });

    // The same map again refreshes it in place and keeps its ids.
    saved.push({ key: 'west', url: 'u', importedAt: 't', data: page('west') });
    const again = checkOutcome(
      await demo.convert(
        page('east', [
          { id: 1, kind: 'beacon' },
          { id: 9, kind: 'beacon' },
        ]),
        context(saved),
      ),
    );
    expect(again.ok && again.pack.maps.map((m) => m.id)).toEqual([
      'test-valley:map:east',
      'test-valley:map:west',
    ]);
    expect(again.ok && again.summary.refreshed).toBe(true);
    expect(again.ok && again.pack.locations.map((l) => l.id)).toContain('test-valley:loc:east-1');
  });

  it('keeps the name of the site an importer gives, and works without one', async () => {
    const outcome = await demo.convert(page('east'), context());
    // An importer that gives none, as before.
    const plain = checkOutcome(outcome);
    expect(plain.ok && 'site' in plain).toBe(false);
    const withSite = (site: unknown) => checkOutcome({ ...outcome, site });
    const named = withSite('  Example\nMaps\u202e ');
    expect(named.ok && named.site).toBe('Example Maps');
    // One that is not a name is left out; the import still goes ahead.
    for (const odd of [42, '', '   ', 'x'.repeat(201), null]) {
      const kept = withSite(odd);
      expect(kept.ok).toBe(true);
      expect(kept.ok && 'site' in kept).toBe(false);
    }
    expect(siteNameOf('x'.repeat(200))).toHaveLength(200);
  });

  it('takes the videos a page of a guide shows, each once, and none of a map', async () => {
    const video = 'https://clips.example.org/watch/crossing';
    expect(
      pageVideosOf([
        { url: video, words: '  Crossing\nthe Thornwood ' },
        { url: video, words: 'Again' },
        { url: 'https://clips.example.org/watch/ford' },
        { url: 'javascript:alert(1)', words: 'No' },
        { url: 'clips.example.org/watch/x', words: 'No address' },
        { url: `https://clips.example.org/${'x'.repeat(2100)}`, words: 'Too long' },
        'https://clips.example.org/watch/plain',
        { url: 'https://clips.example.org/watch/long', words: 'w'.repeat(300) },
      ]),
    ).toEqual([
      { url: video, words: 'Crossing the Thornwood' },
      {
        url: 'https://clips.example.org/watch/ford',
        words: 'https://clips.example.org/watch/ford',
      },
      { url: 'https://clips.example.org/watch/long', words: 'w'.repeat(200) },
    ]);
    expect(pageVideosOf('not a list')).toEqual([]);
    expect(
      pageVideosOf(
        Array.from({ length: 150 }, (_, i) => ({ url: `https://v.example.org/${i}`, words: 'v' })),
      ),
    ).toHaveLength(100);
    // A page that became a map shows no videos the app takes.
    const outcome = await demo.convert(page('east'), context());
    const checked = checkOutcome({ ...outcome, pageVideos: [{ url: video, words: 'A video' }] });
    expect(checked.ok && 'pageVideos' in checked).toBe(false);
  });

  it('explains data in the wrong shape and bundled games', async () => {
    const wrong = await demo.convert({ world: 'x' }, context());
    expect(wrong).toEqual({
      ok: false,
      message: expect.stringMatching(/expected shape/) as string,
    });
  });

  it('refreshes a world that comes with the app, keeping its ids', async () => {
    const saved: SavedSource[] = [
      { key: 'east', url: 'u', importedAt: 't', data: page('east') },
      { key: 'west', url: 'u', importedAt: 't', data: page('west') },
    ];
    const outcome = checkOutcome(
      await demo.convert(page('east', [{ id: 1, kind: 'camp' }]), context(saved, ['test-valley'])),
    );
    expect(demo.refreshesBundledGames).toBe(true);
    expect(outcome.ok && outcome.pack.maps.map((m) => m.id)).toEqual([
      'test-valley:map:east',
      'test-valley:map:west',
    ]);
    expect(outcome.ok && outcome.summary.refreshed).toBe(true);
  });
});

describe('checklist pages', () => {
  const list = (rows: [string, number][]) => ({
    world: { slug: 'test-valley', name: 'Test Valley' },
    checklist: {
      slug: 'beacons',
      name: ' All beacons ',
      rows: rows.map(([map, place]) => ({ map, place, name: `${map} ${place}` })),
    },
  });

  it('adds a checklist to a world with maps, leaving out rows of maps not added', async () => {
    const none = await demo.convert(list([['east', 1]]), context());
    expect(none.ok).toBe(false);
    expect(!none.ok && none.message).toMatch(/Add its maps first/);

    const saved: SavedSource[] = [{ key: 'east', url: 'u', importedAt: 't', data: page('east') }];
    const outcome = checkOutcome(
      await demo.convert(
        list([
          ['east', 1],
          ['east', 1],
          ['west', 1],
        ]),
        context(saved),
      ),
    );
    if (!outcome.ok) throw new Error(outcome.message);
    expect(outcome.mapId).toBeUndefined();
    expect(outcome.checklistId).toBe('test-valley:checklist:beacons');
    expect(outcome.sourceKey).toBe('checklist-beacons');
    expect(outcome.summary).toMatchObject({
      map: 'All beacons',
      checklist: { items: 1, leftOut: 1 },
    });
    expect(outcome.pack.checklistItems).toEqual([
      {
        id: 'test-valley:checkitem:beacons-east-1',
        checklistId: 'test-valley:checklist:beacons',
        name: 'east 1',
        order: 0,
        locationIds: ['test-valley:loc:east-1'],
        entityIds: [],
      },
    ]);

    // The checklist stays when another map is added, and gains the rows of that map.
    saved.push({
      key: 'checklist-beacons',
      url: 'u',
      importedAt: 't',
      data: list([
        ['east', 1],
        ['west', 1],
      ]),
    });
    const map = checkOutcome(await demo.convert(page('west'), context(saved)));
    expect(map.ok && map.pack.checklistItems.map((item) => item.id)).toEqual([
      'test-valley:checkitem:beacons-east-1',
      'test-valley:checkitem:beacons-west-1',
    ]);
  });

  it('checks that an outcome names a map or a checklist of its pack', async () => {
    const good = await demo.convert(page('east'), context());
    if (!good.ok) throw new Error('expected a pack');
    const { mapId: _mapId, ...withoutMap } = good;
    expect(checkOutcome(withoutMap)).toMatchObject({
      ok: false,
      message: /either the map or the checklist/,
    });
    expect(checkOutcome({ ...good, checklistId: 'test-valley:checklist:x' })).toMatchObject({
      ok: false,
    });
    expect(checkOutcome({ ...withoutMap, checklistId: 'test-valley:checklist:x' })).toMatchObject({
      ok: false,
      message: /checklist that is not in its pack/,
    });
  });
});

describe('outcome checks', () => {
  it('refuses packs that fail the schema or do not fit together', async () => {
    const good = await demo.convert(page('east'), context());
    if (!good.ok) throw new Error('expected a pack');
    expect(checkOutcome({ ...good, pack: { ...good.pack, maps: 'none' } })).toMatchObject({
      ok: false,
      message: expect.stringMatching(/expected shape/) as string,
    });
    const broken = structuredClone(good.pack);
    broken.locations[0]!.categoryId = 'test-valley:cat:missing';
    expect(checkOutcome({ ...good, pack: broken })).toMatchObject({ ok: false });
    // The pack is written as returned, so it is checked strictly: no unknown keys.
    const extra = structuredClone(good.pack);
    Object.assign(extra.locations[0]!, { addedLater: true });
    expect(checkOutcome({ ...good, pack: extra })).toMatchObject({
      ok: false,
      message: expect.stringMatching(/addedLater/) as string,
    });
    expect(checkOutcome({ ...good, packId: 'other' })).toMatchObject({ ok: false });
    expect(checkOutcome({ ...good, mapId: 'test-valley:map:nowhere' })).toMatchObject({
      ok: false,
    });
    expect(checkOutcome({ ...good, sourceKey: '../x' })).toMatchObject({ ok: false });
    expect(checkOutcome('text')).toMatchObject({ ok: false });
    expect(checkOutcome({ ok: false, message: 'Plain reason.' })).toEqual({
      ok: false,
      message: 'Plain reason.',
    });
  });

  it('refuses remote tile sources that are not https or loopback', async () => {
    const outcome = await demo.convert(
      {
        ...page('east'),
        map: { ...page('east').map, tiles: 'http://example.com/{z}/{x}/{y}.png' },
      },
      context(),
    );
    expect(checkOutcome(outcome).ok).toBe(false);
  });

  it('takes a summary that says how the picture was sized, and nothing else new', async () => {
    const good = await demo.convert(page('east'), context());
    if (!good.ok) throw new Error('expected a pack');
    const measured = {
      ...good,
      summary: { ...good.summary, picture: { measured: true, tiles: 6 } },
    };
    expect(checkOutcome(measured)).toMatchObject({
      ok: true,
      summary: { picture: { measured: true, tiles: 6 } },
    });
    const estimated = {
      ...good,
      summary: {
        ...good.summary,
        picture: { measured: false, note: 'The picture could not be measured.' },
      },
    };
    expect(checkOutcome(estimated).ok).toBe(true);
    for (const picture of [
      { measured: 'yes' },
      { measured: true, tiles: -1 },
      { measured: false, note: '' },
      { measured: true, size: 3 },
    ]) {
      expect(checkOutcome({ ...good, summary: { ...good.summary, picture } }).ok).toBe(false);
    }
    expect(checkOutcome({ ...good, summary: { ...good.summary, other: 1 } }).ok).toBe(false);
  });

  it('takes sentences of what was left out, and the cuts of whole pictures its layers use', async () => {
    const good = await demo.convert(page('east'), context());
    if (!good.ok) throw new Error('expected a pack');
    const layer = good.pack.layers[0]!;
    const pack = structuredClone(good.pack);
    pack.layers[0] = {
      id: layer.id,
      mapId: layer.mapId,
      name: layer.name,
      tiles: { type: 'xyz', url: 'tiles/stage-4_/{z}/{x}/{y}.jpg' },
      minZoom: 0,
      maxZoom: 2,
      tileSize: 256,
    };
    const leftOut = ['Stage 9 was left out: it is a GIF picture.'];
    const checked = checkOutcome({
      ...good,
      pack,
      summary: { ...good.summary, leftOut },
      cutPictures: [
        { picture: 'a1-0', folder: 'stage-4_' },
        // The same folder twice, a folder no layer names, and names of other forms: left out.
        { picture: 'b2-0', folder: 'stage-4_' },
        { picture: 'c3-0', folder: 'elsewhere' },
        { picture: '../x', folder: 'stage-4_' },
        'text',
      ],
    });
    expect(checked).toMatchObject({
      ok: true,
      summary: { leftOut },
      cutPictures: [{ picture: 'a1-0', folder: 'stage-4_' }],
    });
    expect(checkOutcome({ ...good, summary: { ...good.summary, leftOut: [''] } }).ok).toBe(false);
    expect('cutPictures' in checkOutcome({ ...good, cutPictures: [] })).toBe(false);
  });
});

describe('a map that is a 3D model', () => {
  const request = {
    folder: 'harbour',
    pieces: {
      urls: [
        'https://maps.example.net/w/harbour/m-0.json',
        'https://maps.example.net/w/harbour/m-1.json',
      ],
      field: 'data',
    },
    axes: ['+x', '-z', '+y'],
    drop: ['Invisible*'],
    water: -1.5,
    sky: '#10182A',
    floors: [
      { id: 'f1', heights: [-5, 3] },
      { id: 'f2', heights: [3, 12] },
    ],
  };

  it('takes a request in bounds, one file or its pieces', () => {
    expect(checkSceneModelRequest(request)).toEqual({ ...request, sky: '#10182a' });
    const { pieces: _pieces, ...rest } = request;
    expect(
      checkSceneModelRequest({ ...rest, url: 'https://maps.example.net/w/harbour/m.glb' }),
    ).toMatchObject({ url: 'https://maps.example.net/w/harbour/m.glb' });
  });

  it('says plainly why a request is refused', () => {
    const refused = (change: Record<string, unknown>) =>
      checkSceneModelRequest({ ...request, ...change });
    expect(refused({ folder: '../x' })).toBe('The map’s folder is not one this app takes.');
    expect(refused({ url: 'https://maps.example.net/m.glb' })).toBe(
      'The model must be one file, its pieces, or the model itself.',
    );
    expect(refused({ pieces: { urls: ['file:///m.json'], field: 'data' } })).toBe(
      'The model’s pieces are not addresses this app reads.',
    );
    expect(refused({ pieces: { urls: request.pieces.urls, field: 'a.b' } })).toBe(
      'The field of the model’s pieces is not a field name.',
    );
    expect(refused({ axes: ['+x', '+x', '+y'] })).toBe(
      'The axes must name each of x, y and z once.',
    );
    expect(refused({ scale: 0 })).toBe('The scale must be a number above 0.');
    expect(refused({ offset: [1, 2] })).toBe('The offset must be three numbers.');
    expect(refused({ sky: 'blue' })).toBe('The sky must be a colour written #rrggbb.');
    expect(
      refused({
        floors: [
          { id: 'f1', heights: [3, -5] },
          { id: 'f2', heights: [3, 12] },
        ],
      }),
    ).toBe('Each floor needs an id of its own and its heights, lowest first.');
    expect(checkSceneModelRequest(null)).toBe('The request is not one.');
  });

  it('keeps the builds a pack’s 3D maps use, each once, and passes them through the outcome check', async () => {
    const good = await demo.convert(page('east'), context());
    if (!good.ok) throw new Error('expected a pack');
    const pack = structuredClone(good.pack);
    pack.maps[0]!.worldTransform = { a: 0.25, b: 0, c: 0, d: -0.25, e: -50, f: 40 };
    pack.maps[0]!.scene = {
      cells: [
        {
          id: '0-0',
          bounds: [-50, -60, 50, 40],
          lods: [{ level: 0, file: 'scene/harbour/0-0.0.glb' }],
        },
      ],
    };
    const builds = [
      { build: 'b-1', folder: 'harbour' },
      // The same folder twice, a folder no map uses, and names of other forms: left out.
      { build: 'b-2', folder: 'harbour' },
      { build: 'b-3', folder: 'elsewhere' },
      { build: '../b', folder: 'harbour' },
      'text',
    ];
    expect(sceneBuildsOf(builds, pack)).toEqual([{ build: 'b-1', folder: 'harbour' }]);
    expect(sceneBuildsOf('none', pack)).toEqual([]);
    expect(checkOutcome({ ...good, pack, sceneBuilds: builds })).toMatchObject({
      ok: true,
      sceneBuilds: [{ build: 'b-1', folder: 'harbour' }],
    });
    expect('sceneBuilds' in checkOutcome({ ...good, sceneBuilds: builds })).toBe(false);
  });
});

describe('measuring a picture', () => {
  const template = 'https://tiles.example.com/set/{z}/{x}/{y}.jpg';
  const request: PictureTilesRequest = { urlTemplate: template, zoom: 3, start: [4, 2] };

  it('allows https and loopback http image addresses without user names', () => {
    expect(isAllowedPictureTemplate(template)).toBe(true);
    expect(isAllowedPictureTemplate('https://tiles.example.com/{z}/{y}/{x}.webp')).toBe(true);
    expect(isAllowedPictureTemplate('http://127.0.0.1:4492/t/{z}/{x}/{y}.png')).toBe(true);
    for (const bad of [
      'http://tiles.example.com/{z}/{x}/{y}.png',
      'https://user:secret@tiles.example.com/{z}/{x}/{y}.png',
      'http://localhost:80@tiles.example.com/{z}/{x}/{y}.png',
      'https://tiles.example.com/{z}/{x}.png',
      'ftp://localhost/{z}/{x}/{y}.png',
      '',
    ]) {
      expect(isAllowedPictureTemplate(bad), bad).toBe(false);
    }
  });

  it('checks a request: the address, the zoom and a start tile inside the world', () => {
    expect(isPictureRequest(request)).toBe(true);
    expect(isPictureRequest({ ...request, cachedOnly: true })).toBe(true);
    expect(isPictureRequest({ ...request, zoom: 0, start: [0, 0] })).toBe(true);
    for (const bad of [
      null,
      'text',
      { ...request, urlTemplate: 'http://example.com/{z}/{x}/{y}' },
      { ...request, zoom: -1 },
      { ...request, zoom: PICTURE_MAX_ZOOM + 1 },
      { ...request, zoom: 1.5 },
      { ...request, start: [8, 0] },
      { ...request, start: [0, -1] },
      { ...request, start: [0] },
      { ...request, cachedOnly: 'yes' },
    ]) {
      expect(isPictureRequest(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it('checks an answer against the request', () => {
    const answer = {
      zoom: 3,
      present: [
        [4, 2],
        [5, 2],
      ],
      absent: [[3, 2]],
      complete: true,
    };
    expect(checkPictureTiles(answer, request)).toEqual(answer);
    expect(checkPictureTiles(null, request)).toBeNull();
    for (const bad of [
      { ...answer, zoom: 4 },
      { ...answer, present: [[5, 2]] },
      {
        ...answer,
        present: [
          [4, 2],
          [8, 2],
        ],
      },
      {
        ...answer,
        present: [
          [4, 2],
          [4, 2],
        ],
      },
      { ...answer, absent: [[4, 2]] },
      { ...answer, complete: 'yes' },
      { ...answer, extra: true },
      { ...answer, present: [] },
    ]) {
      expect(checkPictureTiles(bad, request), JSON.stringify(bad)).toBeNull();
    }
  });

  it('is optional: an importer is handed a context with or without it', async () => {
    const asked: PictureTilesRequest[] = [];
    const withPicture: ImportContext = {
      ...context(),
      pictureTiles: (r) => {
        asked.push(r);
        return Promise.resolve(null);
      },
    };
    // The demo importer never measures; it works the same either way.
    const without = await demo.convert(page('east'), context());
    const withIt = await demo.convert(page('east'), withPicture);
    expect(withIt).toEqual(without);
    expect(asked).toEqual([]);
    expect('pictureTiles' in context()).toBe(false);
    expect(PICTURE_MAX_REQUESTS).toBe(256);
  });

  it('takes tiles a page showed in a request, each once and inside the world', () => {
    const page = { present: [[4, 2]], absent: [[3, 2]] };
    expect(isPictureRequest({ ...request, page })).toBe(true);
    expect(isPictureRequest({ ...request, page: { present: [], absent: [] } })).toBe(true);
    for (const bad of [
      { present: [[4, 2]] },
      { present: [[8, 2]], absent: [] },
      { present: [[4, 2]], absent: [[4, 2]] },
      {
        present: [
          [4, 2],
          [4, 2],
        ],
        absent: [],
      },
      { present: [[4, -2]], absent: [] },
      { present: [], absent: [], extra: 1 },
      'all of them',
    ]) {
      expect(isPictureRequest({ ...request, page: bad }), JSON.stringify(bad)).toBe(false);
    }
  });

  it('takes an answer without the start tile only when it has tiles known from a page', () => {
    const answer = { zoom: 3, present: [[5, 2]], absent: [], complete: false };
    expect(checkPictureTiles(answer, request)).toBeNull();
    expect(checkPictureTiles({ ...answer, fromPage: 0 }, request)).toBeNull();
    expect(checkPictureTiles({ ...answer, fromPage: 1 }, request)).toEqual({
      ...answer,
      fromPage: 1,
    });
    expect(checkPictureTiles({ ...answer, fromPage: 2 }, request)).toBeNull();
    expect(checkPictureTiles({ ...answer, fromPage: -1 }, request)).toBeNull();
  });
});

describe('measuring a picture from its page', () => {
  const host = 'https://tiles.example.com';
  const template = `${host}/set/{z}/{x}/{y}.jpg?v=3`;
  const at = (z: number, x: number, y: number) => `${host}/set/${z}/${x}/${y}.jpg`;
  const observed = (
    answers: PageObservations['answers'],
    more: Partial<PageObservations> = {},
  ): PageObservations => ({
    answers,
    overflow: false,
    steps: 4,
    presses: 3,
    ended: 'done',
    ...more,
  });

  it('accepts importers with a page measuring step, and without', () => {
    const step = '(state) => ({ done: state.step > 2 })';
    const importer = asImporter({ ...demo, pageMeasure: { step } });
    expect(pageMeasureStep(importer, `${host}/a`)).toBe(step);
    expect(pageMeasureStep(demo, `${host}/a`)).toBeNull();
    const only = asImporter({
      ...demo,
      pageMeasure: { step, matches: (url: string) => url.endsWith('/map') },
    });
    expect(pageMeasureStep(only, `${host}/map`)).toBe(step);
    expect(pageMeasureStep(only, `${host}/list`)).toBeNull();
    const throwing = asImporter({
      ...demo,
      pageMeasure: {
        step,
        matches: () => {
          throw new Error('no');
        },
      },
    });
    expect(pageMeasureStep(throwing, `${host}/map`)).toBeNull();
    for (const pageMeasure of [
      { step: '' },
      { step: 'x'.repeat(64 * 1024 + 1) },
      { step: 3 },
      { matches: () => true },
      { step, matches: 'yes' },
    ]) {
      expect(() => asImporter({ ...demo, pageMeasure }), JSON.stringify(pageMeasure)).toThrow();
    }
    expect([PAGE_MEASURE_MAX_STEPS, PAGE_MEASURE_MAX_SECONDS]).toEqual([20, 90]);
  });

  it('checks what the shell hands over from a page', () => {
    const good = observed([
      { url: at(3, 4, 2), answer: 'image', status: 200 },
      { url: at(3, 3, 2), answer: 'denied', status: 403 },
      { url: 'http://127.0.0.1:4492/api/x', answer: 'error', status: 0 },
    ]);
    expect(checkPageObservations(good)).toEqual(good);
    expect(checkPageObservations(observed([]))).toEqual(observed([]));
    const answer: PageObservations['answers'][number] = {
      url: at(3, 4, 2),
      answer: 'image',
      status: 200,
    };
    for (const bad of [
      null,
      { ...good, extra: 1 },
      { ...good, presses: 5 },
      { ...good, steps: PAGE_MEASURE_MAX_STEPS + 1, presses: 0 },
      { ...good, ended: 'later' },
      observed([answer, answer]),
      observed([{ ...answer, url: `${at(3, 4, 2)}?token=secret` }]),
      observed([{ ...answer, url: `${at(3, 4, 2)}#x` }]),
      observed([{ ...answer, url: 'https://me:secret@tiles.example.com/a' }]),
      observed([{ ...answer, url: 'file:///etc/passwd' }]),
      observed([{ ...answer, url: 'not an address' }]),
      observed([{ ...answer, url: `${host}/${'a'.repeat(PAGE_MAX_ADDRESS_CHARS)}` }]),
      observed([{ ...answer, answer: 'maybe' as 'image' }]),
      observed([{ ...answer, status: 1000 }]),
      observed(
        Array.from({ length: PAGE_MAX_ANSWERS + 1 }, (_, i) => ({ ...answer, url: at(9, i, 0) })),
      ),
    ]) {
      expect(checkPageObservations(bad), JSON.stringify(bad).slice(0, 120)).toBeNull();
    }
  });

  it('reads the tile an address names, by the image set template', () => {
    const read = tileAddressReader(template)!;
    expect(read(at(10, 512, 511))).toEqual({ z: 10, x: 512, y: 511 });
    expect(read(at(3, 8, 0))).toBeNull();
    expect(read(`${host}/set/3/1/2.png`)).toBeNull();
    expect(read(`${host}/other/3/1/2.jpg`)).toBeNull();
    expect(read('https://elsewhere.example.com/set/3/1/2.jpg')).toBeNull();
    expect(read(`${host}/set/3/a/2.jpg`)).toBeNull();
    // Rows first, and the zoom twice.
    const rows = tileAddressReader('https://TILES.example.com/{z}/{y}/{x}/z{z}.png')!;
    expect(rows('https://tiles.example.com/2/3/1/z2.png')).toEqual({ z: 2, x: 1, y: 3 });
    expect(rows('https://tiles.example.com/2/3/1/z1.png')).toBeNull();
    for (const bad of [
      'https://tiles.example.com/{z}/{x}.png',
      'https://tiles.example.com/a.png?z={z}&x={x}&y={y}',
      'ftp://tiles.example.com/{z}/{x}/{y}.png',
      'nonsense',
    ]) {
      expect(tileAddressReader(bad), bad).toBeNull();
    }
  });

  it("checks the tiles an importer says a page showed against the page's answers", () => {
    const request = { urlTemplate: template, zoom: 3 };
    const page = observed([
      { url: at(3, 4, 2), answer: 'image', status: 200 },
      { url: at(3, 5, 2), answer: 'missing', status: 404 },
      { url: at(3, 3, 2), answer: 'denied', status: 403 },
      { url: at(3, 3, 3), answer: 'error', status: 500 },
      { url: at(4, 8, 4), answer: 'image', status: 200 },
      { url: at(5, 24, 12), answer: 'image', status: 200 },
    ]);
    const fits = (tiles: PageTiles, observations = page) =>
      pageTilesFit(tiles, request, observations);
    expect(
      fits({
        present: [[4, 2]],
        absent: [
          [5, 2],
          [3, 2],
        ],
      }),
    ).toBe(true);
    expect(fits({ present: [], absent: [] })).toBe(true);
    expect(fits({ present: [[5, 2]], absent: [] })).toBe(false);
    expect(fits({ present: [[8, 4]], absent: [] })).toBe(false);
    // A tile with an image inside it at a finer zoom is there (zoom 5 tile 24, 12 lies in 6, 3).
    expect(fits({ present: [[6, 3]], absent: [] })).toBe(true);
    expect(fits({ present: [[6, 2]], absent: [] })).toBe(false);
    expect(fits({ present: [], absent: [[6, 3]] })).toBe(false);
    expect(fits({ present: [], absent: [[3, 3]] })).toBe(false);
    expect(fits({ present: [], absent: [[1, 1]] })).toBe(false);
    // "Access denied" is "not there" only after an image of the set from that host.
    const noImage = observed(page.answers.filter((a) => a.answer !== 'image'));
    expect(fits({ present: [], absent: [[5, 2]] }, noImage)).toBe(true);
    expect(fits({ present: [], absent: [[3, 2]] }, noImage)).toBe(false);
    expect(pageTilesFit({ present: [], absent: [] }, { ...request, urlTemplate: 'x' }, page)).toBe(
      false,
    );
  });

  it('takes a summary with what the page showed', async () => {
    const good = await demo.convert(page('east'), context());
    if (!good.ok) throw new Error('expected a pack');
    const pageSummary = { zoom: 3, images: 6, missing: 4, unseen: 0, complete: true, used: true };
    const picture = { measured: true, tiles: 6, page: pageSummary };
    expect(checkOutcome({ ...good, summary: { ...good.summary, picture } }).ok).toBe(true);
    for (const bad of [
      { ...pageSummary, used: 'yes' },
      { ...pageSummary, images: -1 },
      { ...pageSummary, zoom: PICTURE_MAX_ZOOM + 1 },
      { ...pageSummary, extra: 1 },
    ]) {
      const summary = { ...good.summary, picture: { ...picture, page: bad } };
      expect(checkOutcome({ ...good, summary }).ok, JSON.stringify(bad)).toBe(false);
    }
  });
});

describe("listing a game's pages and a site's games", () => {
  const site = 'http://127.0.0.1:4432/demo-maps';
  const game = `${site}/test-valley`;
  const listed = (pages: unknown[], name: unknown = 'Test Valley') => ({
    ok: true,
    game: name,
    pages,
  });
  const map = (slug: string, title = `Map ${slug}`) => ({
    url: `${game}/${slug}`,
    kind: 'map',
    title,
  });

  it('accepts importers with the capabilities, and only a catalogue with game pages', () => {
    expect(asImporter(demo).games).toBeDefined();
    expect(asImporter(demo).catalogue?.address).toBe(site);
    const { games: _games, ...withoutGames } = demo;
    expect(() => asImporter(withoutGames)).toThrow(/catalogue/);
    expect(() => asImporter({ ...demo, games: { ...demo.games, pageReader: '' } })).toThrow();
    expect(() =>
      asImporter({ ...demo, catalogue: { ...demo.catalogue, address: 'ftp://x/' } }),
    ).toThrow();
    expect(() => asImporter({ ...demo, refreshesBundledGames: 'yes' })).toThrow();
    expect(() => asImporter({ ...demo, picturesWithPages: 'yes' })).toThrow();
    expect(asImporter({ ...demo, picturesWithPages: true }).picturesWithPages).toBe(true);
    // Importers without them keep working.
    const { games: _g, catalogue: _c, refreshesBundledGames: _r, ...plain } = demo;
    expect(asImporter(plain).games).toBeUndefined();
  });

  it('finds the importer of a game address or a list of games', () => {
    expect(findGameImporter([demo], game)).toBe(demo);
    expect(findGameImporter([demo], `${game}/east-field`)).toBeNull();
    expect(findGameImporter([demo], 'http://example.com/demo-maps/x')).toBeNull();
    expect(findCatalogueImporter([demo], `${site}/`)).toBe(demo);
    expect(findCatalogueImporter([demo], game)).toBeNull();
    const throwing = {
      games: {
        ...demo.games!,
        matches: () => {
          throw new Error('boom');
        },
      },
    };
    expect(findGameImporter([throwing], game)).toBeNull();
  });

  it('takes several lists of games, each found by its own address', () => {
    const second = {
      ...demo.catalogue!,
      address: 'http://127.0.0.1:4432/harbours',
      label: 'All harbours of the demo map site',
      site: 'Demo harbours',
      matches: (url: string) => url.startsWith('http://127.0.0.1:4432/harbours'),
    };
    const many = asImporter({ ...demo, catalogues: () => [second] });
    expect(cataloguesOf(many).map((c) => c.address)).toEqual([
      site,
      'http://127.0.0.1:4432/harbours',
    ]);
    expect(catalogueAt(many, 'http://127.0.0.1:4432/harbours')?.label).toBe(
      'All harbours of the demo map site',
    );
    expect(catalogueAt(many, `${site}/`)?.address).toBe(site);
    expect(findReader([many], 'http://127.0.0.1:4432/harbours')?.kind).toBe('catalogue');
    expect(findCatalogueImporter([many], 'http://127.0.0.1:4432/harbours')).toBe(many);
    // A list that is not one, an address listed twice, or a function that throws: left out.
    const odd = {
      ...demo,
      catalogues: () =>
        [
          second,
          { ...second, label: 'Twice' },
          { address: 'ftp://x/' },
          7,
        ] as unknown as SiteCatalogue[],
    };
    expect(cataloguesOf(odd).map((c) => c.label)).toEqual([
      demo.catalogue!.label,
      'All harbours of the demo map site',
    ]);
    const throwing = {
      ...demo,
      catalogues: () => {
        throw new Error('boom');
      },
    };
    expect(cataloguesOf(throwing).map((c) => c.address)).toEqual([site]);
    expect(cataloguesOf({ catalogues: () => 'no' as never })).toEqual([]);
    // Only an importer that reads game pages may offer lists of games.
    const { games: _games, catalogue: _catalogue, ...withoutGames } = demo;
    expect(() => asImporter({ ...withoutGames, catalogues: () => [] })).toThrow(/catalogue/);
  });

  it('takes a list of games read by fetching, and one read only at an address given', () => {
    const { pageReader: _reader, ...unread } = demo.catalogue!;
    const fetched = {
      ...unread,
      address: 'http://127.0.0.1:4432/lists',
      pastedOnly: true,
      matches: (url: string) => url.startsWith('http://127.0.0.1:4432/lists/'),
      fetch: { addresses: (url: string) => [url] },
    };
    const many = asImporter({ ...demo, catalogues: () => [fetched] });
    expect(catalogueAt(many, 'http://127.0.0.1:4432/lists/saltbox')).toMatchObject({
      pastedOnly: true,
    });
    expect(findReader([many], 'http://127.0.0.1:4432/lists/saltbox')?.kind).toBe('catalogue');
    // Neither a reader nor fetch, or fetch.inWindow without a reader: left out.
    const odd = asImporter({
      ...demo,
      catalogues: () =>
        [
          { ...unread, address: 'http://127.0.0.1:4432/none' },
          {
            ...fetched,
            address: 'http://127.0.0.1:4432/window',
            fetch: { addresses: (url: string) => [url], inWindow: () => true },
          },
          { ...fetched, pastedOnly: 'yes' },
        ] as unknown as SiteCatalogue[],
    });
    expect(cataloguesOf(odd).map((c) => c.address)).toEqual([site]);
  });

  it('takes the reader an importer gives for one game address, when it is one', () => {
    const reader = '() => null';
    const given = (value: unknown) => ({
      games: { ...demo.games!, pageReaderFor: () => value as string | null },
    });
    expect(gamePageReaderOf(given(reader), game)).toBe(reader);
    expect(gamePageReaderOf(given(null), game)).toBeNull();
    expect(gamePageReaderOf(given(''), game)).toBeNull();
    expect(gamePageReaderOf(given(42), game)).toBeNull();
    expect(gamePageReaderOf(given('x'.repeat(2_000_000)), game)).toBeNull();
    expect(gamePageReaderOf(demo, game)).toBeNull();
    const throwing = {
      games: {
        ...demo.games!,
        pageReaderFor: () => {
          throw new Error('boom');
        },
      },
    };
    expect(gamePageReaderOf(throwing, game)).toBeNull();
  });

  it('checks a game listing', () => {
    const good = checkGameListing(
      listed([
        map('east'),
        { ...map('west'), title: '  West  ', group: ' Extra ' },
        {
          url: `${game}/guides/start`,
          kind: 'guides',
          title: 'Start',
        },
      ]),
      game,
      demo,
    );
    expect(good).toEqual({
      ok: true,
      game: 'Test Valley',
      pages: [
        map('east'),
        { ...map('west'), title: 'West', group: 'Extra' },
        { url: `${game}/guides/start`, kind: 'guides', title: 'Start' },
      ],
    });
    const bad: [unknown, RegExp][] = [
      [
        listed([{ ...map('a'), url: 'https://elsewhere.example.com/demo-maps/test-valley/a' }]),
        /not a page on the site/,
      ],
      [
        listed([{ ...map('a'), url: 'http://127.0.0.1:4433/demo-maps/test-valley/a' }]),
        /not a page on the site/,
      ],
      [listed([{ ...map('a'), url: 'javascript:alert(1)' }]), /not a page on the site/],
      [listed([map('a'), { ...map('a'), url: `${game}/a/` }]), /listed twice/],
      [listed([{ ...map('a'), url: `${game}/guides/x` }]), /does not read it/],
      [listed([{ ...map('a'), kind: 'Not A Word' }]), /unexpected|cannot use/],
      [listed([{ ...map('a'), title: '' }]), /cannot use/],
      [listed([{ ...map('a'), extra: 1 }]), /cannot use/],
      [listed([map('a')], ''), /cannot use/],
      [listed(Array.from({ length: MAX_LISTED_PAGES + 1 }, (_, i) => map(`m${i}`))), /cannot use/],
      ['text', /cannot use/],
    ];
    for (const [value, message] of bad) {
      const outcome = checkGameListing(value, game, demo);
      expect(outcome.ok, JSON.stringify(value).slice(0, 100)).toBe(false);
      expect(!outcome.ok && outcome.message).toMatch(message);
    }
    expect(checkGameListing({ ok: false, message: 'No list here.' }, game, demo)).toEqual({
      ok: false,
      message: 'No list here.',
    });
    expect(checkGameListing(listed([]), game, demo)).toEqual({
      ok: true,
      game: 'Test Valley',
      pages: [],
    });
  });

  it('checks a catalogue', () => {
    const games = (list: unknown[]) => ({ ok: true, games: list });
    expect(
      checkCatalogue(
        games([
          { id: 'test-valley', name: ' Test Valley ', address: game, search: ' tv ' },
          {
            id: 'test-hills',
            name: 'Test Hills',
            address: `${site}/test-hills/high-pass`,
            maps: 3,
            bytes: 120_000,
            system: ' Test Console ',
          },
        ]),
        site,
        demo,
      ),
    ).toEqual({
      ok: true,
      games: [
        { id: 'test-valley', name: 'Test Valley', address: game, search: 'tv' },
        {
          id: 'test-hills',
          name: 'Test Hills',
          address: `${site}/test-hills/high-pass`,
          maps: 3,
          bytes: 120_000,
          system: 'Test Console',
        },
      ],
    });
    const bad: unknown[] = [
      games([{ id: 'a', name: 'A', address: 'https://elsewhere.example.com/demo-maps/a' }]),
      games([{ id: 'a', name: 'A', address: `${site}/a/guides/x` }]),
      games([{ id: 'Bad Id', name: 'A', address: `${site}/a` }]),
      games([{ id: 'a', name: 'A', address: `${site}/a`, maps: -1 }]),
      games([{ id: 'a', name: 'A', address: `${site}/a`, bytes: 1.5 }]),
      games([
        { id: 'a', name: 'A', address: `${site}/a` },
        { id: 'a', name: 'B', address: `${site}/b` },
      ]),
      games(
        Array.from({ length: MAX_CATALOGUE_GAMES + 1 }, (_, i) => ({
          id: `g${i}`,
          name: 'G',
          address: `${site}/g${i}`,
        })),
      ),
      { ok: true },
    ];
    for (const value of bad) expect(checkCatalogue(value, site, demo).ok).toBe(false);
  });

  it('gives the game address of a map page only when it is usable', () => {
    expect(gameAddressOf(demo, `${game}/east-field`)).toBe(game);
    const lying = (address: string): Pick<AtlasImporter, 'games'> => ({
      games: { ...demo.games!, gameAddress: () => address },
    });
    expect(
      gameAddressOf(lying('https://elsewhere.example.com/demo-maps/x'), `${game}/a`),
    ).toBeNull();
    expect(gameAddressOf(lying(`${game}/east-field`), `${game}/a`)).toBeNull();
    expect(
      gameAddressOf({ games: { ...demo.games!, gameAddress: undefined } }, `${game}/a`),
    ).toBeNull();
    expect(gameAddressOf({}, `${game}/a`)).toBeNull();
  });

  it('compares sites and pages', () => {
    expect(sameSite('https://www.example.com/a', 'https://example.com/b')).toBe(true);
    expect(sameSite('https://example.com/a', 'https://cdn.example.com/b')).toBe(true);
    expect(sameSite('https://example.com/a', 'http://example.com/b')).toBe(false);
    expect(sameSite('https://example.com/a', 'https://example.com.evil.net/b')).toBe(false);
    expect(sameSite('nonsense', 'https://example.com/')).toBe(false);
    expect(pageKey('https://www.Example.com/a/b/?x=1#y')).toBe(pageKey('https://example.com/a/b'));
    expect(canAddPage(demo, `${game}/east`)).toBe(true);
    expect(canAddPage(demo, `${game}/guides/x`)).toBe(false);
  });

  it('spells a page with punctuation or letters of any script one way, however its address escapes them', () => {
    const wiki = 'https://wiki.example.org/wiki/';
    // Made-up titles: the escaped and the plain spelling of each are one page.
    const same: [string, string][] = [
      ['Bang%21', 'Bang!'],
      ['Who%3F_Me', 'Who%3f_Me'],
      ['Miller%27s_Cart', "Miller's_Cart"],
      ['Lamp_%28lit%29', 'Lamp_(lit)'],
      ['Salt_%26_Pepper', 'Salt_&_Pepper'],
      ['Half_Mole_%ce%b4', 'Half_Mole_δ'],
      ['Caf%C3%A9', 'Café'],
      ['Star%2A', 'Star*'],
    ];
    for (const [escaped, plain] of same) {
      expect(pageKey(wiki + escaped)).toBe(pageKey(wiki + plain));
    }
    expect(pageKey(`${wiki}Miller%27s_Cart`)).toBe(`${wiki}Miller's_Cart`);
    expect(pageKey(`${wiki}Half_Mole_%ce%b4`)).toBe(`${wiki}Half_Mole_%CE%B4`);
    // Pages apart stay apart: a mark is part of the name, and an escaped
    // slash, question mark or percent sign is not the character itself.
    expect(pageKey(`${wiki}Bang!`)).not.toBe(pageKey(`${wiki}Bang`));
    expect(pageKey(`${wiki}A%2FB`)).not.toBe(pageKey(`${wiki}A/B`));
    expect(pageKey(`${wiki}Who%3F`)).not.toBe(pageKey(`${wiki}Who`));
    expect(pageKey(`${wiki}100%25`)).toBe(`${wiki}100%25`);
    // Spelt one way already: the same again.
    for (const [, plain] of same) {
      expect(pageKey(pageKey(wiki + plain))).toBe(pageKey(wiki + plain));
    }
  });

  it("lists a demo world's pages and the demo worlds from their links", async () => {
    const links = (list: [string, string][]) => ({
      heading: 'Test Valley',
      links: list.map(([href, text]) => ({ href, text })),
    });
    const listing = checkGameListing(
      await demo.games!.convert(
        links([
          [`${game}/east-field`, 'East Field'],
          [`${game}/west-ridge/`, ''],
          [`${game}/east-field`, 'East Field again'],
          [`${game}/guides/getting-started`, 'Getting started'],
          [`${site}/test-hills/high-pass`, 'Another world'],
          ['https://elsewhere.example.com/demo-maps/test-valley/x', 'Elsewhere'],
        ]),
        { url: game, app: { name: 'Atlas', version: '0' } },
      ),
      game,
      demo,
    );
    expect(listing).toEqual({
      ok: true,
      game: 'Test Valley',
      pages: [
        { url: `${game}/east-field`, kind: 'map', title: 'East Field' },
        { url: `${game}/west-ridge`, kind: 'map', title: 'West ridge' },
        { url: `${game}/guides/getting-started`, kind: 'guides', title: 'Getting started' },
      ],
    });
    const catalogue = checkCatalogue(
      await demo.catalogue!.convert(
        links([
          [game, 'Test Valley'],
          [`${site}/test-hills/high-pass`, 'Test Hills'],
          [`${game}/east-field`, 'Again'],
          ['https://elsewhere.example.com/demo-maps/x', 'Elsewhere'],
        ]),
        { url: site, app: { name: 'Atlas', version: '0' } },
      ),
      site,
      demo,
    );
    expect(catalogue.ok && catalogue.games.map((g) => [g.id, g.address])).toEqual([
      ['test-valley', game],
      ['test-hills', `${site}/test-hills/high-pass`],
    ]);
    expect(
      (await demo.games!.convert('nonsense', { url: game, app: { name: 'A', version: '0' } })).ok,
    ).toBe(false);
  });

  it('reads links only once the page says it is ready', () => {
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const reader = new Function(`return (${demo.games!.pageReader})();`) as () => unknown;
    const anchors = [{ href: `${game}/east-field`, textContent: ' East Field ' }];
    const body = { dataset: { ready: 'no' } };
    (globalThis as Record<string, unknown>).document = {
      body,
      querySelectorAll: () => anchors,
      querySelector: () => ({ textContent: 'Test Valley' }),
    };
    expect(reader()).toBeNull();
    body.dataset.ready = 'yes';
    expect(reader()).toEqual({
      heading: 'Test Valley',
      links: [{ href: `${game}/east-field`, text: 'East Field' }],
    });
    delete (globalThis as Record<string, unknown>).document;
  });
});
