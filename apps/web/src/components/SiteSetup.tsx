import {
  KNOWN_LICENCE_NAMES,
  RULES_READER,
  type ReadingWay,
  type SetupAnswers,
  type SetupStep,
  type SiteSuggestions,
} from '@atlas/importer-api';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { PagePicker } from '../library/PagePicker';
import type { PickField } from '../state/selectorPick';
import { noteText } from '../state/pageWindow';
import {
  answer,
  closeSiteSetup,
  goToStep,
  lookAtPage,
  moveStep,
  openSetupInEditor,
  problemsOn,
  saveSetup,
  setupFileOf,
  stepsOf,
  stopLooking,
  useSiteSetup,
} from '../state/siteSetup';
import { InfoTip } from '../importer/ui';
import { UiIcon } from './icons';
import { WaysChoice } from './SiteReading';

/**
 * "Set up this site" (`state/siteSetup.ts`): a site rules file for a site
 * no file covers, made from a few questions, one step at a time, over the
 * whole window: the steps listed at the left, the question in the middle,
 * and what the importer made of the page at the right, with the rules file
 * so far. The first step opens the page in a window of the app to suggest
 * answers; the last shows the file, checked, with the hosts it names,
 * before it is saved as the person's own file and the address is added
 * again with it.
 */

const STEP_TITLES: Record<SetupStep, string> = {
  what: 'What the site is',
  game: 'The game and the site',
  how: 'How its pages are read',
  text: 'Where the text is',
  pages: 'Which pages are read',
  leaveOut: 'What is left out',
  pace: 'How fast',
  pictures: 'Pictures',
  licence: 'Licence',
  check: 'Check and save',
};

/** The lines of a list typed one per line, kept as typed until the file is made. */
const linesOf = (text: string) => text.split('\n');

export function SiteSetup() {
  const address = useSiteSetup((s) => s.address);
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (address && !dialog.open) dialog.showModal();
    if (!address && dialog.open) dialog.close();
  }, [address]);
  if (!__ATLAS_DOWNLOADS__) return null;
  return (
    <dialog
      ref={ref}
      className="dialog site-setup-dialog"
      aria-labelledby={titleId}
      data-testid="site-setup"
      onCancel={(event) => {
        event.preventDefault();
        void closeSiteSetup();
      }}
    >
      {address ? <SetupBody titleId={titleId} address={address} /> : null}
    </dialog>
  );
}

/** What each step asks, in one line, for the list of steps. */
const STEP_LINES: Record<SetupStep, string> = {
  what: 'A wiki, a guide site or maps',
  game: 'The game it is about',
  how: 'By itself, in a window or as you browse',
  text: 'The part of a page that holds its text',
  pages: 'Where its list of pages comes from',
  leaveOut: 'Parts of a page and pages to skip',
  pace: 'The pause between pages, and how many at a time',
  pictures: 'Whether its pictures are downloaded',
  licence: 'What the site says about its pages',
  check: 'It becomes a file of yours',
};

/** The host of an address, without `www.`; the address when it is none. */
const hostOfAddress = (address: string) => {
  try {
    return new URL(address).hostname.replace(/^www\./u, '');
  } catch {
    return address;
  }
};

