/**
 * A file of the person's that builds on a shipped file (version 1.3 of the
 * site rules format): it names the shipped file it builds on (`buildsOn`,
 * the shipped file's key, `site:<id>` or `reader:<name>`) and holds only the
 * settings it changes (`changes`). Each time the files are read, the app
 * lays those changes over the shipped file the importers come with now, so
 * a newer shipped file's fixes reach the person with their changes on top,
 * where a full copy of the shipped file would hide them.
 *
 * How changes are laid over the shipped file:
 *
 * - an object merges by key: a key the changes do not name keeps the
 *   shipped value, a key they name takes theirs (merged again where both
 *   are objects);
 * - a list and a single value replace the shipped one whole;
 * - `null` removes the shipped value (the format uses `null` for nothing
 *   else);
 * - `minor` among the changes is the minor version of the full file they
 *   make, where it is not the shipped file's (the file's own `minor`, 3 or
 *   more, is that of the file of changes);
 * - `parts`, a list in a full file, is an object here keyed by the part's
 *   place in the shipped file, from `"0"`: each entry merges into that part
 *   (`null` removes the part), and the place just after the shipped file's
 *   last part adds one.
 *
 * The file laid over is then checked as a full file is (`checkSiteRules`),
 * strictly: a change that makes a wrong file, or names a field the format
 * does not have, refuses the whole file. When the importers no longer come
 * with the shipped file it builds on, the file is not read at all: half a
 * file never reads a site. A full copy (`site` and `parts`) is read as
 * before. Pure: nothing is read or kept here.
 */

import { z } from 'zod';
import {
  MAX_SITE_PARTS,
  READER_DEFAULTS_SUFFIX,
  SITE_RULES_FORMAT,
  SITE_RULES_SUFFIX,
  SITE_RULES_VERSION,
  SITE_ID_PATTERN,
  READER_NAME_PATTERN,
  MAX_SITE_RULES_BYTES,
  MAX_SITE_RULES_PROBLEMS,
  checkAgainst,
  checkSiteRules,
  fieldPath,
  parseSiteRules,
  siteRulesFormatProblem,
  type SiteRules,
  type SiteRulesProblem,
} from './siteRules';

/** The minor version that brought files of changes: such a file says `"minor": 3` or more. */
export const CHANGES_MINOR = 3;

/** How deep the changes of a file may go, objects within objects. */
export const MAX_CHANGES_DEPTH = 16;

/** The key of a shipped file a file of changes builds on: `site:<id>` or `reader:<name>`. */
export function buildsOnProblem(key: string): string | null {
  const site = /^site:(.+)$/u.exec(key)?.[1];
  if (site !== undefined) {
    return SITE_ID_PATTERN.test(site)
      ? null
      : 'must be site: and the id of the shipped file, 3 to 40 of a-z, 0-9 and -';
  }
  const reader = /^reader:(.+)$/u.exec(key)?.[1];
  if (reader !== undefined) {
    return READER_NAME_PATTERN.test(reader) && reader.length <= 40
      ? null
      : 'must be reader: and the name of a reader, such as reader:mediawiki';
  }
  return 'must be the key of a shipped file: site: and its site id (such as site:lantern-wiki), or reader: and the reader’s name';
}

const objectOrNull = z.union([z.record(z.string(), z.unknown()), z.null()]);

const madeOnSchema = z.strictObject({
  /** The version of the importer whose shipped file the changes were made against. */
  version: z.string().min(1).max(40),
  /** The mark of that shipped file's contents (see {@link shippedMark}). */
  mark: z.string().regex(/^[0-9a-f]{16}$/u, 'must be 16 of 0-9 and a-f, as the app writes it'),
});

const changesSchema = z.strictObject({
  site: z.record(z.string(), z.unknown()).optional(),
  parts: z
    .record(
      z.string().regex(/^(?:0|[1-9][0-9]?)$/u, 'must be the place of a part, from 0'),
      objectOrNull,
    )
    .optional(),
  readerDefaults: z.record(z.string(), z.unknown()).optional(),
  find: objectOrNull.optional(),
  notes: z.union([z.string().min(1).max(2000), z.null()]).optional(),
  /** The minor version of the full file the changes make, where it is not the shipped file's. */
  minor: z.union([z.int().min(0).max(999), z.null()]).optional(),
});

