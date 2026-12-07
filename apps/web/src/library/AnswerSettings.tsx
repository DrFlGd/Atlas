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
import { importsOffered } from '../features';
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

/**
 * Settings, "When a site answers with an error", in Atlas Importer: what
 * this app does for each error code a site answers with, or when it does
 * not answer, as a table (see `state/answerRules.ts`), with "Back to the
 * defaults". A site's rules file can set its own rule for a code, which
 * wins for that site. The activity log keeps every such answer with the
 * rule that decided.
 */
export function AnswerSettings() {
  const importers = useAtlas((s) => s.config?.importers.length ?? 0);
  const imports = useAtlas(importsOffered);
  const shown = __ATLAS_DOWNLOADS__ && importers > 0 && imports;
  const rules = useAnswerRules((s) => s.rules);
  const loaded = useAnswerRules((s) => s.loaded);
  const [problem, setProblem] = useState<string | null>(null);
  const [code, setCode] = useState('');
  useEffect(() => {
    if (shown) void loadAnswerRules();
  }, [shown]);
  if (!shown) return null;
  const changed = Object.keys(changedRules(rules)).length > 0;
  const change = (key: string, rule: AnswerRule) => {
    void setAnswerRule(key, rule).then(setProblem);
  };
  return (
    <section
      className="settings-group"
      aria-label="When a site answers with an error"
      data-testid="settings-answers"
    >
      <h2 className="settings-group-title">When a site answers with an error</h2>
      <p className="muted small">
        What this app does when a site answers a page with an error code, or does not answer. Only
        429 and 503 stop a session, after pausing and asking again. A site’s rules file can set its
        own rule for a code, and that wins for its site. The activity log keeps every such answer:
        its code, the address, and the rule that decided.
      </p>
      {loaded ? (
        <div className="rules-result-table-wrap">
          <table className="rules-result-table" data-testid="settings-answers-table">
            <thead>
              <tr>
                <th scope="col">Answer</th>
                <th scope="col">What this app does</th>
                <th scope="col">Tries</th>
                <th scope="col">First wait (seconds)</th>
                <th scope="col">
                  <span className="visually-hidden">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {tableKeys(rules).map((key) => (
                <AnswerRow
                  key={key}
                  answerKey={key}
                  rule={rules[key]!}
                  change={(rule) => {
                    change(key, rule);
                  }}
                />
              ))}
              <tr data-testid="settings-answers-person">
                <td>
                  <strong>A check page</strong>
                  <div className="muted">A page that asks to confirm you are a person.</div>
                </td>
                <td colSpan={4} className="muted">
                  This app never answers it. Read by itself, the session stops; in a window, the
                  page waits for you to answer it there.
                </td>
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
      <div className="row-actions">
        <label className="small">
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
          Back to the defaults
        </button>
      </div>
      <p className="muted small" data-testid="settings-answers-state">
        {changed
          ? 'Some rules differ from the defaults.'
          : 'Every rule is as Atlas Importer comes with it.'}
      </p>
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
  return (
    <tr data-testid="settings-answers-row" data-code={answerKey}>
      <td>
        <strong>{name}</strong>
        <div className="muted">{answerKeyMeaning(answerKey)}</div>
      </td>
      <td>
        <select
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
        {DEFAULT_ANSWER_RULES[answerKey] ? null : (
          <button
            type="button"
            className="button"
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
