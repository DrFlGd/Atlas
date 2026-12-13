import {
  applySiteRules,
  cannotTryOf,
  changedFields,
  changesFileName,
  changesFileText,
  changesBetween,
  checkChangesFile,
  checkOwnSiteRules,
  isChangesFile,
  parseOwnSiteRules,
  shippedMark,
  type ShippedBase,
  type SiteRulesChanges,
  checkShippedSiteRules,
  checkSiteRules,
  isReaderDefaults,
  isRefusal,
  isSiteFile,
  isVideoPart,
  pageValuesConsoleLine,
  parseSiteRules,
  problemText,
  readByRules,
  RULES_READER,
  VIDEO_READER,
  siteRulesFileName,
  siteRulesHosts,
  siteRulesKey,
  siteRulesProblemsOf,
  siteRulesWideningsOf,
  trySitePage,
  type AppliedSiteRules,
  type AtlasImporter,
  type PageLayoutRequest,
  type ReadingWay,
  type RulesMapPart,
  type SiteRules,
  type SiteFile,
  type SiteRulesProblem,
  type SiteMapTrial,
  type SiteMapTrialFound,
  type SiteTrial,
  type SiteTrialLayout,
} from '@atlas/importer-api';
import guideText from '@atlas/importer-api/site-rules/atlas-site-rules.md?raw';
import schemaText from '@atlas/importer-api/site-rules/atlas-site-rules.schema.json?raw';
import { create } from 'zustand';
import { desktop, type SiteSwitches, type SitesListing } from '../desktop';
import { openLayoutFrame } from '../layoutFrame/frame';
import { sitesOffered } from '../features';
import { notify } from './actions';
import { DEFAULT_PAGE_WIDTH, type PageWidth } from '@atlas/schema';
import { useAtlas } from './store';
import { trialLayouts, trialLayoutSentence, type TrialLayoutOutcome } from './trialLayout';
import { readsInWords } from './rulesCopy';
import { videoTrialWords, type VideoSiteRules } from './videoInfo';

/**
 * The site rules files the importers read sites by (the format and its
 * guide are in `@atlas/importer-api`, `siteRules.ts`), for Settings,
 * "Sites", in a build with downloads:
 *
 * - the files an importer comes with (`sites.files` of the importer), each
 *   switched on until the person switches it off;
 * - the person's own files, in the Sites folder the shell keeps beside the
 *   maps folder. A file is checked before it is added, and is added
 *   switched off: the person switches it on once they have seen the hosts
 *   it names. It counts as switched on only while its text is the one that
 *   was switched on, so a file changed outside the app is off again.
 *
 * Which files are on is kept by the shell in the Sites folder, `sites.json`
 * ({@link SiteSwitches}), by these keys: `own/<file name>` for a file of
 * the person's, `<importer id>/<file name>` for a file an importer comes
 * with. A file of the person's that is switched on takes the place of the
 * file an importer comes with that has its key (`siteRulesKey`: the same
 * `site.id`, or the defaults of the same reader); removing it, or
 * switching it off, brings that file back.
 *
 * The app hands each importer the files switched on that it can read
 * (`applySiteRules`) once it is loaded, before anything else, and again
 * whenever the person changes them. A refusal file names no reader, so
 * every importer with site rules files reads it. Nothing in a file is run:
 * an importer only reads what it says.
 *
 * A file states the limits of reading its site (the ways, the pause, a
 * refusal), and the person checks each file before it is switched on: a
 * file of theirs may widen the limits of a file an importer comes with, as
 * when a site's owner gave permission, and the screen lists what it widens
 * (`siteRulesWideningsOf`) before it is on and on its row. What no file
 * can change stays in the app and the importers.
 */

/** A file's key in `sites.json`. */
export const ownKey = (name: string) => `own/${name}`;
export const builtInKey = (importerId: string, name: string) => `${importerId}/${name}`;

/** The ways of reading, as the Sites screen names them. */
export const WAY_NAMES: Record<ReadingWay, string> = {
  fetch: 'By itself',
  window: 'In a window',
  browse: 'As I browse',
};

const TYPE_NAMES: Record<string, string> = {
  wiki: 'Wiki',
  guide: 'Guide',
  map: 'Map',
  video: 'Video',
};

/** One file as the Sites screen shows it. */
export interface SiteEntry {
  /** Its key in `sites.json`. */
  key: string;
  /** Its file name. */
  name: string;
  /** The person added it; otherwise it comes with {@link importer}. */
  own: boolean;
  /** The title of the importer it comes with, for a file that comes with one. */
  importer: string | null;
  /** The site's name, or the reader whose defaults it holds; the file name when it cannot be read. */
  title: string;
  /** Whether it holds a reader's defaults rather than a site. */
  defaults: boolean;
  /** The notice of a refusal file: the hosts it names are never read. Null for any other file. */
  refusal: string | null;
  /** Its form is right, so it can be switched on (a file that comes with an importer always). */
  readable: boolean;
  /** The types of its parts, in words, each once. */
  types: string[];
  /** Every host it names. */
  hosts: string[];
  /** The ways of reading it offers, in its order; empty when it leaves them to its reader. */
  ways: ReadingWay[];
  /** Switched on. */
  on: boolean;
  /** A file of the person's switched on that takes this one's place (its name), for a file that comes with an importer. */
  replacedBy: string | null;
  /** Takes the place of a file an importer comes with (that importer's title), for a file of the person's switched on. */
  replaces: string | null;
  /** What is wrong with it, in plain words: what cannot be read is not read. */
  problems: string[];
  /** What a file of the person's widens against the files the importers come with, in plain words. */
  widens: string[];
  /** The file still uses the old pause in seconds. */
  legacyPause?: boolean;
  /** It can be tried on a saved page: an importer of this app says it can try it (see {@link trierFor}). */
  tryable: boolean;
  /** Its text can be opened in the rules file editor: a file of the person's that could be read, or a shipped file. */
  editable: boolean;
  /** What it reads and how, in one sentence (see `readsInWords`); empty when its form is wrong. */
  reads: string;
  /**
   * For a file of the person's: the shipped file with the same key, which
   * applies again once theirs is removed ("Revert to defaults"); null when
   * an importer comes with none.
   */
  shipped?: { name: string; importer: string } | null;
  /**
   * For a file of the person's that builds on a shipped file and holds
   * only its changes (`buildsOn`): the shipped file, the version of the
   * importer that comes with it now, the version the changes were made
   * on, whether the shipped file changed since, and the settings changed.
   * Null for a full file.
   */
  buildsOn?: BuildsOn | null;
}

/** What a file of changes builds on, as its row says it (see {@link SiteEntry.buildsOn}). */
export interface BuildsOn {
  /** The shipped file's key and name. */
  key: string;
  name: string;
  /** The importer that comes with it, and its version now; null when none does now. */
  importer: string | null;
  version: string | null;
  /** The version of the importer the changes were made on, when the file says. */
  madeOn: string | null;
  /** The shipped file changed since the changes were made (its mark is another). */
  changed: boolean;
  /** Each setting the file changes, by its field, and whether it removes it. */
  changes: { field: string; removed: boolean }[];
}

/** A file of the person's that was just checked and kept, waiting to be switched on. */
export interface SiteToSwitchOn {
  key: string;
  name: string;
  title: string;
  hosts: string[];
  /** What it widens against the files the importers come with, in plain words. */
  widens: string[];
  /** It was just added (rather than switched on from the list). */
  added: boolean;
  /** It was just saved from the rules file editor (with {@link added}). */
  saved?: boolean;
}

/** "Try on a saved page": one file, one page, and what the reader understood of it. */
export interface SiteTrying {
  /** The file's key and title. */
  key: string;
  title: string;
  /** The saved page's file name; empty when none was picked (`untried`). */
  page: string;
  /**
   * `untried`: no importer can try the file, so no page was asked for, and
   * {@link error} says why; `address`: the page has no canonical link, and
   * the person is asked for its address; `trying`; `done` with
   * {@link result}; `failed` with {@link error}.
   */
  phase: 'untried' | 'address' | 'trying' | 'done' | 'failed';
  /** The page's address, once known. */
  address: string | null;
  result: SiteTrial | null;
  /** How the page's layout was read, when the importer asked the app to lay it out. */
  layout?: TrialLayoutOutcome | null;
  /** For a site's video part, tried on a video's saved details: what the app would keep. */
  words?: string[];
  error: string | null;
}

export const useSites = create<{
  phase: 'idle' | 'loading' | 'ready' | 'failed';
  folder: string | null;
  entries: SiteEntry[];
  error: string | null;
  /** The problems of a file the person chose that could not be added. */
  refused: { name: string; problems: string[] } | null;
  confirm: SiteToSwitchOn | null;
  trying: SiteTrying | null;
  /** The importers' tutorial on writing and fixing a rules file, when one comes with them. */
  tutorial: string | null;
  /** The tutorial is shown ("Rules file tutorial"). */
  tutorialOpen: boolean;
}>(() => ({
  phase: 'idle',
  folder: null,
  entries: [],
  error: null,
  refused: null,
  confirm: null,
  trying: null,
  tutorial: null,
  tutorialOpen: false,
}));

