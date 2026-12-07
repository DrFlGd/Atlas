import { describe, expect, it } from 'vitest';
import { checkSiteRules, parseSiteRules } from './siteRules';
import {
  NO_SUGGESTIONS,
  SETUP_EXCLUDE,
  checkSuggestions,
  setupAnswersFrom,
  setupInclude,
  setupPageOf,
  setupProblems,
  setupRules,
  setupRulesText,
  setupSiteId,
  setupSteps,
  siteLookReader,
  type SiteSuggestions,
} from './siteSetup';

const TODAY = new Date('2026-12-07T12:00:00Z');

const suggested: SiteSuggestions = {
  ...NO_SUGGESTIONS,
  type: 'guide',
  siteName: 'Lantern Guides',
  game: 'Lantern Quest',
  title: { selector: 'article h1.title', text: 'Chapter 1' },
  titleEnd: ' | Lantern Guides',
  content: [
    { selector: 'main article', words: 900, sample: 'The first chapter begins…' },
    { selector: 'main', words: 1100, sample: 'Menu The first chapter…' },
  ],
  menus: [{ selector: 'nav.chapters a', links: 12, sample: ['Chapter 1', 'Chapter 2'] }],
  next: 'a[rel="next"]',
  leaveOut: [{ selector: '.share-buttons', says: 'Buttons to share the page' }],
  pictureHosts: [
    { host: 'img.lantern.example', pictures: 8 },
    { host: 'lantern.example', pictures: 1 },
  ],
  licence: { known: 'CC BY-SA 4.0', stated: 'footer .licence', words: 'Text under CC BY-SA 4.0' },
  pace: { pauseMs: 2000, concurrency: 1 },
};

describe('setupSiteId and setupInclude', () => {
  it('makes an id from the host', () => {
    expect(setupSiteId('wiki.example.org')).toBe('wiki-example-org');
    expect(setupSiteId('a.b')).toBe('a-b');
    expect(setupSiteId(`${'long-'.repeat(20)}example.org`).length).toBeLessThanOrEqual(40);
  });

  it('takes the first folder of the address, or every page', () => {
    expect(setupInclude('https://example.org/wiki/Swords')).toEqual(['/wiki', '/wiki/**']);
    expect(setupInclude('https://example.org/')).toEqual(['/**']);
    expect(setupInclude('https://example.org/about')).toEqual(['/**']);
  });
});

describe('checkSuggestions', () => {
  it('keeps what is in shape and leaves out the rest', () => {
    const checked = checkSuggestions({
      ...suggested,
      content: [
        { selector: 'main', words: 3, sample: '  lots\n of   space ' },
        { selector: 'a:hover', words: 3, sample: 'a state' },
      ],
      pictureHosts: 'not a list',
      pace: { pauseMs: -1, concurrency: 0 },
    });
    // One entry out of shape leaves the list out, as the app cannot tell which.
    expect(checked?.content).toEqual([]);
    expect(checked?.pictureHosts).toEqual([]);
    expect(checked?.pace).toEqual({ pauseMs: 1000, concurrency: 1 });
    expect(checked?.siteName).toBe('Lantern Guides');
  });

  it('cuts samples and refuses what is no object', () => {
    const checked = checkSuggestions({
      ...suggested,
      content: [{ selector: 'main', words: 3, sample: 'word '.repeat(100) }],
    });
    expect(checked?.content[0]?.sample.length).toBeLessThanOrEqual(160);
    expect(checkSuggestions(null)).toBeNull();
    expect(checkSuggestions('text')).toBeNull();
  });

  it('keeps only a licence the format knows', () => {
    const checked = checkSuggestions({
      ...suggested,
      licence: { known: 'Some licence', stated: null, words: 'Some licence' },
    });
    expect(checked?.licence).toEqual({ known: null, stated: null, words: 'Some licence' });
  });
});

