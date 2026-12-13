import { parseSiteRules } from '@atlas/importer-api';
import { describe, expect, it } from 'vitest';
import {
  PERMISSION_SET,
  compareWithShipped,
  licenceInForm,
  licenceWith,
  ownNameOfKey,
  problemIsFor,
  putBackText,
  readRulesForm,
  sameValue,
  setInText,
  setSettingInText,
  valueInWords,
  waysWith,
  type FormGroup,
  type Setting,
} from './rulesForm';
import { WAY_NAMES } from './siteRules';

/** A made-up shipped file for a made-up wiki read by a made-up built-in reader. */
const SHIPPED = {
  format: 'atlas-site-rules',
  version: 1,
  site: {
    id: 'saltmarsh-wiki',
    name: 'Saltmarsh Wiki',
    game: 'Saltmarsh',
    hosts: ['wiki.example.org'],
    notice: 'The made-up wiki asks for five seconds between pages.',
  },
  parts: [
    {
      type: 'wiki',
      reader: 'example-engine',
      reading: { ways: ['fetch', 'browse'], pause: 5 },
      options: { '20': 'a number-like key', api: '/made-up/api' },
      layout: { leaveOut: ['div.made-up-box'], pageWidth: 'wide' },
    },
  ],
  notes: 'Made up for a test.',
};

const text = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const SHIPPED_TEXT = text(SHIPPED);

/** A made-up reader's defaults. */
const DEFAULTS = {
  format: 'atlas-site-rules',
  version: 1,
  readerDefaults: {
    reader: 'example-engine',
    reading: { ways: ['fetch', 'window', 'browse'] },
    licence: { ask: true },
  },
};

function read(of: string) {
  const form = readRulesForm(of);
  if (!form.ok) throw new Error(form.why);
  return form;
}

const settingOf = (of: string, field: string): { group: FormGroup; setting: Setting } => {
  for (const group of read(of).groups) {
    const setting = group.settings.find((one) => one.field === field);
    if (setting) return { group, setting };
  }
  throw new Error(`No setting ${field}`);
};

describe('reading a file into settings', () => {
  it('reads a site file into the site, each part and the file, with their values', () => {
    const form = read(SHIPPED_TEXT);
    expect(form.shape).toBe('site');
    expect(form.key).toBe('site:saltmarsh-wiki');
    expect(form.groups.map((group) => group.title)).toEqual([
      'The site',
      'Part 1: a wiki, read by the reader “example-engine”',
      'The file',
    ]);
    const values = Object.fromEntries(
      form.groups.flatMap((group) => group.settings.map((s) => [s.field, s.value])),
    );
    expect(values['site.name']).toBe('Saltmarsh Wiki');
    expect(values['parts[0].reading.ways']).toEqual(['fetch', 'browse']);
    expect(values['parts[0].reading.pause']).toBe(5);
    expect(values['parts[0].layout.pageWidth']).toBe('wide');
    expect(values['parts[0].menu.from']).toBeUndefined();
    expect(values.notes).toBe('Made up for a test.');
    // What only the JSON view shows, in words.
    expect(form.groups[0]!.also).toEqual(['the site’s id', 'the game', 'the site’s hosts']);
    expect(form.groups[1]!.also).toEqual([
      'settings only its reader understands',
      'which blocks are laid out how',
    ]);
  });

  it('takes the allowed values of each choice from the format', () => {
    const { setting } = settingOf(SHIPPED_TEXT, 'parts[0].menu.from');
    expect(
      setting.control.type === 'choice' && setting.control.options.map((o) => o.value),
    ).toEqual(['both', 'main', 'side', 'top']);
    const width = settingOf(SHIPPED_TEXT, 'parts[0].layout.pageWidth').setting;
    expect(width.control.type === 'choice' && width.control.options.map((o) => o.value)).toEqual([
      'reading',
      'wide',
      'full',
      'site',
    ]);
    const pause = settingOf(SHIPPED_TEXT, 'parts[0].reading.pause').setting;
    expect(pause.control).toEqual({
      type: 'pause',
      min: 1,
      max: 60,
      unset: 'Not set: the pause in milliseconds, or the reader’s defaults',
    });
    // The width of the site's own pages: whole pixels, measured when the file gives none.
    const site = settingOf(SHIPPED_TEXT, 'parts[0].layout.siteWidth').setting;
    expect(site.control).toEqual({
      type: 'number',
      min: 320,
      max: 3840,
      unit: 'pixels',
      unset: 'Not set: as measured on the pages',
    });
    expect(valueInWords(site, 1012, WAY_NAMES)).toBe('1,012 pixels');
    expect(valueInWords(site, undefined, WAY_NAMES)).toBe('not set (as measured on the pages)');
  });

  it('reads a reader’s defaults into one group, and says why it cannot read other texts', () => {
    const form = read(text(DEFAULTS));
    expect(form.shape).toBe('defaults');
    expect(form.key).toBe('reader:example-engine');
    expect(form.groups.map((group) => group.title)).toEqual([
      'The defaults of the reader “example-engine”',
      'The file',
    ]);
    expect(readRulesForm('{"format": ')).toMatchObject({ ok: false });
    const refusal = readRulesForm(
      text({ format: 'atlas-site-rules', version: 1, refusal: { id: 'quiet-farm' } }),
    );
    expect(refusal.ok).toBe(false);
    expect(!refusal.ok && refusal.why).toMatch(/refusal file .* JSON view/u);
    expect(readRulesForm('[1, 2]')).toMatchObject({ ok: false });
  });
});

