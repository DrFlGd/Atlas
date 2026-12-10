import { describe, expect, it } from 'vitest';
import {
  COLLECTION_NAMES,
  MAP_COLLECTIONS,
  NO_LICENCE_RECORDED,
  PACK_COLLECTIONS,
  checkPackIntegrity,
  describePack,
  guideEntrySchema,
  isForPersonalUse,
  licenseBasisOf,
  manifestSchema,
  packDataReadSchema,
  packDataSchema,
  packReadSchemas,
  pictureSchema,
  sectionSchema,
} from './index';
import { makeFixturePack, makeGuidesFixturePack } from './testing/fixture';

describe('a game with no map', () => {
  it('is a valid pack, written and read', () => {
    const pack = makeGuidesFixturePack();
    expect(packDataSchema.safeParse(pack).success).toBe(true);
    expect(packDataReadSchema.safeParse(pack).success).toBe(true);
    expect(checkPackIntegrity(pack)).toEqual([]);
  });

  it('may leave out the map files, which are the only required ones', () => {
    expect(COLLECTION_NAMES.filter((name) => PACK_COLLECTIONS[name].required)).toEqual([
      ...MAP_COLLECTIONS,
    ]);
  });

  it('keeps a pack made before contents and pictures valid', () => {
    const pack = makeFixturePack();
    expect(pack.sections).toBeUndefined();
    expect(packDataSchema.safeParse(pack).success).toBe(true);
    expect(checkPackIntegrity(pack)).toEqual([]);
  });

  it('reads an empty contents or list of pictures as none', () => {
    const parsed = packDataSchema.parse({ ...makeFixturePack(), sections: [], pictures: [] });
    expect(parsed.sections).toBeUndefined();
    expect(parsed.pictures).toBeUndefined();
  });
});

