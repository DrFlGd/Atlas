import { useEffect, useState } from 'react';
import { sitesOffered } from '../features';
import { loadImporters } from '../state/importing';
import {
  editRulesFile,
  newRulesFile,
  openTrialInEditor,
  useRulesEditor,
} from '../state/rulesEditor';
import {
  WAY_NAMES,
  addSiteFile,
  askSwitchOn,
  closeTrial,
  httpsAddress,
  loadSites,
  markShippedSeen,
  removeSiteFile,
  saveSiteRulesFile,
  showRulesTutorial,
  switchSite,
  trialInWords,
  trialRead,
  trySavedPage,
  tryWithAddress,
  useSites,
  type SiteEntry,
  type SiteTrying,
} from '../state/siteRules';
import { useAtlas } from '../state/store';
import { UiIcon } from '../components/icons';
import { Heading } from '../importer/ui';
import { useLibrary } from '../state/libraryView';
import { rulesFileFor } from '../state/siteFacts';
import { openSiteSetup } from '../state/siteSetup';
import { RulesEditor } from './RulesEditor';
import { RevertConfirm } from './RulesForm';
import { RulesTutorial } from './RulesTutorial';
import { AddedFile } from './SiteSwitchOn';
import { fieldInWords } from '@atlas/importer-api';
import {
  acceptCheck,
  checksSummary,
  entryForName,
  keepAsCheck,
  removeCheck,
  showCheckDetails,
  tryAllChecks,
  tryChecks,
  useSiteChecks,
  type CheckView,
} from '../state/siteChecks';

/**
 * Site rules, in the Import workspace of Atlas Importer: the site rules
 * files the importers read sites by (`state/siteRules.ts`). Each file with
 * its site's name, the types of its parts, the hosts it names and the ways
 * of reading it offers, a switch, and what is wrong with it; "Set up a new
 * site…", which asks a few questions and makes a file; "Add a rules file…"
 * for a file of the person's, which is off until they have seen its hosts
 * and what it widens and switched it on; "Try on a saved page…" on every
 * file; the rules file editor (`RulesEditor.tsx`), on a file of the
 * person's ("Edit…"), a copy of a shipped file ("Edit a copy…") or a new
 * file ("New rules file…"); "Settings…", the same editor on the file's
 * settings as ordinary controls; "Back to the shipped file" on a file of
 * the person's that takes the place of a shipped file; the guide and the
 * schema to save for writing one; and "Rules file tutorial", where an
 * importer comes with one (`RulesTutorial.tsx`).
 */
