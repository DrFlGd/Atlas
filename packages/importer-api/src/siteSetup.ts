/**
 * "Set up this site": a site rules file for a site no file covers, made
 * from a few questions instead of written by hand. The person adds an
 * address that no file describes; the app offers to set the site up,
 * shows the page in its window on the person's computer, and asks:
 *
 * 1. what the site is (a wiki or a guide; a map needs a file written by
 *    hand), and whether one of the importer's own readers reads it;
 * 2. the game's name and the site's name;
 * 3. how its pages are read (by itself, in a window, as the person browses);
 * 4. where the main text and the title are in a page;
 * 5. which pages are read, and from which list;
 * 6. what is left out;
 * 7. the pause between pages and how many pages are read at once;
 * 8. where the pictures come from;
 * 9. the licence;
 *
 * and shows the file, checked, before it is kept as a file of the person's.
 *
 * What the app knows of the page comes from the importer
 * (`ImporterSites.suggest` of the contract): this module only holds the
 * shapes, checks what the importer answers ({@link checkSuggestions}), the
 * first answers it gives ({@link setupAnswersFrom}), and turns the answers
 * into a file ({@link setupRules}). It names no site and reads no page.
 * Nothing here fetches anything.
 *
 * The page itself is read by {@link siteLookReader}, in the app's window:
 * a copy of the page as it stands, and, when the person is asked to press
 * on the part of the page that holds the text, the selectors of what they
 * pressed. The reader changes nothing in the page but the mark it shows
 * while the person chooses, presses nothing and asks for nothing.
 */

import { z } from 'zod';
import { READING_WAYS, isReadingWay, type ReadingWay } from './fetching';
import {
  KNOWN_LICENCE_NAMES,
  RULES_READER,
  SITE_ID_PATTERN,
  SITE_RULES_FORMAT,
  SITE_RULES_VERSION,
  hostProblem,
} from './siteRules';
import { patternProblem, selectorProblem } from './sitePatterns';

// ---------------------------------------------------------------------------
// What the importer is given and answers

/** A page as the app's window showed it, for the importer to suggest answers from. */
export interface SetupPage {
  /** The address the window showed, without its fragment. */
  url: string;
  /** A copy of the page as the window showed it: no scripts, styles or frames. */
  html: string;
  /**
   * When the person pressed on the part of the page that holds the text:
   * a selector of what they pressed, then of each element around it, the
   * innermost first, each matching that element in the page.
   */
  picked?: readonly string[];
}

/** A part of the page that may hold the text: its selector, how many words it holds, its first words. */
export interface SuggestedPart {
  selector: string;
  words: number;
  /** The first words of its text, for the person to know it. */
  sample: string;
  /** It is what the person pressed, or an element around it. */
  picked?: boolean;
}

/** A list of links that may list the site's pages: its links' selector, how many, their first words. */
export interface SuggestedMenu {
  selector: string;
  links: number;
  /** The words of its first links. */
  sample: string[];
}

/** Something inside the text that is not text: a selector, and what it is in a few words. */
export interface SuggestedLeaveOut {
  selector: string;
  says: string;
}

/** A host other than the page's that its pictures come from, and how many of the page's pictures do. */
export interface SuggestedHost {
  host: string;
  pictures: number;
}

/** What an importer suggests for a page, for the questions of "Set up this site". */
export interface SiteSuggestions {
  /**
   * One of the importer's own readers reads pages like this one: its name,
   * and what it reads, in a few words ("a wiki that runs MediaWiki").
   * Null when only the general reader (`rules`) can.
   */
  reader: { name: string; says: string } | null;
  /** What the page looks like it is part of; null when the importer cannot tell. */
  type: 'wiki' | 'guide' | null;
  /** The site's name, as the page gives it. */
  siteName: string | null;
  /** The game's name, when the page gives one. */
  game: string | null;
  /** The page's title element and its text. */
  title: { selector: string; text: string } | null;
  /** What the page's `<title>` ends with that is the site's, such as ` - Example Wiki`. */
  titleEnd: string | null;
  /** Parts that may hold the text, the likeliest first; the person's pick first when they pressed. */
  content: SuggestedPart[];
  /** Lists of links that may list the site's pages, the likeliest first. */
  menus: SuggestedMenu[];
  /** The address of the sitemap the page names, if any. */
  sitemap: string | null;
  /** The link to the next page, for a guide read in order. */
  next: string | null;
  /** What inside the likeliest text is not text. */
  leaveOut: SuggestedLeaveOut[];
  /** Hosts other than the site's that its pictures come from. */
  pictureHosts: SuggestedHost[];
  /** The licence the page states: a known licence's name, or none, and the element that states it. */
  licence: { known: string | null; stated: string | null; words: string | null } | null;
  /** The page looks like it is written by its scripts: read in a window rather than by itself. */
  scripted: boolean;
  /** The pause and the pages at once of the reader that would read it, its defaults. */
  pace: { pauseMs: number; concurrency: number };
}

