/**
 * "Save a problem report…", for anything: one ZIP file the person saves
 * where they choose, to send with a question about a problem. The shell
 * makes it (`problemreport.rs`) from what this module gives it: the screen
 * it was saved from, the errors the app met lately (`appErrors.ts`) and
 * what the web view says it is; and for an import (a build with downloads)
 * the rules file in use with its key and minor version, the import's
 * entries of the job list and what the report of its offline copy needs
 * (`offlineReport.ts`). The shell adds the app's name and version, the
 * system, the last part of the activity log and the import's state files,
 * with the person's home folder left out everywhere.
 *
 * Nothing is sent anywhere and nothing is asked of a site. The app
 * without downloads saves the app's report only.
 */
import { desktop, type ProblemAsk, type SavedProblemReport } from '../desktop';
import { useAppErrors } from './appErrors';
import type { ImportJob } from './importJobs';
import { useAtlas } from './store';

/** The button, wherever it is offered. */
export const PROBLEM_REPORT_BUTTON = 'Save a problem report…';
/** The start of the line said once a report is saved. */
export const PROBLEM_REPORT_SAVED = 'Saved the problem report';

/** The import a report is of. */
export interface ReportedImport {
  packId: string;
  title: string;
  /** Its address on its site. */
  url: string | null;
  importerId: string | null;
  /** Addresses of its pages, to find its jobs by. */
  pages?: readonly string[];
}

/** `<what>-problem-report-<date>.zip`, `what` made safe for a file name. */
export function problemReportName(what: string, at: Date): string {
  const safe =
    what
      .toLowerCase()
      .replace(/[^a-z0-9-]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 60) || 'atlas';
  const day = [
    at.getFullYear(),
    String(at.getMonth() + 1).padStart(2, '0'),
    String(at.getDate()).padStart(2, '0'),
  ].join('-');
  return `${safe}-problem-report-${day}.zip`;
}

/** The line said once a report is saved. */
export function problemReportSavedLine(saved: SavedProblemReport): string {
  return `${PROBLEM_REPORT_SAVED} ${saved.name}. Nothing was sent anywhere: send the file to whoever helps you.`;
}

/** What the shell is given for a report saved from `screen`, of `game` when it is an import's. */
export async function problemAsk(
  screen: string,
  { game = null, job = null }: { game?: ReportedImport | null; job?: ImportJob | null } = {},
): Promise<ProblemAsk> {
  const ask: ProblemAsk = {
    screen,
    webView: typeof navigator === 'undefined' ? '' : navigator.userAgent,
    errors: useAppErrors.getState().errors,
  };
  if (__ATLAS_DOWNLOADS__ && game) {
    // The importer's parts, loaded only in the app that reads sites.
    const parts = await import('./problemReportImport');
    const jobs = job ? [job] : parts.jobsOfImport(game, parts.importJobsNow());
    ask.import = await parts.importAsk(game, jobs);
  } else if (__ATLAS_DOWNLOADS__ && job) {
    // A job of no game in the Library: its entry alone.
    ask.import = {
      packId: '',
      title: job.name,
      address: '',
      rules: null,
      job,
      offline: null,
    };
  }
  return ask;
}

/**
 * Asks where to save a problem report and saves it. Null when the person
 * closed the dialog; throws the shell's message when it could not be made.
 */
export async function saveProblemReport(
  screen: string,
  about: { game?: ReportedImport | null; job?: ImportJob | null } = {},
): Promise<SavedProblemReport | null> {
  const bridge = desktop?.safety;
  if (!bridge) throw new Error('This app does not save problem reports.');
  const ask = await problemAsk(screen, about);
  const app = useAtlas.getState().app;
  const packId = about.game?.packId ?? '';
  const what = packId !== '' ? packId : about.job ? 'job' : (app?.name ?? 'atlas');
  return bridge.saveReport(problemReportName(what, new Date()), ask);
}
