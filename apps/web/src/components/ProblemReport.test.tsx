import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

let companion = false;
vi.mock('../desktop', () => ({ desktop: { safety: {} } }));
vi.mock('../state/companion', () => ({ isCompanion: () => companion }));

const { ProblemReportButton } = await import('./ProblemReport');

describe('ProblemReportButton', () => {
  it('is offered in the main window of a desktop app', () => {
    companion = false;
    const html = renderToStaticMarkup(<ProblemReportButton screen="Map" />);
    expect(html).toContain('data-testid="problem-report"');
  });

  it('is not offered in the small window that stays on top, which opens no file dialog', () => {
    companion = true;
    expect(renderToStaticMarkup(<ProblemReportButton screen="Map" />)).toBe('');
  });
});
