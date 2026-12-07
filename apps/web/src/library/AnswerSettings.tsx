import {
  ANSWER_ACTIONS,
  ANSWER_TRIES,
  ANSWER_WAIT_MS,
  DEFAULT_ANSWER_RULES,
  SLOW_DOWN_CODES,
  answerKeyMeaning,
  answerKeyName,
  triesOf,
  type AnswerAction,
  type AnswerRule,
} from '@atlas/importer-api';
import { useEffect, useState } from 'react';
import { displayTime, parseLogLine, type LogEntry } from '../activityLog';
import { UiIcon } from '../components/icons';
import { desktop } from '../desktop';
import { importsOffered, sitesOffered } from '../features';
import { Heading } from '../importer/ui';
import { openActivityLog } from '../state/activityLog';
import { openSiteRules } from '../state/libraryView';
import {
  addAnswerCode,
  changedRules,
  loadAnswerRules,
  removeAnswerCode,
  resetAnswerRules,
  setAnswerRule,
  tableKeys,
  useAnswerRules,
} from '../state/answerRules';
import { useAtlas } from '../state/store';

/** Each action, as the table offers it. */
const ACTION_WORDS: Record<AnswerAction, string> = {
  skip: 'Skip the page',
  retry: 'Try again, then skip',
  pause: 'Pause the session, try again, then stop',
  stop: 'Stop the session',
};

/** The rows of the table in three groups, each with a heading. */
const GROUPS: readonly {
  id: string;
  title: string;
  note?: string;
  has: (key: string) => boolean;
}[] = [
  {
    id: 'slow-down',
    title: 'The site asks for fewer requests',
    note: 'Atlas can pause or stop here, never skip.',
    has: (key) => SLOW_DOWN_CODES.includes(key),
  },
  {
    id: 'page',
    title: 'The page is not there, or not for readers',
    has: (key) => !SLOW_DOWN_CODES.includes(key) && key.startsWith('4') && key !== '408',
  },
  {
    id: 'site',
    title: 'The site had a problem',
    has: (key) =>
      key === '408' || (key.startsWith('5') && !SLOW_DOWN_CODES.includes(key)) || key === 'network',
  },
];

const sameRule = (a: AnswerRule | undefined, b: AnswerRule | undefined) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** What the person sees for a code, as the rule stands: one sentence. */
function seenFor(rule: AnswerRule): string {
  const { tries, waitMs } = triesOf(rule);
  const wait = `${Math.round(waitMs / 1000)} s`;
  switch (rule.do) {
    case 'skip':
      return 'The page is skipped. The session goes on.';
    case 'stop':
      return 'The session stops. What was read is kept.';
    case 'retry':
      return `Atlas tries the page again after ${wait}, up to ${tries} ${tries === 1 ? 'time' : 'times'}, then skips it.`;
    case 'pause':
      return `Atlas pauses the site for ${wait} and asks again, up to ${tries} ${tries === 1 ? 'time' : 'times'}, then stops.`;
  }
}

/**
 * Settings, "Refusals and errors", in Atlas Importer: what this app does
 * for each error code a site answers with, or when it does not answer, as
 * a table in three groups (see `state/answerRules.ts`), with "Back to the
 * defaults". A rule changed from the defaults is marked. A site's rules
 * file can set its own rule for a code, which wins for that site. The
 * activity log keeps every such answer with the rule that decided.
 */
