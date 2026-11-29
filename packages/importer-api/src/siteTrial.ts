/**
 * Trying a site rules file on one saved page ("Try on a saved page" under
 * Settings, "Sites", and the editor of a rules file, which tries the file
 * again as it is changed and shows the page as the reader would keep it),
 * and what a file widens against the files an importer
 * comes with. Both are answered by the importer that reads the file
 * (`ImporterSites.tryPage` and `ImporterSites.widens` of the contract) and
 * checked here before the app shows them: plain data in bounds, nothing
 * else. Nothing is kept and nothing is fetched.
 *
 * Any file can be offered: which files an importer can try, and with which
 * of its readers, is the importer's to say (`ImporterSites.cannotTry`).
 */

import { isPageWidth, isSiteWidth, type PageWidth } from '@atlas/schema';
import { foundEntriesOf, type FoundEntry } from './finding';
import type { PageLayoutRequest } from './layoutNotes';
import { READER_NAME_PATTERN, type LayoutRead, type SiteRules } from './siteRules';

/**
 * A page saved by the person and the file to try on it, or, for a file
 * with a map part read by `rules`, a data file the person saved: the map's
 * data as the site serves it (`data.from: "file"`).
 */
export interface SiteTrialRequest {
  /**
   * The file, checked: a site file, a reader's defaults or a refusal, as
   * the person has it (in the editor, as it stands). The importer tries it
   * as if it took the place of the file of the same key (`siteRulesKey`)
   * among those switched on, and changes nothing.
   */
  rules: SiteRules;
  /**
   * The page's address: its canonical link, or the one the person gave.
   * For a saved data file, the start of the file's first map part that
   * reads its data from a file, on the site's first host.
   */
  url: string;
  /** The page's HTML, as saved; empty for a saved data file. */
  html: string;
  /**
   * Optional: the text of a data file the person saved (`.json`), to try
   * the file's map part on in place of a page. An importer that does not
   * know it answers as for an empty page.
   */
  data?: string;
  /**
   * Optional: lays the saved page out as a browser shows it, so that the
   * importer reads it by position as it reads a page read in the app's
   * window. The app lays it out as for `ImportContext.layOut` (a closed
   * frame: no script runs and nothing is fetched, every address in its
   * sheets made empty, its pictures boxes of their size), with the style
   * sheets the saved page holds in its own `<style>` blocks, and answers
   * its HTML with the notes of the measuring step. Null when the page links
   * to style sheets it does not hold, holds none, or could not be laid out
   * in time. It never rejects and makes no request. An importer that does
   * not use it reads the page as its HTML states its layout.
   */
  layOut?(page: PageLayoutRequest): Promise<string | null>;
}

/** One entry of the contents a page shows. */
export interface SiteTrialEntry {
  title: string;
  group?: string;
}

/**
 * The game id of the pictures of a trial's page text: a picture there is
 * `![its words](trial:picture:<n>)`, numbered from 1 in the order of
 * {@link SiteTrial.pictureList}. It is never an address, so showing the
 * text loads nothing.
 */
export const TRIAL_PICTURES = 'trial';

/** The id a trial's page text gives its picture number `n` (from 1). */
export const trialPictureId = (n: number): string => `${TRIAL_PICTURES}:picture:${n}`;

/** One picture of a page as the reader would keep it (see {@link SiteTrial.pictureList}). */
export interface SiteTrialPicture {
  /** Its id in {@link SiteTrial.page} (see {@link trialPictureId}). */
  id: string;
  /** What it shows, in words; empty when the page gives none. */
  words: string;
  /** Its address on the site, as text only: the app never loads it. */
  address?: string;
  /** The address of its full-size file, when the file's `pictures` finds one. */
  full?: string;
  /** The size the page shows it at, in CSS pixels, when the page gives one. */
  width?: number;
  height?: number;
}

/** A selector or data path of the file that matched nothing (see {@link SiteTrial.unmatched}). */
export interface SiteTrialUnmatched {
  /** The field that holds it, as `checkSiteRules` names fields, such as `parts[0].article.title`. */
  field: string;
  /** The selector or data path, as the file writes it. */
  value: string;
}

/**
 * One of the things a page needs before a file reads it, in the order they
 * are checked (see {@link SiteTrial.needs}): done, missing, or not checked
 * yet because one before it is missing.
 */