export function SitesSettings() {
  const offered = useAtlas(sitesOffered);
  const phase = useSites((s) => s.phase);
  const entries = useSites((s) => s.entries);
  const error = useSites((s) => s.error);
  const folder = useSites((s) => s.folder);
  const tutorial = useSites((s) => s.tutorial !== null);
  const editorError = useRulesEditor((s) => s.error);
  const focus = useLibrary((s) => s.siteFocus);
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (__ATLAS_DOWNLOADS__ && offered) void loadImporters().then(loadSites);
  }, [offered]);
  // The saved pages kept as checks are tried again where the importers or a file changed.
  useEffect(() => {
    if (__ATLAS_DOWNLOADS__ && offered && phase === 'ready') void tryAllChecks(entries);
  }, [offered, phase, entries]);
  // The file of the site asked for (the shortcut of an import or of Add) comes into view.
  const focused = focus ? rulesFileFor(focus, entries) : null;
  const focusKey = focused?.key ?? null;
  useEffect(() => {
    if (!focusKey) return;
    document
      .querySelector(`[data-testid="site-row"][data-key="${CSS.escape(focusKey)}"]`)
      ?.scrollIntoView({ block: 'center' });
  }, [focusKey]);
  if (!__ATLAS_DOWNLOADS__ || !offered) return null;
  const words = query.trim().toLowerCase();
  const matches = (entry: SiteEntry) =>
    !words ||
    entry.title.toLowerCase().includes(words) ||
    entry.name.toLowerCase().includes(words) ||
    entry.hosts.some((host) => host.includes(words));
  const own = entries.filter((entry) => entry.own && matches(entry));
  const builtIn = entries.filter((entry) => !entry.own && matches(entry));
  return (
    <>
      <section className="site-rules" aria-label="Site rules" data-testid="settings-sites">
        <header className="page-head">
          <Heading
            level={1}
            line="How each site is read: one rules file for each site."
            infoLabel="About site rules files"
            infoTestId="sites-info"
            info={
              <>
                <span className="imp-pop-line">
                  A site rules file describes a site: its name, its addresses, the ways its pages
                  can be read, the pause between pages, how many at a time and its licence. A file
                  only describes a site: it holds no program.
                </span>
                <span className="imp-pop-line">
                  Shipped files come with the importers, and you can add your own. A file you add
                  wins over a shipped file while it is on, and says so. A file of yours that reads
                  more than a shipped file, or reads a site they refuse, says so before it is on.
                </span>
                <span className="imp-pop-line">
                  Some things no file changes: the app always says who it is, follows a site’s
                  robots.txt when it reads by itself, pauses between pages, stops when a site keeps
                  asking it to slow down and never answers a check that you are a person.
                </span>
                <span className="imp-pop-line">
                  The guide tells you, or anyone helping you, how to write a site rules file, and
                  the schema describes its fields for a program that checks one. Where the importers
                  come with a tutorial, “Rules file tutorial” shows it: how to add a site and how to
                  fix a file, step by step.
                </span>
              </>
            }
          >
            Site rules
          </Heading>
          <span className="page-head-actions">
            <NewSite />
            <button
              type="button"
              className="button"
              data-testid="sites-add"
              title="Adds a rules file you have. It is checked first and stays off until you switch it on."
              onClick={() => void addSiteFile()}
            >
              Add a rules file…
            </button>
            <button
              type="button"
              className="button"
              data-testid="sites-new"
              title="Opens the editor on a new file, beside what the importer reads from a page you saved"
              onClick={() => {
                newRulesFile();
              }}
            >
              New rules file…
            </button>
          </span>
        </header>
        <div className="page-body touch-scroll" data-scroll-root>
          <div className="site-rules-tools">
            <label className="imp-find">
              <UiIcon name="search" size={16} />
              <span className="visually-hidden">Find a site</span>
              <input
                type="search"
                placeholder="Find a site by its name or address"
                data-testid="sites-find"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                }}
              />
            </label>
            <span className="imp-grow" />
            {tutorial ? (
              <button
                type="button"
                className="button button-small"
                data-testid="sites-tutorial"
                title="How to add a site and fix a rules file, step by step"
                onClick={() => {
                  showRulesTutorial(true);
                }}
              >
                Rules file tutorial
              </button>
            ) : null}
            <button
              type="button"
              className="button button-small"
              data-testid="sites-save-guide"
              onClick={() => void saveSiteRulesFile('guide')}
            >
              Save the guide…
            </button>
            <button
              type="button"
              className="button button-small"
              data-testid="sites-save-schema"
              onClick={() => void saveSiteRulesFile('schema')}
            >
              Save the schema…
            </button>
          </div>
          {folder ? (
            <p className="imp-note-line">
              Your files are kept in <span className="path-inline">{folder}</span>.
            </p>
          ) : null}
          <AddedFile />
          {editorError ? (
            <p className="small" role="alert" data-testid="sites-editor-error">
              {editorError}
            </p>
          ) : null}
          {phase === 'failed' ? (
            <p className="small" role="alert">
              Could not read the Sites folder: {error}
            </p>
          ) : null}
          {own.length > 0 ? (
            <>
              <h2 className="imp-cap site-rules-title">Your files</h2>
              <SiteList entries={own} focus={focusKey} />
            </>
          ) : null}
          {builtIn.length > 0 ? (
            <>
              <h2 className="imp-cap site-rules-title">Shipped files</h2>
              <SiteList entries={builtIn} focus={focusKey} />
            </>
          ) : phase === 'ready' && own.length === 0 ? (
            <p className="imp-empty">
              {words
                ? 'No rules file matches.'
                : 'No importer of this app reads sites by site rules files.'}
            </p>
          ) : null}
        </div>
      </section>
      <RulesEditor />
      <RulesTutorial />
    </>
  );
}

