import {
  RULES_READER,
  checkSuggestions,
  parseSiteRules,
  problemText,
  setupAnswersFrom,
  setupHostOf,
  setupProblems,
  setupRulesText,
  setupSteps,
  siteRulesFileName,
  siteRulesHosts,
  type AtlasImporter,
  type SetupAnswers,
  type SetupPageData,
  type SetupProblem,
  type SetupStep,
  type SiteSuggestions,
} from '@atlas/importer-api';
import { create } from 'zustand';
import { notify } from './actions';
import {
  canSetUp,
  cancelSetupPage,
  loadImporters,
  readSetupPage,
  setDraft,
  submitAddresses,
} from './importing';
import { openSettings } from './libraryView';
import type { PageWaiting } from './pageWindow';
import { editRulesFile } from './rulesEditor';
import {
  importerNotesOf,
  loadSites,
  ownKey,
  saveRulesText,
  switchSite,
  useSites,
  wideningsInWords,
} from './siteRules';

/**
 * "Set up this site" (the questions and the file they make are in
 * `siteSetup.ts` of `@atlas/importer-api`): when the person adds an address
 * that no site rules file covers, the steps of adding offer to set the site
 * up. The page opens in a window of the app on the person's computer, the
 * importer suggests answers from it (`ImporterSites.suggest`), the person
 * answers a few questions, and the file is shown, checked as every file is,
 * saved as a file of the person's (which wins over a shipped file of the
 * same site), switched on, and the address is added again with it.
 *
 * The page's copy is kept in memory while the questions are open, and is
 * handed to the rules file editor as its example page when the person opens
 * the file there; it is never written anywhere or sent anywhere.
 */

/** Where the page stands: not looked at, opening in the window, read, or not read and why. */
export type SetupLook =
  | { kind: 'none' }
  | { kind: 'waiting'; pick: boolean; waiting: PageWaiting | null }
  | { kind: 'read' }
  | { kind: 'failed'; message: string };

/** What saving did: the name the file was saved under, or why not. */
export type SetupSaved = { kind: 'saved'; name: string } | { kind: 'failed'; message: string };

export interface SiteSetupState {
  /** Open on an address; null when closed. */
  address: string | null;
  /** The importer that would read the file: the first whose readers take files read by `rules`. */
  importerId: string | null;
  look: SetupLook;
  /** The page as the window showed it, in memory only. */
  page: SetupPageData | null;
  /** What the importer suggested from the page; null without the page. */
  suggestions: SiteSuggestions | null;
  /** Whether the window showed a check that the reader is a person while it waited. */
  sawCheck: boolean;
  answers: SetupAnswers | null;
  /** The step shown; null for the first, the page. */
  step: SetupStep | null;
  saving: boolean;
  saved: SetupSaved | null;
}

const CLOSED: SiteSetupState = {
  address: null,
  importerId: null,
  look: { kind: 'none' },
  page: null,
  suggestions: null,
  sawCheck: false,
  answers: null,
  step: null,
  saving: false,
  saved: null,
};

export const useSiteSetup = create<SiteSetupState>(() => ({ ...CLOSED }));

const set = useSiteSetup.setState;
const get = useSiteSetup.getState;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The importer whose readers take a file read by `rules` and that suggests, else any that reads such files. */
function setupImporter(importers: readonly AtlasImporter[]): AtlasImporter | null {
  const reading = importers.filter((i) => i.sites?.readers.includes(RULES_READER) === true);
  return reading.find((i) => i.sites?.suggest !== undefined) ?? reading[0] ?? null;
}

async function importerOfSetup(): Promise<AtlasImporter | null> {
  const id = get().importerId;
  const importers = await loadImporters();
  return importers.find((i) => i.id === id) ?? null;
}

/** "Set up this site": opens the questions on an address; nothing is read until the person asks. */
export async function openSiteSetup(address: string): Promise<void> {
  const importers = await loadImporters();
  const importer = canSetUp(importers) ? setupImporter(importers) : null;
  if (!importer || setupHostOf(address) === null) {
    notify('This app cannot set up that site: no importer reads sites by rules files.', 'error');
    return;
  }
  // The Sites screen's importers, for what a file widens and what the importers say of it.
  void loadSites(importers);
  set({
    ...CLOSED,
    address: address.trim(),
    importerId: importer.id,
    answers: setupAnswersFrom(address, null),
  });
}

export async function closeSiteSetup(): Promise<void> {
  if (get().look.kind === 'waiting') await cancelSetupPage();
  set({ ...CLOSED });
}

/** Whether a note of the waiting window says the page asks whether the reader is a person. */
const saysCheck = (note: string | null | undefined) =>
  typeof note === 'string' && /person|check/iu.test(note);

/**
 * Opens the page in the app's window and suggests answers from it; with
 * `pick`, the person first presses on the part of the page that holds the
 * text. The answers given so far are kept, but for what the page suggests
 * on its first look (or, after a pick, the text).
 */