export type SiteTrialNeedState = 'done' | 'missing' | 'unchecked';

/** One thing a page needs before a file reads it, and whether this page has it. */
export interface SiteTrialNeed {
  /** What is needed, in a few words, such as "The host". */
  name: string;
  state: SiteTrialNeedState;
  /** What was found, and for a need that is missing what to change, in plain sentences. */
  says: string;
  /** The field to change, as `checkSiteRules` names fields, when one field is it. */
  field?: string;
}

/** What the reader understood of one saved page. */
export interface SiteTrial {
  /**
   * The part that read the page (its index in `parts`); null when none
   * did, or for a file without parts (a reader's defaults) that one of the
   * importer's readers read it by (see {@link reader}).
   */
  part: number | null;
  /**
   * Optional: the reader that read the page, by its name as files give it
   * (`rules` for the general reader). A page is read when {@link part} is
   * a number or this is given.
   */
  reader?: string;
  /** That part's type. */
  type?: 'wiki' | 'guide' | 'map';
  /** The page's title. */
  title?: string;
  /** The game's name, as the file or the page gives it. */
  game?: string;
  /** The first words of the text. */
  text?: string;
  /**
   * Optional: the page's text as Atlas would keep it, in the Markdown the
   * app shows guides in, at most {@link MAX_TRIAL_PAGE} characters. Each
   * picture is named by its id (see {@link trialPictureId}), never by an
   * address. A guide split into chapters has each chapter under a heading
   * of the chapter's title.
   */
  page?: string;
  /** Optional: the pictures of {@link page}, in its order, at most {@link MAX_TRIAL_PICTURES}. */
  pictureList?: SiteTrialPicture[];
  /** Optional: the titles of the chapters a one-page guide is split into, in order. */
  chapterTitles?: string[];
  /**
   * Optional: each selector or data path of the file that matched nothing,
   * by its field, so that the person can go to it. {@link problems} says
   * the same in words.
   */
  unmatched?: SiteTrialUnmatched[];
  /**
   * Optional: what a page needs before the file reads it, each with its
   * state, in the order they are checked, at most {@link MAX_TRIAL_NEEDS}
   * (such as the host, the address, and where the text is). An importer
   * gives them for the parts it reads by a file's own selectors, so that a
   * page the file does not read says what is missing. Each that is missing
   * is among {@link problems} too, in the same words.
   */
  needs?: SiteTrialNeed[];
  /**
   * Optional: what to know of how the page was read that is no problem, in
   * plain sentences (such as a name the reader took from the page's
   * heading because the page did not say it).
   */
  notes?: string[];
  headings: number;
  pictures: number;
  /** Pictures that have an address of their full-size file. */
  fullPictures: number;
  tables: number;
  /** Chapters a one-page guide is split into; 0 when it is not split. */
  chapters: number;
  /**
   * The contents the page shows: how many entries, its groups, and the
   * first entries, at most {@link MAX_TRIAL_ENTRIES}.
   */
  contents?: { count: number; groups: string[]; first: SiteTrialEntry[] };
  /** The address of the next page, for a guide. */
  next?: string;
  /** The licence that would be recorded, in words. */
  licence?: string;
  /** The credit line the page gives (its author and date). */
  credit?: string;
  /** For a map part: what the reader found in the data (see {@link SiteMapTrial}). */
  map?: SiteMapTrial;
  /** Optional: the layout the reader found on the page (see {@link SiteTrialLayout}). */
  layout?: SiteTrialLayout;
  /**
   * Optional: for a saved search or list page of a file's `find` section,
   * what the way found on it (see {@link SiteFindTrial}).
   */
  finding?: SiteFindTrial;
  /**
   * What went wrong, in plain sentences: each selector or data path that
   * matched nothing, why nothing was read.
   */
  problems: string[];
}

/**
 * The layout the reader found on a saved page, as the file's `layout`
 * section and the general rules make it: how many of each layout form the
 * page as Atlas would keep it holds, and what was made of its lines and
 * blocks. The entries of the section that matched nothing are among
 * {@link SiteTrial.unmatched}.
 */