/** The shell's Sites folder; only asked for where Sites is offered, which is in the desktop app. */
function shellSites() {
  if (!desktop) throw new Error('Only the desktop app keeps site rules files.');
  return desktop.sites;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

// ---------------------------------------------------------------------------
// The files

/** A file of the person's, read from the Sites folder. */
interface OwnFile {
  name: string;
  key: string;
  /** Its text, for the rules file editor; null when it could not be read. */
  text: string | null;
  /** Checked: its rules, or its problems. */
  rules: SiteRules | null;
  problems: string[];
  /** The digest of its text, to tell whether it is the text switched on. */
  digest: string | null;
  /**
   * A file of changes (`buildsOn`) whose own form is right: its rules are
   * those of the changes laid over the shipped file it builds on, worked
   * out each time the files are read (see {@link resolved}).
   */
  changes?: SiteRulesChanges | null;
  /** For a file of changes laid over its shipped file: that file, and the full file's value. */
  base?: { shipped: ShippedBase; key: string; value: Record<string, unknown> } | null;
}

/** The Sites folder as last read: its files, checked, and the switches. */
interface SitesState {
  folder: string;
  own: OwnFile[];
  switches: SiteSwitches;
  /** The names of the files with saved pages kept as checks beside them. */
  checks: string[];
}

let current: Promise<SitesState> | null = null;

/** The hex SHA-256 digest of a file's text. */
async function digestOf(text: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function stateOf(listing: SitesListing): Promise<SitesState> {
  const own = await Promise.all(
    listing.files.map(async (file): Promise<OwnFile> => {
      const key = ownKey(file.name);
      if (file.text === undefined) {
        return {
          name: file.name,
          key,
          text: null,
          rules: null,
          problems: [file.problem ?? 'Could not be read.'],
          digest: null,
        };
      }
      const digest = await digestOf(file.text);
      const changes = changesOfText(file.text);
      if (changes) {
        if (!changes.ok) {
          return {
            name: file.name,
            key,
            text: file.text,
            rules: null,
            problems: changes.problems.map(problemText),
            digest,
          };
        }
        const expected = changesFileName(changes.changes.buildsOn);
        return {
          name: file.name,
          key,
          text: file.text,
          rules: null,
          problems:
            expected === file.name
              ? []
              : [
                  `Is named ${file.name}, and a file that builds on ${changes.changes.buildsOn} is named ${expected}. Add it again to keep it under its name.`,
                ],
          digest,
          changes: expected === file.name ? changes.changes : null,
        };
      }
      const checked = parseSiteRules(file.text);
      if (!checked.ok) {
        return {
          name: file.name,
          key,
          text: file.text,
          rules: null,
          problems: checked.problems.map(problemText),
          digest,
        };
      }
      const expected = siteRulesFileName(checked.rules);
      const problems =
        expected === file.name
          ? []
          : [
              `Is named ${file.name}, and a file with what it says is named ${expected}. Add it again to keep it under its name.`,
            ];
      return {
        name: file.name,
        key,
        text: file.text,
        rules: problems.length ? null : checked.rules,
        problems,
        digest,
      };
    }),
  );
  return {
    folder: listing.folder,
    own,
    switches: listing.switches,
    checks: Array.isArray(listing.checks) ? listing.checks : [],
  };
}

/** The Sites folder, read once and then kept until it changes. */
function sitesRead(): Promise<SitesState> {
  if (!current) {
    current = shellSites().list().then(stateOf);
    current.catch(() => {
      current = null;
    });
  }
  return current;
}

/** A text that is a file of changes (`buildsOn`), checked on its own; null for any other text. */
function changesOfText(
  text: string,
): { ok: true; changes: SiteRulesChanges } | { ok: false; problems: SiteRulesProblem[] } | null {
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/u, ''));
  } catch {
    return null;
  }
  return isChangesFile(value) ? checkChangesFile(value) : null;
}

/** Every importer the files were handed to or listed for, by id: the shipped files a file of changes builds on. */
const knownImporters = new Map<string, AtlasImporter>();

/**
 * The shipped file of key `key` (`site:<id>` or `reader:<name>`) of the
 * importers known, with its JSON value as the importer gives it and the
 * importer's version: what a file of changes is laid over. Null when none
 * comes with it.
 */
function shippedBaseOf(key: string): (ShippedBase & { importer: string }) | null {
  for (const importer of knownImporters.values()) {
    const file = builtInFiles(importer).find((b) => siteRulesKey(b.rules) === key);
    const raw = file && importer.sites?.files.find((b) => b.name === file.name);
    if (file && raw) {
      return {
        name: file.name,
        value: raw.rules,
        version: importer.version,
        importer: importer.title,
      };
    }
  }
  return null;
}

/** Files of changes laid over their shipped files, by their text's digest and the shipped file's mark. */
const laidOver = new Map<string, OwnFile>();

/**
 * The Sites folder with each file of changes laid over the shipped file
 * it builds on as the importers known come with it now, and checked as a
 * full file (`checkOwnSiteRules`). A file whose shipped file is gone has
 * no rules and says why: it is not read at all.
 */
function resolved(state: SitesState): SitesState {
  const own = state.own.map((file): OwnFile => {
    if (!file.changes || file.text === null) return file;
    const base = shippedBaseOf(file.changes.buildsOn);
    const cacheKey = `${file.digest ?? ''} ${base ? `${base.importer} ${shippedMark(base.value)}` : '-'}`;
    const known = laidOver.get(cacheKey);
    if (known?.name === file.name) return known;
    const checked = checkOwnSiteRules(JSON.parse(file.text.replace(/^\uFEFF/u, '')), () => base);
    const made: OwnFile = checked.ok
      ? {
          ...file,
          rules: checked.rules,
          problems: [],
          base: checked.changes
            ? {
                shipped: checked.changes.base,
                key: file.changes.buildsOn,
                value: checked.changes.value,
              }
            : null,
        }
      : { ...file, rules: null, problems: checked.problems.map(problemText), base: null };
    laidOver.set(cacheKey, made);
    return made;
  });
  return { ...state, own };
}

/** The Sites folder as last read, each file of changes laid over its shipped file now. */
async function sitesState(): Promise<SitesState> {
  return resolved(await sitesRead());
}

const isOn = (file: OwnFile, switches: SiteSwitches) =>
  file.rules !== null && file.digest !== null && switches.on[file.key] === file.digest;

/** The readers a file names; none for a refusal file. */
function readersOf(rules: SiteRules): string[] {
  if (isRefusal(rules)) return [];
  return isReaderDefaults(rules)
    ? [rules.readerDefaults.reader]
    : [...new Set(rules.parts.map((part) => part.reader))];
}

/**
 * Whether an importer reads a file of the person's: it has a reader the
 * file names, or the file is a refusal or names a video site (whose
 * stills and frames every reader looks for in pages, `video.stills`),
 * which every importer with site rules files reads.
 */
const readsFile = (importer: AtlasImporter, rules: SiteRules) =>
  isRefusal(rules)
    ? importer.sites !== undefined
    : readersOf(rules).some(
        (reader) =>
          importer.sites !== undefined &&
          (importer.sites.readers.includes(reader) || reader === VIDEO_READER),
      );

/** The files an importer comes with, checked: those whose form is wrong are left out. */
function builtInFiles(importer: AtlasImporter): { name: string; rules: SiteRules }[] {
  return (importer.sites?.files ?? []).flatMap((file) => {
    // A shipped file that carries a permission is read by no importer: only the person's may.
    const checked = checkShippedSiteRules(file.rules);
    return checked.ok ? [{ name: file.name, rules: checked.rules }] : [];
  });
}

/**
 * The files switched on that an importer reads by, in the order they
 * count: the person's (by name), then its own that no file of the
 * person's takes the place of.
 */
function filesFor(importer: AtlasImporter, state: SitesState): AppliedSiteRules[] {
  const own = state.own.filter(
    (file): file is OwnFile & { rules: SiteRules } =>
      isOn(file, state.switches) && readsFile(importer, file.rules!),
  );
  const replaced = new Set(
    state.own.filter((file) => isOn(file, state.switches)).map((file) => siteRulesKey(file.rules!)),
  );
  const off = new Set(state.switches.off);
  return [
    ...own.map((file) => ({ name: file.name, own: true, rules: file.rules })),
    ...builtInFiles(importer)
      .filter(
        (file) =>
          !off.has(builtInKey(importer.id, file.name)) && !replaced.has(siteRulesKey(file.rules)),
      )
      .map((file) => ({ name: file.name, own: false, rules: file.rules })),
  ];
}

/** The files each importer with site rules files was last handed, by its id. */
const inForce = new Map<string, readonly AppliedSiteRules[]>();

/**
 * Hands an importer the files switched on, once it is loaded (see the
 * module's description). Nothing happens for an importer without site
 * rules files, or in an app without the Sites folder: the importer then
 * reads by the files it comes with. Either way the files it reads by are
 * noted, for the pace of a site whose importer has no files of its own
 * ({@link rulesPaceFor}). Never throws.
 */
export async function applySitesTo(importer: AtlasImporter): Promise<void> {
  if (!__ATLAS_DOWNLOADS__ || !importer.sites) return;
  knownImporters.set(importer.id, importer);
  if (!sitesOffered(useAtlas.getState())) {
    // It reads by the files it comes with: they set the pace of the sites they name.
    inForce.set(
      importer.id,
      builtInFiles(importer).map((file) => ({ name: file.name, own: false, rules: file.rules })),
    );
    handPicturePaces();
    return;
  }
  try {
    const files = filesFor(importer, await sitesState());
    inForce.set(importer.id, files);
    applySiteRules(importer, files);
  } catch (error) {
    console.error(error);
  }
  handPicturePaces();
}

/** The pace of a site's pictures, as a rules file sets it (see {@link picturePacesOf}). */
export interface PicturePace {
  pauseMs?: number;
  concurrency?: number;
}

/**
 * The pace of each site's pictures that `files` set (`pictures.pauseMs`,
 * `pictures.concurrency` of a part), by host: every host of the file and
 * of the part's `pictures.hosts`, in lower case, without `www.` and
 * without a `{game}.` or `*.` in front (a host counts for the hosts under
 * it). A
 * file of the person's first; the first file that names a host sets its
 * pace. A host no file sets a pace for is not listed: its pictures go at
 * the person's download settings, one at a time.
 */