describe('setupAnswersFrom', () => {
  it('takes the likeliest choices', () => {
    const answers = setupAnswersFrom('https://www.lantern.example/guide/one', suggested);
    expect(answers).toMatchObject({
      type: 'guide',
      reader: 'rules',
      siteName: 'Lantern Guides',
      game: 'Lantern Quest',
      ways: ['fetch', 'window', 'browse'],
      content: 'main article',
      title: 'article h1.title',
      contents: 'menu',
      menu: 'nav.chapters a',
      include: ['/guide', '/guide/**'],
      remove: ['.share-buttons'],
      pauseMs: 2000,
      concurrency: 1,
      // The site's own host is no other host.
      pictureHosts: ['img.lantern.example'],
      licence: 'ask',
      licenceName: 'CC BY-SA 4.0',
      licenceStated: 'footer .licence',
    });
  });

  it('reads in a window first for a page written by scripts, or one that showed a check', () => {
    expect(setupAnswersFrom('https://a.example/', { ...suggested, scripted: true }).ways[0]).toBe(
      'window',
    );
    expect(setupAnswersFrom('https://a.example/', suggested, true).ways[0]).toBe('window');
  });

  it('answers from the address alone without suggestions', () => {
    const answers = setupAnswersFrom('https://guides.example.org/', null);
    expect(answers).toMatchObject({
      type: 'wiki',
      reader: 'rules',
      siteName: 'guides.example.org',
      game: '',
      content: '',
      contents: 'links',
      exclude: [...SETUP_EXCLUDE],
      pauseMs: 1000,
      concurrency: 1,
    });
  });
});

describe('setupProblems and setupSteps', () => {
  it('asks for what the file cannot do without', () => {
    const answers = setupAnswersFrom('https://guides.example.org/', null);
    expect(setupProblems(answers).map((p) => p.step)).toEqual(['game', 'text']);
    expect(setupProblems({ ...answers, game: 'G', content: 'main' })).toEqual([]);
  });

  it('says a map needs a file written by hand', () => {
    const answers = { ...setupAnswersFrom('https://a.example/', suggested), type: 'map' as const };
    expect(setupProblems(answers)[0]).toMatchObject({ step: 'what' });
  });

  it('checks patterns, selectors, hosts and the pace', () => {
    const answers = {
      ...setupAnswersFrom('https://a.example/', suggested),
      include: ['wiki/**'],
      remove: ['a:hover'],
      pictureHosts: ['https://img.example'],
      pauseMs: -5,
      concurrency: 0,
    };
    expect(setupProblems(answers).map((p) => p.step)).toEqual([
      'pages',
      'leaveOut',
      'pace',
      'pace',
      'pictures',
    ]);
  });

  it('asks for the next link of a guide read from page to page', () => {
    const answers = {
      ...setupAnswersFrom('https://a.example/', suggested),
      contents: 'links' as const,
      next: '',
    };
    expect(setupProblems(answers)).toEqual([
      { step: 'pages', message: expect.stringContaining('next page') as string },
    ]);
  });

  it('skips where things are for a reader of the importer’s own', () => {
    expect(setupSteps({ reader: 'rules' })).toContain('text');
    expect(setupSteps({ reader: 'example-engine' })).toEqual([
      'what',
      'game',
      'how',
      'pace',
      'pictures',
      'licence',
      'check',
    ]);
  });
});

