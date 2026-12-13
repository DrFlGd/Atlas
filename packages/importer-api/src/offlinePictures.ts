/**
 * Pictures a kept data file names (`offline.dataPictures` of a site rules
 * file, version 1.2): some planners fetch the picture of an item only when
 * the item is shown, so an offline copy holds the pictures of the items
 * shown while it was kept, and no other. Their list of items, a data file
 * the copy does hold, names every picture by an id. Each entry of
 * `dataPictures` says which kept answer is such a data file (`data`, full
 * addresses whose path is an address pattern), where the ids are in it
 * (`ids`, data paths) and the address of each picture (`address`, with
 * `{id}`). After a session that kept such a file, the app fetches each
 * picture the copy does not hold yet and adds it to the copy (see
 * `offlineSite.ts` of the web app and `offline/pictures.rs` of the shell).
 *
 * Nothing here asks for anything: it reads a data file already kept.
 */

import { isNamedHost } from './hostNames';
import {
  dataPathProblem,
  patternMatches,
  patternProblem,
  piecesOf,
  readDataPath,
} from './sitePatterns';

/** Entries one part's `offline.dataPictures` holds at most: one for each planner, say. */
export const MAX_DATA_PICTURE_LISTS = 5;
/** Addresses of data files one entry names at most. */
export const MAX_DATA_PICTURE_FILES = 5;
/** Data paths to ids one entry names at most. */
export const MAX_DATA_PICTURE_PATHS = 10;
/** Pictures of data files the app fetches for one game at most. */
export const MAX_DATA_PICTURES = 10_000;
/** The largest picture of a data file kept, in bytes (as the shell's `offline/pictures.rs`). */
export const MAX_DATA_PICTURE_BYTES = 2 << 20;
/** The mark of the id in the address of a picture. */
export const PICTURE_ID_MARK = '{id}';
/** The longest id taken from a data file. */
const MAX_ID_CHARS = 100;
/** An id written as text: letters, digits, `_`, `-` and `.`, not beginning with `.`. */
const ID_TEXT = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/u;

/** One entry of `offline.dataPictures`, as a file writes it and as the app gets it. */
export interface DataPictures {
  /** The data files: full `https` addresses whose path is an address pattern; a query is not compared. */
  data: string[];
  /** Where the ids are in a data file: data paths. */
  ids: string[];
  /** The address of each picture: a full `https` address holding {@link PICTURE_ID_MARK} once. */
  address: string;
}

