import { createPortal } from 'react-dom';
import type { PageVideoSlot } from './pageVideoRoot';
import { VideoPlayer } from './VideoPlayer';

/**
 * A video a page shows from a video site, played in the page where the
 * page had its link (see `MarkdownOptions.pageVideo` and `pageVideos.ts`):
 * the app's own player, with its chapters and captions, in a shadow root
 * of the line that held the link. The page's own look (a wiki's look, or
 * the page as the site showed it) does not reach into it, and the link is
 * not shown while the player is there.
 */

/** The players of a page's videos, each in its place. */
export function PageVideos({ slots }: { slots: readonly PageVideoSlot[] }) {
  return (
    <>
      {slots.map((slot, index) =>
        createPortal(
          <div className="page-video" data-testid="page-video">
            <VideoPlayer shown={slot.shown} />
          </div>,
          slot.root,
          `${index}:${slot.shown.video.id}`,
        ),
      )}
    </>
  );
}
