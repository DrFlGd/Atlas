import { MAX_LOOK_BYTES, type WikiLook } from '@atlas/schema';
import { describe, expect, it } from 'vitest';
import { fetchLookFiles, lookFilesToFetch, type LookFetchOutcome } from './lookFiles';

/* A made-up look of a made-up wiki: nothing here is read from a real site. */
const LOOK: WikiLook = {
  version: 1,
  parts: {},
  files: [
    {
      id: 'p-a',
      type: 'picture',
      file: 'look/p-a.png',
      remote: 'https://www.lantern.example/a.png',
    },
    { id: 'p-b', type: 'picture', file: 'look/p-b.png', remote: 'https://files.example/b.png' },
    { id: 'p-c', type: 'picture', file: 'look/p-c.png', remote: 'https://elsewhere.example/c.png' },
    { id: 'p-d', type: 'picture', file: 'look/p-d.png' },
    { id: 'f-e', type: 'font', file: 'look/f-e.woff2', remote: 'https://lantern.example/e.woff2' },
  ],
};
const PAGE = 'https://lantern.example/wiki/Home';

describe('the files of a wiki’s look to fetch', () => {
  it('are those not here, on the page’s host or one its importer names', () => {
    const ids = (files: { id: string }[]) => files.map((file) => file.id);
    expect(ids(lookFilesToFetch(LOOK, PAGE, ['files.example'], { files: [], bytes: 0 }))).toEqual([
      'p-a',
      'p-b',
      'f-e',
    ]);
    expect(
      ids(
        lookFilesToFetch(LOOK, PAGE, [], { files: [{ file: 'look/p-a.png', bytes: 9 }], bytes: 9 }),
      ),
    ).toEqual(['f-e']);
    expect(
      ids(lookFilesToFetch(LOOK, PAGE, [], { files: [], bytes: 0 }, new Set(['look/f-e.woff2']))),
    ).toEqual(['p-a']);
  });

  it('are fetched one after the other, within the room left, until the site refuses', async () => {
    const asked: [string, number][] = [];
    const answers: LookFetchOutcome[] = [
      { kind: 'kept', bytes: 1000 },
      { kind: 'not' },
      { kind: 'kept', bytes: 5 },
    ];
    const tried = new Set<string>();
    const kept = await fetchLookFiles(
      LOOK,
      PAGE,
      ['files.example'],
      { files: [], bytes: MAX_LOOK_BYTES - 3000 },
      tried,
      (file, most) => {
        asked.push([file.id, most]);
        return Promise.resolve(answers.shift()!);
      },
    );
    expect(kept).toBe(2);
    expect(asked).toEqual([
      ['p-a', 3000],
      ['p-b', 2000],
      ['f-e', 2000],
    ]);
    expect([...tried]).toEqual(['look/p-a.png', 'look/p-b.png', 'look/f-e.woff2']);

    const stopped: string[] = [];
    await fetchLookFiles(
      LOOK,
      PAGE,
      ['files.example'],
      { files: [], bytes: 0 },
      new Set(),
      (file) => {
        stopped.push(file.id);
        return Promise.resolve({ kind: 'stop' });
      },
    );
    expect(stopped).toEqual(['p-a']);
  });
});
