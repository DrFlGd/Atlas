/**
 * Site rules files: one JSON file per site that tells an importer which
 * addresses are the site's pages, how they may be read and which licence
 * to record, so that a site can be added without a new release of the
 * software. The format and the guide for writing one are public
 * (`site-rules/atlas-site-rules.md` in this package, with the JSON Schema
 * `site-rules/atlas-site-rules.schema.json` made from the schemas here);
 * the readers that read the pages, and every real site's file, belong to
 * the importers.
 *
 * A file is data only: no field holds a script, a sign-in, a cookie, a
 * token or a request header. It is checked strictly ({@link checkSiteRules}):
 * a field this format does not name, a value of the wrong form or a version
 * this app does not know refuses the whole file, with each problem in plain
 * words naming its field. Nothing is guessed and nothing is half used.
 *
 * Three shapes share the format:
 *
 * - a site file, `<site id>.atlas-site.json`: `site` and its `parts` (one
 *   map, wiki or guide each), each read by a built-in reader of an importer
 *   or by `rules`, the general reader that follows the file;
 * - a reader's defaults, `<reader>.reader.atlas-site.json`: the ways, the
 *   pause, the notice, the picture hosts and the licence form of every site
 *   that reader recognises by its address when no site file says otherwise.
 *
 * - a refusal, `<id>.refused.atlas-site.json`: a site that is not read at
 *   all, by a domain and every host under it.
 *
 * A site file or a reader's defaults may say how a game is found on its
 * site by its name (`find`, read by `findRules.ts`): addresses made from
 * the name, the site's search page, or its list page.
 *
 * A file states a site's limits, and the person checks every file by hand
 * before switching it on: a file of theirs may widen what a file an
 * importer comes with says of the same site, and the importer says what it
 * widens (`ImporterSites.widens`, with what every file widens in its
 * `reading` section, {@link readingWidenings}). What is no site's to decide
 * has no field: there is none for another identity, reading past a rate limit,
 * or answering a check that asks
 * whether the reader is a person. A file may keep the app off addresses
 * (`reading.keepOff`), and a file of the person's may record the site's
 * own permission to read some addresses by itself where `robots.txt` does
 * not allow them (`reading.permission`); nothing else reads past it.
 */

import { isNamedHost, wildcardDomainOf, wildcardDomainProblem } from './hostNames';
import {
  GAME_ID_PATTERN,
  MAP_LINK_ID_MARK,
  MAP_LINK_QUERY_PATTERN,
  MAX_SITE_WIDTH,
  LOOK_CHOICES,
  LOOK_FONT_NAME,
  MIN_SITE_WIDTH,
  PAGE_WIDTHS,
  ROUTE_TYPES,
  hasIdMark,
} from '@atlas/schema';
import { z } from 'zod';
import {
  MAX_ADDRESS_BEGINNINGS,
  addressBeginningProblem,
  addressBegins,
  beginningsOverlap,
  dataPathProblem,
  dataPathSteps,
  fillPieces,
  HOST_GAME_PIECE,
  holdsNumberMark,
  isGameHost,
  pagePathProblem,
  patternProblem,
  piecesOf,
  selectorProblem,
  type PieceValues,
} from './sitePatterns';
import { answerRulesSchema } from './answers';
import { READING_WAYS, type ReadingWay } from './fetching';
import {
  MAX_DATA_PICTURE_FILES,
  MAX_DATA_PICTURE_LISTS,
  MAX_DATA_PICTURE_PATHS,
  dataAddressProblem,
  dataPicturesOf,
  pictureAddressProblem,
} from './offlinePictures';
import {
  CONFIRMABLE_LICENCES,
  MAX_NOTICE_CHARS,
  MAX_OFFLINE_SITE_HOSTS,
  rulesLicenceOf,
  siteOfflineOf,
  type RulesLicence,
  type SiteOffline,
} from './sites';
import type { SiteRulesWidening } from './siteTrial';

/** The value of `format` in every site rules file. */
export const SITE_RULES_FORMAT = 'atlas-site-rules';
/**
 * The one version of the format this app reads. It changes only for a
 * change an older app could not read right; a field added to the format
 * raises {@link SITE_RULES_MINOR} instead.
 */
export const SITE_RULES_VERSION = 1;
/**
 * The newest minor version of the format this app reads: version 1.0 is
 * every field of version 1 up to Atlas 1.0; 1.1 adds a host written `*.`
 * and a domain in `pictures.hosts` and `offline.hosts` (see
 * {@link fileHostProblem}); 1.2 adds `offline.everyPage`,
 * `offline.dataPictures`, `article.missingWords`, `pages.onlyFrom` and the
 * mark `{number}` of an address pattern (see {@link minorTwoProblems}); 1.3
 * adds the file of the person's that builds on a shipped file and holds only
 * its changes (`buildsOn`, see `siteRulesChanges.ts`) and
 * `reading.conditionalRequests` (see {@link minorThreeProblems}). A file that uses a field or a form added
 * later says so with `"minor"` (its minor version), so an app that does
 * not know that field refuses the file with one sentence that a newer app
 * reads it, rather than a problem for each field it does not know. A file
 * without `minor` is 1.0. A file is checked strictly at every minor
 * version: a limit an app does not know is never skipped.
 */
export const SITE_RULES_MINOR = 3;
/** A site rules file larger than this (as UTF-8) is refused. */
export const MAX_SITE_RULES_BYTES = 64 * 1024;
/** The end of every site rules file's name. */
export const SITE_RULES_SUFFIX = '.atlas-site.json';
/** The end of the name of a reader's defaults file. */
export const READER_DEFAULTS_SUFFIX = `.reader${SITE_RULES_SUFFIX}`;
/** The end of the name of a refusal file. */
export const REFUSAL_SUFFIX = `.refused${SITE_RULES_SUFFIX}`;

/** The `reader` of a part read by the general reader, which follows the file. */
export const RULES_READER = 'rules';
/** The reader of a part whose addresses are videos and lists of videos, read with yt-dlp. */
export const VIDEO_READER = 'video';
/** Parts one site file holds at most. */
export const MAX_SITE_PARTS = 6;
/** Problems of one file reported at most. */
export const MAX_SITE_RULES_PROBLEMS = 50;
/** The longest address a file may hold. */
export const MAX_SITE_ADDRESS_CHARS = 2048;

/** A site id: 3 to 40 of `a-z`, `0-9` and `-`, starting and ending with a letter or digit. */
export const SITE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/u;
/** A reader's name: lowercase letters, digits and inner dashes, at most 40 characters. */
export const READER_NAME_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
/**
 * A host name as a file writes it: lowercase labels of letters, digits and
 * inner hyphens, at least two, the last starting with a letter; no scheme,
 * path, port, wildcard or leading `www.`.
 */
const HOST_PATTERN =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;

/** The words of a licence `known` may name: the licences the app offers to confirm. */
export const KNOWN_LICENCE_NAMES: readonly string[] = CONFIRMABLE_LICENCES.map((l) => l.name);

// ---------------------------------------------------------------------------
// The forms of single fields

/** Adds the problem a check finds in a text, if any. */
const checked =
  (problem: (text: string) => string | null) => (text: string, ctx: z.RefinementCtx) => {
    const found = problem(text);
    if (found) ctx.addIssue({ code: 'custom', message: found, input: text });
  };

const text = (max: number) => z.string().min(1).max(max);

/** Whether `text` is a date such as `2026-11-16` that is in the calendar. */
export function isCalendarDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(text)) return false;
  const time = Date.parse(`${text}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text);
}

/** Why `text` cannot be a host name of a file, or null. */
export function hostProblem(text: string): string | null {
  if (/^[a-z]+:\/\//iu.test(text)) return 'must be a host name only, without https://';
  if (/[/:?#@*\s]/u.test(text)) {
    return 'must be a host name only, without a path, port, wildcard or spaces, such as wiki.example.org';
  }
  if (text !== text.toLowerCase()) return 'must be written in lower case';
  if (text.startsWith('www.'))
    return 'must be written without www. (the same host with www. is included)';
  if (!HOST_PATTERN.test(text)) return 'must be a host name such as wiki.example.org';
  return null;
}

/** How a file writes `*.` and a domain, for a problem's words. */
const WILDCARD_FORM =
  'may hold * only as *. at its beginning, followed by a domain, such as *.example.org';

/**
 * Why `text` cannot be a host of a site's files (`pictures.hosts`,
 * `offline.hosts`), or null: a host name as {@link hostProblem} takes it,
 * or `*.` and a domain, which stands for every host under the domain and
 * not the domain itself (see `hostNames.ts`).
 */
export function fileHostProblem(text: string): string | null {
  const domain = wildcardDomainOf(text);
  if (domain === null) return text.includes('*') ? WILDCARD_FORM : hostProblem(text);
  if (domain.includes('*')) return WILDCARD_FORM;
  if (!domain.includes('.')) {
    return 'must name a domain of the site after *., such as *.example.org, never a top-level domain alone';
  }
  return hostProblem(domain) ?? wildcardDomainProblem(domain);
}

const date = z
  .string()
  .superRefine(
    checked((value) =>
      isCalendarDate(value) ? null : 'must be a date written as YYYY-MM-DD, such as 2026-11-16',
    ),
  );
const host = z.string().superRefine(checked(hostProblem));
/**
 * The problems of hosts written `*.` and a domain in a file that does not
 * say it uses version 1.1 of the format, which adds them: an older app
 * would refuse each such host on its own, so the file says `"minor": 1`
 * and such an app refuses it in one sentence.
 */
function wildcardMinorProblems(
  minor: number | undefined,
  lists: readonly [Path, readonly string[] | undefined][],
): SiteRulesProblem[] {
  if ((minor ?? 0) >= 1) return [];
  return lists.flatMap(([at, hosts]) =>
    (hosts ?? []).flatMap((name, n) =>
      wildcardDomainOf(name) === null
        ? []
        : [
            {
              field: fieldPath([...at, n]),
              message:
                'is written with *., which version 1.1 of the format adds: the file says so with "minor": 1',
            },
          ],
    ),
  );
}

/**
 * The problems of the fields version 1.2 of the format adds
 * (`offline.everyPage`, `offline.dataPictures`, `article.missingWords`,
 * `pages.onlyFrom`, and the mark `{number}` in an address pattern) in a file that does not say it
 * uses 1.2: an older app would refuse each such field on its own, so the
 * file says `"minor": 2` and such an app refuses it in one sentence.
 * `parts` are the parts, or a reader's defaults, each with where it stands.
 */
function minorTwoProblems(
  minor: number | undefined,
  parts: readonly [Path, Record<string, unknown>][],
  find?: { ways: readonly { include?: readonly string[] }[] },
): SiteRulesProblem[] {
  if ((minor ?? 0) >= 2) return [];
  const problems: SiteRulesProblem[] = [];
  const says = (field: string) =>
    `is a field of version 1.2 of the format: the file says so with "minor": 2 (${field})`;
  // An address pattern with {number}, which 1.2 adds.
  const marked = (at: Path, pattern: unknown) => {
    if (typeof pattern === 'string' && holdsNumberMark(pattern)) {
      problems.push({
        field: fieldPath(at),
        message:
          'holds {number}, which version 1.2 of the format adds: the file says so with "minor": 2',
      });
    }
  };
  (find?.ways ?? []).forEach((way, w) => {
    (way.include ?? []).forEach((one, m) => {
      marked(['find', 'ways', w, 'include', m], one);
    });
  });
  for (const [here, part] of parts) {
    for (const [at, pattern] of patternsOf(part)) marked([...here, ...at], pattern);
    const pages = part.pages as { onlyFrom?: unknown } | undefined;
    if (pages?.onlyFrom !== undefined) {
      problems.push({
        field: fieldPath([...here, 'pages', 'onlyFrom']),
        message: says('pages followed only from some pages'),
      });
    }
    const offline = part.offline as { everyPage?: unknown; dataPictures?: unknown } | undefined;
    if (offline?.everyPage !== undefined) {
      problems.push({
        field: fieldPath([...here, 'offline', 'everyPage']),
        message: says('keep every page'),
      });
    }
    if (offline?.dataPictures !== undefined) {
      problems.push({
        field: fieldPath([...here, 'offline', 'dataPictures']),
        message: says('pictures a data file names'),
      });
    }
    const article = part.article as { missingWords?: unknown } | undefined;
    if (article?.missingWords !== undefined) {
      problems.push({
        field: fieldPath([...here, 'article', 'missingWords']),
        message: says('words of a page not found'),
      });
    }
  }
  return problems;
}

/**
 * The fields of version 1.3 of the format a file uses without saying so
 * (`"minor": 3`): `reading.conditionalRequests`.
 */
function minorThreeProblems(
  minor: number | undefined,
  parts: readonly [Path, Record<string, unknown>][],
): SiteRulesProblem[] {
  if ((minor ?? 0) >= 3) return [];
  return parts.flatMap(([here, part]) => {
    const reading = part.reading as { conditionalRequests?: unknown } | undefined;
    return reading?.conditionalRequests === undefined
      ? []
      : [
          {
            field: fieldPath([...here, 'reading', 'conditionalRequests']),
            message:
              'is a field of version 1.3 of the format: the file says so with "minor": 3 (asking pages again only if they changed)',
          },
        ];
  });
}

/**
 * The address patterns of a part (or of a reader's defaults), each with
 * where it stands: `pages.include` and `exclude`, `pages.onlyFrom`, the
 * pages of `menu.sections` and `article.toolLinks`.
 */
function patternsOf(part: Record<string, unknown>): [Path, unknown][] {
  const found: [Path, unknown][] = [];
  const list = (at: Path, patterns: readonly unknown[] | undefined) => {
    (patterns ?? []).forEach((one, n) => {
      found.push([[...at, n], one]);
    });
  };
  const pages = part.pages as
    | {
        include?: unknown[];
        exclude?: unknown[];
        onlyFrom?: { pages?: unknown; from?: unknown[] }[];
      }
    | undefined;
  list(['pages', 'include'], pages?.include);
  list(['pages', 'exclude'], pages?.exclude);
  (pages?.onlyFrom ?? []).forEach((rule, n) => {
    found.push([['pages', 'onlyFrom', n, 'pages'], rule.pages]);
    list(['pages', 'onlyFrom', n, 'from'], rule.from);
  });
  const menu = part.menu as
    | { sections?: { page?: unknown; pages?: unknown[]; groups?: { pages?: unknown[] }[] }[] }
    | undefined;
  (menu?.sections ?? []).forEach((section, n) => {
    found.push([['menu', 'sections', n, 'page'], section.page]);
    list(['menu', 'sections', n, 'pages'], section.pages);
    (section.groups ?? []).forEach((group, g) => {
      list(['menu', 'sections', n, 'groups', g, 'pages'], group.pages);
    });
  });
  const article = part.article as { toolLinks?: { address?: unknown }[] } | undefined;
  (article?.toolLinks ?? []).forEach((link, n) => {
    found.push([['article', 'toolLinks', n, 'address'], link.address]);
  });
  return found;
}

/** A host of a site's files: a host name, or `*.` and a domain (see {@link fileHostProblem}). */
const fileHost = z.string().superRefine(checked(fileHostProblem));
/** A host of `site.hosts`: a host name, or `{game}.` and the domain of a site with one host per game. */
const siteHost = z
  .string()
  .superRefine(
    checked((text) =>
      isGameHost(text)
        ? hostProblem(text.slice(HOST_GAME_PIECE.length))
        : /[{}]/u.test(text)
          ? 'may hold { and } only as {game}. at its beginning, for a site with one host per game, such as {game}.wiki.example.org'
          : hostProblem(text),
    ),
  );
const selector = z.string().superRefine(checked(selectorProblem));
const pattern = z.string().superRefine(checked(patternProblem));
const dataPath = z.string().superRefine(checked(dataPathProblem));
const pagePath = z.string().superRefine(checked((value) => pagePathProblem(value)));
const storePath = z.string().superRefine(checked((value) => pagePathProblem(value, true)));
/** An address: a full `https://` address on one of the site's hosts, or a path beginning with `/` (checked against the hosts once the whole file is read). */
const address = z.string().min(1).max(MAX_SITE_ADDRESS_CHARS);
const termsAddress = z
  .string()
  .max(MAX_SITE_ADDRESS_CHARS)
  .superRefine(
    checked((value) =>
      /^https:\/\/[^\s/?#@]+(?:[/?#]\S*)?$/iu.test(value)
        ? null
        : 'must be a full https:// address, without spaces',
    ),
  );

/** A list in which each entry is there once. */
function once<T extends z.ZodType>(entry: T, what: string) {
  return z.array(entry).superRefine((list, ctx) => {
    list.forEach((item, index) => {
      if (list.indexOf(item) !== index) {
        ctx.addIssue({
          code: 'custom',
          message: `${JSON.stringify(item)} is listed twice; list each ${what} once`,
          path: [index],
          input: item,
        });
      }
    });
  });
}

const reader = z
  .string()
  .max(40)
  .regex(READER_NAME_PATTERN, 'must be the name of a reader: lowercase letters, digits and dashes');

const builtInReader = reader.refine((name) => name !== RULES_READER && name !== VIDEO_READER, {
  message: `must be the name of a built-in reader; ${RULES_READER} and ${VIDEO_READER} have no defaults of their own`,
});

// ---------------------------------------------------------------------------
// Blocks every part may have

/** Legacy `reading.pause` in seconds; new files use `pauseMs`. */
export const READING_PAUSE_SECONDS = { min: 1, max: 60 } as const;

/**
 * `reading.waitSeconds`: how long a window of the app waits for a page to
 * hand over what its reader reads, in seconds. Without it, the importer's
 * own wait, else {@link DEFAULT_READING_WAIT_SECONDS}.
 */
export const READING_WAIT_SECONDS = { min: 30, max: 900 } as const;
/** The wait for a page in a window when neither a file nor its importer sets one, in seconds. */
export const DEFAULT_READING_WAIT_SECONDS = 300;
/**
 * `reading.stopAfterNoData`: pages in a row that end without what their
 * reader reads before a session stops. Without it, this many.
 */
export const DEFAULT_STOP_AFTER_NO_DATA = 2;
/** The most pages in a row without data a file may let a session go on after. */
export const MAX_STOP_AFTER_NO_DATA = 20;
/**
 * `reading.windowPauseMs`: the pause before the window kept for a session
 * moves to the next page of the same site, where the file sets no
 * `pauseMs`. Without it, this many milliseconds.
 */
export const DEFAULT_WINDOW_PAUSE_MS = 1000;
/** `pictures.concurrency`: the most pictures of a site a file may let download at once. */
export const MAX_PICTURE_CONCURRENCY = 32;
/** `pages.limits.linksAway`: the most steps of links a file may let a session follow. */
export const MAX_LINKS_AWAY = 20;
/** `pages.limits.pagesPerSession`: the most pages a file may let one session hold. */
export const MAX_PAGES_PER_SESSION = 100_000;
/**
 * `pages.limits.linksPerPage`: the most links of one page handed to the
 * app, and the default; the app keeps no more (`MAX_PAGE_LINKS`).
 */
export const MAX_LINKS_PER_PAGE = 1000;
/** `article.minWords`: the most words a file may ask a page to have. */
export const MAX_MIN_WORDS = 10_000;
/** Entries of `article.leaveOut` at most. */
export const MAX_LEAVE_OUT_RULES = 20;
/** Entries of `pictures.sameAs` at most. */
export const MAX_SAME_AS_RULES = 10;
/** Addresses `contents.address` may list at most: one page's fetches. */
export const MAX_CONTENTS_ADDRESSES = 4;
/** Entries of `video.stills` and of `video.frames` at most. */
export const MAX_VIDEO_ADDRESS_RULES = 10;
/** The piece that names a video in `video.stills`, `video.frames` and `video.watch`. */
export const VIDEO_ID_MARK = '{id}';

/** A list of beginnings of addresses of the site (see `addressBeginningProblem`), each once. */
const addressBeginnings = once(
  z.string().superRefine(checked(addressBeginningProblem)),
  'address',
).max(MAX_ADDRESS_BEGINNINGS);

/**
 * `reading.permission`: the record of a site's own permission for this app
 * to read some of its addresses by itself (the way `fetch`) where its
 * `robots.txt` does not allow them: who gave it (`from`, in the person's
 * own words), the day it was given (`on`) and the beginnings of the
 * addresses it covers (`allows`, matched as `keepOff` is). It lifts the
 * live `robots.txt` for those addresses only, and nothing else: `keepOff`
 * wins over it, and the app's identity, its pause, stopping at the first
 * refusal, never answering a person check and never reusing a window's
 * cookies stay as they are. Only a file of the person's carries one: a
 * shipped file with a permission is refused ({@link checkShippedSiteRules}),
 * and a reader's defaults have no field for it.
 */
const permissionSchema = z.strictObject({
  from: text(200),
  on: date,
  allows: addressBeginnings.min(1),
});

export type SitePermission = z.infer<typeof permissionSchema>;

/**
 * The `reading` section of a reader's defaults: no permission, which only
 * one site can give.
 *
 * `keepOff` lists the beginnings of addresses of the site this app never
 * opens on its own (see `addressBegins`): neither when it reads the site
 * by itself (`fetch`) nor when it steers its window (`window`). What the
 * person opens as they browse is theirs, and is kept as any page they
 * open. It adds to the site's live `robots.txt` and never loosens it, and
 * no permission lifts it. A part's list takes the place of its reader's
 * defaults' list; an empty one keeps the app off no address.
 *
 * `answers` sets what the app does when the site answers with an error
 * code or not at all, by code (see `answers.ts`): it wins over Settings
 * for this site. A part's rule for a code takes the place of its reader's
 * defaults' rule for that code. 429 and 503 can only pause or stop.
 *
 * `conditionalRequests` (1.3): `false` keeps "Check for changes" from
 * asking a page again with what the site said of it last time
 * (`If-None-Match` with its `ETag`, `If-Modified-Since` with its
 * `Last-Modified`), for a site that answers those wrongly: each page is
 * read again in full and compared instead. Left out, or `true`, the app
 * asks that way, and a site that answers 304 has the page left as it is.
 */
const readingDefaultsSchema = z.strictObject({
  ways: once(z.enum(READING_WAYS as readonly [ReadingWay, ...ReadingWay[]]), 'way')
    .min(1)
    .max(READING_WAYS.length),
  pause: z.number().min(READING_PAUSE_SECONDS.min).max(READING_PAUSE_SECONDS.max).optional(),
  pauseMs: z.number().int().min(0).optional(),
  concurrency: z.number().int().min(1).optional(),
  keepOff: addressBeginnings.optional(),
  answers: answerRulesSchema.optional(),
  waitSeconds: z
    .number()
    .int()
    .min(READING_WAIT_SECONDS.min)
    .max(READING_WAIT_SECONDS.max)
    .optional(),
  stopAfterNoData: z.number().int().min(1).max(MAX_STOP_AFTER_NO_DATA).optional(),
  windowPauseMs: z.number().int().min(0).optional(),
  conditionalRequests: z.boolean().optional(),
});

/** The `reading` section of a part of a site file. */
const readingSchema = z.strictObject({
  ...readingDefaultsSchema.shape,
  permission: permissionSchema.optional(),
});

const queryName = z
  .string()
  .regex(/^[A-Za-z0-9_.-]{1,50}$/u, 'must be the name of a parameter, such as page');

/**
 * One entry of `pictures.sameAs`: addresses on `host` whose path begins
 * with `path` that name the same picture at other sizes, by parameters
 * after `?`. The parameters of `dropQuery` are left out of the picture's
 * identity, so that every size is one picture, fetched once; `width` and
 * `scale`, two of them, give the width a copy asks for (`width` times
 * `scale`), so that the largest copy a page shows is the one kept.
 */
const sameAsSchema = z.strictObject({
  host,
  path: z
    .string()
    .max(200)
    .regex(/^\/\S*$/u, 'must be the beginning of a path, starting with /'),
  dropQuery: once(queryName, 'parameter').min(1).max(20),
  width: queryName.optional(),
  scale: queryName.optional(),
});

export type PictureSameAs = z.infer<typeof sameAsSchema>;

/**
 * The pace of a site's pictures, which download after its pages: the
 * pause after each picture (`pauseMs`) and the pictures fetched at once
 * (`concurrency`). Without them, the person's download settings, one at a
 * time. Pictures of different sites download side by side.
 */
const picturePaceFields = {
  pauseMs: z.number().int().min(0).optional(),
  concurrency: z.number().int().min(1).max(MAX_PICTURE_CONCURRENCY).optional(),
  sameAs: z.array(sameAsSchema).min(1).max(MAX_SAME_AS_RULES).optional(),
};

/** `pictures` of a part with a built-in reader, and of a reader's defaults: its hosts, pace and sizes. */
const pictureHostsSchema = z.strictObject({
  hosts: once(fileHost, 'host').max(10).optional(),
  ...picturePaceFields,
});

const attributeName = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,40}$/u, 'must be an attribute name, such as src');

