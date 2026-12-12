import { describe, expect, it } from 'vitest';
import {
  importVideoRows,
  keptPageVideosOf,
  keptQuality,
  videoCounts,
  videoLinesOf,
} from './importVideos';
import type { PageVideoJob } from './pageVideos';

// A made-up video site and made-up pages: nothing here is read from a real site.
const CLIPS = 'https://clips.example.org/watch/';

const guides = [
  {
    id: 'glade:guide:walk',
    title: 'The walk',
    body: `Walk to the ford.\n\n*Video:* [Crossing \\[day\\]](${CLIPS}crossing)\n\n*Video:* [The ford](${CLIPS}ford)\n\nSee [the crossing](${CLIPS}crossing) in a sentence.`,
  },
  {
    id: 'glade:guide:night',
    title: 'At night',
    body: `*Video:* [Crossing](${CLIPS}crossing)\n\n*Video:* [Lamps](${CLIPS}lamps)`,
  },
  { id: 'glade:guide:plain', title: 'Plain', body: 'No video here.' },
  'not a page',
];

const job = (
  items: PageVideoJob['items'],
  state: PageVideoJob['state'] = 'done',
): PageVideoJob => ({
  id: 'pv-1',
  packId: 'glade',
  game: 'Glade',
  page: 'https://guides.example.net/glade/walk.html',
  choice: { quality: '720', captions: 'own', captionLanguages: 'en' },
  items,
  state,
  createdAt: '2026-12-12T00:00:00.000Z',
});

describe('the videos of an import’s pages', () => {
  it('lists each video line of the pages once, with how many pages show it, and nothing else', () => {
    expect(videoLinesOf(guides)).toEqual([
      { url: `${CLIPS}crossing`, words: 'Crossing [day]', pages: 2 },
      { url: `${CLIPS}ford`, words: 'The ford', pages: 1 },
      { url: `${CLIPS}lamps`, words: 'Lamps', pages: 1 },
    ]);
    expect(videoLinesOf(null)).toEqual([]);
  });

  it('reads the videos kept in place of the pages’ links, and their quality', () => {
    const kept = keptPageVideosOf([
      {
        id: 'glade:video:crossing',
        title: 'Crossing the glade',
        file: 'videos/crossing.mp4',
        bytes: 21_000_000,
        height: 720,
        pageLinks: [`${CLIPS}crossing`],
      },
      { id: 'glade:video:guide', title: 'A video guide', file: 'videos/guide.mp4' },
      'nothing',
    ]);
    expect(kept).toHaveLength(1);
    expect(keptQuality(kept[0]!)).toBe('720p');
    expect(keptQuality({ height: 1000 })).toBe('1000p');
    expect(keptQuality({ height: null })).toBeNull();
  });

  it('says where each stands, from the pack and the jobs of Downloads', () => {
    const lines = videoLinesOf(guides);
    const kept = keptPageVideosOf([
      {
        id: 'glade:video:crossing',
        title: 'Crossing the glade',
        file: 'videos/crossing.mp4',
        height: 720,
        pageLinks: [`${CLIPS}crossing`],
      },
      {
        id: 'glade:video:old',
        title: 'An old one',
        file: 'videos/old.mp4',
        pageLinks: [`${CLIPS}old`],
      },
    ]);
    const jobs = [
      job([
        {
          url: `${CLIPS}ford`,
          words: 'The ford',
          state: 'notKept',
          reason: 'Its maker took this video down.',
        },
        {
          url: `${CLIPS}crossing`,
          words: 'Crossing',
          state: 'notKept',
          again: true,
          reason: 'Gone.',
        },
      ]),
    ];
    const rows = importVideoRows(lines, kept, jobs, 'glade');
    expect(rows.map((row) => [row.title, row.state, row.pages, row.againFailed])).toEqual([
      ['Crossing the glade', 'kept', 2, true],
      ['The ford', 'notKept', 1, false],
      ['Lamps', 'notYet', 1, false],
      ['An old one', 'kept', 0, false],
    ]);
    expect(videoCounts(rows)).toEqual({ kept: 2, notKept: 1, notYet: 1 });
    // Asked again and waiting in Downloads; a job of another game says nothing of these.
    const waiting = importVideoRows(
      lines,
      kept,
      [job([{ url: `${CLIPS}lamps`, words: 'Lamps', state: 'downloading' }], 'running')],
      'glade',
    );
    expect(waiting[2]!.state).toBe('downloading');
    expect(importVideoRows(lines, [], jobs, 'other').map((row) => row.state)).toEqual([
      'notYet',
      'notYet',
      'notYet',
    ]);
    // Left by a job the person stopped: not downloaded yet, to be asked again.
    const stopped = importVideoRows(
      lines,
      [],
      [{ ...job([{ url: `${CLIPS}lamps`, words: 'Lamps', state: 'waiting' }]), stopped: true }],
      'glade',
    );
    expect(stopped[2]!.state).toBe('notYet');
  });
});
