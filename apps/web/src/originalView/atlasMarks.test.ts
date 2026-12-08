import { describe, expect, it } from 'vitest';
import { ATLAS_MARKS_SHEET, markAt, tickAt } from './atlasMarks';

/** An element of the frame as the app reads it: by its attributes, from another window. */
const element = (attributes: Record<string, string>, extra: Record<string, unknown> = {}) => {
  const self = {
    getAttribute: (name: string) => attributes[name] ?? null,
    closest: (selector: string) =>
      selector === '[data-atlas-press]' && attributes['data-atlas-press'] ? self : null,
    ...extra,
  };
  return self as unknown as EventTarget;
};

describe('the app’s marks on an original page', () => {
  it('say what a press on one does', () => {
    expect(
      markAt(element({ 'data-atlas-press': 'map', 'data-atlas-ids': 'demo:loc:1 demo:loc:2' })),
    ).toEqual({
      kind: 'map',
      ids: ['demo:loc:1', 'demo:loc:2'],
    });
    expect(markAt(element({ 'data-atlas-press': 'note', 'data-atlas-ids': 'demo:loc:1' }))).toEqual(
      {
        kind: 'note',
        id: 'demo:loc:1',
      },
    );
    expect(markAt(element({ 'data-atlas-press': 'map', 'data-atlas-ids': '' }))).toBeNull();
    expect(markAt(element({}))).toBeNull();
    expect(markAt(null)).toBeNull();
  });

  it('read a tick that changed', () => {
    expect(tickAt(element({ 'data-atlas-found': 'demo:loc:1' }, { checked: true }))).toEqual({
      id: 'demo:loc:1',
      found: true,
    });
    expect(tickAt(element({}, { checked: true }))).toBeNull();
    expect(tickAt(null)).toBeNull();
  });

  it('have a sheet of their own that holds no address', () => {
    expect(ATLAS_MARKS_SHEET).not.toMatch(/url\(|@import/u);
  });
});