/** At most this many choices of each kind are kept from what an importer suggests. */
export const MAX_SUGGESTED = 12;
/** A sample of text an importer gives is cut to this many characters. */
export const MAX_SAMPLE_CHARS = 160;
/** At most this many selectors of a pick: the element pressed and those around it. */
export const MAX_PICKED = 8;

/** The pause and pages at once a file has when its reader's defaults say nothing (the format's own). */
export const DEFAULT_PACE = { pauseMs: 1000, concurrency: 1 } as const;

const cut = (max: number) =>
  z
    .string()
    .transform((text) => text.replace(/\s+/gu, ' ').trim())
    .transform((text) => (text.length > max ? `${text.slice(0, max - 1)}…` : text));

const usableSelector = z
  .string()
  .refine((text) => selectorProblem(text) === null, 'must be a selector');

const suggestionsSchema = z.object({
  reader: z
    .object({ name: z.string().min(1).max(40), says: cut(200) })
    .nullable()
    .catch(null),
  type: z.enum(['wiki', 'guide']).nullable().catch(null),
  siteName: cut(80).nullable().catch(null),
  game: cut(80).nullable().catch(null),
  title: z
    .object({ selector: usableSelector, text: cut(MAX_SAMPLE_CHARS) })
    .nullable()
    .catch(null),
  titleEnd: z.string().max(120).nullable().catch(null),
  content: z
    .array(
      z.object({
        selector: usableSelector,
        words: z.number().int().min(0),
        sample: cut(MAX_SAMPLE_CHARS),
        picked: z.boolean().optional(),
      }),
    )
    .catch([])
    .transform((list) => list.slice(0, MAX_SUGGESTED)),
  menus: z
    .array(
      z.object({
        selector: usableSelector,
        links: z.number().int().min(0),
        sample: z.array(cut(60)).transform((list) => list.slice(0, 6)),
      }),
    )
    .catch([])
    .transform((list) => list.slice(0, MAX_SUGGESTED)),
  sitemap: z.string().max(2048).nullable().catch(null),
  next: usableSelector.nullable().catch(null),
  leaveOut: z
    .array(z.object({ selector: usableSelector, says: cut(120) }))
    .catch([])
    .transform((list) => list.slice(0, MAX_SUGGESTED * 2)),
  pictureHosts: z
    .array(
      z.object({
        host: z.string().refine((text) => hostProblem(text) === null),
        pictures: z.number().int().min(0),
      }),
    )
    .catch([])
    .transform((list) => list.slice(0, 10)),
  licence: z
    .object({
      known: z
        .string()
        .refine((name) => KNOWN_LICENCE_NAMES.includes(name))
        .nullable()
        .catch(null),
      stated: usableSelector.nullable().catch(null),
      words: cut(200).nullable().catch(null),
    })
    .nullable()
    .catch(null),
  scripted: z.boolean().catch(false),
  pace: z
    .object({
      pauseMs: z.number().int().min(0).max(600_000),
      concurrency: z.number().int().min(1).max(16),
    })
    .catch({ ...DEFAULT_PACE }),
});

/**
 * What an importer suggested, checked: entries out of shape are left out,
 * texts are cut and every selector and host has a usable form. Null when
 * the answer is not an object at all.
 */
export function checkSuggestions(value: unknown): SiteSuggestions | null {
  if (typeof value !== 'object' || value === null) return null;
  const checked = suggestionsSchema.safeParse(value);
  return checked.success ? checked.data : null;
}

/** Nothing suggested: the person answers every question. */
export const NO_SUGGESTIONS: SiteSuggestions = {
  reader: null,
  type: null,
  siteName: null,
  game: null,
  title: null,
  titleEnd: null,
  content: [],
  menus: [],
  sitemap: null,
  next: null,
  leaveOut: [],
  pictureHosts: [],
  licence: null,
  scripted: false,
  pace: { ...DEFAULT_PACE },
};