describe('writing one setting back into the text', () => {
  it('changes only that field, keeping every other field, its order and its layout', () => {
    const changed = setInText(SHIPPED_TEXT, ['parts', 0, 'reading', 'pause'], 8, 2);
    expect(changed).toBe(SHIPPED_TEXT.replace('"pause": 5', '"pause": 8'));
    // A key that looks like a number keeps its place, as it would not through JSON.parse.
    expect(changed.indexOf('"20"')).toBeGreaterThan(changed.indexOf('"options"'));
    expect(changed.indexOf('"20"')).toBeLessThan(changed.indexOf('"api"'));
    expect(parseSiteRules(changed).ok).toBe(true);
  });

  it('adds a field at the end of its object, and makes the objects around it, as the editor lays files out', () => {
    const added = setInText(SHIPPED_TEXT, ['parts', 0, 'menu', 'from'], 'both', 2);
    const value = JSON.parse(added) as typeof SHIPPED & { parts: { menu: unknown }[] };
    expect(value.parts[0]!.menu).toEqual({ from: 'both' });
    expect(Object.keys(value.parts[0]!)).toEqual([
      'type',
      'reader',
      'reading',
      'options',
      'layout',
      'menu',
    ]);
    expect(added).toContain(
      '      "layout": {\n        "leaveOut": [\n          "div.made-up-box"\n        ],\n        "pageWidth": "wide"\n      },\n      "menu": {\n        "from": "both"\n      }\n    }\n  ],',
    );
    expect(added).toBe(text(value));
  });

  it('takes a field out with its comma, and an object it leaves empty, but never the group', () => {
    const withMenu = setInText(SHIPPED_TEXT, ['parts', 0, 'menu', 'from'], 'both', 2);
    expect(setInText(withMenu, ['parts', 0, 'menu', 'from'], undefined, 2)).toBe(SHIPPED_TEXT);
    const noWidth = setInText(SHIPPED_TEXT, ['parts', 0, 'layout', 'pageWidth'], undefined, 2);
    expect(JSON.parse(noWidth)).toMatchObject({
      parts: [{ layout: { leaveOut: ['div.made-up-box'] } }],
    });
    const noNotes = setInText(SHIPPED_TEXT, ['notes'], undefined, 0);
    expect(noNotes).toBe(text({ ...SHIPPED, notes: undefined }));
    // The first field of an object, and the only one.
    const one = '{\n  "a": {\n    "b": 1\n  },\n  "c": 2\n}\n';
    expect(setInText(one, ['a', 'b'], undefined, 1)).toBe('{\n  "a": {},\n  "c": 2\n}\n');
    expect(setInText(one, ['a', 'b'], undefined, 0)).toBe('{\n  "c": 2\n}\n');
  });

  it('keeps a file written on one line on one line, and leaves a text that is not JSON as it is', () => {
    const line = JSON.stringify(DEFAULTS);
    const changed = setInText(line, ['readerDefaults', 'reading', 'pause'], 3, 1);
    expect(changed).not.toContain('\n');
    expect(JSON.parse(changed)).toMatchObject({
      readerDefaults: { reading: { ways: ['fetch', 'window', 'browse'], pause: 3 } },
    });
    expect(setInText('{"a": ', ['a'], 1)).toBe('{"a": ');
  });

  it('ticks and unticks ways in the order the file gives them', () => {
    expect(waysWith(['browse', 'fetch'], 'window', true)).toEqual(['browse', 'fetch', 'window']);
    expect(waysWith(['browse', 'fetch'], 'browse', false)).toEqual(['fetch']);
    expect(waysWith(['fetch'], 'fetch', true)).toEqual(['fetch']);
  });

  it('changes the form of a licence block, keeping what the new form takes', () => {
    expect(
      licenceInForm({ ask: true, stated: '.made-up-licence', credit: 'A. Writer' }, 'blank'),
    ).toEqual({
      blank: true,
      credit: 'A. Writer',
    });
    expect(licenceInForm({ blank: true }, 'known')).toEqual({ known: '' });
    expect(licenceInForm({ permission: 'Asked by mail', from: 'A. Owner' }, 'permission')).toEqual({
      permission: 'Asked by mail',
      from: 'A. Owner',
    });
    expect(licenceInForm({ ask: true }, null)).toBeUndefined();
    expect(licenceWith({ permission: 'Asked', note: 'n' }, 'note', '')).toEqual({
      permission: 'Asked',
    });
    expect(licenceWith({ permission: 'Asked' }, 'permission', '')).toEqual({ permission: '' });
  });
});

