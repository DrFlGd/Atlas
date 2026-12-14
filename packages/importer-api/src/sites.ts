/**
 * What an importer says about the site of an address before anything is
 * read (see {@link AtlasImporter.siteInfo}), and the choices the person
 * makes for that site, which the app keeps per site:
 *
 * - how its pages are read, among the ways the importer offers for it
 *   ({@link ReadingWay}); the importer's first way until the person chooses;
 * - for a site whose pages may state no licence, what the person answered
 *   for it ({@link SiteLicence}): a known licence they confirmed, what they
 *   filled in (such as permission from the site's owner), or no licence.
 *
 * Nothing here reads a page: an importer answers from the address alone,
 * and the app asks it only to show the choices, never to fetch.
 */

import { NO_LICENCE_RECORDED, isPageWidth, type PageWidth } from '@atlas/schema';
import { isReadingWay, readsInWindow, type ReadingWay } from './fetching';
import type { AtlasImporter } from './index';
import {
  MAX_LINKS_AWAY,
  MAX_LINKS_PER_PAGE,
  MAX_PAGES_PER_SESSION,
  MAX_PICTURE_CONCURRENCY,
  MAX_STOP_AFTER_NO_DATA,
  READING_WAIT_SECONDS,
  type LayoutRead,
} from './siteRules';
import { answerRulesOf, type AnswerRules } from './answers';
import { isHostOrWildcard } from './hostNames';
import { dataPicturesOf, type DataPictures } from './offlinePictures';
import { MAX_ADDRESS_BEGINNINGS, addressBeginningProblem, selectorProblem } from './sitePatterns';

