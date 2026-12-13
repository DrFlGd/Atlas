import {
  checkDifferences,
  checkFactsFrom,
  checkFactsOf,
  shippedChecksOf,
  shippedMark,
  type CheckDifference,
  type CheckFacts,
  type ShippedSiteCheck,
  type SiteRules,
} from '@atlas/importer-api';
import { create } from 'zustand';
import { desktop } from '../desktop';
import { notify } from './actions';
import {
  importersOfScreen,
  importersStamp,
  namesWithChecks,
  rulesOfKey,
  trialPageNow,
  tryRulesOn,
  useSites,
  type SiteEntry,
} from './siteRules';

/**
 * Saved pages kept as lasting checks of a site rules file ("Keep as a
 * check" on the card of "Try on a saved page…"; the facts are in
 * `siteChecks.ts` of `@atlas/importer-api`). The page is kept in the Sites
 * folder, beside the file, in a folder of its own (see `sites.rs` in the
 * shell), with an index, `checks.json`:
 *
 * ```json
 * { "format": "atlas-site-checks", "version": 1,
 *   "checks": [{ "id": 1, "page": "check-1.html", "name": "Welcome.html",
 *     "address": "https://wiki.example.net/wiki/Welcome", "data": false,
 *     "keptAt": "…", "expected": { …facts }, "tried": { "stamp": "…", "facts": { … } } }] }
 * ```
 *
 * The checks belong to the file's name, so they check whichever file of
 * that name is in force: the person's (a full copy, or their changes laid
 * over the shipped file), or the shipped file. Each time the Site rules
 * screen is shown, every check whose last try was made with other
 * importers (another version) or another file (its text, or the shipped
 * file under a file of changes) is tried again, offline: the page is only
 * handed to the importer as text, nothing is fetched. The screen says how
 * many read differently from what was kept, what differs, and lets the
 * person accept the new result. Checks an importer comes with for its
 * shipped files (made-up pages, `ImporterSites.checks`) are tried the same
 * way and shown beside them; they are the importer's, so they are never
 * written.
 */

const INDEX_FORMAT = 'atlas-site-checks';
const INDEX_VERSION = 1;
/** The most checks a file keeps (the shell refuses more). */
export const MAX_CHECKS = 20;

/** The last time a check was tried: with what, and what it read. */
interface Tried {
  /** The importers and the file it was tried with (see {@link stampOf}). */
  stamp: string;
  facts: CheckFacts;
  /** Why it could not be tried, when it could not. */
  problem?: string;
  at: string;
}

/** One check as the index keeps it. */
interface KeptCheck {
  id: number;
  /** Its page's name in the checks folder. */
  page: string;
  /** The saved page's own file name, as the person picked it. */
  name: string;
  address: string | null;
  /** A map's saved data file rather than a page. */
  data: boolean;
  keptAt: string;
  expected: CheckFacts;
  tried?: Tried;
}

interface ChecksIndex {
  checks: KeptCheck[];
}

/** One check as the screen shows it. */
export interface CheckView {
  /** Its id in the index, or `shipped:<n>` for a check an importer comes with. */
  id: string;
  /** The saved page's name. */
  name: string;
  address: string | null;
  shipped: boolean;
  expected: CheckFacts;
  /** What it reads as now; null until tried. */
  now: CheckFacts | null;
  problem: string | null;
  /** What reads differently now; empty when it reads the same. */
  differences: CheckDifference[];
}

/** The checks of one file name. */
export interface NameChecks {
  checks: CheckView[];
  /** Being tried now. */
  trying: boolean;
}

