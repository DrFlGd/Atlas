import { useState } from 'react';
import { desktop } from '../desktop';
import { isCompanion } from '../state/companion';
import type { ImportJob } from '../state/importJobs';
import {
  PROBLEM_REPORT_BUTTON,
  problemReportSavedLine,
  saveProblemReport,
  type ReportedImport,
} from '../state/problemReport';
import { UiIcon } from './icons';

/**
 * "Save a problem report…" (see `state/problemReport.ts`), with the line it
 * comes to under it. Only in the desktop apps, which save files, and not
 * in the small window that stays on top, which opens no file dialog (the
 * main window's Settings has it).
 */
export function ProblemReportButton({
  screen,
  game = null,
  job = null,
  compact = false,
  testId = 'problem-report',
}: {
  /** The screen it is on, as the report says. */
  screen: string;
  /** The import it is about, on an import's page. */
  game?: ReportedImport | null;
  /** The job it is about, in Downloads. */
  job?: ImportJob | null;
  /** A small button. */
  compact?: boolean;
  testId?: string;
}) {
  const [state, setState] = useState<
    | { kind: 'idle' }
    | { kind: 'saving' }
    | { kind: 'saved'; line: string }
    | { kind: 'failed'; message: string }
  >({ kind: 'idle' });
  if (!desktop?.safety || isCompanion()) return null;
  const save = () => {
    setState({ kind: 'saving' });
    saveProblemReport(screen, { game, job }).then(
      (saved) => {
        setState(saved ? { kind: 'saved', line: problemReportSavedLine(saved) } : { kind: 'idle' });
      },
      (error: unknown) => {
        setState({
          kind: 'failed',
          message: error instanceof Error ? error.message : String(error),
        });
      },
    );
  };
  return (
    <span className="problem-report" data-testid={`${testId}-area`}>
      <button
        type="button"
        className={compact ? 'button button-small' : 'button'}
        data-testid={testId}
        disabled={state.kind === 'saving'}
        title="Saves one ZIP file on this computer with what the app knows of the problem. Nothing is sent anywhere."
        onClick={save}
      >
        <UiIcon name="save" size={14} />
        {state.kind === 'saving' ? 'Saving the report…' : PROBLEM_REPORT_BUTTON}
      </button>
      {state.kind === 'saved' ? (
        <span
          className="problem-report-line muted small"
          role="status"
          data-testid={`${testId}-saved`}
        >
          {state.line}
        </span>
      ) : null}
      {state.kind === 'failed' ? (
        <span
          className="problem-report-line library-status-problem small"
          role="alert"
          data-testid={`${testId}-failed`}
        >
          {state.message}
        </span>
      ) : null}
    </span>
  );
}

/**
 * Settings, Activity log: "Save a problem report…" for the whole app, and
 * what it holds.
 */
export function ProblemReportSetting() {
  if (!desktop?.safety || isCompanion()) return null;
  return (
    <section
      className="settings-group"
      aria-label="Problem report"
      data-testid="settings-problem-report"
    >
      <h2 className="settings-group-title">Problem report</h2>
      <p className="muted small">
        When something goes wrong, save a problem report and send it to whoever helps you. It is one
        ZIP file with the app’s version, your system, the last part of the activity log and the
        errors the app met lately
        {__ATLAS_DOWNLOADS__
          ? '. An import’s page saves one with that import’s rules file and its state too'
          : ''}
        . Your home folder, what you found and your own notes, pages and pictures are left out.
        Nothing is sent anywhere.
      </p>
      <div className="row-actions">
        <ProblemReportButton screen="Settings" testId="settings-problem-report-save" />
      </div>
    </section>
  );
}