export function picturePacesOf(files: readonly AppliedSiteRules[]): Record<string, PicturePace> {
  const paces: Record<string, PicturePace> = {};
  const plain = (host: string) =>
    host
      .trim()
      .toLowerCase()
      .replace(/^(?:\{game\}|\*)\./u, '')
      .replace(/^www\./u, '');
  for (const file of [...files.filter((one) => one.own), ...files.filter((one) => !one.own)]) {
    if (!isSiteFile(file.rules)) continue;
    const named = new Set<string>();
    for (const part of file.rules.parts) {
      if (isVideoPart(part)) continue;
      const pictures = part.pictures as
        { hosts?: readonly string[]; pauseMs?: number; concurrency?: number } | undefined;
      if (pictures?.pauseMs === undefined && pictures?.concurrency === undefined) continue;
      const pace: PicturePace = {
        ...(pictures.pauseMs !== undefined ? { pauseMs: pictures.pauseMs } : {}),
        ...(pictures.concurrency !== undefined ? { concurrency: pictures.concurrency } : {}),
      };
      for (const host of [...file.rules.site.hosts, ...(pictures.hosts ?? [])].map(plain)) {
        if (host === '' || named.has(host) || Object.hasOwn(paces, host)) continue;
        named.add(host);
        paces[host] = pace;
      }
    }
  }
  return paces;
}

/** What the shell was last handed, as text, so that the same is not handed twice. */
let handedPaces = '';

/**
 * Hands the shell the pace of each site's pictures that the files in force
 * set ({@link picturePacesOf}): its photo jobs that start afterwards go at
 * it. Nothing in an app without downloads. Never throws.
 */
function handPicturePaces(): void {
  const tiles = desktop?.tiles;
  if (!tiles?.photosSetPaces) return;
  const paces = picturePacesOf([...inForce.values()].flat());
  const text = JSON.stringify(paces);
  if (text === handedPaces) return;
  handedPaces = text;
  tiles.photosSetPaces(paces).catch((error: unknown) => {
    handedPaces = '';
    console.error(error);
  });
}

/**
 * The site files in force that name the host of `url` (or a host it is
 * under), a file of the person's first, then a file an importer comes
 * with: those the importers were last handed ({@link applySitesTo}).
 */
function siteFilesFor(url: string): { file: string; rules: SiteFile }[] {
  let host: string;
  try {
    host = new URL(url.trim()).hostname.toLowerCase().replace(/^www\./u, '');
  } catch {
    return [];
  }
  const names = (named: string) => {
    const plain = named.toLowerCase().replace(/^www\./u, '');
    return plain === host || host.endsWith(`.${plain}`);
  };
  const files = [...inForce.values()].flat();
  return [...files.filter((file) => file.own), ...files.filter((file) => !file.own)].flatMap(
    (file) =>
      isSiteFile(file.rules) && file.rules.site.hosts.some(names)
        ? [{ file: file.name, rules: file.rules }]
        : [],
  );
}

/**
 * The site's name and the game (`site.name`, `site.game`) of the site rules
 * file in force that names the site of `url`: the game null when the file
 * is for no one game (a site of guides for many games, say). Null when no
 * file in force names the site.
 */
export function rulesSiteFor(url: string): { name: string; game: string | null } | null {
  const site = siteFilesFor(url)[0]?.rules.site;
  return site ? { name: site.name, game: site.game ?? null } : null;
}

/**
 * What the site of `url` holds as the site rules file in force that names
 * it says, by the types of its parts read from pages: a map, a wiki or a
 * guide, each once, in the file's order. Empty when no file names it.
 */
export function rulesTypesFor(url: string): ('map' | 'wiki' | 'guide')[] {
  const first = siteFilesFor(url)[0];
  if (!first) return [];
  const types: ('map' | 'wiki' | 'guide')[] = [];
  for (const part of first.rules.parts) {
    if (part.type !== 'video' && !types.includes(part.type)) types.push(part.type);
  }
  return types;
}

/**
 * Whether the site rules file in force that names the site of `url` says
 * its pages show videos from other sites: a part read by rules whose
 * `article` names them (`article.videos`).
 */
export function rulesShowVideos(url: string): boolean {
  const first = siteFilesFor(url)[0];
  return (
    first?.rules.parts.some(
      (part) =>
        'article' in part &&
        part.article !== undefined &&
        'videos' in part.article &&
        typeof part.article.videos === 'string',
    ) ?? false
  );
}

/** The pace a site rules file in force sets for a site (see {@link rulesPaceFor}). */
export interface RulesPace {
  /** The file's name. */
  file: string;
  /** The pause after a page, in milliseconds, when the file sets one. */
  pauseMs?: number;
  /** How many pages may be read at once, when the file sets it. */
  concurrency?: number;
}

/**
 * The pause and the pages at once that a site rules file in force sets for
 * the site of `url`: a file of the person's first, then a file an importer
 * comes with, that names the site's host (or a host it is under). Of its
 * parts, a map part's reading counts first, then the first part's that
 * sets either. For an importer that has no site rules files of its own (a
 * map site's), whose pages are otherwise read at the app's own pace: a
 * file for its site sets that pace as it does for any site. Null when no
 * file in force names the site or sets neither; nothing is invented.
 */
export function rulesPaceFor(url: string): RulesPace | null {
  for (const { file, rules } of siteFilesFor(url)) {
    const paced = rules.parts.filter(
      (part) =>
        !isVideoPart(part) &&
        part.reading !== undefined &&
        (part.reading.pauseMs !== undefined ||
          part.reading.pause !== undefined ||
          part.reading.concurrency !== undefined),
    );
    const part = paced.find((one) => one.type === 'map') ?? paced[0];
    const reading = part && !isVideoPart(part) ? part.reading : undefined;
    if (!reading) continue;
    const pauseMs =
      reading.pauseMs ?? (reading.pause === undefined ? undefined : reading.pause * 1000);
    return {
      file,
      ...(pauseMs !== undefined ? { pauseMs } : {}),
      ...(reading.concurrency !== undefined ? { concurrency: reading.concurrency } : {}),
    };
  }
  return null;
}

/** The waits and the stop a site rules file in force sets for a site (see {@link rulesWaitsFor}). */
export interface RulesWaits {
  /** The file's name. */
  file: string;
  /** How long a window waits for a page's data, in seconds (`reading.waitSeconds`). */
  waitSeconds?: number;
  /** Pages in a row without data before a session stops (`reading.stopAfterNoData`). */
  stopAfterNoData?: number;
  /** The pause before the kept window moves to the next page, in milliseconds (`reading.windowPauseMs`). */
  windowPauseMs?: number;
}

/**
 * The waits and the stop that a site rules file in force sets for the site
 * of `url` (`reading.waitSeconds`, `stopAfterNoData`, `windowPauseMs`), as
 * {@link rulesPaceFor} finds its pace: the person's file first, a map
 * part's reading first. For an importer with no site rules files of its
 * own (a map site's). Null when no file in force names the site or sets
 * none of them.
 */
export function rulesWaitsFor(url: string): RulesWaits | null {
  for (const { file, rules } of siteFilesFor(url)) {
    const set = rules.parts.flatMap((part) => {
      if (isVideoPart(part) || !part.reading) return [];
      const { waitSeconds, stopAfterNoData, windowPauseMs } = part.reading as {
        waitSeconds?: number;
        stopAfterNoData?: number;
        windowPauseMs?: number;
      };
      if (waitSeconds === undefined && stopAfterNoData === undefined && windowPauseMs === undefined)
        return [];
      return [{ type: part.type, waitSeconds, stopAfterNoData, windowPauseMs }];
    });
    const part = set.find((one) => one.type === 'map') ?? set[0];
    if (!part) continue;
    return {
      file,
      ...(part.waitSeconds !== undefined ? { waitSeconds: part.waitSeconds } : {}),
      ...(part.stopAfterNoData !== undefined ? { stopAfterNoData: part.stopAfterNoData } : {}),
      ...(part.windowPauseMs !== undefined ? { windowPauseMs: part.windowPauseMs } : {}),
    };
  }
  return null;
}

/**
 * The sites whose videos the app reads (a part with `reader: "video"`),
 * from the files switched on: the person's, then the importers' shipped
 * files that no file of the person's takes the place of. A file of the
 * person's that takes the place of a shipped one says so (`replaces`), for
 * the warning the steps of adding show. Never throws.
 */
export async function videoSitesOn(importers: readonly AtlasImporter[]): Promise<VideoSiteRules[]> {
  if (!__ATLAS_DOWNLOADS__) return [];
  let state: SitesState | null = null;
  try {
    if (desktop && sitesOffered(useAtlas.getState())) state = await sitesState();
  } catch {
    state = null;
  }
  const own = (state?.own ?? []).filter(
    (file): file is OwnFile & { rules: SiteFile } =>
      state !== null && isOn(file, state.switches) && file.rules !== null && isSiteFile(file.rules),
  );
  const ownKeys = new Set(own.map((file) => siteRulesKey(file.rules)));
  const off = new Set(state?.switches.off ?? []);
  const shipped = importers.flatMap((importer) =>
    builtInFiles(importer).map((file) => ({ importer, ...file })),
  );
  const partsOf = (rules: SiteFile, key: string, own: boolean, replaces: string | null) =>
    rules.parts.filter(isVideoPart).map((part): VideoSiteRules => ({
      key,
      site: part.name ?? rules.site.name,
      hosts: rules.site.hosts,
      limits: part.video ?? {},
      ...((part.licence ?? rules.site.licence)
        ? { licence: part.licence ?? rules.site.licence }
        : {}),
      own,
      replaces,
    }));
  return [
    ...own.flatMap((file) =>
      partsOf(
        file.rules,
        file.key,
        true,
        shipped.find((b) => siteRulesKey(b.rules) === siteRulesKey(file.rules))?.importer.title ??
          null,
      ),
    ),
    ...shipped.flatMap((file) =>
      off.has(builtInKey(file.importer.id, file.name)) ||
      ownKeys.has(siteRulesKey(file.rules)) ||
      !isSiteFile(file.rules)
        ? []
        : partsOf(file.rules, builtInKey(file.importer.id, file.name), false, null),
    ),
  ];
}