describe('addresses the app keeps off, and a permission from the site', () => {
  it('offers a list of addresses for a part and for the defaults, and a permission for a part only', () => {
    const keepOff = settingOf(SHIPPED_TEXT, 'parts[0].reading.keepOff').setting;
    expect(keepOff.label).toBe('Addresses this app never opens on its own');
    expect(keepOff.control).toEqual({
      type: 'list',
      add: 'Add an address',
      placeholder: '/private/',
    });
    const permission = read(SHIPPED_TEXT)
      .groups[1]!.settings.filter((one) => one.within === PERMISSION_SET)
      .map((one) => [one.field, one.label]);
    expect(permission).toEqual([
      ['parts[0].reading.permission.from', 'Who gave it'],
      ['parts[0].reading.permission.on', 'When it was given'],
      ['parts[0].reading.permission.allows', 'Addresses it lets this app read by itself'],
    ]);
    expect(PERMISSION_SET).toEqual({
      title: 'Permission from the site',
      hint: 'Fill this in only when the site has told you that this app may read these addresses by itself. Name who said so and when.',
    });
    const defaults = read(text(DEFAULTS)).groups[0]!.settings.map((one) => one.field);
    expect(defaults).toContain('readerDefaults.reading.keepOff');
    expect(defaults.some((field) => field.includes('permission'))).toBe(false);
  });

  it('writes them into the file, which the checker then takes', () => {
    let next = setInText(SHIPPED_TEXT, ['parts', 0, 'reading', 'keepOff'], ['/tools/'], 2);
    next = setInText(next, ['parts', 0, 'reading', 'permission', 'from'], 'The editors', 2);
    // Half filled in: the checker names what the permission still misses.
    const half = parseSiteRules(next);
    expect(half.ok ? [] : half.problems.map((p) => p.field)).toEqual([
      'parts[0].reading.permission.on',
      'parts[0].reading.permission.allows',
    ]);
    next = setInText(next, ['parts', 0, 'reading', 'permission', 'on'], '2026-11-02', 2);
    next = setInText(next, ['parts', 0, 'reading', 'permission', 'allows'], ['/archive/'], 2);
    expect(parseSiteRules(next).ok).toBe(true);
    expect(JSON.parse(next)).toMatchObject({
      parts: [
        {
          reading: {
            ways: ['fetch', 'browse'],
            pause: 5,
            keepOff: ['/tools/'],
            permission: { from: 'The editors', on: '2026-11-02', allows: ['/archive/'] },
          },
        },
      ],
    });
    const { setting } = settingOf(next, 'parts[0].reading.permission.allows');
    expect(valueInWords(setting, ['/archive/'], WAY_NAMES)).toBe('/archive/');
    // Taken out field by field, the permission goes with its last field.
    for (const key of ['from', 'on', 'allows']) {
      next = setInText(next, ['parts', 0, 'reading', 'permission', key], undefined, 2);
    }
    expect((JSON.parse(next) as { parts: { reading: unknown }[] }).parts[0]!.reading).toEqual({
      ways: ['fetch', 'browse'],
      pause: 5,
      keepOff: ['/tools/'],
    });
  });
});