/** "Set up a new site…": asks for an address of the site, then opens the set-up with it. */
function NewSite() {
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState('');
  const good = httpsAddress(address) !== null;
  if (!open) {
    return (
      <button
        type="button"
        className="button button-primary"
        data-testid="sites-set-up"
        title="A few short questions make a rules file for a site Atlas has not seen"
        onClick={() => {
          setOpen(true);
        }}
      >
        <UiIcon name="sparkle" size={16} /> Set up a new site…
      </button>
    );
  }
  return (
    <form
      className="site-rules-new"
      data-testid="sites-set-up-form"
      onSubmit={(event) => {
        event.preventDefault();
        const url = httpsAddress(address);
        if (!url) return;
        setOpen(false);
        setAddress('');
        void openSiteSetup(url);
      }}
    >
      <label className="visually-hidden" htmlFor="sites-set-up-address">
        An address of a page on the site
      </label>
      <input
        id="sites-set-up-address"
        className="text-input"
        type="url"
        autoFocus
        placeholder="An address of a page on the site"
        data-testid="sites-set-up-address"
        value={address}
        onChange={(event) => {
          setAddress(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            setOpen(false);
          }
        }}
      />
      <button
        type="submit"
        className="button button-primary"
        data-testid="sites-set-up-start"
        disabled={!good}
      >
        Set up
      </button>
      <button
        type="button"
        className="button"
        onClick={() => {
          setOpen(false);
        }}
      >
        Cancel
      </button>
    </form>
  );
}

function SiteList({ entries, focus }: { entries: readonly SiteEntry[]; focus: string | null }) {
  return (
    <ul className="profile-list site-rules-list" data-testid="sites-list">
      {entries.map((entry) => (
        <SiteRow key={entry.key} entry={entry} focused={entry.key === focus} />
      ))}
    </ul>
  );
}