/** The video site an address is on, by its host (with or without `www.`); null for none. */
export function videoSiteOf(
  address: string,
  sites: readonly VideoSiteRules[],
): VideoSiteRules | null {
  let host: string;
  try {
    const url = new URL(address);
    if (url.protocol !== 'https:') return null;
    host = url.hostname.toLowerCase().replace(/^www\./u, '');
  } catch {
    return null;
  }
  return sites.find((site) => site.hosts.some((h) => h.toLowerCase() === host)) ?? null;
}

// ---------------------------------------------------------------------------
// The screen

/** A part read by `rules` that no importer reads: its form is checked, and it is not read. */
const RULES_NOT_YET = 'no importer of this app reads parts by rules yet, so this part is not read.';

function describe(rules: SiteRules | null, name: string) {
  const none = {
    defaults: false,
    refusal: null,
    types: [] as string[],
    ways: [] as ReadingWay[],
    reads: rules ? readsInWords(rules) : '',
  };
  if (!rules) return { ...none, title: name, hosts: [] };
  if (isReaderDefaults(rules)) {
    return {
      ...none,
      title: `Defaults of the reader “${rules.readerDefaults.reader}”`,
      defaults: true,
      hosts: siteRulesHosts(rules),
      ways: rules.readerDefaults.reading.ways,
    };
  }
  if (isRefusal(rules)) {
    return {
      ...none,
      title: rules.refusal.name,
      refusal: rules.refusal.notice,
      hosts: siteRulesHosts(rules),
    };
  }
  return {
    ...none,
    title: rules.site.name,
    types: [...new Set(rules.parts.map((part) => TYPE_NAMES[part.type] ?? part.type))],
    hosts: siteRulesHosts(rules),
    ways: [...new Set(rules.parts.flatMap((part) => part.reading?.ways ?? []))],
  };
}

/** Whether a file has a part read by `rules`: a map part of one can be tried on a saved data file. */
const hasRulesPage = (rules: SiteRules | null): rules is SiteFile =>
  rules !== null && isSiteFile(rules) && rules.parts.some((part) => readByRules(part));

/**
 * The address a saved data file is tried at: the start of the file's first
 * map part read by `rules`, on the site's first host. Null when it has none.
 */
function mapStartOf(rules: SiteFile): string | null {
  const part = rules.parts.find((p) => readByRules(p) && p.type === 'map');
  if (!part || !('start' in part) || typeof part.start !== 'string') return null;
  try {
    return new URL(part.start, `https://${rules.site.hosts[0]}/`).href;
  } catch {
    return null;
  }
}

/** Whether a picked file is a saved data file (`.json`), not a saved page. */
const isDataFile = (name: string) => /\.json$/iu.test(name);

/**
 * The console line of a file's first map part read in the app's window
 * (`pageValuesConsoleLine` of the contract): pasted in a browser's console
 * on the map page, it saves the page's values as the window's reader would
 * take them, as a `.json` file a trial takes. Made from the file as checked
 * only; null for a file without such a part.
 */
export function consoleLineOf(rules: SiteRules | null): string | null {
  if (!rules || !isSiteFile(rules)) return null;
  const part = rules.parts.find(
    (p): p is RulesMapPart =>
      readByRules(p) &&
      p.type === 'map' &&
      'data' in p &&
      (p.data.from === 'values' || (p.data.from === 'page' && p.reading.ways.includes('window'))),
  );
  return part ? pageValuesConsoleLine(part) : null;
}

/** Why no page is tried for a refusal file. */
const REFUSAL_UNTRIED =
  'A refusal file names sites that are not read at all, so there is no page to try it on. To see how a page is read, try the file that reads its site.';

/**
 * The importer that tries a file on a saved page, or why none can, in full
 * sentences that say what the person can do: the first importer that says
 * it can (`cannotTryOf`), else what an importer that reads the file says.
 * Which files can be tried, and with which readers, is each importer's to
 * say: the app only asks.
 */
export function trierFor(
  rules: SiteRules | null,
  importers: readonly AtlasImporter[],
): { importer: AtlasImporter } | { problem: string } {
  const triers = importers.filter((importer) => importer.sites?.tryPage !== undefined);
  if (triers.length === 0) {
    return { problem: 'No importer of this app can try a file on a saved page.' };
  }
  if (!rules) {
    return {
      problem: 'The file has problems, so it cannot be tried. Once its form is right, it can be.',
    };
  }
  const whys: string[] = [];
  for (const importer of triers) {
    const why = cannotTryOf(importer, rules);
    if (why === null) return { importer };
    if (readsFile(importer, rules)) whys.push(why);
  }
  if (whys[0]) return { problem: whys[0] };
  if (isRefusal(rules)) return { problem: REFUSAL_UNTRIED };
  const missing = readersOf(rules).find(
    (reader) => !importers.some((importer) => importer.sites?.readers.includes(reader)),
  );
  return {
    problem: missing
      ? `No importer of this app has the reader “${missing}”, so this file cannot be tried. Check the name of the reader in the file against the guide to writing a file.`
      : 'No importer of this app can try this file on a saved page.',
  };
}

const tryableBy = (rules: SiteRules | null, importers: readonly AtlasImporter[]) =>
  (rules !== null && isSiteFile(rules) && rules.parts.every(isVideoPart)) ||
  'importer' in trierFor(rules, importers);

/** What a file of the person's widens, in plain words, by each importer that reads it. */
function wideningsOf(rules: SiteRules, importers: readonly AtlasImporter[]): string[] {
  return [
    ...new Set(
      importers
        .filter((importer) => readsFile(importer, rules))
        .flatMap((importer) => siteRulesWideningsOf(importer, rules).map(problemText)),
    ),
  ];
}

/** The problems a file has that no importer would say, by field: parts no importer has a reader for. */
function readerProblemsByField(
  rules: SiteRules,
  importers: readonly AtlasImporter[],
): SiteRulesProblem[] {
  // The app reads video parts itself, with yt-dlp.
  const has = (reader: string) =>
    reader === VIDEO_READER || importers.some((i) => i.sites?.readers.includes(reader));
  const whole = (message: string) => [{ field: '', message }];
  if (isRefusal(rules)) {
    return importers.some((importer) => importer.sites)
      ? []
      : whole(
          'No importer of this app reads sites by site rules files, so nothing reads by this file.',
        );
  }
  if (isReaderDefaults(rules)) {
    const reader = rules.readerDefaults.reader;
    return has(reader)
      ? []
      : whole(`No importer of this app has the reader “${reader}”, so nothing reads by this file.`);
  }
  return rules.parts.flatMap((part, index) => {
    if (has(part.reader)) return [];
    const words = readByRules(part)
      ? RULES_NOT_YET
      : `no importer of this app has the reader “${part.reader}”, so this part is not read.`;
    return [{ field: `parts[${index}]`, message: words }];
  });
}

/** The problems a file has that no importer would say, in plain words. */
const readerProblems = (rules: SiteRules, importers: readonly AtlasImporter[]): string[] =>
  readerProblemsByField(rules, importers).map(problemText);

/** Problems an importer answered, in plain words, each once. */
const inWords = (problems: readonly SiteRulesProblem[]) => problems.map(problemText);

function entriesOf(state: SitesState, importers: readonly AtlasImporter[]): SiteEntry[] {
  const onOwn = state.own.filter((file) => isOn(file, state.switches));
  const ownByKey = new Map(onOwn.map((file) => [siteRulesKey(file.rules!), file.name]));
  // What each importer answers for the files switched on, by key.
  const answers = new Map<string, string[]>();
  for (const importer of importers) {
    if (!importer.sites) continue;
    const files = filesFor(importer, state);
    inForce.set(importer.id, files);
    applySiteRules(importer, files).forEach((problems, index) => {
      const file = files[index]!;
      const key = file.own ? ownKey(file.name) : builtInKey(importer.id, file.name);
      answers.set(key, [...(answers.get(key) ?? []), ...inWords(problems)]);
    });
  }
  const checked = (key: string, rules: SiteRules, readers: readonly AtlasImporter[]) =>
    answers.get(key) ??
    readers.flatMap((importer) => inWords(siteRulesProblemsOf(importer, rules)));

  const legacyPause = (rules: SiteRules | null) =>
    rules !== null &&
    (isReaderDefaults(rules)
      ? rules.readerDefaults.reading.pause !== undefined
      : isSiteFile(rules) && rules.parts.some((part) => part.reading?.pause !== undefined));
  const own = state.own.map((file): SiteEntry => {
    const on = isOn(file, state.switches);
    const rules = file.rules;
    const replacing = rules
      ? importers.find((importer) =>
          builtInFiles(importer).some((b) => siteRulesKey(b.rules) === siteRulesKey(rules)),
        )
      : undefined;
    const shipped =
      rules && replacing
        ? builtInFiles(replacing).find((b) => siteRulesKey(b.rules) === siteRulesKey(rules))
        : undefined;
    const problems = rules
      ? [
          ...readerProblems(rules, importers),
          ...checked(
            file.key,
            rules,
            importers.filter((importer) => readsFile(importer, rules)),
          ),
        ]
      : file.problems;
    return {
      key: file.key,
      name: file.name,
      own: true,
      importer: null,
      ...describe(rules, file.name),
      readable: rules !== null,
      on,
      replacedBy: null,
      replaces: on && replacing ? replacing.title : null,
      problems: [...new Set(problems)],
      widens: rules ? wideningsOf(rules, importers) : [],
      ...(legacyPause(rules) ? { legacyPause: true } : {}),
      tryable: tryableBy(rules, importers),
      editable: file.text !== null && (!file.changes || file.base !== null),
      shipped: shipped && replacing ? { name: shipped.name, importer: replacing.title } : null,
      buildsOn: buildsOnOf(file),
    };
  });
  const builtIn = importers.flatMap((importer) =>
    builtInFiles(importer).map((file): SiteEntry => {
      const key = builtInKey(importer.id, file.name);
      const replacedBy = ownByKey.get(siteRulesKey(file.rules)) ?? null;
      const on = !state.switches.off.includes(key);
      return {
        key,
        name: file.name,
        own: false,
        importer: importer.title,
        ...describe(file.rules, file.name),
        readable: true,
        on,
        replacedBy,
        replaces: null,
        problems: replacedBy
          ? []
          : [
              ...new Set([
                ...readerProblems(file.rules, importers),
                ...checked(key, file.rules, [importer]),
              ]),
            ],
        widens: [],
        ...(legacyPause(file.rules) ? { legacyPause: true } : {}),
        tryable: tryableBy(file.rules, importers),
        editable: true,
      };
    }),
  );
  const byTitle = (a: SiteEntry, b: SiteEntry) =>
    Number(a.defaults) - Number(b.defaults) || a.title.localeCompare(b.title);
  return [...own.sort(byTitle), ...builtIn.sort(byTitle)];
}

