import { useEffect, useId, type ReactNode } from 'react';
import { loadAddingDefaults, setAdvancedOpen, useAdding } from '../state/addingDefaults';
import { UiIcon } from './icons';

/**
 * A part of the steps of adding folded away: the choices and explanations
 * the plain way through does without, under "Advanced" (or another
 * title). Whether each part is open is kept, by `part`, so it stays as the
 * person left it. Nothing in it is read until it is open.
 */
export function Advanced({
  part,
  title = 'Advanced',
  summary,
  testId,
  children,
}: {
  /** The part's name, to keep whether it is open. */
  part: string;
  title?: string;
  /** A line shown beside the title while it is folded or open, such as what is used now. */
  summary?: ReactNode;
  testId?: string;
  children: ReactNode;
}) {
  const open = useAdding((s) => s.advanced[part] ?? false);
  const loaded = useAdding((s) => s.loaded);
  const bodyId = useId();
  const id = testId ?? `advanced-${part}`;
  useEffect(() => {
    if (!loaded) void loadAddingDefaults();
  }, [loaded]);
  return (
    <div className="adding-advanced" data-testid={id} data-open={open ? 'true' : 'false'}>
      <button
        type="button"
        className="adding-advanced-toggle"
        aria-expanded={open}
        aria-controls={bodyId}
        data-testid={`${id}-toggle`}
        onClick={() => {
          setAdvancedOpen(part, !open);
        }}
      >
        <UiIcon name="chevron" size={14} />
        <span>{title}</span>
      </button>
      {summary ? <div className="muted small adding-advanced-summary">{summary}</div> : null}
      {open ? (
        <div className="adding-advanced-body" id={bodyId}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