export interface SiteTrialLayout {
  /** How the page's layout was kept (`layout.read`, `seen` when the file does not say). */
  read: LayoutRead;
  /**
   * Whether the page carries the notes of its layout that a page read in
   * the app's window has. A page saved from a browser has none: layout that
   * comes only from the site's style sheet shows once the wiki is read in
   * the app.
   */
  notes: boolean;
  /** Blocks side by side (each set of two to four blocks on a line). */
  sideBySide: number;
  /** Cards, and the titles of the first, at most {@link MAX_TRIAL_ENTRIES}. */
  cards: number;
  cardTitles: string[];
  /** Rows (lists set on one line), lists in columns, and centred blocks. */
  rows: number;
  columns: number;
  centred: number;
  /** Lines set large and bold that became headings. */
  headings: number;
  /** Blocks left out because the browser did not show them. */
  hidden: number;
  /** Blocks left out because `layout.leaveOut` names them. */
  leftOut: number;
  /**
   * Optional: the width the game's pages are shown at, as the file (or the
   * defaults of its reader) gives it (`layout.pageWidth`); none when they
   * give none.
   */
  pageWidth?: PageWidth;
  /**
   * Optional: the width of the site's own pages in CSS pixels (the width
   * `site` shows them at): as the file gives it (`layout.siteWidth`), or
   * as measured on this page when it was laid out with the site's style
   * sheets in a window as wide as the app's frame; none for neither.
   */
  siteWidth?: number;
  /** Optional: how many parts of the page were written as faint words (`[like this]{faint}`). */
  faint?: number;
}

/** The layout a trial found, in bounds; nothing for none. */
function layoutTrialOf(value: unknown): { layout?: SiteTrialLayout } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const given = value as Record<string, unknown>;
  const read: LayoutRead = given.read === 'stated' || given.read === 'off' ? given.read : 'seen';
  return {
    layout: {
      read,
      notes: given.notes === true,
      sideBySide: count(given.sideBySide),
      cards: count(given.cards),
      cardTitles: (Array.isArray(given.cardTitles) ? (given.cardTitles as unknown[]) : [])
        .slice(0, MAX_TRIAL_ENTRIES)
        .flatMap((title) => words(title, 200) ?? []),
      rows: count(given.rows),
      columns: count(given.columns),
      centred: count(given.centred),
      headings: count(given.headings),
      hidden: count(given.hidden),
      leftOut: count(given.leftOut),
      ...(isPageWidth(given.pageWidth) ? { pageWidth: given.pageWidth } : {}),
      ...(isSiteWidth(given.siteWidth) ? { siteWidth: given.siteWidth } : {}),
      ...(typeof given.faint === 'number' && given.faint > 0 ? { faint: count(given.faint) } : {}),
    },
  };
}

/** One map of a map part's data, as the reader found it. */
export interface SiteMapTrialMap {
  name: string;
  /** Its picture's size in pixels at its highest zoom; 0 when not found. */
  width: number;
  height: number;
  /** The group it is a floor of, and its floor's name, for a map that is one floor of several. */
  group?: string;
  floor?: string;
  /** Its locations, and of those how many have a description, a link to a page, a picture. */
  locations: number;
  described: number;
  linked: number;
  pictured: number;
  /** Its locations whose position falls outside its picture. */
  outside: number;
  /**
   * The address of one of its images, as the file's template makes it; for
   * a map that is one whole picture, the address of the picture.
   */
  image?: string;
  /** For a map that is one whole picture: who made it, as the list page says. */
  credit?: string;
  /**
   * For a map that is one whole picture: why it would be left out, in one
   * plain sentence (a picture too large to cut, say); none when it would be kept.
   */
  leftOut?: string;
}

/** One location as the reader found it, with its position in pixels of its map's picture. */
export interface SiteMapTrialLocation {
  name: string;
  map: string;
  type: string;
  x: number;
  y: number;
}

/** What the reader found in a map part's data (see {@link SiteTrial.map}). */
export interface SiteMapTrial {
  /** Every map found, at most {@link MAX_TRIAL_MAPS} of them listed. */
  maps: { count: number; listed: SiteMapTrialMap[] };
  /**
   * The types: how many, the names of the first, and, when the reader says,
   * which of them can be ticked as found (see {@link SiteMapTrialFound}).
   */
  types: { count: number; first: string[]; found?: SiteMapTrialFound };
  /** The locations: how many, and the first few. */
  locations: { count: number; first: SiteMapTrialLocation[] };
  /**
   * Optional: true for a map part whose maps are whole pictures listed on a
   * page, which has no types or locations; each map's size is the one the
   * page gives (0 when it gives none), as the pictures are not asked for.
   */
  wholePictures?: true;
}