/** `pictures` of a part read by `rules`. */
const rulesPicturesSchema = z.strictObject({
  hosts: once(fileHost, 'host').max(10).optional(),
  ...picturePaceFields,
  source: z.array(attributeName).min(1).max(5).optional(),
  full: z.enum(['same', 'link', 'srcset', 'attribute', 'thumb']).optional(),
  fullAttribute: attributeName.optional(),
  skip: z.array(selector).max(20).optional(),
});

const credit = text(120).optional();
/** With a form that answers for the licence: the licence a page states is not read, the file's answer counts. */
const overridesPage = z.literal(true).optional();

/** The five forms of a licence block, by the field that names each. */
const licenceForms = {
  ask: z.strictObject({ ask: z.literal(true), stated: selector.optional(), credit }),
  stated: z.strictObject({ ask: z.literal(false), credit }),
  known: z.strictObject({
    known: z.enum(KNOWN_LICENCE_NAMES as [string, ...string[]]),
    credit,
    overridesPage,
  }),
  permission: z.strictObject({
    permission: text(200),
    from: text(200).optional(),
    on: date.optional(),
    address: termsAddress.optional(),
    note: text(1000).optional(),
    credit,
    overridesPage,
  }),
  blank: z.strictObject({ blank: z.literal(true), credit, overridesPage }),
};

/** A form of a licence block: `ask`, `stated` (`{ "ask": false }`), `known`, `permission` or `blank`. */
export type LicenceBlockForm = keyof typeof licenceForms;
/** The five forms of a licence block, in the order the guide lists them. */
export const LICENCE_FORMS = Object.keys(licenceForms) as readonly LicenceBlockForm[];

const licenceSchema = z.union([
  licenceForms.ask,
  licenceForms.stated,
  licenceForms.known,
  licenceForms.permission,
  licenceForms.blank,
]);

/** The form of a licence block: one of {@link LICENCE_FORMS}, `several` when it names more than one, or null when it names none. */
export function licenceFormOf(value: unknown): LicenceBlockForm | 'several' | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const named = (['ask', 'known', 'permission', 'blank'] as const).filter((key) =>
    Object.hasOwn(value, key),
  );
  if (named.length > 1) return 'several';
  const key = named[0];
  if (key === 'ask') return (value as { ask: unknown }).ask === false ? 'stated' : 'ask';
  return key ?? null;
}

// ---------------------------------------------------------------------------
// The layout of a wiki's or a guide's pages

/**
 * How a page's layout is kept (`layout.read`): as the browser shows it,
 * style sheets included (`seen`, from the notes of a page read in the
 * app's window or laid out by the app, see `ImportContext.layOut`); only as
 * its HTML states it (`stated`); or not at all, one column in reading order
 * (`off`). With `stated` and `off`, an importer asks the app to lay out no
 * page of the site and reads no notes on its pages.
 */
export const LAYOUT_READS = ['seen', 'stated', 'off'] as const;
export type LayoutRead = (typeof LAYOUT_READS)[number];
/** Blocks the browser does not show (`layout.hidden`): left out by the general rule, or all kept. */
export const LAYOUT_HIDDEN = ['leaveOut', 'keep'] as const;
/** Which pictures of a home page are kept (`layout.pictures`). */
export const LAYOUT_PICTURES = ['linked', 'all', 'none'] as const;
export type LayoutPictures = (typeof LAYOUT_PICTURES)[number];
/** How more than four blocks on one line are set (`layout.longLines`): in even lines, or in fours. */
export const LAYOUT_LONG_LINES = ['even', 'fours'] as const;
/** Selectors one list of the layout section holds at most; `leaveOut` holds more. */
export const MAX_LAYOUT_SELECTORS = 20;
export const MAX_LAYOUT_LEAVE_OUT = 40;

const layoutSelectors = (max: number) => once(selector, 'selector').min(1).max(max);
/** A colour of the layout and look sections: `#` and six hexadecimal digits. */
const sixDigitColour = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/u, 'must be # and six hexadecimal digits, such as #1f2a44');
/** Entries `layout.colours` holds at most. */
export const MAX_LAYOUT_COLOURS = 20;
/** A size of words against the page's text, such as 1.2. */
const sizeOfText = z.number().min(1).max(4);

/**
 * The `layout` section of a wiki or guide part, and of a reader's
 * defaults: what one site needs said about the layout of its pages, and
 * the owner's choices for them. Every entry may be left out, and the
 * general rules then hold. Among them: `faint`, the words the site shows
 * clearly fainter than the text around them (a grey prefix of a number),
 * which an importer writes as faint words where its notes of the layout do
 * not already show them so (the guide Markdown's `[like this]{faint}`);
 * `pageWidth`, the width the game's pages are shown at by default, `site`
 * among them; and `siteWidth`, the width of the site's own pages in CSS
 * pixels, which wins over the one an importer measures (see `pageWidth.ts`
 * in `@atlas/schema`); `colours`, words a site colours by its style sheet
 * (an item's rarity, say), each selector with the colour its words are
 * written in (the guide Markdown's `[like this]{color=#rrggbb}`), where
 * the page's HTML names no colour of its own; and `tabs`, sets of tabs
 * whose panels are written one after another, each as a card titled by
 * its tab (`select` the sets, `titles` the tabs' titles and `panels` their
 * panels inside each set, matched in order).
 */
const layoutSchema = z.strictObject({
  read: z.enum(LAYOUT_READS).optional(),
  cards: z
    .strictObject({
      select: selector.optional(),
      title: selector.optional(),
      framed: z.boolean().optional(),
      titleSize: sizeOfText.optional(),
    })
    .optional(),
  sideBySide: layoutSelectors(MAX_LAYOUT_SELECTORS).optional(),
  oneColumn: layoutSelectors(MAX_LAYOUT_SELECTORS).optional(),
  row: layoutSelectors(MAX_LAYOUT_SELECTORS).optional(),
  leaveOut: layoutSelectors(MAX_LAYOUT_LEAVE_OUT).optional(),
  hidden: z.union([z.enum(LAYOUT_HIDDEN), layoutSelectors(MAX_LAYOUT_SELECTORS)]).optional(),
  headings: z
    .strictObject({
      lines: z.boolean().optional(),
      size: sizeOfText.optional(),
      length: z.int().min(10).max(200).optional(),
    })
    .optional(),
  longLines: z.enum(LAYOUT_LONG_LINES).optional(),
  pictures: z.enum(LAYOUT_PICTURES).optional(),
  pageWidth: z.enum(PAGE_WIDTHS).optional(),
  siteWidth: z.int().min(MIN_SITE_WIDTH).max(MAX_SITE_WIDTH).optional(),
  faint: layoutSelectors(MAX_LAYOUT_SELECTORS).optional(),
  colours: z
    .array(z.strictObject({ select: selector, colour: sixDigitColour }))
    .min(1)
    .max(MAX_LAYOUT_COLOURS)
    .optional(),
  tabs: z.strictObject({ select: selector, titles: selector, panels: selector }).optional(),
});

export type SiteLayout = z.infer<typeof layoutSchema>;

