/**
 * The parts of a problem report of an import (`problemReport.ts`), in the
 * app that reads sites: the rules file in use, the import's jobs and what
 * the report of its offline copy needs.
 */
import type { AtlasImporter } from '@atlas/importer-api';
import { pageKey } from '@atlas/importer-api';
import { desktop, type ProblemAsk, type ProblemRules } from '../desktop';
import { useImportJobs, type ImportJob } from './importJobs';
import { loadImporters } from './importing';
import { offlineReportAsk } from './offlineReport';
import type { ReportedImport } from './problemReport';
import { hostOf, rulesFileFor } from './siteFacts';
import { loadSites, rulesTextOf, useSites, type SiteEntry } from './siteRules';

/** The job list as it is now. */
export function importJobsNow(): readonly ImportJob[] {
  return useImportJobs.getState().jobs;
}

/** The minor version a rules file's text says it needs, when it says. */
export function rulesMinor(text: string): number | null {
  try {
    const value = JSON.parse(text) as unknown;
    const minor = (value as { minor?: unknown } | null)?.minor;
    return typeof minor === 'number' && Number.isInteger(minor) && minor >= 0 ? minor : null;
  } catch {
    return null;
  }
}

/** The rules file in use, as a report gives it. */
export function problemRules(entry: SiteEntry, text: string): ProblemRules {
  return {
    name: entry.name,
    own: entry.own,
    key: entry.key,
    minor: rulesMinor(text),
    comesWith: entry.own ? null : entry.importer,
    text,
  };
}

/** The jobs of the job list that read pages of an import, or that name its game. */
export function jobsOfImport(
  game: Pick<ReportedImport, 'packId' | 'pages'>,
  jobs: readonly ImportJob[],
): ImportJob[] {
  const keys = new Set((game.pages ?? []).map((url) => pageKey(url)));
  return jobs.filter((job) => {
    if (job.what.kind === 'pages') {
      return job.what.pages.some((page) => keys.has(pageKey(page.url)));
    }
    return job.what.games.some((one) => JSON.stringify(one).includes(game.packId));
  });
}

/** The parts of a report of an import, made from what the app knows. */
export async function importAsk(
  game: ReportedImport,
  jobs: readonly ImportJob[],
): Promise<NonNullable<ProblemAsk['import']>> {
  const url = game.url ?? '';
  const importers = await loadImporters().catch(() => [] as AtlasImporter[]);
  await loadSites(importers).catch(() => undefined);
  const entry = url ? rulesFileFor(hostOf(url), useSites.getState().entries) : null;
  const text = entry ? await rulesTextOf(entry.key).catch(() => null) : null;
  const bridge = desktop?.importWindow;
  // What the report of its offline copy needs, when it keeps one; the shell looks.
  const offline =
    bridge && desktop
      ? await desktop.offlineSite
          .facts(game.packId, url)
          .then((facts) => (facts.kept ? offlineReportAsk(bridge, game) : null))
          .catch(() => null)
      : null;
  return {
    packId: game.packId,
    title: game.title,
    address: url,
    rules: entry && text !== null ? problemRules(entry, text) : null,
    job: jobs.length === 0 ? null : jobs.length === 1 ? jobs[0] : jobs,
    offline,
  };
}