function SetupBody({ titleId, address }: { titleId: string; address: string }) {
  const step = useSiteSetup((s) => s.step);
  const answers = useSiteSetup((s) => s.answers);
  const look = useSiteSetup((s) => s.look);
  const suggestions = useSiteSetup((s) => s.suggestions);
  const steps = stepsOf(answers);
  const at = step === null ? 0 : steps.indexOf(step) + 1;
  const problems = step && step !== 'check' ? problemsOn(answers, step) : [];
  const next = step === null ? steps[0] : steps[steps.indexOf(step) + 1];
  const file = answers ? setupFileOf(answers) : null;
  return (
    <div className="site-setup" data-step={step ?? 'page'}>
      <header className="site-setup-head">
        <span className="site-setup-icon" aria-hidden="true">
          <UiIcon name="sparkle" size={20} />
        </span>
        <div className="site-setup-title">
          <h2 id={titleId}>Set up this site</h2>
          <p>
            Atlas has not seen <strong>{hostOfAddress(address)}</strong>. A few short questions make
            its rules file.
          </p>
        </div>
        <span className="imp-chip" data-testid="site-setup-at">
          Step {at + 1} of {steps.length + 1}
        </span>
        <button
          type="button"
          className="button"
          aria-label="Close"
          title="Closes the set-up. The answers are not kept."
          data-testid="site-setup-close"
          onClick={() => void closeSiteSetup()}
        >
          <UiIcon name="close" size={16} /> Close
        </button>
      </header>
      <div className="site-setup-columns">
        <nav className="site-setup-steps" aria-label="Steps">
          <ol className="imp-stages imp-stages-upright">
            {[null, ...steps].map((one, index) => {
              const state = index < at ? 'done' : index === at ? 'now' : 'todo';
              return (
                <li
                  key={one ?? 'page'}
                  className={`imp-stage imp-stage-${state}`}
                  data-state={state}
                  aria-current={state === 'now' ? 'step' : undefined}
                >
                  <span className="imp-stage-mark" aria-hidden="true">
                    {state === 'done' ? <UiIcon name="check" size={16} /> : index + 1}
                  </span>
                  <button
                    type="button"
                    className="imp-stage-text site-setup-step-button"
                    data-testid={`site-setup-go-${one ?? 'page'}`}
                    disabled={look.kind === 'waiting'}
                    onClick={() => {
                      goToStep(one);
                    }}
                  >
                    <strong>{one ? STEP_TITLES[one] : 'The address'}</strong>
                    <small>{one ? STEP_LINES[one] : hostOfAddress(address)}</small>
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="imp-note imp-note-accent">
            <UiIcon name="eye" size={16} />
            <span>
              Atlas reads nothing by itself during the set-up. It looks only at the page you show
              it.
            </span>
          </p>
        </nav>
        <div className="site-setup-main touch-scroll">
          <h3 className="site-setup-question">{step ? STEP_TITLES[step] : 'The page'}</h3>
          <p className="muted small site-setup-address">
            <span className="path-inline">{address}</span>
          </p>
          <div className="site-setup-step" data-testid="site-setup-step">
            {step === null ? <PageStep /> : null}
            {answers && step === 'what' ? <WhatStep answers={answers} /> : null}
            {answers && step === 'game' ? <GameStep answers={answers} /> : null}
            {answers && step === 'how' ? <HowStep answers={answers} /> : null}
            {answers && step === 'text' ? <TextStep answers={answers} /> : null}
            {answers && step === 'pages' ? <PagesStep answers={answers} /> : null}
            {answers && step === 'leaveOut' ? <LeaveOutStep answers={answers} /> : null}
            {answers && step === 'pace' ? <PaceStep answers={answers} /> : null}
            {answers && step === 'pictures' ? <PicturesStep answers={answers} /> : null}
            {answers && step === 'licence' ? <LicenceStep answers={answers} /> : null}
            {answers && step === 'check' ? <CheckStep answers={answers} /> : null}
          </div>
          {problems.length > 0 ? (
            <ul className="small" role="alert" data-testid="site-setup-problems">
              {problems.map((problem) => (
                <li key={problem.message}>{problem.message}</li>
              ))}
            </ul>
          ) : null}
        </div>
        <aside className="site-setup-side touch-scroll" aria-label="What Atlas makes of this page">
          <div className="imp-heading imp-heading-2">
            <h3>What Atlas makes of this page</h3>
            <InfoTip label="About what Atlas makes of the page">
              When you open the page in step 1, the importer looks at it in the window and suggests
              answers: the site’s name, where its text is, its menu. Nothing is sent anywhere, and
              no other page is opened.
            </InfoTip>
          </div>
          {look.kind === 'read' && suggestions ? (
            <ul className="site-setup-made" data-testid="site-setup-made">
              {foundWords(suggestions).map((line) => (
                <li key={line}>
                  <UiIcon name="check" size={14} /> {line}
                </li>
              ))}
            </ul>
          ) : (
            <p className="imp-note-line">
              {look.kind === 'waiting'
                ? 'The page is open in its window.'
                : look.kind === 'failed'
                  ? 'The page could not be looked at. You can answer without it.'
                  : look.kind === 'read'
                    ? 'The importer suggested nothing for this page.'
                    : 'Not looked at yet. Step 1 opens the page when you ask.'}
            </p>
          )}
          {file && step !== 'check' ? (
            <details className="site-setup-so-far" data-testid="site-setup-so-far">
              <summary>See the rules file so far</summary>
              <pre className="site-setup-file">{file.text}</pre>
            </details>
          ) : null}
        </aside>
      </div>
      <footer className="site-setup-foot">
        {step !== null ? (
          <button
            type="button"
            className="button button-large"
            data-testid="site-setup-back"
            onClick={() => {
              moveStep(-1);
            }}
          >
            Back
          </button>
        ) : null}
        <span className="imp-grow" />
        {step !== 'check' && next ? (
          <span className="muted">Next: {STEP_TITLES[next].toLowerCase()}</span>
        ) : null}
        {step !== 'check' ? (
          <button
            type="button"
            className="button button-primary button-large"
            data-testid="site-setup-next"
            disabled={look.kind === 'waiting' || (step === 'what' && problems.length > 0)}
            onClick={() => {
              moveStep(1);
            }}
          >
            {step === null && look.kind !== 'read' ? 'Answer without the page' : 'Next'}
            <UiIcon name="forward" size={16} />
          </button>
        ) : null}
      </footer>
    </div>
  );
}

/** A step's choices: a legend and the options under it, as the steps of adding show them. */
function Choices({
  legend,
  pictures = false,
  children,
}: {
  legend: string;
  /** Each choice is a small drawing with its words under it. */
  pictures?: boolean;
  children: ReactNode;
}) {
  return (
    <fieldset className={pictures ? 'follow-links setup-pictures' : 'follow-links'}>
      <legend>{legend}</legend>
      <div className={pictures ? 'setup-pics' : 'follow-links-options'}>{children}</div>
    </fieldset>
  );
}

/** The drawings of the choices about a site's layout. */
type Sketch = 'wiki' | 'guide' | 'map' | 'sitemap' | 'menu' | 'links';

/**
 * A small drawing of a layout, in the app's own colours: the part the
 * choice is about in the accent colour, the rest of the page as grey
 * lines. It says nothing the words under it do not say.
 */
function SketchOf({ sketch }: { sketch: Sketch }) {
  const line = (x: number, y: number, width: number) => (
    <rect
      key={`${x} ${y}`}
      className="setup-wire-line"
      x={x}
      y={y}
      width={width}
      height={5}
      rx={2.5}
    />
  );
  return (
    <svg className="setup-wire" viewBox="0 0 148 92" aria-hidden="true" focusable="false">
      <rect className="setup-wire-page" x={0.5} y={0.5} width={147} height={91} rx={7} />
      {sketch === 'wiki' ? (
        <>
          <rect className="setup-wire-mark" x={8} y={8} width={30} height={76} rx={4} />
          {[16, 28, 40, 52, 64].map((y, index) => line(48, y, [86, 70, 78, 60, 82][index] ?? 70))}
        </>
      ) : null}
      {sketch === 'guide' ? (
        <>
          <rect className="setup-wire-mark" x={8} y={8} width={132} height={11} rx={4} />
          {[30, 42, 54, 66].map((y, index) => line(14, y, [120, 104, 112, 88][index] ?? 100))}
        </>
      ) : null}
      {sketch === 'map' ? (
        <>
          <path className="setup-wire-line" d="M10 62 Q34 30 58 50 T104 36 T138 54 V82 H10 Z" />
          {[
            [36, 40],
            [70, 30],
            [96, 56],
            [118, 28],
          ].map(([cx, cy]) => (
            <circle key={`${cx} ${cy}`} className="setup-wire-mark" cx={cx} cy={cy} r={6} />
          ))}
        </>
      ) : null}
      {sketch === 'sitemap' ? (
        <>
          {[14, 28, 42, 56, 70].map((y) => (
            <g key={y}>
              <rect className="setup-wire-mark" x={14} y={y} width={8} height={8} rx={2} />
              {line(30, y + 1.5, y % 28 === 0 ? 92 : 104)}
            </g>
          ))}
        </>
      ) : null}
      {sketch === 'menu' ? (
        <>
          <rect className="setup-wire-line" x={8} y={8} width={132} height={9} rx={4} />
          <rect className="setup-wire-mark" x={8} y={24} width={34} height={60} rx={4} />
          {[30, 42, 54, 66].map((y, index) => line(52, y, [82, 66, 74, 56][index] ?? 70))}
        </>
      ) : null}
      {sketch === 'links' ? (
        <>
          <rect className="setup-wire-box" x={10} y={16} width={46} height={60} rx={5} />
          <rect className="setup-wire-box" x={92} y={16} width={46} height={60} rx={5} />
          {[28, 40, 52].map((y) => line(18, y, 30))}
          {[28, 40, 52].map((y) => line(100, y, 30))}
          <rect className="setup-wire-mark" x={18} y={62} width={20} height={5} rx={2.5} />
          <path className="setup-wire-arrow" d="M60 46 H84 M78 40 L85 46 L78 52" />
        </>
      ) : null}
    </svg>
  );
}

function Option({
  name,
  checked,
  onChange,
  title,
  says,
  sketch,
  testId,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  title: ReactNode;
  says?: ReactNode;
  /** A drawing above the words: the choice is then a tile of its own. */
  sketch?: Sketch;
  testId?: string;
}) {
  return (
    <label
      className={sketch ? 'follow-links-option setup-pic' : 'follow-links-option'}
      data-checked={sketch ? checked : undefined}
      data-testid={testId}
    >
      {sketch ? <SketchOf sketch={sketch} /> : null}
      <input type="radio" name={name} checked={checked} onChange={onChange} />
      <span>
        <strong>{title}</strong>
        {says ? <span className="muted small">{says}</span> : null}
      </span>
    </label>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  lines = 0,
  testId,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  lines?: number;
  testId?: string;
}) {
  const id = useId();
  return (
    <>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      {lines > 0 ? (
        <textarea
          id={id}
          className="text-input"
          rows={lines}
          spellCheck={false}
          placeholder={placeholder}
          data-testid={testId}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      ) : (
        <input
          id={id}
          className="text-input"
          spellCheck={false}
          placeholder={placeholder}
          data-testid={testId}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      )}
    </>
  );
}

/** What the page suggested, in a few words. */
function foundWords(s: SiteSuggestions): string[] {
  return [
    s.reader ? `It looks like ${s.reader.says}, which this app has a reader for.` : '',
    s.content[0] ? `The text seems to be in ${s.content[0].selector}.` : '',
    s.menus[0] ? `A menu of ${s.menus[0].links} links to the site’s pages.` : '',
    s.sitemap ? `A list of the site’s pages (sitemap) at ${s.sitemap}.` : '',
    s.licence?.known ? `The page states the licence ${s.licence.known}.` : '',
  ].filter(Boolean);
}

function PageStep() {
  const look = useSiteSetup((s) => s.look);
  const suggestions = useSiteSetup((s) => s.suggestions);
  const page = useSiteSetup((s) => s.page);
  return (
    <div data-testid="site-setup-page" data-look={look.kind}>
      <p>
        No rules file describes this site yet. Answer a few questions and this app writes one for
        you. It is kept as your own file, which you can change later in Import, Site rules.
      </p>
      {look.kind === 'none' ? (
        <>
          <p className="muted small">
            To suggest answers, this app can open the page in a window of its own, as a browser
            does, and look at it there. Nothing is sent anywhere.
          </p>
          <div className="row-actions">
            <button
              type="button"
              className="button button-primary"
              data-testid="site-setup-look"
              onClick={() => void lookAtPage(false)}
            >
              Open the page
            </button>
          </div>
        </>
      ) : null}
      {look.kind === 'waiting' ? (
        <>
          <p role="status">
            {look.pick
              ? 'The page is open in a window. Press on the part of the page that holds the main text.'
              : 'The page is open in a window. If it asks whether you are a person, answer it there; this app waits.'}
          </p>
          {look.waiting?.note ? (
            <p className="muted small">Why it waits: {noteText(look.waiting.note)}.</p>
          ) : null}
          <div className="row-actions">
            <button
              type="button"
              className="button"
              data-testid="site-setup-stop"
              onClick={() => void stopLooking()}
            >
              Stop
            </button>
          </div>
        </>
      ) : null}
      {look.kind === 'failed' ? (
        <>
          <p className="download-error" role="alert">
            {look.message}
          </p>
          <div className="row-actions">
            <button type="button" className="button" onClick={() => void lookAtPage(false)}>
              Try again
            </button>
          </div>
        </>
      ) : null}
      {look.kind === 'read' && page ? (
        <>
          <p role="status">The page was read. The answers below start from what it shows.</p>
          {suggestions ? (
            <ul className="small" data-testid="site-setup-found">
              {foundWords(suggestions).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : (
            <p className="muted small">The importer suggested nothing for this page.</p>
          )}
        </>
      ) : null}
    </div>
  );
}

function WhatStep({ answers }: { answers: SetupAnswers }) {
  const suggestions = useSiteSetup((s) => s.suggestions);
  const name = useId();
  const reader = suggestions?.reader ?? null;
  return (
    <>
      <Choices legend="What is this site?" pictures>
        <Option
          name={name}
          checked={answers.type === 'wiki'}
          onChange={() => {
            answer({ type: 'wiki' });
          }}
          title="A wiki"
          says="Pages that link to each other."
          sketch="wiki"
          testId="site-setup-type-wiki"
        />
        <Option
          name={name}
          checked={answers.type === 'guide'}
          onChange={() => {
            answer({ type: 'guide' });
          }}
          title="A guide"
          says="Pages read in order, such as a walkthrough."
          sketch="guide"
          testId="site-setup-type-guide"
        />
        <Option
          name={name}
          checked={answers.type === 'map'}
          onChange={() => {
            answer({ type: 'map' });
          }}
          title="A map"
          says="Locations on a picture of the game’s world."
          sketch="map"
          testId="site-setup-type-map"
        />
      </Choices>
      {reader && answers.type !== 'map' ? (
        <label className="checkbox-row" data-testid="site-setup-own-reader">
          <input
            type="checkbox"
            checked={answers.reader === reader.name}
            onChange={(event) => {
              answer({ reader: event.target.checked ? reader.name : RULES_READER });
            }}
          />
          The page looks like {reader.says}. Read it with this app’s reader for those (recommended):
          you then skip the questions on where the text is.
        </label>
      ) : null}
    </>
  );
}

function GameStep({ answers }: { answers: SetupAnswers }) {
  return (
    <>
      <Field
        label="The game’s name"
        value={answers.game}
        placeholder="The game the site is about"
        testId="site-setup-game"
        onChange={(game) => {
          answer({ game });
        }}
      />
      <Field
        label="The site’s name"
        value={answers.siteName}
        testId="site-setup-site-name"
        onChange={(siteName) => {
          answer({ siteName });
        }}
      />
      <p className="muted small">
        The game’s name is the title the pages are kept under in the Library.
      </p>
    </>
  );
}

function HowStep({ answers }: { answers: SetupAnswers }) {
  const suggestions = useSiteSetup((s) => s.suggestions);
  const sawCheck = useSiteSetup((s) => s.sawCheck);
  const first = answers.ways[0] ?? 'fetch';
  const others = answers.ways.slice(1);
  const all: ReadingWay[] = ['fetch', 'window', 'browse'];
  const why = sawCheck
    ? 'The page asked whether you are a person, so “In a window” is recommended: you answer such a check there.'
    : suggestions?.scripted
      ? 'The page looks like it is written by its own scripts, so “In a window” is recommended.'
      : 'Recommended: “By itself”, the quickest. If a page comes back empty, choose “In a window”.';
  return (
    <>
      <WaysChoice
        ways={all}
        way={first}
        onChange={(way) => {
          answer({ ways: [way, ...all.filter((w) => w !== way && answers.ways.includes(w))] });
        }}
      />
      <p className="muted small">{why}</p>
      <fieldset className="follow-links">
        <legend>Also offer, to choose when you add a page</legend>
        {all
          .filter((way) => way !== first)
          .map((way) => (
            <label key={way} className="checkbox-row">
              <input
                type="checkbox"
                checked={others.includes(way)}
                onChange={(event) => {
                  answer({
                    ways: [
                      first,
                      ...all.filter(
                        (w) =>
                          w !== first &&
                          (w === way ? event.target.checked : answers.ways.includes(w)),
                      ),
                    ],
                  });
                }}
              />
              {way === 'fetch' ? 'By itself' : way === 'window' ? 'In a window' : 'As I browse'}
            </label>
          ))}
      </fieldset>
    </>
  );
}

/** The answers a part of the page can be chosen for ("Choose on the page"). */
const SETUP_PICK_FIELDS: readonly PickField[] = [
  { id: 'content', label: 'The article text', list: false },
  { id: 'title', label: 'The title', list: false },
  { id: 'menu', label: 'The menu (its links are the pages)', list: false },
  { id: 'remove', label: 'A part to leave out of the text', list: true },
  { id: 'next', label: 'The link to the next page', list: false },
  { id: 'licenceStated', label: 'Where the page states its licence', list: false },
];

/** A part of the page chosen for an answer: the answer it sets. */
function pickedAnswer(
  answers: SetupAnswers,
  field: PickField,
  selector: string,
): Partial<SetupAnswers> {
  switch (field.id) {
    case 'title':
      return { title: selector };
    case 'menu':
      return { menu: selector, contents: 'menu' };
    case 'remove':
      return { remove: [...answers.remove.filter((s) => s !== selector), selector] };
    case 'next':
      return { next: selector };
    case 'licenceStated':
      return { licenceStated: selector };
    default:
      return { content: selector };
  }
}

function TextStep({ answers }: { answers: SetupAnswers }) {
  const suggestions = useSiteSetup((s) => s.suggestions);
  const page = useSiteSetup((s) => s.page);
  const look = useSiteSetup((s) => s.look);
  const name = useId();
  const [choosing, setChoosing] = useState(false);
  const saved = useMemo(
    () => (page ? [{ name: 'The page opened in the window', html: page.html }] : []),
    [page],
  );
  const parts = suggestions?.content ?? [];
  const listed = parts.some((part) => part.selector === answers.content);
  return (
    <>
      <Choices legend="Which part of the page holds the main text?">
        {parts.map((part) => (
          <Option
            key={part.selector}
            name={name}
            checked={answers.content === part.selector}
            onChange={() => {
              answer({ content: part.selector });
            }}
            title={
              <>
                <span className="path-inline">{part.selector}</span>
                {part.picked ? ' (you pressed here)' : ''} · {part.words} words
              </>
            }
            says={part.sample}
          />
        ))}
      </Choices>
      {parts.length === 0 ? (
        <p className="muted small">
          {page
            ? 'The importer found no part that looks like the text.'
            : 'Open the page in the first step for choices, or type the selector below.'}
        </p>
      ) : null}
      <div className="row-actions">
        <button
          type="button"
          className="button"
          data-testid="site-setup-pick"
          disabled={look.kind === 'waiting'}
          onClick={() => void lookAtPage(true)}
        >
          Press on it in the window
        </button>
        {page ? (
          <button
            type="button"
            className="button"
            data-testid="site-setup-choose"
            aria-expanded={choosing}
            onClick={() => {
              setChoosing(!choosing);
            }}
          >
            {choosing ? 'Hide the page' : 'Choose on the page'}
          </button>
        ) : null}
        {look.kind === 'waiting' ? (
          <button type="button" className="button" onClick={() => void stopLooking()}>
            Stop
          </button>
        ) : null}
      </div>
      {look.kind === 'waiting' && look.pick ? (
        <p role="status" className="small">
          The page is open in a window: press on the part that holds the main text. Your press opens
          nothing there.
        </p>
      ) : null}
      {choosing && page ? (
        <PagePicker
          html={page.html}
          pages={saved}
          fields={SETUP_PICK_FIELDS}
          testId="site-setup-picker"
          onUse={(field, selector) => {
            answer(pickedAnswer(answers, field, selector));
          }}
        />
      ) : null}
      <Field
        label={listed ? 'Or another part, as a CSS selector' : 'The part, as a CSS selector'}
        value={listed ? '' : answers.content}
        placeholder="main article"
        testId="site-setup-content"
        onChange={(content) => {
          answer({ content });
        }}
      />
      <Field
        label="The page’s title, as a CSS selector"
        value={answers.title}
        placeholder="h1"
        testId="site-setup-title"
        onChange={(title) => {
          answer({ title });
        }}
      />
      {suggestions?.title ? (
        <p className="muted small">
          On this page: “{suggestions.title.text}” ({suggestions.title.selector}).
        </p>
      ) : null}
      <Field
        label="Cut from the end of the window title"
        value={answers.titleEnd}
        placeholder=" - Example Wiki"
        onChange={(titleEnd) => {
          answer({ titleEnd });
        }}
      />
    </>
  );
}

function PagesStep({ answers }: { answers: SetupAnswers }) {
  const suggestions = useSiteSetup((s) => s.suggestions);
  const name = useId();
  const menuName = useId();
  const menus = suggestions?.menus ?? [];
  return (
    <>
      <Field
        label="The addresses of the site’s pages, one per line"
        lines={3}
        value={answers.include.join('\n')}
        placeholder="/wiki/**"
        testId="site-setup-include"
        onChange={(text) => {
          answer({ include: linesOf(text) });
        }}
      />
      <p className="muted small">
        Each line is a path: * stands for any part of one folder, ** for anything, folders too.
      </p>
      <Choices legend="Where the list of pages comes from" pictures>
        <Option
          name={name}
          checked={answers.contents === 'sitemap'}
          onChange={() => {
            answer({ contents: 'sitemap' });
          }}
          title="The site’s sitemap"
          says={
            suggestions?.sitemap
              ? `The page names one at ${suggestions.sitemap}.`
              : 'A file that lists every page, often /sitemap.xml.'
          }
          sketch="sitemap"
        />
        <Option
          name={name}
          checked={answers.contents === 'menu'}
          onChange={() => {
            answer({ contents: 'menu' });
          }}
          title="A menu on the page"
          says="Links that list the pages, such as a side bar or a table of contents."
          sketch="menu"
        />
        <Option
          name={name}
          checked={answers.contents === 'links'}
          onChange={() => {
            answer({ contents: 'links' });
          }}
          title="From page to page"
          says="The pages linked from each page read."
          sketch="links"
        />
      </Choices>
      {answers.contents === 'sitemap' ? (
        <Field
          label="The sitemap’s address"
          value={answers.sitemap}
          placeholder="/sitemap.xml"
          onChange={(sitemap) => {
            answer({ sitemap });
          }}
        />
      ) : null}
      {answers.contents === 'menu' ? (
        <>
          {menus.length > 0 ? (
            <Choices legend="Which menu?">
              {menus.map((menu) => (
                <Option
                  key={menu.selector}
                  name={menuName}
                  checked={answers.menu === menu.selector}
                  onChange={() => {
                    answer({ menu: menu.selector });
                  }}
                  title={
                    <>
                      <span className="path-inline">{menu.selector}</span> · {menu.links} links
                    </>
                  }
                  says={menu.sample.join(' · ')}
                />
              ))}
            </Choices>
          ) : null}
          <Field
            label="The menu’s links, as a CSS selector"
            value={answers.menu}
            placeholder="nav.menu a"
            onChange={(menu) => {
              answer({ menu });
            }}
          />
        </>
      ) : null}
      {answers.type === 'guide' && answers.contents === 'links' ? (
        <Field
          label="The link to the next page, as a CSS selector"
          value={answers.next}
          placeholder="a[rel~='next']"
          onChange={(next) => {
            answer({ next });
          }}
        />
      ) : null}
      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={answers.follow}
          onChange={(event) => {
            answer({ follow: event.target.checked });
          }}
        />
        Also read the pages linked from the text, when they are pages of the site
      </label>
      <Field
        label="Addresses that are not pages, one per line"
        lines={4}
        value={answers.exclude.join('\n')}
        placeholder="/search/**"
        onChange={(text) => {
          answer({ exclude: linesOf(text) });
        }}
      />
    </>
  );
}

function LeaveOutStep({ answers }: { answers: SetupAnswers }) {
  const suggestions = useSiteSetup((s) => s.suggestions);
  const found = suggestions?.leaveOut ?? [];
  const foundSelectors = new Set(found.map((entry) => entry.selector));
  const others = answers.remove.filter((selector) => !foundSelectors.has(selector));
  return (
    <>
      {found.length > 0 ? (
        <fieldset className="follow-links">
          <legend>Found in the text: tick what to leave out</legend>
          {found.map((entry) => (
            <label key={entry.selector} className="checkbox-row">
              <input
                type="checkbox"
                checked={answers.remove.includes(entry.selector)}
                onChange={(event) => {
                  answer({
                    remove: event.target.checked
                      ? [...answers.remove, entry.selector]
                      : answers.remove.filter((s) => s !== entry.selector),
                  });
                }}
              />
              {entry.says} (<span className="path-inline">{entry.selector}</span>)
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="muted small">Nothing in the text was found that looks out of place.</p>
      )}
      <Field
        label="Other parts to leave out, one CSS selector per line"
        lines={3}
        value={others.join('\n')}
        placeholder=".comments"
        onChange={(text) => {
          answer({
            remove: [...answers.remove.filter((s) => foundSelectors.has(s)), ...linesOf(text)],
          });
        }}
      />
      <p className="muted small">Scripts, forms and frames are always left out.</p>
    </>
  );
}

function NumberField({
  label,
  value,
  min,
  onChange,
  testId,
}: {
  label: string;
  value: number;
  min: number;
  onChange: (value: number) => void;
  testId?: string;
}) {
  const id = useId();
  return (
    <>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        className="text-input"
        type="number"
        inputMode="numeric"
        min={min}
        step={1}
        data-testid={testId}
        value={Number.isFinite(value) ? value : ''}
        onChange={(event) => {
          onChange(event.target.value === '' ? Number.NaN : Number(event.target.value));
        }}
      />
    </>
  );
}

function PaceStep({ answers }: { answers: SetupAnswers }) {
  const suggestions = useSiteSetup((s) => s.suggestions);
  const pace = suggestions?.pace;
  return (
    <>
      <NumberField
        label="Pause after each page, in milliseconds"
        value={answers.pauseMs}
        min={0}
        testId="site-setup-pause"
        onChange={(pauseMs) => {
          answer({ pauseMs });
        }}
      />
      <NumberField
        label="Pages read at once"
        value={answers.concurrency}
        min={1}
        testId="site-setup-concurrency"
        onChange={(concurrency) => {
          answer({ concurrency });
        }}
      />
      <p className="muted small">
        {pace
          ? `The reader’s defaults: ${pace.pauseMs} milliseconds, ${pace.concurrency} at once.`
          : 'The defaults: 1000 milliseconds, 1 at once.'}{' '}
        Be kind to the site: a longer pause and one page at once are the safest. The app always
        stops when a site asks it to slow down.
      </p>
    </>
  );
}

function PicturesStep({ answers }: { answers: SetupAnswers }) {
  const suggestions = useSiteSetup((s) => s.suggestions);
  const found = suggestions?.pictureHosts ?? [];
  const foundHosts = new Set(found.map((entry) => entry.host));
  const others = answers.pictureHosts.filter((host) => !foundHosts.has(host));
  return (
    <>
      <p className="muted small">
        Pictures on the site’s own address are always kept. Pictures from other addresses are kept
        only from the ones ticked or typed here; others are kept as their words.
      </p>
      {found.length > 0 ? (
        <fieldset className="follow-links">
          <legend>The page’s pictures come from</legend>
          {found.map((entry) => (
            <label key={entry.host} className="checkbox-row">
              <input
                type="checkbox"
                checked={answers.pictureHosts.includes(entry.host)}
                onChange={(event) => {
                  answer({
                    pictureHosts: event.target.checked
                      ? [...answers.pictureHosts, entry.host]
                      : answers.pictureHosts.filter((h) => h !== entry.host),
                  });
                }}
              />
              <span className="path-inline">{entry.host}</span> ({entry.pictures}{' '}
              {entry.pictures === 1 ? 'picture' : 'pictures'})
            </label>
          ))}
        </fieldset>
      ) : null}
      <Field
        label="Other picture addresses, one host per line"
        lines={2}
        value={others.join('\n')}
        placeholder="images.example.org"
        onChange={(text) => {
          answer({
            pictureHosts: [
              ...answers.pictureHosts.filter((h) => foundHosts.has(h)),
              ...linesOf(text),
            ],
          });
        }}
      />
    </>
  );
}

function LicenceStep({ answers }: { answers: SetupAnswers }) {
  const suggestions = useSiteSetup((s) => s.suggestions);
  const name = useId();
  const selectId = useId();
  const stated = suggestions?.licence ?? null;
  return (
    <>
      {stated?.words ? (
        <p className="small">
          The page says: “{stated.words}”{stated.known ? ` (${stated.known})` : ''}
        </p>
      ) : null}
      <Choices legend="Which licence is recorded for the pages?">
        <Option
          name={name}
          checked={answers.licence === 'ask'}
          onChange={() => {
            answer({ licence: 'ask' });
          }}
          title="Licence to check (recommended)"
          says="A licence a page states is taken. A page that states none is read with the licence not stated, and you set it later on the wiki’s screen or when you export it."
        />
        <Option
          name={name}
          checked={answers.licence === 'known'}
          onChange={() => {
            answer({
              licence: 'known',
              licenceName: answers.licenceName.trim()
                ? answers.licenceName
                : (stated?.known ?? KNOWN_LICENCE_NAMES[0]!),
            });
          }}
          title="A licence the site states"
          says="Only if the site states it for its pages."
        />
        <Option
          name={name}
          checked={answers.licence === 'blank'}
          onChange={() => {
            answer({ licence: 'blank' });
          }}
          title="Record none"
          says="The pages are kept for your own use only."
        />
      </Choices>
      {answers.licence === 'known' ? (
        <>
          <label className="field-label" htmlFor={selectId}>
            The licence
          </label>
          <select
            id={selectId}
            className="select"
            value={answers.licenceName}
            onChange={(event) => {
              answer({ licenceName: event.target.value });
            }}
          >
            {KNOWN_LICENCE_NAMES.map((licence) => (
              <option key={licence} value={licence}>
                {licence}
              </option>
            ))}
          </select>
        </>
      ) : null}
    </>
  );
}

function CheckStep({ answers }: { answers: SetupAnswers }) {
  const saving = useSiteSetup((s) => s.saving);
  const saved = useSiteSetup((s) => s.saved);
  const file = useMemo(() => setupFileOf(answers), [answers]);
  const firstProblemStep = (message: string): SetupStep | null =>
    stepsOf(answers).find((step) => problemsOn(answers, step).some((p) => p.message === message)) ??
    null;
  return (
    <>
      <p>
        This is the rules file your answers make
        {file.name ? (
          <>
            , kept as <span className="path-inline">{file.name}</span>
          </>
        ) : null}
        . A file of yours takes the place of a file the importers come with for the same site.
      </p>
      <pre className="site-setup-file" data-testid="site-setup-json">
        {file.text}
      </pre>
      {file.problems.length > 0 ? (
        <div role="alert" data-testid="site-setup-file-problems">
          <p className="download-error">It cannot be saved yet:</p>
          <ul className="small">
            {file.problems.map((problem) => {
              const step = firstProblemStep(problem);
              return (
                <li key={problem}>
                  {problem}{' '}
                  {step ? (
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => {
                        goToStep(step);
                      }}
                    >
                      Go to “{STEP_TITLES[step]}”
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <>
          <p className="small">
            The importers then read {file.hosts.length === 1 ? 'this site' : 'these sites'} by it:{' '}
            {file.hosts.map((host) => (
              <span key={host} className="path-inline">
                {host}{' '}
              </span>
            ))}
          </p>
          {file.widens.length > 0 ? (
            <>
              <p className="small">
                <strong>
                  It reads more than the importers’ shipped files allow, or takes the place of one
                  of their readers.
                </strong>{' '}
                Save it only if the site or the guide’s author gave permission:
              </p>
              <ul className="small" data-testid="site-setup-widens">
                {file.widens.map((widening) => (
                  <li key={widening}>{widening}</li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      )}
      {saved?.kind === 'failed' ? (
        <p className="download-error" role="alert">
          {saved.message}
        </p>
      ) : null}
      {saved?.kind === 'saved' ? (
        <p role="status" data-testid="site-setup-saved">
          Saved {saved.name}. It is switched off until you switch it on in Import, Site rules.
        </p>
      ) : null}
      <div className="row-actions wrap">
        <button
          type="button"
          className="button button-primary"
          data-testid="site-setup-start"
          disabled={saving || file.problems.length > 0}
          onClick={() => void saveSetup(true)}
        >
          Save, switch on and start
        </button>
        <button
          type="button"
          className="button"
          data-testid="site-setup-save"
          disabled={saving || file.problems.length > 0 || saved?.kind === 'saved'}
          onClick={() => void saveSetup(false)}
        >
          Save only
        </button>
        {saved?.kind === 'saved' ? (
          <button
            type="button"
            className="button"
            data-testid="site-setup-edit"
            onClick={() => void openSetupInEditor()}
          >
            Open in the rules editor
          </button>
        ) : null}
      </div>
    </>
  );
}