/** The problems of a layout section that its fields' forms alone do not show. */
function layoutProblems(layout: SiteLayout | undefined, at: Path): SiteRulesProblem[] {
  if (!layout) return [];
  const problems: SiteRulesProblem[] = [];
  const add = (path: Path, message: string) => {
    problems.push({ field: fieldPath([...at, ...path]), message });
  };
  if (layout.cards?.title !== undefined && layout.cards.select === undefined) {
    add(
      ['cards', 'title'],
      'is only for cards.select: the title is looked for inside the blocks it names',
    );
  }
  if (layout.headings?.lines === false) {
    for (const key of ['size', 'length'] as const) {
      if (layout.headings[key] !== undefined) {
        add(
          ['headings', key],
          'is only for lines made headings, which "lines": false switches off',
        );
      }
    }
  }
  if (layout.read === 'off') {
    for (const key of ['cards', 'sideBySide', 'oneColumn', 'row', 'longLines'] as const) {
      if (layout[key] !== undefined) {
        add(
          [key],
          'is never used with "read": "off", which keeps every page in one column; leave it out or choose another read',
        );
      }
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// The look of a wiki's or a guide's pages

/** The most font names a list of the look section holds. */
export const MAX_LOOK_FONT_NAMES = 6;

const lookColour = sixDigitColour;
const lookFonts = z
  .array(
    z
      .string()
      .regex(
        LOOK_FONT_NAME,
        'must be the name of a font: letters, digits, spaces, dots, dashes and underscores',
      ),
  )
  .min(1)
  .max(MAX_LOOK_FONT_NAMES);

/**
 * The `look` section of a wiki or guide part, and of a reader's defaults:
 * whether an importer keeps the site's own look for the person's own use
 * (see `wikiLook.ts` and `originalPages.ts` in `@atlas/schema`): the look
 * the app's pages are shown in, and the original pages with the site's own
 * style sheets, shown in a closed frame where nothing of the site runs. On
 * unless `keep` is false. With it: `shown`, whether the pages are shown as
 * the original page (`original`, the default where the pack keeps one), in
 * the site's look (`wiki`) or in the app's (`atlas`) until the person
 * chooses; `content`, the
 * element of a page whose look is the page's own (its background, words
 * and font), when it is not the article itself; `leaveOut`, parts of a
 * page whose look is not read (advertising, the site's own bars), besides
 * those any page's advertising is known by; and `colours` and `fonts`,
 * which win over those read.
 */
const lookSchema = z.strictObject({
  keep: z.boolean().optional(),
  shown: z.enum(LOOK_CHOICES).optional(),
  content: selector.optional(),
  leaveOut: layoutSelectors(MAX_LAYOUT_LEAVE_OUT).optional(),
  colours: z
    .strictObject({
      page: lookColour.optional(),
      text: lookColour.optional(),
      links: lookColour.optional(),
      headings: lookColour.optional(),
    })
    .optional(),
  fonts: z
    .strictObject({
      text: lookFonts.optional(),
      headings: lookFonts.optional(),
    })
    .optional(),
});

export type SiteLook = z.infer<typeof lookSchema>;

/** The problems of a look section that its fields' forms alone do not show. */
function lookProblems(look: SiteLook | undefined, at: Path): SiteRulesProblem[] {
  if (look?.keep !== false) return [];
  return (['shown', 'content', 'leaveOut', 'colours', 'fonts'] as const)
    .filter((key) => look[key] !== undefined)
    .map((key) => ({
      field: fieldPath([...at, key]),
      message: 'is not used with "keep": false, which keeps nothing of the site\'s own look',
    }));
}

// ---------------------------------------------------------------------------
// The menu (contents) of a wiki

/**
 * Where a wiki's menu (its contents) comes from (`menu.from`): the main
 * part of its home page and its side menu after it (`both`), only one of
 * them, or the bar across the top of the site's pages (`top`).
 */
export const MENU_FROM = ['both', 'main', 'side', 'top'] as const;
export type MenuFrom = (typeof MENU_FROM)[number];
/** Headings one list of the menu section holds at most. */
export const MAX_MENU_HEADINGS = 40;

const menuHeadings = once(text(200), 'heading').min(1).max(MAX_MENU_HEADINGS);
/** Sections `menu.sections` holds at most, and address patterns one section holds at most. */
export const MAX_MENU_SECTIONS = 20;
export const MAX_MENU_SECTION_PATTERNS = 20;
/** Groups one section of `menu.sections` holds at most. */
export const MAX_MENU_GROUPS = 20;

/**
 * A group of the pages of a section of `menu.sections`, under a heading of
 * the site's own drop-down (a column of a large menu): its title and the
 * paths of its pages.
 */
const menuGroupSchema = z.strictObject({
  title: text(200),
  pages: z.array(pattern).min(1).max(MAX_MENU_SECTION_PATTERNS),
});

/**
 * One section of `menu.sections`: its title, the page that leads it, the
 * paths of its pages, and the groups they are shown in.
 */
const menuSectionSchema = z.strictObject({
  title: text(200),
  page: pattern.optional(),
  pages: z.array(pattern).min(1).max(MAX_MENU_SECTION_PATTERNS).optional(),
  groups: z.array(menuGroupSchema).min(1).max(MAX_MENU_GROUPS).optional(),
});

/**
 * The `menu` section of a wiki or guide part, and of a reader's defaults:
 * where the wiki's menu comes from, and what is left out of it. Every
 * entry may be left out, and the general rules then hold: the side menu's
 * groups (a guide's own table of contents), without the groups about the
 * wiki itself. Atlas shows the site's own menu, and makes none by reading
 * pages.
 *
 * - `from`: `side` (the default), or with the headed blocks of the home
 *   page's main part before the side menu (`both`) or alone (`main`),
 *   without the blocks of news; or `top`, for a site whose menu is a bar
 *   across the top of its pages: the bar's entries are the sections of
 *   the menu, each with the pages its drop-down lists (or, where
 *   `sections` names them, the sections are the bar and the page's own
 *   bar is not read), and Atlas shows the menu as a bar across the top of
 *   Guides too, with each page's own headings beside the page (the
 *   `guide` page layout, see `pageLayout.ts` in `@atlas/schema`).
 * - `headings`: the elements of the home page's main part that are the
 *   titles of its blocks, where the page marks them with no heading of
 *   its own (a box's title): each is a heading of the home page's text,
 *   and starts a block of the menu where the main part gives one.
 * - `leaveOut`: blocks and groups left out, by their heading's words.
 * - `keep`: blocks and groups kept whatever the general rules say (a
 *   block of dated items that is no news), by their heading's words.
 * - `sections`: the sections of the menu as the file names them, in its
 *   order, before every other: each with its `title`, the page that leads
 *   it (`page`, a path pattern) and the paths of the pages in it (`pages`,
 *   path patterns); a page is in the first section whose patterns match
 *   its address. For a site whose own menu is a bar of sections whose
 *   pages its saved pages do not list (drop-downs filled by a script).
 *   The menu `from` names follows, without the pages they placed. In a
 *   part read from link to link (`contents.from` is `links`), the pages
 *   that lead the sections (each `page` that is one address, without `*`)
 *   are also what the part's start address lists: given on its own, the
 *   start is the game's home, which lists them to tick (as
 *   `SECTION_PAGE_KIND`, which Atlas ticks at first), and its own page is
 *   a page only where it has text where `article.content` says (a home
 *   of news has none). A section's `groups` are the headings its
 *   drop-down shows its pages under (the columns of a large menu), in
 *   order: each with its `title` and the paths of its pages (`pages`); a
 *   page of the section is shown under the first group whose patterns
 *   match its address, after the page that leads the section, and the
 *   section's other pages after the groups. A page a group names must
 *   also be the section's (its `page` or `pages`).
 *
 * The pages the sections name that a page holds (in its text, or where
 * `contents.also` and `contents.scripts` look) are what an importer hands
 * as `menuLinks`: a session that follows links reads them from a page read
 * at any step (see `ImportSuccess.menuLinks`).
 */
const menuSchema = z.strictObject({
  from: z.enum(MENU_FROM).optional(),
  headings: selector.optional(),
  leaveOut: menuHeadings.optional(),
  keep: menuHeadings.optional(),
  sections: z.array(menuSectionSchema).min(1).max(MAX_MENU_SECTIONS).optional(),
});

export type SiteMenu = z.infer<typeof menuSchema>;

/** The problems of a menu section that its fields' forms alone do not show. */
function menuProblems(menu: SiteMenu | undefined, at: Path): SiteRulesProblem[] {
  if (!menu) return [];
  const problems: SiteRulesProblem[] = [];
  const kept = new Set((menu.keep ?? []).map((words) => words.trim().toLowerCase()));
  (menu.leaveOut ?? []).forEach((words, i) => {
    if (kept.has(words.trim().toLowerCase())) {
      problems.push({
        field: fieldPath([...at, 'leaveOut', i]),
        message: `is also in "keep": a heading is either left out or kept`,
      });
    }
  });
  const titles = new Set<string>();
  (menu.sections ?? []).forEach((section, i) => {
    if (section.page === undefined && section.pages === undefined) {
      problems.push({
        field: fieldPath([...at, 'sections', i]),
        message: 'needs "page", "pages" or both: a section with neither holds no page',
      });
    }
    const words = section.title.trim().toLowerCase();
    if (titles.has(words)) {
      problems.push({
        field: fieldPath([...at, 'sections', i, 'title']),
        message: 'is the title of an earlier section: each section has a title of its own',
      });
    }
    titles.add(words);
    const groups = new Set<string>();
    (section.groups ?? []).forEach((group, j) => {
      const named = group.title.trim().toLowerCase();
      if (groups.has(named)) {
        problems.push({
          field: fieldPath([...at, 'sections', i, 'groups', j, 'title']),
          message:
            'is the title of an earlier group of the section: each group has a title of its own',
        });
      }
      groups.add(named);
    });
    if (section.groups && section.pages === undefined) {
      problems.push({
        field: fieldPath([...at, 'sections', i, 'groups']),
        message: 'needs the section\'s "pages": a group shows pages of the section',
      });
    }
  });
  return problems;
}

// ---------------------------------------------------------------------------
// Links to a location of a map, in a wiki's or a guide's pages

/** Entries the `mapLinks` of one part hold at most. */
export const MAX_MAP_LINK_RULES = 10;

/**
 * Why `text` cannot be the address of an entry of `mapLinks`, or null: an
 * address pattern (see {@link patternProblem}) that may also hold `{id}`,
 * once, as a whole part of the path: the part that is the location's id.
 * Whether its `{game}` and `{guide}` are the part's own is checked with the
 * whole file.
 */
export function mapLinkRuleAddressProblem(text: string): string | null {
  const marked = text.split('/').filter((part) => /[{}]/u.test(part));
  if (marked.some((part) => !['{id}', '{game}', '{guide}'].includes(part))) {
    return "may hold { and } only as {id}, and as {game} and {guide} where the part's start holds them, each a whole part of the path between two /";
  }
  if (marked.filter((part) => part === MAP_LINK_ID_MARK).length > 1) {
    return 'holds {id} twice; the id is one part of the path';
  }
  return patternProblem(text.replaceAll(MAP_LINK_ID_MARK, 'id'));
}

/**
 * The `mapLinks` of a wiki or guide part: which links of its pages lead to
 * a location of a map and where the location's id is in them, as data.
 * The importer hands them to Atlas with the game (the manifest's
 * `mapLinks`), with `hosts` filled in from `site.hosts` where an entry has
 * none, and `{game}` and `{guide}` from the address of the game's pages.
 */
const mapLinkRuleSchema = z.strictObject({
  address: z.string().superRefine(checked(mapLinkRuleAddressProblem)),
  query: z
    .string()
    .regex(MAP_LINK_QUERY_PATTERN, 'must be the name of a parameter, such as spot')
    .optional(),
  hosts: once(host, 'host').min(1).max(5).optional(),
});

const mapLinkRulesSchema = z.array(mapLinkRuleSchema).min(1).max(MAX_MAP_LINK_RULES);

export type MapLinkRule = z.infer<typeof mapLinkRuleSchema>;

const aboutSchema = z.strictObject({
  by: text(120).optional(),
  on: date.optional(),
  checked: text(200).optional(),
});

// ---------------------------------------------------------------------------
// Offline site

/** Hosts, tool pages and selectors the `offline` section of one part lists at most. */
export const MAX_OFFLINE_HOSTS = 20;
export const MAX_OFFLINE_TOOLS = 10;
export const MAX_OFFLINE_HIDE = 20;

/**
 * The `offline` section of a wiki or guide part: an offline copy of the
 * site for the person's own use, which keeps the site's own scripts and
 * runs them with no network at all. Off unless a file has it, for any site.
 *
 * While a page of the part is read in the app's window, or as the person
 * browses, an Importer built with downloads keeps the answers the page got
 * from the site's own hosts and from `hosts` (only what the page itself
 * asked for, never a request of the app's own): each answer's address, type
 * and body, and never a cookie or a request header. Once per game it also
 * opens each page of `tools` in the window (the site's own tools, such as a
 * planner or a database, which scripts draw), with the file's pause, so that
 * their code and data are kept too; a tool page is never read as a page of
 * the wiki or guide. Atlas then opens the copy in a closed window, "Offline
 * site", that answers every request from what was kept and refuses all else:
 * nothing reaches the internet, and the window can call no app command.
 *
 * - `scripts`: `true`, the site's own scripts are kept and run offline.
 * - `hosts`: other hosts whose answers are kept besides the site's own,
 *   each a host name (a file host, a host of the site's data) or `*.`
 *   and a domain, for every host under it (`*.example.org`, see
 *   {@link fileHostProblem}).
 * - `tools`: the addresses of the site's tool pages, opened once per game:
 *   a path or a full address on the site's hosts, with the pieces of the
 *   part's start (`{game}`), no `*`.
 * - `hide`: elements hidden in the offline window, such as a notice about
 *   advertising that cannot load offline.
 * - `everyPage` (version 1.2): `true` keeps every page of the game in the
 *   copy, for a site that is no wiki, whose pages are not all articles
 *   (planners, databases, lists a script draws): every page at or below
 *   the part's start (its `{game}` filled in) is a page of the part, as
 *   `pages.include` names, unless `pages.exclude` or `reading.keepOff`
 *   names it; the links of the whole page are followed, its top bar's
 *   too; and a page with no text where `article.content` says is no
 *   error, but kept in the copy alone, as a page marked "Offline site
 *   only" (a guide's `offlineOnly` in the pack) with its title, so
 *   Atlas lists it and opens it in the Offline site. A page with text is
 *   read as ever, and kept in the copy too. `false` or absent: as before.
 * - `dataPictures` (version 1.2): pictures a kept data file names, for a
 *   planner that fetches an item's picture only when the item is shown
 *   (see `offlinePictures.ts`): each entry names the data files (`data`,
 *   full addresses on the copy's hosts whose path is an address pattern),
 *   where the ids are in them (`ids`, data paths) and the address of each
 *   picture (`address`, with `{id}`, on the copy's hosts). After a session
 *   that kept such a file, the app fetches each picture the copy does not
 *   hold yet, as it fetches the pictures of pages, and adds it to the copy.
 */
const dataPicturesSchema = z.strictObject({
  data: once(address, 'address').min(1).max(MAX_DATA_PICTURE_FILES),
  ids: once(dataPath, 'data path').min(1).max(MAX_DATA_PICTURE_PATHS),
  address,
});
const offlineSchema = z.strictObject({
  scripts: z.literal(true, 'must be true: the site’s own scripts are kept and run offline'),
  hosts: once(fileHost, 'host').min(1).max(MAX_OFFLINE_HOSTS).optional(),
  tools: once(address, 'address').min(1).max(MAX_OFFLINE_TOOLS).optional(),
  hide: once(selector, 'selector').min(1).max(MAX_OFFLINE_HIDE).optional(),
  everyPage: z.boolean().optional(),
  dataPictures: z.array(dataPicturesSchema).min(1).max(MAX_DATA_PICTURE_LISTS).optional(),
});
export type SiteOfflineRules = z.infer<typeof offlineSchema>;

/**
 * The problems of an `offline` section that its fields' forms alone do not
 * show: it is for a wiki or guide part read in a window or as the person
 * browses; a host of its own is not one of the site's (which are always
 * kept); a tool page is on the site's hosts, with the pieces of the part's
 * start only and no `*`; the addresses of `dataPictures` are on the hosts
 * of the copy (the site's, and `hosts`).
 */
function offlineProblems(
  part: { type: string; offline?: SiteOfflineRules; reading?: { ways?: readonly string[] } },
  at: Path,
  siteHosts: readonly string[],
  startPieces: readonly string[],
): SiteRulesProblem[] {
  const problems: SiteRulesProblem[] = [];
  const offline = part.offline;
  if (offline === undefined) return problems;
  const add = (path: Path, message: string | null) => {
    if (message) problems.push({ field: fieldPath([...at, 'offline', ...path]), message });
  };
  if (part.type === 'map') {
    add([], 'is only for a wiki or guide part');
    return problems;
  }
  const ways = part.reading?.ways;
  if (ways !== undefined && !ways.includes('window') && !ways.includes('browse')) {
    add(
      [],
      'keeps what pages loaded in the app’s window: reading.ways must hold "window" or "browse"',
    );
  }
  (offline.hosts ?? []).forEach((name, n) => {
    if (siteHosts.includes(name)) {
      add(['hosts', n], 'is one of site.hosts, whose answers are always kept: leave it out');
    }
  });
  (offline.tools ?? []).forEach((tool, n) => {
    const found = piecesOf(tool);
    const other = found.pieces.find((piece) => !startPieces.includes(piece));
    add(
      ['tools', n],
      found.problem ??
        addressProblem(tool, siteHosts) ??
        (tool.includes('*') ? 'must be the address of one page, without *' : null) ??
        (other ? `holds {${other}}, which the part's start does not hold` : null),
    );
  });
  const copyHosts = [
    ...siteHosts.filter((name) => !isGameHost(name)),
    ...siteHosts.filter(isGameHost).map((name) => `*.${name.slice(HOST_GAME_PIECE.length)}`),
    ...(offline.hosts ?? []),
  ];
  (offline.dataPictures ?? []).forEach((entry, n) => {
    entry.data.forEach((one, m) => {
      add(['dataPictures', n, 'data', m], dataAddressProblem(one, copyHosts));
    });
    add(['dataPictures', n, 'address'], pictureAddressProblem(entry.address, copyHosts));
  });
  return problems;
}

/**
 * Hosts as an offline copy keeps them: each as written, then each with
 * `www.` (or without, for one written with it), as a host of a file
 * includes it (see {@link hostProblem}); each once, at most {@link
 * MAX_OFFLINE_SITE_HOSTS}, those written first. A page of the site that
 * asks for the same host with `www.` (a build embedded from it) is then
 * kept and answered too.
 */
export function withWww(hosts: readonly string[]): string[] {
  const written = [...new Set(hosts.map((host) => host.toLowerCase()))];
  // `*.` and a domain already stands for the domain's host with `www.`.
  const other = written
    .filter((host) => wildcardDomainOf(host) === null)
    .map((host) => (host.startsWith('www.') ? host.slice(4) : `www.${host}`));
  return [...new Set([...written, ...other])].slice(0, MAX_OFFLINE_SITE_HOSTS);
}

/**
 * The offline copy a part's `offline` section asks for, for one address of
 * the site (see `SiteInfo.offline`): the address's host first, then the
 * site's other hosts named in full and the section's own; its tool pages
 * with the pieces of the address (`values`) filled in, as full addresses on
 * the address's site; its selectors to hide. Null for an address that is not
 * `https`, or when what comes out is not usable.
 */
export function siteOfflineFor(
  offline: SiteOfflineRules,
  siteHosts: readonly string[],
  pageUrl: string,
  values: PieceValues,
): SiteOffline | null {
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return null;
  }
  if (page.protocol !== 'https:') return null;
  const hosts = [
    page.hostname,
    ...siteHosts.filter((name) => !name.startsWith(HOST_GAME_PIECE)),
    ...(offline.hosts ?? []),
  ];
  const tools: string[] = [];
  for (const tool of offline.tools ?? []) {
    const filled = fillPieces(tool, values);
    if (/[{}]/u.test(filled)) continue;
    try {
      tools.push(new URL(filled, page.origin).href);
    } catch {
      // An address that cannot be made is left out.
    }
  }
  const named = withWww(hosts);
  const pictures = dataPicturesOf(offline.dataPictures, named);
  return siteOfflineOf({
    hosts: named,
    tools,
    hide: offline.hide ?? [],
    ...(pictures.length > 0 ? { pictures } : {}),
  });
}

// ---------------------------------------------------------------------------
// Parts

const partType = z.enum(['wiki', 'guide', 'map']);

/** The fields every part has, with the licence block as `licence` checks it. */
function commonFields<L extends z.ZodType>(licence: L) {
  return {
    type: partType,
    start: address,
    name: text(80).optional(),
    licence: licence.optional(),
    notes: text(2000).optional(),
  };
}

function builtInPartSchema<L extends z.ZodType>(licence: L) {
  return z.strictObject({
    ...commonFields(licence),
    reader: builtInReader,
    start: address.optional(),
    reading: readingSchema.optional(),
    pictures: pictureHostsSchema.optional(),
    pages: builtInPagesSchema.optional(),
    contents: builtInContentsSchema.optional(),
    article: builtInArticleSchema.optional(),
    options: z.record(z.string(), z.unknown()).optional(),
    layout: layoutSchema.optional(),
    look: lookSchema.optional(),
    menu: menuSchema.optional(),
    pagesInOrder: z.boolean().optional(),
    mapLinks: mapLinkRulesSchema.optional(),
    offline: offlineSchema.optional(),
    pack: z
      .string()
      .max(64)
      .regex(GAME_ID_PATTERN, 'must be a game id: lowercase letters, digits and dashes')
      .optional(),
  });
}

/**
 * `pages.limits`: how far a session follows links from the pages ticked
 * (`linksAway`: 0 follows none, 1 the pages they link to, and so on), the
 * most pages one session holds with those it found by links
 * (`pagesPerSession`), and the most links of one page handed to the app
 * (`linksPerPage`, 1,000 when left out). Each is logged when a session
 * reaches it.
 */
const pageLimitsSchema = z.strictObject({
  linksAway: z.number().int().min(0).max(MAX_LINKS_AWAY).optional(),
  pagesPerSession: z.number().int().min(1).max(MAX_PAGES_PER_SESSION).optional(),
  linksPerPage: z.number().int().min(1).max(MAX_LINKS_PER_PAGE).optional(),
});

export type PageLimits = z.infer<typeof pageLimitsSchema>;

/** Entries `pages.onlyFrom` holds at most, and patterns of the pages it is followed from. */
export const MAX_ONLY_FROM = 10;
export const MAX_ONLY_FROM_PAGES = 20;

/**
 * One entry of `pages.onlyFrom` (version 1.2): a type of page followed only
 * from some pages. A link to an address whose path `pages` matches is
 * followed only where it is found on a page whose path one of `from`
 * matches (a list of the site's best, say); found anywhere else, it is not
 * followed (nor listed from a sitemap or a menu page `from` does not
 * match). Both are address patterns matched against the path alone, so a
 * pattern of `from` covers every further part of that page (`?page=2`).
 * Such a page is still a page of the part, read when the owner ticks it or
 * opens it as they browse.
 */
const onlyFromSchema = z.strictObject({
  pages: pattern,
  from: once(pattern, 'pattern').min(1).max(MAX_ONLY_FROM_PAGES),
});
export type OnlyFromRule = z.infer<typeof onlyFromSchema>;

const pagesSchema = z.strictObject({
  include: z.array(pattern).min(1).max(20),
  exclude: z.array(pattern).max(50).optional(),
  query: once(queryName, 'parameter').max(20).optional(),
  limits: pageLimitsSchema.optional(),
  onlyFrom: z.array(onlyFromSchema).min(1).max(MAX_ONLY_FROM).optional(),
});

/**
 * `pages` of a part with a built-in reader, or of a reader's defaults: the
 * reader knows the site's pages; `include` and `exclude` narrow them (an
 * address listed or linked that `include` does not fit, or `exclude`
 * does, is not offered and not followed), and `limits` as for `rules`.
 */
const builtInPagesSchema = z.strictObject({
  include: z.array(pattern).min(1).max(20).optional(),
  exclude: z.array(pattern).max(50).optional(),
  limits: pageLimitsSchema.optional(),
});

/**
 * `contents.follow`: how far a session may follow the links of a page's
 * text to other pages of the part. `true` or `"all"` (the default) as far
 * as the person chooses; `"linked"` at most to the pages the ticked pages
 * link to; `false` none.
 */
export const CONTENTS_FOLLOW = ['linked', 'all'] as const;
const followSchema = z.union([z.boolean(), z.enum(CONTENTS_FOLLOW)]);
export type ContentsFollow = z.infer<typeof followSchema>;

/** `contents` of a part with a built-in reader, or of a reader's defaults: how far links are followed. */
const builtInContentsSchema = z.strictObject({
  follow: followSchema.optional(),
});

/**
 * One entry of `article.leaveOut`: a page that has an element `when`
 * matches is left out, and the session logs it with `why`, such as a page
 * that only lists other pages of the same name.
 */
const leaveOutSchema = z.strictObject({
  when: selector,
  why: text(200),
});

export type ArticleLeaveOut = z.infer<typeof leaveOutSchema>;

/** What leaves a page out (`article.leaveOut`, `article.minWords`), whichever reader reads it. */
const articleSkipFields = {
  leaveOut: z.array(leaveOutSchema).min(1).max(MAX_LEAVE_OUT_RULES).optional(),
  minWords: z.number().int().min(1).max(MAX_MIN_WORDS).optional(),
};

/** `article` of a part with a built-in reader, or of a reader's defaults: which pages are left out. */
const builtInArticleSchema = z.strictObject(articleSkipFields);

/**
 * Where the list of a part's pages comes from. For a part read from link
 * to link (`links`), two fields find pages the text does not link to:
 * `also`, parts of the whole page whose links are followed too, looked for
 * before anything is removed (a list of related pages at the end of the
 * text, a rail beside it); and `scripts`, the addresses of the part's
 * pages that the page's own scripts hold, followed too (the data a script
 * fills a drop-down menu from, which the page shows as no link). Where
 * such a part's menu names the pages that lead its sections
 * (`menu.sections`), its start address lists them (see `menuSchema`).
 */
const contentsSchema = z.strictObject({
  from: z.enum(['sitemap', 'menu', 'links']),
  address: z.union([address, z.array(address).min(1).max(MAX_CONTENTS_ADDRESSES)]).optional(),
  links: selector.optional(),
  groups: selector.optional(),
  sections: selector.optional(),
  follow: followSchema.optional(),
  also: selector.optional(),
  scripts: z.boolean().optional(),
});

/** Entries `article.toolLinks` holds at most. */
export const MAX_TOOL_LINK_RULES = 10;

/**
 * One entry of `article.toolLinks`: links of the pages to one of the
 * site's tools (a planner, a database), by their path (`address`, an
 * address pattern that may hold the part's `{game}` and `{guide}`), on the
 * site's hosts; `words`, when given, are the words each such link is
 * written with, in place of its own.
 */
const toolLinkSchema = z.strictObject({
  address: pattern,
  words: text(60).optional(),
});

export type ToolLinkRule = z.infer<typeof toolLinkSchema>;

/** Words `article.missingWords` holds at most, and the characters of each. */
export const MAX_MISSING_WORDS = 10;
export const MAX_MISSING_WORDS_CHARS = 100;

/**
 * Among the fields of `article`: `missingWords` (version 1.2), words that
 * only the title of a "page not found" page shows, for a site that answers
 * such a page as any other (status 200): a page whose `<title>` or first
 * `h1` holds one of them (upper and lower case alike) is not kept, as one
 * `missing` matches; `contents`, the links of the page's own
 * table of contents (or blocks holding them), looked for on the whole
 * page: the headings their `#…` addresses lead to are the page's contents
 * ("On this page"), and the page's other headings are written as headings
 * the contents leave out; `videos`, blocks of the content that each show a
 * video from another site, written as a link to the video (its address
 * from the block's frame, or from a picture whose address is a known video
 * site's still of the video); and `toolLinks`, see
 * {@link toolLinkSchema}.
 */
const articleSchema = z.strictObject({
  content: z.union([selector, z.array(selector).min(1).max(5)]),
  title: selector.optional(),
  titleEnd: text(120).optional(),
  remove: z.array(selector).max(40).optional(),
  path: selector.optional(),
  categories: selector.optional(),
  facts: selector.optional(),
  missing: selector.optional(),
  missingWords: once(text(MAX_MISSING_WORDS_CHARS), 'text')
    .min(1)
    .max(MAX_MISSING_WORDS)
    .optional(),
  credit: z.union([selector, z.array(selector).min(1).max(5)]).optional(),
  chapters: selector.optional(),
  joinPre: z.boolean().optional(),
  contents: selector.optional(),
  videos: selector.optional(),
  toolLinks: z.array(toolLinkSchema).min(1).max(MAX_TOOL_LINK_RULES).optional(),
  ...articleSkipFields,
});

/** How the name of the game is read from a page, for a part whose `start` holds `{game}`. */
const gameNameSchema = z.strictObject({
  name: selector,
  nameStart: text(120).optional(),
  nameEnd: text(120).optional(),
});

const orderSchema = z.strictObject({
  from: z.enum(['menu', 'sitemap', 'next']),
  next: selector.optional(),
});

function rulesFields<L extends z.ZodType>(licence: L) {
  return {
    ...commonFields(licence),
    reader: z.literal(RULES_READER),
    reading: readingSchema,
    pictures: rulesPicturesSchema.optional(),
    game: gameNameSchema.optional(),
  };
}

function rulesWikiPartSchema<L extends z.ZodType>(licence: L) {
  return z.strictObject({
    ...rulesFields(licence),
    type: z.literal('wiki'),
    pages: pagesSchema,
    contents: contentsSchema,
    article: articleSchema,
    layout: layoutSchema.optional(),
    look: lookSchema.optional(),
    menu: menuSchema.optional(),
    pagesInOrder: z.boolean().optional(),
    mapLinks: mapLinkRulesSchema.optional(),
    offline: offlineSchema.optional(),
  });
}

function rulesGuidePartSchema<L extends z.ZodType>(licence: L) {
  return z.strictObject({
    ...rulesFields(licence),
    type: z.literal('guide'),
    pages: pagesSchema,
    contents: contentsSchema,
    article: articleSchema,
    order: orderSchema,
    layout: layoutSchema.optional(),
    look: lookSchema.optional(),
    menu: menuSchema.optional(),
    pagesInOrder: z.boolean().optional(),
    mapLinks: mapLinkRulesSchema.optional(),
    offline: offlineSchema.optional(),
  });
}

/** A map's own id, as a file gives it for a site with one map: it stands for `{map}` in an address. */
export const MAP_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/u;
/**
 * The marks an address of a map's images may hold, in its path only:
 * `{shared}` stands for the id `maps.shared.id` reads, the same for every map.
 */
export const MAP_IMAGE_MARKS = ['{map}', '{shared}', '{z}', '{x}', '{y}', '{-y}'] as const;

/** A number of a map, as a data path in each entry or as a plain number for a site with one map. */
const pathOrInt = (max: number) => z.union([dataPath, z.int().min(0).max(max)]);
const pixels = z.int().min(1).max(10_000_000);
/**
 * A side of a map's picture with `"units": "square"`: counted in sides of the
 * square that one image covers at zoom 0, above 0 and at most the whole side.
 */
const squareSide = z.number().gt(0).max(1);

/**
 * The image sets of a map in its data (`maps.picture.sets`): where each set's
 * address pattern, zooms and bounds are, so that the address of a map's
 * images comes from the data and not from a fixed address in the file.
 */
const imageSetsSchema = z.strictObject({
  path: dataPath,
  map: dataPath.optional(),
  pattern: dataPath,
  extension: dataPath.optional(),
  minZoom: dataPath.optional(),
  maxZoom: dataPath,
  bounds: dataPath.optional(),
});

/**
 * Facts every map of the part shares, read from one object of the data
 * (`maps.shared`): an id the address of the images holds as `{shared}`,
 * and the size and zooms when the data gives them once, beside the list of
 * maps rather than in each entry.
 */
const sharedMapsSchema = z.strictObject({
  path: dataPath,
  id: dataPath.optional(),
  size: z.union([dataPath, z.tuple([dataPath, dataPath])]).optional(),
  maxZoom: dataPath.optional(),
  minZoom: dataPath.optional(),
});

/** The facts of a map `maps.shared` may give instead of `maps`: each in one of the two, never both. */
export const SHARED_MAP_FACTS = ['size', 'maxZoom', 'minZoom'] as const;

const mapsSchema = z.strictObject({
  path: dataPath.optional(),
  id: text(200),
  name: text(200),
  size: z
    .union([
      dataPath,
      z.tuple([pixels, pixels]),
      z.tuple([squareSide, squareSide]),
      z.tuple([dataPath, dataPath]),
    ])
    .optional(),
  maxZoom: pathOrInt(24).optional(),
  minZoom: pathOrInt(24).optional(),
  shared: sharedMapsSchema.optional(),
  group: dataPath.optional(),
  floor: dataPath.optional(),
  picture: z.strictObject({
    image: address.optional(),
    images: address.optional(),
    sets: imageSetsSchema.optional(),
    /** A data path inside one map's entry to the address of its images, as one text. */
    pattern: dataPath.optional(),
    base: address.optional(),
    tile: z.int().min(64).max(1024).optional(),
  }),
});

/** A value's name in `data.values`: what the part's other data paths begin with. */
export const PAGE_VALUE_NAME_PATTERN = /^[a-z][A-Za-z0-9]{0,39}$/u;
/** Values one `data.values` names at most. */
export const MAX_PAGE_VALUES = 12;

/**
 * One value of a map page that `data.values` names: a page path to a value
 * the page's scripts set on its window; a store, a value of the page that
 * has a `getState` function, with the data path inside what it gives; or an
 * element of the page whose text is JSON, with the data path inside it.
 * `getState` is the only function the reader ever calls, and only for the
 * value that names it.
 */
const pageValueSchema = z.union([
  pagePath,
  z.strictObject({ store: pagePath, path: storePath.optional() }),
  z.strictObject({ element: selector, path: storePath.optional() }),
]);

/** The forms of a value of `data.values`, by the field that names each. */
export const PAGE_VALUE_FORMS = ['store', 'element'] as const;

/**
 * The units of a map part's positions (`position.units`): pixels of the
 * picture; fractions of its width and height; degrees of longitude and
 * latitude on the web's usual square of images; or sides of the square
 * that one image covers at zoom 0 (`square`), in which `maps.size` is
 * counted too.
 */
export const POSITION_UNITS = ['pixels', 'fraction', 'degrees', 'square'] as const;

/**
 * `types.picture`: inside one type, the address of its icon picture (on
 * `site.hosts` or `pictures.hosts`), and where the icon is one of several
 * on one picture (a sheet of icons), the part it is: its left and top edge
 * and its size, in the sizes the page draws it at, times `scale` (the
 * sheet's pixels for each of those) when there is one. A type whose part
 * the data does not give is the whole picture.
 */
const typePictureSchema = z.strictObject({
  address: dataPath,
  cut: z
    .strictObject({
      x: dataPath,
      y: dataPath,
      width: dataPath,
      height: dataPath,
      scale: dataPath.optional(),
    })
    .optional(),
});

/** Type values one `types.found` list names at most. */
export const MAX_FOUND_TYPES = 200;

/**
 * Which types of location can be ticked as found: every type (`all`), none
 * (`none`), or exactly the types whose values are listed. Without it the
 * reader chooses from each type's name.
 */
const foundSchema = z.union([
  once(text(200), 'type').min(1).max(MAX_FOUND_TYPES),
  z.enum(['all', 'none']),
]);

/**
 * Which entries of a list of games, or which links of a game's page, are
 * kept (`only`): those in which `path` (a data path inside one entry of the
 * list of games) or `picture` (a selector inside one link of a game's page,
 * whose elements' `src` is read) finds an address on one of `hosts`. Data
 * only: a list of hosts, no condition of any other kind.
 */
const onlySchema = z.strictObject({
  path: dataPath.optional(),
  picture: selector.optional(),
  hosts: once(host, 'host').min(1).max(5),
});

/**
 * The site's list of games (`games`), read in the app's window: the page at
 * `address`, the JSON of its element `element`, and in that JSON the list
 * `path`, each entry a game with `id` (what stands for `{game}`) and `name`.
 */
const gamesListSchema = z.strictObject({
  address,
  element: selector,
  path: dataPath,
  id: dataPath,
  name: dataPath,
  only: onlySchema.optional(),
});

/**
 * The page of one game (`gamePage`), read in the app's window: the page at
 * `address` (with `{game}`), and its links that `links` selects whose
 * address is a map page of the part, each one map, named by the words of
 * `name` inside the link, or the link's own words.
 */
const gamePageSchema = z.strictObject({
  address,
  links: selector,
  name: selector.optional(),
  only: onlySchema.optional(),
});

/** Most route types one `routes.types` names. */
export const MAX_ROUTE_TYPE_VALUES = 50;

/**
 * The routes of a map part (`routes`): a list in the data (`path`, read
 * from the data's top) whose entries are routes, each with its `title`
 * and, if there are, `id`, `description`, `type` (a value that `types`
 * turns into `walkthrough`, `collection` or `build`, or one of those words
 * itself), `color` (`#rrggbb`) and `line` (a list of points of the line,
 * each `[x, y]` in the part's position units); and its steps (`steps.path`
 * inside one route), each with, if there are, `title`, `text`, `note`,
 * `location` (the site's id of a location, as `locations.fields.id` gives
 * it), `map` (as `maps.id` gives it), `x` and `y` (the part's units) and
 * `order`. A step stands on its location when the data has it, else on its
 * point.
 */
const routesRulesSchema = z.strictObject({
  path: dataPath,
  id: dataPath.optional(),
  title: dataPath,
  description: dataPath.optional(),
  type: dataPath.optional(),
  types: z
    .record(z.string().min(1).max(200), z.enum(ROUTE_TYPES))
    .refine(
      (types) => Object.keys(types).length <= MAX_ROUTE_TYPE_VALUES,
      `must name at most ${MAX_ROUTE_TYPE_VALUES} values`,
    )
    .optional(),
  color: dataPath.optional(),
  markup: z.enum(['html', 'markdown']).optional(),
  line: dataPath.optional(),
  steps: z.strictObject({
    path: dataPath,
    title: dataPath.optional(),
    text: dataPath.optional(),
    note: dataPath.optional(),
    location: dataPath.optional(),
    map: dataPath.optional(),
    x: dataPath.optional(),
    y: dataPath.optional(),
    order: dataPath.optional(),
  }),
});

export type MapRoutesRules = z.infer<typeof routesRulesSchema>;

export type MapGamesList = z.infer<typeof gamesListSchema>;
export type MapGamePage = z.infer<typeof gamePageSchema>;

const mapPartFields = {
  data: z.strictObject({
    from: z.enum(['file', 'page', 'values']),
    address: address.optional(),
    element: selector.optional(),
    values: z
      .record(
        z
          .string()
          .regex(
            PAGE_VALUE_NAME_PATTERN,
            'must be a name of letters and digits that begins with a small letter, such as board',
          ),
        pageValueSchema,
      )
      .optional(),
  }),
  /** For a map part whose start holds `{game}`: where the game's name is in the data. */
  game: z.strictObject({ name: dataPath }).optional(),
  maps: mapsSchema,
  types: z.strictObject({
    from: z.literal('locations').optional(),
    names: z.record(z.string().min(1).max(200), text(80)).optional(),
    path: dataPath.optional(),
    id: dataPath.optional(),
    name: dataPath.optional(),
    group: dataPath.optional(),
    icon: dataPath.optional(),
    order: dataPath.optional(),
    groups: z
      .strictObject({
        path: dataPath,
        id: dataPath,
        name: dataPath,
        order: dataPath.optional(),
      })
      .optional(),
    found: foundSchema.optional(),
    /**
     * The type's own icon on the map, as the site draws it: kept for the
     * owner's own use and drawn in place of Atlas's icon where they choose.
     * Without it, no icon picture is read.
     */
    picture: typePictureSchema.optional(),
  }),
  locations: z.strictObject({
    path: dataPath,
    markup: z.enum(['html', 'markdown']).optional(),
    pictures: z
      .strictObject({
        path: dataPath,
        address: dataPath,
        hidden: dataPath.optional(),
      })
      .optional(),
    fields: z.strictObject({
      id: dataPath.optional(),
      map: dataPath.optional(),
      type: dataPath,
      name: dataPath.optional(),
      x: dataPath,
      y: dataPath,
      description: dataPath.optional(),
      picture: dataPath.optional(),
      page: dataPath.optional(),
      count: dataPath.optional(),
      hidden: dataPath.optional(),
      icon: dataPath.optional(),
    }),
  }),
  /** The map's routes, when the data has them. */
  routes: routesRulesSchema.optional(),
  /** For a map part whose start holds {game} and {map}: the site's list of games. */
  games: gamesListSchema.optional(),
  /** For a map part whose start holds {game} and {map}: the page of a game, which lists its maps. */
  gamePage: gamePageSchema.optional(),
  position: z.strictObject({
    units: z.enum(POSITION_UNITS),
    origin: z.enum(['top-left', 'bottom-left']).optional(),
    /** Which way `y` grows from the origin: down from `top-left`, up from `bottom-left`, unless it says. */
    y: z.enum(['down', 'up']).optional(),
    zoom: z.int().min(0).max(24).optional(),
    area: z.enum(['world', 'located']).optional(),
  }),
};

function rulesMapPartSchema<L extends z.ZodType>(licence: L) {
  return z.strictObject({ ...rulesFields(licence), type: z.literal('map'), ...mapPartFields });
}

/**
 * The second form of a map part read by `rules` (`list`): a game whose maps
 * are whole pictures, each linked from a row of a list on one page (a
 * table, say), rather than a set of images and a list of locations. The
 * page at `start` is read once; the game's block is the element `block`
 * names around the game's anchor (the element whose `id`, or the link whose
 * `name`, is the fragment `{game}` of the address), each element `rows`
 * finds in it a map, and in each row `picture` finds the link to the
 * picture, `name` the map's name (or a group and a map, one name "Group:
 * Map"), `size` its size in pixels and `credit` who made it. Each picture
 * becomes one map of its own, with no locations, types or areas. All
 * selectors of a row are tried inside the row, those of the block inside
 * the block, each seeing only what that element holds; `system` is read
 * from the whole page.
 */
const pictureListSchema = z.strictObject({
  block: selector,
  rows: selector,
  picture: selector,
  name: z.union([selector, z.tuple([selector, selector])]),
  size: selector.optional(),
  credit: selector.optional(),
  notice: selector.optional(),
  system: z.union([text(80), gameNameSchema]).optional(),
});

export type PictureList = z.infer<typeof pictureListSchema>;

function rulesPictureMapPartSchema<L extends z.ZodType>(licence: L) {
  return z.strictObject({
    ...rulesFields(licence),
    type: z.literal('map'),
    list: pictureListSchema,
  });
}

/**
 * The third form of a map part read by `rules` (`models`): a game whose
 * maps are 3D models, each with its locations in a data file of its own.
 * See "Maps that are 3D models" in the guide.
 */

/** What becomes of a 3D model's textures (`models.model.textures`); `keep` when absent. */
export const MODEL_TEXTURES = ['keep', 'average'] as const;
/** The axes of a 3D model a file names, as a scene's `axes`. */
export const MODEL_AXES = ['+x', '-x', '+y', '-y', '+z', '-z'] as const;
/** Maps one `models.maps` lists at most. */
export const MAX_MODEL_MAPS = 200;
/** Name patterns one `models.model.drop` lists at most. */
export const MAX_MODEL_DROP = 50;
/** Changes of names one `models.names` lists at most. */
export const MAX_MODEL_NAMES = 100;
/** The id of a map of `models.maps`: what stands for `{map}` in the part's addresses. */
export const MODEL_MAP_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/u;
/** The mark of a piece's number in the address of a model's pieces. */
/** The field of a model's piece that holds its text: one name at the top of the piece's file. */
export const MODEL_PIECE_FIELD = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u;
export const MODEL_PIECE_MARK = '{n}';

const modelAxis = z.enum(MODEL_AXES);
/** How coordinates become the world's: as a scene's `axes`, `scale` and `offset`. */
const lineUpFields = {
  axes: z.tuple([modelAxis, modelAxis, modelAxis]).optional(),
  scale: z.number().gt(0).max(1_000_000).optional(),
  offset: z.tuple([z.number(), z.number(), z.number()]).optional(),
};
const hexColour = z.string().regex(/^#[0-9a-f]{6}$/u, 'must be a colour written #rrggbb');

const modelsSchema = z.strictObject({
  /** The game's maps, in the order they are listed: `id` stands for `{map}`. */
  maps: z
    .array(
      z.strictObject({
        id: z
          .string()
          .regex(MODEL_MAP_ID_PATTERN, 'must be 1 to 64 of a-z, 0-9, _ and -, such as east-isle'),
        name: text(200),
      }),
    )
    .min(1)
    .max(MAX_MODEL_MAPS),
  /** The page of the site that shows the game's maps: read once when the maps are listed. */
  list: address,
  model: z.strictObject({
    /** The model of one map, a glTF binary file, with `{map}`. */
    file: address,
    /**
     * Where the data says the model comes in pieces instead: `count` the
     * number of pieces in the data, `file` the address of one (with `{map}`
     * and `{n}`, from 0), `path` the base64 text of its share in that file.
     */
    pieces: z.strictObject({ count: dataPath, file: address, path: dataPath }).optional(),
    ...lineUpFields,
    drop: once(text(100), 'pattern').max(MAX_MODEL_DROP).optional(),
    water: dataPath.optional(),
    sky: hexColour.optional(),
    /**
     * `keep` (the default): the model's textures are kept, each at its own
     * size in the finest level of detail; `average`: each textured part
     * keeps its texture's average colour.
     */
    textures: z.enum(MODEL_TEXTURES).optional(),
    /** With textures kept: the longest side of a texture in the finest level, a power of two. */
    textureSize: z
      .number()
      .int()
      .min(16)
      .max(8192)
      .refine((n) => (n & (n - 1)) === 0, 'must be a power of two, such as 2048')
      .optional(),
  }),
  floors: z.strictObject({ path: dataPath, min: dataPath, max: dataPath }).optional(),
  types: z.strictObject({
    path: dataPath,
    id: dataPath,
    name: dataPath.optional(),
    color: dataPath.optional(),
    shown: dataPath.optional(),
    names: z.record(z.string().min(1).max(200), text(80)).optional(),
    found: foundSchema.optional(),
  }),
  locations: z.strictObject({
    path: dataPath,
    fields: z.strictObject({
      id: dataPath.optional(),
      type: dataPath,
      name: dataPath.optional(),
      x: dataPath,
      y: dataPath,
      z: dataPath,
      flag: dataPath.optional(),
    }),
  }),
  /** How the locations' x, y and z become the world's; as the model's when absent. */
  position: z.strictObject(lineUpFields).optional(),
  /** Changes of the locations' names, in order: `find` at the start, end, anywhere or the whole name, `put` in its place. */
  names: z
    .array(
      z.strictObject({
        find: text(200),
        put: z.string().max(200),
        at: z.enum(['start', 'end', 'anywhere', 'whole']).optional(),
      }),
    )
    .max(MAX_MODEL_NAMES)
    .optional(),
});

export type RulesModels = z.infer<typeof modelsSchema>;

function rulesModelMapPartSchema<L extends z.ZodType>(licence: L) {
  return z.strictObject({
    ...rulesFields(licence),
    type: z.literal('map'),
    models: modelsSchema,
  });
}

// ---------------------------------------------------------------------------
// Video parts (`reader: "video"`)

/** The identities a video part may read with: the app's own (`atlas`) or yt-dlp's (`tool`). */
export const VIDEO_IDENTITIES = ['atlas', 'tool'] as const;
export type VideoIdentity = (typeof VIDEO_IDENTITIES)[number];
/** The heights a video part may cap its quality at, in pixels. */
export const VIDEO_QUALITIES = [144, 240, 360, 480, 720, 1080, 1440, 2160] as const;
/** The pause between videos a file may give (`video.pause`), in seconds. */
export const VIDEO_PAUSE_SECONDS = { min: 1, max: 600 } as const;
/** The pause between videos when a file gives none, in seconds. */
export const DEFAULT_VIDEO_PAUSE = 5;
/** The most a video part may let a video be, in megabytes. */
export const MAX_VIDEO_MEGABYTES = 65_536;
/** The most subtitle languages a video part may keep. */
export const MAX_VIDEO_SUBTITLES = 10;

/**
 * One entry of `video.stills` or `video.frames`: addresses on `host` whose
 * path fits `path`, a path of whole parts where `*` stands for any one
 * part and `{id}` for the part that names the video (letters, digits, `_`
 * and `-`). A still is a picture the site serves for a video; a frame is
 * the address a page shows the video in. Either leads to the video's own
 * page, `video.watch` with `{id}` filled in.
 */
const videoAddressSchema = z.strictObject({
  host,
  path: z
    .string()
    .max(200)
    .regex(
      /^(?:\/(?:\{id\}|\*|[A-Za-z0-9._~-]+))+$/u,
      'must be a path of whole parts such as /vi/{id}/*: each part {id}, * or plain letters',
    ),
});

export type VideoAddressRule = z.infer<typeof videoAddressSchema>;

/**
 * `video`: what a site lets the app take of its videos and how fast. Every
 * field may be left out: the app then reads as `atlas`, pauses
 * {@link DEFAULT_VIDEO_PAUSE} seconds between videos, keeps the quality the
 * person chooses, keeps videos of any size, and keeps descriptions and
 * thumbnails but no subtitles. `subtitles` lists the languages of the
 * captions the person may keep, made by the video's maker; with
 * `autoSubtitles` the site's automatic captions of those languages too
 * (`false` by default).
 */
const videoLimitsSchema = z.strictObject({
  identity: z.enum(VIDEO_IDENTITIES).optional(),
  pause: z.number().int().min(VIDEO_PAUSE_SECONDS.min).max(VIDEO_PAUSE_SECONDS.max).optional(),
  quality: z
    .number()
    .int()
    .refine((height) => (VIDEO_QUALITIES as readonly number[]).includes(height), {
      message: `must be one of ${VIDEO_QUALITIES.join(', ')}`,
    })
    .optional(),
  rate: z.number().int().min(50).max(1_000_000).optional(),
  maxSize: z.number().int().min(1).max(MAX_VIDEO_MEGABYTES).optional(),
  description: z.boolean().optional(),
  thumbnail: z.boolean().optional(),
  subtitles: once(
    z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/u, 'must be a language code, such as en'),
    'language',
  )
    .max(MAX_VIDEO_SUBTITLES)
    .optional(),
  autoSubtitles: z.boolean().optional(),
  playlists: z.boolean().optional(),
  stills: z.array(videoAddressSchema).min(1).max(MAX_VIDEO_ADDRESS_RULES).optional(),
  frames: z.array(videoAddressSchema).min(1).max(MAX_VIDEO_ADDRESS_RULES).optional(),
  watch: termsAddress.optional(),
});

export type VideoLimits = z.infer<typeof videoLimitsSchema>;

const notForVideos = z
  .never({ error: 'is not for a video part: its addresses are videos, not pages' })
  .optional();

function videoPartSchema<L extends z.ZodType>(licence: L) {
  return z.strictObject({
    type: z.literal('video'),
    reader: z.literal(VIDEO_READER),
    name: text(80).optional(),
    licence: licence.optional(),
    notes: text(2000).optional(),
    video: videoLimitsSchema.optional(),
    // What only parts read from pages have: never in a video part, named so code may ask any part.
    start: notForVideos,
    reading: notForVideos,
    pictures: notForVideos,
    layout: notForVideos,
    look: notForVideos,
    menu: notForVideos,
  });
}

/** The forms of a part: by its reader, and for `rules` its type (and for a map, its form). */
type PartForm = 'builtIn' | 'wiki' | 'guide' | 'map' | 'pictures' | 'models' | 'video';

/** Which of the six forms of a part a value is meant to be: by its reader, and for `rules` its type. */
function partFormOf(value: unknown): PartForm {
  const record = (typeof value === 'object' && value !== null ? value : {}) as {
    reader?: unknown;
    type?: unknown;
  };
  const { reader: name, type } = record;
  if (name === VIDEO_READER || (name === undefined && type === 'video')) return 'video';
  if (name !== RULES_READER) return 'builtIn';
  if (type === 'map') {
    if (Object.hasOwn(record, 'models')) return 'models';
    return Object.hasOwn(record, 'list') ? 'pictures' : 'map';
  }
  return type === 'guide' ? 'guide' : 'wiki';
}

function partSchemas<L extends z.ZodType>(licence: L) {
  return {
    builtIn: builtInPartSchema(licence),
    wiki: rulesWikiPartSchema(licence),
    guide: rulesGuidePartSchema(licence),
    map: rulesMapPartSchema(licence),
    pictures: rulesPictureMapPartSchema(licence),
    models: rulesModelMapPartSchema(licence),
    video: videoPartSchema(licence),
  };
}

// ---------------------------------------------------------------------------
// Finding a game by its name (`find`)

/** The ways a file's `find` section names: an address made from the name, the site's search, or its list page. */
export const FIND_FROM = ['name', 'search', 'list'] as const;
export type FindFrom = (typeof FIND_FROM)[number];
/** What may join the words of a name in an address (`written.join`); `%20` is a space. */
export const FIND_JOINS = ['', '-', '_', '+', '%20'] as const;
export type FindJoin = (typeof FIND_JOINS)[number];
/** The mark an address of `find` holds where the game's name goes. */
export const FIND_NAME_MARK = '{name}';
/** Ways one `find` section lists at most. */
export const MAX_FIND_WAYS = 6;
/** Pages of a list (`pages`) a file may ask the app to read at most. */
export const MAX_FIND_LIST_PAGES = 20;
/** Words `written.leaveOut` lists at most. */
export const MAX_FIND_LEAVE_OUT = 20;
/**
 * A path a way adds to the path of each link it found (`append`): parts of
 * letters, digits and `. _ ~ -`, none starting with a dot, joined by `/`.
 */
export const FIND_APPEND_PATTERN =
  /^[A-Za-z0-9_~-][A-Za-z0-9._~-]*(?:\/[A-Za-z0-9_~-][A-Za-z0-9._~-]*)*$/u;
export const MAX_FIND_APPEND_CHARS = 200;
/** Other names of the game a site file lists at most (`site.otherNames`). */
export const MAX_SITE_OTHER_NAMES = 200;
/** The longest of them. */
export const MAX_SITE_OTHER_NAME_CHARS = 100;

/** Why `text` cannot be `written.drop`, or null: signs only, no letter, digit or space. */
function dropProblem(text: string): string | null {
  return /[\p{L}\p{N}\s]/u.test(text)
    ? 'must hold only signs, such as :’!, never a letter, digit or space: those are the name itself, and a space parts its words'
    : null;
}

/**
 * How the name is written in an address (`written`): the name as the
 * person typed it, accents taken off its letters, the signs of `drop` taken
 * out, then cut into words at every character that is no letter or digit;
 * the words of `leaveOut` left out (unless no word would be left), each
 * word in lower case with `lower`, and the words joined by `join`. Any
 * character left that an address cannot hold as it is, is written as the
 * address writes it (`%` and two digits).
 */
const findWrittenSchema = z.strictObject({
  lower: z.boolean().optional(),
  join: z.enum(FIND_JOINS),
  drop: z.string().min(1).max(40).superRefine(checked(dropProblem)).optional(),
  leaveOut: once(
    z
      .string()
      .regex(/^[\p{Ll}\p{N}]{1,40}$/u, 'must be one word in lower case letters, such as the'),
    'word',
  )
    .min(1)
    .max(MAX_FIND_LEAVE_OUT)
    .optional(),
});

/**
 * One way of finding a game on the site (an entry of `find.ways`), in the
 * file's order of preference:
 *
 * - `name`: an address made from the name alone (`address` with
 *   `{name}`), never asked for until the person adds what it holds;
 * - `search`: the site's own search page at an address made from the name,
 *   and on it the links (`links`) that lead to what the site holds, each
 *   named by the words of `name` inside it, or its own;
 * - `list`: a page that lists everything the site holds (`address`, no
 *   `{name}`), its links as for a search, and the link to its next page
 *   (`next`), followed up to `pages` pages.
 *
 * `holds` is what each address found is: a map, a wiki or a guide. A page
 * of a search or a list is read as the file's part of that type reads the
 * site: in its ways, with its pause and the addresses it keeps the app off.
 *
 * Where the page links a game's own page and not what the file reads,
 * `append` is the path added to each kept link's path to make the address
 * the app adds (`walkthrough` for `/lantern-quest/` and
 * `/lantern-quest/walkthrough`). Such an address is not checked.
 */
const findWaySchema = z.strictObject({
  from: z.enum(FIND_FROM),
  address,
  holds: partType,
  written: findWrittenSchema.optional(),
  links: selector.optional(),
  name: selector.optional(),
  include: once(pattern, 'pattern').min(1).max(20).optional(),
  append: z
    .string()
    .min(1)
    .max(MAX_FIND_APPEND_CHARS)
    .regex(
      FIND_APPEND_PATTERN,
      'must be a path without / at its start or end, such as walkthrough: parts of letters, digits and . _ ~ -, none starting with a dot',
    )
    .optional(),
  next: selector.optional(),
  pages: z.int().min(1).max(MAX_FIND_LIST_PAGES).optional(),
});

/** The `find` section of a site file or a reader's defaults: how a game is found by its name. */
const findSchema = z.strictObject({
  name: text(100).optional(),
  ways: z.array(findWaySchema).min(1).max(MAX_FIND_WAYS),
});

export type FindWritten = z.infer<typeof findWrittenSchema>;
export type FindWay = z.infer<typeof findWaySchema>;
export type SiteFind = z.infer<typeof findSchema>;

// ---------------------------------------------------------------------------
// Files

function siteSchemaWith<L extends z.ZodType>(licence: L) {
  return z.strictObject({
    id: z
      .string()
      .regex(
        SITE_ID_PATTERN,
        'must be 3 to 40 of a-z, 0-9 and -, starting and ending with a letter or digit',
      ),
    name: text(80),
    game: text(80).optional(),
    /** Other names the file is found by besides `game`, such as the games of a series: only with `game`. */
    otherNames: once(text(MAX_SITE_OTHER_NAME_CHARS), 'name')
      .min(1)
      .max(MAX_SITE_OTHER_NAMES)
      .optional(),
    hosts: once(siteHost, 'host').min(1).max(5),
    notice: text(MAX_NOTICE_CHARS).optional(),
    licence: licence.optional(),
    about: aboutSchema.optional(),
  });
}

/** The minor version of the format a file uses (see {@link SITE_RULES_MINOR}). */
const minorSchema = z.int().min(0).max(999);

function siteFileSchemaWith<L extends z.ZodType, P extends z.ZodType>(licence: L, part: P) {
  return z.strictObject({
    format: z.literal(SITE_RULES_FORMAT),
    version: z.literal(SITE_RULES_VERSION),
    minor: minorSchema.optional(),
    site: siteSchemaWith(licence),
    parts: z.array(part).min(1).max(MAX_SITE_PARTS),
    find: findSchema.optional(),
    notes: text(2000).optional(),
  });
}

function readerDefaultsFileSchemaWith<L extends z.ZodType>(licence: L) {
  return z.strictObject({
    format: z.literal(SITE_RULES_FORMAT),
    version: z.literal(SITE_RULES_VERSION),
    minor: minorSchema.optional(),
    readerDefaults: z.strictObject({
      reader: builtInReader,
      reading: readingDefaultsSchema,
      notice: text(MAX_NOTICE_CHARS).optional(),
      pictures: pictureHostsSchema.optional(),
      pages: builtInPagesSchema.optional(),
      contents: builtInContentsSchema.optional(),
      article: builtInArticleSchema.optional(),
      licence: licence.optional(),
      layout: layoutSchema.optional(),
      look: lookSchema.optional(),
      menu: menuSchema.optional(),
      pagesInOrder: z.boolean().optional(),
    }),
    find: findSchema.optional(),
    notes: text(2000).optional(),
  });
}

/** Whether `name` is `domain` or a host under it. */
const underDomain = (name: string, domain: string) =>
  name === domain || name.endsWith(`.${domain}`);

/**
 * A refusal: a site that is not read at all, by a domain and every host
 * under it, but for the hosts under a domain of `except`, which it leaves
 * to a site file (the domain itself stays refused).
 */
const refusalFileSchema = z.strictObject({
  format: z.literal(SITE_RULES_FORMAT),
  version: z.literal(SITE_RULES_VERSION),
  minor: minorSchema.optional(),
  refusal: z
    .strictObject({
      id: z
        .string()
        .regex(
          SITE_ID_PATTERN,
          'must be 3 to 40 of a-z, 0-9 and -, starting and ending with a letter or digit',
        ),
      name: text(80),
      domains: once(host, 'domain').min(1).max(10),
      except: once(host, 'domain').min(1).max(10).optional(),
      notice: text(MAX_NOTICE_CHARS),
    })
    .superRefine((refusal, ctx) => {
      (refusal.except ?? []).forEach((left, index) => {
        if (!refusal.domains.some((domain) => left !== domain && underDomain(left, domain))) {
          ctx.addIssue({
            code: 'custom',
            message:
              'must be a domain under one of refusal.domains, such as lanterns.farm.example.org under farm.example.org',
            path: ['except', index],
            input: left,
          });
        }
      });
    }),
  notes: text(2000).optional(),
});

const fullParts = partSchemas(licenceSchema);
const partSchema = z.union([
  fullParts.builtIn,
  fullParts.wiki,
  fullParts.guide,
  fullParts.map,
  fullParts.pictures,
  fullParts.models,
  fullParts.video,
]);

/** A site file, as the JSON Schema describes it. */
export const siteFileSchema = siteFileSchemaWith(licenceSchema, partSchema);
/** A reader's defaults file, as the JSON Schema describes it. */
export const readerDefaultsFileSchema = readerDefaultsFileSchemaWith(licenceSchema);
/** A refusal file, as the JSON Schema describes it. */
export { refusalFileSchema };
/** Any shape of a site rules file: the schema `atlas-site-rules.schema.json` is made from. */
export const siteRulesSchema = z.union([
  siteFileSchema,
  readerDefaultsFileSchema,
  refusalFileSchema,
]);

export type SiteRulesLicence = z.infer<typeof licenceSchema>;
export type SiteReading = z.infer<typeof readingSchema>;
export type BuiltInPart = z.infer<typeof fullParts.builtIn>;
export type RulesWikiPart = z.infer<typeof fullParts.wiki>;
export type RulesGuidePart = z.infer<typeof fullParts.guide>;
export type RulesMapPart = z.infer<typeof fullParts.map>;
/** A map part read by `rules` whose maps are whole pictures listed on a page (`list`). */
export type RulesPictureMapPart = z.infer<typeof fullParts.pictures>;
/** A map part read by `rules` whose maps are 3D models (`models`). */
export type RulesModelMapPart = z.infer<typeof fullParts.models>;
/** A part whose addresses are videos, read with yt-dlp (`reader: "video"`). */
export type VideoPart = z.infer<typeof fullParts.video>;
export type SitePart = z.infer<typeof partSchema>;
export type SiteFile = z.infer<typeof siteFileSchema>;
export type ReaderDefaultsFile = z.infer<typeof readerDefaultsFileSchema>;
export type ReaderDefaults = ReaderDefaultsFile['readerDefaults'];
export type RefusalFile = z.infer<typeof refusalFileSchema>;
export type SiteRefusal = RefusalFile['refusal'];
/** A site rules file of any shape, checked. */
export type SiteRules = SiteFile | ReaderDefaultsFile | RefusalFile;

/** Whether a checked file is a reader's defaults. */
export const isReaderDefaults = (rules: SiteRules): rules is ReaderDefaultsFile =>
  'readerDefaults' in rules;

/** Whether a checked file is a refusal. */
export const isRefusal = (rules: SiteRules): rules is RefusalFile => 'refusal' in rules;

/** Whether a checked file describes a site (`site` and `parts`). */
export const isSiteFile = (rules: SiteRules): rules is SiteFile => 'site' in rules;

/**
 * Whether a refusal's domain covers `host` (lower case, with or without
 * `www.`): the domain itself and every host under it, but for a host under
 * a domain of its `except` (not that domain itself). The one place where a whole domain is matched;
 * reading names exact hosts, or one label under a host written `{game}.`.
 */
export function refusalCovers(refusal: SiteRefusal, host: string): boolean {
  const name = host.toLowerCase().replace(/^www\./u, '');
  return (
    refusal.domains.some((domain) => underDomain(name, domain)) &&
    !(refusal.except ?? []).some((left) => name.endsWith(`.${left}`))
  );
}

/** Whether a part is read by `rules`, the general reader. */
export const readByRules = (
  part: SitePart,
): part is
  RulesWikiPart | RulesGuidePart | RulesMapPart | RulesPictureMapPart | RulesModelMapPart =>
  part.reader === RULES_READER;

/** Whether a part's addresses are videos, read with yt-dlp. */
export const isVideoPart = (part: SitePart): part is VideoPart => part.reader === VIDEO_READER;

/** Whether a part is a map part read by `rules` whose maps are whole pictures listed on a page. */
export const isPictureMapPart = (part: SitePart): part is RulesPictureMapPart =>
  part.reader === RULES_READER && part.type === 'map' && 'list' in part;

/** Whether a part is a map part read by `rules` whose maps are 3D models (`models`). */
export const isModelMapPart = (part: SitePart): part is RulesModelMapPart =>
  part.reader === RULES_READER && part.type === 'map' && 'models' in part;

/** Whether a part is a map part read by `rules` from its data (`data`, `maps`, `locations`…). */
export const isDataMapPart = (part: SitePart): part is RulesMapPart =>
  part.reader === RULES_READER && part.type === 'map' && 'data' in part;

/**
 * The JSON Schema of the format, made from the schemas here: what
 * `site-rules/atlas-site-rules.schema.json` holds (a test keeps the two the
 * same). Checks that need the whole file (addresses on the site's hosts,
 * fields one part form needs) and the wording of problems are the
 * checker's; the schema tells any other checker the fields and their forms.
 */
export function siteRulesJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(siteRulesSchema, { target: 'draft-2020-12', io: 'input' });
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'atlas-site-rules.schema.json',
    title: 'Atlas site rules file',
    description:
      'One site (site and parts), the defaults of one reader (readerDefaults) or a site that is not read (refusal), format version 1 (minor version in "minor", 0 when absent). See atlas-site-rules.md.',
    ...Object.fromEntries(Object.entries(schema).filter(([key]) => key !== '$schema')),
  };
}