describe('setupRules', () => {
  it('makes a guide file the format takes', () => {
    const answers = setupAnswersFrom('https://www.lantern.example/guide/one?x=1', suggested);
    const rules = setupRules(answers, TODAY);
    expect(checkSiteRules(rules)).toMatchObject({ ok: true });
    expect(rules).toEqual({
      format: 'atlas-site-rules',
      version: 1,
      site: {
        id: 'lantern-example',
        name: 'Lantern Guides',
        game: 'Lantern Quest',
        hosts: ['lantern.example'],
        licence: { ask: true },
        about: {
          by: 'Set up this site',
          on: '2026-12-07',
          checked: 'the answers to its questions, on a page opened in the app’s window',
        },
      },
      parts: [
        {
          type: 'guide',
          reader: 'rules',
          start: '/guide/one?x=1',
          pages: { include: ['/guide', '/guide/**'], exclude: [...SETUP_EXCLUDE] },
          contents: { from: 'menu', links: 'nav.chapters a' },
          order: { from: 'menu' },
          pagesInOrder: true,
          article: {
            content: 'main article',
            title: 'article h1.title',
            titleEnd: ' | Lantern Guides',
            remove: ['.share-buttons'],
          },
          reading: { ways: ['fetch', 'window', 'browse'], pauseMs: 2000, concurrency: 1 },
          pictures: { hosts: ['img.lantern.example'] },
          licence: { ask: true, stated: 'footer .licence' },
        },
      ],
    });
  });

  it('makes a wiki file read from a sitemap or from link to link', () => {
    const base = {
      ...setupAnswersFrom('https://wiki.example.org/', null),
      game: 'Example Game',
      content: '#content',
      exclude: [],
    };
    const fromMap = setupRules({ ...base, contents: 'sitemap', sitemap: '/maps/pages.xml' }, TODAY);
    expect(checkSiteRules(fromMap)).toMatchObject({ ok: true });
    expect((fromMap.parts as Record<string, unknown>[])[0]).toMatchObject({
      type: 'wiki',
      start: '/',
      pages: { include: ['/**'] },
      contents: { from: 'sitemap', address: '/maps/pages.xml' },
      article: { content: '#content' },
    });
    const byLinks = setupRules({ ...base, follow: false }, TODAY);
    expect(checkSiteRules(byLinks)).toMatchObject({ ok: true });
    expect((byLinks.parts as Record<string, unknown>[])[0]).toMatchObject({
      contents: { from: 'links', follow: false },
    });
    // The default sitemap is not written.
    const plain = setupRules({ ...base, contents: 'sitemap' }, TODAY);
    expect((plain.parts as Record<string, unknown>[])[0]).toMatchObject({
      contents: { from: 'sitemap' },
    });
  });

  it('makes a file for a reader of the importer’s own, with no selectors', () => {
    const answers = {
      ...setupAnswersFrom('https://wiki.example.org/wiki/Main_Page', {
        ...suggested,
        type: 'wiki',
        reader: { name: 'example-engine', says: 'an example engine' },
      }),
      licence: 'known' as const,
      licenceName: 'CC BY-SA 4.0',
    };
    const rules = setupRules(answers, TODAY);
    expect(checkSiteRules(rules)).toMatchObject({ ok: true });
    expect((rules.site as Record<string, unknown>).licence).toEqual({ known: 'CC BY-SA 4.0' });
    expect(rules.parts).toEqual([
      {
        type: 'wiki',
        reader: 'example-engine',
        reading: { ways: ['fetch', 'window', 'browse'], pauseMs: 2000, concurrency: 1 },
        // On another host than the site's, here.
        pictures: { hosts: ['img.lantern.example', 'lantern.example'] },
      },
    ]);
  });

  it('records no licence when asked to', () => {
    const answers = {
      ...setupAnswersFrom('https://a.example/', suggested),
      licence: 'blank' as const,
    };
    expect((setupRules(answers, TODAY).site as Record<string, unknown>).licence).toEqual({
      blank: true,
    });
  });

  it('gives text the format reads back', () => {
    const text = setupRulesText(
      setupAnswersFrom('https://www.lantern.example/guide/one', suggested),
    );
    expect(text.endsWith('\n')).toBe(true);
    expect(parseSiteRules(text)).toMatchObject({ ok: true });
  });
});

describe('the window’s reader', () => {
  it('is a function’s source, with and without picking', () => {
    for (const pick of [false, true]) {
      const source = siteLookReader(pick);
      expect(source.startsWith('() => {')).toBe(true);
      // It parses as JavaScript (it is not run here: there is no page).
      // eslint-disable-next-line @typescript-eslint/no-implied-eval -- parsed only, never called
      expect(() => new Function(`return (${source});`)).not.toThrow();
      expect(source).toContain(`const PICK = ${pick ? 'true' : 'false'};`);
    }
  });

  it('reads back what it gives', () => {
    expect(setupPageOf({ url: 'https://a.example/', html: '<p>x</p>' })).toEqual({
      url: 'https://a.example/',
      html: '<p>x</p>',
    });
    expect(
      setupPageOf({
        url: 'https://a.example/',
        html: '',
        picked: ['main > p', 'a:hover', 3, 'main'],
      }),
    ).toEqual({ url: 'https://a.example/', html: '', picked: ['main > p', 'main'] });
    expect(setupPageOf({ url: 1, html: '' })).toBeNull();
    expect(setupPageOf(null)).toBeNull();
  });
});