/** What an importer says about the site of an address (see {@link AtlasImporter.siteInfo}). */
export interface SiteInfo {
  /**
   * The site's key, the same for every address of it: the app keeps the
   * person's choices for the site under it. Lowercase letters, digits and
   * `.`, `-`, `_`, `/`, `:`, at most {@link MAX_SITE_KEY_CHARS} characters,
   * such as `wiki.example.org` or `wiki.example.org/de`.
   */
  key: string;
  /**
   * The ways the site's pages can be read, each once, the importer's
   * default first. The app offers the others to choose from and never
   * switches by itself: a way the person chose stays until they choose
   * another.
   */
  ways: ReadingWay[];
  /**
   * Optional: one or two plain sentences about reading this site, which
   * the app shows where the person adds it and on its screen, such as what
   * the site's terms say. At most {@link MAX_NOTICE_CHARS} characters.
   */
  notice?: string;
  /**
   * Optional: the hosts besides the site's own that its pages load their
   * files from (its engine's file host, say), each a lowercase host name
   * or `*.` and a domain for every host under it (see `hostNames.ts`; an
   * app that does not know that form leaves such a host out), at most
   * {@link MAX_FILE_HOSTS}. A style sheet that a page read in a
   * window loaded from one of them, which the page cannot hand over, may be
   * fetched by an app that downloads and keeps the site's style sheets
   * (see `styles.ts`), with the rules of pages it fetches; one on any other
   * host is not. An app that does not know it leaves it out.
   */
  fileHosts?: string[];
  /** Legacy pause in seconds, for older importers. */
  pause?: number;
  /** The pause after a page, in milliseconds. */
  pauseMs?: number;
  /** How many pages of the site may be read at once. */
  concurrency?: number;
  /**
   * Optional: what the app does when the site answers with an error code
   * or not at all, by code, as the site's rules file sets it
   * (`reading.answers`, see `answers.ts`). It wins over the person's
   * Settings for this site; a rule the app cannot use is left out.
   */
  answers?: AnswerRules;
  /**
   * Optional: the name of the site rules file the importer reads the site
   * by (`<site id>.atlas-site.json`, or a reader's defaults), for the
   * person to see where its ways, notice and licence come from.
   */
  rulesFile?: string;
  /**
   * Optional: the answer for the site's licence that its site rules file
   * gives (a known licence, words filled in, or none). The importer uses
   * it for a page that states no licence while the person has not answered
   * for the site themselves, and the app shows it on the site's screen as
   * coming from that file. An answer the person gives wins over it.
   */
  rulesLicence?: RulesLicence;
  /**
   * Optional: how the layout of the site's pages is kept, as its site
   * rules file says (`layout.read`, see `siteRules.ts`): `seen`, as the
   * browser shows it (the default, also when this is left out); `stated`,
   * only as a page's HTML states it; `off`, one column. An app that lays a
   * page out itself to note where its blocks stand does so only for
   * `seen`. An app that does not know it leaves it out.
   */
  layoutRead?: LayoutRead;
  /**
   * Optional: the width the site's pages are shown at by default, as its
   * site rules file says (`layout.pageWidth`; see `pageWidth.ts` in
   * `@atlas/schema`). The importer writes it into the pack as well; this
   * is for an app that needs it before a pack is there, such as one that
   * lays a page out at that width. An app that does not know it leaves it
   * out.
   */
  pageWidth?: PageWidth;
  /**
   * Optional: the beginnings of addresses of the site this app never opens
   * on its own, as its site rules file says (`reading.keepOff`, see
   * `siteRules.ts`), each written as `addressBeginningProblem` asks and
   * matched by `addressBegins`, at most {@link MAX_ADDRESS_BEGINNINGS}. The
   * app does not fetch such an address when it reads the site by itself,
   * nor open it in its window, whatever `robots.txt` and a permission say.
   * What the person opens as they browse is kept as any page. An app that
   * does not know it leaves it out.
   */
  keepOff?: string[];
  /**
   * Optional: the site's own permission for this app to read some of its
   * addresses by itself where its `robots.txt` does not allow them, as a
   * file of the person's records it (`reading.permission`; no file an
   * importer comes with carries one). When the app reads the site by
   * itself, an address `allows` covers is read though `robots.txt` does
   * not allow it; every other address follows `robots.txt`, and
   * {@link keepOff} wins over it. Nothing else changes. An app that does
   * not know it leaves it out, and follows `robots.txt` for every address.
   */
  permission?: RecordedPermission;
  /**
   * Optional: an offline copy of the site, as its site rules file asks
   * (`offline`, see `siteRules.ts`): what an app built with downloads keeps
   * of the answers a page read in its window got, and how the copy is
   * shown. An app that does not know it leaves it out.
   */
  offline?: SiteOffline;
  /**
   * Optional: the pace of the site's pictures, as its site rules file sets
   * it (`pictures.pauseMs`, `pictures.concurrency`): the pause after each
   * picture, in milliseconds, and the pictures fetched at once. Without
   * them the app's download settings hold, one picture at a time.
   */
  picturePauseMs?: number;
  pictureConcurrency?: number;
  /**
   * Optional: how long a window of the app waits for a page of the site,
   * in seconds (`reading.waitSeconds`), within the limits an importer may
   * set; the importer's own wait without it.
   */
  waitSeconds?: number;
  /** Optional: pages in a row without their data before a session stops (`reading.stopAfterNoData`). */
  stopAfterNoData?: number;
  /**
   * Optional: `false` when "Check for changes" must not ask the site's
   * pages again with what it said of them last time (`If-None-Match`,
   * `If-Modified-Since`): a site that answers them wrongly
   * (`reading.conditionalRequests`). Each page is then read again and
   * compared. Left out, the app asks that way.
   */
  conditionalRequests?: false;
  /**
   * Optional: the pause before the window kept for a session moves to the
   * next page of the site, where no `pauseMs` is set (`reading.windowPauseMs`).
   */
  windowPauseMs?: number;
  /**
   * Optional: how many steps of links a session may follow from the pages
   * ticked (`pages.limits.linksAway`, and `contents.follow`), and how many
   * pages one session may hold at most (`pages.limits.pagesPerSession`).
   */
  linksAway?: number;
  pagesPerSession?: number;
  /**
   * Optional: the most links of one page the importer hands over
   * (`pages.limits.linksPerPage`), so that the app can say when a page
   * reached it.
   */
  linksPerPage?: number;
}