// ---------------------------------------------------------------------------
// Checking a file, with problems in plain words

/** One thing wrong with a file: the field, and what is wrong with it. */
export interface SiteRulesProblem {
  /** The field, as a path such as `parts[0].reading.ways`; empty for the whole file. */
  field: string;
  /** What is wrong, in plain words, without the field's name. */
  message: string;
}

export type SiteRulesCheck =
  { ok: true; rules: SiteRules } | { ok: false; problems: SiteRulesProblem[] };

type Path = readonly PropertyKey[];

/** A field's path as text: `parts[0].reading.ways`. */
export function fieldPath(path: Path): string {
  return path
    .map((key, index) =>
      typeof key === 'number' ? `[${key}]` : `${index === 0 ? '' : '.'}${String(key)}`,
    )
    .join('');
}

/**
 * A field's path in words for the person: `Part 1, reading.ways`,
 * `site.hosts, entry 2`, or "The file" for the whole file.
 */
export function fieldInWords(field: string): string {
  if (field === '') return 'The file';
  const part = /^parts\[(\d+)\](?:\.(.*))?$/u.exec(field);
  const words = (rest: string) =>
    rest.replace(/\[(\d+)\]/gu, (_, n: string) => `, entry ${Number(n) + 1}`);
  if (part) {
    const number = Number(part[1]) + 1;
    return part[2] ? `Part ${number}, ${words(part[2])}` : `Part ${number}`;
  }
  return words(field);
}

