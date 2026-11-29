import { describe, expect, it } from 'vitest';
import type { FoundGame } from './findSources';
import { queueOf, settledIn } from './foundAdding';
import type { ImportPhase } from './importing';

/** Adding the ticked sources one after another: when one is over, and in what order they go. */

const phase = (value: unknown) => value as ImportPhase;
const page = (state: unknown) => ({ url: 'https://maps.example.com/demo-maps/a/b', state });
const run = (status: string, pages: unknown[], stopReason: string | null = null) =>
  phase({ kind: 'run', run: { status, pages, stopReason }, shownPackId: null, update: false });

describe('when the steps of one source are over', () => {
  const before = new Set(['old']);

  it('waits while they ask or read', () => {
    for (const kind of [
      'waiting',
      'converting',
      'how',
      'check',
      'choose',
      'catalogue',
      'listing',
    ]) {
      expect(settledIn(phase({ kind }), before, ['old'])).toBeNull();
    }
    expect(settledIn(run('running', []), before, ['old'])).toBeNull();
    expect(settledIn(phase({ kind: 'browse', ended: false }), before, ['old'])).toBeNull();
    expect(settledIn(phase({ kind: 'games', step: 'going' }), before, ['old'])).toBeNull();
  });

  it('is over with the games added to', () => {
    expect(settledIn(phase({ kind: 'done', packId: 'valley' }), before, [])).toEqual({
      kind: 'added',
      packIds: ['valley'],
    });
    expect(
      settledIn(
        run('finished', [
          page({ kind: 'added', packId: 'valley' }),
          page({ kind: 'added', packId: 'valley' }),
          page({ kind: 'failed', message: 'No data.' }),
        ]),
        before,
        [],
      ),
    ).toEqual({ kind: 'added', packIds: ['valley'] });
    expect(settledIn(phase({ kind: 'browse', ended: true }), before, ['old', 'new'])).toEqual({
      kind: 'added',
      packIds: ['new'],
    });
    expect(settledIn(phase({ kind: 'games', step: 'done' }), before, ['old'])).toEqual({
      kind: 'added',
      packIds: [],
    });
  });

  it('is over with a failure, which says when the site refused', () => {
    expect(
      settledIn(
        run('stopped', [page({ kind: 'failed', message: 'A check.' })], 'refused'),
        before,
        [],
      ),
    ).toEqual({ kind: 'failed', message: 'A check.', refused: true });
    expect(settledIn(run('finished', []), before, [])).toEqual({
      kind: 'failed',
      message: 'Nothing was added from this source.',
      refused: false,
    });
    expect(
      settledIn(phase({ kind: 'failed', message: 'Refused.', refused: true }), before, []),
    ).toEqual({ kind: 'failed', message: 'Refused.', refused: true });
  });

  it('is over, with nothing added, when the person goes back', () => {
    expect(settledIn(phase({ kind: 'idle' }), before, [])).toEqual({ kind: 'skipped' });
    expect(settledIn(phase({ kind: 'find' }), before, [])).toEqual({ kind: 'skipped' });
  });
});

describe('the sources to add', () => {
  const games: FoundGame[] = [
    {
      key: 'test valley',
      name: 'Test Valley',
      sources: [
        {
          key: 'a',
          importerId: 'wiki',
          siteId: 'wiki:wiki',
          site: 'Example Wiki',
          way: 'fixed',
          entry: {
            name: 'Test Valley',
            title: 'Example Wiki',
            address: 'https://wiki.example.org/wiki/Contents',
            holds: 'wiki',
          },
          inLibrary: null,
          score: 3,
        },
        {
          key: 'b',
          importerId: 'demo',
          siteId: 'demo:worlds',
          site: 'Demo map site',
          way: 'guess',
          entry: {
            name: 'Test Valley',
            address: 'https://maps.example.com/demo-maps/test-valley',
            holds: 'map',
          },
          inLibrary: 'test-valley',
          score: 1,
        },
      ],
    },
  ];

  it('are the ticked ones, game by game in the order found, each named', () => {
    expect(queueOf(games, ['b', 'a', 'gone'])).toEqual([
      {
        key: 'a',
        gameKey: 'test valley',
        gameName: 'Test Valley',
        name: 'Example Wiki',
        holds: 'wiki',
        site: 'Example Wiki',
        address: 'https://wiki.example.org/wiki/Contents',
        inLibrary: null,
        state: 'waiting',
        packIds: [],
      },
      {
        key: 'b',
        gameKey: 'test valley',
        gameName: 'Test Valley',
        name: 'Test Valley',
        holds: 'map',
        site: 'Demo map site',
        address: 'https://maps.example.com/demo-maps/test-valley',
        inLibrary: 'test-valley',
        state: 'waiting',
        packIds: [],
      },
    ]);
    expect(queueOf(games, [])).toEqual([]);
  });
});
