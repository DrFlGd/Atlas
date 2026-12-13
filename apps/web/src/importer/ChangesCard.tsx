import { useEffect, useState } from 'react';
import { UiIcon } from '../components/icons';
import { notify } from '../state/actions';
import { hideInGuides } from '../state/hiddenPages';
import {
  BROWSE_ONLY_CHECK,
  EVERY_PAGE_WARNING,
  changesLine,
  forgetGone,
  loadChanges,
  useImportChanges,
  wayWords,
  type ChangedPage,
  type ChangesWay,
} from '../state/importChanges';
import { checkableGames } from '../state/importChangesJob';
import { checkForChanges } from '../state/importJobs';
import { isActive } from '../state/jobQueue';
import { setWikiLeftOut } from '../state/wikiNotes';
import { Card, StateDot } from './ui';
import type { ImportRow } from './useImports';

/** Pages named in one list of the card at most; the rest are counted. */
const SHOWN_PAGES = 200;

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

/** "13 Dec 2026, 22:40", from an ISO time. */
function whenOf(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? ''
    : at.toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
}

/** One list of pages of what a check found, folded until opened. */
function PageList({
  title,
  pages,
  testId,
  open = false,
}: {
  title: string;
  pages: readonly (ChangedPage & { message?: string })[];
  testId: string;
  open?: boolean;
}) {
  if (pages.length === 0) return null;
  return (
    <details className="changes-list" data-testid={testId} open={open}>
      <summary>
        {title} <strong>{pages.length.toLocaleString('en')}</strong>
      </summary>
      <ul>
        {pages.slice(0, SHOWN_PAGES).map((page) => (
          <li key={page.url} title={page.url}>
            <span>{page.title}</span>
            {page.message ? <small className="muted"> {page.message}</small> : null}
          </li>
        ))}
        {pages.length > SHOWN_PAGES ? (
          <li className="muted">and {plural(pages.length - SHOWN_PAGES, 'more', 'more')}</li>
        ) : null}
      </ul>
    </details>
  );
}

/**
 * "Changes on the site", on an import's Overview and Activity: "Check for
 * changes" (a job of Downloads that reads only what changed, see
 * `importChanges.ts`), and what the last check found: how many pages
 * changed, are new, are gone and did not change, with their lists. The
 * pages gone are left out only when the person says so.
 */