/** A problem as one sentence for the person. */
export function problemText(problem: SiteRulesProblem): string {
  const sentence = problem.message.charAt(0).toUpperCase() + problem.message.slice(1);
  const end = /[.!?]$/u.test(sentence) ? '' : '.';
  if (problem.field === '') return `${sentence}${end}`;
  return `${fieldInWords(problem.field)}: ${problem.message}${end}`;
}

/** Fields of other part forms, with the parts they belong to, for a clearer problem. */
const FIELDS_ELSEWHERE: Record<string, string> = {
  pages: 'a wiki or guide part read by rules',
  contents: 'a wiki or guide part read by rules',
  article: 'a wiki or guide part read by rules',
  order: 'a guide part read by rules',
  data: 'a map part read by rules from its data',
  maps: 'a map part read by rules from its data',
  types: 'a map part read by rules from its data',
  locations: 'a map part read by rules from its data',
  position: 'a map part read by rules from its data',
  routes: 'a map part read by rules from its data',
  list: 'a map part read by rules whose maps are pictures listed on a page',
  options: 'a part with a built-in reader',
  pack: 'a part with a built-in reader',
  layout: 'a wiki or guide part',
  look: 'a wiki or guide part',
  menu: 'a wiki or guide part',
  pagesInOrder: 'a wiki or guide part',
  mapLinks: 'a wiki or guide part',
};

const describeValue = (value: unknown): string =>
  value === undefined
    ? 'nothing'
    : value === null
      ? 'null'
      : Array.isArray(value)
        ? 'a list'
        : typeof value === 'object'
          ? 'an object'
          : typeof value === 'string'
            ? 'text'
            : typeof value;

const EXPECTED: Record<string, string> = {
  string: 'text',
  number: 'a number',
  int: 'a whole number',
  boolean: 'true or false',
  array: 'a list',
  tuple: 'a list',
  object: 'an object',
  record: 'an object',
};

/** What a missing field needs, by the end of its path, where more than "it is needed" helps. */
const MISSING_WORDS: Record<string, string> = {
  'reading.permission.from':
    'is missing: a permission names who gave it, in your own words, such as the editors of the site',
  'reading.permission.on':
    'is missing: a permission names the day it was given, written as YYYY-MM-DD, such as 2026-11-16',
  'reading.permission.allows':
    'is missing: a permission names the beginnings of the addresses it covers, such as /archive/',
};

/** Why a reader's defaults hold no permission. */
const PERMISSION_IN_DEFAULTS =
  'is only for a site file of your own: a permission is given by one site, so the defaults of a reader cannot hold one';

/**
 * Fields of several forms, by the end of their path, with those forms in
 * words: said whole for a value that is not a list. A list is checked
 * entry by entry, as any list is.
 */
const FORMS_IN_WORDS: Record<string, string> = {
  'types.found': '"all", "none" or a list of type values',
  'layout.hidden': '"leaveOut", "keep" or a list of selectors',
};

/** One zod issue as problems in plain words, with the path it is under. */
function problemsOf(issue: z.core.$ZodIssue, at: Path, part: boolean): SiteRulesProblem[] {
  const path = [...at, ...issue.path];
  const field = fieldPath(path);
  const problem = (message: string, where = field): SiteRulesProblem => ({
    field: where,
    message,
  });
  switch (issue.code) {
    case 'invalid_type': {
      if (issue.input === undefined) {
        const said = Object.entries(MISSING_WORDS).find(([end]) => field.endsWith(end))?.[1];
        return [problem(said ?? 'is missing, and it is needed')];
      }
      const expected = EXPECTED[issue.expected] ?? issue.expected;
      return [problem(`must be ${expected}, not ${describeValue(issue.input)}`)];
    }
    case 'unrecognized_keys':
      return issue.keys.map((key) => {
        const elsewhere = part ? FIELDS_ELSEWHERE[key] : undefined;
        const permission = key === 'permission' && path.at(-1) === 'reading' && !part;
        return problem(
          permission
            ? PERMISSION_IN_DEFAULTS
            : elsewhere
              ? `is a field of ${elsewhere}, not of this part`
              : 'is not a field of this format; a file holds only the fields the guide names',
          fieldPath([...path, key]),
        );
      });
    case 'too_small': {
      const n = Number(issue.minimum);
      if (issue.origin === 'string') {
        return [problem(n <= 1 ? 'must not be empty' : `must be at least ${n} characters`)];
      }
      if (issue.origin === 'array' || issue.origin === 'set') {
        return [problem(`must hold at least ${n} ${n === 1 ? 'entry' : 'entries'}`)];
      }
      return [problem(`must be at least ${n}`)];
    }
    case 'too_big': {
      const n = Number(issue.maximum);
      if (issue.origin === 'string') return [problem(`must be at most ${n} characters`)];
      if (issue.origin === 'array' || issue.origin === 'set') {
        return [problem(`must hold at most ${n} ${n === 1 ? 'entry' : 'entries'}`)];
      }
      return [problem(`must be at most ${n}`)];
    }
    case 'invalid_value': {
      const values = issue.values.map((value) => JSON.stringify(value));
      return [
        problem(
          values.length === 1
            ? `must be ${values[0]!}`
            : `must be one of ${values.slice(0, -1).join(', ')} or ${values.at(-1)!}`,
        ),
      ];
    }
    case 'invalid_union': {
      if (issue.input === undefined) return [problem('is missing, and it is needed')];
      const forms = Object.entries(FORMS_IN_WORDS).find(([end]) => field.endsWith(end))?.[1];
      if (forms && !Array.isArray(issue.input)) {
        const given =
          typeof issue.input === 'string'
            ? JSON.stringify(issue.input.slice(0, 40))
            : describeValue(issue.input);
        return [problem(`must be ${forms}, not ${given}`)];
      }
      // A value that fits none of the forms: the form of its first branch that fits its type.
      const branch = issue.errors.find((errors) =>
        errors.every((error) => error.code !== 'invalid_type' || error.path.length > 0),
      );
      return branch
        ? branch.flatMap((inner) => problemsOf(inner, path, part))
        : [problem(`is not in a form this field takes (${describeValue(issue.input)})`)];
    }
    default:
      return [problem(issue.message)];
  }
}

/** The problems of `value` against `schema`, under `at`; the parsed value when there are none. */
export function checkAgainst<T>(
  schema: z.ZodType<T>,
  value: unknown,
  at: Path,
  part = false,
): { value: T; problems: [] } | { value: null; problems: SiteRulesProblem[] } {
  const result = schema.safeParse(value, { reportInput: true });
  if (result.success) return { value: result.data, problems: [] };
  return { value: null, problems: result.error.issues.flatMap((i) => problemsOf(i, at, part)) };
}

const looseParts = partSchemas(z.unknown());
const looseSiteFile = siteFileSchemaWith(z.unknown(), z.unknown());
const looseReaderDefaults = readerDefaultsFileSchemaWith(z.unknown());

/** The problems of a licence block, by its form. */
function licenceProblems(value: unknown, at: Path, inRulesPart: boolean): SiteRulesProblem[] {
  if (value === undefined) return [];
  const form = licenceFormOf(value);
  if (form === 'several') {
    return [
      {
        field: fieldPath(at),
        message:
          'holds more than one form; a licence block has exactly one of ask, known, permission or blank',
      },
    ];
  }
  if (form === null) {
    return [
      {
        field: fieldPath(at),
        message:
          'must be one of the forms of a licence block: { "ask": true }, { "ask": false }, { "known": "…" }, { "permission": "…" } or { "blank": true }',
      },
    ];
  }
  const problems: SiteRulesProblem[] = [
    ...checkAgainst(licenceForms[form] as z.ZodType, value, at).problems,
  ];
  // Only a form that answers for the licence can count over the licence a page states.
  if ((form === 'ask' || form === 'stated') && Object.hasOwn(value as object, 'overridesPage')) {
    const field = fieldPath([...at, 'overridesPage']);
    return [
      ...problems.filter((problem) => problem.field !== field),
      {
        field,
        message:
          'is only for known, permission or blank: with ask the licence a page states is the one read',
      },
    ];
  }
  if (
    !inRulesPart &&
    form === 'ask' &&
    Object.hasOwn(value as object, 'stated') &&
    problems.length === 0
  ) {
    problems.push({
      field: fieldPath([...at, 'stated']),
      message: 'is only for a part read by rules, which looks for the licence a page states',
    });
  }
  return problems;
}

/** The host of an address, without `www.`, when it is a full `https://` address; null otherwise. */
function hostOfAddress(text: string): string | null {
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    return url.hostname.toLowerCase().replace(/^www\./u, '');
  } catch {
    return null;
  }
}

/** Why an address of a file is not usable, or null: a path from `/`, or a full address on `hosts`. */
export function addressProblem(text: string, hosts: readonly string[]): string | null {
  if (/\s|\\/u.test(text)) return 'must be an address without spaces or backslashes';
  if (text.startsWith('/')) {
    return text.startsWith('//') ? 'must begin with a single / or with https://' : null;
  }
  if (!text.startsWith('https://')) {
    return 'must be a full https:// address, or a path that begins with /';
  }
  const at = hostOfAddress(text);
  if (at === null) return 'must be a full https:// address without a name, password or port';
  return isNamedHost(new URL(text).hostname, hosts)
    ? null
    : `is on ${at}, which is not one of the hosts this field may use (${hosts.join(', ')})`;
}

/**
 * Why the address of a map's images is not one, or null: on `hosts`, with
 * `{z}`, `{x}` and one of `{y}` and `{-y}` in its path, `{map}` there when
 * it is needed, no other mark, and nothing marked in its query.
 */
