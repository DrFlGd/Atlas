import { describe, expect, it } from 'vitest';
import type { JobEntry } from '../desktop';
import { downloadLabel, gameTitle, noun } from './nowLine';

/** A download as the shell lists it, with only what these words read. */
const entry = (kind: JobEntry['kind'], title: string) =>
  ({ key: 'valley', packId: 'valley', kind, job: { title } }) as unknown as JobEntry;

describe('what a download fetches, in words', () => {
  it('names a map’s images and the photos of its locations as before', () => {
    const images = entry('images', 'Test Valley');
    expect([downloadLabel(images), noun(images), gameTitle(images)]).toEqual([
      'Map images',
      'map images',
      'Test Valley',
    ]);
    const photos = entry('photos', 'Location photos of Test Valley');
    expect([downloadLabel(photos), noun(photos), gameTitle(photos)]).toEqual([
      'Location photos',
      'photos',
      'Test Valley',
    ]);
  });

  it('calls the pictures of a wiki’s or guide’s pages pictures, not photos of locations', () => {
    const pictures = entry('photos', 'Pictures of Lantern Wiki');
    expect([downloadLabel(pictures), noun(pictures), gameTitle(pictures)]).toEqual([
      'Pictures',
      'pictures',
      'Lantern Wiki',
    ]);
  });

  it('calls the pictures of an offline copy’s data files offline site pictures', () => {
    const offline = entry('offline', 'Offline site pictures of Lantern Builds');
    expect([downloadLabel(offline), noun(offline), gameTitle(offline)]).toEqual([
      'Offline site pictures',
      'offline site pictures',
      'Lantern Builds',
    ]);
  });
});