export const useSiteChecks = create<{
  byName: Record<string, NameChecks>;
  /** The file whose checks' details are open. */
  open: string | null;
}>(() => ({ byName: {}, open: null }));

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The index's text read tolerantly: a check of another form is left out. */
export function readChecksIndex(text: string | null): ChecksIndex {
  if (!text) return { checks: [] };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { checks: [] };
  }
  const given = value as { format?: unknown; version?: unknown; checks?: unknown };
  if (given.format !== INDEX_FORMAT || given.version !== INDEX_VERSION) return { checks: [] };
  const checks = (Array.isArray(given.checks) ? (given.checks as unknown[]) : []).flatMap(
    (item): KeptCheck[] => {
      const check = item as Record<string, unknown> | null;
      const expected = checkFactsFrom(check?.expected);
      if (
        !check ||
        !expected ||
        typeof check.id !== 'number' ||
        typeof check.page !== 'string' ||
        typeof check.name !== 'string'
      ) {
        return [];
      }
      const tried = check.tried as Record<string, unknown> | undefined;
      const triedFacts = checkFactsFrom(tried?.facts);
      return [
        {
          id: check.id,
          page: check.page,
          name: check.name,
          address: typeof check.address === 'string' ? check.address : null,
          data: check.data === true,
          keptAt: typeof check.keptAt === 'string' ? check.keptAt : '',
          expected,
          ...(tried && triedFacts && typeof tried.stamp === 'string'
            ? {
                tried: {
                  stamp: tried.stamp,
                  facts: triedFacts,
                  ...(typeof tried.problem === 'string' ? { problem: tried.problem } : {}),
                  at: typeof tried.at === 'string' ? tried.at : '',
                },
              }
            : {}),
        },
      ];
    },
  );
  return { checks };
}

/** The index as it is kept. */
export const checksIndexText = (index: ChecksIndex): string =>
  `${JSON.stringify({ format: INDEX_FORMAT, version: INDEX_VERSION, checks: index.checks }, null, 2)}\n`;

function sites() {
  if (!desktop) throw new Error('Only the desktop app keeps checks.');
  return desktop.sites;
}

/**
 * The file of a name that its checks are tried with: the person's file of
 * that name when it is switched on (or no shipped file is), else the
 * shipped file. Null when none can be read.
 */
export function entryForName(name: string, entries: readonly SiteEntry[]): SiteEntry | null {
  const of = entries.filter((entry) => entry.name === name && entry.readable);
  const own = of.find((entry) => entry.own);
  const shipped = of.find((entry) => !entry.own);
  if (own?.on) return own;
  if (shipped?.on) return shipped;
  return own ?? shipped ?? null;
}

/** What a check's try depends on: the importers and their versions, and the file's contents. */
const stampOf = (rules: SiteRules): string => `${importersStamp()}|${shippedMark(rules)}`;

const viewOf = (check: KeptCheck): CheckView => ({
  id: String(check.id),
  name: check.name,
  address: check.address,
  shipped: false,
  expected: check.expected,
  now: check.tried?.facts ?? null,
  problem: check.tried?.problem ?? null,
  differences: check.tried ? checkDifferences(check.expected, check.tried.facts) : [],
});

/** Tries `rules` on one page; the facts of what was read, or why not. */
async function factsOn(
  rules: SiteRules,
  page: { html: string; data?: string; address: string | null },
): Promise<{ facts: CheckFacts; problem?: string }> {
  const tried = await tryRulesOn(rules, page);
  return 'result' in tried
    ? { facts: checkFactsOf(tried.result) }
    : { facts: checkFactsOf(null), problem: tried.problem };
}

/** The checks an importer comes with for the shipped file `name`. */
function shippedChecksFor(name: string): ShippedSiteCheck[] {
  return importersOfScreen().flatMap((importer) =>
    shippedChecksOf(importer.sites?.checks).filter((check) => check.file === name),
  );
}

/** Shipped checks tried, by stamp and name: they are tried again only when the stamp changes. */
const shippedTried = new Map<string, CheckView[]>();

const setName = (name: string, patch: Partial<NameChecks>) => {
  useSiteChecks.setState((s) => ({
    byName: {
      ...s.byName,
      [name]: { checks: [], trying: false, ...s.byName[name], ...patch },
    },
  }));
};

