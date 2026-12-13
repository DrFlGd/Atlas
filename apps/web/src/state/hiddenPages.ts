import { setPageHidden } from '@atlas/core';
import { pageKey } from '@atlas/importer-api';
import { notify, switchGame } from './actions';
import { canChangeOwnPages, changeOwnPages, useOwnPages } from './ownPages';
import { useAtlas } from './store';

/**
 * Hides pages read from Guides, or shows them again, among the person's
 * own pages: those are changed for the game shown, so the wiki is shown
 * first (its files are read; nothing is fetched).
 */
export async function hideInGuides(gameId: string, urls: readonly string[], hidden: boolean) {
  if (useAtlas.getState().game?.entry.id !== gameId) await switchGame(gameId);
  const game = useAtlas.getState().game;
  if (game?.entry.id !== gameId) return;
  await ownPagesSettled(gameId);
  if (!canChangeOwnPages()) {
    notify('Your pages of this wiki cannot be changed here, so the page stays in Guides.', 'error');
    return;
  }
  const keys = new Set(urls.map(pageKey));
  const ids = game.pack.data.guides
    .filter((guide) => guide.source && keys.has(pageKey(guide.source.url)))
    .map((guide) => guide.id);
  if (ids.length === 0) return;
  changeOwnPages(
    (pages) =>
      ids.reduce((next, guideId) => setPageHidden(next, guideId, hidden, new Date()), pages),
    hidden ? 'Left out a page' : 'Took a page back in',
  );
}

/** Waits until the person's pages of a game are read (or could not be), for a few seconds at most. */
function ownPagesSettled(gameId: string): Promise<void> {
  const settled = (s: ReturnType<typeof useOwnPages.getState>) =>
    s.gameId === gameId && (s.status === 'ready' || s.status === 'error');
  if (settled(useOwnPages.getState())) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = window.setTimeout(done, 5000);
    const stop = useOwnPages.subscribe((s) => {
      if (settled(s)) done();
    });
    function done() {
      window.clearTimeout(timer);
      stop();
      resolve();
    }
  });
}