// ---------------------------------------------------------------------------
// The answers

/** What a site set up is: a map is never set up by the questions (see {@link setupProblems}). */
export type SetupType = 'wiki' | 'guide' | 'map';

/** Where the list of the site's pages comes from. */
export type SetupContents = 'sitemap' | 'menu' | 'links';

/** What the person answered for the licence: ask at the first page, a known licence, or none recorded. */
export type SetupLicence = 'ask' | 'known' | 'blank';

/** The answers of "Set up this site", from which the file is made ({@link setupRules}). */
export interface SetupAnswers {
  /** The address the person added. */
  address: string;
  type: SetupType;
  /** The reader: `rules`, or one of the importer's own that reads such pages. */
  reader: string;
  siteName: string;
  game: string;
  /** The ways offered, the first being the one used unless the person chooses another. */
  ways: ReadingWay[];
  /** With `rules`: where the text is, the title, and what to cut from the end of `<title>`. */
  content: string;
  title: string;
  titleEnd: string;
  /** With `rules`: the paths that are pages, and those that are not. */
  include: string[];
  exclude: string[];
  contents: SetupContents;
  /** With `sitemap`: its address. */
  sitemap: string;
  /** With `menu`: the selector of its links. */
  menu: string;
  /** For a guide whose pages are read from link to link: the link to the next page. */
  next: string;
  /** Whether pages linked from the text are read too. */
  follow: boolean;
  /** With `rules`: what inside the text is left out. */
  remove: string[];
  pauseMs: number;
  concurrency: number;
  /** Hosts other than the site's that its pictures come from. */
  pictureHosts: string[];
  licence: SetupLicence;
  /** With `known`: the licence's name. */
  licenceName: string;
  /** With `ask` and `rules`: the element in which a page states its licence. */
  licenceStated: string;
}

/** The pages a site no file covers rarely means: its tools, search, accounts and feeds. */
export const SETUP_EXCLUDE: readonly string[] = [
  '/search',
  '/search/**',
  '/login',
  '/login/**',
  '/signin',
  '/register',
  '/account',
  '/account/**',
  '/user/**',
  '/users/**',
  '/feed',
  '/feed/**',
  '/tag/**',
  '/tags/**',
  '/cart',
  '/checkout',
];

/** An address's host, lower case and without `www.`; null for an address that is not `https`. */
export function setupHostOf(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./u, '');
  return hostProblem(host) === null ? host : null;
}

/** The path of an address, `/` for none; `/` for an address that cannot be read. */
function pathOf(address: string): string {
  try {
    return new URL(address.trim()).pathname || '/';
  } catch {
    return '/';
  }
}

/**
 * The site's id from its host, for the file's name: `wiki.example.org` →
 * `wiki-example-org`, at most 40 characters, as `site.id` takes it.
 */
export function setupSiteId(host: string): string {
  let id = host
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  if (id.length > 40) id = id.slice(0, 40).replace(/-+$/u, '');
  while (id.length < 3) id = `${id}${id ? '-' : ''}site`;
  return SITE_ID_PATTERN.test(id) ? id : 'new-site';
}

/**
 * The paths that are pages of the site, from the address the person
 * added: its first folder and everything under it (`/wiki` and
 * `/wiki/**`), or every page of the host for a page at the top.
 */
export function setupInclude(address: string): string[] {
  const segments = pathOf(address).split('/').filter(Boolean);
  if (segments.length < 2) return ['/**'];
  const first = `/${segments[0]!}`;
  return patternProblem(`${first}/**`) === null ? [first, `${first}/**`] : ['/**'];
}

/** The ways of the general reader, with `first` first. */
const waysWithFirst = (first: ReadingWay): ReadingWay[] => [
  first,
  ...READING_WAYS.filter((way) => way !== first),
];

/**
 * The first answers, from what the importer suggested of the page (or
 * nothing, when the person answers without the page): its likeliest
 * choices, the reader's pace, "Ask me" for the licence, and the reading in
 * a window first when the page looks written by its scripts or showed a
 * check that the reader is a person (`sawCheck`).
 */
