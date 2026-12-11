import type { PackData } from '@atlas/schema';
import { makeFixturePack, makeGuidesFixturePack } from '@atlas/schema/testing';
import { describe, expect, it } from 'vitest';
import { layerMarkers, layerViewSpec, placesFocus } from './viewSpec';
import { PackLoadError, loadPack } from './loadPack';

const BASE = 'https://packs.example.test/games/demo/';

/** Serves a pack's files from memory, as a static web server would. */
function servePack(files: Record<string, unknown>) {
  const requested: string[] = [];
  const fetchFn = ((input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    requested.push(url.href);
    const name = url.href.startsWith(BASE) ? url.href.slice(BASE.length) : null;
    const body = name === null ? undefined : files[name];
    if (body === undefined) return Promise.resolve(new Response('not found', { status: 404 }));
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return Promise.resolve(new Response(text, { status: 200 }));
  }) as typeof fetch;
  return { fetchFn, requested };
}

function packFiles(pack: PackData): Record<string, unknown> {
  return {
    'manifest.json': pack.manifest,
    'maps.json': pack.maps,
    'layers.json': pack.layers,
    'regions.json': pack.regions,
    'categoryGroups.json': pack.categoryGroups,
    'categories.json': pack.categories,
    'locations.json': pack.locations,
    'entities.json': pack.entities,
    'checklists.json': pack.checklists,
    'checklistItems.json': pack.checklistItems,
    'guides.json': pack.guides,
    'links.json': pack.links,
    'presets.json': pack.presets,
  };
}

async function loadError(files: Record<string, unknown>, url = BASE): Promise<PackLoadError> {
  const { fetchFn } = servePack(files);
  try {
    await loadPack(url, { fetch: fetchFn });
  } catch (error) {
    if (error instanceof PackLoadError) return error;
    throw error;
  }
  throw new Error('expected loadPack to fail');
}