export function ChangesCard({ row, importerId }: { row: ImportRow; importerId: string | null }) {
  const packId = row.pack.id;
  const found = useImportChanges((s) => s.byPack[packId] ?? null);
  const [way, setWay] = useState<ChangesWay | 'browse' | null | undefined>(undefined);
  const [asking, setAsking] = useState(false);
  const [leaving, setLeaving] = useState<'ask' | 'doing' | null>(null);
  const job = row.job && isActive(row.job.entry.status) ? row.job : null;
  const checking = job?.job.what.kind === 'pages' && job.job.what.changes !== undefined;
  useEffect(() => {
    void loadChanges(packId);
  }, [packId, row.live.state]);
  useEffect(() => {
    let current = true;
    checkableGames([packId]).then(
      (games) => {
        if (current) setWay(games[0]?.way ?? null);
      },
      () => {
        if (current) setWay(null);
      },
    );
    return () => {
      current = false;
    };
  }, [packId]);
  if (way === null || way === undefined) return null;
  const busy = asking || job !== null || row.live.state === 'reading';
  const start = () => {
    setAsking(true);
    checkForChanges([packId])
      .catch((error: unknown) => {
        notify(error instanceof Error ? error.message : String(error), 'error');
      })
      .finally(() => {
        setAsking(false);
      });
  };
  const leaveOutGone = async () => {
    if (!found || !importerId) return;
    setLeaving('doing');
    const urls = found.gone.map((page) => page.url);
    try {
      await setWikiLeftOut(importerId, urls, true);
      await hideInGuides(packId, urls, true);
      await forgetGone(packId, urls);
      notify(
        `Left out ${plural(urls.length, 'page', 'pages')}. Take a page back in on the Pages tab.`,
        'info',
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setLeaving(null);
    }
  };
  return (
    <Card label="Changes on the site" testId="import-changes" className="changes-card">
      <div className="imp-heading imp-heading-2">
        <UiIcon name="recenter" size={18} />
        <h2>Changes on the site</h2>
        <span className="imp-grow" />
        <span className="imp-heading-line" data-testid="import-changes-when">
          {checking
            ? 'Checking now, in Downloads'
            : found
              ? `Last checked ${whenOf(found.at)}`
              : 'Not checked yet'}
        </span>
      </div>
      {way === 'browse' ? (
        <p className="imp-note-line" data-testid="import-changes-note">
          {BROWSE_ONLY_CHECK}
        </p>
      ) : way === 'every-page' ? (
        <p className="imp-note-line" data-testid="import-changes-note">
          {EVERY_PAGE_WARNING}
        </p>
      ) : (
        <p className="imp-note-line" data-testid="import-changes-note">
          Atlas asks the site which pages changed, and reads only those and the new ones. Pages that
          did not change are left as they are.
        </p>
      )}
      {found ? (
        <div className="changes-found" data-testid="import-changes-found">
          <p className="changes-line" data-testid="import-changes-line">
            <StateDot state={found.stopped ? 'stopped' : 'finished'} />
            <strong>{changesLine(found)}</strong>
          </p>
          <p className="imp-note-line">
            {wayWords(found.way)}
            {found.stopped ? ` ${found.stopped}` : ''}
          </p>
          <PageList title="Changed" pages={found.changed} testId="import-changes-changed" />
          <PageList title="New" pages={found.new} testId="import-changes-new" />
          <PageList title="Gone" pages={found.gone} testId="import-changes-gone" open />
          <PageList title="Not checked" pages={found.failed} testId="import-changes-failed" />
          {found.gone.length > 0 && importerId ? (
            leaving === 'ask' || leaving === 'doing' ? (
              <div className="imp-note" role="group" data-testid="import-changes-gone-ask">
                <span className="imp-note-text">
                  Leave out {plural(found.gone.length, 'page', 'pages')} the site no longer has?
                  {found.gone.length === 1 ? ' It is' : ' They are'} hidden from Guides and never
                  read again. You can take {found.gone.length === 1 ? 'it' : 'them'} back in on the
                  Pages tab.
                </span>
                <span className="imp-row">
                  <button
                    type="button"
                    className="button button-small button-primary"
                    data-testid="import-changes-gone-confirm"
                    disabled={leaving === 'doing'}
                    onClick={() => void leaveOutGone()}
                  >
                    Leave {found.gone.length === 1 ? 'it' : 'them'} out
                  </button>
                  <button
                    type="button"
                    className="button button-small"
                    disabled={leaving === 'doing'}
                    onClick={() => {
                      setLeaving(null);
                    }}
                  >
                    Keep {found.gone.length === 1 ? 'it' : 'them'}
                  </button>
                </span>
              </div>
            ) : (
              <div className="imp-row">
                <button
                  type="button"
                  className="button button-small"
                  data-testid="import-changes-gone-leave"
                  onClick={() => {
                    setLeaving('ask');
                  }}
                >
                  Leave out the {plural(found.gone.length, 'page', 'pages')} gone…
                </button>
              </div>
            )
          ) : null}
        </div>
      ) : null}
      <div className="imp-row">
        <button
          type="button"
          className="button button-small button-primary"
          data-testid="import-check-changes"
          disabled={busy || way === 'browse'}
          title="Asks the site which pages changed, and reads only those and the new ones, as a job in Downloads"
          onClick={start}
        >
          <UiIcon name="search" size={14} /> {checking ? 'Checking…' : 'Check for changes'}
        </button>
      </div>
    </Card>
  );
}