/**
 * Tries the checks of the file `name` again where their last try was made
 * with other importers or another file, or all of them with `force`
 * ("Try all checks now"), and keeps what each reads as now. Offline: each
 * page is handed to the importer as text.
 */
export async function tryChecks(
  name: string,
  entries: readonly SiteEntry[],
  force = false,
): Promise<void> {
  const entry = entryForName(name, entries);
  const rules = entry ? await rulesOfKey(entry.key).catch(() => null) : null;
  let index: ChecksIndex;
  try {
    index = readChecksIndex(await sites().checks(name));
  } catch {
    index = { checks: [] };
  }
  const shipped = shippedChecksFor(name);
  if (index.checks.length === 0 && shipped.length === 0) {
    setName(name, { checks: [], trying: false });
    return;
  }
  setName(name, { checks: index.checks.map(viewOf), trying: true });
  const stamp = rules ? stampOf(rules) : 'none';
  let changed = false;
  for (const check of index.checks) {
    if (!force && check.tried?.stamp === stamp) continue;
    let outcome: { facts: CheckFacts; problem?: string };
    if (!rules) {
      outcome = {
        facts: checkFactsOf(null),
        problem: 'No file of this name can be read, so the check cannot be tried.',
      };
    } else {
      try {
        const text = await sites().checkPage(name, check.page);
        outcome = await factsOn(rules, {
          html: check.data ? '' : text,
          ...(check.data ? { data: text } : {}),
          address: check.address,
        });
      } catch (error) {
        outcome = { facts: checkFactsOf(null), problem: errorText(error) };
      }
    }
    check.tried = { stamp, ...outcome, at: new Date().toISOString() };
    changed = true;
  }
  if (changed) {
    try {
      await sites().keepChecks(name, checksIndexText(index), null, []);
    } catch (error) {
      console.error(error);
    }
  }
  // The checks the importer comes with: tried again only when the importers or the file change.
  const shippedKey = `${stamp} ${name}`;
  let shippedViews = force ? undefined : shippedTried.get(shippedKey);
  if (!shippedViews) {
    shippedViews = [];
    for (const [n, check] of shipped.entries()) {
      const outcome = rules
        ? await factsOn(rules, {
            html: check.html,
            ...(check.data === undefined ? {} : { data: check.data }),
            address: check.address,
          })
        : { facts: checkFactsOf(null), problem: 'No file of this name can be read.' };
      shippedViews.push({
        id: `shipped:${n}`,
        name: check.name,
        address: check.address,
        shipped: true,
        expected: check.expected,
        now: outcome.facts,
        problem: outcome.problem ?? null,
        differences: checkDifferences(check.expected, outcome.facts),
      });
    }
    shippedTried.set(shippedKey, shippedViews);
  }
  setName(name, { checks: [...index.checks.map(viewOf), ...shippedViews], trying: false });
}

/** Tries the checks of every file that has some, as the Site rules screen is shown. */
export async function tryAllChecks(entries: readonly SiteEntry[], force = false): Promise<void> {
  if (!__ATLAS_DOWNLOADS__ || !desktop) return;
  let names: string[];
  try {
    names = await namesWithChecks();
  } catch {
    names = [];
  }
  const shippedNames = importersOfScreen().flatMap((importer) =>
    shippedChecksOf(importer.sites?.checks).map((check) => check.file),
  );
  for (const name of new Set([...names, ...shippedNames])) {
    await tryChecks(name, entries, force);
  }
}

/** The next page name in a checks folder for a new check. */
const nextId = (index: ChecksIndex) => Math.max(0, ...index.checks.map((check) => check.id)) + 1;

/**
 * "Keep as a check": the page on the card of "Try on a saved page…" of
 * `entry` is kept beside the file of that name, with what it read now as
 * what it is expected to read.
 */
