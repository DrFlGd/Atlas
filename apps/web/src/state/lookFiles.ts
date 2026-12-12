import { isNamedHost } from '@atlas/importer-api';
import {
  MAX_LOOK_BYTES,
  MAX_LOOK_FONT_BYTES,
  MAX_LOOK_PICTURE_BYTES,
  type LookFile,
  type WikiLook,
} from '@atlas/schema';

/**
 * The pictures and fonts of a wiki's own look (`look.json`, see
 * `wikiLook.ts` in `@atlas/schema`): fetched after the pack is saved, one
 * after the other, as the app fetches pages (the site's rules file, its
 * `robots.txt`, the pause and the app's own name; see `importing.ts`), and
 * kept in the pack's `look/` folder by the shell, which draws a picture
 * again as a PNG (an SVG drawing among them, so nothing of it but its
 * pixels is kept) and keeps a font only when it is one.
 *
 * Only from the wiki's own host or a host its importer names for its files
 * (`SiteInfo.fileHosts`), never for pages read as the person browsed (the
 * way `browse`, where the app fetches nothing by itself), at most
 * {@link MAX_LOOK_BYTES} in all. A file that could not be fetched is not
 * asked for again in the same go; a refusal of the site stops the rest.
 */

/** What is here of a game's look, as the shell says (`library_look`). */
export interface LookHere {
  files: readonly { file: string; bytes: number }[];
  bytes: number;
}

/** How fetching one file of a look ended. */
export type LookFetchOutcome =
  | { kind: 'kept'; bytes: number }
  /** Not kept: not found, too large, not a picture or font, or not allowed. */
  | { kind: 'not' }
  /** The site refused, or a go was cancelled: the rest are not asked for. */
  | { kind: 'stop' };

/** The host of an address without `www.`, in lower case; null for one that is not an address. */
export const lookHostOf = (url: string): string | null => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./u, '');
  } catch {
    return null;
  }
};

/**
 * The files of `look` to fetch: those with an address on the page's own
 * host or one of `fileHosts`, not here yet and not tried in this go.
 */
export function lookFilesToFetch(
  look: Pick<WikiLook, 'files'>,
  pageUrl: string,
  fileHosts: readonly string[],
  here: LookHere,
  tried: ReadonlySet<string> = new Set(),
): LookFile[] {
  const own = lookHostOf(pageUrl);
  // A host of `fileHosts` may be `*.` and a domain, for every host under it.
  const hosts = [...(own ? [own] : []), ...fileHosts];
  const kept = new Set(here.files.map((file) => file.file));
  return (look.files ?? []).filter((file) => {
    if (!file.remote || kept.has(file.file) || tried.has(file.file)) return false;
    const host = lookHostOf(file.remote);
    return host !== null && isNamedHost(host, hosts);
  });
}

/** The most bytes one file may have, by its type. */
export const lookFileMost = (file: LookFile): number =>
  file.type === 'font' ? MAX_LOOK_FONT_BYTES : MAX_LOOK_PICTURE_BYTES;

/**
 * Fetches the files of `look` that are not here, one after the other,
 * with `fetchOne` (which asks as the app does): never more than `budget`
 * bytes kept in all ({@link MAX_LOOK_BYTES} for a look; more for the
 * files of the sheets of a wiki's original pages, which are listed with
 * the look's, see `originalPages.ts` in `@atlas/schema`). Notes each file
 * asked for in `tried`. How many it kept.
 */
export async function fetchLookFiles(
  look: Pick<WikiLook, 'files'>,
  pageUrl: string,
  fileHosts: readonly string[],
  here: LookHere,
  tried: Set<string>,
  fetchOne: (file: LookFile & { remote: string }, most: number) => Promise<LookFetchOutcome>,
  budget = MAX_LOOK_BYTES,
): Promise<number> {
  let room = budget - here.bytes;
  let kept = 0;
  for (const file of lookFilesToFetch(look, pageUrl, fileHosts, here, tried)) {
    const most = Math.min(lookFileMost(file), room);
    if (most <= 0) break;
    tried.add(file.file);
    const outcome = await fetchOne(file as LookFile & { remote: string }, most);
    if (outcome.kind === 'stop') break;
    if (outcome.kind === 'kept') {
      room -= outcome.bytes;
      kept++;
    }
  }
  return kept;
}