/** The host and the path pattern of an address of a data file, or null when it is not one. */
function dataAddressParts(text: string): { host: string; pattern: string } | null {
  const found = /^https:\/\/([^/?#@:\s\\]+)(\/[^?#\s\\]*)$/u.exec(text);
  if (!found) return null;
  return { host: found[1]!.toLowerCase(), pattern: found[2]! };
}

/**
 * Why `text` cannot be the address of a data file of `hosts` (the hosts of
 * the offline copy), or null: a full `https` address on one of them whose
 * path is an address pattern (`*`, `**`, `{number}`), without a query or a
 * named piece.
 */
export function dataAddressProblem(text: string, hosts: readonly string[]): string | null {
  const parts = dataAddressParts(text);
  if (!parts) {
    return 'must be a full https:// address and a path, without a query, a port, spaces or backslashes, such as https://data.example.org/planner/data.json';
  }
  if (!isNamedHost(parts.host, hosts)) {
    return `is on ${parts.host}, which is not one of the hosts of the offline copy (the site's hosts and offline.hosts)`;
  }
  const wrong = patternProblem(parts.pattern);
  if (wrong) return `has a path that ${wrong}`;
  const named = piecesOf(parts.pattern, true).pieces;
  if (named.length > 0) return `holds {${named[0]}}: a data file's address names no piece`;
  return null;
}

/**
 * Why `text` cannot be the address of the pictures of a data file of
 * `hosts`, or null: a full `https` address on one of them that holds
 * `{id}` once, and no other mark or `*`.
 */
export function pictureAddressProblem(text: string, hosts: readonly string[]): string | null {
  if (text.split(PICTURE_ID_MARK).length !== 2) {
    return `must hold ${PICTURE_ID_MARK} once, where the id of each picture goes`;
  }
  const filled = text.replace(PICTURE_ID_MARK, 'id');
  if (/[{}*\s\\]/u.test(filled)) {
    return `may hold no mark but ${PICTURE_ID_MARK}, no *, no spaces and no backslashes`;
  }
  let url: URL;
  try {
    url = new URL(filled);
  } catch {
    return 'must be a full https:// address, such as https://files.example.org/icons/{id}.png';
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) {
    return 'must be a full https:// address without a name, password, port or #';
  }
  const lower = text.toLowerCase();
  if (!lower.startsWith(`https://${url.host}/`) && !lower.startsWith(`https://${url.host}?`)) {
    return `must hold ${PICTURE_ID_MARK} after the host, never in it`;
  }
  if (!isNamedHost(url.hostname, hosts)) {
    return `is on ${url.hostname}, which is not one of the hosts of the offline copy (the site's hosts and offline.hosts)`;
  }
  return null;
}

/**
 * The entries of `dataPictures` an importer gives, checked against the
 * hosts of the copy: an entry with any part that is not usable is left
 * out, and so are those after the first {@link MAX_DATA_PICTURE_LISTS}.
 */
export function dataPicturesOf(value: unknown, hosts: readonly string[]): DataPictures[] {
  const out: DataPictures[] = [];
  for (const entry of Array.isArray(value) ? (value as unknown[]) : []) {
    if (out.length >= MAX_DATA_PICTURE_LISTS) break;
    if (typeof entry !== 'object' || entry === null) continue;
    const { data, ids, address } = entry as Record<string, unknown>;
    const texts = (list: unknown, most: number): string[] | null =>
      Array.isArray(list) &&
      list.length > 0 &&
      list.length <= most &&
      list.every((one) => typeof one === 'string')
        ? [...new Set(list)]
        : null;
    const files = texts(data, MAX_DATA_PICTURE_FILES);
    const paths = texts(ids, MAX_DATA_PICTURE_PATHS);
    if (!files || !paths || typeof address !== 'string') continue;
    if (files.some((one) => dataAddressProblem(one, hosts) !== null)) continue;
    if (paths.some((one) => dataPathProblem(one) !== null)) continue;
    if (pictureAddressProblem(address, hosts) !== null) continue;
    out.push({ data: files, ids: paths, address });
  }
  return out;
}

/**
 * Whether the answer kept at `url` is a data file of `entry`: on the host
 * of one of its addresses (with or without `www.`), its path matching that
 * address's path. The query is not compared.
 */
export function isPictureData(entry: Pick<DataPictures, 'data'>, url: string): boolean {
  let at: URL;
  try {
    at = new URL(url);
  } catch {
    return false;
  }
  if (at.protocol !== 'https:') return false;
  return entry.data.some((one) => {
    const parts = dataAddressParts(one);
    return (
      parts !== null &&
      isNamedHost(at.hostname, [parts.host]) &&
      patternMatches(parts.pattern, at.pathname)
    );
  });
}

/** An id of a value of a data file: a whole number of at least 0, or a text of {@link ID_TEXT}. */
function idOf(value: unknown): string | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
  }
  if (typeof value === 'string') {
    return value.length <= MAX_ID_CHARS && ID_TEXT.test(value) ? value : null;
  }
  return null;
}

/**
 * The addresses of the pictures `entry` names in a data file read as JSON
 * (`data`): each value each of its `ids` paths reaches that is an id (a
 * whole number, or a text of letters, digits, `_`, `-` and `.`) put in its
 * `address`, each once, in the order found, at most `most`. Any other
 * value (an object, a list, a fraction) names no picture.
 */
export function dataPictureAddresses(
  entry: Pick<DataPictures, 'ids' | 'address'>,
  data: unknown,
  most = MAX_DATA_PICTURES,
): string[] {
  const found = new Set<string>();
  for (const path of entry.ids) {
    for (const value of readDataPath(data, path)) {
      if (found.size >= most) return [...found];
      const id = idOf(value);
      if (id !== null) found.add(entry.address.replace(PICTURE_ID_MARK, id));
    }
  }
  return [...found];
}