/**
 * Hosts, tool pages and selectors {@link SiteOffline} holds at most. The
 * hosts are those of a rules file and each with or without `www.` (a host
 * of a file includes it), as many as the shell keeps (`MAX_HOSTS` of the
 * desktop shell's `offline/store.rs`).
 */
export const MAX_OFFLINE_SITE_HOSTS = 40;
export const MAX_OFFLINE_SITE_TOOLS = 10;
export const MAX_OFFLINE_SITE_HIDE = 20;

/**
 * An offline copy of a site (see {@link SiteInfo.offline}), for the
 * address it was asked for: everything in full, nothing left to fill in.
 */
export interface SiteOffline {
  /**
   * The hosts whose answers are kept (GET, status 200): the host of the
   * address first, then the others its file names, each a lowercase host
   * name or `*.` and a domain for every host under it (`*.example.org`,
   * see `hostNames.ts`), at most {@link MAX_OFFLINE_SITE_HOSTS}. The copy
   * lists the host names it kept answers from, never the `*.` form.
   */
  hosts: string[];
  /**
   * The site's tool pages for the game of the address, each a full `https`
   * address on one of `hosts`, opened once per game in the window so that
   * their code and data are kept; never read as a page. At most
   * {@link MAX_OFFLINE_SITE_TOOLS}.
   */
  tools: string[];
  /** Selectors of elements hidden in the offline window, at most {@link MAX_OFFLINE_SITE_HIDE}. */
  hide: string[];
  /**
   * Optional: pictures a kept data file names (`offline.dataPictures` of a
   * rules file, see `offlinePictures.ts`), each entry's addresses on
   * `hosts`. After a session that kept such a data file, an app with
   * downloads fetches each picture the copy does not hold yet and adds it
   * to the copy. An app that does not know the field fetches none.
   */
  pictures?: DataPictures[];
}

/**
 * An offline copy an importer gives, checked: nothing when its hosts are
 * not host names; tool pages that are not `https` on those hosts,
 * selectors that are not one selector each, and entries of pictures of
 * data files with any part that is not usable, are left out.
 */
export function siteOfflineOf(value: unknown): SiteOffline | null {
  if (typeof value !== 'object' || value === null) return null;
  const { hosts, tools, hide } = value as Record<string, unknown>;
  if (!Array.isArray(hosts) || hosts.length === 0 || hosts.length > MAX_OFFLINE_SITE_HOSTS) {
    return null;
  }
  const names: string[] = [];
  for (const host of hosts as unknown[]) {
    if (typeof host !== 'string' || !isHostOrWildcard(host)) return null;
    if (!names.includes(host)) names.push(host);
  }
  const pages: string[] = [];
  for (const tool of Array.isArray(tools) ? (tools as unknown[]) : []) {
    if (pages.length >= MAX_OFFLINE_SITE_TOOLS || typeof tool !== 'string') continue;
    let url: URL;
    try {
      url = new URL(tool);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) continue;
    if (!names.includes(url.hostname)) continue;
    url.hash = '';
    if (!pages.includes(url.href)) pages.push(url.href);
  }
  const selectors: string[] = [];
  for (const one of Array.isArray(hide) ? (hide as unknown[]) : []) {
    if (selectors.length >= MAX_OFFLINE_SITE_HIDE || typeof one !== 'string') continue;
    if (selectorProblem(one) === null && !/[<@\\]/u.test(one) && !selectors.includes(one)) {
      selectors.push(one);
    }
  }
  const pictures = dataPicturesOf((value as Record<string, unknown>).pictures, names);
  return {
    hosts: names,
    tools: pages,
    hide: selectors,
    ...(pictures.length > 0 ? { pictures } : {}),
  };
}

/** A permission a site gave, as a file of the person's records it (see {@link SiteInfo.permission}). */
export interface RecordedPermission {
  /** Who gave it, in the person's own words, at most 200 characters. */
  from: string;
  /** The day it was given, such as `2026-11-16`. */
  on: string;
  /** The beginnings of the addresses it covers, at least one. */
  allows: string[];
}