/** What a file of changes builds on, for its row; null for a full file. */
function buildsOnOf(file: OwnFile): BuildsOn | null {
  if (!file.changes) return null;
  const base = shippedBaseOf(file.changes.buildsOn);
  const madeOn = file.changes.madeOn ?? null;
  return {
    key: file.changes.buildsOn,
    name: base?.name ?? changesFileName(file.changes.buildsOn),
    importer: base?.importer ?? null,
    version: base?.version ?? null,
    madeOn: madeOn?.version ?? null,
    changed: base !== null && madeOn !== null && madeOn.mark !== shippedMark(base.value),
    changes: changedFields(file.changes.changes),
  };
}

let screenImporters: readonly AtlasImporter[] = [];

/** Reads the Sites folder (again) and shows its files and the importers' with what each says. */
export async function loadSites(importers: readonly AtlasImporter[]): Promise<void> {
  screenImporters = importers;
  for (const importer of importers) {
    if (importer.sites) knownImporters.set(importer.id, importer);
  }
  useSites.setState((s) => ({
    phase: s.phase === 'ready' ? 'ready' : 'loading',
    error: null,
    tutorial: siteRulesTutorial(importers),
  }));
  try {
    const state = await sitesState();
    useSites.setState({
      phase: 'ready',
      folder: state.folder,
      entries: entriesOf(state, importers),
    });
  } catch (error) {
    useSites.setState({ phase: 'failed', error: errorText(error) });
  }
}

/** After a change in the Sites folder: reads it again and hands every importer what is on now. */
async function reload(): Promise<void> {
  current = null;
  await loadSites(screenImporters);
}

/** The switches on, without the one of `key`. */
const without = (on: Record<string, string>, key: string) =>
  Object.fromEntries(Object.entries(on).filter(([k]) => k !== key));

/** Switches a file on or off. A file of the person's is switched on through {@link askSwitchOn}. */
export async function switchSite(key: string, on: boolean): Promise<void> {
  try {
    const state = await sitesState();
    const switches: SiteSwitches = {
      on: without(state.switches.on, key),
      off: [...state.switches.off],
    };
    const own = state.own.find((file) => file.key === key);
    if (own) {
      if (on && own.rules && own.digest) switches.on[key] = own.digest;
    } else {
      switches.off = on
        ? switches.off.filter((k) => k !== key)
        : [...new Set([...switches.off, key])];
    }
    await shellSites().switch(switches);
  } catch (error) {
    notify(`Could not switch the site: ${errorText(error)}`, 'error');
  }
  useSites.setState({ confirm: null });
  await reload();
}

/** Asks the person to switch a file of theirs on, showing the hosts it names first. */
export function askSwitchOn(
  entry: Pick<SiteEntry, 'key' | 'name' | 'title' | 'hosts' | 'widens'>,
  added = false,
): void {
  useSites.setState({
    confirm: {
      key: entry.key,
      name: entry.name,
      title: entry.title,
      hosts: entry.hosts,
      widens: entry.widens,
      added,
    },
  });
}

export function closeSwitchOn(): void {
  useSites.setState({ confirm: null });
}

/**
 * "Add a rules file…": the person chooses a file, the app checks it, and a
 * file without problems of form is kept in the Sites folder under the name
 * its contents give it, switched off, and the person is asked to switch it
 * on once they have seen its hosts. A file with problems is not kept: its
 * problems are shown.
 */
export async function addSiteFile(): Promise<void> {
  useSites.setState({ refused: null, confirm: null });
  let picked: { name: string; text: string } | null;
  try {
    picked = await shellSites().pick();
  } catch (error) {
    useSites.setState({ refused: { name: 'The file', problems: [errorText(error)] } });
    return;
  }
  if (!picked) return;
  // A full file, or a file of changes laid over the shipped file it builds on.
  const checked = parseOwnSiteRules(picked.text, shippedBaseOf);
  if (!checked.ok) {
    useSites.setState({
      refused: { name: picked.name, problems: checked.problems.map(problemText) },
    });
    return;
  }
  const name = siteRulesFileName(checked.rules);
  try {
    const state = await sitesState();
    // A file of that name was switched on: the new text is off until switched on again.
    if (state.switches.on[ownKey(name)]) {
      await shellSites().switch({
        on: without(state.switches.on, ownKey(name)),
        off: state.switches.off,
      });
    }
    await shellSites().add(name, picked.text);
  } catch (error) {
    useSites.setState({ refused: { name: picked.name, problems: [errorText(error)] } });
    return;
  }
  await reload();
  const { title, hosts } = describe(checked.rules, name);
  const widens = wideningsOf(checked.rules, screenImporters);
  askSwitchOn({ key: ownKey(name), name, title, hosts, widens }, true);
}

/** Removes a file of the person's: a file an importer comes with that it took the place of counts again. */
export async function removeSiteFile(name: string): Promise<void> {
  try {
    await shellSites().remove(name, ownKey(name));
    notify(`Removed ${name}.`);
  } catch (error) {
    notify(`Could not remove ${name}: ${errorText(error)}`, 'error');
  }
  await reload();
}

// ---------------------------------------------------------------------------
// Try on a saved page

/** The names of the files with saved pages kept as checks beside them (see `siteChecks.ts`). */
export async function namesWithChecks(): Promise<string[]> {
  return (await sitesState()).checks;
}

/**
 * What the checks of a file are tried with: the importers of the screen,
 * by id and version, so a new importer tries every check again.
 */
export const importersStamp = (): string =>
  screenImporters
    .filter((importer) => importer.sites)
    .map((importer) => `${importer.id}@${importer.version}`)
    .join(',');

/** The importers of the screen: those the files and their checks are tried with. */
export const importersOfScreen = (): readonly AtlasImporter[] => screenImporters;

/** The rules of a file on the screen, by its key: a file of the person's or one an importer comes with. */
export async function rulesOfKey(key: string): Promise<SiteRules | null> {
  const state = await sitesState();
  const own = state.own.find((file) => file.key === key);
  if (own) return own.rules;
  for (const importer of screenImporters) {
    const file = builtInFiles(importer).find((b) => builtInKey(importer.id, b.name) === key);
    if (file) return file.rules;
  }
  return null;
}

/**
 * The address a saved page gives itself: its canonical link, when it is a
 * whole `https` address. Null when it has none, and the person is asked.
 */
export function canonicalAddressOf(html: string): string | null {
  // DOMParser runs nothing of the page: no script, no request.
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const link of doc.querySelectorAll('link[rel][href]')) {
    const rels = (link.getAttribute('rel') ?? '').toLowerCase().split(/\s+/u);
    if (!rels.includes('canonical')) continue;
    return httpsAddress(link.getAttribute('href') ?? '');
  }
  return null;
}

/**
 * A whole `https` address, without its fragment; null for anything else.
 * With `fragment`, an address the person gives keeps its fragment: on a
 * list page of maps it names the game (`#{game}` of a map part's start).
 */