/** Which types of a map part's data can be ticked as found, by their names. */
export interface SiteMapTrialFound {
  /** The types that can be ticked as found, at most {@link MAX_TRIAL_TYPES} of them. */
  can: string[];
  /** The types that cannot, at most {@link MAX_TRIAL_TYPES} of them. */
  cannot: string[];
  /** True when the file does not say (`types.found`), so the reader chose from each type's name. */
  byName: boolean;
}

/**
 * What a way of a file's `find` section (a search or a list) found on a
 * saved page of it: the entries the app would offer to add, as it would
 * find them on the site.
 */
export interface SiteFindTrial {
  /** The way, by its index in `find.ways`. */
  way: number;
  from: 'search' | 'list';
  /** How many entries the page holds, and the first, at most {@link MAX_TRIAL_ENTRIES}. */
  count: number;
  entries: FoundEntry[];
  /** The address of the list's next page, for a list that follows it, when the page has it. */
  next?: string;
  /**
   * Links `links` found that are no entry: on another host, of a path
   * `include` does not fit, of an address the importer does not read, or
   * without words.
   */
  other: number;
}

/** Maps of a trial listed at most. */
export const MAX_TRIAL_MAPS = 40;
/** Types of a trial named at most in each of `found.can` and `found.cannot`. */
export const MAX_TRIAL_TYPES = 200;

export const MAX_TRIAL_TEXT = 600;
/** The longest page text of a trial ({@link SiteTrial.page}), in characters. */
export const MAX_TRIAL_PAGE = 256 * 1024;
/** Pictures of a trial's page listed at most. */
export const MAX_TRIAL_PICTURES = 200;
/** Entries of a trial's contents, and chapter titles, listed at most. */
export const MAX_TRIAL_ENTRIES = 200;
/** What a page needs, listed at most (see {@link SiteTrial.needs}). */
export const MAX_TRIAL_NEEDS = 8;
const MAX_WORDS = 300;
const MAX_LIST = 20;
const MAX_PROBLEMS = 40;

/** A field's path as `checkSiteRules` names fields: names, `.` and `[n]` only. */
const FIELD_PATH = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*|\[\d{1,4}\])*$/u;

const words = (value: unknown, max = MAX_WORDS): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined;

const count = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? Math.min(value, 1_000_000)
    : 0;