/** A licence answer as a site rules file gives it: a {@link SiteLicence} without a time. */
export type RulesLicence =
  | Omit<ConfirmedLicence, 'confirmedAt'>
  | Omit<FilledInLicence, 'confirmedAt'>
  | Omit<NoLicence, 'confirmedAt'>;

export const MIN_SITE_PAUSE = 1;
export const MAX_SITE_PAUSE = 60;

export const MAX_SITE_KEY_CHARS = 200;
export const MAX_NOTICE_CHARS = 500;
export const MAX_FILE_HOSTS = 20;
const SITE_KEY = /^[a-z0-9][a-z0-9.:/_-]*$/;

/**
 * A licence the person confirmed for a site whose pages state none: one of
 * {@link CONFIRMABLE_LICENCES}. Apps 0.12.0 and 0.13.0 kept it without
 * `basis`, and an answer without one is still this.
 */
export interface ConfirmedLicence {
  basis?: 'confirmed';
  /** As {@link CONFIRMABLE_LICENCES} names it, such as `CC BY-SA 4.0`. */
  name: string;
  /** The address of its deed. */
  url: string;
  /** When the person confirmed it (ISO time). */
  confirmedAt: string;
}

/**
 * What the person filled in for a site whose pages state no licence, such
 * as permission they were given by the site's owner. Pages read under it
 * are kept for the person's own use.
 */
export interface FilledInLicence {
  basis: 'permission';
  /**
   * The words to show under each page: a licence's name or a sentence, such
   * as "Permission from the site's owner for personal use". 1 to
   * {@link MAX_LICENCE_WORDS} characters.
   */
  name: string;
  /** Optional: the address where its terms can be read, `https` only. */
  url?: string;
  /** Optional: who gave it, at most {@link MAX_GIVEN_BY} characters. */
  givenBy?: string;
  /** Optional: when it was given, a date such as `2026-11-16`. */
  givenOn?: string;
  /** Optional: the person's own note, at most {@link MAX_LICENCE_NOTE} characters. */
  note?: string;
  /** When the person answered (ISO time). */
  confirmedAt: string;
}

/**
 * No licence recorded for a site whose pages state none: nothing is said
 * about permission, and its pages are kept for the person's own use. Its
 * name is always {@link NO_LICENCE_RECORDED}.
 */
export interface NoLicence {
  basis: 'none';
  name: string;
  /** When the person answered (ISO time). */
  confirmedAt: string;
}

/**
 * What the person answered for a site whose pages state no licence, kept
 * per site (see `ImportFailure.askLicence` of the contract). A page that states a
 * licence is read under it whatever the answer.
 */
export type SiteLicence = ConfirmedLicence | FilledInLicence | NoLicence;

export { NO_LICENCE_RECORDED };

export const MAX_LICENCE_WORDS = 200;
export const MAX_GIVEN_BY = 200;
export const MAX_LICENCE_NOTE = 1000;
const MAX_TERMS_ADDRESS = 2048;

/**
 * The licences the app offers the person to confirm for a site, in the
 * order shown: the Creative Commons licences wikis are commonly under.
 */
