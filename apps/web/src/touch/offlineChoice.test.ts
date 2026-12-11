import { NO_OWN_PAGES, type GuideEntry } from '@atlas/schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { useGuideLinks } from '../state/guideLinks';
import { guideSourcesOf, useGuideSources } from '../state/guideSources';
import {
  coveredByApp,
  inOrder,
  overlaps,
  placeOf,
  readerArea,
  canShowInReader,
} from '../state/offlineView';
import { useOwnPages } from '../state/ownPages';
import type { LoadedGame } from '../state/store';
import { NOT_HELD, offlineAskOf } from './offlineChoice';

/**
 * What "Offline site" asks a game's offline copy for, for each view of the
 * reader: a made-up guide site of a made-up game (Lantern Quest, at
 * builds.example.org), with a home page, a section led by its own page and
 * a section of pages with none.
 */

const SITE = 'https://builds.example.org/lq';

const page = (local: string, title: string, path: string | null, order: number): GuideEntry => ({
  id: `lq:guide:${local}`,
  title,
  body: 'Text.',
  locationIds: [],
  order,
  ...(path === null
    ? {}
    : {
        source: {
          url: `${SITE}${path}`,
          site: 'Lantern builds',
          license: { name: 'Made up for tests' },
          readAt: '2026-12-01',
        },
      }),
});

const PACK = {
  manifest: {
    gameId: 'lq',
    title: 'Lantern Quest',
    idMigrations: {},
    source: {
      importer: { id: 'made-up', title: 'Made up' },
      pages: [{ url: SITE, importedAt: '2026-12-01T10:00:00Z' }],
    },
  },
  data: {
    guides: [
      page('home', 'Lantern Quest', '', 0),
      page('resources', 'Resources', '/resources', 1),
      page('lamps', 'Lamps explained', '/resources/lamps', 2),
      page('wicks', 'Wicks', '/resources/wicks', 3),
      page('keeper', 'Keeper overview', '/resources/keeper-overview', 4),
      page('mine', 'My own notes', null, 5),
    ],
    sections: [
      {
        id: 'lq:section:resources',
        title: 'Resources',
        items: ['lq:guide:resources', 'lq:guide:lamps', 'lq:section:classes'],
      },
      {
        id: 'lq:section:classes',
        title: 'Class overview',
        items: ['lq:guide:keeper', 'lq:guide:wicks'],
      },
      { id: 'lq:section:mine', title: 'Mine', items: ['lq:guide:mine'] },
    ],
    maps: [],
    pictures: [],
  },
  homePage: 'lq:guide:home',
  baseUrl: new URL('http://atlas-pack.localhost/lq/'),
  resolveUrl: (file: string) => file,
  currentId: (id: string) => id,
};

const game = () => ({ pack: { ...PACK }, entry: { id: 'lq' } }) as unknown as LoadedGame;

beforeEach(() => {
  useGuideLinks.setState({ gameId: 'lq', others: [] });
  useOwnPages.setState({ gameId: 'lq', status: 'ready', own: NO_OWN_PAGES });
  useGuideSources.setState({
    gameId: 'lq',
    chosen: null,
    ready: true,
    readLast: {},
    othersSay: {},
  });
});

