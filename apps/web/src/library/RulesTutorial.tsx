import { useEffect, useId, useMemo, useRef } from 'react';
import { UiIcon } from '../components/icons';
import { renderGuideMarkdown } from '../markdown';
import { showRulesTutorial, useSites } from '../state/siteRules';

/**
 * "Rules file tutorial" on the Site rules screen: the tutorial on adding a
 * site and fixing a rules file that the importers come with
 * (`ImporterSites.tutorial`), shown over the screen as a guide's page is
 * shown. It is rendered as untrusted Markdown (`renderGuideMarkdown`, raw
 * HTML off), and its links lead nowhere from here: the app opens no site
 * for it. Only a build with downloads has it, and only when an importer
 * gives one.
 */
export function RulesTutorial() {
  const open = useSites((s) => s.tutorialOpen);
  const source = useSites((s) => s.tutorial);
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const shown = open && source !== null;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (shown && !dialog.open) dialog.showModal();
    if (!shown && dialog.open) dialog.close();
  }, [shown]);

  const html = useMemo(() => (source ? renderGuideMarkdown(source) : ''), [source]);
  if (!__ATLAS_DOWNLOADS__) return null;
  const close = () => {
    showRulesTutorial(false);
  };
  const inert = (event: React.MouseEvent<HTMLDivElement>) => {
    if ((event.target as Element).closest('a')) event.preventDefault();
  };
  return (
    <dialog
      ref={ref}
      className="dialog rules-tutorial-dialog"
      aria-labelledby={titleId}
      data-testid="rules-tutorial"
      onClose={close}
    >
      {shown ? (
        <div className="dialog-body rules-tutorial-body">
          <header className="dialog-head">
            <h2 id={titleId}>Rules file tutorial</h2>
            <button
              type="button"
              className="icon-button"
              aria-label="Close"
              data-testid="rules-tutorial-close"
              onClick={close}
            >
              <UiIcon name="close" />
            </button>
          </header>
          <div
            className="guide-body guides-page-body rules-tutorial-text"
            data-testid="rules-tutorial-text"
            onClickCapture={inert}
            onAuxClickCapture={inert}
            // markdown-it runs with raw HTML disabled, so this holds only renderer-made tags.
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>
      ) : null}
    </dialog>
  );
}
