/**
 * An offline copy of a site, kept while its pages are read in the app's
 * window, when the site's rules file asks for it (`SiteInfo.offline`, see
 * `siteRules.ts` in `@atlas/importer-api`). Only a build with downloads
 * keeps one, and only its shell on Windows: elsewhere nothing here asks
 * the shell for anything.
 *
 * - Each page window of such a site is opened with the hosts whose answers
 *   it keeps ({@link offlineAskOf}).
 * - Once a page read in it is kept in a game, what the window held goes
 *   into that game's copy ({@link keepOffline}).
 * - Once per game in a go read in the window, the site's tool pages are
 *   opened in the same window with the site's pause, and kept the same way
 *   ({@link toolsDue}); they are never read as pages.
 */
import { siteInfoOf, type AtlasImporter } from '@atlas/importer-api';
import type { DesktopBridge, OfflineAsk } from '../desktop';

/**
 * The reader of a tool page: data once the page has loaded, so the window
 * lets go of it. It reads nothing of the page.
 */
export const TOOL_READER = "() => (document.readyState === 'complete' ? { tool: true } : null)";
/** How long a tool page may take to load. */
export const TOOL_WAIT_SECONDS = 60;

/** What a window reading `url` keeps for an offline copy of its site, in a build with downloads. */
export function offlineAskOf(importer: AtlasImporter, url: string): OfflineAsk | undefined {
  if (!__ATLAS_DOWNLOADS__) return undefined;
  const offline = siteInfoOf(importer, url).offline;
  return offline ? { hosts: [...offline.hosts], hide: [...offline.hide] } : undefined;
}

/** The games whose tool pages were opened, by go. */
const toolsOpened = new Set<string>();

/**
 * The tool pages to open now for game `packId`, in go `go`: the site's, once
 * per game a go; none once they were opened, or for a site without them.
 */
export function toolsDue(
  go: number,
  packId: string,
  importer: AtlasImporter,
  url: string,
): string[] {
  if (!__ATLAS_DOWNLOADS__) return [];
  const tools = siteInfoOf(importer, url).offline?.tools ?? [];
  const key = `${go}\n${packId}`;
  if (tools.length === 0 || toolsOpened.has(key)) return [];
  toolsOpened.add(key);
  return [...tools];
}

/**
 * Keeps what the window of `slot` held for an offline copy in game
 * `packId`. Never fails: a copy that cannot be kept is said in the log.
 */
export async function keepOffline(
  shell: DesktopBridge,
  packId: string,
  slot?: number,
): Promise<void> {
  if (!__ATLAS_DOWNLOADS__) return;
  await shell.importWindow.keepOffline(packId, slot).catch(() => null);
}