describe('loadPack', () => {
  it('loads and indexes a valid pack', async () => {
    const { fetchFn } = servePack(packFiles(makeFixturePack()));
    const pack = await loadPack(BASE, { fetch: fetchFn });
    expect(pack.manifest.title).toBe('Fixture pack');
    expect(pack.locations.get('demo:loc:0001')?.name).toBe('Moss herb');
    expect(pack.locationsOn('demo:layer:surface')).toHaveLength(2);
    expect(pack.layersOf('demo:map:world').map((l) => l.id)).toEqual(['demo:layer:surface']);
    expect(pack.currentId('demo:loc:old-1')).toBe('demo:loc:0001');
    expect(pack.currentId('demo:loc:0002')).toBe('demo:loc:0002');
  });

  it('says the section another name of a page leads to', async () => {
    const pack = makeFixturePack();
    pack.manifest.idMigrations = {
      ...pack.manifest.idMigrations,
      'demo:guide:herb-lore': 'demo:guide:herbs',
      'demo:guide:old-herbs': 'demo:guide:herbs',
    };
    pack.manifest.idSections = { 'demo:guide:herb-lore': 'where-to-find' };
    const { fetchFn } = servePack(packFiles(pack));
    const loaded = await loadPack(BASE, { fetch: fetchFn });
    expect(loaded.currentId('demo:guide:herb-lore')).toBe('demo:guide:herbs');
    expect(loaded.sectionOf('demo:guide:herb-lore')).toBe('where-to-find');
    expect(loaded.sectionOf('demo:guide:old-herbs')).toBeNull();
    expect(loaded.sectionOf('demo:guide:herbs')).toBeNull();
  });

  it('says the home page, by its current id, and opens a pack whose home page is gone', async () => {
    const pack = makeFixturePack();
    pack.manifest.idMigrations = { ...pack.manifest.idMigrations };
    pack.manifest.homePage = 'demo:guide:herbs';
    const { fetchFn } = servePack(packFiles(pack));
    expect((await loadPack(BASE, { fetch: fetchFn })).homePage).toBe('demo:guide:herbs');
    // A home page the pack does not have is not used, and the pack still opens.
    pack.manifest.homePage = 'demo:guide:nowhere';
    const lost = await loadPack(BASE, { fetch: servePack(packFiles(pack)).fetchFn });
    expect(lost.homePage).toBeNull();
    expect(lost.manifest.homePage).toBeUndefined();
    // None, as before.
    const none = await loadPack(BASE, { fetch: servePack(packFiles(makeFixturePack())).fetchFn });
    expect(none.homePage).toBeNull();
  });

  it('accepts a pack URL without a trailing slash', async () => {
    const { fetchFn, requested } = servePack(packFiles(makeFixturePack()));
    await loadPack(BASE.slice(0, -1), { fetch: fetchFn });
    expect(requested[0]).toBe(`${BASE}manifest.json`);
  });

  it('treats missing optional files as empty', async () => {
    const files = packFiles(makeFixturePack());
    const pack = makeFixturePack();
    // Drop everything that refers to optional content, then the files themselves.
    files['locations.json'] = pack.locations.map((l) => ({
      ...l,
      entityIds: [],
      guideId: null,
      regionId: null,
    }));
    for (const name of [
      'regions',
      'entities',
      'checklists',
      'checklistItems',
      'guides',
      'links',
      'presets',
    ]) {
      files[`${name}.json`] = undefined;
    }
    const { fetchFn } = servePack(files);
    const loaded = await loadPack(BASE, { fetch: fetchFn });
    expect(loaded.data.regions).toEqual([]);
    expect(loaded.data.presets).toEqual([]);
  });

  it('reads the wiki’s own look of a pack of pages leniently, only when its manifest says it keeps one', async () => {
    const pack = makeGuidesFixturePack();
    const files = packFiles(pack);
    const unmarked = servePack({ ...files, 'look.json': { version: 1, parts: {} } });
    expect((await loadPack(BASE, { fetch: unmarked.fetchFn })).data.look).toBeUndefined();
    expect(unmarked.requested.some((url) => url.endsWith('look.json'))).toBe(false);
    files['manifest.json'] = { ...pack.manifest, look: true };
    files['look.json'] = {
      version: 1,
      parts: {
        page: { background: '#faf4e6', colour: 'not a colour' },
        link: { colour: '#146e3c' },
      },
    };
    const { fetchFn } = servePack(files);
    const loaded = await loadPack(BASE, { fetch: fetchFn });
    expect(loaded.data.look).toEqual({
      version: 1,
      parts: { page: undefined, link: { colour: '#146e3c' } },
    });
    // A look of a later version, or none, is no look.
    files['look.json'] = { version: 9, parts: {} };
    const later = await loadPack(BASE, { fetch: servePack(files).fetchFn });
    expect(later.data.look).toBeUndefined();
  });

  it('fails when a required file is missing', async () => {
    const files = packFiles(makeFixturePack());
    delete files['locations.json'];
    const error = await loadError(files);
    expect(error.file).toBe('locations.json');
    expect(error.message).toContain('HTTP 404');
  });

  it('rejects an unsupported schema version before reading anything else', async () => {
    const files = packFiles(makeFixturePack());
    files['manifest.json'] = { ...makeFixturePack().manifest, schemaVersion: 99 };
    const error = await loadError(files);
    expect(error.file).toBe('manifest.json');
    expect(error.message).toContain('Unsupported pack schema version 99');
  });

  it('reports schema violations with their paths', async () => {
    const files = packFiles(makeFixturePack());
    const [first, second] = makeFixturePack().locations;
    files['locations.json'] = [first, { ...second, x: 'east' }];
    const error = await loadError(files);
    expect(error.file).toBe('locations.json');
    expect(error.issues.some((issue) => issue.startsWith('1.x:'))).toBe(true);
  });

  it('skips fields and list types it does not know, as a newer pack may have them', async () => {
    const pack = makeFixturePack();
    const files = packFiles(pack);
    files['manifest.json'] = { ...pack.manifest, addedLater: true };
    files['locations.json'] = pack.locations.map((l) => ({ ...l, photo: 'photos/a.webp' }));
    files['checklists.json'] = [
      { ...pack.checklists[0]!, type: 'timeline', addedLater: 1 },
      { id: 'demo:checklist:two', name: 'Two', order: 1, type: 'secrets' },
    ];
    const { fetchFn } = servePack(files);
    const loaded = await loadPack(BASE, { fetch: fetchFn });
    expect(loaded.data.locations[0]).toEqual(pack.locations[0]);
    expect(loaded.data.checklists[0]).not.toHaveProperty('addedLater');
    expect(loaded.data.checklists[0]!.type).toBeUndefined();
    expect(loaded.data.checklists[1]!.type).toBe('secrets');
    expect(loaded.data.manifest).not.toHaveProperty('addedLater');
  });

  it('reports invalid JSON', async () => {
    const files = packFiles(makeFixturePack());
    files['maps.json'] = '{ not json';
    const error = await loadError(files);
    expect(error.file).toBe('maps.json');
    expect(error.message).toContain('not valid JSON');
  });

  it('reports cross-file inconsistencies', async () => {
    const pack = makeFixturePack();
    pack.locations[0]!.categoryId = 'demo:cat:missing';
    const error = await loadError(packFiles(pack));
    expect(error.issues).toEqual(['locations[0].categoryId: unknown category demo:cat:missing']);
  });

  it('reports network failures', async () => {
    const fetchFn = (() => Promise.reject(new TypeError('offline'))) as typeof fetch;
    await expect(loadPack(BASE, { fetch: fetchFn })).rejects.toThrow(/Could not fetch .*offline/);
  });
});

