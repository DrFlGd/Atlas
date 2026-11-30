import { startOf, type VideoMoment } from '@atlas/core';
import type { GuideEntry, LinkTarget } from '@atlas/schema';
import { useGuideLinks } from './guideLinks';
import { pagesAt } from './guideMatches';
import { guidesOf, type ShownVideo } from './guides';
import type { LoadedGame } from './store';

/** A moment of a video linked to a location: its page, the video, the moment and the link. */
export interface Moment {
  guide: GuideEntry;
  shown: ShownVideo;
  moment: VideoMoment | null;
  target: LinkTarget;
}

/** The moments of videos linked to a location, in the order of their pages and times. */
export function momentsAt(game: LoadedGame, locationId: string): Moment[] {
  const { contents, videos } = guidesOf(game);
  const links = useGuideLinks.getState();
  const choices = links.gameId === game.pack.manifest.gameId ? links.links.choices : {};
  const out: Moment[] = [];
  for (const [guideId, choice] of Object.entries(choices)) {
    if (choice.state !== 'linked') continue;
    const guide = contents.guide(guideId);
    const shown = guide?.video ? videos.get(guide.video) : undefined;
    if (!guide || !shown) continue;
    for (const target of choice.targets) {
      if (target.to !== 'location' || target.id !== locationId) continue;
      const moment: VideoMoment | null =
        target.at !== undefined
          ? { at: target.at }
          : target.chapter !== undefined
            ? { chapter: target.chapter }
            : null;
      out.push({ guide, shown, moment, target });
    }
  }
  // A video page linked to the location by its name, type or region: from its start.
  for (const page of pagesAt(game, locationId)) {
    if (page.via.what === 'location') continue;
    const shown = page.guide.video ? videos.get(page.guide.video) : undefined;
    if (shown) out.push({ guide: page.guide, shown, moment: null, target: page.via.target });
  }
  return out.sort(
    (a, b) =>
      (a.guide.order ?? 0) - (b.guide.order ?? 0) ||
      startOf(a.shown.video, a.moment) - startOf(b.shown.video, b.moment),
  );
}