/** An importer's answer to a trial, in bounds; null when it is not one. */
export function siteTrialOf(value: unknown): SiteTrial | null {
  if (typeof value !== 'object' || value === null) return null;
  const answer = value as Record<string, unknown>;
  const part =
    typeof answer.part === 'number' && Number.isInteger(answer.part) && answer.part >= 0
      ? answer.part
      : null;
  const type =
    answer.type === 'wiki' || answer.type === 'guide' || answer.type === 'map'
      ? answer.type
      : undefined;
  const list = (entries: unknown) => (Array.isArray(entries) ? (entries as unknown[]) : []);
  const given: unknown = answer.contents;
  const contentsValue =
    typeof given === 'object' && given !== null && !Array.isArray(given)
      ? (given as Record<string, unknown>)
      : null;
  const contents = contentsValue
    ? {
        count: count(contentsValue.count),
        groups: list(contentsValue.groups)
          .flatMap((group) => words(group, 200) ?? [])
          .slice(0, MAX_LIST),
        first: list(contentsValue.first)
          .slice(0, MAX_TRIAL_ENTRIES)
          .flatMap((entry) => {
            const { title, group } = (entry ?? {}) as Record<string, unknown>;
            const name = words(title, 200);
            const under = words(group, 200);
            return name ? [{ title: name, ...(under ? { group: under } : {}) }] : [];
          }),
      }
    : undefined;
  const page =
    typeof answer.page === 'string' && answer.page.trim()
      ? { page: answer.page.slice(0, MAX_TRIAL_PAGE) }
      : {};
  const pictureList = Array.isArray(answer.pictureList)
    ? { pictureList: list(answer.pictureList).slice(0, MAX_TRIAL_PICTURES).flatMap(trialPictureOf) }
    : {};
  const chapterTitles = Array.isArray(answer.chapterTitles)
    ? {
        chapterTitles: list(answer.chapterTitles)
          .slice(0, MAX_TRIAL_ENTRIES)
          .flatMap((title) => words(title, 200) ?? []),
      }
    : {};
  const unmatched = Array.isArray(answer.unmatched)
    ? {
        unmatched: list(answer.unmatched)
          .slice(0, MAX_PROBLEMS)
          .flatMap((entry): SiteTrialUnmatched[] => {
            const { field, value } = (entry ?? {}) as Record<string, unknown>;
            const said = words(value, 500);
            return typeof field === 'string' &&
              field.length <= 200 &&
              FIELD_PATH.test(field) &&
              said
              ? [{ field, value: said }]
              : [];
          }),
      }
    : {};
  const notes = Array.isArray(answer.notes)
    ? {
        notes: list(answer.notes)
          .flatMap((note) => words(note, 500) ?? [])
          .slice(0, MAX_PROBLEMS),
      }
    : {};
  const needs = Array.isArray(answer.needs)
    ? { needs: list(answer.needs).slice(0, MAX_TRIAL_NEEDS).flatMap(trialNeedOf) }
    : {};
  const reader =
    typeof answer.reader === 'string' &&
    READER_NAME_PATTERN.test(answer.reader) &&
    answer.reader.length <= 60
      ? { reader: answer.reader }
      : {};
  const optional = (key: string, max?: number) => {
    const text = words(answer[key], max);
    return text ? { [key]: text } : {};
  };
  const next =
    typeof answer.next === 'string' && /^https:\/\/\S+$/u.test(answer.next)
      ? { next: answer.next.slice(0, 2048) }
      : {};
  return {
    part,
    ...reader,
    ...(type ? { type } : {}),
    ...optional('title', 200),
    ...optional('game', 200),
    ...optional('text', MAX_TRIAL_TEXT),
    ...page,
    ...pictureList,
    ...chapterTitles,
    ...unmatched,
    ...needs,
    ...notes,
    headings: count(answer.headings),
    pictures: count(answer.pictures),
    fullPictures: count(answer.fullPictures),
    tables: count(answer.tables),
    chapters: count(answer.chapters),
    ...(contents ? { contents } : {}),
    ...next,
    ...optional('licence'),
    ...optional('credit'),
    ...mapTrialOf(answer.map),
    ...layoutTrialOf(answer.layout),
    ...findTrialOf(answer.finding),
    problems: list(answer.problems)
      .flatMap((problem) => words(problem, 500) ?? [])
      .slice(0, MAX_PROBLEMS),
  };
}

/** What a way of `find` found on a saved page, in bounds; nothing when the answer does not say. */
function findTrialOf(value: unknown): { finding?: SiteFindTrial } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const given = value as Record<string, unknown>;
  const way = given.way;
  if (typeof way !== 'number' || !Number.isInteger(way) || way < 0 || way > 100) return {};
  if (given.from !== 'search' && given.from !== 'list') return {};
  const entries = foundEntriesOf(given.entries, MAX_TRIAL_ENTRIES);
  const next = given.from === 'list' ? httpsText(given.next) : undefined;
  return {
    finding: {
      way,
      from: given.from,
      count: Math.max(count(given.count), entries.length),
      entries,
      ...(next ? { next } : {}),
      other: count(given.other),
    },
  };
}

/** One need of a trial, in bounds; nothing when it has no name, state or words. */
function trialNeedOf(value: unknown): SiteTrialNeed[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];
  const given = value as Record<string, unknown>;
  const name = words(given.name, 80);
  const says = words(given.says, 600);
  const state =
    given.state === 'done' || given.state === 'missing' || given.state === 'unchecked'
      ? given.state
      : null;
  if (!name || !says || !state) return [];
  const field =
    typeof given.field === 'string' && given.field.length <= 200 && FIELD_PATH.test(given.field)
      ? { field: given.field }
      : {};
  return [{ name, state, says, ...field }];
}

/** An address given as text, when it is a whole `https` address. */
const httpsText = (value: unknown): string | undefined =>
  typeof value === 'string' && /^https:\/\/\S+$/u.test(value) ? value.slice(0, 2048) : undefined;

/** A size in CSS pixels, from 1 to 10,000, else nothing. */
const shownPixels = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10_000
    ? value
    : undefined;