describe('the pace of pictures, the waits and the limits of a session', () => {
  it('offers each as a number within the format’s bounds, and writes it where the checker takes it', () => {
    const fields = [
      ['parts[0].reading.waitSeconds', 30, 900],
      ['parts[0].reading.stopAfterNoData', 1, 20],
      ['parts[0].reading.windowPauseMs', 0, Number.MAX_SAFE_INTEGER],
      ['parts[0].pictures.pauseMs', 0, Number.MAX_SAFE_INTEGER],
      ['parts[0].pictures.concurrency', 1, 32],
      ['parts[0].pages.limits.linksAway', 0, 20],
      ['parts[0].pages.limits.pagesPerSession', 1, 100_000],
      ['parts[0].pages.limits.linksPerPage', 1, 1000],
      ['parts[0].article.minWords', 1, 10_000],
    ] as const;
    for (const [field, min, max] of fields) {
      const { setting } = settingOf(SHIPPED_TEXT, field);
      expect(setting.control, field).toMatchObject({ type: 'number', min, max });
      expect(setting.value, field).toBeUndefined();
    }
    let next = SHIPPED_TEXT;
    for (const [path, value] of [
      [['parts', 0, 'reading', 'waitSeconds'], 120],
      [['parts', 0, 'reading', 'stopAfterNoData'], 3],
      [['parts', 0, 'pictures', 'pauseMs'], 500],
      [['parts', 0, 'pictures', 'concurrency'], 2],
      [['parts', 0, 'pages', 'limits', 'linksAway'], 1],
      [['parts', 0, 'article', 'minWords'], 30],
    ] as const) {
      next = setInText(next, path, value, 2);
    }
    expect(parseSiteRules(next).ok).toBe(true);
    expect(JSON.parse(next)).toMatchObject({
      parts: [
        {
          reading: { waitSeconds: 120, stopAfterNoData: 3 },
          pictures: { pauseMs: 500, concurrency: 2 },
          pages: { limits: { linksAway: 1 } },
          article: { minWords: 30 },
        },
      ],
    });
    // What the settings show is not listed as set elsewhere.
    const part = read(next).groups.find((group) => group.kind === 'part')!;
    expect(part.also).not.toContain('which addresses are pages');
    expect(part.also).not.toContain('how pictures are found');
    expect(part.also).not.toContain('where a page’s text is');
    // A map part has no limits of pages.
    const map = text({
      ...SHIPPED,
      parts: [{ type: 'map', reader: 'example-maps', reading: { ways: ['window'] } }],
    });
    expect(() => settingOf(map, 'parts[0].pages.limits.linksAway')).toThrow();
    expect(settingOf(map, 'parts[0].pictures.concurrency').setting.control).toMatchObject({
      type: 'number',
    });
  });
});

describe('against the shipped file', () => {
  const COPY = setInText(
    setInText(SHIPPED_TEXT, ['parts', 0, 'reading', 'pause'], 8, 2),
    ['parts', 0, 'reading', 'ways'],
    ['browse'],
    2,
  );

  it('marks each setting that differs, with the shipped value in words', () => {
    const form = read(COPY);
    const compared = compareWithShipped(form, SHIPPED);
    const changed = [...compared].filter(([, one]) => one.changed).map(([field]) => field);
    expect(changed).toEqual(['parts[0].reading.ways', 'parts[0].reading.pause']);
    expect(compared.get('parts[0].reading.pause')!.shipped).toBe(5);
    const { setting: ways } = settingOf(COPY, 'parts[0].reading.ways');
    expect(valueInWords(ways, compared.get(ways.field)!.shipped, WAY_NAMES)).toBe(
      'By itself, As I browse',
    );
    const { setting: pause } = settingOf(COPY, 'parts[0].reading.pause');
    expect(valueInWords(pause, 5, WAY_NAMES)).toBe('5 seconds');
    expect(valueInWords(pause, undefined, WAY_NAMES)).toBe(
      'not set (the pause in milliseconds, or the reader’s defaults)',
    );
    const { setting: from } = settingOf(COPY, 'parts[0].menu.from');
    expect(valueInWords(from, undefined, WAY_NAMES)).toBe('not set (the side menu only)');
    // A file of another shape has nothing to compare.
    expect(compareWithShipped(form, DEFAULTS).size).toBe(0);
  });

  it('puts one setting back, and only that one', () => {
    const form = read(COPY);
    const compared = compareWithShipped(form, SHIPPED);
    const { group, setting } = settingOf(COPY, 'parts[0].reading.pause');
    const back = putBackText(COPY, group, setting, compared.get(setting.field)!);
    expect(JSON.parse(back)).toMatchObject({
      parts: [{ reading: { ways: ['browse'], pause: 5 } }],
    });
    const again = compareWithShipped(read(back), SHIPPED);
    expect([...again].filter(([, one]) => one.changed).map(([field]) => field)).toEqual([
      'parts[0].reading.ways',
    ]);
    // A setting the shipped file does not have is taken out, with the object it leaves empty.
    const withMenu = setInText(back, ['parts', 0, 'menu', 'from'], 'main', 2);
    const menu = settingOf(withMenu, 'parts[0].menu.from');
    const shipped = compareWithShipped(read(withMenu), SHIPPED).get('parts[0].menu.from')!;
    expect(shipped).toEqual({ shipped: undefined, changed: true });
    expect(putBackText(withMenu, menu.group, menu.setting, shipped)).toBe(back);
  });

  it('finds each part of a copy in the shipped file by its type and reader', () => {
    const two = {
      ...SHIPPED,
      parts: [
        { type: 'map', reader: 'example-maps', reading: { ways: ['browse'] } },
        { ...SHIPPED.parts[0], reading: { ways: ['fetch', 'browse'], pause: 5 } },
      ],
    };
    const compared = compareWithShipped(read(text(two)), SHIPPED);
    expect(compared.has('parts[0].reading.ways')).toBe(false);
    expect(compared.get('parts[1].reading.pause')).toEqual({ shipped: 5, changed: false });
  });

  it('counts the order of an object’s fields as no change, and the order of a list as one', () => {
    expect(sameValue({ ask: true, credit: 'A' }, { credit: 'A', ask: true })).toBe(true);
    expect(sameValue(['fetch', 'browse'], ['browse', 'fetch'])).toBe(false);
    expect(sameValue(undefined, undefined)).toBe(true);
  });

  it('names the file of the person’s a key is kept under, and puts each problem beside its setting', () => {
    expect(ownNameOfKey('site:saltmarsh-wiki')).toBe('saltmarsh-wiki.atlas-site.json');
    expect(ownNameOfKey('reader:example-engine')).toBe('example-engine.reader.atlas-site.json');
    expect(ownNameOfKey('refused:quiet-farm')).toBeNull();
    const { setting } = settingOf(COPY, 'parts[0].reading.ways');
    expect(problemIsFor(setting, 'parts[0].reading.ways[1]')).toBe(true);
    expect(problemIsFor(setting, 'parts[0].reading')).toBe(true);
    expect(problemIsFor(setting, 'parts[0].reading.pause')).toBe(false);
    expect(problemIsFor(setting, null)).toBe(false);
  });
});