describe('view helpers', () => {
  it('resolves tile URLs against the pack root and keeps template braces', async () => {
    const { fetchFn } = servePack(packFiles(makeFixturePack()));
    const pack = await loadPack(BASE, { fetch: fetchFn });
    const spec = layerViewSpec(pack, pack.data.layers[0]!);
    expect(spec.tiles).toEqual({ type: 'xyz', url: `${BASE}tiles/surface/{z}/{x}/{y}.webp` });
    expect(spec).toMatchObject({ width: 1000, height: 600, maxZoom: 2, tileSize: 256 });
    expect(spec.attribution).toBe('Atlas test suite');
    // The fixture's places reach across the image: the map shows all of it.
    expect(spec.focus).toBeUndefined();
  });

  it('names the part of the image the places take up when that is much less than all of it', () => {
    // Places in the lower right quarter of a 4000 x 4000 image, as when the
    // image is sized by its source's tiles and most of them are empty.
    const places = [
      { x: 2100, y: 2200 },
      { x: 3500, y: 2300 },
      { x: 2800, y: 3600 },
    ];
    // The margin is a tenth of the longer side (1400), but at least a
    // twentieth of the image (200); the image's edge cuts it off.
    expect(placesFocus(places, 4000, 4000)).toEqual({
      minX: 1900,
      minY: 2000,
      maxX: 3700,
      maxY: 3800,
    });
    expect(placesFocus([{ x: 3950, y: 3900 }], 4000, 4000)).toEqual({
      minX: 3750,
      minY: 3700,
      maxX: 4000,
      maxY: 4000,
    });
    // Places across the image, or across most of it both ways: all of it.
    expect(
      placesFocus(
        [
          { x: 300, y: 400 },
          { x: 3500, y: 3300 },
        ],
        4000,
        4000,
      ),
    ).toBeUndefined();
    // Across the width but only part of the height: that band.
    expect(
      placesFocus(
        [
          { x: 100, y: 1500 },
          { x: 3900, y: 2300 },
        ],
        4000,
        4000,
      ),
    ).toEqual({ minX: 0, minY: 1120, maxX: 4000, maxY: 2680 });
    expect(placesFocus([], 4000, 4000)).toBeUndefined();
  });

  it('builds markers with colour and glyph, filtered and muted by progress', async () => {
    const { fetchFn } = servePack(packFiles(makeFixturePack()));
    const pack = await loadPack(BASE, { fetch: fetchFn });
    expect(layerMarkers(pack, 'demo:layer:surface')).toEqual([
      { id: 'demo:loc:0001', x: 120, y: 80, color: '#4caf50', icon: 'leaf' },
      { id: 'demo:loc:0002', x: 900, y: 500, color: '#4caf50', icon: 'leaf' },
    ]);
    const filter = {
      visibleCategories: new Set(['demo:cat:herb']),
      hideFound: false,
      isFound: (id: string) => id === 'demo:loc:0002',
    };
    expect(layerMarkers(pack, 'demo:layer:surface', { filter }).map((m) => m.muted)).toEqual([
      undefined,
      true,
    ]);
    const hideFound = { ...filter, hideFound: true };
    expect(layerMarkers(pack, 'demo:layer:surface', { filter: hideFound })).toHaveLength(1);
    const nothing = { ...filter, visibleCategories: new Set<string>() };
    expect(layerMarkers(pack, 'demo:layer:surface', { filter: nothing })).toEqual([]);
    expect(
      layerMarkers(pack, 'demo:layer:surface', { filter: nothing, alwaysInclude: 'demo:loc:0001' }),
    ).toHaveLength(1);
    // A location with a note of one's own carries a mark.
    expect(
      layerMarkers(pack, 'demo:layer:surface', { noted: new Set(['demo:loc:0002']) }).map(
        (m) => m.noted,
      ),
    ).toEqual([undefined, true]);
  });
});