export function setupAnswersFrom(
  address: string,
  suggestions: SiteSuggestions | null,
  sawCheck = false,
): SetupAnswers {
  const s = suggestions ?? NO_SUGGESTIONS;
  const host = setupHostOf(address);
  const menu = s.menus[0]?.selector ?? '';
  const contents: SetupContents = s.sitemap ? 'sitemap' : menu ? 'menu' : 'links';
  return {
    address: address.trim(),
    type: s.type ?? 'wiki',
    reader: s.reader?.name ?? RULES_READER,
    siteName: s.siteName ?? host ?? '',
    game: s.game ?? '',
    ways: waysWithFirst(s.scripted || sawCheck ? 'window' : 'fetch'),
    content: s.content[0]?.selector ?? '',
    title: s.title?.selector ?? 'h1',
    titleEnd: s.titleEnd ?? '',
    include: setupInclude(address),
    exclude: [...SETUP_EXCLUDE],
    contents,
    sitemap: s.sitemap ?? '/sitemap.xml',
    menu,
    next: s.next ?? '',
    follow: true,
    remove: s.leaveOut.map((entry) => entry.selector),
    pauseMs: s.pace.pauseMs,
    concurrency: s.pace.concurrency,
    pictureHosts: s.pictureHosts.map((entry) => entry.host).filter((h) => h !== host),
    licence: 'ask',
    licenceName: s.licence?.known ?? '',
    licenceStated: s.licence?.stated ?? '',
  };
}

// ---------------------------------------------------------------------------
// The steps and what each needs

/** The steps of "Set up this site", in order. */
export const SETUP_STEPS = [
  'what',
  'game',
  'how',
  'text',
  'pages',
  'leaveOut',
  'pace',
  'pictures',
  'licence',
  'check',
] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** Whether the general reader reads the site, so that the questions of where things are apply. */
export const byRules = (answers: Pick<SetupAnswers, 'reader'>) => answers.reader === RULES_READER;

/** The steps that apply to the answers: one of the importer's own readers knows where things are. */
export function setupSteps(answers: Pick<SetupAnswers, 'reader'>): SetupStep[] {
  return byRules(answers)
    ? [...SETUP_STEPS]
    : SETUP_STEPS.filter((step) => step !== 'text' && step !== 'pages' && step !== 'leaveOut');
}

/** A problem with an answer: the step it is on, and a plain sentence. */
export interface SetupProblem {
  step: SetupStep;
  message: string;
}

const lines = (list: readonly string[]) => list.map((entry) => entry.trim()).filter(Boolean);

/**
 * What must change before the file can be made, step by step, in plain
 * sentences; none when the answers make a file. The file is checked again
 * as a whole once made, as every file is.
 */
export function setupProblems(answers: SetupAnswers): SetupProblem[] {
  const out: SetupProblem[] = [];
  const add = (step: SetupStep, message: string) => out.push({ step, message });
  if (setupHostOf(answers.address) === null) {
    add('what', 'The address must be a full https:// address of a page of the site.');
  }
  if (answers.type === 'map') {
    add(
      'what',
      'A map needs a rules file written by hand: where its data file is and how its locations are written. Use “New rules file…” in Settings, Sites, and choose “A map”.',
    );
  }
  if (!answers.game.trim()) add('game', 'Type the game’s name.');
  if (answers.game.trim().length > 80)
    add('game', 'The game’s name must be at most 80 characters.');
  if (!answers.siteName.trim()) add('game', 'Type the site’s name.');
  if (answers.siteName.trim().length > 80) {
    add('game', 'The site’s name must be at most 80 characters.');
  }
  if (answers.ways.length === 0 || !answers.ways.every(isReadingWay)) {
    add('how', 'Choose at least one way to read the pages.');
  }
  if (byRules(answers)) {
    if (!answers.content.trim()) add('text', 'Choose the part of the page that holds the text.');
    else if (selectorProblem(answers.content.trim())) {
      add('text', `The part that holds the text ${selectorProblem(answers.content.trim())!}.`);
    }
    if (answers.title.trim() && selectorProblem(answers.title.trim())) {
      add('text', `The title ${selectorProblem(answers.title.trim())!}.`);
    }
    const include = lines(answers.include);
    if (include.length === 0)
      add('pages', 'Give at least one path of the site’s pages, such as /**.');
    for (const pattern of [...include, ...lines(answers.exclude)]) {
      const problem = patternProblem(pattern);
      if (problem) add('pages', `The path ${pattern} ${problem}.`);
    }
    if (answers.contents === 'menu' && !answers.menu.trim()) {
      add('pages', 'Choose the menu that lists the pages, or another list of pages.');
    }
    if (
      answers.contents === 'menu' &&
      answers.menu.trim() &&
      selectorProblem(answers.menu.trim())
    ) {
      add('pages', `The menu ${selectorProblem(answers.menu.trim())!}.`);
    }
    if (answers.type === 'guide' && answers.contents === 'links' && !answers.next.trim()) {
      add('pages', 'For a guide read from page to page, give the link to the next page.');
    }
    for (const selector of lines(answers.remove)) {
      const problem = selectorProblem(selector);
      if (problem) add('leaveOut', `${selector} ${problem}.`);
    }
  }
  if (!Number.isInteger(answers.pauseMs) || answers.pauseMs < 0) {
    add('pace', 'The pause must be a whole number of milliseconds, 0 or more.');
  }
  if (!Number.isInteger(answers.concurrency) || answers.concurrency < 1) {
    add('pace', 'Pages at once must be a whole number, 1 or more.');
  }
  for (const host of lines(answers.pictureHosts)) {
    const problem = hostProblem(host);
    if (problem) add('pictures', `${host} ${problem}.`);
  }
  if (answers.licence === 'known' && !KNOWN_LICENCE_NAMES.includes(answers.licenceName)) {
    add('licence', 'Choose the licence the site states.');
  }
  return out;
}

