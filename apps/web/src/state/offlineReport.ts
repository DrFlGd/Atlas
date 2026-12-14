/**
 * "Export a report of the offline copy…" (a build with downloads only): one
 * ZIP file the person saves where they choose, to hand to whoever writes or
 * fixes the site's rules file for a planner or another site that draws its
 * pages with scripts. The shell makes it from what the game's folder holds
 * (`offline/report.rs`): the copy's index, its JSON answers, the pages kept
 * as "Offline site only" and the tool pages, the lines of the activity log
 * about the copy, and `report.json`, with what this module gives it: the
 * apps and their versions, the site, its rules file in use, and the
 * pictures the copy's data files name (`offline.dataPictures`).
 *
 * Nothing is sent anywhere and nothing is asked of a site: the data files
 * are read back from the copy.
 */
import {
  MAX_DATA_PICTURES,
  dataPictureAddresses,
  findReader,
  isPictureData,
  siteInfoOf,
  type AtlasImporter,
  type DataPictures,
} from '@atlas/importer-api';
import {
  desktop,
  type DesktopBridge,
  type OfflineReportAsk,
  type SavedOfflineReport,
} from '../desktop';
import { loadImporters } from './importing';
import { hostOf, rulesFileFor } from './siteFacts';
import { loadSites, rulesTextOf, useSites, type SiteEntry } from './siteRules';
import { useAtlas } from './store';

/** The button, on the import's Overview, of a game that keeps an offline copy. */
export const REPORT_BUTTON = 'Export a report of the offline copy…';
/** The start of the line said once a report is saved. */
export const REPORT_SAVED = 'Saved the report';

/** Data files of one entry read at most (as `offlineSite.ts`). */
const MAX_DATA_FILES_READ = 5;

/** `<game>-offline-report-<date>.zip`: the game's id made safe for a file name, and the day of `at`. */
export function reportFileName(game: string, at: Date): string {
  const safe =
    game
      .toLowerCase()
      .replace(/[^a-z0-9-]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 60) || 'game';
  const day = [
    at.getFullYear(),
    String(at.getMonth() + 1).padStart(2, '0'),
    String(at.getDate()).padStart(2, '0'),
  ].join('-');
  return `${safe}-offline-report-${day}.zip`;
}

/** The bridge calls a report needs. */
type ReportBridge = Pick<
  DesktopBridge['importWindow'],
  'offlineKept' | 'offlineData' | 'offlineReport'
>;

/**
 * For each entry of the site's `offline.dataPictures`: the data files the
 * copy of game `packId` holds for it, and every picture address they name
 * (held or not), each once, at most {@link MAX_DATA_PICTURES}.
 */
export async function reportPictures(
  bridge: ReportBridge,
  packId: string,
  entries: readonly DataPictures[],
): Promise<OfflineReportAsk['dataPictures']> {
  if (entries.length === 0 || !bridge.offlineKept || !bridge.offlineData) return [];
  const kept = await bridge.offlineKept(packId);
  const out: OfflineReportAsk['dataPictures'] = [];
  for (const entry of entries) {
    const files = kept.filter((url) => isPictureData(entry, url)).slice(0, MAX_DATA_FILES_READ);
    const named = new Set<string>();
    for (const file of files) {
      const text = await bridge.offlineData(packId, file).catch(() => null);
      if (text === null) continue;
      let data: unknown;
      try {
        data = JSON.parse(text) as unknown;
      } catch {
        continue;
      }
      for (const address of dataPictureAddresses(entry, data, MAX_DATA_PICTURES)) {
        if (named.size >= MAX_DATA_PICTURES) break;
        named.add(address);
      }
    }
    out.push({ ...entry, files, named: [...named] });
  }
  return out;
}

