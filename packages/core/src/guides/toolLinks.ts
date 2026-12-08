import type { ToolLink } from '@atlas/schema';
import { linkAddressPattern } from './mapLinks';

/**
 * Whether a web link leads to a tool of the game's site (the manifest's
 * `toolLinks`, see `toolLinks.ts` in the schema package): its host is one
 * of an entry's (with or without `www.`, `http` or `https`) and its whole
 * path matches the entry's address (a `/` at the end ignored, case
 * counting). Its query and its `#…` do not count.
 */
export function toolLinkFits(links: readonly ToolLink[], href: string): boolean {
  if (links.length === 0 || !/^https?:\/\//iu.test(href)) return false;
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase().replace(/^www\./u, '');
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/u, '') : url.pathname;
  return links.some(
    (link) => link.hosts.includes(host) && linkAddressPattern(link.address).test(path),
  );
}