export function httpsAddress(text: string, fragment = false): string | null {
  try {
    const url = new URL(text.trim());
    if (url.protocol !== 'https:' || !url.hostname) return null;
    if (!fragment) url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

/** The page the person picked, kept only while the trial is on the screen. */
let trialPage: { key: string; html: string; data?: string } | null = null;

/**
 * "Try on a saved page…" on a file's row: the person picks one page they
 * saved from the site, the app takes its address from its canonical link
 * (or asks for it), and the importer that can try the file (`trierFor`)
 * tries it on the page and says what it understood. A saved data file
 * (`.json`) is tried on the file's map part, at the map part's start. A
 * file no importer can try says why at once. Nothing is kept and nothing
 * is fetched.
 */
export async function trySavedPage(entry: Pick<SiteEntry, 'key' | 'title'>): Promise<void> {
  trialPage = null;
  useSites.setState({ trying: null });
  // A file of videos only is tried by the app itself, on a video's details saved by yt-dlp.
  const own = await rulesOfKey(entry.key).catch(() => null);
  if (own && isSiteFile(own) && own.parts.every(isVideoPart)) {
    await tryVideoDetails(entry, own);
    return;
  }
  // A file no importer can try says why at once: no page is asked for.
  const trier = trierFor(await rulesOfKey(entry.key).catch(() => null), screenImporters);
  if ('problem' in trier) {
    useSites.setState({
      trying: {
        key: entry.key,
        title: entry.title,
        page: '',
        phase: 'untried',
        address: null,
        result: null,
        error: trier.problem,
      },
    });
    return;
  }
  let picked: { name: string; text: string } | null;
  try {
    picked = await shellSites().pickPage();
  } catch (error) {
    useSites.setState({
      trying: {
        key: entry.key,
        title: entry.title,
        page: 'The page',
        phase: 'failed',
        address: null,
        result: null,
        error: errorText(error),
      },
    });
    return;
  }
  if (!picked) return;
  if (isDataFile(picked.name)) {
    trialPage = { key: entry.key, html: '', data: picked.text };
    const rules = await rulesOfKey(entry.key).catch(() => null);
    const start = hasRulesPage(rules) ? mapStartOf(rules) : null;
    useSites.setState({
      trying: {
        key: entry.key,
        title: entry.title,
        page: picked.name,
        phase: start ? 'trying' : 'failed',
        address: null,
        result: null,
        error: start
          ? null
          : 'This file has no map part read by rules, so a data file cannot be tried on it. Choose a page saved from the site instead.',
      },
    });
    if (start) await runTrial(start);
    return;
  }
  trialPage = { key: entry.key, html: picked.text };
  const address = canonicalAddressOf(picked.text);
  useSites.setState({
    trying: {
      key: entry.key,
      title: entry.title,
      page: picked.name,
      phase: address ? 'trying' : 'address',
      address,
      result: null,
      error: null,
    },
  });
  if (address) await runTrial(address);
}

/** "Try on a saved page" of a file of videos: a video's details saved by yt-dlp (`.info.json`). */
async function tryVideoDetails(
  entry: Pick<SiteEntry, 'key' | 'title'>,
  rules: SiteFile,
): Promise<void> {
  const base = { key: entry.key, title: entry.title, address: null, result: null };
  let picked: { name: string; text: string } | null;
  try {
    picked = await shellSites().pickPage();
  } catch (error) {
    useSites.setState({
      trying: { ...base, page: 'The file', phase: 'failed', error: errorText(error) },
    });
    return;
  }
  if (!picked) return;
  const part = rules.parts.find(isVideoPart);
  const words = isDataFile(picked.name) ? videoTrialWords(picked.text, part?.video ?? {}) : null;
  useSites.setState({
    trying: words
      ? { ...base, page: picked.name, phase: 'done', words, error: null }
      : {
          ...base,
          page: picked.name,
          phase: 'failed',
          error:
            'This is not a video’s details. Choose the .info.json file yt-dlp saves beside a video (its --write-info-json).',
        },
  });
}

/** The address the person gave for a saved page without a canonical link. */
export async function tryWithAddress(text: string): Promise<boolean> {
  const address = httpsAddress(text, true);
  if (!address) return false;
  await runTrial(address);
  return true;
}

async function runTrial(address: string): Promise<void> {
  const trying = useSites.getState().trying;
  const page = trialPage;
  if (!trying || page?.key !== trying.key) return;
  const settle = (patch: Partial<SiteTrying>) => {
    const now = useSites.getState().trying;
    // The person may have closed it, or started another, meanwhile.
    if (now?.key === trying.key && now.page === trying.page) {
      useSites.setState({ trying: { ...now, ...patch } });
    }
  };
  // A data file is tried at the map part's start, which is not where it was saved from.
  settle({
    phase: 'trying',
    address: page.data === undefined ? address : null,
    result: null,
    error: null,
  });
  try {
    const rules = await rulesOfKey(trying.key);
    if (!rules) {
      settle({ phase: 'failed', error: 'The file could not be read, so it cannot be tried.' });
      return;
    }
    const tried = await tryRulesOn(rules, {
      html: page.html,
      ...(page.data === undefined ? {} : { data: page.data }),
      address,
    });
    if ('result' in tried) settle({ phase: 'done', result: tried.result, layout: tried.layout });
    else settle({ phase: 'failed', error: tried.problem });
  } catch (error) {
    settle({ phase: 'failed', error: errorText(error) });
  }
}

/** The page "Try on a saved page…" has on the screen for file `key`, with its name and address; null for none. */
export function trialPageNow(
  key: string,
): { name: string; html: string; data?: string; address: string | null } | null {
  const trying = useSites.getState().trying;
  if (trialPage?.key !== key || trying?.key !== key) return null;
  return {
    name: trying.page,
    html: trialPage.html,
    ...(trialPage.data === undefined ? {} : { data: trialPage.data }),
    address: trying.address,
  };
}

export function closeTrial(): void {
  trialPage = null;
  useSites.setState({ trying: null });
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** Whether a trial read the page: a part of the file did, or one of the importer's readers by the file. */
export const trialRead = (trial: SiteTrial): boolean =>
  trial.part !== null || trial.reader !== undefined;

/** What a found entry is, in the app's words. */
const HOLDS_WORDS = { map: 'a map', wiki: 'a wiki', guide: 'a guide' } as const;

/**
 * A saved search or list page tried with a way of the file's `find` (how a
 * game is found by its name): which way read it, how many maps, wikis and
 * guides it found there with the first of them, the list's next page, and
 * how many links it left out.
 */
export function findTrialInWords(finding: NonNullable<SiteTrial['finding']>): string[] {
  const what =
    finding.from === 'search' ? 'a page of the site’s search' : 'a page of the site’s list';
  const lines = [`Way ${finding.way + 1} of the file’s find section read it, as ${what}.`];
  lines.push(
    finding.count === 0
      ? 'It found nothing to add on this page.'
      : `It found ${plural(finding.count, 'entry', 'entries')} to add.`,
  );
  if (finding.entries.length > 0) {
    lines.push(
      `The first: ${finding.entries
        .slice(0, 5)
        .map(
          (entry) => `${entry.title ?? entry.name} (${HOLDS_WORDS[entry.holds]}, ${entry.address})`,
        )
        .join('; ')}.`,
    );
  }
  if (finding.next) lines.push(`The list’s next page is ${finding.next}.`);
  if (finding.other > 0) {
    lines.push(
      `${plural(finding.other, 'link was', 'links were')} left out: on another host, at an address the file’s include does not fit or the Importer does not read, or without words.`,
    );
  }
  return lines;
}

/** Which part or reader read the page, in one sentence; null when none did. */
export function readByInWords(trial: SiteTrial): string | null {
  const type = trial.type === 'guide' ? 'a guide' : 'a wiki';
  const reader = trial.reader && trial.reader !== RULES_READER ? trial.reader : null;
  if (trial.part !== null) {
    return reader
      ? `Part ${trial.part + 1} of the file read it with the reader “${reader}”, as a page of ${type}.`
      : `Part ${trial.part + 1} of the file read it, as a page of ${type}.`;
  }
  return trial.reader
    ? `The reader “${trial.reader}” read it with this file’s settings, as a page of ${type}.`
    : null;
}

/**
 * What the reader understood of a saved page, in plain sentences, in the
 * order the screen shows them; `laidOut` says how the app laid the page out
 * for the importer, when it asked.
 */
export function trialInWords(
  trial: SiteTrial,
  laidOut: TrialLayoutOutcome | null = null,
): string[] {
  if (trial.finding) return findTrialInWords(trial.finding);
  if (!trialRead(trial)) return [];
  if (trial.map && trial.part !== null) return mapTrialInWords(trial.part, trial.game, trial.map);
  const lines: string[] = [];
  lines.push(readByInWords(trial)!);
  lines.push(...(trial.notes ?? []));
  if (trial.title) lines.push(`Its title is “${trial.title}”.`);
  if (trial.game) lines.push(`The game is “${trial.game}”.`);
  lines.push(
    `It has ${plural(trial.headings, 'heading')}, ${plural(trial.pictures, 'picture')} and ${plural(trial.tables, 'table')}.`,
  );
  if (trial.pictures > 0) {
    lines.push(
      trial.fullPictures === trial.pictures
        ? trial.pictures === 1
          ? 'The picture has the address of its full-size file.'
          : 'Every picture has the address of its full-size file.'
        : `${plural(trial.fullPictures, 'picture')} of ${trial.pictures.toLocaleString('en')} ${trial.fullPictures === 1 ? 'has' : 'have'} the address of a full-size file.`,
    );
  }
  if (trial.chapters > 0) lines.push(`It is split into ${plural(trial.chapters, 'chapter')}.`);
  if (trial.contents) {
    const { count, groups, first } = trial.contents;
    const inGroups = groups.length > 0 ? ` in ${plural(groups.length, 'group')}` : '';
    lines.push(`The contents it shows list ${plural(count, 'page')}${inGroups}.`);
    if (first.length > 0) {
      lines.push(
        `The first: ${first
          .slice(0, 5)
          .map((entry) => (entry.group ? `${entry.title} (${entry.group})` : entry.title))
          .join(', ')}.`,
      );
    }
  }
  if (trial.next) lines.push(`The next page is ${trial.next}.`);
  else if (trial.type === 'guide') lines.push('No next page was found.');
  if (trial.credit) lines.push(`The credit line reads “${trial.credit}”.`);
  if (trial.licence) lines.push(`Licence: ${trial.licence}`);
  if (trial.layout) lines.push(...layoutInWords(trial.layout, laidOut));
  return lines;
}

/** A list of words in one sentence: "a, b and c". */
const listOf = (items: string[]) =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/**
 * Said of a page saved from a browser, which has no notes of its layout:
 * what the trial cannot see of it.
 */
export const SAVED_PAGE_LAYOUT_NOTE =
  'A page saved from a browser has no notes of its layout, so layout that comes only from the wiki’s style sheet is not seen here: it shows once the wiki is read in the app.';

/** The width of a game's pages, in words. */
const WIDTH_WORDS: Record<PageWidth, string> = {
  reading: 'at reading width, about 760 pixels',
  wide: 'wide, about 1,000 pixels',
  full: 'as wide as the window',
  site: 'as wide as the site’s own pages',
};

/** The width a trial's page is shown at, in one sentence. */
export const pageWidthInWords = (width: PageWidth | undefined): string =>
  width
    ? `The game’s pages are shown ${WIDTH_WORDS[width]}, as the file says (layout.pageWidth).`
    : `The file does not say how wide the game’s pages are shown, so they are shown ${WIDTH_WORDS[DEFAULT_PAGE_WIDTH]} unless the person chooses another width.`;

/**
 * The layout a trial found on a saved page, in plain sentences: how the
 * page's layout was read first (`laidOut`, when the importer asked the app
 * to lay the page out), the note on a page saved without notes last.
 */
export function layoutInWords(
  layout: SiteTrialLayout,
  laidOut: TrialLayoutOutcome | null = null,
): string[] {
  const lines: string[] = [];
  const how = layout.read === 'seen' ? trialLayoutSentence(laidOut) : null;
  if (layout.read === 'off') {
    lines.push('The layout is not read: the page is kept in one column, in reading order.');
  } else {
    lines.push(
      how ??
        (layout.read === 'stated'
          ? 'The layout is read only as the page’s HTML states it.'
          : 'The layout is read as the browser shows it.'),
    );
    const found = [
      layout.sideBySide > 0 ? plural(layout.sideBySide, 'row') + ' of blocks side by side' : '',
      layout.cards > 0 ? plural(layout.cards, 'card') : '',
      layout.rows > 0 ? plural(layout.rows, 'list') + ' set in a row' : '',
      layout.columns > 0 ? plural(layout.columns, 'list') + ' in columns' : '',
      layout.centred > 0 ? plural(layout.centred, 'centred block') : '',
      layout.headings > 0 ? plural(layout.headings, 'line') + ' made headings' : '',
    ].filter(Boolean);
    lines.push(
      found.length > 0
        ? `Layout found: ${listOf(found)}.`
        : 'No layout was found: the page is kept in one column.',
    );
    if (layout.cardTitles.length > 0) {
      lines.push(`The cards are titled: ${layout.cardTitles.slice(0, 5).join(', ')}.`);
    }
  }
  if (layout.hidden > 0) {
    lines.push(
      `${plural(layout.hidden, 'block')} the browser does not show ${layout.hidden === 1 ? 'was' : 'were'} left out.`,
    );
  }
  if (layout.leftOut > 0) {
    lines.push(
      `${plural(layout.leftOut, 'block')} named in layout.leaveOut ${layout.leftOut === 1 ? 'was' : 'were'} left out.`,
    );
  }
  if (layout.pageWidth) lines.push(pageWidthInWords(layout.pageWidth));
  if (layout.siteWidth) {
    lines.push(
      `The site’s own pages are ${layout.siteWidth.toLocaleString('en')} pixels wide, the width “Original” shows them at.`,
    );
  }
  if (layout.faint) {
    lines.push(
      `${plural(layout.faint, 'part')} the page shows fainter than the text around ${layout.faint === 1 ? 'it was' : 'them were'} kept faint.`,
    );
  }
  if (!layout.notes && layout.read === 'seen' && !how) {
    lines.push(SAVED_PAGE_LAYOUT_NOTE);
  }
  return lines;
}

/** Which types can be ticked as found, in one line; null when there are no types. */
function foundInWords({ can, cannot, byName }: SiteMapTrialFound): string | null {
  if (can.length === 0 && cannot.length === 0) return null;
  const which =
    cannot.length === 0
      ? `Every type can be ticked as found: ${can.join(', ')}.`
      : can.length === 0
        ? `None of the types can be ticked as found: ${cannot.join(', ')}.`
        : `Can be ticked as found: ${can.join(', ')}. Cannot: ${cannot.join(', ')}.`;
  return byName
    ? `${which} The file does not say which (types.found), so the reader chose from each type’s name.`
    : which;
}

/** What the reader found in a saved data file, in plain sentences. */
function mapTrialInWords(part: number, game: string | undefined, map: SiteMapTrial): string[] {
  if (map.wholePictures) return pictureTrialInWords(part, game, map);
  const lines = [`Part ${part + 1} of the file read it, as the data of a map.`];
  if (game) lines.push(`The game is “${game}”.`);
  const { maps, types, locations } = map;
  lines.push(
    `It has ${plural(maps.count, 'map')}, ${plural(types.count, 'type')} of location and ${plural(locations.count, 'location')}.`,
  );
  for (const one of maps.listed) {
    const floor = one.group ? ` It is a floor of “${one.group}”.` : '';
    const has = [
      plural(one.described, 'description'),
      plural(one.linked, 'link'),
      plural(one.pictured, 'picture'),
    ].join(', ');
    const outside =
      one.outside > 0
        ? ` ${plural(one.outside, 'location')} ${one.outside === 1 ? 'falls' : 'fall'} outside it.`
        : '';
    lines.push(
      `“${one.name}”, ${one.width.toLocaleString('en')} × ${one.height.toLocaleString('en')} pixels: ${plural(one.locations, 'location')}, with ${has}.${floor}${outside}`,
    );
    if (one.image) lines.push(`One image of “${one.name}”: ${one.image}`);
  }
  if (maps.listed.length < maps.count) {
    lines.push(
      `${plural(maps.count - maps.listed.length, 'other map')} ${maps.count - maps.listed.length === 1 ? 'is' : 'are'} not listed here.`,
    );
  }
  if (types.first.length > 0) {
    lines.push(`The first types: ${types.first.join(', ')}.`);
  }
  if (types.found) {
    const line = foundInWords(types.found);
    if (line) lines.push(line);
  }
  if (locations.first.length > 0) {
    lines.push(
      `The first locations: ${locations.first.map((l) => `${l.name} (${l.type}) on “${l.map}” at ${l.x.toLocaleString('en')}, ${l.y.toLocaleString('en')}`).join('; ')}.`,
    );
  }
  const outside = maps.listed.reduce((sum, one) => sum + one.outside, 0);
  lines.push(
    outside === 0
      ? 'Every position falls inside its map.'
      : 'Not every position falls inside its map: the maps above say how many fall outside.',
  );
  return lines;
}

/** What a trial found on a list page of maps that are whole pictures, as the lines of the answer. */
function pictureTrialInWords(part: number, game: string | undefined, map: SiteMapTrial): string[] {
  const lines = [
    `Part ${part + 1} of the file read it, as a list of maps that are whole pictures.`,
  ];
  if (game) lines.push(`The game is “${game}”.`);
  const { maps } = map;
  const left = maps.listed.filter((one) => one.leftOut).length;
  lines.push(
    left > 0
      ? `It lists ${plural(maps.count, 'map')}. ${plural(left, 'map')} below would be left out, as ${left === 1 ? 'it says' : 'each says'}.`
      : `It lists ${plural(maps.count, 'map')}.`,
  );
  for (const one of maps.listed) {
    const size =
      one.width > 0 && one.height > 0
        ? `, ${one.width.toLocaleString('en')} × ${one.height.toLocaleString('en')} pixels`
        : ', its size not given';
    const credit = one.credit ? `, by ${one.credit}` : '';
    lines.push(`“${one.name}”${size}${credit}.${one.leftOut ? ` ${one.leftOut}` : ''}`);
    if (one.image) lines.push(`Its picture: ${one.image}`);
  }
  if (maps.listed.length < maps.count) {
    lines.push(
      `${plural(maps.count - maps.listed.length, 'other map')} ${maps.count - maps.listed.length === 1 ? 'is' : 'are'} not listed here.`,
    );
  }
  lines.push('No picture was asked for: each is asked for when the game is read.');
  return lines;
}

// ---------------------------------------------------------------------------
// The rules file editor (`rulesEditor.ts`)

/**
 * The text of a file to open in the editor, by its key: a file of the
 * person's as it is kept, or a shipped file laid out with two spaces. Null
 * when there is none, or it could not be read.
 */
export async function rulesTextOf(key: string): Promise<string | null> {
  const state = await sitesState();
  const own = state.own.find((file) => file.key === key);
  // A file of changes opens as the whole file it makes, laid over its shipped file now.
  if (own?.changes) return own.base ? `${JSON.stringify(own.base.value, null, 2)}\n` : null;
  if (own) return own.text;
  for (const importer of screenImporters) {
    const file = (importer.sites?.files ?? []).find((b) => builtInKey(importer.id, b.name) === key);
    if (file) return `${JSON.stringify(file.rules, null, 2)}\n`;
  }
  return null;
}

/**
 * Whether a file of the person's holds only changes to a shipped file
 * (`buildsOn`), by its key: the shipped file's key, or null for a full file
 * or another key. The editor opens such a file as the whole file it makes
 * and saves only what differs from the shipped file.
 */
export async function buildsOnOfKey(key: string): Promise<string | null> {
  const state = await sitesState();
  return state.own.find((file) => file.key === key)?.changes?.buildsOn ?? null;
}

/** A file an importer comes with, as the settings of a copy of it compare with it. */
export interface ShippedRules {
  /** Its key (`site:<id>` or `reader:<name>`): what a file of changes names in `buildsOn`. */
  key: string;
  /** The version of the importer it comes with. */
  version: string;
  /** Its file name, which a copy of it is saved under too. */
  name: string;
  /** The title of the importer it comes with. */
  importer: string;
  /** Its JSON value, as the importer gives it. */
  value: unknown;
  /** Its text, laid out as the editor opens a copy of it. */
  text: string;
}

/**
 * The file an importer comes with that has the key `key` (`site:<id>` or
 * `reader:<name>`, see `siteRulesKey`): the file a copy of it, or a file of
 * the person's for the same site, takes the place of. Null when none has.
 */
export function shippedRulesOf(key: string): ShippedRules | null {
  for (const importer of screenImporters) {
    const file = builtInFiles(importer).find((b) => siteRulesKey(b.rules) === key);
    const raw = file && importer.sites?.files.find((b) => b.name === file.name);
    if (file && raw) {
      return {
        key,
        version: importer.version,
        name: file.name,
        importer: importer.title,
        value: raw.rules,
        text: `${JSON.stringify(raw.rules, null, 2)}\n`,
      };
    }
  }
  return null;
}

/**
 * The type of part a reader's pages are, as the files the importers come
 * with use it: a wiki when none says.
 */
export function partTypeOfReader(reader: string): 'wiki' | 'guide' | 'map' {
  for (const importer of screenImporters) {
    for (const file of importer.sites?.files ?? []) {
      const checked = checkSiteRules(file.rules);
      if (!checked.ok || !isSiteFile(checked.rules)) continue;
      const part = checked.rules.parts.find((p) => p.reader === reader);
      if (part && part.type !== 'video') return part.type;
    }
  }
  return 'wiki';
}

/**
 * What the importers say of a file whose form is right, by field, for the
 * editor: a part no importer has a reader for, and what each importer that
 * reads it finds in it. Pure: no importer is changed.
 */
export function importerNotesOf(rules: SiteRules): SiteRulesProblem[] {
  const importers = screenImporters;
  return [
    ...readerProblemsByField(rules, importers),
    ...importers
      .filter((importer) => readsFile(importer, rules))
      .flatMap((importer) => siteRulesProblemsOf(importer, rules)),
  ];
}

/**
 * What a file widens against the files the importers come with, in plain
 * words, for the importers of the Sites screen (`loadSites`): for "Set up
 * this site" to say before the file is saved and switched on.
 */
export const wideningsInWords = (rules: SiteRules): string[] => wideningsOf(rules, screenImporters);

/** What saving a checked file from the editor would do, for the editor to say first. */
export interface RulesSaving {
  /** The name it is saved under, which its contents give it. */
  name: string;
  /** The file it is saved over, or the file being edited, is switched on: saving switches it off. */
  on: boolean;
  /** Another file of the person's has that name: saving puts this one in its place. */
  replaces: boolean;
  /** The file being edited, when the new name is another: it is removed. */
  renamed: string | null;
}

/**
 * What saving `rules` would do, for the file of the person's named
 * `editing` (null for a new file), with the files of the Sites screen.
 */
export function savingOf(
  rules: SiteRules,
  editing: string | null,
  listed: readonly SiteEntry[] = useSites.getState().entries,
): RulesSaving {
  const name = siteRulesFileName(rules);
  const entries = listed.filter((entry) => entry.own);
  const there = entries.find((entry) => entry.name === name);
  const edited = editing ? entries.find((entry) => entry.name === editing) : undefined;
  return {
    name,
    on: Boolean(there?.on) || Boolean(edited?.on),
    replaces: there !== undefined && name !== editing,
    renamed: editing && editing !== name && edited ? editing : null,
  };
}

/**
 * Saves a file from the editor as "Add a rules file…" keeps one: checked,
 * under the name its contents give it, switched off (a file that was on is
 * off again), and the person asked to switch it on once they have seen its
 * hosts and what it widens. For a file of the person's saved under another
 * name (`editing`), the old file is removed. The name saved, or why not.
 */
export async function saveRulesText(
  text: string,
  editing: string | null,
  changesOf: ShippedRules | null = null,
): Promise<{ name: string } | { problem: string }> {
  useSites.setState({ refused: null, confirm: null });
  const checked = parseSiteRules(text);
  if (!checked.ok) return { problem: 'The file has problems, so it was not saved.' };
  const name = siteRulesFileName(checked.rules);
  // Only what differs from the shipped file is kept, when the person keeps their changes only.
  const kept =
    changesOf?.key === siteRulesKey(checked.rules) ? changesTextOf(text, changesOf) : text;
  const renamed = editing && editing !== name ? editing : null;
  try {
    const state = await sitesState();
    const off = [ownKey(name), ...(renamed ? [ownKey(renamed)] : [])];
    if (off.some((key) => state.switches.on[key])) {
      await shellSites().switch({
        on: Object.fromEntries(
          Object.entries(state.switches.on).filter(([key]) => !off.includes(key)),
        ),
        off: state.switches.off,
      });
    }
    await shellSites().add(name, kept);
    if (renamed) await shellSites().remove(renamed, ownKey(renamed));
  } catch (error) {
    await reload();
    return { problem: `Could not save ${name}: ${errorText(error)}` };
  }
  await reload();
  const { title, hosts } = describe(checked.rules, name);
  const widens = wideningsOf(checked.rules, screenImporters);
  askSwitchOn({ key: ownKey(name), name, title, hosts, widens }, true);
  useSites.setState((s) => (s.confirm ? { confirm: { ...s.confirm, saved: true } } : {}));
  return { name };
}

/**
 * The text of a file of changes that makes the whole file `text` from the
 * shipped file `shipped`: only what differs, with the version and mark of
 * the shipped file it was made on.
 */
export function changesTextOf(text: string, shipped: ShippedRules): string {
  const edited = JSON.parse(text.replace(/^\uFEFF/u, '')) as Record<string, unknown>;
  return changesFileText({
    buildsOn: shipped.key,
    changes: changesBetween(shipped.value, edited),
    madeOn: { version: shipped.version, mark: shippedMark(shipped.value) },
  });
}

/**
 * "Mark as seen" on a file of changes whose shipped file changed: the file
 * notes the shipped file it is laid over now, so its row no longer says it
 * changed. Its changes stay as they are; a file switched on stays on.
 */
export async function markShippedSeen(name: string): Promise<void> {
  try {
    const state = await sitesState();
    const own = state.own.find((file) => file.name === name);
    if (!own?.changes || !own.text) return;
    const base = shippedBaseOf(own.changes.buildsOn);
    if (!base) return;
    const value = JSON.parse(own.text.replace(/^\uFEFF/u, '')) as Record<string, unknown>;
    value.madeOn = { version: base.version, mark: shippedMark(base.value) };
    const text = `${JSON.stringify(value, null, 2)}\n`;
    const wasOn = isOn(own, state.switches);
    await shellSites().add(name, text);
    if (wasOn) {
      await shellSites().switch({
        on: { ...state.switches.on, [own.key]: await digestOf(text) },
        off: state.switches.off,
      });
    }
  } catch (error) {
    notify(`Could not change ${name}: ${errorText(error)}`, 'error');
  }
  await reload();
}

/** A saved page or data file the editor tries a file on, as the person picked it. */
export interface TrialPage {
  /** The page's HTML; empty for a data file. */
  html: string;
  /** The text of a saved data file (`.json`). */
  data?: string;
  /** The address it was saved from, for a page. */
  address: string | null;
}

/**
 * Tries a checked file on one saved page or data file with the importer
 * that tries pages, as "Try on a saved page…" does: what the reader
 * understood, or why it was not tried, in plain words. Nothing is kept and
 * nothing is fetched.
 */
export async function tryRulesOn(
  rules: SiteRules,
  page: TrialPage,
  importers: readonly AtlasImporter[] = screenImporters,
  openFrame: () => ReturnType<typeof openLayoutFrame> = () => openLayoutFrame(),
): Promise<{ result: SiteTrial; layout: TrialLayoutOutcome | null } | { problem: string }> {
  const trier = trierFor(rules, importers);
  if ('problem' in trier) return trier;
  const { importer } = trier;
  let url = page.address;
  if (page.data !== undefined) {
    url = hasRulesPage(rules) ? mapStartOf(rules) : null;
    if (!url) {
      return {
        problem:
          'This file has no map part read by rules, so a data file cannot be tried on it. Choose a page saved from the site instead.',
      };
    }
  }
  if (!url) return { problem: 'Give the address the page was saved from first.' };
  // A saved page is laid out by the app, with the sheets it holds, when the importer asks.
  const layouts = page.data === undefined ? trialLayouts(openFrame) : null;
  try {
    const result = await trySitePage(importer, {
      rules,
      url,
      html: page.html,
      ...(page.data === undefined ? {} : { data: page.data }),
      ...(layouts ? { layOut: (asked: PageLayoutRequest) => layouts.layOut(asked) } : {}),
    });
    return result
      ? { result, layout: layouts?.outcome() ?? null }
      : { problem: 'The importer could not try the file on this page.' };
  } catch (error) {
    return { problem: errorText(error) };
  } finally {
    layouts?.close();
  }
}

/** Whether a picked file is a saved data file rather than a page. */
export const isSavedDataFile = isDataFile;

/** Asks for a saved page or data file, as "Try on a saved page…" does. Null when the dialog was closed. */
export const pickTrialPage = (): Promise<{ name: string; text: string } | null> =>
  shellSites().pickPage();

/**
 * The guide to writing a site rules file, as the person saves it: the
 * format's (public) and what each importer says of its readers.
 */
export function siteRulesGuide(importers: readonly AtlasImporter[]): string {
  const notes = importers.flatMap((importer) => {
    const guide = importer.sites?.guide?.trim();
    return guide ? [guide] : [];
  });
  return [guideText.trimEnd(), ...notes].join('\n\n') + '\n';
}

/**
 * The tutorial on adding a site and fixing a rules file that the importers
 * come with (`sites.tutorial`), in Markdown; null when none does. The app
 * has none of its own: it shows what the importers give.
 */
export function siteRulesTutorial(importers: readonly AtlasImporter[]): string | null {
  const parts = importers.flatMap((importer) => {
    const tutorial = importer.sites?.tutorial?.trim();
    return tutorial ? [tutorial] : [];
  });
  return parts.length > 0 ? parts.join('\n\n') + '\n' : null;
}

/** "Rules file tutorial": shows the tutorial, or hides it. */
export function showRulesTutorial(open: boolean): void {
  useSites.setState({ tutorialOpen: open });
}

/** "Save the guide…" and "Save the schema…". */
export async function saveSiteRulesFile(what: 'guide' | 'schema'): Promise<void> {
  try {
    const saved = await shellSites().save(
      what,
      what === 'guide' ? siteRulesGuide(screenImporters) : schemaText,
    );
    if (saved) notify(`Saved ${saved.name}.`);
  } catch (error) {
    notify(`Could not save the ${what}: ${errorText(error)}`, 'error');
  }
}