export function AnswerSettings() {
  const importers = useAtlas((s) => s.config?.importers.length ?? 0);
  const imports = useAtlas(importsOffered);
  const sites = useAtlas((s) => __ATLAS_DOWNLOADS__ && sitesOffered(s));
  const shown = __ATLAS_DOWNLOADS__ && importers > 0 && imports;
  const rules = useAnswerRules((s) => s.rules);
  const loaded = useAnswerRules((s) => s.loaded);
  const [problem, setProblem] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [lines, setLines] = useState<LogEntry[]>([]);
  useEffect(() => {
    if (shown) void loadAnswerRules();
  }, [shown]);
  // The last answers the activity log holds, as examples of what it keeps.
  useEffect(() => {
    if (!shown || !desktop) return;
    let live = true;
    desktop.activityLog.read().then(
      (log) => {
        if (!live) return;
        setLines(
          log.lines
            .map(parseLogLine)
            .filter((entry) => entry.area === 'import' && /\b[45]\d\d\b/u.test(entry.message))
            .slice(-6)
            .reverse(),
        );
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [shown]);
  if (!shown) return null;
  const changed = Object.keys(changedRules(rules)).length > 0;
  const change = (key: string, rule: AnswerRule) => {
    void setAnswerRule(key, rule).then(setProblem);
  };
  const keys = tableKeys(rules);
  return (
    <section
      className="settings-group answers"
      aria-label="Refusals and errors"
      data-testid="settings-answers"
    >
      <div className="answers-main">
        <div className="answers-head">
          <Heading
            level={2}
            line="What Atlas does when a site answers with an error."
            infoLabel="About refusals and errors"
            infoTestId="settings-answers-info"
            info={
              <>
                <span className="imp-pop-line">
                  What this app does when a site answers a page with an error code, or does not
                  answer. Only 429 and 503 stop a session by default, after pausing and asking
                  again.
                </span>
                <span className="imp-pop-line">
                  A site’s rules file can set its own rule for a code, and that wins for its site.
                  The activity log keeps every such answer: its code, the address, and the rule that
                  decided.
                </span>
              </>
            }
          >
            Refusals and errors
          </Heading>
          <span className="imp-grow" />
          <button
            type="button"
            className="button"
            data-testid="settings-answers-reset"
            disabled={!changed}
            onClick={() => {
              setProblem(null);
              void resetAnswerRules();
            }}
          >
            <UiIcon name="undo" size={16} /> Back to the defaults
          </button>
        </div>
        {loaded ? (
          <div className="answers-table-wrap">
            <table className="answers-table" data-testid="settings-answers-table">
              <thead>
                <tr>
                  <th scope="col">Answer</th>
                  <th scope="col">What it means</th>
                  <th scope="col">What Atlas does</th>
                  <th scope="col">Tries</th>
                  <th scope="col">First wait (seconds)</th>
                  <th scope="col">
                    <span className="visually-hidden">Changed, or remove</span>
                  </th>
                </tr>
              </thead>
              {GROUPS.map((group) => {
                const own = keys.filter(group.has);
                if (own.length === 0) return null;
                return (
                  <tbody key={group.id} data-group={group.id}>
                    <tr className="answers-group">
                      <th colSpan={6} scope="rowgroup">
                        <strong>{group.title}</strong>
                        {group.note ? <span className="muted">{group.note}</span> : null}
                      </th>
                    </tr>
                    {own.map((key) => (
                      <AnswerRow
                        key={key}
                        answerKey={key}
                        rule={rules[key]!}
                        change={(rule) => {
                          change(key, rule);
                        }}
                      />
                    ))}
                  </tbody>
                );
              })}
              <tbody>
                <tr className="answers-group" data-testid="settings-answers-person">
                  <th colSpan={6} scope="row">
                    <strong>A check that you are a person</strong>
                    <span className="muted">
                      Atlas never answers it. Read by itself, the session stops; in a window, the
                      page waits for you to answer it there.
                    </span>
                  </th>
                </tr>
              </tbody>
            </table>
          </div>
        ) : null}
        {problem ? (
          <p className="small" role="alert" data-testid="settings-answers-problem">
            {problem}
          </p>
        ) : null}
        <div className="answers-foot">
          <label>
            Add a code{' '}
            <input
              className="text-input"
              inputMode="numeric"
              size={4}
              maxLength={3}
              placeholder="418"
              data-testid="settings-answers-code"
              value={code}
              onChange={(event) => {
                setCode(event.target.value);
              }}
            />
          </label>
          <button
            type="button"
            className="button"
            data-testid="settings-answers-add"
            disabled={code.trim() === ''}
            onClick={() => {
              void addAnswerCode(code).then((said) => {
                setProblem(said);
                if (!said) setCode('');
              });
            }}
          >
            Add
          </button>
          <span className="imp-grow" />
          <span className="muted" data-testid="settings-answers-state">
            {changed
              ? 'Some rules differ from the defaults.'
              : 'Every rule is as Atlas Importer comes with it.'}
          </span>
        </div>
        <p className="imp-note-line answers-sites">
          A site’s rules file can set its own answers. Its rule wins for that site.{' '}
          {sites ? (
            <button
              type="button"
              className="link-button"
              data-testid="settings-answers-sites"
              onClick={() => {
                openSiteRules();
              }}
            >
              Open Site rules
            </button>
          ) : null}
        </p>
      </div>
      <aside className="answers-side">
        <section className="imp-card" data-testid="settings-answers-seen">
          <h3>What you will see</h3>
          {(['429', '404'] as const).map((key) =>
            rules[key] ? (
              <p
                key={key}
                className={key === '429' ? 'imp-note' : 'imp-note imp-note-plain'}
                data-code={key}
              >
                <span className="imp-code">{key}</span>
                <span className="imp-note-text">
                  <strong>{answerKeyMeaning(key)}</strong> {seenFor(rules[key])}
                </span>
              </p>
            ) : null,
          )}
          <p className="imp-note-line">
            Every message names the code. “The site asked to slow down” shows only for{' '}
            {SLOW_DOWN_CODES.join(' and ')}.
          </p>
        </section>
        <section className="imp-card" data-testid="settings-answers-log">
          <div className="imp-row">
            <h3>In the activity log</h3>
            <span className="imp-grow" />
            <button
              type="button"
              className="link-button"
              data-testid="settings-answers-open-log"
              onClick={() => {
                openActivityLog('import');
              }}
            >
              Open the log
            </button>
          </div>
          {lines.length > 0 ? (
            <ul className="activity-rows">
              {lines.map((entry, index) => (
                <li key={`${index} ${entry.line}`} className="activity-row">
                  <span className="imp-mono muted">
                    {entry.time ? displayTime(entry.time) : ''}
                  </span>
                  <span>{entry.message}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="imp-note-line">
              The log keeps each such answer: its code, the address, and the rule that decided. It
              holds none yet.
            </p>
          )}
        </section>
      </aside>
    </section>
  );
}

function AnswerRow({
  answerKey,
  rule,
  change,
}: {
  answerKey: string;
  rule: AnswerRule;
  change: (rule: AnswerRule) => void;
}) {
  const slowDown = SLOW_DOWN_CODES.includes(answerKey);
  const waits = rule.do === 'retry' || rule.do === 'pause';
  const { tries, waitMs } = triesOf(rule);
  const actions = slowDown
    ? ANSWER_ACTIONS.filter((a) => a === 'pause' || a === 'stop')
    : ANSWER_ACTIONS;
  const name = answerKeyName(answerKey);
  const changed =
    DEFAULT_ANSWER_RULES[answerKey] !== undefined &&
    !sameRule(rule, DEFAULT_ANSWER_RULES[answerKey]);
  return (
    <tr data-testid="settings-answers-row" data-code={answerKey} data-changed={changed}>
      <th scope="row">
        <span className="imp-code" title={name}>
          {answerKey === 'network' ? 'None' : answerKey}
        </span>
        <span className="visually-hidden"> {name}</span>
      </th>
      <td>{answerKeyMeaning(answerKey)}</td>
      <td>
        <select
          className="select"
          aria-label={`What this app does for ${name}`}
          data-testid="settings-answers-do"
          value={rule.do}
          onChange={(event) => {
            const next = event.target.value as AnswerAction;
            change(
              next === 'retry' || next === 'pause'
                ? { do: next, ...triesOf({ do: next, ...(waits ? { tries, waitMs } : {}) }) }
                : { do: next },
            );
          }}
        >
          {actions.map((action) => (
            <option key={action} value={action}>
              {ACTION_WORDS[action]}
            </option>
          ))}
        </select>
      </td>
      <td>
        {waits ? (
          <input
            className="text-input"
            type="number"
            inputMode="numeric"
            min={ANSWER_TRIES.min}
            max={ANSWER_TRIES.max}
            step={1}
            aria-label={`Tries again for ${name}`}
            data-testid="settings-answers-tries"
            value={tries}
            onChange={(event) => {
              const value = Math.round(Number(event.target.value));
              if (value >= ANSWER_TRIES.min && value <= ANSWER_TRIES.max) {
                change({ do: rule.do, tries: value, waitMs });
              }
            }}
          />
        ) : null}
      </td>
      <td>
        {waits ? (
          <input
            className="text-input"
            type="number"
            inputMode="numeric"
            min={ANSWER_WAIT_MS.min / 1000}
            max={ANSWER_WAIT_MS.max / 1000}
            step={1}
            aria-label={`First wait for ${name}, in seconds`}
            data-testid="settings-answers-wait"
            value={Math.round(waitMs / 1000)}
            onChange={(event) => {
              const ms = Math.round(Number(event.target.value)) * 1000;
              if (ms >= ANSWER_WAIT_MS.min && ms <= ANSWER_WAIT_MS.max) {
                change({ do: rule.do, tries, waitMs: ms });
              }
            }}
          />
        ) : null}
      </td>
      <td>
        {DEFAULT_ANSWER_RULES[answerKey] ? (
          changed ? (
            <span className="imp-chip imp-chip-tone-need" data-testid="settings-answers-changed">
              Changed
            </span>
          ) : null
        ) : (
          <button
            type="button"
            className="button button-small"
            data-testid="settings-answers-remove"
            onClick={() => void removeAnswerCode(answerKey)}
          >
            Remove
          </button>
        )}
      </td>
    </tr>
  );
}