/** A file of the person's that builds on a shipped file, as the JSON Schema describes it. */
export const siteRulesChangesSchema = z.strictObject({
  format: z.literal(SITE_RULES_FORMAT),
  version: z.literal(SITE_RULES_VERSION),
  minor: z.int().min(CHANGES_MINOR).max(999),
  buildsOn: z.string().superRefine((value, ctx) => {
    const problem = buildsOnProblem(value);
    if (problem) ctx.addIssue({ code: 'custom', message: problem, input: value });
  }),
  madeOn: madeOnSchema.optional(),
  changes: changesSchema,
  notes: z.string().min(1).max(2000).optional(),
});

export type SiteRulesChanges = z.infer<typeof siteRulesChangesSchema>;
export type SiteRulesChangeSet = SiteRulesChanges['changes'];

/** Whether a value is a file of changes: an object with `buildsOn`. */
export const isChangesFile = (value: unknown): boolean =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.hasOwn(value, 'buildsOn');

/** The name a file of changes is kept under: that of a full copy of the file it builds on. */
export function changesFileName(buildsOn: string): string {
  const site = /^site:(.+)$/u.exec(buildsOn)?.[1];
  if (site) return `${site}${SITE_RULES_SUFFIX}`;
  return `${buildsOn.replace(/^reader:/u, '')}${READER_DEFAULTS_SUFFIX}`;
}

/**
 * The JSON Schema of a file of changes: what
 * `site-rules/atlas-site-rules-changes.schema.json` holds (a test keeps the
 * two the same).
 */
export function siteRulesChangesJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(siteRulesChangesSchema, {
    target: 'draft-2020-12',
    io: 'input',
  });
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'atlas-site-rules-changes.schema.json',
    title: 'Atlas site rules file of changes',
    description:
      'A file of the person’s that builds on a shipped site rules file (buildsOn) and holds only the settings it changes (changes), format version 1.3. The changes laid over the shipped file must make a file that atlas-site-rules.schema.json and the app’s checks accept. See atlas-site-rules.md, “Your changes on top of a shipped file”.',
    ...Object.fromEntries(Object.entries(schema).filter(([key]) => key !== '$schema')),
  };
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** How deep a value goes, objects and lists within each other. */
const depthOf = (value: unknown): number =>
  Array.isArray(value)
    ? 1 + Math.max(0, ...value.map(depthOf))
    : isObject(value)
      ? 1 + Math.max(0, ...Object.values(value).map(depthOf))
      : 0;

/** The result of checking a file of changes on its own (without the shipped file). */
export type SiteRulesChangesCheck =
  { ok: true; changes: SiteRulesChanges } | { ok: false; problems: SiteRulesProblem[] };

/**
 * Checks a value as a file of changes on its own: its form, the shape of
 * its changes for the shipped file it names (a site file's `site`, `parts`,
 * `find` and `notes`, or a reader's defaults' `readerDefaults`, `find` and
 * `notes`), and that it changes neither the site's id nor the reader's name,
 * which name the shipped file. What the changes set is checked once they
 * are laid over the shipped file ({@link checkOwnSiteRules}). Never throws.
 */