export async function lookAtPage(pick = false): Promise<void> {
  const { address, look } = get();
  if (!address || look.kind === 'waiting') return;
  const importer = await importerOfSetup();
  if (!importer) {
    set({ look: { kind: 'failed', message: 'The importer that reads site rules files is gone.' } });
    return;
  }
  set({ look: { kind: 'waiting', pick, waiting: null } });
  const read = await readSetupPage(address, importer, pick, (waiting) => {
    if (get().address !== address) return;
    set((s) => ({
      look: { kind: 'waiting', pick, waiting },
      sawCheck: s.sawCheck || saysCheck(waiting.note),
    }));
  });
  if (get().address !== address) return;
  if (read.state === 'cancelled') {
    set({ look: get().page ? { kind: 'read' } : { kind: 'none' } });
    return;
  }
  if (read.state === 'failed') {
    set({ look: { kind: 'failed', message: read.message } });
    return;
  }
  let suggestions: SiteSuggestions | null = null;
  try {
    suggestions = checkSuggestions(await importer.sites?.suggest?.(read.page));
  } catch (error) {
    console.error(error);
  }
  const before = get();
  const fresh = setupAnswersFrom(address, suggestions, before.sawCheck);
  const answers =
    pick && before.answers
      ? { ...before.answers, content: fresh.content }
      : before.page && before.answers
        ? before.answers
        : fresh;
  set({ look: { kind: 'read' }, page: read.page, suggestions, answers });
}

/** Stops waiting for the page and closes its window. */
export async function stopLooking(): Promise<void> {
  await cancelSetupPage();
  set({ look: get().page ? { kind: 'read' } : { kind: 'none' } });
}

/** Changes some answers. */
export function answer(change: Partial<SetupAnswers>): void {
  const { answers } = get();
  if (answers) set({ answers: { ...answers, ...change }, saved: null });
}

/** The steps that apply to the answers now. */
export const stepsOf = (answers: SetupAnswers | null): SetupStep[] =>
  answers ? setupSteps(answers) : [];

/** Goes to a step; null for the first, the page. */
export function goToStep(step: SetupStep | null): void {
  set({ step });
}

/** The next step, or the one before, of those that apply. */
export function moveStep(by: 1 | -1): void {
  const { step, answers } = get();
  const steps = stepsOf(answers);
  const at = step === null ? -1 : steps.indexOf(step);
  const next = at + by;
  set({ step: next < 0 ? null : (steps[Math.min(next, steps.length - 1)] ?? null) });
}

/** The problems of the answers on one step. */
export const problemsOn = (answers: SetupAnswers | null, step: SetupStep): SetupProblem[] =>
  answers ? setupProblems(answers).filter((problem) => problem.step === step) : [];

/** The file the answers make, as it would be saved, and what is wrong with it. */
export interface SetupFile {
  text: string;
  /** The name it is saved under. */
  name: string | null;
  hosts: string[];
  /** Problems of the answers, of the file's form, and what the importers say of it, in words. */
  problems: string[];
  /** What it widens against the files the importers come with, in words. */
  widens: string[];
}

export function setupFileOf(answers: SetupAnswers, today = new Date()): SetupFile {
  const text = setupRulesText(answers, today);
  const asked = setupProblems(answers).map((problem) => problem.message);
  const checked = parseSiteRules(text);
  if (!checked.ok) {
    return {
      text,
      name: null,
      hosts: [],
      problems: [...asked, ...checked.problems.map(problemText)],
      widens: [],
    };
  }
  return {
    text,
    name: siteRulesFileName(checked.rules),
    hosts: siteRulesHosts(checked.rules),
    problems: [...asked, ...importerNotesOf(checked.rules).map(problemText)],
    widens: wideningsInWords(checked.rules),
  };
}

/**
 * Saves the file as a file of the person's, as the rules file editor saves
 * one (`saveRulesText`), then, with `start`, switches it on and adds the
 * address again: the importer reads the site by it from now on. The person
 * saw the hosts it names and what it widens on the last step.
 */
export async function saveSetup(start: boolean): Promise<void> {
  const { answers, address, saving } = get();
  if (!answers || !address || saving) return;
  const file = setupFileOf(answers);
  if (file.problems.length > 0 || !file.name) {
    set({ saved: { kind: 'failed', message: 'The file has problems, so it was not saved.' } });
    return;
  }
  set({ saving: true, saved: null });
  try {
    const saved = await saveRulesText(file.text, null);
    if ('problem' in saved) {
      set({ saving: false, saved: { kind: 'failed', message: saved.problem } });
      return;
    }
    set({ saved: { kind: 'saved', name: saved.name } });
    if (!start) {
      set({ saving: false });
      return;
    }
    await switchSite(ownKey(saved.name), true);
    set({ ...CLOSED });
    setDraft(address);
    await submitAddresses(address);
  } catch (error) {
    set({ saving: false, saved: { kind: 'failed', message: errorText(error) } });
  }
}

/**
 * Opens the saved file in the rules file editor (in Settings, Sites), with
 * the page opened in the window as its example page, and closes the
 * questions.
 */
export async function openSetupInEditor(): Promise<void> {
  const { saved, page, address } = get();
  if (saved?.kind !== 'saved') return;
  const entry = useSites.getState().entries.find((e) => e.own && e.name === saved.name);
  await closeSiteSetup();
  openSettings();
  await editRulesFile(
    {
      key: ownKey(saved.name),
      name: saved.name,
      title: entry?.title ?? saved.name,
      own: true,
      importer: null,
    },
    page
      ? {
          name: 'The page opened in the window',
          text: page.html,
          data: false,
          address: page.url || address,
        }
      : undefined,
    'form',
  );
}