// ---------------------------------------------------------------------------
// The file

/** The address as a path when it is on the site's host, else as given. */
function sitePath(address: string, host: string | null): string {
  const text = address.trim();
  if (text.startsWith('/')) return text;
  try {
    const url = new URL(text);
    const own = url.hostname.toLowerCase().replace(/^www\./u, '');
    return own === host ? `${url.pathname}${url.search}` : text;
  } catch {
    return text;
  }
}

/** `today`, as the file's `about.on` takes it. */
const dayOf = (today: Date) => today.toISOString().slice(0, 10);

/**
 * The site rules file the answers make, as a JSON value, to be checked as
 * every file is (`checkSiteRules`): a site file of one wiki or guide part,
 * read by the general reader where the person said where things are, or by
 * the importer's own reader that reads such pages. `today` dates the file.
 */
export function setupRules(
  answers: SetupAnswers,
  today: Date = new Date(),
): Record<string, unknown> {
  const host = setupHostOf(answers.address) ?? 'example.org';
  const type = answers.type === 'guide' ? 'guide' : 'wiki';
  const pictureHosts = [...new Set(lines(answers.pictureHosts))].filter((h) => h !== host);
  const licence =
    answers.licence === 'known'
      ? { known: answers.licenceName }
      : answers.licence === 'blank'
        ? { blank: true }
        : { ask: true };
  // Where a page states its licence is the part's, for the general reader only.
  const stated =
    answers.licence === 'ask' && byRules(answers) && answers.licenceStated.trim()
      ? { licence: { ask: true, stated: answers.licenceStated.trim() } }
      : {};
  const reading = {
    ways: answers.ways,
    pauseMs: answers.pauseMs,
    concurrency: answers.concurrency,
  };
  const start = sitePath(answers.address, host);
  let part: Record<string, unknown>;
  if (byRules(answers)) {
    const contents =
      answers.contents === 'sitemap'
        ? {
            from: 'sitemap',
            ...(answers.sitemap.trim() && sitePath(answers.sitemap, host) !== '/sitemap.xml'
              ? { address: sitePath(answers.sitemap, host) }
              : {}),
          }
        : answers.contents === 'menu'
          ? { from: 'menu', links: answers.menu.trim() }
          : { from: 'links' };
    const remove = [...new Set(lines(answers.remove))];
    const exclude = [...new Set(lines(answers.exclude))];
    part = {
      type,
      reader: RULES_READER,
      start,
      pages: {
        include: [...new Set(lines(answers.include))],
        ...(exclude.length > 0 ? { exclude } : {}),
      },
      contents: { ...contents, ...(answers.follow ? {} : { follow: false }) },
      ...(type === 'guide'
        ? {
            order:
              answers.contents === 'links'
                ? { from: 'next', next: answers.next.trim() }
                : { from: answers.contents },
            pagesInOrder: true,
          }
        : {}),
      article: {
        content: answers.content.trim(),
        ...(answers.title.trim() && answers.title.trim() !== 'h1'
          ? { title: answers.title.trim() }
          : {}),
        ...(answers.titleEnd.trim() ? { titleEnd: answers.titleEnd } : {}),
        ...(remove.length > 0 ? { remove } : {}),
      },
      reading,
      ...(pictureHosts.length > 0 ? { pictures: { hosts: pictureHosts } } : {}),
      ...stated,
    };
  } else {
    part = {
      type,
      reader: answers.reader,
      reading,
      ...(type === 'guide' ? { pagesInOrder: true } : {}),
      ...(pictureHosts.length > 0 ? { pictures: { hosts: pictureHosts } } : {}),
    };
  }
  return {
    format: SITE_RULES_FORMAT,
    version: SITE_RULES_VERSION,
    site: {
      id: setupSiteId(host),
      name: answers.siteName.trim(),
      game: answers.game.trim(),
      hosts: [host],
      licence,
      about: {
        by: 'Set up this site',
        on: dayOf(today),
        checked: 'the answers to its questions, on a page opened in the app’s window',
      },
    },
    parts: [part],
  };
}