export function checkChangesFile(value: unknown): SiteRulesChangesCheck {
  const fail = (problems: SiteRulesProblem[]): SiteRulesChangesCheck => ({
    ok: false,
    problems: problems.slice(0, MAX_SITE_RULES_PROBLEMS),
  });
  if (!isObject(value)) {
    return fail([{ field: '', message: 'must be one JSON object, written between { and }' }]);
  }
  const wrongFormat = siteRulesFormatProblem(value);
  if (wrongFormat) return fail([wrongFormat]);
  if (typeof value.minor !== 'number' || value.minor < CHANGES_MINOR) {
    return fail([
      {
        field: 'minor',
        message: `must be ${CHANGES_MINOR} or more: a file that builds on a shipped file uses version 1.${CHANGES_MINOR} of the format, so it says "minor": ${CHANGES_MINOR}`,
      },
    ]);
  }
  const checked = checkAgainst(siteRulesChangesSchema, value, []);
  if (!checked.value) return fail(checked.problems);
  const file = checked.value;
  const { changes } = file;
  const problems: SiteRulesProblem[] = [];
  const reader = file.buildsOn.startsWith('reader:');
  const wrongFor = (key: string, what: string) => {
    if (Object.hasOwn(changes, key)) {
      problems.push({
        field: `changes.${key}`,
        message: `is for ${what}, and this file builds on ${reader ? 'the defaults of a reader' : 'a site file'} (${file.buildsOn})`,
      });
    }
  };
  if (reader) {
    wrongFor('site', 'a site file');
    wrongFor('parts', 'a site file');
    if (changes.readerDefaults && Object.hasOwn(changes.readerDefaults, 'reader')) {
      problems.push({
        field: 'changes.readerDefaults.reader',
        message: 'cannot change: the reader names the shipped file this file builds on',
      });
    }
  } else {
    wrongFor('readerDefaults', 'the defaults of a reader');
    if (changes.site && Object.hasOwn(changes.site, 'id')) {
      problems.push({
        field: 'changes.site.id',
        message: 'cannot change: the id names the shipped file this file builds on',
      });
    }
  }
  if (changes.parts && Object.keys(changes.parts).some((key) => Number(key) >= MAX_SITE_PARTS)) {
    problems.push({
      field: 'changes.parts',
      message: `names a part past the last a file may have: a file has at most ${MAX_SITE_PARTS} parts, numbered from 0`,
    });
  }
  if (depthOf(changes) > MAX_CHANGES_DEPTH) {
    problems.push({ field: 'changes', message: 'goes deeper than any field of the format' });
  }
  return problems.length > 0 ? fail(problems) : { ok: true, changes: file };
}

// ---------------------------------------------------------------------------
// Laying changes over a shipped file

/** A plain copy of a JSON value, with every `null` of an object taken out (there is nothing to remove). */
function withoutNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNulls);
  if (isObject(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== null)
        .map(([key, item]) => [key, withoutNulls(item)]),
    );
  }
  return value;
}

/** `change` laid over `base`: objects merge by key, `null` removes, anything else replaces. */
function laid(base: unknown, change: unknown): unknown {
  if (isObject(base) && isObject(change)) {
    const out: Record<string, unknown> = { ...base };
    for (const [key, item] of Object.entries(change)) {
      if (item === null) Reflect.deleteProperty(out, key);
      else out[key] = Object.hasOwn(base, key) ? laid(base[key], item) : withoutNulls(item);
    }
    return out;
  }
  return withoutNulls(change);
}

/** What laying changes over a shipped file made: the full file's JSON value, or why not. */
export type LaidChanges =
  { ok: true; value: Record<string, unknown> } | { ok: false; problems: SiteRulesProblem[] };

/**
 * The changes of `file` laid over `shipped`, the JSON value of the shipped
 * file it builds on, as the module's description says: the full file's
 * JSON value, not yet checked, with the shipped file's `minor` unless the
 * changes give another. Why not, when a change of `parts` names a place
 * the shipped file has no part at, but the one just after its last.
 */
export function layChanges(shipped: unknown, file: SiteRulesChanges): LaidChanges {
  if (!isObject(shipped)) {
    return {
      ok: false,
      problems: [{ field: 'buildsOn', message: 'names a file that is not one' }],
    };
  }
  const { parts: partChanges, ...rest } = file.changes;
  const value = laid(structuredClone(shipped), rest) as Record<string, unknown>;
  if (partChanges) {
    const parts = Array.isArray(shipped.parts) ? [...(shipped.parts as unknown[])] : [];
    const removed = new Set<number>();
    const added: unknown[] = [];
    const problems: SiteRulesProblem[] = [];
    const places = Object.keys(partChanges)
      .map(Number)
      .sort((a, b) => a - b);
    for (const place of places) {
      const change = partChanges[String(place)];
      if (place < parts.length) {
        if (change === null) removed.add(place);
        else parts[place] = laid(parts[place], change);
      } else if (place === parts.length + added.length && change !== null && change !== undefined) {
        added.push(withoutNulls(change));
      } else if (change !== null) {
        problems.push({
          field: `changes.parts.${place}`,
          message: `names part ${place + 1}, and the shipped file has ${parts.length} part${parts.length === 1 ? '' : 's'}: a part added is numbered ${parts.length + added.length}`,
        });
      }
    }
    if (problems.length > 0) return { ok: false, problems };
    value.parts = [...parts.filter((_, index) => !removed.has(index)), ...added];
  }
  if (!Object.hasOwn(value, 'minor') || Object.hasOwn(shipped, 'minor')) {
    return { ok: true, value };
  }
  // A `minor` the shipped file did not have follows `version`, as files write it.
  const ordered: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === 'minor') continue;
    ordered[key] = item;
    if (key === 'version') ordered.minor = value.minor;
  }
  return { ok: true, value: ordered };
}