describe("a guide's source", () => {
  const guide = makeGuidesFixturePack().guides[0]!;

  it('accepts a page, its site, licence, credit, date and adaptation', () => {
    expect(guideEntrySchema.safeParse(guide).success).toBe(true);
    const { credit: _credit, adapted: _adapted, ...plain } = guide.source!;
    expect(
      guideEntrySchema.safeParse({ ...guide, source: { ...plain, readAt: '2026-11-13' } }).success,
    ).toBe(true);
  });

  it('refuses addresses that are not web pages, and missing parts', () => {
    const source = guide.source!;
    for (const bad of [
      { ...source, url: 'javascript:alert(1)' },
      { ...source, url: 'file:///etc/passwd' },
      { ...source, license: { name: 'CC BY-SA', url: 'data:text/html,x' } },
      { ...source, site: '' },
      { ...source, readAt: 'yesterday' },
      { ...source, adapted: 'yes' },
      { url: source.url, site: source.site, readAt: source.readAt },
    ]) {
      expect(
        guideEntrySchema.safeParse({ ...guide, source: bad }).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });

  it('is written strictly and read tolerantly', () => {
    const withExtra = { ...guide, source: { ...guide.source!, reviewedBy: 'someone' } };
    expect(guideEntrySchema.safeParse(withExtra).success).toBe(false);
    const read = packReadSchemas.guideEntrySchema.safeParse(withExtra);
    expect(read.success).toBe(true);
    expect(read.data!.source).toEqual(guide.source);
  });
});

describe('a licence the person filled in, or none recorded', () => {
  const guide = makeGuidesFixturePack().guides[0]!;
  const filledIn = {
    ...guide.source!,
    license: {
      name: 'Permission from the site’s owner for personal use',
      url: 'https://wiki.example.org/wiki/Terms',
    },
    licenseBasis: 'permission' as const,
    licenseGivenBy: 'The site’s owner',
    licenseGivenOn: '2026-11-16',
    licenseNote: 'Asked by mail.',
  };
  const none = {
    ...guide.source!,
    license: { name: NO_LICENCE_RECORDED },
    licenseBasis: 'none' as const,
  };
  /** The pack with its first guide read under `source`. */
  const packWith = (source: typeof filledIn | typeof none) => {
    const pack = makeGuidesFixturePack();
    pack.guides[0] = { ...pack.guides[0]!, source };
    return pack;
  };

  it('is a valid pack, written and read, with its new fields kept', () => {
    for (const source of [filledIn, none]) {
      const pack = packWith(source);
      expect(packDataSchema.safeParse(pack).success).toBe(true);
      const read = packDataReadSchema.safeParse(pack);
      expect(read.success).toBe(true);
      expect(read.data!.guides[0]!.source).toEqual(source);
      expect(checkPackIntegrity(pack)).toEqual([]);
    }
  });

  it('leaves a pack without the new fields valid, as before', () => {
    const pack = makeGuidesFixturePack();
    expect(pack.guides.some((g) => g.source?.licenseBasis !== undefined)).toBe(false);
    expect(packDataSchema.safeParse(pack).success).toBe(true);
    expect(packDataReadSchema.safeParse(pack).success).toBe(true);
    expect(licenseBasisOf(pack.guides[0]!.source!)).toBe('stated');
    expect(licenseBasisOf({ ...pack.guides[0]!.source!, licenseConfirmed: true })).toBe(
      'confirmed',
    );
  });

  it('opens in an app from before the fields (0.13.0), which drops them and shows the name', () => {
    // Atlas 0.13.0 reads with the schemas of its time: these without the
    // new fields, unknown keys dropped (`z.object`).
    const older = packReadSchemas.guideSourceSchema.omit({
      licenseBasis: true,
      licenseGivenBy: true,
      licenseGivenOn: true,
      licenseNote: true,
    });
    expect(older.parse(filledIn).license.name).toBe(filledIn.license.name);
    expect(older.parse(none).license).toEqual({ name: NO_LICENCE_RECORDED });
    expect(older.parse(none)).not.toHaveProperty('licenseBasis');
    const olderManifest = packReadSchemas.manifestV2Schema.omit({ personalUse: true });
    const manifest = describePack(packWith(none), {
      updated: '2026-11-16T10:00:00Z',
      writtenBy: { name: 'Atlas test', version: '0.0.1' },
    });
    expect(manifest.personalUse).toBe(true);
    expect(olderManifest.parse(manifest)).not.toHaveProperty('personalUse');
  });

  it('refuses what is wrong when writing, and reads an unknown basis as absent', () => {
    for (const bad of [
      { ...filledIn, licenseBasis: 'maybe' },
      { ...filledIn, licenseGivenOn: 'yesterday' },
      { ...filledIn, licenseGivenBy: '' },
      { ...filledIn, licenseNote: 'x'.repeat(1001) },
      { ...none, license: {} },
    ]) {
      expect(
        guideEntrySchema.safeParse({ ...guide, source: bad }).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
    const read = packReadSchemas.guideEntrySchema.parse({
      ...guide,
      source: { ...filledIn, licenseBasis: 'shared' },
    });
    expect(read.source!.licenseBasis).toBeUndefined();
  });

  it('marks the game for personal use, in its manifest, only for a page filled in or with none', () => {
    const info = {
      updated: '2026-11-16T10:00:00Z',
      writtenBy: { name: 'Atlas test', version: '0.0.1' },
    };
    const plain = makeGuidesFixturePack();
    expect(isForPersonalUse(plain)).toBe(false);
    expect(describePack(plain, info)).not.toHaveProperty('personalUse');
    const confirmed = makeGuidesFixturePack();
    confirmed.guides[0] = {
      ...confirmed.guides[0]!,
      source: { ...confirmed.guides[0]!.source!, licenseConfirmed: true },
    };
    expect(describePack(confirmed, info)).not.toHaveProperty('personalUse');
    for (const source of [filledIn, none]) {
      const pack = packWith(source);
      const manifest = describePack(pack, info);
      expect(manifest.personalUse).toBe(true);
      expect(manifestSchema.parse(manifest)).toEqual(manifest);
      expect(packDataSchema.safeParse({ ...pack, manifest }).success).toBe(true);
    }
    // Read loosely: anything but `true` reads as absent.
    const read = packReadSchemas.manifestSchema.parse({
      ...describePack(plain, info),
      personalUse: 'yes',
    });
    expect(read.schemaVersion === 2 && read.personalUse).toBeFalsy();
  });
});

describe('the guides a source files a guide under', () => {
  const guide = makeGuidesFixturePack().guides[0]!;

  it('are guide ids, in order, at most twenty, whether or not the pack has them', () => {
    const filed = { ...guide, filedUnder: ['pages:guide:weapons', 'pages:guide:not-read'] };
    expect(guideEntrySchema.parse(filed).filedUnder).toEqual(filed.filedUnder);
    const pack = makeGuidesFixturePack();
    pack.guides[0] = filed;
    expect(packDataSchema.safeParse(pack).success).toBe(true);
    expect(checkPackIntegrity(pack)).toEqual([]);
    for (const bad of [['pages:loc:1'], 'pages:guide:weapons', Array(21).fill('pages:guide:a')]) {
      expect(guideEntrySchema.safeParse({ ...guide, filedUnder: bad }).success).toBe(false);
    }
  });

  it('are read leniently: what cannot be read is left out, and a guide without them reads as before', () => {
    const read = packReadSchemas.guideEntrySchema;
    expect(read.parse({ ...guide, filedUnder: 'weapons' }).filedUnder).toBeUndefined();
    expect(read.parse({ ...guide, filedUnder: ['pages:guide:a'] }).filedUnder).toEqual([
      'pages:guide:a',
    ]);
    expect(read.parse(guide)).toEqual(guide);
    expect(guideEntrySchema.parse(guide)).toEqual(guide);
  });
});

describe('the contents', () => {
  const sections = () => makeGuidesFixturePack().sections!;

  it('holds guides and sections', () => {
    expect(sectionSchema.safeParse(sections()[0]).success).toBe(true);
    expect(sectionSchema.safeParse({ ...sections()[0], items: ['pages:loc:1'] }).success).toBe(
      false,
    );
    expect(sectionSchema.safeParse({ ...sections()[0], title: ' ' }).success).toBe(false);
  });

  it('may say its pages are placed by their links', () => {
    const section = { ...sections()[0]!, placeByLinks: true };
    expect(sectionSchema.parse(section).placeByLinks).toBe(true);
    // Written strictly: only `true`, never another value.
    expect(sectionSchema.safeParse({ ...section, placeByLinks: false }).success).toBe(false);
    expect(sectionSchema.safeParse({ ...section, placeByLinks: 'yes' }).success).toBe(false);
    // Read tolerantly: a value that cannot be read counts as absent.
    const read = packReadSchemas.sectionSchema;
    expect(read.parse(section).placeByLinks).toBe(true);
    expect(read.parse({ ...section, placeByLinks: 'yes' }).placeByLinks).toBeUndefined();
  });

  it('reports unknown items, a section listed twice and a section inside itself', () => {
    const pack = makeGuidesFixturePack();
    pack.sections = [
      { id: 'pages:section:a', title: 'A', items: ['pages:section:b', 'pages:guide:gone'] },
      { id: 'pages:section:b', title: 'B', items: ['pages:section:c', 'pages:section:missing'] },
      { id: 'pages:section:c', title: 'C', items: ['pages:section:b'] },
      { id: 'pages:section:d', title: 'D', items: ['pages:section:c'] },
    ];
    const issues = checkPackIntegrity(pack).map((issue) => `${issue.path}: ${issue.message}`);
    expect(issues).toEqual(
      expect.arrayContaining([
        'sections[0].items[1]: unknown guide pages:guide:gone',
        'sections[1].items[1]: unknown section pages:section:missing',
        'sections[2].items[0]: section pages:section:b is listed by more than one section',
        'sections[3].items[0]: section pages:section:c is listed by more than one section',
      ]),
    );
    pack.sections = [
      { id: 'pages:section:a', title: 'A', items: ['pages:section:b'] },
      { id: 'pages:section:b', title: 'B', items: ['pages:section:a'] },
    ];
    expect(checkPackIntegrity(pack).map((issue) => issue.message)).toEqual([
      'section pages:section:a is inside itself',
      'section pages:section:b is inside itself',
    ]);
  });

  it('lets a guide be in several sections', () => {
    const pack = makeGuidesFixturePack();
    pack.sections![0]!.items.push('pages:guide:bells');
    expect(checkPackIntegrity(pack)).toEqual([]);
  });
});

describe('pictures', () => {
  const picture = () => makeGuidesFixturePack().pictures![0]!;

  it('lives in the pictures folder, as a picture file', () => {
    expect(pictureSchema.safeParse(picture()).success).toBe(true);
    for (const file of [
      'gate.png',
      'pictures/../manifest.json',
      'pictures/sub/gate.png',
      'pictures/gate.svg',
      'pictures/.png',
      'https://example.org/gate.png',
      'pictures/gate.png?x=1',
    ]) {
      expect(pictureSchema.safeParse({ ...picture(), file }).success, file).toBe(false);
    }
    for (const file of [
      'pictures/gate.jpg',
      'pictures/Gate_2.v1.jpeg',
      'pictures/a.webp',
      'pictures/a.gif',
    ]) {
      expect(pictureSchema.safeParse({ ...picture(), file }).success, file).toBe(true);
    }
  });

  it('says whether it may be shared, and nothing else is required', () => {
    const { shareable: _shareable, ...rest } = picture();
    expect(pictureSchema.safeParse(rest).success).toBe(false);
    expect(
      pictureSchema.safeParse({ id: 'pages:picture:x', file: 'pictures/x.png', shareable: true })
        .success,
    ).toBe(true);
  });

  it('reports two pictures with one file, also by case', () => {
    const pack = makeGuidesFixturePack();
    pack.pictures!.push({ ...picture(), id: 'pages:picture:gate-2', file: 'pictures/Gate.PNG' });
    expect(checkPackIntegrity(pack).map((issue) => issue.path)).toEqual(['pictures[1].file']);
  });
});

describe('a picture kept at full size', () => {
  const full = () => ({
    id: 'pages:picture:map-1a',
    file: 'pictures/map-1a.png',
    shareable: false,
    remote: 'https://wiki.example.org/files/Map.png?7c1e',
    shownAt: 'https://wiki.example.org/files/small/240/Map.png?7c1e',
    pageCopy: { file: 'pictures/map-1a.page.png', width: 240, height: 135 },
  });

  it('may name the address it was shown at and a smaller copy for pages', () => {
    expect(pictureSchema.parse(full())).toEqual(full());
    const { height: _height, ...wide } = full().pageCopy;
    expect(pictureSchema.safeParse({ ...full(), pageCopy: wide }).success).toBe(true);
    for (const bad of [
      { shownAt: 'ftp://wiki.example.org/Map.png' },
      { shownAt: 'http://wiki.example.org/Map.png' },
      { pageCopy: { file: 'pictures/sub/map.png', width: 240 } },
      { pageCopy: { file: 'pictures/map.page.png' } },
      { pageCopy: { file: 'pictures/map.page.png', width: 0 } },
      { pageCopy: { ...full().pageCopy, extra: 1 } },
    ]) {
      expect(pictureSchema.safeParse({ ...full(), ...bad }).success, JSON.stringify(bad)).toBe(
        false,
      );
    }
  });

  it('may be a GIF that moves, with a copy for pages of the same type', () => {
    const gif = {
      ...full(),
      file: 'pictures/torch-9k2.gif',
      remote: 'https://wiki.example.org/files/Torch.gif',
      shownAt: 'https://wiki.example.org/files/small/48/Torch.gif',
      pageCopy: { file: 'pictures/torch-9k2.page.gif', width: 48, height: 48 },
    };
    expect(pictureSchema.parse(gif)).toEqual(gif);
    expect(packReadSchemas.pictureSchema.parse(gif)).toEqual(gif);
  });

  it('keeps its copy for pages apart from every picture file', () => {
    const pack = makeGuidesFixturePack();
    pack.pictures!.push(full());
    expect(checkPackIntegrity(pack)).toEqual([]);
    pack.pictures!.push({
      id: 'pages:picture:other',
      file: 'pictures/MAP-1A.page.png',
      shareable: false,
    });
    expect(checkPackIntegrity(pack).map((issue) => issue.path)).toEqual(['pictures[2].file']);
  });

  it('reads leniently: what cannot be read is left out', () => {
    const read = packReadSchemas.pictureSchema;
    const { shownAt: _s, pageCopy: _p, ...plain } = full();
    expect(read.parse({ ...full(), shownAt: 'nope', pageCopy: { width: 'x' } })).toEqual(plain);
    expect(read.parse(full())).toEqual(full());
  });

  it('opens in an app from before the fields (0.11.0), which drops them', () => {
    // Atlas 0.11.0 reads a picture with the schema of its time: this one
    // without the new fields, unknown keys dropped (`z.object`).
    const older = packReadSchemas.pictureSchema.omit({ shownAt: true, pageCopy: true });
    const { shownAt: _s, pageCopy: _p, ...plain } = full();
    expect(older.parse(full())).toEqual(plain);
    const pack = makeGuidesFixturePack();
    pack.pictures!.push(full());
    const read = packDataReadSchema.safeParse(pack);
    expect(read.success).toBe(true);
    expect(read.data!.pictures!.at(-1)).toEqual(full());
  });
});

describe('a video guide', () => {
  const videoPack = () => {
    const base = makeGuidesFixturePack();
    const guide = { ...base.guides[0]!, video: 'pages:video:crossing' };
    return {
      ...base,
      guides: [guide, ...base.guides.slice(1)],
      videos: [
        {
          id: 'pages:video:crossing',
          title: 'The crossing',
          file: 'videos/crossing.mp4',
          bytes: 1000,
          duration: 120,
          chapters: [
            { title: 'Start', start: 0 },
            { title: 'The bridge', start: 60 },
          ],
          source: {
            url: 'https://clips.example.org/watch/crossing',
            site: 'Clips',
            credit: 'Made-up Maker',
            readAt: '2026-11-30',
          },
        },
      ],
    };
  };

  it('is a valid pack: a page that shows a video of videos.json', () => {
    const pack = videoPack();
    expect(packDataSchema.safeParse(pack).error?.issues ?? []).toEqual([]);
    expect(checkPackIntegrity(packDataSchema.parse(pack))).toEqual([]);
  });

  it('has each video kept or saying why not, and its chapters in order', () => {
    const pack = packDataSchema.parse(videoPack());
    const video = pack.videos![0]!;
    const without = { ...video, file: undefined, bytes: undefined };
    expect(checkPackIntegrity({ ...pack, videos: [without] }).length).toBeGreaterThan(0);
    expect(checkPackIntegrity({ ...pack, videos: [{ ...without, notKept: 'tooLarge' }] })).toEqual(
      [],
    );
    const backwards = { ...video, chapters: [...video.chapters!].reverse() };
    expect(checkPackIntegrity({ ...pack, videos: [backwards] }).length).toBeGreaterThan(0);
    // A video no page is the video of is a clip shown in a page's text: no problem.
    expect(
      checkPackIntegrity({ ...pack, guides: pack.guides.map((g) => ({ ...g, video: undefined })) }),
    ).toEqual([]);
  });

  it('names the addresses pages link to a video by, each for one video', () => {
    const pack = videoPack();
    const linked = (pageLinks: unknown) => ({
      ...pack,
      videos: [{ ...pack.videos[0]!, pageLinks }],
    });
    const address = 'https://clips.example.org/watch/crossing';
    expect(packDataSchema.safeParse(linked([address])).success).toBe(true);
    expect(packDataSchema.safeParse(linked([])).success).toBe(false);
    expect(packDataSchema.safeParse(linked(['javascript:alert(1)'])).success).toBe(false);
    // Read by an app that does not take them: left out, and the video is still read.
    expect(packDataReadSchema.parse(linked('not a list')).videos?.[0]?.pageLinks).toBeUndefined();
    const parsed = packDataSchema.parse(linked([address]));
    const other = { ...parsed.videos![0]!, id: 'pages:video:other', file: 'videos/other.mp4' };
    expect(checkPackIntegrity({ ...parsed, videos: [...parsed.videos!, other] })).toEqual([
      expect.objectContaining({ path: 'videos[1].pageLinks[0]' }),
    ]);
  });

  it('keeps its files in videos/, as MP4', () => {
    const pack = videoPack();
    const bad = { ...pack, videos: [{ ...pack.videos[0]!, file: 'videos/../x.mp4' }] };
    expect(packDataSchema.safeParse(bad).success).toBe(false);
    const webm = { ...pack, videos: [{ ...pack.videos[0]!, file: 'videos/crossing.webm' }] };
    expect(packDataSchema.safeParse(webm).success).toBe(false);
  });

  it('marks captions its site made itself as automatic', () => {
    const pack = videoPack();
    const withCaptions = (automatic: unknown) => ({
      ...pack,
      videos: [
        {
          ...pack.videos[0]!,
          subtitles: [
            { file: 'videos/crossing.en.vtt', language: 'en', automatic },
            { file: 'videos/crossing.de.vtt', language: 'de' },
          ],
        },
      ],
    });
    const read = packDataSchema.parse(withCaptions(true));
    expect(read.videos![0]!.subtitles).toEqual([
      { file: 'videos/crossing.en.vtt', language: 'en', automatic: true },
      { file: 'videos/crossing.de.vtt', language: 'de' },
    ]);
    expect(packDataSchema.safeParse(withCaptions('yes')).success).toBe(false);
    // An app reading a value it cannot read shows the captions as the others.
    expect(packDataReadSchema.parse(withCaptions('yes')).videos![0]!.subtitles![0]).toEqual({
      file: 'videos/crossing.en.vtt',
      language: 'en',
    });
  });
});
