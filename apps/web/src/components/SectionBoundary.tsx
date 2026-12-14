import { Component, type ErrorInfo, type ReactNode } from 'react';
import { noteAppError } from '../state/appErrors';
import { ProblemReportButton } from './ProblemReport';

/**
 * A part of the app that may stop working on its own (Map, Guides, Lists,
 * Progress, Library, Settings, Downloads, an import's page, Site rules,
 * the Offline site, the bar of the small window that stays on top): an error while it draws shows "This part stopped
 * working" in its place, with "Reload it" and "Save a problem report…",
 * while the rest of the window keeps working. The error is written to the
 * activity log with the part's name (`appErrors.ts`).
 */

/** The parts, by the names the person sees and the activity log says. */
export type SectionPart =
  | 'Map'
  | 'Guides'
  | 'Videos'
  | 'Lists'
  | 'Progress'
  | 'Library'
  | 'Game'
  | 'Settings'
  | 'Add'
  | 'Imports'
  | 'Downloads'
  | 'Import page'
  | 'Site rules'
  | 'Offline site'
  | 'Keep on top';

/**
 * The key a test sets in the window's session storage to make one part
 * stop working, to see what the person sees (the Playwright tests).
 */
export const BREAK_KEY = 'atlas:break-part';

/** The part a test asks to stop working, if any. */
function breakAsked(): string | null {
  try {
    return window.sessionStorage.getItem(BREAK_KEY);
  } catch {
    return null;
  }
}

/** Throws while a test asks this part to stop working. */
function Tripwire({ part }: { part: SectionPart }) {
  if (breakAsked() === part) throw new Error(`Made-up error in ${part} for a test`);
  return null;
}

/** What the person sees in place of a part that stopped working. */
export function StoppedPart({
  part,
  onReload,
  report = true,
}: {
  part: SectionPart;
  onReload: () => void;
  /** Whether "Save a problem report…" is offered (the desktop apps). */
  report?: boolean;
}) {
  return (
    <div className="section-stopped" role="alert" data-testid="section-stopped" data-part={part}>
      <h2>This part stopped working</h2>
      <p>
        {part} met an error and stopped. The rest of Atlas keeps working. Press Reload it to try
        again. The error is in the activity log.
      </p>
      <div className="row-actions">
        <button
          type="button"
          className="button button-primary"
          data-testid="section-reload"
          onClick={onReload}
        >
          Reload it
        </button>
        {report ? <ProblemReportButton screen={part} compact /> : null}
      </div>
    </div>
  );
}

interface Props {
  part: SectionPart;
  children: ReactNode;
}

interface State {
  stopped: boolean;
  /** Changed by "Reload it": the part is drawn afresh. */
  round: number;
}

export class SectionBoundary extends Component<Props, State> {
  override state: State = { stopped: false, round: 0 };

  static getDerivedStateFromError(): Partial<State> {
    return { stopped: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    // Where in the part it happened: the first lines of the components' stack.
    const where = (info.componentStack ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 3)
      .join(' < ');
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    noteAppError(this.props.part, where ? `${message} (in ${where})` : message);
  }

  private readonly reload = () => {
    this.setState((state) => ({ stopped: false, round: state.round + 1 }));
  };

  override render() {
    if (this.state.stopped) {
      return <StoppedPart part={this.props.part} onReload={this.reload} />;
    }
    return (
      <SectionRound key={this.state.round}>
        <Tripwire part={this.props.part} />
        {this.props.children}
      </SectionRound>
    );
  }
}

/** The part's children, drawn afresh each round. */
function SectionRound({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
