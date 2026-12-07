import { describe, expect, it } from 'vitest';
import { manifestSchema } from './entities';
import { isPageLayout, shownPageLayout } from './pageLayout';

describe('the layout of a game’s pages', () => {
  it('is the person’s choice, else the pack’s, else a wiki’s', () => {
    expect(shownPageLayout(undefined, undefined)).toBe('wiki');
    expect(shownPageLayout(null, 'guide')).toBe('guide');
    expect(shownPageLayout('wiki', 'guide')).toBe('wiki');
    expect(shownPageLayout('guide', undefined)).toBe('guide');
  });

  it('knows its names only', () => {
    expect(isPageLayout('guide')).toBe(true);
    expect(isPageLayout('magazine')).toBe(false);
    expect(isPageLayout(1)).toBe(false);
  });

  it('is kept in a manifest, and refused there under another name', () => {
    const manifest = {
      schemaVersion: 1,
      gameId: 'example-guides',
      title: 'Example Guides',
      packVersion: '1.0.0',
      gamePatch: '1.0',
      attribution: [],
      idMigrations: {},
    };
    expect(manifestSchema.parse({ ...manifest, pageLayout: 'guide' }).pageLayout).toBe('guide');
    expect(manifestSchema.safeParse({ ...manifest, pageLayout: 'magazine' }).success).toBe(false);
  });
});
