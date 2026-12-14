import { useEffect, useState } from 'react';
import { UiIcon } from '../components/icons';
import { RulesEditorInline } from '../library/RulesEditor';
import { KIND_LABEL } from '../state/gameFacts';
import { loadImporters } from '../state/importing';
import { openImport, openSiteRules } from '../state/libraryView';
import type { RulesEditorStart } from '../state/rulesEditor';
import { forgetSiteFacts, rulesFileFor } from '../state/siteFacts';
import { loadSites, rulesTextOf, useSites } from '../state/siteRules';
import { Card, Chip, Heading } from './ui';
import type { ImportRow } from './useImports';

/**
 * The Site settings tab of an import: the settings of its site's rules
 * file, as the rules editor's form shows them, in the screen. Saving a
 * shipped file's settings makes a file of the person's, which wins over
 * the shipped file. The tab names the other imports read with the same
 * file, because a change counts for all of them. Mount it behind
 * `__ATLAS_DOWNLOADS__`.
 */
export function SiteSettingsTab({ row, rows }: { row: ImportRow; rows: readonly ImportRow[] }) {
  const phase = useSites((s) => s.phase);
  const entries = useSites((s) => s.entries);
  const [start, setStart] = useState<{ key: string; start: RulesEditorStart } | null>(null);
  const [failed, setFailed] = useState<{ key: string; message: string } | null>(null);
  useEffect(() => {
    void loadImporters().then(loadSites);
  }, []);
  const host = row.host;
  const entry = host ? rulesFileFor(host, entries) : null;
  const key = entry?.key ?? null;
  useEffect(() => {
    if (!entry) return;
    let live = true;
    rulesTextOf(entry.key).then(
      (text) => {
        if (!live) return;
        if (text === null) {
          setFailed({ key: entry.key, message: `${entry.name} could not be read.` });
          return;
        }
        setStart({
          key: entry.key,
          start: entry.own
            ? {
                kind: 'own',
                name: entry.name,
                title: entry.title,
                text,
                view: 'form',
                keep: entry.buildsOn ? 'changes' : 'full',
              }
            : {
                kind: 'copy',
                name: entry.name,
                title: entry.title,
                importer: entry.importer ?? 'an importer',
                text,
                view: 'form',
              },
        });
      },
      (error: unknown) => {
        if (live) {
          setFailed({
            key: entry.key,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      },
    );
    return () => {
      live = false;
    };
    // The file in force changes when one is saved or removed: the form opens on it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, entry?.own]);
  // The limits other screens show are read again after a change here.
  useEffect(() => forgetSiteFacts, [entries]);
  const others = entry
    ? rows.filter(
        (other) =>
          other.pack.id !== row.pack.id &&
          other.host !== null &&
          rulesFileFor(other.host, entries)?.key === entry.key,
      )
    : [];
  const problem = failed?.key === key ? failed.message : null;
  const title = entry?.title ?? row.pack.imported?.importerTitle ?? 'this site';
  return (
    <div className="site-tab touch-scroll" data-scroll-root data-testid="import-site-settings">
      <div className="site-tab-main">
        <div className="site-tab-head">
          <Heading
            level={2}
            info="These are the settings of the site’s rules file: how its pages are read, the pause between them, how many at a time, its pictures, its menu, its layout, its licence and what to do when it refuses. Saving a shipped file’s settings makes a file of yours that holds only your changes: they are laid over the shipped file, so its newer fixes still reach you. Back to the shipped file removes yours."
            infoLabel="About a site’s settings"
          >
            How Atlas reads {title}
          </Heading>
          {entry ? (
            <Chip tone={entry.own ? 'accent' : undefined} testId="import-site-file">
              {entry.own ? 'Your file' : 'Shipped file'}
            </Chip>
          ) : null}
          <span className="imp-grow" />
          <button
            type="button"
            className="button button-small"
            data-testid="import-site-open-rules"
            onClick={() => {
              openSiteRules(host);
            }}
          >
            <UiIcon name="filters" size={14} /> Open in Site rules
          </button>
        </div>
        {problem ? (
          <p className="download-error" role="alert">
            {problem}
          </p>
        ) : null}
        {entry && start?.key === entry.key ? (
          <RulesEditorInline key={`${entry.key} ${entry.own}`} start={start.start} />
        ) : phase === 'ready' && !entry ? (
          <p className="imp-empty" data-testid="import-site-none">
            No rules file names {host ?? 'this import’s site'}. Its importer reads it by its own
            rules.
          </p>
        ) : null}
      </div>
      <aside className="site-tab-side">
        <Card label="Also read with this file" testId="import-site-others">
          <Heading level={2}>Also read with this file</Heading>
          {others.length > 0 ? (
            <>
              <ul className="site-tab-others">
                {others.map((other) => (
                  <li key={other.pack.id}>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => {
                        openImport(other.pack.id, 'site');
                      }}
                    >
                      {other.pack.title}
                    </button>
                    <Chip>{KIND_LABEL[other.kind]}</Chip>
                  </li>
                ))}
              </ul>
              <p className="imp-note-line">
                A change here counts for all {(others.length + 1).toLocaleString('en')}.
              </p>
            </>
          ) : (
            <p className="imp-note-line">No other import. A change here counts for this one.</p>
          )}
        </Card>
      </aside>
    </div>
  );
}