/** Whether two JSON values are the same, whatever the order of an object's keys. */
function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => same(item, b[index]))
    );
  }
  if (isObject(a) || isObject(b)) {
    if (!isObject(a) || !isObject(b)) return false;
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]))
    );
  }
  return a === b;
}

/** What changes `edited` from `base`, by key: objects compared key by key, anything else whole. */
function differences(base: unknown, edited: unknown): unknown {
  if (!isObject(base) || !isObject(edited)) return edited;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(edited)) {
    if (!Object.hasOwn(base, key)) out[key] = item;
    else if (!same(base[key], item)) {
      out[key] = isObject(base[key]) && isObject(item) ? differences(base[key], item) : item;
    }
  }
  for (const key of Object.keys(base)) {
    if (!Object.hasOwn(edited, key)) out[key] = null;
  }
  return out;
}

/** The fields of a file that are no setting and never change: the format and its version. */
const HEAD = new Set(['format', 'version']);

/**
 * The changes that make `edited` (a full file's JSON value) from `shipped`
 * (the shipped file's): only what differs, as {@link layChanges} lays them
 * back, so that `layChanges(shipped, …)` gives `edited` again, but for the
 * order of keys. Empty when they are the same.
 */
export function changesBetween(shipped: unknown, edited: unknown): SiteRulesChangeSet {
  const base = isObject(shipped) ? shipped : {};
  const now = isObject(edited) ? edited : {};
  const out: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(base), ...Object.keys(now)]);
  for (const key of keys) {
    if (HEAD.has(key) || key === 'parts') continue;
    if (!Object.hasOwn(now, key)) out[key] = null;
    else if (!Object.hasOwn(base, key)) out[key] = now[key];
    else if (!same(base[key], now[key])) out[key] = differences(base[key], now[key]);
  }
  const shippedParts = Array.isArray(base.parts) ? (base.parts as unknown[]) : [];
  const parts = Array.isArray(now.parts) ? (now.parts as unknown[]) : shippedParts;
  const partChanges: Record<string, unknown> = {};
  for (let place = 0; place < Math.max(parts.length, shippedParts.length); place++) {
    if (place >= parts.length) partChanges[String(place)] = null;
    else if (place >= shippedParts.length) partChanges[String(place)] = parts[place];
    else if (!same(shippedParts[place], parts[place])) {
      partChanges[String(place)] = differences(shippedParts[place], parts[place]);
    }
  }
  if (Object.keys(partChanges).length > 0) out.parts = partChanges;
  return out;
}

/**
 * Each setting the changes set or remove, by its field in a full file
 * (`parts[0].reading.pauseMs`), in their order: a field is a leaf of the
 * changes, or a whole value that replaces (a list, a new object).
 */
export function changedFields(changes: SiteRulesChangeSet): { field: string; removed: boolean }[] {
  const out: { field: string; removed: boolean }[] = [];
  const walk = (value: unknown, path: PropertyKey[]) => {
    if (value === null) {
      out.push({ field: fieldPath(path), removed: true });
      return;
    }
    if (isObject(value) && Object.keys(value).length > 0) {
      for (const [key, item] of Object.entries(value)) walk(item, [...path, key]);
      return;
    }
    out.push({ field: fieldPath(path), removed: false });
  };
  for (const [key, value] of Object.entries(changes)) {
    if (key === 'parts' && isObject(value)) {
      for (const [place, part] of Object.entries(value)) walk(part, ['parts', Number(place)]);
    } else walk(value, [key]);
  }
  return out;
}

/**
 * A short mark of a shipped file's contents (16 hex digits), the same for
 * the same JSON value whatever the order of its keys: a file of changes
 * notes the mark of the file it was made against (`madeOn.mark`), so the
 * app can say when the shipped file changed under it.
 */
export function shippedMark(value: unknown): string {
  const canonical = (item: unknown): string => {
    if (Array.isArray(item)) return `[${item.map(canonical).join(',')}]`;
    if (isObject(item)) {
      return `{${Object.keys(item)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${canonical(item[key])}`)
        .join(',')}}`;
    }
    return item === undefined ? 'null' : JSON.stringify(item);
  };
  const text = canonical(value);
  // Two 32-bit FNV-1a hashes with different starts: a mark, not a seal.
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b ^ code, 0x01000193 ^ 0x2f) >>> 0;
  }
  return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`;
}

