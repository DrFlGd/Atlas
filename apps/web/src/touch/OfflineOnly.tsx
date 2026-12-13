import { useEffect, useState } from 'react';
import type { GuideEntry } from '@atlas/schema';
import { UiIcon } from '../components/icons';
import { desktop } from '../desktop';
import type { GuideSource } from '../state/guideSources';
import { showOfflineSite } from '../state/offlineView';
import type { LoadedGame } from '../state/store';
import { offlineAskOf } from './offlineChoice';
import { currentVisit, useReader } from './reader';

/**
 * Pages kept only in a game's offline copy of its site (a guide's
 * `offlineOnly`, see `entities.ts` in `@atlas/schema`): pages of a site
 * whose rules file keeps every page, with no text Atlas reads, such as a
 * planner or a database the site's scripts draw. The menu, the page tree
 * and "All pages" list them marked "Offline site only"; opened, such a
 * page shows in the Offline site where this system shows one (the desktop
 * app on Windows), and else says why it cannot.
 */

/** The words of the mark, and what it says in full when pointed at. */
export const OFFLINE_ONLY = 'Offline site only';
const OFFLINE_ONLY_ABOUT =
  'Kept only in the offline copy of the site, with the site’s own scripts: it opens in the Offline site.';

/** The mark beside the name of such a page in a list. */
export function OfflineOnlyMark() {
  return (
    <span className="guides-offline-only" title={OFFLINE_ONLY_ABOUT} data-testid="offline-only">
      {OFFLINE_ONLY}
    </span>
  );
}

/** What this system can do with the page: open it, or why not. */
type Can =
  | { state: 'asking' }
  | { state: 'open'; packId: string; url: string }
  | { state: 'not'; why: string };

/** Why such a page cannot open here, by what the shell said. */
export const NOT_HERE =
  'The Offline site is not available on this system: it opens in Atlas on Windows.';
export const NO_COPY = 'This game keeps no offline copy of its site on this computer.';
export const NOT_HELD = 'The offline copy of this game does not hold this page.';

/** The visits of the reader that opened their page in the Offline site already, once each. */
const opened = new Set<number>();

/**
 * A page kept only in the offline copy of its site, as the reader shows
 * it: its title, the mark, and the Offline site. Where this system shows
 * the copy and it holds the page, the page opens in the Offline site at
 * once, once a visit (Back from it shows this page, with a button to open
 * it again); elsewhere the page says why it cannot open, with the way to
 * the site.
 */
export function OfflineOnlyPage({
  game,
  guide,
  source,
}: {
  game: LoadedGame;
  guide: GuideEntry;
  source: GuideSource | undefined;
}) {
  const visit = useReader(currentVisit);
  const ask = offlineAskOf(game, { kind: 'page', guideId: guide.id }, source);
  const url = ask.urls[0] ?? null;
  // What the shell said of the page, for the page and copy it was asked of.
  const asked = desktop && url ? `${ask.packId}\n${url}` : null;
  const [said, setSaid] = useState<{ asked: string; can: Can } | null>(null);
  const can: Can =
    asked === null
      ? { state: 'not', why: NOT_HERE }
      : said?.asked === asked
        ? said.can
        : { state: 'asking' };
  useEffect(() => {
    if (!desktop || !url || asked === null) return;
    let current = true;
    const answer = (one: Can) => {
      if (current) setSaid({ asked, can: one });
    };
    void desktop.offlineSite.facts(ask.packId, url).then(
      (facts) => {
        if (!facts.supported) answer({ state: 'not', why: NOT_HERE });
        else if (!facts.kept) answer({ state: 'not', why: NO_COPY });
        else if (!facts.holds) answer({ state: 'not', why: NOT_HELD });
        else answer({ state: 'open', packId: ask.packId, url });
      },
      () => {
        answer({ state: 'not', why: NOT_HERE });
      },
    );
    return () => {
      current = false;
    };
  }, [ask.packId, url, asked]);
  const open = (packId: string, at: string) => {
    opened.add(visit);
    showOfflineSite({ packId, url: at, gameId: game.entry.id, visit, title: guide.title });
  };
  // Pressed in a list: the page opens in the Offline site at once, once a visit.
  useEffect(() => {
    if (can.state === 'open' && !opened.has(visit)) open(can.packId, can.url);
    // Once a visit, when it is known that it can open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [can, visit]);
  return (
    <article className="guides-page" data-testid="guides-page" data-guide={guide.id}>
      <div className="guides-page-head">
        <h1 className="guides-title">{guide.title}</h1>
      </div>
      <div
        className="guides-offline-only-page"
        data-testid="offline-only-page"
        data-state={can.state}
      >
        <UiIcon name="look" size={28} />
        <p>
          <OfflineOnlyMark />
        </p>
        <p className="muted">
          This page is kept only in the offline copy of the site: Atlas has no text of it to show,
          such as a planner or a database that the site’s own scripts draw.
        </p>
        {can.state === 'open' ? (
          <button
            type="button"
            className="touch-button"
            data-testid="offline-only-open"
            onClick={() => {
              open(can.packId, can.url);
            }}
          >
            <UiIcon name="look" size={18} />
            Open in the Offline site
          </button>
        ) : can.state === 'not' ? (
          <p data-testid="offline-only-why">{can.why}</p>
        ) : null}
        {guide.source ? (
          <a
            className="guide-title-link"
            href={guide.source.url}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="offline-only-site"
          >
            Open on the site
          </a>
        ) : null}
      </div>
    </article>
  );
}
