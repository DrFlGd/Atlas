/**
 * Saved pages kept as lasting checks of a site rules file ("Keep as a
 * check" after "Try on a saved page…"): a page, and the facts of what the
 * reader read from it then (its title, how many headings, pictures, links,
 * tables and chapters, how long its text is, and whether it was read at
 * all). After a new importer, or a change of the file (or of the shipped
 * file it builds on), the app tries the file on every kept page again,
 * offline, and says which no longer read the same. The facts are cheap and
 * plain on purpose: a change in them is worth a look, and the person
 * accepts the new result when it is right.
 *
 * An importer may come with checks of its own shipped files
 * (`ImporterSites.checks`): pages made up for the purpose, never a real
 * site's. Pure: nothing is read or kept here.
 */

import type { SiteTrial } from './siteTrial';

/** How long a page's text is, in bands: a change within a band is not worth a word. */
export const TEXT_BANDS = ['none', 'short', 'medium', 'long', 'very long'] as const;
export type TextBand = (typeof TEXT_BANDS)[number];

/** The band of a text of `chars` characters. */
export function textBandOf(chars: number): TextBand {
  if (chars <= 0) return 'none';
  if (chars < 500) return 'short';
  if (chars < 5_000) return 'medium';
  if (chars < 50_000) return 'long';
  return 'very long';
}

/** What a file read from one page, as a check keeps it. */
export interface CheckFacts {
  /** The page was read: a part, or one of the importer's readers, read it. */
  read: boolean;
  /** The part that read it (from 0), or null. */
  part: number | null;
  title: string;
  headings: number;
  pictures: number;
  links: number;
  tables: number;
  chapters: number;
  /** Entries of the contents the page shows. */
  contents: number;
  /** How long the text is (see {@link textBandOf}). */
  text: TextBand;
}

/** The names of the facts, as the details of a check say them. */
export const CHECK_FACT_NAMES: Record<keyof CheckFacts, string> = {
  read: 'Read',
  part: 'Part',
  title: 'Title',
  headings: 'Headings',
  pictures: 'Pictures',
  links: 'Links',
  tables: 'Tables',
  chapters: 'Chapters',
  contents: 'Contents entries',
  text: 'Text length',
};

/** Links of a trial's page text, written `[words](address)`, without pictures (`![…](…)`). */
const LINK = /(?<!!)\[[^\]\n]*\]\([^)\s]+\)/gu;

/**
 * The facts of a trial (see {@link CheckFacts}); a page the file could not
 * be tried on at all (no trial) reads as nothing.
 */
export function checkFactsOf(trial: SiteTrial | null): CheckFacts {
  if (!trial) {
    return {
      read: false,
      part: null,
      title: '',
      headings: 0,
      pictures: 0,
      links: 0,
      tables: 0,
      chapters: 0,
      contents: 0,
      text: 'none',
    };
  }
  const text = trial.page ?? trial.text ?? '';
  return {
    read: trial.part !== null || trial.reader !== undefined,
    part: trial.part,
    title: (trial.title ?? '').trim().slice(0, 200),
    headings: trial.headings,
    pictures: trial.pictures,
    links: trial.page ? (trial.page.match(LINK)?.length ?? 0) : 0,
    tables: trial.tables,
    chapters: trial.chapters,
    contents: trial.contents?.count ?? 0,
    text: textBandOf(text.trim().length),
  };
}

/** A fact's value in words. */
export function factInWords(name: keyof CheckFacts, value: unknown): string {
  if (name === 'read') return value === true ? 'Yes' : 'No';
  if (name === 'part') return typeof value === 'number' ? `Part ${value + 1}` : 'None';
  if (name === 'title') return typeof value === 'string' && value ? `“${value}”` : 'None';
  if (name === 'text') return typeof value === 'string' ? value : 'none';
  return typeof value === 'number' ? value.toLocaleString('en') : String(value);
}

/** One fact that reads differently now. */
export interface CheckDifference {
  fact: keyof CheckFacts;
  /** Its name, as the details say it. */
  name: string;
  expected: string;
  now: string;
}

/** The facts that differ between what a check expects and what the page reads as now, in words. */
export function checkDifferences(expected: CheckFacts, now: CheckFacts): CheckDifference[] {
  return (Object.keys(CHECK_FACT_NAMES) as (keyof CheckFacts)[]).flatMap((fact) =>
    expected[fact] === now[fact]
      ? []
      : [
          {
            fact,
            name: CHECK_FACT_NAMES[fact],
            expected: factInWords(fact, expected[fact]),
            now: factInWords(fact, now[fact]),
          },
        ],
  );
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1_000_000;

/** Facts as a check keeps them, read tolerantly; null for a value that is not facts. */
export function checkFactsFrom(value: unknown): CheckFacts | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const given = value as Record<string, unknown>;
  const counts = ['headings', 'pictures', 'links', 'tables', 'chapters', 'contents'] as const;
  if (typeof given.read !== 'boolean' || !counts.every((name) => isCount(given[name]))) {
    return null;
  }
  return {
    read: given.read,
    part: isCount(given.part) ? given.part : null,
    title: typeof given.title === 'string' ? given.title.slice(0, 200) : '',
    headings: given.headings as number,
    pictures: given.pictures as number,
    links: given.links as number,
    tables: given.tables as number,
    chapters: given.chapters as number,
    contents: given.contents as number,
    text: TEXT_BANDS.includes(given.text as TextBand) ? (given.text as TextBand) : 'none',
  };
}

// ---------------------------------------------------------------------------
// Checks an importer comes with

/** Checks an importer may come with, and the largest page of one. */
export const MAX_SHIPPED_CHECKS = 200;
export const MAX_SHIPPED_CHECK_PAGE = 2 * 1024 * 1024;

/**
 * A check an importer comes with for one of its shipped files
 * (`ImporterSites.checks`): a page made up for the purpose, never a page of
 * a real site, and what the file reads from it.
 */
export interface ShippedSiteCheck {
  /** The name of the shipped file it checks, as in `ImporterSites.files`. */
  file: string;
  /** A name for the page, such as `lantern-wiki-welcome.html`. */
  name: string;
  /** The address it stands for. */
  address: string;
  /** The page's HTML; for a map's data file, empty with {@link data}. */
  html: string;
  /** The text of a map's data file, for a check of a map part. */
  data?: string;
  /** What the file reads from it. */
  expected: CheckFacts;
}

/** The checks an importer comes with, in bounds: those of another form are left out. */
export function shippedChecksOf(value: unknown): ShippedSiteCheck[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_SHIPPED_CHECKS).flatMap((item: unknown) => {
    if (typeof item !== 'object' || item === null) return [];
    const given = item as Record<string, unknown>;
    const expected = checkFactsFrom(given.expected);
    const text = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;
    if (
      !expected ||
      !text(given.file, 200) ||
      !text(given.name, 200) ||
      !text(given.address, 2048) ||
      !text(given.html, MAX_SHIPPED_CHECK_PAGE) ||
      (given.data !== undefined && !text(given.data, MAX_SHIPPED_CHECK_PAGE))
    ) {
      return [];
    }
    return [
      {
        file: given.file as string,
        name: given.name as string,
        address: given.address as string,
        html: given.html as string,
        ...(typeof given.data === 'string' ? { data: given.data } : {}),
        expected,
      },
    ];
  });
}
