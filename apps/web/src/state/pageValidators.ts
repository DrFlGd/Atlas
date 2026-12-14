import { pageKey, pageRevisionOf, type PageRevision } from '@atlas/importer-api';
import { SETTINGS, progressStore } from './services';

/**
 * What a site said of each page of a wiki when it was last read, for
 * "Check for changes" on an import (see `importChanges.ts`): its `ETag`
 * and `Last-Modified` (sent back so that a page that has not changed is
 * answered 304), its revision where its importer reads one (a MediaWiki
 * wiki's revision id), and a hash of its text, to compare a page read
 * again in full. Kept per importer in the app's settings, a record per
 * page by its page key (`wikiPageMarks:<importer id>:<page key>`), which
 * stay on this device and are never exported; nothing of it is in a pack.
 *
 * During a session they are written every few seconds rather than after
 * every page ({@link MARKS_WRITE_MS}); {@link flushPageMarks} writes them
 * at once, at the end of a session.
 */

/** What is kept of one page. */
export interface PageMark {
  /** The address the page was asked under. */
  url: string;
  /** When it was read (ISO time). */
  at: string;
  etag?: string;
  lastModified?: string;
  revision?: string;
  /** When its revision was made, as the site said (ISO time). */
  changedAt?: string;
  /** When anything shown on it last changed, as the site said (ISO time). */
  touched?: string;
  /** A hash of its text, as {@link pageHash} makes it. */
  hash?: string;
}

/** The most characters a value kept from a site's answer may have; a longer one is not kept. */
const MAX_VALUE_CHARS = 512;

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' && value.length <= MAX_VALUE_CHARS
    ? value
    : null;

/** A mark as it was kept, checked; null when it is not one. */
export function markOf(value: unknown): PageMark | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const url = text(record.url);
  const at = text(record.at);
  if (!url || !at) return null;
  const revision = pageRevisionOf(record);
  const etag = text(record.etag);
  const lastModified = text(record.lastModified);
  const hash = text(record.hash);
  return {
    url,
    at,
    ...(etag ? { etag } : {}),
    ...(lastModified ? { lastModified } : {}),
    ...(revision ?? {}),
    ...(hash ? { hash } : {}),
  };
}

/** The marks of an importer's pages kept now, by page key. Read from the settings each time. */
export async function loadPageMarks(importerId: string): Promise<Map<string, PageMark>> {
  const prefix = SETTINGS.wikiPageMarksOf(importerId);
  const kept = await progressStore()
    .listSettings(prefix)
    .catch((): { key: string; value: unknown }[] => []);
  const marks = new Map<string, PageMark>();
  for (const { key, value } of kept) {
    const mark = markOf(value);
    if (mark) marks.set(key.slice(prefix.length), mark);
  }
  // Those noted and not written yet are newer.
  for (const [key, mark] of waiting.get(importerId) ?? []) marks.set(key, mark);
  return marks;
}

/** Marks noted and not written yet, by importer, by page key. */
const waiting = new Map<string, Map<string, PageMark>>();
let timer: ReturnType<typeof setTimeout> | null = null;
/** Writes are made one after another. */
let writing: Promise<unknown> = Promise.resolve();

/** How often the marks noted during a session are written, at most. */
export const MARKS_WRITE_MS = 5_000;

/**
 * Notes what the site said of a page just read, to be written soon. What
 * is not given is not kept: a page whose site gives no `ETag` keeps none,
 * so the next check does not send an old one.
 */
export function notePageMark(
  importerId: string,
  mark: Omit<PageMark, 'at'> & { at?: string },
): void {
  const kept = markOf({ ...mark, at: mark.at ?? new Date().toISOString() });
  if (!kept) return;
  const byKey = waiting.get(importerId) ?? new Map<string, PageMark>();
  byKey.set(pageKey(kept.url), kept);
  waiting.set(importerId, byKey);
  timer ??= setTimeout(() => {
    void flushPageMarks();
  }, MARKS_WRITE_MS);
}

/** Writes the marks noted, now. */
export async function flushPageMarks(): Promise<void> {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  const all = [...waiting];
  waiting.clear();
  const entries = all.flatMap(([importerId, byKey]) =>
    [...byKey].map(([key, mark]) => ({
      key: SETTINGS.wikiPageMarks(importerId, key),
      value: mark,
    })),
  );
  if (entries.length === 0) return writing.then(() => undefined);
  writing = writing.then(() => progressStore().putSettings(entries)).catch(() => undefined);
  await writing;
}

/**
 * The text of a page as it is compared: without HTML comments (a wiki's
 * parser writes when it made the page into one, which changes each time)
 * and with runs of white space made one space.
 */
export function comparedText(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** A hash of a page's text as it is compared ({@link comparedText}): SHA-256, in hex. */
export async function pageHash(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(comparedText(text));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** What a revision adds to a mark. */
export const revisionFields = (revision: PageRevision | null): Partial<PageMark> =>
  revision ? { ...revision } : {};