function SiteRow({ entry, focused }: { entry: SiteEntry; focused: boolean }) {
  const trying = useSites((s) => (s.trying?.key === entry.key ? s.trying : null));
  const [reverting, setReverting] = useState<'ask' | 'working' | null>(null);
  // A file whose form is right, with simple choices: a site file or a reader's defaults.
  const settable = entry.editable && entry.readable && entry.refusal === null;
  const facts = entry.refusal
    ? ['Refused: the importers never read these sites']
    : [
        entry.defaults ? 'For every site its reader recognises by address' : entry.types.join(', '),
        entry.ways.length > 0
          ? entry.ways.map((way) => WAY_NAMES[way]).join(', ')
          : entry.defaults
            ? ''
            : 'Ways of its reader',
      ].filter(Boolean);
  const usable = entry.readable || entry.on;
  return (
    <li
      className="profile-row pack-row"
      data-testid="site-row"
      data-key={entry.key}
      data-on={entry.on}
      data-focused={focused ? 'true' : undefined}
    >
      <div className="pack-info">
        <span>
          <strong>{entry.title}</strong>{' '}
          {entry.replacedBy ? <span className="badge">Your file is used</span> : null}
          {entry.replaces ? <span className="badge">In place of the shipped file</span> : null}
        </span>
        <span className="muted small">
          {entry.name}
          {entry.importer ? ` · Comes with ${entry.importer}` : ''}
        </span>
        {facts.length > 0 ? <span className="muted small">{facts.join(' · ')}</span> : null}
        {entry.hosts.length > 0 ? (
          <span className="muted small" data-testid="site-hosts">
            {entry.hosts.length === 1 ? 'Host: ' : 'Hosts: '}
            {entry.hosts.join(', ')}
          </span>
        ) : null}
        {entry.refusal ? <span className="small">{entry.refusal}</span> : null}
        {entry.replacedBy ? (
          <span className="small">
            Your file {entry.replacedBy} is switched on and is used in place of this one.
          </span>
        ) : null}
        {entry.legacyPause ? (
          <span className="small">
            This file uses the old pause field in seconds. Use pauseMs in milliseconds instead.
          </span>
        ) : null}
        {entry.widens.length > 0 ? (
          <div className="small" data-testid="site-widens">
            It widens the limits of the shipped files, or takes the place of one of the importers’
            readers:
            <ul className="sites-widens">
              {entry.widens.map((widening) => (
                <li key={widening}>{widening}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {entry.buildsOn ? <BuildsOnNote entry={entry} /> : null}
        {entry.problems.length > 0 ? (
          <ul className="small sites-problems" data-testid="site-problems">
            {entry.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        ) : null}
        <div className="row-actions">
          <label className="switch">
            <input
              type="checkbox"
              role="switch"
              data-testid="site-switch"
              checked={entry.on}
              disabled={!usable}
              aria-label={`${entry.title}: ${entry.on ? 'on' : 'off'}`}
              onChange={(event) => {
                if (event.target.checked && entry.own) askSwitchOn(entry);
                else void switchSite(entry.key, event.target.checked);
              }}
            />
            <span className="switch-track" aria-hidden="true" />
            {entry.on ? 'On' : 'Off'}
          </label>
          <button
            type="button"
            className="button button-small"
            data-testid="site-try"
            data-tryable={entry.tryable}
            onClick={() => void trySavedPage(entry)}
          >
            Try on a saved page…
          </button>
          {entry.editable ? (
            <button
              type="button"
              className="button button-small"
              data-testid="site-edit"
              onClick={() => void editRulesFile(entry)}
            >
              {entry.own ? 'Edit…' : 'Edit a copy…'}
            </button>
          ) : null}
          {settable ? (
            <button
              type="button"
              className="button button-small"
              data-testid="site-settings"
              onClick={() => void editRulesFile(entry, undefined, 'form')}
            >
              Settings…
            </button>
          ) : null}
          {entry.own ? (
            <button
              type="button"
              className="button button-small"
              data-testid="site-remove"
              onClick={() => void removeSiteFile(entry.name)}
            >
              Remove
            </button>
          ) : null}
          {entry.own && entry.shipped && reverting === null ? (
            <button
              type="button"
              className="button button-small"
              data-testid="site-revert"
              onClick={() => {
                setReverting('ask');
              }}
            >
              Back to the shipped file
            </button>
          ) : null}
        </div>
        {entry.own && entry.shipped && reverting !== null ? (
          <RevertConfirm
            name={entry.name}
            importer={entry.shipped.importer}
            saved
            working={reverting === 'working'}
            onConfirm={() => {
              setReverting('working');
              void removeSiteFile(entry.name).then(() => {
                setReverting(null);
              });
            }}
            onCancel={() => {
              setReverting(null);
            }}
          />
        ) : null}
        <ChecksOf entry={entry} />
        {trying ? <SiteTrialCard trying={trying} entry={entry} /> : null}
      </div>
    </li>
  );
}

/**
 * On a file of the person's that holds only changes to a shipped file:
 * which file it builds on and which version, what it changes, and, after an
 * update, that the shipped file changed under it.
 */
function BuildsOnNote({ entry }: { entry: SiteEntry }) {
  const on = entry.buildsOn;
  if (!on) return null;
  const count = on.changes.length;
  return (
    <div className="small sites-builds-on" data-testid="site-builds-on">
      {on.importer ? (
        <p>
          Builds on the shipped file {on.name} (version {on.version} of {on.importer}): it holds
          only your {count === 1 ? 'change' : `${count.toLocaleString('en')} changes`}, laid over
          the shipped file each time the site is read.
        </p>
      ) : (
        <p className="download-error" role="alert" data-testid="site-builds-on-missing">
          It builds on the shipped file {on.name}, and no importer of this app comes with it now. It
          holds only your changes, so the site is not read with it. Remove it, or put a full file
          for the site in its place.
        </p>
      )}
      {count > 0 ? (
        <details>
          <summary>Your changes</summary>
          <ul>
            {on.changes.map((change) => (
              <li key={change.field}>
                {fieldInWords(change.field)}
                {change.removed ? ' (taken out)' : ''}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {on.changed ? (
        <div className="sites-builds-on-changed" data-testid="site-builds-on-changed">
          <p>
            The shipped file changed since you made your changes
            {on.madeOn ? ` (you made them on version ${on.madeOn})` : ''}. Your changes are laid
            over the new one. Try the file on a saved page to see that it still reads as you want.
          </p>
          <button
            type="button"
            className="button button-small"
            data-testid="site-builds-on-seen"
            onClick={() => void markShippedSeen(entry.name)}
          >
            I have looked at it
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The saved pages kept as checks of a file's name, on the row of the file
 * of that name in force: how many read differently now, "Try all checks
 * now", and the details of each (what it expected and what it reads now),
 * with "Accept the new result" and "Remove the check".
 */
function ChecksOf({ entry }: { entry: SiteEntry }) {
  const entries = useSites((s) => s.entries);
  const checks = useSiteChecks((s) => s.byName[entry.name]);
  const open = useSiteChecks((s) => s.open === entry.name);
  const summary = checksSummary(checks);
  if (!summary || !checks || entryForName(entry.name, entries)?.key !== entry.key) return null;
  const differ = checks.checks.some((check) => check.differences.length > 0);
  return (
    <div
      className={`small sites-checks${differ ? ' sites-checks-differ' : ''}`}
      data-testid="site-checks"
      data-differ={differ}
    >
      <p data-testid="site-checks-summary">
        <strong>Checks:</strong> {summary}
      </p>
      <div className="row-actions wrap">
        <button
          type="button"
          className="button button-small"
          data-testid="site-checks-details"
          aria-expanded={open}
          onClick={() => {
            showCheckDetails(open ? null : entry.name);
          }}
        >
          {open ? 'Hide the details' : 'Details'}
        </button>
        <button
          type="button"
          className="button button-small"
          data-testid="site-checks-try"
          disabled={checks.trying}
          onClick={() => void tryChecks(entry.name, entries, true)}
        >
          Try all checks now
        </button>
      </div>
      {open ? (
        <ul className="sites-check-list" data-testid="site-check-list">
          {checks.checks.map((check) => (
            <CheckRow key={check.id} check={check} name={entry.name} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function CheckRow({ check, name }: { check: CheckView; name: string }) {
  const same = check.now !== null && check.differences.length === 0;
  return (
    <li className="sites-check" data-testid="site-check" data-same={same}>
      <p>
        <span className="path-inline">{check.name}</span>
        {check.shipped ? ' · comes with the importer' : ''}
        {' · '}
        {check.now === null ? 'Not tried yet' : same ? 'Reads the same' : 'Reads differently'}
      </p>
      {check.problem ? <p className="download-error">{check.problem}</p> : null}
      {check.differences.length > 0 ? (
        <table className="sites-check-table" data-testid="site-check-differences">
          <thead>
            <tr>
              <th scope="col">What</th>
              <th scope="col">Expected</th>
              <th scope="col">Now</th>
            </tr>
          </thead>
          <tbody>
            {check.differences.map((difference) => (
              <tr key={difference.fact}>
                <th scope="row">{difference.name}</th>
                <td>{difference.expected}</td>
                <td>{difference.now}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {check.shipped ? null : (
        <div className="row-actions wrap">
          {check.differences.length > 0 ? (
            <button
              type="button"
              className="button button-small"
              data-testid="site-check-accept"
              onClick={() => void acceptCheck(name, check.id)}
            >
              Accept the new result
            </button>
          ) : null}
          <button
            type="button"
            className="button button-small"
            data-testid="site-check-remove"
            onClick={() => void removeCheck(name, check.id)}
          >
            Remove the check
          </button>
        </div>
      )}
    </li>
  );
}

/** "Try on a saved page": the page's address when it gives none, then what the reader understood. */
function SiteTrialCard({ trying, entry }: { trying: SiteTrying; entry: SiteEntry }) {
  const [address, setAddress] = useState('');
  const [wrong, setWrong] = useState(false);
  const [kept, setKept] = useState(false);
  const result = trying.result;
  const lines = result ? trialInWords(result, trying.layout ?? null) : [];
  return (
    <div
      className="download-confirm sites-trial"
      role="group"
      aria-label={
        trying.phase === 'untried'
          ? `${trying.title}: not tried`
          : `${trying.title} tried on ${trying.page}`
      }
      data-testid="site-trial"
    >
      {trying.phase === 'untried' ? (
        <p>
          <strong>{trying.title}</strong> cannot be tried on a saved page, so no page was asked for.
        </p>
      ) : (
        <p>
          <strong>{trying.title}</strong> tried on{' '}
          <span className="path-inline">{trying.page}</span>
          {trying.address ? (
            <>
              , the page at <span className="path-inline">{trying.address}</span>
            </>
          ) : null}
          . Nothing was kept, and nothing was downloaded.
        </p>
      )}
      {trying.phase === 'address' ? (
        <form
          className="sites-trial-address"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void tryWithAddress(address).then((ok) => {
              setWrong(!ok);
            });
          }}
        >
          <label htmlFor="site-trial-address">
            The page does not say its own address. Which address was it saved from?
          </label>
          <div className="row-actions wrap">
            <input
              id="site-trial-address"
              className="text-input"
              type="url"
              inputMode="url"
              placeholder="https://"
              data-testid="site-trial-address"
              value={address}
              onChange={(event) => {
                setAddress(event.target.value);
              }}
            />
            <button type="submit" className="button button-primary" data-testid="site-trial-go">
              Try it
            </button>
          </div>
          {wrong ? (
            <p className="small" role="alert">
              Give the whole address, starting with https://.
            </p>
          ) : null}
        </form>
      ) : null}
      {trying.phase === 'trying' ? (
        <p className="muted">
          {trying.address ? 'Trying the file on the page…' : 'Trying the file on the data…'}
        </p>
      ) : null}
      {trying.phase === 'failed' || trying.phase === 'untried' ? (
        <p className="download-error" role="alert">
          {trying.error}
        </p>
      ) : null}
      {trying.words && trying.words.length > 0 ? (
        <ul className="sites-trial-facts" data-testid="site-trial-facts">
          {trying.words.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
      {result && lines.length > 0 ? (
        <ul className="sites-trial-facts" data-testid="site-trial-facts">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
      {result?.text ? (
        <blockquote className="sites-trial-text" data-testid="site-trial-text">
          {result.text}
        </blockquote>
      ) : null}
      {result && result.problems.length > 0 ? (
        <>
          <p>
            {!trialRead(result)
              ? result.type === 'map' || !trying.address
                ? 'The file did not read the data:'
                : 'The file did not read the page:'
              : result.problems.length === 1
                ? 'One thing went wrong:'
                : 'These things went wrong:'}
          </p>
          <ul className="sites-problems" data-testid="site-trial-problems">
            {result.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </>
      ) : result ? (
        <p className="muted small">Every selector of the file matched on this page.</p>
      ) : null}
      {result?.page && entry.editable ? (
        <p className="muted small">
          The editor shows the page as Atlas would show it, laid out as Guides lays it out, and
          tries the file again as you change it.
        </p>
      ) : null}
      {kept ? (
        <p className="muted small" role="status" data-testid="site-trial-kept">
          Kept as a check. After a new version of the Importer, or a change of this file, the app
          tries it again and says on this screen if it reads differently.
        </p>
      ) : null}
      <div className="row-actions wrap">
        {result && trying.phase === 'done' && !trying.words && !kept ? (
          <button
            type="button"
            className="button"
            data-testid="site-trial-keep"
            title="Keeps the page beside the file, with what it read now, to try it again later"
            onClick={() => {
              void keepAsCheck(entry).then(setKept);
            }}
          >
            Keep as a check
          </button>
        ) : null}
        {entry.editable && result && trying.address && trying.phase === 'done' ? (
          <button
            type="button"
            className="button"
            data-testid="site-trial-choose"
            title="Shows the page to press the part a field of the file names"
            onClick={() => void openTrialInEditor(entry, true)}
          >
            Choose on the page
          </button>
        ) : null}
        {entry.editable && trying.phase !== 'address' && trying.phase !== 'untried' ? (
          <button
            type="button"
            className="button"
            data-testid="site-trial-editor"
            onClick={() => void openTrialInEditor(entry)}
          >
            Open in the editor
          </button>
        ) : null}
        <button
          type="button"
          className="button"
          data-testid="site-trial-close"
          onClick={() => {
            closeTrial();
          }}
        >
          Close
        </button>
      </div>
    </div>
  );
}
