import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { UiIcon, type UiIconName } from '../components/icons';
import { STATE_WORDS, type ShownState } from './shown';
// The Library's styles first: the Import workspace's rules for the same pieces come after them.
import '../styles/library.css';
import '../styles/importer.css';

/**
 * The shared pieces of the Import workspace: tabs, the "i" that holds a
 * longer explanation, the ring and the bars that show how far something
 * is, the line of stages, the chips that name a state, a switch and a
 * choice of a few. Each shows its state in words as well as in colour.
 */

// ---------------------------------------------------------------------------
// Tabs

export interface TabItem<T extends string> {
  id: T;
  label: string;
  /** A count beside the name. */
  count?: ReactNode;
  /** The count names something that went wrong. */
  bad?: boolean;
  icon?: UiIconName;
  /** It cannot be chosen now; `title` says why. */
  disabled?: boolean;
  title?: string;
}

/** A row of tabs: one is shown at a time; the arrow keys move between them. */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  testId,
  panelId,
}: {
  tabs: readonly TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  label: string;
  testId: string;
  /** The id of the panel the tabs show, for `aria-controls`. */
  panelId?: string;
}) {
  const row = useRef<HTMLDivElement>(null);
  const move = (by: number) => {
    const open = tabs.filter((tab) => !tab.disabled || tab.id === value);
    const at = open.findIndex((tab) => tab.id === value);
    const next = open[(at + by + open.length) % open.length];
    if (!next) return;
    onChange(next.id);
    requestAnimationFrame(() => {
      row.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
    });
  };
  return (
    <div className="imp-tabs" role="tablist" aria-label={label} ref={row} data-testid={testId}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          className="imp-tab"
          aria-selected={tab.id === value}
          aria-controls={panelId}
          tabIndex={tab.id === value ? 0 : -1}
          disabled={tab.disabled && tab.id !== value}
          title={tab.title}
          data-testid={`${testId}-${tab.id}`}
          onClick={() => {
            onChange(tab.id);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight') move(1);
            else if (event.key === 'ArrowLeft') move(-1);
          }}
        >
          {tab.icon ? <UiIcon name={tab.icon} size={16} /> : null}
          {tab.label}
          {tab.count !== undefined && tab.count !== null ? (
            <span className={tab.bad ? 'imp-tab-count imp-tab-count-bad' : 'imp-tab-count'}>
              {tab.count}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The "i"

/**
 * An "i" that holds a longer explanation: shown on hover with a mouse, and
 * on a press with a finger or the keyboard (a press keeps it open until
 * Esc, another press or a press elsewhere). The text is always in the
 * page, so a screen reader reads it as the description of the "i".
 */
export function InfoTip({
  label = 'More about this',
  children,
  testId,
}: {
  /** What the "i" is about, for a screen reader. */
  label?: string;
  children: ReactNode;
  testId?: string;
}) {
  const id = useId();
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<CSSProperties>({});
  const open = hover || pinned;

  useLayoutEffect(() => {
    if (!open) return;
    const anchor = button.current?.getBoundingClientRect();
    const box = pop.current;
    if (!anchor || !box) return;
    const width = Math.min(380, window.innerWidth - 24);
    const height = box.offsetHeight;
    const left = Math.max(12, Math.min(anchor.left - 24, window.innerWidth - width - 12));
    const below = anchor.bottom + 10;
    const top = below + height > window.innerHeight - 8 ? anchor.top - height - 10 : below;
    setPlace({ left, top: Math.max(8, top), width });
  }, [open]);

  useEffect(() => {
    if (!pinned) return;
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (button.current?.contains(target) || pop.current?.contains(target))) return;
      setPinned(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setPinned(false);
      setHover(false);
      button.current?.focus();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [pinned]);

  return (
    <span
      className="imp-info-wrap"
      onMouseEnter={() => {
        setHover(true);
      }}
      onMouseLeave={() => {
        setHover(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className="imp-info"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={id}
        data-testid={testId}
        onClick={() => {
          setPinned((on) => !on);
        }}
        onBlur={() => {
          setHover(false);
        }}
      >
        i
      </button>
      <span
        ref={pop}
        id={id}
        role="note"
        className="imp-pop"
        hidden={!open}
        style={place}
        data-testid={testId ? `${testId}-text` : undefined}
      >
        {children}
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// States

/** A dot in the colour of a state. Beside words, never alone. */
export function StateDot({ state }: { state: ShownState }) {
  return <span className={`imp-dot imp-dot-${state}`} aria-hidden="true" />;
}

/** A state as a chip: its dot and its word, or other words in its colour. */
export function StateChip({
  state,
  children,
  testId,
}: {
  state: ShownState;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <span className={`imp-chip imp-chip-${state}`} data-state={state} data-testid={testId}>
      <StateDot state={state} />
      {children ?? STATE_WORDS[state]}
    </span>
  );
}

/** A quiet chip: a type, a count, a fact. */
export function Chip({
  children,
  tone,
  testId,
  title,
}: {
  children: ReactNode;
  tone?: 'accent' | 'ok' | 'need' | 'bad';
  testId?: string;
  title?: string;
}) {
  return (
    <span
      className={tone ? `imp-chip imp-chip-tone-${tone}` : 'imp-chip'}
      data-testid={testId}
      title={title}
    >
      {children}
    </span>
  );
}

/** An answer code of a site (200, 404, 429), or "None" for no answer. */
export function Code({ children }: { children: ReactNode }) {
  return <span className="imp-code">{children}</span>;
}

// ---------------------------------------------------------------------------
// Rings and bars

/**
 * A ring that fills with a share done, in the colour of a state. A
 * finished one shows a tick; others show `children` (a percentage) inside.
 */
export function Ring({
  share,
  state,
  size = 44,
  label,
  children,
}: {
  /** From 0 to 1; null when there is nothing to measure. */
  share: number | null;
  state: ShownState;
  size?: number;
  /** What the ring says, for a screen reader. */
  label: string;
  children?: ReactNode;
}) {
  const stroke = size >= 100 ? 12 : 4;
  const radius = (size - stroke) / 2;
  const round = 2 * Math.PI * radius;
  const done = Math.max(0, Math.min(1, share ?? (state === 'finished' ? 1 : 0)));
  return (
    <span
      className={`imp-ring imp-ring-${state}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={label}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          className="imp-ring-track"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeWidth={stroke}
        />
        <circle
          className="imp-ring-fill"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          strokeWidth={stroke}
          strokeDasharray={`${done * round} ${round}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span className="imp-ring-inside" aria-hidden="true">
        {children ??
          (state === 'finished' ? <UiIcon name="check" size={size >= 100 ? 32 : 16} /> : null)}
      </span>
    </span>
  );
}

export interface BarPart {
  id: 'read' | 'failed' | 'unread' | 'left-out' | 'waiting';
  count: number;
}

/** One bar in parts: read, could not be read, not read. Words go beside it. */
export function SplitBar({
  parts,
  label,
  small = false,
}: {
  parts: readonly BarPart[];
  /** What the bar says, for a screen reader. */
  label: string;
  small?: boolean;
}) {
  const total = parts.reduce((sum, part) => sum + part.count, 0);
  return (
    <span className={small ? 'imp-sbar imp-sbar-small' : 'imp-sbar'} role="img" aria-label={label}>
      {total === 0
        ? null
        : parts
            .filter((part) => part.count > 0)
            .map((part) => (
              <span
                key={part.id}
                className={`imp-sbar-part imp-sbar-${part.id}`}
                style={{ flexGrow: part.count }}
              />
            ))}
    </span>
  );
}

/** A thin bar of one share done. */
export function ProgressBar({
  share,
  label,
  state = 'reading',
}: {
  share: number;
  label: string;
  state?: ShownState;
}) {
  const value = Math.round(Math.max(0, Math.min(1, share)) * 100);
  return (
    <span
      className={`imp-pbar imp-pbar-${state}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
    >
      <span className="imp-pbar-fill" style={{ width: `${value}%` }} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Stages

export interface Stage {
  id: string;
  title: string;
  /** One short line under the title: how far it is. */
  note: string;
  state: 'done' | 'now' | 'todo';
  icon: UiIconName;
}

/** The stages of an import in a line (or a column): done, going on now, still to come. */
export function StageLine({
  stages,
  upright = false,
  testId,
}: {
  stages: readonly Stage[];
  upright?: boolean;
  testId?: string;
}) {
  return (
    <ol className={upright ? 'imp-stages imp-stages-upright' : 'imp-stages'} data-testid={testId}>
      {stages.map((stage) => (
        <li
          key={stage.id}
          className={`imp-stage imp-stage-${stage.state}`}
          data-stage={stage.id}
          data-state={stage.state}
          aria-current={stage.state === 'now' ? 'step' : undefined}
        >
          <span className="imp-stage-mark" aria-hidden="true">
            <UiIcon name={stage.state === 'done' ? 'check' : stage.icon} size={16} />
          </span>
          <span className="imp-stage-text">
            <strong>{stage.title}</strong>
            <span className="visually-hidden">
              {stage.state === 'done' ? ' (done)' : stage.state === 'now' ? ' (now)' : ''}
            </span>
            <small>{stage.note}</small>
          </span>
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------------------
// Controls

/** A switch with its words beside it. */
export function Switch({
  checked,
  onChange,
  children,
  disabled = false,
  testId,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <label className="imp-switch">
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        data-testid={testId}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      <span className="imp-switch-track" aria-hidden="true" />
      <span className="imp-switch-text">{children}</span>
    </label>
  );
}

export interface SegChoice<T extends string> {
  id: T;
  label: ReactNode;
  /** A small drawing before the words. */
  drawing?: ReactNode;
  testId?: string;
  title?: string;
}

/** One choice of a few, side by side (radio buttons drawn as one control). */
export function Seg<T extends string>({
  choices,
  value,
  onChange,
  label,
  name,
  disabled = false,
  strong = false,
  testId,
}: {
  choices: readonly SegChoice<T>[];
  value: T;
  onChange: (id: T) => void;
  label: string;
  /** The name of the radio group; one is made when left out. */
  name?: string;
  disabled?: boolean;
  /** The chosen part is filled in the accent colour (the switch of workspaces). */
  strong?: boolean;
  testId?: string;
}) {
  const made = useId();
  return (
    <span
      className={strong ? 'imp-seg imp-seg-strong' : 'imp-seg'}
      role="radiogroup"
      aria-label={label}
      data-testid={testId}
      data-value={value}
    >
      {choices.map((choice) => (
        <label
          key={choice.id}
          className="imp-seg-choice"
          data-on={choice.id === value}
          data-testid={choice.testId}
          title={choice.title}
        >
          <input
            type="radio"
            className="imp-seg-input"
            name={name ?? made}
            value={choice.id}
            checked={choice.id === value}
            disabled={disabled}
            onChange={() => {
              onChange(choice.id);
            }}
          />
          {choice.drawing}
          <span>{choice.label}</span>
        </label>
      ))}
    </span>
  );
}

/** A heading with at most one short line under it, and the rest behind an "i". */
export function Heading({
  level = 2,
  children,
  line,
  info,
  infoLabel,
  infoTestId,
  id,
}: {
  level?: 1 | 2 | 3;
  children: ReactNode;
  /** One short line of plain words. */
  line?: ReactNode;
  /** The longer explanation, behind the "i". */
  info?: ReactNode;
  infoLabel?: string;
  infoTestId?: string;
  id?: string;
}) {
  const Tag = `h${level}` as const;
  return (
    <div className={`imp-heading imp-heading-${level}`}>
      <Tag id={id}>{children}</Tag>
      {line ? <span className="imp-heading-line">{line}</span> : null}
      {info ? (
        <InfoTip label={infoLabel ?? 'More about this'} testId={infoTestId}>
          {info}
        </InfoTip>
      ) : null}
    </div>
  );
}

/** A card of the Import workspace. */
export function Card({
  children,
  testId,
  label,
  tone,
  className,
}: {
  children: ReactNode;
  testId?: string;
  label?: string;
  tone?: 'need';
  className?: string;
}) {
  return (
    <section
      className={['imp-card', tone ? `imp-card-${tone}` : '', className ?? '']
        .filter(Boolean)
        .join(' ')}
      aria-label={label}
      data-testid={testId}
    >
      {children}
    </section>
  );
}