/** The file's text, as it is saved and shown. */
export const setupRulesText = (answers: SetupAnswers, today?: Date): string =>
  `${JSON.stringify(setupRules(answers, today), null, 2)}\n`;

// ---------------------------------------------------------------------------
// The page, in the app's window

/** The data the window's reader gives: the page's address, its copy, and what was pressed. */
export interface SetupPageData {
  url: string;
  html: string;
  picked?: string[];
}

/** The most characters of a page's copy the reader gives. */
export const MAX_SETUP_PAGE_CHARS = 8_000_000;

/** Reads what the window's reader gave, or null when it is not in shape. */
export function setupPageOf(value: unknown): SetupPageData | null {
  if (typeof value !== 'object' || value === null) return null;
  const { url, html, picked } = value as Record<string, unknown>;
  if (typeof url !== 'string' || typeof html !== 'string') return null;
  if (html.length > MAX_SETUP_PAGE_CHARS || url.length > 2048) return null;
  const pickedList = Array.isArray(picked)
    ? picked
        .filter((entry): entry is string => typeof entry === 'string')
        .filter((entry) => selectorProblem(entry) === null)
        .slice(0, MAX_PICKED)
    : [];
  return { url, html, ...(pickedList.length > 0 ? { picked: pickedList } : {}) };
}

/**
 * The reader "Set up this site" runs in the app's window (the source of a
 * function, as `pageReader` of the contract is): once the page has loaded
 * and shows no check that the reader is a person, a copy of the page
 * without its scripts, styles, frames, forms, media or `on…` attributes.
 *
 * With `pick`, it first shows a line at the top of the page and a frame
 * around what the pointer is over, and waits for the person to press on
 * the part that holds the text: that press opens nothing, and the line and
 * the frame are taken away. It then gives, with the copy, a selector of
 * what was pressed and of each element around it, made of ids and classes
 * of plain names, each checked to match that element first. Until then it
 * says what it waits for. A check that the reader is a person is never
 * answered: the reader waits, and the person answers it in the window.
 *
 * Kept as plain JavaScript text, exactly as the page receives it.
 */