describe('what Offline site asks the copy for', () => {
  it('asks for a page’s own address', () => {
    const shown = game();
    expect(offlineAskOf(shown, { kind: 'page', guideId: 'lq:guide:lamps' }, undefined)).toEqual({
      packId: 'lq',
      what: 'page',
      urls: [`${SITE}/resources/lamps`],
    });
    // A page of the person's own has no address on the site.
    expect(offlineAskOf(shown, { kind: 'page', guideId: 'lq:guide:mine' }, undefined)).toEqual({
      packId: 'lq',
      what: 'page',
      urls: [],
    });
  });

  it('asks for a section’s own page, then its pages in the menu’s order', () => {
    const shown = game();
    expect(
      offlineAskOf(shown, { kind: 'contents', sectionId: 'lq:section:resources' }, undefined),
    ).toEqual({
      packId: 'lq',
      what: 'section',
      urls: [
        `${SITE}/resources`,
        `${SITE}/resources/lamps`,
        `${SITE}/resources/keeper-overview`,
        `${SITE}/resources/wicks`,
      ],
    });
    // A section with no page of its own: its pages.
    expect(
      offlineAskOf(shown, { kind: 'contents', sectionId: 'lq:section:classes' }, undefined).urls,
    ).toEqual([`${SITE}/resources/keeper-overview`, `${SITE}/resources/wicks`]);
  });

  it('asks for the game’s home on the landing page, the contents’ top and All pages', () => {
    const shown = game();
    const source = guideSourcesOf(shown)[0];
    for (const place of [
      { kind: 'home' } as const,
      { kind: 'contents', sectionId: null } as const,
      { kind: 'all' } as const,
      { kind: 'page', guideId: 'lq:guide:home' } as const,
    ]) {
      expect(offlineAskOf(shown, place, source)).toEqual({
        packId: 'lq',
        what: 'home',
        urls: [SITE],
      });
    }
  });

  it('asks for nothing on a search, and says why', () => {
    const ask = offlineAskOf(game(), { kind: 'search', query: 'lamp' }, undefined);
    expect(ask).toEqual({ packId: 'lq', what: 'none', urls: [] });
    expect(NOT_HELD[ask.what]).toMatch(/not a page of the site/u);
    expect(NOT_HELD.section).toBe('The offline site holds none of the pages of this section.');
  });
});

describe('the view over the reader’s page area', () => {
  it('stands where the area is, in the screen’s pixels, or nowhere without room', () => {
    expect(placeOf({ left: 240, top: 96.333, width: 800, height: 600 }, 1.5, true)).toEqual({
      x: 240,
      y: 96.33,
      width: 800,
      height: 600,
      scale: 1.5,
      shown: true,
    });
    expect(placeOf({ left: 0, top: 0, width: 0, height: 600 }, 1, true)).toBeNull();
    expect(placeOf({ left: 0, top: 0, width: 10, height: 10 }, 0, true)).toBeNull();
  });

  it('is hidden while a menu or dialog of the app stands over it', () => {
    const area = { left: 200, top: 100, width: 600, height: 400 };
    expect(overlaps(area, [{ left: 700, top: 40, width: 200, height: 200 }])).toBe(true);
    expect(overlaps(area, [{ left: 0, top: 0, width: 200, height: 100 }])).toBe(false);
    expect(overlaps(area, [{ left: 300, top: 200, width: 0, height: 0 }])).toBe(false);
    const root = {
      querySelectorAll: () => [
        { getBoundingClientRect: () => ({ left: 500, top: 50, width: 100, height: 100 }) },
      ],
    } as unknown as ParentNode;
    expect(coveredByApp(area, root)).toBe(true);
  });

  it('runs the shell’s calls in the order asked, also after one fails', async () => {
    const done: string[] = [];
    const slow = () =>
      new Promise<void>((resolve) => {
        setTimeout(() => {
          done.push('open');
          resolve();
        }, 20);
      });
    const opening = inOrder(slow);
    const failing = inOrder(() => {
      done.push('place');
      return Promise.reject(new Error('no view'));
    });
    const closing = inOrder(() => {
      done.push('close');
      return Promise.resolve(true);
    });
    await opening;
    await expect(failing).rejects.toThrow('no view');
    await closing;
    expect(done).toEqual(['open', 'place', 'close']);
  });

  it('counts the readers on screen that can show it', () => {
    expect(canShowInReader()).toBe(false);
    const release = readerArea();
    expect(canShowInReader()).toBe(true);
    release();
    release();
    expect(canShowInReader()).toBe(false);
  });
});