/**
 * The text of a file of changes, laid out with two spaces: `minor` at least
 * 1.3's (and the full file's, where the changes give a later one), `buildsOn` the
 * shipped file's key, `madeOn` the version and mark of the shipped file
 * the changes were made against, its notes when it has some.
 */
export function changesFileText(file: {
  buildsOn: string;
  changes: SiteRulesChangeSet;
  madeOn?: { version: string; mark: string };
  notes?: string;
}): string {
  const value = {
    format: SITE_RULES_FORMAT,
    version: SITE_RULES_VERSION,
    // A file that makes a full file of a later minor version says so too.
    minor: Math.max(CHANGES_MINOR, file.changes.minor ?? 0),
    buildsOn: file.buildsOn,
    ...(file.madeOn ? { madeOn: file.madeOn } : {}),
    changes: file.changes,
    ...(file.notes ? { notes: file.notes } : {}),
  };
  return `${JSON.stringify(value, null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// Reading a file of the person's of either shape

/** The shipped file a file of changes builds on, as an importer comes with it. */
export interface ShippedBase {
  /** Its file name. */
  name: string;
  /** Its JSON value, as the importer gives it. */
  value: unknown;
  /** The version of the importer that comes with it. */
  version: string;
}

/** What checking a file of the person's found. */
export type OwnSiteRulesCheck =
  | {
      ok: true;
      rules: SiteRules;
      /** For a file of changes: the file, and the shipped file it was laid over. */
      changes?: { file: SiteRulesChanges; base: ShippedBase; value: Record<string, unknown> };
    }
  | {
      ok: false;
      problems: SiteRulesProblem[];
      /** For a file of changes whose shipped file is gone: its key. */
      missing?: string;
      /** For a file of changes whose own form is right: the file. */
      changes?: SiteRulesChanges;
    };

/**
 * Checks a file of the person's of either shape: a full file as
 * `checkSiteRules` does, or a file of changes laid over the shipped file it
 * builds on (`shippedOf` its key: null when no importer comes with it, and
 * the file is then not read at all) and checked as a full file is. Never
 * throws.
 */
export function checkOwnSiteRules(
  value: unknown,
  shippedOf: (key: string) => ShippedBase | null,
): OwnSiteRulesCheck {
  if (!isChangesFile(value)) return checkSiteRules(value);
  const checked = checkChangesFile(value);
  if (!checked.ok) return checked;
  const file = checked.changes;
  const base = shippedOf(file.buildsOn);
  if (!base) {
    return {
      ok: false,
      missing: file.buildsOn,
      changes: file,
      problems: [
        {
          field: 'buildsOn',
          message: `names the shipped file ${changesFileName(file.buildsOn)}, and no importer of this app comes with it now. This file holds only changes, so it is not read at all: remove it, or put a full file for the site in its place`,
        },
      ],
    };
  }
  const merged = layChanges(base.value, file);
  if (!merged.ok) return { ...merged, changes: file };
  const full = checkSiteRules(merged.value);
  if (!full.ok) {
    return {
      ok: false,
      changes: file,
      problems: full.problems.map((problem) => ({
        field: problem.field,
        message: `${problem.message.replace(/[.!?]$/u, '')} (with your changes laid over the shipped file ${base.name})`,
      })),
    };
  }
  return { ok: true, rules: full.rules, changes: { file, base, value: merged.value } };
}

/**
 * Reads the text of a file of the person's (see {@link checkOwnSiteRules}):
 * a full file as `parseSiteRules` reads one, or a file of changes, at most
 * `MAX_SITE_RULES_BYTES` as well.
 */
export function parseOwnSiteRules(
  text: string,
  shippedOf: (key: string) => ShippedBase | null,
): OwnSiteRulesCheck {
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/u, ''));
  } catch {
    // Not JSON: said as for any file, with where it stops being JSON.
    return parseSiteRules(text);
  }
  if (!isChangesFile(value)) return parseSiteRules(text);
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > MAX_SITE_RULES_BYTES) return parseSiteRules(text);
  return checkOwnSiteRules(value, shippedOf);
}