/** What is known of the game, its site and the app, for {@link reportAskOf}. */
export interface ReportParts {
  title: string;
  url: string;
  app: { name: string; version: string } | null;
  importer: Pick<AtlasImporter, 'id' | 'title' | 'version'> | null;
  /** The site's offline copy as its importer gives it (`SiteInfo.offline`). */
  tools: readonly string[];
  /** The rules file in use, and its text. */
  rules: { entry: SiteEntry; text: string } | null;
  dataPictures: OfflineReportAsk['dataPictures'];
}

/** What the shell is given for a report: the parts known, in its words. */
export function reportAskOf(parts: ReportParts): OfflineReportAsk {
  const host = parts.url ? hostOf(parts.url) : '';
  const siteName = parts.rules?.entry.title ?? parts.importer?.title ?? host;
  return {
    title: parts.title,
    address: parts.url,
    apps: [
      ...(parts.app ? [{ name: parts.app.name, version: parts.app.version }] : []),
      ...(parts.importer
        ? [{ name: parts.importer.title, id: parts.importer.id, version: parts.importer.version }]
        : []),
    ],
    site: host ? { name: siteName, host } : null,
    rules: parts.rules
      ? {
          name: parts.rules.entry.name,
          own: parts.rules.entry.own,
          comesWith: parts.rules.entry.own ? null : parts.rules.entry.importer,
          text: parts.rules.text,
        }
      : null,
    tools: [...parts.tools],
    dataPictures: parts.dataPictures,
  };
}

/** The line said once a report is saved. */
export function reportSavedLine(saved: SavedOfflineReport): string {
  const files = `${saved.files.toLocaleString('en')} ${saved.files === 1 ? 'file' : 'files'}`;
  const left =
    saved.leftOut > 0
      ? `; ${saved.leftOut.toLocaleString('en')} other ${saved.leftOut === 1 ? 'answer' : 'answers'}, such as pictures and scripts, counted in report.json but not included`
      : '';
  return `${REPORT_SAVED} ${saved.name}: ${files} of the copy${left}. Send it to whoever writes the site’s rules file.`;
}

/**
 * Asks where to save a report of the offline copy of game `packId` and
 * saves it. Null when the person closed the dialog; throws the shell's
 * message when it could not be made.
 */
export async function exportOfflineReport(game: ReportGame): Promise<SavedOfflineReport | null> {
  const bridge = desktop?.importWindow;
  if (!__ATLAS_DOWNLOADS__ || !bridge?.offlineReport) {
    throw new Error('This app does not save reports of offline copies.');
  }
  const ask = await offlineReportAsk(bridge, game);
  return bridge.offlineReport(game.packId, reportFileName(game.packId, new Date()), ask);
}

/** The game a report is of. */
export interface ReportGame {
  packId: string;
  title: string;
  url: string | null;
  importerId: string | null;
}

/**
 * What the shell is given for a report of the offline copy of `game`: also
 * what a problem report of the game hands on for it (`problemReport.ts`).
 */
export async function offlineReportAsk(
  bridge: ReportBridge,
  game: ReportGame,
): Promise<OfflineReportAsk> {
  const url = game.url ?? '';
  const importers = await loadImporters().catch(() => [] as AtlasImporter[]);
  const importer =
    importers.find((one) => one.id === game.importerId) ??
    (url ? findReader(importers, url)?.importer : undefined) ??
    null;
  const offline = importer && url ? siteInfoOf(importer, url).offline : undefined;
  await loadSites(importers).catch(() => undefined);
  const entry = url ? rulesFileFor(hostOf(url), useSites.getState().entries) : null;
  const text = entry ? await rulesTextOf(entry.key).catch(() => null) : null;
  return reportAskOf({
    title: game.title,
    url,
    app: useAtlas.getState().app,
    importer,
    tools: offline?.tools ?? [],
    rules: entry && text !== null ? { entry, text } : null,
    dataPictures: await reportPictures(bridge, game.packId, offline?.pictures ?? []).catch(
      () => [],
    ),
  });
}