/** One picture of a trial's page, in bounds; nothing when its id is not a trial picture's. */
function trialPictureOf(value: unknown): SiteTrialPicture[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];
  const given = value as Record<string, unknown>;
  const id = given.id;
  if (typeof id !== 'string' || !new RegExp(`^${TRIAL_PICTURES}:picture:\\d{1,4}$`, 'u').test(id)) {
    return [];
  }
  const address = httpsText(given.address);
  const full = httpsText(given.full);
  const width = shownPixels(given.width);
  const height = width === undefined ? undefined : shownPixels(given.height);
  return [
    {
      id,
      words: words(given.words, 300) ?? '',
      ...(address ? { address } : {}),
      ...(full ? { full } : {}),
      ...(width === undefined ? {} : { width }),
      ...(height === undefined ? {} : { height }),
    },
  ];
}

/** A whole number in bounds, else 0. */
const pixelCount = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.min(Math.round(value), 100_000_000)
    : 0;

/** A position, rounded to tenths of a pixel; 0 for anything else. */
const position = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.round(Math.max(-1e9, Math.min(1e9, value)) * 10) / 10
    : 0;

/** An importer's answer of what it found in a map part's data, in bounds; nothing for none. */
function mapTrialOf(value: unknown): { map?: SiteMapTrial } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const given = value as Record<string, unknown>;
  const block = (key: string) => {
    const inner = given[key];
    return typeof inner === 'object' && inner !== null && !Array.isArray(inner)
      ? (inner as Record<string, unknown>)
      : {};
  };
  const list = (entries: unknown, max: number) =>
    (Array.isArray(entries) ? (entries as unknown[]) : []).slice(0, max);
  const maps = block('maps');
  const types = block('types');
  const locations = block('locations');
  const image = (text: unknown) =>
    typeof text === 'string' && /^https:\/\/\S+$/u.test(text) ? { image: text.slice(0, 2048) } : {};
  return {
    map: {
      maps: {
        count: count(maps.count),
        listed: list(maps.listed, MAX_TRIAL_MAPS).flatMap((entry): SiteMapTrialMap[] => {
          const map = (entry ?? {}) as Record<string, unknown>;
          const name = words(map.name, 200);
          if (!name) return [];
          const group = words(map.group, 200);
          const floor = words(map.floor, 200);
          const credit = words(map.credit, 200);
          const leftOut = words(map.leftOut, 500);
          return [
            {
              name,
              width: pixelCount(map.width),
              height: pixelCount(map.height),
              ...(group ? { group } : {}),
              ...(floor ? { floor } : {}),
              locations: count(map.locations),
              described: count(map.described),
              linked: count(map.linked),
              pictured: count(map.pictured),
              outside: count(map.outside),
              ...image(map.image),
              ...(credit ? { credit } : {}),
              ...(leftOut ? { leftOut } : {}),
            },
          ];
        }),
      },
      types: {
        count: count(types.count),
        first: list(types.first, MAX_LIST).flatMap((name) => words(name, 200) ?? []),
        ...foundOf(types.found),
      },
      locations: {
        count: count(locations.count),
        first: list(locations.first, MAX_LIST).flatMap((entry): SiteMapTrialLocation[] => {
          const location = (entry ?? {}) as Record<string, unknown>;
          const name = words(location.name, 200);
          const map = words(location.map, 200);
          const type = words(location.type, 200);
          if (!name || !map || !type) return [];
          return [{ name, map, type, x: position(location.x), y: position(location.y) }];
        }),
      },
      ...(given.wholePictures === true ? { wholePictures: true as const } : {}),
    },
  };
}

/** Which types can be ticked as found, in bounds; nothing when the answer does not say. */
function foundOf(value: unknown): { found?: SiteMapTrialFound } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const given = value as Record<string, unknown>;
  const names = (entries: unknown) =>
    (Array.isArray(entries) ? (entries as unknown[]) : [])
      .slice(0, MAX_TRIAL_TYPES)
      .flatMap((name) => words(name, 200) ?? []);
  return {
    found: { can: names(given.can), cannot: names(given.cannot), byName: given.byName === true },
  };
}

/**
 * What a file of the person's widens against the files an importer comes
 * with: a way it adds for a host, or a refusal it overrides. The person
 * sees each before they switch the file on.
 */
export interface SiteRulesWidening {
  /** The field of the file that widens, as `checkSiteRules` names fields. */
  field: string;
  /** What it widens, in plain words, such as "adds By itself for wiki.example.org". */
  message: string;
}