describe('loadPack: pictures of types', () => {
  function withTypePicture(picture: string): Record<string, unknown> {
    const pack = makeFixturePack();
    const gameId = pack.manifest.gameId;
    pack.categories[0] = { ...pack.categories[0]!, picture: `${gameId}:picture:${picture}` };
    return {
      ...packFiles(pack),
      'pictures.json': [
        { id: `${gameId}:picture:t-herb`, file: 'pictures/t-herb.png', shareable: false },
      ],
    };
  }

  it('reads a type’s picture and draws its markers with it when asked', async () => {
    const pack = await loadPack(BASE, { fetch: servePack(withTypePicture('t-herb')).fetchFn });
    const herb = pack.categories.get('demo:cat:herb')!;
    expect(herb.picture).toBe('demo:picture:t-herb');
    const asked: string[] = [];
    const markers = layerMarkers(pack, 'demo:layer:surface', {
      typePicture: (category) => {
        asked.push(category.id);
        return category.picture ? `${BASE}pictures/t-herb.png` : null;
      },
    });
    expect(markers.map((m) => m.picture)).toEqual([
      `${BASE}pictures/t-herb.png`,
      `${BASE}pictures/t-herb.png`,
    ]);
    // Each type is asked once; without the option, markers have no picture.
    expect(asked).toEqual(['demo:cat:herb']);
    expect(layerMarkers(pack, 'demo:layer:surface').some((m) => 'picture' in m)).toBe(false);
  });

  it('opens a pack whose type names a picture it does not have, drawn with its icon', async () => {
    const pack = await loadPack(BASE, { fetch: servePack(withTypePicture('gone')).fetchFn });
    expect(pack.categories.get('demo:cat:herb')!.picture).toBeUndefined();
    expect(pack.categories.get('demo:cat:herb')!.icon).toBe('leaf');
  });
});