describe('the Offline site of a part that keeps one', () => {
  /** A made-up guide site that keeps an offline copy, as shipped (every page kept). */
  const GUIDES = {
    format: 'atlas-site-rules',
    version: 1,
    minor: 2,
    site: { id: 'lantern-builds', name: 'Lantern Builds', hosts: ['builds.example.org'] },
    parts: [
      {
        type: 'guide',
        reader: 'rules',
        start: '/{game}',
        pages: { include: ['/{game}/guides/*'] },
        contents: { from: 'links' },
        order: { from: 'menu' },
        article: { content: '#guide-text' },
        reading: { ways: ['window', 'browse'] },
        offline: { scripts: true, hosts: ['files.example.org'], everyPage: true },
      },
    ],
  };

  it('offers the switch to keep every page only where the part keeps a copy', () => {
    const { setting } = settingOf(text(GUIDES), 'parts[0].offline.everyPage');
    expect(setting.value).toBe(true);
    expect(setting.within?.title).toBe('Offline site');
    expect(setting.control.type).toBe('yesNo');
    expect(() => settingOf(SHIPPED_TEXT, 'parts[0].offline.everyPage')).toThrow();
  });

  it('says the minor version the switch needs, and shows the shipped value to put back', () => {
    const plain = structuredClone(GUIDES) as Record<string, unknown> & typeof GUIDES;
    delete (plain as { minor?: number }).minor;
    delete (plain.parts[0]!.offline as { everyPage?: boolean }).everyPage;
    const before = text(plain);
    expect(parseSiteRules(before).ok).toBe(true);
    const { group, setting } = settingOf(before, 'parts[0].offline.everyPage');
    // Turned on, the file says "minor": 2, which the checker needs; nothing else changes.
    const on = setSettingInText(before, setting, true, group.base.length);
    expect(parseSiteRules(on).ok).toBe(true);
    expect(JSON.parse(on)).toEqual({
      ...plain,
      minor: 2,
      parts: [{ ...plain.parts[0], offline: { ...plain.parts[0]!.offline, everyPage: true } }],
    });
    // Against the shipped file it differs when turned off, and goes back to the shipped value.
    const off = setSettingInText(text(GUIDES), setting, false, group.base.length);
    const compared = compareWithShipped(read(off), GUIDES).get('parts[0].offline.everyPage')!;
    expect(compared).toEqual({ shipped: true, changed: true });
    const back = putBackText(off, group, setting, compared);
    expect(JSON.parse(back)).toEqual(GUIDES);
  });
});