export async function keepAsCheck(entry: Pick<SiteEntry, 'key' | 'name'>): Promise<boolean> {
  const tried = trialPageNow(entry.key);
  const trying = useSites.getState().trying;
  if (!tried || trying?.key !== entry.key || !trying.result) return false;
  const facts = checkFactsOf(trying.result);
  try {
    const index = readChecksIndex(await sites().checks(entry.name));
    if (index.checks.length >= MAX_CHECKS) {
      notify(`${entry.name} keeps at most ${MAX_CHECKS} checks. Remove one first.`, 'error');
      return false;
    }
    const id = nextId(index);
    const data = tried.data !== undefined;
    const page = `check-${id}.${data ? 'json' : 'html'}`;
    const rules = await rulesOfKey(entry.key);
    const now = new Date().toISOString();
    index.checks.push({
      id,
      page,
      name: tried.name,
      address: data ? null : tried.address,
      data,
      keptAt: now,
      expected: facts,
      ...(rules ? { tried: { stamp: stampOf(rules), facts, at: now } } : {}),
    });
    await sites().keepChecks(
      entry.name,
      checksIndexText(index),
      { page, text: tried.data ?? tried.html },
      [],
    );
    notify(`Kept ${tried.name} as a check of ${entry.name}.`);
  } catch (error) {
    notify(`Could not keep the check: ${errorText(error)}`, 'error');
    return false;
  }
  await tryChecks(entry.name, useSites.getState().entries);
  return true;
}

/** Changes the index of the checks of `name` and keeps it. */
async function changeIndex(
  name: string,
  change: (index: ChecksIndex) => ChecksIndex,
): Promise<void> {
  try {
    const index = change(readChecksIndex(await sites().checks(name)));
    await sites().keepChecks(name, checksIndexText(index), null, []);
  } catch (error) {
    notify(`Could not change the checks: ${errorText(error)}`, 'error');
  }
  await tryChecks(name, useSites.getState().entries);
}

/** "Accept the new result": what the page reads as now is what the check expects from now on. */
export async function acceptCheck(name: string, id: string): Promise<void> {
  await changeIndex(name, (index) => ({
    checks: index.checks.map((check) =>
      String(check.id) === id && check.tried ? { ...check, expected: check.tried.facts } : check,
    ),
  }));
}

/** "Remove the check": its page goes too; the last one takes the checks folder away. */
export async function removeCheck(name: string, id: string): Promise<void> {
  try {
    const index = readChecksIndex(await sites().checks(name));
    const gone = index.checks.find((check) => String(check.id) === id);
    const rest = index.checks.filter((check) => check !== gone);
    await sites().keepChecks(
      name,
      rest.length > 0 ? checksIndexText({ checks: rest }) : null,
      null,
      gone ? [gone.page] : [],
    );
  } catch (error) {
    notify(`Could not remove the check: ${errorText(error)}`, 'error');
  }
  await tryChecks(name, useSites.getState().entries);
}

/** Opens or closes the details of the checks of a file. */
export function showCheckDetails(name: string | null): void {
  useSiteChecks.setState({ open: name });
}

/** "2 of 5 checks read differently", or that all read the same; null for a file with none. */
export function checksSummary(checks: NameChecks | undefined): string | null {
  if (!checks || checks.checks.length === 0) return null;
  const total = checks.checks.length;
  const tried = checks.checks.filter((check) => check.now !== null);
  const differ = tried.filter((check) => check.differences.length > 0).length;
  const word = total === 1 ? 'check' : 'checks';
  if (checks.trying && tried.length < total) return `Trying ${total.toLocaleString('en')} ${word}…`;
  if (differ === 0) {
    return total === 1
      ? 'Its check reads the same.'
      : `All ${total.toLocaleString('en')} checks read the same.`;
  }
  return `${differ.toLocaleString('en')} of ${total.toLocaleString('en')} ${word} read${differ === 1 ? 's' : ''} differently.`;
}