export function mapImagesProblem(text: string, hosts: readonly string[]): string | null {
  const wrong = addressProblem(text, hosts);
  if (wrong) return wrong;
  const cut = text.search(/[?#]/u);
  const path = cut < 0 ? text : text.slice(0, cut);
  const rest = cut < 0 ? '' : text.slice(cut);
  if (/[{}]/u.test(rest)) {
    return 'may hold its marks in its path only: what follows ? is sent as it is written';
  }
  const marks: string[] = path.match(/\{[^{}]*\}/gu) ?? [];
  const other = marks.find((mark) => !(MAP_IMAGE_MARKS as readonly string[]).includes(mark));
  if (other || /[{}]/u.test(path.replace(/\{[^{}]*\}/gu, ''))) {
    return `may hold only the marks ${MAP_IMAGE_MARKS.join(', ')}${other ? `, not ${other}` : ''}`;
  }
  const rows = marks.filter((mark) => mark === '{y}' || mark === '{-y}').length;
  if (!marks.includes('{z}') || !marks.includes('{x}') || rows !== 1) {
    return 'must hold {z}, {x} and either {y} or {-y} (rows counted from the bottom)';
  }
  return null;
}

/** Whether a data path has `[*]`: it names every entry of a list, not one value. */
const namesEvery = (path: string | undefined): boolean =>
  path !== undefined && (dataPathSteps(path) ?? []).some((step) => 'every' in step);

/**
 * The data paths of a map part read from its data's top, by field: those a
 * part with `"from": "values"` must begin with a name of `data.values`.
 */
export function mapTopPaths(part: RulesMapPart): { field: string[]; path: string }[] {
  const found: { field: string[]; path: string }[] = [];
  const add = (field: string[], path: string | undefined) => {
    if (path !== undefined) found.push({ field, path });
  };
  add(['game', 'name'], part.game?.name);
  add(['maps', 'path'], part.maps.path);
  add(['maps', 'shared', 'path'], part.maps.shared?.path);
  add(['maps', 'picture', 'sets', 'path'], part.maps.picture.sets?.path);
  add(['types', 'path'], part.types.path);
  add(['types', 'groups', 'path'], part.types.groups?.path);
  add(['locations', 'path'], part.locations.path);
  add(['routes', 'path'], part.routes?.path);
  return found;
}

/** The problems of a map part read by `rules` that its fields' forms alone do not show. */
function mapPartProblems(
  part: RulesMapPart,
  at: Path,
  hosts: readonly string[],
): SiteRulesProblem[] {
  const problems: SiteRulesProblem[] = [];
  const add = (path: Path, message: string | null) => {
    if (message) problems.push({ field: fieldPath([...at, ...path]), message });
  };
  const pictureHosts = [...hosts, ...(part.pictures?.hosts ?? [])];
  const { data, maps, types, locations, position } = part;
  if (data.from === 'file') {
    if (data.address === undefined) add(['data', 'address'], 'is needed with "from": "file"');
    else {
      add(
        ['data', 'address'],
        addressProblem(data.address, hosts) ??
          (/[{}]/u.test(data.address) ? 'must be one address, without { or }' : null),
      );
    }
    if (data.element !== undefined) add(['data', 'element'], 'is only for "from": "page"');
  } else if (data.from === 'page') {
    if (data.element === undefined) add(['data', 'element'], 'is needed with "from": "page"');
    if (data.address !== undefined) add(['data', 'address'], 'is only for "from": "file"');
  } else {
    for (const key of ['address', 'element'] as const) {
      if (data[key] !== undefined) {
        add(['data', key], `is only for "from": "${key === 'address' ? 'file' : 'page'}"`);
      }
    }
    const names = Object.keys(data.values ?? {});
    if (names.length === 0) add(['data', 'values'], 'is needed with "from": "values"');
    if (names.length > MAX_PAGE_VALUES) {
      add(['data', 'values'], `must name at most ${MAX_PAGE_VALUES} values`);
    }
    for (const { field, path } of mapTopPaths(part)) {
      const first = dataPathSteps(path)?.[0];
      const name = first && 'field' in first ? first.field : null;
      if (name === null || !names.includes(name)) {
        add(
          field,
          `must begin with the name of one of data.values (${names.join(', ') || 'none named'}): the data of a map read in the window is those values, by their names`,
        );
      }
    }
    const read = new Set(
      mapTopPaths(part).map(({ path }) => {
        const first = dataPathSteps(path)?.[0];
        return first && 'field' in first ? first.field : '';
      }),
    );
    for (const name of names) {
      if (!read.has(name)) {
        add(
          ['data', 'values', name],
          'is named by no data path of the part: the reader takes only the values the part reads, so leave it out',
        );
      }
    }
    const left = part.reading.ways.filter((way) => way !== 'window');
    if (left.length > 0) {
      add(
        ['reading', 'ways'],
        `may offer only "window" with "from": "values": the values of a map page are there only once the page's scripts have run in the app's window, so ${left.map((way) => JSON.stringify(way)).join(' and ')} cannot read them`,
      );
    }
  }
  if (data.from !== 'values' && data.values !== undefined) {
    add(['data', 'values'], 'is only for "from": "values"');
  }
  const routes = part.routes;
  if (routes) {
    const { steps } = routes;
    if ((steps.x === undefined) !== (steps.y === undefined)) {
      add(
        ['routes', 'steps', steps.x === undefined ? 'x' : 'y'],
        'is needed with the other: a point is x and y',
      );
    }
    if (steps.location === undefined && (steps.x === undefined || steps.y === undefined)) {
      add(
        ['routes', 'steps'],
        'needs location, or x and y: a step stands on a location of the map or on a point of it',
      );
    }
    if (routes.types !== undefined && routes.type === undefined) {
      add(['routes', 'types'], 'is only with routes.type, whose values it names');
    }
  }
  const picture = maps.picture;
  const forms = [picture.image, picture.images, picture.sets, picture.pattern].filter(
    (f) => f !== undefined,
  );
  if (forms.length !== 1) {
    add(['maps', 'picture'], 'must hold exactly one of image, images, sets and pattern');
  }
  /** Whether the picture is images by zoom, column and row, by any of the three forms. */
  const tiled =
    picture.images !== undefined || picture.sets !== undefined || picture.pattern !== undefined;
  if (picture.image !== undefined) {
    add(
      ['maps', 'picture', 'image'],
      addressProblem(picture.image, pictureHosts) ??
        (/[{}]/u.test(picture.image) ? 'must be one address, without { or }' : null),
    );
    if (picture.tile !== undefined && !tiled) {
      add(['maps', 'picture', 'tile'], 'is only for images, sets and pattern');
    }
  }
  if (picture.images !== undefined) {
    add(['maps', 'picture', 'images'], mapImagesProblem(picture.images, pictureHosts));
  }
  if (picture.pattern !== undefined && maps.path === undefined) {
    add(
      ['maps', 'picture', 'pattern'],
      "is read in each map's entry of the data, so it needs maps.path: for one map written in the file, write the address in images",
    );
  }
  if (tiled) {
    if (picture.tile === undefined)
      add(['maps', 'picture', 'tile'], 'is needed with images, sets and pattern');
    else if ((picture.tile & (picture.tile - 1)) !== 0) {
      add(['maps', 'picture', 'tile'], 'must be a power of two, such as 256 or 512');
    }
  }
  if (picture.base !== undefined) {
    if (picture.sets === undefined) add(['maps', 'picture', 'base'], 'is only for sets');
    else {
      add(
        ['maps', 'picture', 'base'],
        addressProblem(picture.base, pictureHosts) ??
          (/[{}?#]/u.test(picture.base)
            ? 'must be one address, without {, }, ? or #: the pattern of each set is written after it'
            : picture.base.endsWith('/')
              ? null
              : 'must end with /: the pattern of each set is written after it'),
      );
    }
  }
  const sets = picture.sets;
  const shared = maps.shared;
  const severalMaps = namesEvery(maps.path);
  if (sets !== undefined) {
    if (sets.map === undefined && severalMaps) {
      add(
        ['maps', 'picture', 'sets', 'map'],
        'is needed when maps.path names several maps: it says which map each set is of',
      );
    }
    for (const key of ['maxZoom', 'minZoom'] as const) {
      if (maps[key] !== undefined) {
        add(['maps', key], 'comes from picture.sets: leave it out, and name it in sets');
      }
      if (shared?.[key] !== undefined) {
        add(['maps', 'shared', key], 'comes from picture.sets: leave it out, and name it in sets');
      }
    }
  } else if (maps.maxZoom === undefined && shared?.maxZoom === undefined) {
    add(['maps', 'maxZoom'], 'is needed, unless picture.sets names the zooms of each set');
  }
  const located = position.area === 'located';
  if (located && maps.size !== undefined) {
    add(['maps', 'size'], 'is worked out from the locations with "area": "located": leave it out');
  }
  if (located && shared?.size !== undefined) {
    add(
      ['maps', 'shared', 'size'],
      'is worked out from the locations with "area": "located": leave it out',
    );
  }
  if (!located && maps.size === undefined && shared?.size === undefined) {
    add(['maps', 'size'], 'is needed, unless position.area is "located"');
  }
  if (shared !== undefined) {
    if (shared.id === undefined && SHARED_MAP_FACTS.every((key) => shared[key] === undefined)) {
      add(['maps', 'shared'], 'must name at least one of id, size, maxZoom and minZoom');
    }
    if (namesEvery(shared.path)) {
      add(
        ['maps', 'shared', 'path'],
        'must name one object of the data, the same for every map, not every entry of a list: write it without [*]',
      );
    }
    for (const key of SHARED_MAP_FACTS) {
      if (shared[key] !== undefined && maps[key] !== undefined) {
        add(
          ['maps', 'shared', key],
          `is given in maps.${key} as well: give it in one of the two places only`,
        );
      }
    }
  }
  const sharedMark = picture.images?.includes('{shared}') === true;
  if (sharedMark && shared?.id === undefined) {
    add(
      ['maps', 'picture', 'images'],
      'holds {shared}, which stands for the id maps.shared.id reads: name that id, or leave {shared} out',
    );
  }
  if (shared?.id !== undefined && !sharedMark) {
    add(
      ['maps', 'shared', 'id'],
      'is only for an address of images (picture.images) that holds {shared}, which it stands for',
    );
  }
  const oneMap = maps.path === undefined;
  if (oneMap) {
    add(
      ['maps', 'id'],
      MAP_ID_PATTERN.test(maps.id)
        ? null
        : "must be the map's id when maps has no path: letters, digits, _, . and -",
    );
    if (maps.size !== undefined && typeof maps.size[0] !== 'number') {
      add(
        ['maps', 'size'],
        position.units === 'square'
          ? 'must be [width, height] in sides of the square of images at zoom 0 when maps has no path'
          : 'must be [width, height] in pixels when maps has no path',
      );
    }
    if (typeof maps.maxZoom === 'string') {
      add(['maps', 'maxZoom'], 'must be a number when maps has no path');
    }
    if (typeof maps.minZoom === 'string') {
      add(['maps', 'minZoom'], 'must be a number when maps has no path');
    }
    for (const key of ['group', 'floor'] as const) {
      if (maps[key] !== undefined) add(['maps', key], 'is only for maps with a path');
    }
  } else {
    for (const key of ['id', 'name'] as const) {
      add(['maps', key], dataPathProblem(maps[key]));
    }
    if (severalMaps && locations.fields.map === undefined) {
      add(['locations', 'fields', 'map'], 'is needed when maps.path names several maps');
    }
    if (maps.floor !== undefined && maps.group === undefined) {
      add(['maps', 'floor'], 'is only for maps with a group');
    }
  }
  if (
    typeof maps.minZoom === 'number' &&
    typeof maps.maxZoom === 'number' &&
    maps.minZoom > maps.maxZoom
  ) {
    add(['maps', 'minZoom'], 'must not be above maxZoom');
  }
  const fromLocations = types.from === 'locations';
  if (fromLocations === (types.path !== undefined)) {
    add(['types'], 'must hold either "from": "locations" or path, not both and not neither');
  } else if (fromLocations) {
    for (const key of ['id', 'name', 'group', 'icon', 'order', 'groups', 'picture'] as const) {
      if (types[key] !== undefined) add(['types', key], 'is only for types with a path');
    }
  } else {
    if (types.names !== undefined) add(['types', 'names'], 'is only for "from": "locations"');
    if (types.id === undefined) add(['types', 'id'], 'is needed with a path');
    if (types.name === undefined) add(['types', 'name'], 'is needed with a path');
    if (types.groups !== undefined && types.group === undefined) {
      add(['types', 'group'], 'is needed with groups: it is the id of the group of each type');
    }
  }
  for (const key of ['origin', 'y'] as const) {
    if (position.units === 'degrees' && position[key] !== undefined) {
      add(
        ['position', key],
        'is only for pixels, fraction and square: degrees are longitude and latitude',
      );
    }
  }
  if (position.units !== 'pixels' && position.zoom !== undefined) {
    add(
      ['position', 'zoom'],
      position.units === 'square'
        ? 'is only for "units": "pixels": with "square", positions are counted in sides of the square of images at zoom 0, whatever the zoom'
        : 'is only for "units": "pixels"',
    );
  }
  // A size written in the file: whole pixels, or with "square" sides of the square at zoom 0.
  const fixedSize =
    Array.isArray(maps.size) && typeof maps.size[0] === 'number'
      ? (maps.size as readonly number[])
      : null;
  if (fixedSize && position.units === 'square' && fixedSize.some((side) => side > 1)) {
    add(
      ['maps', 'size'],
      'must be counted in sides of the square of images at zoom 0 with "units": "square": above 0 and at most 1 a side, such as [1, 0.75]',
    );
  }
  if (
    fixedSize &&
    position.units !== 'square' &&
    fixedSize.some((side) => !Number.isInteger(side))
  ) {
    add(
      ['maps', 'size'],
      'must be whole pixels, such as [4096, 3072]: a size counted in sides of the square of images at zoom 0 is for "units": "square"',
    );
  }
  if (position.units !== 'degrees' && position.area !== undefined) {
    add(['position', 'area'], 'is only for "units": "degrees"');
  }
  if (located && picture.image !== undefined) {
    add(['position', 'area'], 'is only for a picture of images, by images, sets or pattern');
  }
  problems.push(...gameListProblems(part, at, hosts));
  return problems;
}

/**
 * The problems of a map part's list of games (`games`) and page of a game
 * (`gamePage`): both are for a part whose start holds `{game}` and `{map}`,
 * read in the app's window; the list's games are game pages, so it needs
 * `gamePage`; a game's page has `{game}` and no other piece in its address,
 * and a list of games none.
 */
function gameListProblems(
  part: RulesMapPart,
  at: Path,
  hosts: readonly string[],
): SiteRulesProblem[] {
  const problems: SiteRulesProblem[] = [];
  const add = (path: Path, message: string | null) => {
    if (message) problems.push({ field: fieldPath([...at, ...path]), message });
  };
  const { games, gamePage } = part;
  if (games === undefined && gamePage === undefined) return problems;
  const pieces = piecesOf(part.start).pieces;
  const both = pieces.includes('game') && pieces.includes('map');
  for (const [key, given] of [
    ['games', games],
    ['gamePage', gamePage],
  ] as const) {
    if (given === undefined) continue;
    if (!both) {
      add(
        [key],
        "is only for a map part whose start holds {game} and {map}: one page a map, each game's maps found from its page",
      );
    }
    if (!part.reading.ways.includes('window')) {
      add([key], 'is read in the app’s window, which reading.ways does not offer: add "window"');
    }
  }
  if (games !== undefined) {
    if (gamePage === undefined) {
      add(['games'], 'needs gamePage: each game of the list is read from its page');
    }
    add(
      ['games', 'address'],
      addressProblem(games.address, hosts) ??
        (/[{}]/u.test(games.address) ? 'must be one address, without { or }' : null),
    );
    if (!namesEvery(games.path)) {
      add(['games', 'path'], 'must name every entry of the list of games, with [*]');
    }
    if (games.only?.path === undefined && games.only !== undefined) {
      add(
        ['games', 'only', 'path'],
        'is needed: the data path, inside one game, of the addresses to look at',
      );
    }
    if (games.only?.picture !== undefined) {
      add(['games', 'only', 'picture'], 'is only for gamePage.only: in a list of games, use path');
    }
  }
  if (gamePage !== undefined) {
    const found = piecesOf(gamePage.address);
    add(
      ['gamePage', 'address'],
      found.problem ??
        addressProblem(gamePage.address, hosts) ??
        (found.pieces.length !== 1 || found.pieces[0] !== 'game'
          ? 'must hold {game}, and no other piece: the address of one game’s page, such as /maps/{game}'
          : null),
    );
    if (gamePage.only?.picture === undefined && gamePage.only !== undefined) {
      add(
        ['gamePage', 'only', 'picture'],
        'is needed: the selector, inside one link, of the pictures to look at',
      );
    }
    if (gamePage.only?.path !== undefined) {
      add(['gamePage', 'only', 'path'], 'is only for games.only: in a game’s page, use picture');
    }
  }
  return problems;
}

/**
 * The problems of a map part of pictures listed on a page (`list`) that
 * its fields' forms alone do not show: it is read by the app by itself,
 * the list page and then each picture, and a fixed name of the system is
 * for a part whose start does not hold `{system}`.
 */
function pictureMapProblems(part: RulesPictureMapPart, at: Path): SiteRulesProblem[] {
  const problems: SiteRulesProblem[] = [];
  const add = (path: Path, message: string) => {
    problems.push({ field: fieldPath([...at, ...path]), message });
  };
  const left = part.reading.ways.filter((way) => way !== 'fetch');
  if (left.length > 0) {
    add(
      ['reading', 'ways'],
      `may offer only "fetch" for a map part of pictures listed on a page: the app reads the list page and then each picture by itself, so ${left.map((way) => JSON.stringify(way)).join(' and ')} cannot read it`,
    );
  }
  const system = part.list.system;
  if (typeof system === 'string' && piecesOf(part.start).pieces.includes('system')) {
    add(
      ['list', 'system'],
      'is one name for every system, and the start holds {system}: read the name from the page with { "name": "<selector>" }, or leave it out to use the words of {system}',
    );
  }
  return problems;
}

/** Why an address of a 3D model is not one, or null: on `hosts`, with `{map}`, and `{n}` where it is the address of a piece. */
function modelAddressProblem(
  text: string,
  hosts: readonly string[],
  piece: boolean,
): string | null {
  const marks = text.split(MODEL_PIECE_MARK).length - 1;
  if (piece && marks !== 1)
    return `must hold ${MODEL_PIECE_MARK} once: the number of the piece, from 0`;
  if (!piece && marks > 0) return `may hold ${MODEL_PIECE_MARK} only in the address of a piece`;
  const plain = text.replace(MODEL_PIECE_MARK, '0');
  const found = piecesOf(plain);
  if (found.problem) return found.problem;
  if (/[?#]/u.test(plain)) return 'must be an address without ? or #';
  if (found.pieces.some((name) => name !== 'map') || !found.pieces.includes('map')) {
    return 'must hold {map}, and no other piece, so each map has its own';
  }
  return addressProblem(plain, hosts);
}

/** Whether three axes name each of x, y and z once. */
const axesOnce = (axes: readonly string[]) => new Set(axes.map((axis) => axis[1])).size === 3;

/**
 * The problems of a map part of 3D models that its fields' forms alone do
 * not show: a start that is each map's data file (`{map}`, no other piece),
 * fetched only, addresses of models on the site with `{map}` (and `{n}` for
 * a piece), each map once, and axes that name x, y and z once each.
 */
function modelMapProblems(
  part: RulesModelMapPart,
  at: Path,
  hosts: readonly string[],
): SiteRulesProblem[] {
  const problems: SiteRulesProblem[] = [];
  const add = (path: Path, message: string | null) => {
    if (message) problems.push({ field: fieldPath([...at, ...path]), message });
  };
  const left = part.reading.ways.filter((way) => way !== 'fetch');
  if (left.length > 0) {
    add(
      ['reading', 'ways'],
      `may offer only "fetch" for a map part of 3D models: the app reads each map's data and model by itself, so ${left.map((way) => JSON.stringify(way)).join(' and ')} cannot read it`,
    );
  }
  const start = piecesOf(part.start).pieces;
  if (!start.includes('map') || start.length !== 1 || part.start.includes('#')) {
    add(['start'], 'must hold {map}, and no other piece or #: it is the address of one map’s data');
  }
  const { models } = part;
  add(
    ['models', 'list'],
    addressProblem(models.list, hosts) ??
      (/[{}]/u.test(models.list)
        ? 'must be one address, without { or }'
        : /^\/?(?:[?#]|$)/u.test(models.list)
          ? 'must be a page other than the site’s home page, which is the site’s list of games'
          : null),
  );
  add(['models', 'model', 'file'], modelAddressProblem(models.model.file, hosts, false));
  if (models.model.pieces) {
    add(
      ['models', 'model', 'pieces', 'file'],
      modelAddressProblem(models.model.pieces.file, hosts, true),
    );
    if (!MODEL_PIECE_FIELD.test(models.model.pieces.path)) {
      add(
        ['models', 'model', 'pieces', 'path'],
        'must be the name of one field of the piece’s file, such as "data"',
      );
    }
  }
  const seen = new Set<string>();
  models.maps.forEach((map, n) => {
    if (seen.has(map.id))
      add(
        ['models', 'maps', n, 'id'],
        `${JSON.stringify(map.id)} is listed twice; list each map once`,
      );
    seen.add(map.id);
  });
  if (models.model.axes && !axesOnce(models.model.axes)) {
    add(['models', 'model', 'axes'], 'must name each of x, y and z once');
  }
  if (models.position?.axes && !axesOnce(models.position.axes)) {
    add(['models', 'position', 'axes'], 'must name each of x, y and z once');
  }
  for (const [path, value] of [
    [['models', 'types', 'path'], models.types.path],
    [['models', 'locations', 'path'], models.locations.path],
    [['models', 'floors', 'path'], models.floors?.path],
  ] as const) {
    if (value !== undefined && !namesEvery(value))
      add(path, 'must name every entry of a list, with [*]');
  }
  return problems;
}

/**
 * The problems of the `mapLinks` of a part that their fields' forms alone
 * do not show: each entry names where the id is in exactly one way, and
 * holds only the named pieces the part's start holds.
 */
function mapLinkProblems(
  rules: readonly MapLinkRule[],
  at: Path,
  onlyStartPieces: (path: Path, text: string) => void,
): SiteRulesProblem[] {
  const problems: SiteRulesProblem[] = [];
  rules.forEach((rule, index) => {
    const marked = hasIdMark(rule.address);
    if (marked && rule.query !== undefined) {
      problems.push({
        field: fieldPath([...at, index, 'query']),
        message: 'is not needed: address holds {id}, so the id is a part of the path',
      });
    } else if (!marked && rule.query === undefined) {
      problems.push({
        field: fieldPath([...at, index]),
        message:
          'must say where the id is: query for a parameter of the address, or {id} in address for a part of its path',
      });
    }
    onlyStartPieces([...at, index, 'address'], rule.address);
  });
  return problems;
}

/**
 * The problems of a part's `reading` that its fields' forms alone do not
 * show: an entry of `permission.allows` that overlaps an entry of
 * `keepOff`, where the one covers an address the other covers too. The
 * app never opens a kept-off address on its own, whatever a permission
 * says, so such an entry says two things of one address.
 */
function readingProblems(reading: SiteReading | undefined, at: Path): SiteRulesProblem[] {
  const keepOff = reading?.keepOff ?? [];
  const allows = reading?.permission?.allows ?? [];
  const problems: SiteRulesProblem[] = [];
  allows.forEach((allowed, index) => {
    const kept = keepOff.find((entry) => beginningsOverlap(entry, allowed));
    if (kept !== undefined) {
      problems.push({
        field: fieldPath([...at, 'permission', 'allows', index]),
        message: `overlaps ${JSON.stringify(kept)} of keepOff: this app never opens an address it is kept off on its own, whatever a permission says, so leave the address out of one of the two lists`,
      });
    }
  });
  return problems;
}

/**
 * Why an address of `find` is not one, or null: with `{name}` once for an
 * address made from the name or a search (`withName`), without it for a
 * list, and no other `{` or `}`. In a site file (`hosts`) it is a path from
 * `/` or a full address on the site's hosts, `{name}` in its path or query,
 * or as the whole first part of a host that `site.hosts` writes `{game}.`;
 * in a reader's defaults (`hosts` null) a full `https://` address, whose
 * host may begin with `{name}` as its whole first part.
 */
export function findAddressProblem(
  text: string,
  withName: boolean,
  hosts: readonly string[] | null,
): string | null {
  if (/\s|\\/u.test(text)) return 'must be an address without spaces or backslashes';
  const marks = text.split(FIND_NAME_MARK).length - 1;
  if (/[{}]/u.test(text.replaceAll(FIND_NAME_MARK, ''))) {
    return withName
      ? `may hold { and } only as ${FIND_NAME_MARK}, where the game’s name goes`
      : 'must be one address, without { or }';
  }
  if (withName && marks !== 1) {
    return marks === 0
      ? `must hold ${FIND_NAME_MARK} where the game’s name goes, such as /search?q=${FIND_NAME_MARK}`
      : `holds ${FIND_NAME_MARK} more than once; the name stands once in an address`;
  }
  if (!withName && marks > 0) {
    return `must be one address, without ${FIND_NAME_MARK}: a list page is the same for every game`;
  }
  const full = text.startsWith('https://');
  const host = full ? text.slice('https://'.length).split(/[/?#]/u)[0]! : '';
  const plain = text.replace(FIND_NAME_MARK, 'name');
  if (hosts !== null) {
    if (host.includes(FIND_NAME_MARK)) {
      // A site with one host per game: the name may stand where `{game}` does in `site.hosts`.
      const rest = host.startsWith(`${FIND_NAME_MARK}.`)
        ? host.slice(FIND_NAME_MARK.length + 1)
        : '';
      if (rest && hosts.includes(`${HOST_GAME_PIECE}${rest}`)) return null;
      return `may hold ${FIND_NAME_MARK} in its host only where site.hosts names that host with ${HOST_GAME_PIECE} (https://${FIND_NAME_MARK}.wiki.example.org/ for ${HOST_GAME_PIECE}wiki.example.org); otherwise in its path or query only`;
    }
    if (hosts.some(isGameHost)) {
      return `must be a full https:// address with ${FIND_NAME_MARK} as the first part of its host, where site.hosts has ${HOST_GAME_PIECE}: a site with one host for each game is found only by an address made from the name`;
    }
    return addressProblem(plain, hosts);
  }
  if (!full) {
    return 'must be a full https:// address: a reader’s defaults name no host of their own';
  }
  if (host.includes(FIND_NAME_MARK)) {
    const rest = host.startsWith(`${FIND_NAME_MARK}.`) ? host.slice(FIND_NAME_MARK.length + 1) : '';
    if (!rest || hostProblem(rest) !== null) {
      return `may hold ${FIND_NAME_MARK} in its host only as its whole first part, before a host name such as wikis.example.net: https://${FIND_NAME_MARK}.wikis.example.net/`;
    }
    return null;
  }
  return hostOfAddress(plain) === null
    ? 'must be a full https:// address without a name, password or port'
    : null;
}

/** Whether ways of reading offer one that reads a page by itself or in the app's window. */
const readsPages = (ways: readonly ReadingWay[]) =>
  ways.some((way) => way === 'fetch' || way === 'window');

/**
 * The part of a site file whose reading a way of `find` follows: the first
 * part whose type is what the way holds; null when the file has none.
 */
export function findWayPart(file: SiteFile, way: Pick<FindWay, 'holds'>): number | null {
  const index = file.parts.findIndex((part) => part.type === way.holds);
  return index < 0 ? null : index;
}

/**
 * The problems of a file's `find` section that its fields' forms alone do
 * not show: the fields each form of a way takes, its address, at most one
 * search and one list, a part of the type each way holds and that reads a
 * page in a way a search or list can be read in; in a reader's defaults, a
 * name for the sites and addresses made from the name only. A site file
 * whose `site.game` names its game is found by it and takes no `find`.
 */
function findProblems(
  find: SiteFind | undefined,
  rules: SiteFile | ReaderDefaultsFile,
): SiteRulesProblem[] {
  const problems: SiteRulesProblem[] = [];
  if (!find) return problems;
  const add = (path: Path, message: string | null) => {
    if (message) problems.push({ field: fieldPath(['find', ...path]), message });
  };
  const file = isSiteFile(rules) ? rules : null;
  if (file?.site.game !== undefined) {
    add(
      [],
      'is not needed: site.game names the game, so the file is found by that name, at the start of its parts',
    );
    return problems;
  }
  if (!file && find.name === undefined) {
    add(
      ['name'],
      'is needed in a reader’s defaults: the name of the sites it finds, as the Importer says “on <name>”',
    );
  }
  const seen = new Set<FindFrom>();
  find.ways.forEach((way, index) => {
    const at = ['ways', index] as const;
    const { from } = way;
    if (from !== 'name') {
      if (seen.has(from)) {
        add([...at, 'from'], `is a second "${from}": a file has at most one search and one list`);
      }
      seen.add(from);
    }
    if (!file && from !== 'name') {
      add(
        [...at, 'from'],
        'must be "name" in a reader’s defaults: a search or a list page is a page of one site, which a site file describes',
      );
    }
    if (from === 'name') {
      if (way.written === undefined) {
        add(
          [...at, 'written'],
          'is needed with "from": "name": how the name is written in the address',
        );
      }
      for (const key of ['links', 'name', 'include', 'append'] as const) {
        if (way[key] !== undefined) add([...at, key], 'is only for "from": "search" or "list"');
      }
    } else if (way.links === undefined) {
      add(
        [...at, 'links'],
        `is needed with "from": "${from}": the links of the page that lead to what the site holds`,
      );
    }
    if (from === 'list' && way.written !== undefined) {
      add([...at, 'written'], 'is only for "from": "name" or "search"');
    }
    for (const key of ['next', 'pages'] as const) {
      if (from !== 'list' && way[key] !== undefined)
        add([...at, key], 'is only for "from": "list"');
    }
    if (from === 'list' && way.next !== undefined && way.pages === undefined) {
      add(
        [...at, 'pages'],
        'is needed with next: how many pages of the list the app reads at most',
      );
    }
    if (from === 'list' && way.next === undefined && way.pages !== undefined) {
      add([...at, 'pages'], 'is only with next: without it the app reads the list’s one page');
    }
    const wrongAddress = findAddressProblem(way.address, from !== 'list', file?.site.hosts ?? null);
    add(
      [...at, 'address'],
      wrongAddress === null &&
        file &&
        from !== 'name' &&
        way.address.startsWith(`https://${FIND_NAME_MARK}.`)
        ? `may hold ${FIND_NAME_MARK} in its host only in an address made from the name (from: "name")`
        : wrongAddress,
    );
    (way.include ?? []).forEach((entry, n) => {
      if (/[{}]/u.test(entry)) {
        add(
          [...at, 'include', n],
          'must be a pattern without { or }: it is matched against each address found',
        );
      }
    });
    const written = way.written;
    if (written && way.address.startsWith(`https://${FIND_NAME_MARK}.`)) {
      if (written.join !== '' && written.join !== '-') {
        add(
          [...at, 'written', 'join'],
          'must be "" or "-" where the name is a part of the host: a host name holds only letters, digits and -',
        );
      }
    }
    if (!file) return;
    const partIndex = findWayPart(file, way);
    if (partIndex === null) {
      add(
        [...at, 'holds'],
        `is "${way.holds}", and the file has no ${way.holds} part: a way finds what one of the file’s parts reads`,
      );
      return;
    }
    const ways = file.parts[partIndex]!.reading?.ways;
    if (from !== 'name' && ways !== undefined && !readsPages(ways)) {
      add(
        [...at, 'from'],
        `is a page read as part ${partIndex + 1} reads the site, and its reading.ways offers neither "fetch" nor "window": the app reads a search or a list page by itself or in its window`,
      );
    }
  });
  return problems;
}

/** The parts of a path, split at `/`, without the empty first one. */
const pathParts = (path: string) => path.split('/').slice(1);

/** How many times a path of `video.stills` or `video.frames` names `{id}`. */
const idMarks = (text: string) => text.split(VIDEO_ID_MARK).length - 1;

/**
 * The video a picture or a frame at `url` shows, by the rules of a video
 * part (`video.stills` or `video.frames`): its own page, `watch` with the
 * video's id filled in; null when no rule fits.
 */
export function videoOfAddress(
  url: URL,
  rules: readonly VideoAddressRule[],
  watch: string,
): string | null {
  const host = url.hostname.toLowerCase().replace(/^www\./u, '');
  const parts = pathParts(url.pathname);
  for (const rule of rules) {
    if (rule.host.replace(/^www\./u, '') !== host) continue;
    const wanted = pathParts(rule.path);
    if (wanted.length !== parts.length) continue;
    let id = '';
    const fits = wanted.every((part, index) => {
      const at = parts[index]!;
      if (part === '*') return at.length > 0;
      if (part === VIDEO_ID_MARK) {
        if (!/^[A-Za-z0-9_-]{1,64}$/u.test(at)) return false;
        id = at;
        return true;
      }
      return part === at;
    });
    if (fits && id !== '') return watch.replace(VIDEO_ID_MARK, id);
  }
  return null;
}

/** The problems of the addresses of a video part's stills, frames and watch page. */
function videoAddressProblems(video: VideoLimits, at: Path, hosts: readonly string[]) {
  const problems: SiteRulesProblem[] = [];
  const add = (path: Path, message: string) => {
    problems.push({ field: fieldPath([...at, 'video', ...path]), message });
  };
  for (const key of ['stills', 'frames'] as const) {
    (video[key] ?? []).forEach((rule, n) => {
      if (idMarks(rule.path) !== 1)
        add([key, n, 'path'], 'must hold {id} once: the part that names the video');
    });
  }
  if (video.watch !== undefined) {
    if (idMarks(video.watch) !== 1)
      add(['watch'], 'must hold {id} once: where the video’s id goes');
    else {
      const problem = addressProblem(video.watch.replace(VIDEO_ID_MARK, 'id'), hosts);
      if (problem) add(['watch'], problem);
    }
  }
  if ((video.stills !== undefined || video.frames !== undefined) && video.watch === undefined) {
    add(['watch'], 'is needed with stills or frames: the address of a video’s own page, with {id}');
  }
  return problems;
}

/** The problems of `pictures.sameAs`: each host is one of the site's or its pictures'. */
function sameAsProblems(
  sameAs: readonly PictureSameAs[] | undefined,
  at: Path,
  hosts: readonly string[],
): SiteRulesProblem[] {
  const problems: SiteRulesProblem[] = [];
  const named = (host: string) => isNamedHost(host, hosts);
  (sameAs ?? []).forEach((rule, n) => {
    if (!named(rule.host)) {
      problems.push({
        field: fieldPath([...at, n, 'host']),
        message: 'must be one of the site’s hosts or of pictures.hosts',
      });
    }
    for (const key of ['width', 'scale'] as const) {
      const name = rule[key];
      if (name !== undefined && !rule.dropQuery.includes(name)) {
        problems.push({
          field: fieldPath([...at, n, key]),
          message: 'must be one of dropQuery: a copy of another size is the same picture',
        });
      }
    }
  });
  return problems;
}

/** The problems of a whole site file that its fields' forms alone do not show. */
function siteFileProblems(file: SiteFile): SiteRulesProblem[] {
  const problems: SiteRulesProblem[] = [];
  const hosts = file.site.hosts;
  const add = (path: Path, message: string | null) => {
    if (message) problems.push({ field: fieldPath(path), message });
  };
  const startPieces = (part: SitePart) =>
    part.start === undefined ? [] : piecesOf(part.start).pieces;
  const rulesParts = file.parts.filter(readByRules);
  // A site with one host per game (`{game}.<domain>`): its game is the first label of each host.
  const hostGame = hosts.some(isGameHost);
  if (
    !hostGame &&
    rulesParts.some((part) => !startPieces(part).includes('game')) &&
    !file.site.game
  ) {
    add(['site', 'game'], 'is missing; it is needed when a part is read by rules');
  }
  if (file.site.otherNames !== undefined && file.site.game === undefined) {
    add(
      ['site', 'otherNames'],
      'is only for a file whose site.game names its game: it lists other names that game is found by',
    );
  }
  if (
    (hostGame || rulesParts.some((part) => startPieces(part).includes('game'))) &&
    file.site.game
  ) {
    add(
      ['site', 'game'],
      hostGame
        ? 'must be left out when a host holds {game}: the game is then found from each host'
        : 'must be left out when the start of a part holds {game}: the game is then found from each address',
    );
  }
  if (hostGame) {
    hosts.forEach((written, index) => {
      if (!isGameHost(written)) {
        add(
          ['site', 'hosts', index],
          'must begin with {game}. as the other hosts do: a file with one host per game names no host in full',
        );
      }
    });
    file.parts.forEach((part, index) => {
      if (!readByRules(part) || part.type === 'map') {
        add(
          ['parts', index],
          'must be a wiki or guide part read by rules: only those read a site with one host per game ({game}. in site.hosts)',
        );
      } else if (startPieces(part).includes('game')) {
        add(
          ['parts', index, 'start'],
          'must not hold {game}: a host of site.hosts already does, so the game is the first part of each host',
        );
      }
    });
  }
  file.parts.forEach((part, index) => {
    const at = ['parts', index] as const;
    if (isVideoPart(part) && part.video?.autoSubtitles && !part.video.subtitles?.length) {
      add(
        [...at, 'video', 'autoSubtitles'],
        'is only for a part whose subtitles lists the languages kept: automatic captions are kept in those languages',
      );
    }
    if (isVideoPart(part) && part.video)
      problems.push(...videoAddressProblems(part.video, at, hosts));
    if (!isVideoPart(part)) {
      problems.push(
        ...sameAsProblems(
          part.pictures?.sameAs,
          [...at, 'pictures', 'sameAs'],
          [...hosts, ...(part.pictures?.hosts ?? [])],
        ),
      );
    }
    problems.push(...readingProblems(part.reading, [...at, 'reading']));
    if (part.start !== undefined) {
      const pieces = piecesOf(part.start);
      add([...at, 'start'], pieces.problem ?? addressProblem(part.start, hosts));
      const listed = isPictureMapPart(part);
      if (pieces.pieces.length > 0 && !readByRules(part)) {
        add([...at, 'start'], 'may hold {game}, {guide} and {map} only in a part read by rules');
      } else if (listed && (pieces.pieces.includes('guide') || pieces.pieces.includes('map'))) {
        add(
          [...at, 'start'],
          'may hold {system} and {game} in a map part of pictures listed on a page, not {guide} or {map}',
        );
      } else if (!listed && part.type === 'map' && pieces.pieces.includes('system')) {
        add(
          [...at, 'start'],
          'may hold {system} only in a wiki or guide part or a map part of pictures listed on a page',
        );
      } else if (part.type === 'map' && pieces.pieces.includes('guide')) {
        add([...at, 'start'], 'may hold {game} and {map} in a map part, not {guide}');
      } else if (part.type !== 'map' && pieces.pieces.includes('map')) {
        add([...at, 'start'], 'may hold {game} and {guide} in a wiki or guide part, not {map}');
      }
      const hash = part.start.indexOf('#');
      const fragment = hash < 0 ? '' : part.start.slice(hash);
      if (/[{}]/u.test(fragment)) {
        add(
          [...at, 'start'],
          !listed
            ? 'may hold a piece after # only in a map part of pictures listed on a page'
            : fragment !== '#{game}'
              ? 'may hold after # only #{game}, the anchor of the game on the list page'
              : null,
        );
      }
    }
    if (part.type !== 'map') {
      problems.push(...layoutProblems(part.layout, [...at, 'layout']));
      problems.push(...lookProblems('look' in part ? part.look : undefined, [...at, 'look']));
      problems.push(...menuProblems('menu' in part ? part.menu : undefined, [...at, 'menu']));
    } else {
      if (!readByRules(part) && part.layout !== undefined) {
        add([...at, 'layout'], 'is only for a wiki or guide part');
      }
      if ('look' in part && part.look !== undefined) {
        add([...at, 'look'], 'is only for a wiki or guide part');
      }
      if ('menu' in part && part.menu !== undefined) {
        add([...at, 'menu'], 'is only for a wiki or guide part');
      }
      if ('pagesInOrder' in part && part.pagesInOrder !== undefined) {
        add([...at, 'pagesInOrder'], 'is only for a wiki or guide part');
      }
    }
    const pieces = startPieces(part);
    const onlyStartPieces = (path: Path, text: string) => {
      for (const piece of piecesOf(text.replaceAll(MAP_LINK_ID_MARK, 'id'), true).pieces) {
        if (!pieces.includes(piece)) {
          add(path, `holds {${piece}}, which the part's start does not hold`);
        }
      }
    };
    if ('mapLinks' in part && part.mapLinks !== undefined) {
      if (part.type === 'map') add([...at, 'mapLinks'], 'is only for a wiki or guide part');
      problems.push(...mapLinkProblems(part.mapLinks, [...at, 'mapLinks'], onlyStartPieces));
    }
    if ('menu' in part && part.menu?.sections !== undefined) {
      part.menu.sections.forEach((section, n) => {
        if (section.page !== undefined) {
          onlyStartPieces([...at, 'menu', 'sections', n, 'page'], section.page);
        }
        (section.pages ?? []).forEach((pattern, m) => {
          onlyStartPieces([...at, 'menu', 'sections', n, 'pages', m], pattern);
        });
        (section.groups ?? []).forEach((group, g) => {
          group.pages.forEach((pattern, m) => {
            onlyStartPieces([...at, 'menu', 'sections', n, 'groups', g, 'pages', m], pattern);
          });
        });
      });
    }
    if ('offline' in part && part.offline !== undefined) {
      problems.push(...offlineProblems(part, at, hosts, pieces));
    }
    if (!readByRules(part)) return;
    if (part.game !== undefined && !pieces.includes('game') && !hostGame) {
      add([...at, 'game'], 'is only for a part whose start or host holds {game}');
    }
    const pictures = part.pictures;
    if (pictures?.full === 'attribute' && pictures.fullAttribute === undefined) {
      add([...at, 'pictures', 'fullAttribute'], 'is needed with "full": "attribute"');
    }
    if (pictures?.full !== 'attribute' && pictures?.fullAttribute !== undefined) {
      add([...at, 'pictures', 'fullAttribute'], 'is only for "full": "attribute"');
    }
    if (isPictureMapPart(part)) {
      problems.push(...pictureMapProblems(part, at));
      return;
    }
    if (isModelMapPart(part)) {
      problems.push(...modelMapProblems(part, at, hosts));
      return;
    }
    if (part.type === 'map') {
      problems.push(...mapPartProblems(part, at, hosts));
      return;
    }
    const { contents, pages, article } = part;
    pages.include.forEach((pattern, n) => {
      onlyStartPieces([...at, 'pages', 'include', n], pattern);
    });
    (pages.exclude ?? []).forEach((pattern, n) => {
      onlyStartPieces([...at, 'pages', 'exclude', n], pattern);
    });
    (pages.onlyFrom ?? []).forEach((rule, n) => {
      onlyStartPieces([...at, 'pages', 'onlyFrom', n, 'pages'], rule.pages);
      rule.from.forEach((pattern, m) => {
        onlyStartPieces([...at, 'pages', 'onlyFrom', n, 'from', m], pattern);
        if (pattern === rule.pages) {
          add(
            [...at, 'pages', 'onlyFrom', n, 'from', m],
            'is the same as pages: name the pages such a page is followed from, such as a list of the best',
          );
        }
      });
    });
    (article.toolLinks ?? []).forEach((link, n) => {
      onlyStartPieces([...at, 'article', 'toolLinks', n, 'address'], link.address);
    });
    if (typeof contents.address === 'string') {
      const found = piecesOf(contents.address);
      add([...at, 'contents', 'address'], found.problem ?? addressProblem(contents.address, hosts));
      onlyStartPieces([...at, 'contents', 'address'], contents.address);
    } else if (contents.address !== undefined) {
      if (contents.from !== 'sitemap') {
        add([...at, 'contents', 'address'], 'may be a list only with "from": "sitemap"');
      }
      contents.address.forEach((one, n) => {
        const found = piecesOf(one);
        add([...at, 'contents', 'address', n], found.problem ?? addressProblem(one, hosts));
        onlyStartPieces([...at, 'contents', 'address', n], one);
      });
    }
    if (contents.from !== 'menu' && contents.groups !== undefined) {
      add([...at, 'contents', 'groups'], 'is only for "from": "menu"');
    }
    if (part.type !== 'guide' && article.chapters !== undefined) {
      add([...at, 'article', 'chapters'], 'is only for a guide part');
    }
    if (contents.from === 'menu' && contents.links === undefined) {
      add([...at, 'contents', 'links'], 'is needed with "from": "menu"');
    }
    if (contents.from !== 'menu' && contents.links !== undefined) {
      add([...at, 'contents', 'links'], 'is only for "from": "menu"');
    }
    if (contents.from !== 'links' && contents.also !== undefined) {
      add([...at, 'contents', 'also'], 'is only for "from": "links"');
    }
    if (contents.from !== 'links' && contents.scripts !== undefined) {
      add([...at, 'contents', 'scripts'], 'is only for "from": "links"');
    }
    if (part.type === 'guide') {
      if (part.order.from === 'next' && part.order.next === undefined) {
        add([...at, 'order', 'next'], 'is needed with "from": "next"');
      }
      if (part.order.from !== 'next' && part.order.next !== undefined) {
        add([...at, 'order', 'next'], 'is only for "from": "next"');
      }
    }
  });
  return problems;
}

/** The problems of a file whose format and version are not this app's, or null. */
export function siteRulesFormatProblem(value: Record<string, unknown>): SiteRulesProblem | null {
  if (value.format !== SITE_RULES_FORMAT) {
    return {
      field: 'format',
      message: `must be "${SITE_RULES_FORMAT}": without it this is not an Atlas site rules file`,
    };
  }
  if (value.version !== SITE_RULES_VERSION) {
    return {
      field: 'version',
      message:
        typeof value.version === 'number'
          ? `is ${value.version}, and this app reads version ${SITE_RULES_VERSION} of the format only`
          : `must be the number ${SITE_RULES_VERSION}`,
    };
  }
  const minor = value.minor;
  if (typeof minor === 'number' && Number.isInteger(minor) && minor > SITE_RULES_MINOR) {
    return {
      field: 'minor',
      message: `is ${minor}: this file uses version ${SITE_RULES_VERSION}.${minor} of the format, and this app reads up to ${SITE_RULES_VERSION}.${SITE_RULES_MINOR}. A newer version of the app reads it`,
    };
  }
  return null;
}

/** Read the legacy seconds field as milliseconds, retaining it so editors can flag it. */
function checkedPace(rules: SiteRules): SiteRules {
  const readings = isReaderDefaults(rules)
    ? [rules.readerDefaults.reading]
    : isSiteFile(rules)
      ? rules.parts.map((part) => part.reading)
      : [];
  for (const reading of readings) {
    if (reading && reading.pauseMs === undefined && reading.pause !== undefined) {
      reading.pauseMs = Math.round(reading.pause * 1000);
    }
  }
  return rules;
}

/**
 * Checks a value as a site rules file, strictly: its shape (either a site
 * file or a reader's defaults), every field's form, the licence block's
 * form, and what only the whole file shows (addresses on the site's hosts,
 * the fields one form of a part needs). The checked file, or every problem
 * found (at most {@link MAX_SITE_RULES_PROBLEMS}), each naming its field in
 * plain words. Never throws.
 */
export function checkSiteRules(value: unknown): SiteRulesCheck {
  const fail = (problems: SiteRulesProblem[]): SiteRulesCheck => ({
    ok: false,
    problems: problems.slice(0, MAX_SITE_RULES_PROBLEMS),
  });
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail([{ field: '', message: 'must be one JSON object, written between { and }' }]);
  }
  const record = value as Record<string, unknown>;
  const wrongFormat = siteRulesFormatProblem(record);
  if (wrongFormat) return fail([wrongFormat]);

  if (Object.hasOwn(record, 'refusal')) {
    const full = checkAgainst(refusalFileSchema, value, []);
    return full.value ? { ok: true, rules: full.value } : fail(full.problems);
  }

  if (Object.hasOwn(record, 'readerDefaults')) {
    const shape = checkAgainst(looseReaderDefaults, value, []);
    const problems = [
      ...shape.problems,
      ...licenceProblems(
        (record.readerDefaults as { licence?: unknown } | null)?.licence,
        ['readerDefaults', 'licence'],
        false,
      ),
    ];
    if (problems.length > 0) return fail(problems);
    const full = checkAgainst(readerDefaultsFileSchema, value, []);
    if (!full.value) return fail(full.problems);
    const whole = [
      ...wildcardMinorProblems(full.value.minor, [
        [['readerDefaults', 'pictures', 'hosts'], full.value.readerDefaults.pictures?.hosts],
      ]),
      ...minorTwoProblems(
        full.value.minor,
        [[['readerDefaults'], full.value.readerDefaults]],
        full.value.find,
      ),
      ...minorThreeProblems(full.value.minor, [[['readerDefaults'], full.value.readerDefaults]]),
      ...sameAsProblems(
        full.value.readerDefaults.pictures?.sameAs,
        ['readerDefaults', 'pictures', 'sameAs'],
        full.value.readerDefaults.pictures?.hosts ?? [],
      ),
      ...layoutProblems(full.value.readerDefaults.layout, ['readerDefaults', 'layout']),
      ...lookProblems(full.value.readerDefaults.look, ['readerDefaults', 'look']),
      ...menuProblems(full.value.readerDefaults.menu, ['readerDefaults', 'menu']),
      ...findProblems(full.value.find, full.value),
    ];
    return whole.length > 0 ? fail(whole) : { ok: true, rules: checkedPace(full.value) };
  }

  const shape = checkAgainst(looseSiteFile, value, []);
  const problems: SiteRulesProblem[] = [...shape.problems];
  const site = record.site as { licence?: unknown } | null | undefined;
  if (typeof site === 'object' && site !== null) {
    problems.push(...licenceProblems(site.licence, ['site', 'licence'], false));
  }
  if (Array.isArray(record.parts)) {
    (record.parts as unknown[]).slice(0, MAX_SITE_PARTS).forEach((part, index) => {
      const form = partFormOf(part);
      const type = (part as { type?: unknown } | null)?.type;
      if (form !== 'builtIn' && form !== 'video' && !partType.safeParse(type).success) {
        // A part read by rules whose type is none of the three: its fields depend on it.
        problems.push(...checkAgainst(partType, type, ['parts', index, 'type']).problems);
        return;
      }
      problems.push(
        ...checkAgainst(looseParts[form] as z.ZodType, part, ['parts', index], true).problems,
      );
      const licence = (part as { licence?: unknown } | null)?.licence;
      problems.push(
        ...licenceProblems(
          licence,
          ['parts', index, 'licence'],
          form !== 'builtIn' && form !== 'video',
        ),
      );
      if (form === 'video' && licenceFormOf(licence) === 'ask') {
        problems.push({
          field: fieldPath(['parts', index, 'licence']),
          message:
            'must not ask: a video states no licence the app can read, so a video part gives known, permission or blank, or no licence block',
        });
      }
    });
  }
  if (problems.length > 0) return fail(problems);
  const full = checkAgainst(siteFileSchema, value, []);
  if (!full.value) return fail(full.problems);
  const whole = [
    ...wildcardMinorProblems(
      full.value.minor,
      full.value.parts.flatMap((part, n): [Path, readonly string[] | undefined][] => [
        [['parts', n, 'pictures', 'hosts'], part.pictures?.hosts],
        [['parts', n, 'offline', 'hosts'], 'offline' in part ? part.offline?.hosts : undefined],
      ]),
    ),
    ...minorTwoProblems(
      full.value.minor,
      full.value.parts.map((part, n): [Path, Record<string, unknown>] => [
        ['parts', n],
        part as Record<string, unknown>,
      ]),
      full.value.find,
    ),
    ...minorThreeProblems(
      full.value.minor,
      full.value.parts.map((part, n): [Path, Record<string, unknown>] => [
        ['parts', n],
        part as Record<string, unknown>,
      ]),
    ),
    ...siteFileProblems(full.value),
    ...findProblems(full.value.find, full.value),
  ];
  return whole.length > 0 ? fail(whole) : { ok: true, rules: checkedPace(full.value) };
}

/**
 * The problems of a file an importer comes with (a shipped file) besides
 * those of {@link checkSiteRules}: a shipped file carries no permission
 * (`reading.permission`), which only a file of the person's records. The
 * app checks every shipped file so, and reads by none that has a problem.
 */
export function shippedFileProblems(rules: SiteRules): SiteRulesProblem[] {
  if (!isSiteFile(rules)) return [];
  return rules.parts.flatMap((part, index) =>
    part.reading?.permission
      ? [
          {
            field: `parts[${index}].reading.permission`,
            message:
              'is in a shipped file, and no shipped file carries a permission: only a file of your own records one',
          },
        ]
      : [],
  );
}

/** Checks a shipped file: {@link checkSiteRules}, then {@link shippedFileProblems}. */
export function checkShippedSiteRules(value: unknown): SiteRulesCheck {
  const checked = checkSiteRules(value);
  if (!checked.ok) return checked;
  const problems = shippedFileProblems(checked.rules);
  return problems.length > 0 ? { ok: false, problems } : checked;
}

/** A position in a text as "line L, column C", for a JSON syntax problem. */
function lineAndColumn(text: string, index: number): string {
  const before = text.slice(0, index).split('\n');
  return `line ${before.length}, column ${before.at(-1)!.length + 1}`;
}

/**
 * Reads the text of a site rules file and checks it ({@link checkSiteRules}):
 * at most {@link MAX_SITE_RULES_BYTES} as UTF-8, plain JSON (a byte order
 * mark at its start is allowed). A text that is not JSON gets one problem
 * that says where it stops being JSON, when the parser says.
 */
export function parseSiteRules(text: string): SiteRulesCheck {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > MAX_SITE_RULES_BYTES) {
    return {
      ok: false,
      problems: [
        {
          field: '',
          message: `is ${Math.ceil(bytes / 1024)} KB, and a site rules file may be at most ${MAX_SITE_RULES_BYTES / 1024} KB`,
        },
      ],
    };
  }
  const body = text.replace(/^\uFEFF/u, '');
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch (error) {
    const at = /position (\d+)/u.exec(error instanceof Error ? error.message : '')?.[1];
    return {
      ok: false,
      problems: [
        {
          field: '',
          message: `is not plain JSON${at ? ` (it stops being JSON at ${lineAndColumn(body, Number(at))})` : ''}: no comments, no commas after the last entry, and every name in double quotation marks`,
        },
      ],
    };
  }
  return checkSiteRules(value);
}

// ---------------------------------------------------------------------------
// What a checked file names

/**
 * The key a file is known by: `site:<id>` for a site file, `reader:<name>`
 * for a reader's defaults. A file of the person's with the key of one that
 * comes with an importer takes that file's place.
 */
export const siteRulesKey = (rules: SiteRules): string =>
  isReaderDefaults(rules)
    ? `reader:${rules.readerDefaults.reader}`
    : isRefusal(rules)
      ? `refused:${rules.refusal.id}`
      : `site:${rules.site.id}`;

/**
 * The name a file is kept under: `<site id>.atlas-site.json`,
 * `<reader>.reader.atlas-site.json` or `<id>.refused.atlas-site.json`.
 */
export const siteRulesFileName = (rules: SiteRules): string =>
  isReaderDefaults(rules)
    ? `${rules.readerDefaults.reader}${READER_DEFAULTS_SUFFIX}`
    : isRefusal(rules)
      ? `${rules.refusal.id}${REFUSAL_SUFFIX}`
      : `${rules.site.id}${SITE_RULES_SUFFIX}`;

/** Whether `name` is the name of a site rules file as the app keeps one. */
export const isSiteRulesFileName = (name: string): boolean =>
  /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9](?:\.reader|\.refused)?\.atlas-site\.json$/u.test(name);

/** The licence block that counts for a part: its own, else the site's. */
export const partLicence = (file: SiteFile, part: SitePart): SiteRulesLicence | undefined =>
  part.licence ?? file.site.licence;

/**
 * Every host a file names, each once, in the order it names them: the
 * site's hosts, then the hosts of pictures, and for a reader's defaults
 * the host of an address of its `find` whose host is not made from the
 * name. The person sees these before a file of theirs is switched on.
 */
export function siteRulesHosts(rules: SiteRules): string[] {
  // A reader's defaults name a host of their own only in an address of `find` whose host is fixed.
  const findHosts = (find: SiteFind | undefined) =>
    (find?.ways ?? []).flatMap((way) => {
      const host = hostOfAddress(way.address.replace(FIND_NAME_MARK, 'name'));
      return host && !way.address.startsWith(`https://${FIND_NAME_MARK}`) ? [host] : [];
    });
  const hosts = isReaderDefaults(rules)
    ? [...(rules.readerDefaults.pictures?.hosts ?? []), ...findHosts(rules.find)]
    : isRefusal(rules)
      ? rules.refusal.domains
      : [...rules.site.hosts, ...rules.parts.flatMap((part) => part.pictures?.hosts ?? [])];
  return [...new Set(hosts)];
}

/**
 * The licence answer a file's licence block gives, as an importer hands it
 * to the app (`SiteInfo.rulesLicence`): a known licence with its deed,
 * words filled in, or none recorded. Null for `ask` (the page's licence,
 * else the person's answer for the site, else read with the licence not
 * stated and the site marked "licence to check") and `{ "ask": false }`
 * (the page's licence only), which answer nothing for the site.
 */
export function rulesLicenceOfBlock(block: SiteRulesLicence | undefined): RulesLicence | null {
  if (!block) return null;
  if ('known' in block) {
    const known = CONFIRMABLE_LICENCES.find((licence) => licence.name === block.known);
    return known ? rulesLicenceOf({ basis: 'confirmed', name: known.name, url: known.url }) : null;
  }
  if ('permission' in block) {
    return rulesLicenceOf({
      basis: 'permission',
      name: block.permission,
      ...(block.address ? { url: block.address } : {}),
      ...(block.from ? { givenBy: block.from } : {}),
      ...(block.on ? { givenOn: block.on } : {}),
      ...(block.note ? { note: block.note } : {}),
    });
  }
  if ('blank' in block) return rulesLicenceOf({ basis: 'none' });
  return null;
}

// ---------------------------------------------------------------------------
// What a file of the person's widens in its reading section

/** Entries of a list in words: "/a", "/a or /b", "/a, /b or /c", the rest counted after a few. */
function beginningsInWords(entries: readonly string[]): string {
  const shown = entries.slice(0, 5);
  const more = entries.length - shown.length;
  const words = more > 0 ? [...shown, `${more} more`] : shown;
  return words.length < 2
    ? (words[0] ?? '')
    : `${words.slice(0, -1).join(', ')} or ${words.at(-1)!}`;
}

/**
 * The widening of a list of addresses kept off (`reading.keepOff`) against
 * the list of a shipped file: the entries of `shipped` that `kept` no
 * longer covers (it covers an entry when one of its own begins it), so
 * that this app would open such addresses on its own. Null when it keeps
 * every one. `what` says for which sites, such as "wiki.example.org".
 */
export function keptOffWidening(
  field: string,
  kept: readonly string[] | undefined,
  shipped: readonly string[] | undefined,
  file: string,
  what: string,
): SiteRulesWidening | null {
  const lost = (shipped ?? []).filter((entry) => !addressBegins(kept ?? [], entry));
  if (lost.length === 0) return null;
  return {
    field,
    message: `lets this app open addresses that begin with ${beginningsInWords(lost)} on its own for ${what}, which the shipped file “${file}” keeps it off`,
  };
}

/**
 * The widening a recorded permission (`reading.permission`) makes: who
 * gave it, when, and which addresses it lets this app read by itself
 * where the site's `robots.txt` does not allow them.
 */
export function permissionWidening(field: string, permission: SitePermission): SiteRulesWidening {
  return {
    field,
    message: `records a permission from ${permission.from}, given on ${permission.on}, for this app to read addresses that begin with ${beginningsInWords(permission.allows)} by itself, even where the site’s robots.txt does not allow them`,
  };
}

/** The list a part keeps the app off: its own, else its reader's defaults' among `files`. */
function keptOffOf(part: SitePart, files: readonly SiteRules[]): readonly string[] | undefined {
  if (part.reading?.keepOff !== undefined) return part.reading.keepOff;
  if (readByRules(part)) return undefined;
  return files.find(
    (rules): rules is ReaderDefaultsFile =>
      isReaderDefaults(rules) && rules.readerDefaults.reader === part.reader,
  )?.readerDefaults.reading.keepOff;
}

/** The defaults of a part's reader among `files`, as {@link limitsOf} reads them; none for `rules`. */
function defaultsOf(part: SitePart, files: readonly SiteRules[]): LimitSections | undefined {
  if (readByRules(part) || isVideoPart(part)) return undefined;
  return files.find(
    (rules): rules is ReaderDefaultsFile =>
      isReaderDefaults(rules) && rules.readerDefaults.reader === part.reader,
  )?.readerDefaults;
}

/** The pace a part sets, with the reader's defaults underneath it. */
function paceOf(part: SitePart, files: readonly SiteRules[]) {
  const defaults = files.find(
    (rules): rules is ReaderDefaultsFile =>
      isReaderDefaults(rules) && rules.readerDefaults.reader === part.reader,
  )?.readerDefaults.reading;
  return {
    pauseMs: part.reading?.pauseMs ?? defaults?.pauseMs ?? 1000,
    concurrency: part.reading?.concurrency ?? defaults?.concurrency ?? 1,
  };
}

/** The limits besides the pace of pages that a part, or a reader's defaults, set: see {@link limitsOf}. */
interface FileLimits {
  picturePauseMs: number | null;
  pictureConcurrency: number;
  stopAfterNoData: number;
  windowPauseMs: number;
  linksAway: number;
  pagesPerSession: number;
  linksPerPage: number;
}

/** The sections of a part or of a reader's defaults that {@link limitsOf} reads. */
interface LimitSections {
  reading?: { stopAfterNoData?: number; windowPauseMs?: number } | undefined;
  pictures?: { pauseMs?: number; concurrency?: number } | undefined;
  pages?: { limits?: PageLimits | undefined } | undefined;
  contents?: { follow?: ContentsFollow | undefined } | undefined;
}

/** How many steps of links `follow` lets a session take at most. */
export const followSteps = (follow: ContentsFollow | undefined): number =>
  follow === false ? 0 : follow === 'linked' ? 1 : Infinity;

/**
 * The limits a part sets, each from the part, else from `defaults` (its
 * reader's defaults), else as this app reads without them: the person's
 * pause for pictures (null), one picture at a time, a session stopped
 * after {@link DEFAULT_STOP_AFTER_NO_DATA} pages without data, the kept
 * window's {@link DEFAULT_WINDOW_PAUSE_MS}, links followed as far as the
 * person chooses, no cap on pages, and {@link MAX_LINKS_PER_PAGE} links.
 */
export function limitsOf(part: LimitSections, defaults?: LimitSections): FileLimits {
  const limits = part.pages?.limits ?? defaults?.pages?.limits;
  // `false` counts: only a follow left out comes from the defaults.
  const follow = part.contents?.follow ?? defaults?.contents?.follow;
  return {
    picturePauseMs: part.pictures?.pauseMs ?? defaults?.pictures?.pauseMs ?? null,
    pictureConcurrency: part.pictures?.concurrency ?? defaults?.pictures?.concurrency ?? 1,
    stopAfterNoData:
      part.reading?.stopAfterNoData ??
      defaults?.reading?.stopAfterNoData ??
      DEFAULT_STOP_AFTER_NO_DATA,
    windowPauseMs:
      part.reading?.windowPauseMs ?? defaults?.reading?.windowPauseMs ?? DEFAULT_WINDOW_PAUSE_MS,
    linksAway: Math.min(followSteps(follow), limits?.linksAway ?? Infinity),
    pagesPerSession: limits?.pagesPerSession ?? Infinity,
    linksPerPage: limits?.linksPerPage ?? MAX_LINKS_PER_PAGE,
  };
}

const howMany = (n: number, unit: string) =>
  Number.isFinite(n) ? `${n.toLocaleString('en')} ${unit}` : `no limit of ${unit}`;

/**
 * What a part's limits widen against a shipped file's (see
 * {@link limitsOf}): a shorter pause or more pictures at once, more pages
 * without data before a session stops, a shorter pause of the kept
 * window, links followed further, more pages in a session or more links
 * of a page.
 */
export function limitWidenings(
  at: string,
  own: FileLimits,
  base: FileLimits,
  file: string,
  what: string,
): SiteRulesWidening[] {
  const out: SiteRulesWidening[] = [];
  const said = (field: string, message: string) => {
    out.push({ field: `${at}.${field}`, message: `${message} of ${what}` });
  };
  const shipped = `the shipped file “${file}”`;
  if (base.picturePauseMs !== null && (own.picturePauseMs ?? -1) < base.picturePauseMs) {
    said(
      'pictures.pauseMs',
      own.picturePauseMs === null
        ? `leaves the pause after each picture to your download settings, where ${shipped} asks for ${base.picturePauseMs} milliseconds, for the pictures`
        : `waits ${own.picturePauseMs} milliseconds after each picture, where ${shipped} asks for ${base.picturePauseMs} milliseconds, for the pictures`,
    );
  }
  if (own.pictureConcurrency > base.pictureConcurrency) {
    said(
      'pictures.concurrency',
      `downloads ${own.pictureConcurrency} pictures at once, where ${shipped} allows ${base.pictureConcurrency}, for the pictures`,
    );
  }
  if (own.stopAfterNoData > base.stopAfterNoData) {
    said(
      'reading.stopAfterNoData',
      `reads on after ${own.stopAfterNoData} pages in a row without their data, where ${shipped} stops after ${base.stopAfterNoData}, for the pages`,
    );
  }
  if (own.windowPauseMs < base.windowPauseMs) {
    said(
      'reading.windowPauseMs',
      `waits ${own.windowPauseMs} milliseconds before the kept window moves on, where ${shipped} asks for ${base.windowPauseMs} milliseconds, for the pages`,
    );
  }
  if (own.linksAway > base.linksAway) {
    said(
      'pages.limits.linksAway',
      `follows links ${Number.isFinite(own.linksAway) ? `${own.linksAway} steps` : 'as far as they lead'}, where ${shipped} follows ${howMany(base.linksAway, 'steps')}, for the pages`,
    );
  }
  if (own.pagesPerSession > base.pagesPerSession) {
    said(
      'pages.limits.pagesPerSession',
      `reads ${howMany(own.pagesPerSession, 'pages')} in a session, where ${shipped} allows ${base.pagesPerSession.toLocaleString('en')}, for the pages`,
    );
  }
  if (own.linksPerPage > base.linksPerPage) {
    said(
      'pages.limits.linksPerPage',
      `takes ${own.linksPerPage.toLocaleString('en')} links of a page, where ${shipped} takes ${base.linksPerPage.toLocaleString('en')}, for the pages`,
    );
  }
  return out;
}

function paceWidenings(
  field: string,
  pace: { pauseMs: number; concurrency: number },
  base: { pauseMs: number; concurrency: number },
  file: string,
  what: string,
): SiteRulesWidening[] {
  const out: SiteRulesWidening[] = [];
  if (pace.pauseMs < base.pauseMs) {
    out.push({
      field: `${field}.pauseMs`,
      message: `waits ${pace.pauseMs} milliseconds between pages of ${what}, where ${file} asks for ${base.pauseMs} milliseconds`,
    });
  }
  if (pace.concurrency > base.concurrency) {
    out.push({
      field: `${field}.concurrency`,
      message: `reads ${pace.concurrency} pages at once of ${what}, where ${file} allows ${base.concurrency}`,
    });
  }
  return out;
}

/**
 * What a file of the person's widens in its `reading` sections against the
 * files an importer comes with (`shipped`), whatever its readers: every
 * permission it records (with who gave it, when, and the addresses), and
 * each address a shipped file keeps this app off that it no longer does.
 * A reader's defaults are compared with the shipped defaults of the same
 * reader; a part of a site file with the part of the same reader of a
 * shipped site file of the same id or of one of its hosts, else (for a
 * built-in reader) with that reader's shipped defaults. A part that names
 * no list of its own keeps its reader's. Each part's pace is compared too:
 * a shorter pause or more pages at once, where a part that sets no pause
 * reads at its reader's pace (see `paceOf`). The app shows these with what
 * the importer says (`ImporterSites.widens`); an importer may say more,
 * such as for a part read by `rules` on a host one of its readers reads.
 */
export function readingWidenings(
  rules: SiteRules,
  shipped: readonly { name: string; rules: SiteRules }[],
): SiteRulesWidening[] {
  const files = shipped.map((file) => file.rules);
  const defaultsFile = (reader: string) =>
    shipped.find(
      (file) => isReaderDefaults(file.rules) && file.rules.readerDefaults.reader === reader,
    );
  if (isReaderDefaults(rules)) {
    const reader = rules.readerDefaults.reader;
    const base = defaultsFile(reader);
    if (!base || !isReaderDefaults(base.rules)) return [];
    const kept = rules.readerDefaults.reading.keepOff;
    const found = keptOffWidening(
      kept === undefined ? 'readerDefaults.reading' : 'readerDefaults.reading.keepOff',
      kept,
      base.rules.readerDefaults.reading.keepOff,
      base.name,
      `every site the reader “${reader}” reads`,
    );
    const current = rules.readerDefaults.reading;
    const prior = base.rules.readerDefaults.reading;
    return [
      ...(found ? [found] : []),
      ...paceWidenings(
        'readerDefaults.reading',
        { pauseMs: current.pauseMs ?? 1000, concurrency: current.concurrency ?? 1 },
        { pauseMs: prior.pauseMs ?? 1000, concurrency: prior.concurrency ?? 1 },
        base.name,
        `every site the reader “${reader}” reads`,
      ),
      ...limitWidenings(
        'readerDefaults',
        limitsOf(rules.readerDefaults),
        limitsOf(base.rules.readerDefaults),
        base.name,
        `every site the reader “${reader}” reads`,
      ),
    ];
  }
  if (!isSiteFile(rules)) return [];
  const sameSite = shipped.filter(
    (file) =>
      isSiteFile(file.rules) &&
      (file.rules.site.id === rules.site.id ||
        file.rules.site.hosts.some((host) => rules.site.hosts.includes(host))),
  );
  const out: SiteRulesWidening[] = [];
  rules.parts.forEach((part, index) => {
    const at = `parts[${index}]`;
    const permission = part.reading?.permission;
    if (permission) out.push(permissionWidening(`${at}.reading.permission`, permission));
    const field =
      part.reading?.keepOff !== undefined
        ? `${at}.reading.keepOff`
        : part.reading
          ? `${at}.reading`
          : at;
    const kept = keptOffOf(part, files);
    const what = rules.site.hosts.join(', ');
    let compared = false;
    for (const file of sameSite) {
      if (!isSiteFile(file.rules)) continue;
      const like =
        file.rules.parts.find((p) => p.reader === part.reader && p.type === part.type) ??
        file.rules.parts.find((p) => p.reader === part.reader);
      if (!like) continue;
      compared = true;
      const found = keptOffWidening(field, kept, keptOffOf(like, files), file.name, what);
      if (found) out.push(found);
      out.push(
        ...paceWidenings(
          `${at}.reading`,
          paceOf(part, files),
          paceOf(like, files),
          file.name,
          what,
        ),
        ...limitWidenings(
          at,
          limitsOf(part, defaultsOf(part, files)),
          limitsOf(like, defaultsOf(like, files)),
          file.name,
          what,
        ),
      );
    }
    if (compared || readByRules(part)) return;
    const base = defaultsFile(part.reader);
    if (!base || !isReaderDefaults(base.rules)) return;
    const found = keptOffWidening(
      field,
      kept,
      base.rules.readerDefaults.reading.keepOff,
      base.name,
      what,
    );
    if (found) out.push(found);
    const prior = base.rules.readerDefaults.reading;
    out.push(
      ...paceWidenings(
        `${at}.reading`,
        paceOf(part, files),
        { pauseMs: prior.pauseMs ?? 1000, concurrency: prior.concurrency ?? 1 },
        base.name,
        what,
      ),
      ...limitWidenings(
        at,
        limitsOf(part, defaultsOf(part, files)),
        limitsOf(base.rules.readerDefaults),
        base.name,
        what,
      ),
    );
  });
  return out;
}