export const CONFIRMABLE_LICENCES: readonly { name: string; url: string }[] = [
  { name: 'CC BY-SA 4.0', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
  { name: 'CC BY-SA 3.0', url: 'https://creativecommons.org/licenses/by-sa/3.0/' },
  { name: 'CC BY-NC-SA 4.0', url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/' },
  { name: 'CC BY-NC-SA 3.0', url: 'https://creativecommons.org/licenses/by-nc-sa/3.0/' },
  { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
  { name: 'CC BY 3.0', url: 'https://creativecommons.org/licenses/by/3.0/' },
  { name: 'CC BY-NC 4.0', url: 'https://creativecommons.org/licenses/by-nc/4.0/' },
  { name: 'CC0 1.0', url: 'https://creativecommons.org/publicdomain/zero/1.0/' },
];

const isTime = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value));

/** Whether `value` is a licence the person may have confirmed: one of {@link CONFIRMABLE_LICENCES}, with a time. */
export function isConfirmedLicence(value: unknown): value is ConfirmedLicence {
  if (typeof value !== 'object' || value === null) return false;
  const { basis, name, url, confirmedAt } = value as Record<string, unknown>;
  return (
    (basis === undefined || basis === 'confirmed') &&
    isTime(confirmedAt) &&
    CONFIRMABLE_LICENCES.some((licence) => licence.name === name && licence.url === url)
  );
}

/** Whether `text` is an `https` address with no spaces and no name or password in it. */
export function isTermsAddress(text: string): boolean {
  if (text.length > MAX_TERMS_ADDRESS || !/^https:\/\/[^\s/?#@]+(?:[/?#]\S*)?$/i.test(text)) {
    return false;
  }
  try {
    return new URL(text).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Whether `text` is a date such as `2026-11-16` that is in the calendar. */
function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const time = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text);
}

/** Text trimmed, when it is text of 1 to `max` characters; null for none; undefined when it is not usable. */
function trimmed(value: unknown, max: number): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (text === '') return null;
  return text.length <= max ? text : undefined;
}

/**
 * What the person answered for a site, checked, with only its own fields:
 * a confirmed licence of {@link CONFIRMABLE_LICENCES} (with or without
 * `basis`, as older apps kept it), a filled in licence with its words and
 * the optional parts that are usable (an optional part that is not, such
 * as an address that is not `https`, makes the whole answer unusable), or
 * no licence. Null for anything else.
 */
export function siteLicenceOf(value: unknown): SiteLicence | null {
  if (isConfirmedLicence(value)) {
    return { name: value.name, url: value.url, confirmedAt: value.confirmedAt };
  }
  if (typeof value !== 'object' || value === null) return null;
  const answer = value as Record<string, unknown>;
  if (!isTime(answer.confirmedAt)) return null;
  const confirmedAt = answer.confirmedAt;
  if (answer.basis === 'none') return { basis: 'none', name: NO_LICENCE_RECORDED, confirmedAt };
  if (answer.basis !== 'permission') return null;
  const name = trimmed(answer.name, MAX_LICENCE_WORDS);
  const url = trimmed(answer.url, MAX_TERMS_ADDRESS);
  const givenBy = trimmed(answer.givenBy, MAX_GIVEN_BY);
  const givenOn = trimmed(answer.givenOn, 10);
  const note = trimmed(answer.note, MAX_LICENCE_NOTE);
  if (!name || url === undefined || givenBy === undefined || note === undefined) return null;
  if (givenOn === undefined || (givenOn !== null && !isDate(givenOn))) return null;
  if (url !== null && !isTermsAddress(url)) return null;
  return {
    basis: 'permission',
    name,
    ...(url ? { url } : {}),
    ...(givenBy ? { givenBy } : {}),
    ...(givenOn ? { givenOn } : {}),
    ...(note ? { note } : {}),
    confirmedAt,
  };
}

/** Whether pages read under an answer are kept for the person's own use: filled in, or none. */
export const forPersonalUse = (licence: SiteLicence): boolean =>
  licence.basis === 'permission' || licence.basis === 'none';

/** The site of an address as the app keys it when the importer says nothing: its host, without `www.`. */
function hostKey(url: string): string {
  try {
    const host = new URL(url.trim()).hostname.toLowerCase();
    return (host.startsWith('www.') ? host.slice(4) : host) || 'site';
  } catch {
    return 'site';
  }
}

/** Whether the importer can read a page the way `way` says. */
function canRead(
  importer: Pick<AtlasImporter, 'fetch' | 'pageReader' | 'browseReader'>,
  way: ReadingWay,
): boolean {
  switch (way) {
    case 'fetch':
      return importer.fetch !== undefined;
    case 'window':
      return importer.pageReader !== undefined;
    case 'browse':
      return importer.browseReader !== undefined;
  }
}

/**
 * What the importer says about the site of `url`, checked: a usable key,
 * the ways it offers that it can read in (it has `fetch` for `fetch`, a
 * `pageReader` for `window`, a `browseReader` for `browse`), each once, its notice trimmed,
 * its file hosts that are host names, each once, and what its site rules
 * file gives (a pause in its bounds, the file's name, a usable licence
 * answer); anything of those that is not usable is left out. Without
 * {@link AtlasImporter.siteInfo}, or when it gives nothing usable, the site
 * is its host and has one way, as before: `window` for a page that
 * `fetch.inWindow` opens in a window or an importer without `fetch`, else
 * `fetch`. Must not throw; an importer that throws counts as saying nothing.
 */
export function siteInfoOf(
  importer: Pick<AtlasImporter, 'siteInfo' | 'fetch' | 'pageReader' | 'browseReader'>,
  url: string,
): SiteInfo {
  const fallback: SiteInfo = {
    key: hostKey(url),
    ways: [importer.fetch && !readsInWindow(importer.fetch, url) ? 'fetch' : 'window'],
  };
  let given: unknown;
  try {
    given = importer.siteInfo ? importer.siteInfo(url.trim()) : null;
  } catch {
    given = null;
  }
  if (typeof given !== 'object' || given === null) return fallback;
  const {
    key,
    ways,
    notice,
    fileHosts,
    pause,
    pauseMs,
    concurrency,
    rulesFile,
    rulesLicence,
    layoutRead,
    pageWidth,
    keepOff,
    permission,
    answers,
    offline,
    picturePauseMs,
    pictureConcurrency,
    waitSeconds,
    stopAfterNoData,
    windowPauseMs,
    conditionalRequests,
    linksAway,
    pagesPerSession,
    linksPerPage,
  } = given as Record<string, unknown>;
  const whole = (value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
  if (typeof key !== 'string' || key.length > MAX_SITE_KEY_CHARS || !SITE_KEY.test(key)) {
    return fallback;
  }
  const offered: ReadingWay[] = [];
  for (const way of Array.isArray(ways) ? (ways as unknown[]) : []) {
    if (isReadingWay(way) && !offered.includes(way) && canRead(importer, way)) offered.push(way);
  }
  if (offered.length === 0) return fallback;
  const text = typeof notice === 'string' ? notice.trim() : '';
  const hosts: string[] = [];
  for (const host of Array.isArray(fileHosts) ? (fileHosts as unknown[]) : []) {
    if (hosts.length >= MAX_FILE_HOSTS) break;
    if (typeof host === 'string' && isHostOrWildcard(host) && !hosts.includes(host)) {
      hosts.push(host);
    }
  }
  const file =
    typeof rulesFile === 'string' && /^[a-z0-9][a-z0-9.-]{0,79}$/u.test(rulesFile)
      ? rulesFile
      : null;
  const answer = rulesLicenceOf(rulesLicence);
  return {
    key,
    ways: offered,
    ...(text ? { notice: text.slice(0, MAX_NOTICE_CHARS) } : {}),
    ...(hosts.length > 0 ? { fileHosts: hosts } : {}),
    ...(typeof pause === 'number' && pause >= MIN_SITE_PAUSE && pause <= MAX_SITE_PAUSE
      ? { pause }
      : {}),
    ...(typeof pauseMs === 'number' && Number.isSafeInteger(pauseMs) && pauseMs >= 0
      ? { pauseMs }
      : {}),
    ...(typeof concurrency === 'number' && Number.isSafeInteger(concurrency) && concurrency >= 1
      ? { concurrency }
      : {}),
    ...(file ? { rulesFile: file } : {}),
    ...(answer ? { rulesLicence: answer } : {}),
    ...(layoutRead === 'seen' || layoutRead === 'stated' || layoutRead === 'off'
      ? { layoutRead }
      : {}),
    ...(isPageWidth(pageWidth) ? { pageWidth } : {}),
    ...keepOffOf(keepOff),
    ...permissionOf(permission),
    ...answersOf(answers),
    ...offlineOf(offline),
    ...(whole(picturePauseMs, 0) ? { picturePauseMs } : {}),
    ...(whole(pictureConcurrency, 1, MAX_PICTURE_CONCURRENCY) ? { pictureConcurrency } : {}),
    ...(whole(waitSeconds, READING_WAIT_SECONDS.min, READING_WAIT_SECONDS.max)
      ? { waitSeconds }
      : {}),
    ...(whole(stopAfterNoData, 1, MAX_STOP_AFTER_NO_DATA) ? { stopAfterNoData } : {}),
    ...(whole(windowPauseMs, 0) ? { windowPauseMs } : {}),
    ...(conditionalRequests === false ? { conditionalRequests: false as const } : {}),
    ...(whole(linksAway, 0, MAX_LINKS_AWAY) ? { linksAway } : {}),
    ...(whole(pagesPerSession, 1, MAX_PAGES_PER_SESSION) ? { pagesPerSession } : {}),
    ...(whole(linksPerPage, 1, MAX_LINKS_PER_PAGE) ? { linksPerPage } : {}),
  };
}

/** The offline copy an importer gives, when it is usable. */
function offlineOf(value: unknown): { offline?: SiteOffline } {
  const offline = siteOfflineOf(value);
  return offline ? { offline } : {};
}

/** The usable rules of an importer's `answers`, when it gives any. */
function answersOf(value: unknown): { answers?: AnswerRules } {
  const rules = answerRulesOf(value);
  return Object.keys(rules).length > 0 ? { answers: rules } : {};
}

/** The beginnings of addresses of a list that are usable, each once, at most {@link MAX_ADDRESS_BEGINNINGS}. */
function beginningsOf(value: unknown): string[] {
  const out: string[] = [];
  for (const entry of Array.isArray(value) ? (value as unknown[]) : []) {
    if (out.length >= MAX_ADDRESS_BEGINNINGS) break;
    if (typeof entry === 'string' && addressBeginningProblem(entry) === null) {
      if (!out.includes(entry)) out.push(entry);
    }
  }
  return out;
}

/** The addresses kept off that an importer gives, as {@link SiteInfo.keepOff}; none when none is usable. */
function keepOffOf(value: unknown): { keepOff?: string[] } {
  const list = beginningsOf(value);
  return list.length > 0 ? { keepOff: list } : {};
}

/**
 * A permission an importer gives, checked: who gave it and when, and the
 * addresses it covers, each usable. Nothing when any part of it is not
 * (the app then follows `robots.txt` for every address).
 */
function permissionOf(value: unknown): { permission?: RecordedPermission } {
  if (typeof value !== 'object' || value === null) return {};
  const { from, on, allows } = value as Record<string, unknown>;
  const who = trimmed(from, MAX_GIVEN_BY);
  const when = trimmed(on, 10);
  if (!who || !when || !isDate(when) || !Array.isArray(allows)) return {};
  const list = beginningsOf(allows);
  if (list.length === 0 || list.length !== allows.length) return {};
  return { permission: { from: who, on: when, allows: list } };
}

/**
 * A licence answer a site rules file gives, checked as the person's answer
 * is ({@link siteLicenceOf}), without a time; null for anything else.
 */
export function rulesLicenceOf(value: unknown): RulesLicence | null {
  if (typeof value !== 'object' || value === null) return null;
  const answer = siteLicenceOf({ ...value, confirmedAt: '2000-01-01T00:00:00.000Z' });
  if (!answer) return null;
  const { confirmedAt: _, ...rest } = answer;
  return rest;
}

/** The way a site is read: the one the person chose when the importer still offers it, else the importer's first. */
export function readingWayOf(info: SiteInfo, chosen?: unknown): ReadingWay {
  return isReadingWay(chosen) && info.ways.includes(chosen) ? chosen : info.ways[0]!;
}