export function siteLookReader(pick: boolean): string {
  return String.raw`() => {
  const PICK = ${pick ? 'true' : 'false'};
  const doc = window.document;
  if (!doc || doc.readyState !== 'complete' || !doc.body || !doc.documentElement) return null;
  const title = String(doc.title || '');
  if (/just a moment|attention required|verify you are human|are you a robot|ddos-guard/i.test(title) ||
      doc.querySelector('#challenge-form, #challenge-running, #cf-wrapper, #px-captcha')) {
    throw new Error('The page asks whether you are a person: answer it in the window, and this app waits');
  }
  const KEY = '__atlasSiteSetup';
  const MARK = 'data-atlas-site-setup';
  let state = window[KEY];
  if (PICK) {
    if (!state || state.doc !== doc) {
      state = { doc, picked: null };
      Object.defineProperty(window, KEY, { value: state, configurable: true, enumerable: false, writable: true });
      const plain = (name) => /^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(name) && !/[0-9]{3,}/.test(name) && !/^(?:active|hover|focus|selected|open|is-|has-|js-)/.test(name);
      const firstIs = (selector, el) => {
        try {
          return doc.querySelector(selector) === el;
        } catch (error) {
          return false;
        }
      };
      // The shortest selector that finds the element first: its id, its name alone, then with
      // its classes, after those of the elements around it.
      const selectorOf = (el) => {
        const parts = [];
        let at = el;
        while (at && at.nodeType === 1 && at !== doc.documentElement) {
          const tag = String(at.tagName || '').toLowerCase();
          const whole = Boolean(at.id) && plain(at.id) && firstIs('#' + at.id, at);
          const named = tag + Array.from(at.classList || []).filter(plain).slice(0, 2).map((name) => '.' + name).join('');
          const options = whole ? ['#' + at.id] : (named === tag ? [tag] : [tag, named]);
          for (const option of options) {
            const selector = [option, ...parts].join(' > ');
            if (selector.length > 200) return null;
            if (firstIs(selector, el)) return selector;
          }
          parts.unshift(options[options.length - 1]);
          if (whole || at === doc.body) return null;
          at = at.parentElement;
        }
        return null;
      };
      const frame = doc.createElement('div');
      frame.setAttribute(MARK, '');
      frame.style.cssText = 'position:fixed;display:none;pointer-events:none;z-index:2147483647;box-sizing:border-box;border:3px solid #d9480f;background:rgba(217,72,15,0.12);';
      const line = doc.createElement('div');
      line.setAttribute(MARK, '');
      line.textContent = 'Atlas: press on the part of the page that holds the main text. The press opens nothing.';
      line.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);pointer-events:none;z-index:2147483647;background:#1b1b1b;color:#fff;font:15px/1.4 system-ui,sans-serif;padding:8px 14px;border-radius:6px;box-shadow:0 2px 8px rgba(0,0,0,0.4);';
      doc.body.appendChild(frame);
      doc.body.appendChild(line);
      const over = (event) => {
        const el = event.target;
        if (!el || el.nodeType !== 1 || el.hasAttribute(MARK)) return;
        const box = el.getBoundingClientRect();
        frame.style.display = 'block';
        frame.style.left = box.left + 'px';
        frame.style.top = box.top + 'px';
        frame.style.width = box.width + 'px';
        frame.style.height = box.height + 'px';
      };
      const stop = () => {
        doc.removeEventListener('mouseover', over, true);
        doc.removeEventListener('click', press, true);
        doc.removeEventListener('auxclick', press, true);
        frame.remove();
        line.remove();
      };
      const press = (event) => {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        let el = event.target;
        if (!el || el.nodeType !== 1) return;
        const chain = [];
        while (el && el.nodeType === 1 && el !== doc.body && el !== doc.documentElement && chain.length < ${MAX_PICKED}) {
          const selector = selectorOf(el);
          if (selector && !chain.includes(selector)) chain.push(selector);
          el = el.parentElement;
        }
        if (chain.length === 0) return;
        state.picked = chain;
        stop();
      };
      doc.addEventListener('mouseover', over, true);
      doc.addEventListener('click', press, true);
      doc.addEventListener('auxclick', press, true);
    }
    if (!state.picked) throw new Error('Waiting for you to press on the part of the page that holds the main text');
  }
  const copy = doc.documentElement.cloneNode(true);
  for (const bad of Array.from(copy.querySelectorAll('[' + MARK + '], script, style, noscript, iframe, frame, object, embed, video, audio, canvas, template, form, dialog, svg, link[rel~="stylesheet"], link[rel~="preload"], link[rel~="prefetch"], link[rel~="modulepreload"], link[rel~="preconnect"], link[rel~="dns-prefetch"], link[rel~="icon"]'))) bad.remove();
  for (const node of [copy, ...Array.from(copy.querySelectorAll('*'))]) {
    for (const attr of Array.from(node.attributes)) if (/^on/i.test(attr.name)) node.removeAttribute(attr.name);
  }
  const html = '<!DOCTYPE html>\n' + copy.outerHTML;
  if (html.length > ${MAX_SETUP_PAGE_CHARS}) throw new Error('The page’s text is longer than this app takes from a page');
  const url = String(window.location.href).split('#')[0];
  return PICK ? { url, html, picked: state.picked.slice() } : { url, html };
}`;
}