describe('loadPack: a game with no map', () => {
  const files = () => {
    const pack = makeGuidesFixturePack();
    return {
      ...packFiles(pack),
      'sections.json': pack.sections,
      'pictures.json': pack.pictures,
    } as Record<string, unknown>;
  };

  it('loads with empty map files, and with none', async () => {
    const empty = await loadPack(BASE, { fetch: servePack(files()).fetchFn });
    expect(empty.data.maps).toEqual([]);
    expect(empty.data.sections).toHaveLength(2);
    expect(empty.data.pictures![0]!.file).toBe('pictures/gate.png');
    const mapFiles = ['maps', 'layers', 'categoryGroups', 'categories', 'locations'];
    const without = Object.fromEntries(
      Object.entries(files()).filter(([file]) => !mapFiles.includes(file.replace('.json', ''))),
    );
    const pack = await loadPack(BASE, { fetch: servePack(without).fetchFn });
    expect(pack.data.locations).toEqual([]);
    expect(pack.data.guides.map((g) => g.id)).toEqual(['pages:guide:start', 'pages:guide:bells']);
  });

  it('refuses a pack that leaves out only some map files', async () => {
    const some = files();
    delete some['maps.json'];
    const error = await loadError(some);
    expect(error.file).toBe('maps.json');
  });

  it('loads a pack made before contents and pictures with both empty', async () => {
    const pack = await loadPack(BASE, { fetch: servePack(packFiles(makeFixturePack())).fetchFn });
    expect(pack.data.sections).toEqual([]);
    expect(pack.data.pictures).toEqual([]);
  });

  it('asks for the contents and pictures only of a pack with guides', async () => {
    const asked = (requested: string[]) =>
      requested.filter((url) => /(sections|pictures)\.json$/u.test(url));
    const withGuides = servePack(files());
    await loadPack(BASE, { fetch: withGuides.fetchFn });
    expect(asked(withGuides.requested)).toEqual([`${BASE}sections.json`, `${BASE}pictures.json`]);
    const fixture = makeFixturePack();
    const plain: PackData = {
      ...fixture,
      guides: [],
      locations: fixture.locations.map((location) => ({ ...location, guideId: null })),
    };
    const noGuides = servePack(packFiles(plain));
    const pack = await loadPack(BASE, { fetch: noGuides.fetchFn });
    expect(asked(noGuides.requested)).toEqual([]);
    expect(pack.data.sections).toEqual([]);

    // Photos of locations need the pictures, not the contents.
    const photos: PackData = {
      ...plain,
      locations: plain.locations.map((location, i) =>
        i === 0
          ? { ...location, photos: [{ picture: 'demo:picture:gate', spoiler: true }] }
          : location,
      ),
      pictures: [{ id: 'demo:picture:gate', file: 'pictures/gate.png', shareable: true }],
    };
    const withPhotos = servePack({ ...packFiles(photos), 'pictures.json': photos.pictures });
    const shown = await loadPack(BASE, { fetch: withPhotos.fetchFn });
    expect(asked(withPhotos.requested)).toEqual([`${BASE}pictures.json`]);
    expect(shown.locations.get(photos.locations[0]!.id)?.photos).toEqual([
      { picture: 'demo:picture:gate', spoiler: true },
    ]);
    expect(shown.data.pictures).toHaveLength(1);
  });

  it('asks for the videos only of a pack whose pages name one', async () => {
    const asked = (requested: string[]) => requested.filter((url) => url.endsWith('videos.json'));
    const plain = servePack(files());
    const none = await loadPack(BASE, { fetch: plain.fetchFn });
    expect(asked(plain.requested)).toEqual([]);
    expect(none.data.videos).toEqual([]);

    const pack = makeGuidesFixturePack();
    const video = {
      id: 'pages:video:crossing',
      title: 'Crossing',
      notKept: 'notAsked',
      source: {
        url: 'https://clips.example.org/watch/crossing',
        site: 'Clips',
        readAt: '2026-11-30',
      },
    };
    const shows = servePack({
      ...files(),
      'guides.json': pack.guides.map((guide, i) =>
        i === 0 ? { ...guide, video: video.id } : guide,
      ),
      'videos.json': [video],
    });
    const shown = await loadPack(BASE, { fetch: shows.fetchFn });
    expect(asked(shows.requested)).toEqual([`${BASE}videos.json`]);
    expect(shown.data.videos!.map((v) => v.id)).toEqual(['pages:video:crossing']);

    // A link to a moment of one in a page's text is enough.
    const links = servePack({
      ...files(),
      'guides.json': pack.guides.map((guide, i) =>
        i === 0 ? { ...guide, body: `[the bridge](${video.id} "@1:35")` } : guide,
      ),
      'videos.json': [video],
    });
    await loadPack(BASE, { fetch: links.fetchFn });
    expect(asked(links.requested)).toEqual([`${BASE}videos.json`]);

    // Pages that show videos in place of their links: the manifest says so.
    const address = 'https://clips.example.org/watch/crossing';
    const shownInPlace = { ...video, pageLinks: [address] };
    const manifest = files()['manifest.json'] as object;
    const inPlace = servePack({
      ...files(),
      'manifest.json': { ...manifest, pageVideos: true },
      'guides.json': pack.guides.map((guide, i) =>
        i === 0 ? { ...guide, body: `*Video:* [Crossing](${address})` } : guide,
      ),
      'videos.json': [shownInPlace],
    });
    const read = await loadPack(BASE, { fetch: inPlace.fetchFn });
    expect(asked(inPlace.requested)).toEqual([`${BASE}videos.json`]);
    expect(read.data.videos![0]!.pageLinks).toEqual([address]);
  });

  it('reads a pack written by a newer tool: unknown fields, a video it cannot read, media', async () => {
    const pack = makeGuidesFixturePack();
    const video = {
      id: 'pages:video:crossing',
      title: 'Crossing',
      notKept: 'notAsked',
      source: {
        url: 'https://clips.example.org/watch/crossing',
        site: 'Clips',
        readAt: '2026-11-30',
      },
    };
    // A video of a form this app does not know (a file it does not play),
    // and a field it does not know on one it does.
    const newer = {
      ...video,
      id: 'pages:video:lantern',
      file: 'videos/lantern.webm',
      notKept: undefined,
    };
    const manifest = files()['manifest.json'] as object;
    const served = servePack({
      ...files(),
      'manifest.json': {
        ...manifest,
        media: true,
        laterPart: { anything: 1 },
        // Other names of content of a kind this app does not read.
        idMigrations: { 'pages:clip:old': 'pages:media:lantern-theme' },
      },
      // Links to content of kinds this app does not read.
      'links.json': [
        {
          id: 'pages:link:a',
          fromId: pack.guides[0]!.id,
          toId: 'pages:media:lantern-theme',
          kind: 'audio',
        },
        {
          id: 'pages:link:b',
          fromId: 'pages:podcast:one',
          toId: pack.guides[0]!.id,
          kind: 'about',
        },
      ],
      'guides.json': pack.guides.map((guide, i) =>
        i === 0 ? { ...guide, video: video.id } : i === 1 ? { ...guide, video: newer.id } : guide,
      ),
      'videos.json': [{ ...video, sharpness: 'high' }, newer],
    });
    const read = await loadPack(BASE, { fetch: served.fetchFn });
    expect(read.data.manifest.media).toBe(true);
    expect(read.data.manifest).not.toHaveProperty('laterPart');
    expect(read.data.manifest.idMigrations).toEqual({});
    expect(read.data.links).toEqual([]);
    expect(read.data.videos!.map((v) => v.id)).toEqual([video.id]);
    expect(read.data.videos![0]).not.toHaveProperty('sharpness');
    // The page of the video left out is shown as its text.
    expect(read.data.guides[0]!.video).toBe(video.id);
    expect(read.data.guides[1]).not.toHaveProperty('video');
    // No player reads media yet: media.json is never asked for.
    expect(served.requested.some((url) => url.endsWith('media.json'))).toBe(false);
  });
});
